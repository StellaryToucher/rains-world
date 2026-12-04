import { assignPlotsWithOverrides, normalizeThemeBucket, resolveThemePlots } from './layout-overrides.js';

const isObject = value => value !== null && typeof value === 'object'
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const isUnsafeKey = key => key === '__proto__' || key === 'constructor' || key === 'prototype';
const MAX_COORD = 10000;
const MAX_DIM = 1000;
const MAX_PLOTS = 512;
const MAX_WALK_NODES = 1024;
const MAX_WALK_EDGES = 2048;
const MAX_WORLD_SPOTS = 128;
const MAX_STEPS = 256;
const MIN_ARCH_LEN = 1e-4;
const MAX_ZONE_KEYWORD_RULES = 64;
const MAX_KEYWORDS_PER_RULE = 64;
const MAX_PATTERN_LEN = 256;
const MAX_ZONE_INPUT_LEN = 256;
const SPOT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const WORLD_POSES = new Set(['stand', 'sit', 'lie']);
const LITERAL_PATTERN_RE = /^[a-z0-9\u4e00-\u9fff_\-\s|]+$/i;
const SAFE_MODEL_PATH_RE = /^(?:\.\/)?[a-z0-9._-]+(?:\/[a-z0-9._-]+)*\.(?:glb|gltf)$/i;
const SAFE_COVER_PATH_RE = /^(?:\.\/)?[a-z0-9._-]+(?:\/[a-z0-9._-]+)*\.(?:png|jpe?g|webp|gif|avif)$/i;
export const WORLD_THEME_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
export const compareWorldManifests = (a, b) => a.order - b.order || a.id.localeCompare(b.id);
const str = value => typeof value === 'string' ? value.trim() : '';
const bounded = (value, limit, fallback) => Number.isFinite(value) && Math.abs(value) <= limit ? value : fallback;
const boundedPos = (value, limit, fallback) => Number.isFinite(value) && value > 0 && value <= limit ? value : fallback;
const tuple = (value, size) => Array.isArray(value) && value.length === size && Array.from(value).every(Number.isFinite);
const coordinates = (value, size) => tuple(value, size) && value.every(v => Math.abs(v) <= MAX_COORD);
function assetPath(value, pattern) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f]/.test(value) || !pattern.test(value)) return '';
  const path = value.replace(/^\.\//, '');
  return !path.includes('..') && !path.split('/').some(part => part.startsWith('.')) ? path : '';
}

function normalizeModel(raw) {
  const { file, scale, position, yaw, centerXZ, groundY, castShadow, receiveShadow } = object(raw);
  const validScale = value => boundedPos(value, MAX_DIM) !== undefined;
  return {
    file: assetPath(file, SAFE_MODEL_PATH_RE),
    ...(validScale(scale) ? { scale } : tuple(scale, 3) && scale.every(validScale) ? { scale: [...scale] } : {}),
    ...(coordinates(position, 3) && Math.abs(position[1]) <= MAX_DIM ? { position: [...position] } : {}),
    ...(bounded(yaw, MAX_COORD) !== undefined ? { yaw } : {}),
    ...(typeof centerXZ === 'boolean' ? { centerXZ } : {}),
    ...(bounded(groundY, MAX_DIM) !== undefined ? { groundY } : {}),
    ...(typeof castShadow === 'boolean' ? { castShadow } : {}),
    ...(typeof receiveShadow === 'boolean' ? { receiveShadow } : {}),
  };
}
const list = value => Array.isArray(value) ? value : [];
const strings = value => list(value).map(str).filter(Boolean);
const object = value => isObject(value) ? value : {};
const stringMap = value => Object.fromEntries(Object.entries(object(value))
  .flatMap(([key, val]) => {
    const cleanKey = str(key);
    return cleanKey && !isUnsafeKey(cleanKey) && str(val) ? [[cleanKey, str(val)]] : [];
  }));

function localized(value, fallback) {
  const { zh, en } = object(value);
  const translations = stringMap({ zh, en });
  return str(value) || (Object.keys(translations).length ? translations : fallback);
}

function normalizeArch(raw) {
  const { mode, a, b, baseY, rise, steps: rawSteps, zStart, zEnd, startY, endY, yOffset } = object(raw);
  if (bounded(rise, MAX_DIM) === undefined || !Number.isInteger(rawSteps) || rawSteps < 2) return null;
  const steps = Math.min(rawSteps, MAX_STEPS);
  if (mode === 'linear-rise') return { mode, rise, steps };
  if (mode === 'smoothstep-sin2') {
    if (!coordinates([zStart, zEnd], 2) || Math.abs(zEnd - zStart) < MIN_ARCH_LEN
      || [startY, endY, yOffset].some(y => bounded(y, MAX_DIM) === undefined)) return null;
    return { mode, zStart, zEnd, startY, endY, rise, yOffset, steps };
  }
  const validStartY = bounded(startY, MAX_DIM);
  const validEndY = bounded(endY, MAX_DIM);
  const hasSlope = validStartY !== undefined && validEndY !== undefined;
  const validBaseY = bounded(baseY, MAX_DIM) ?? (hasSlope ? (validStartY + validEndY) * 0.5 : undefined);
  if (!coordinates(a, 2) || !coordinates(b, 2) || Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_ARCH_LEN
    || validBaseY === undefined) return null;
  return {
    a: [...a], b: [...b], baseY: validBaseY, rise, steps,
    ...(hasSlope ? { startY: validStartY, endY: validEndY } : {}),
  };
}

function normalizeGround(raw, districts) {
  const ground = object(raw);
  const floating = object(ground.floating);
  const landY = bounded(ground.landY, MAX_DIM, 0);
  const slabHalf = boundedPos(ground.slabHalf, MAX_COORD, 42);
  const zone = str(ground.defaultZone);
  const district = str(ground.defaultDistrictKey);
  const defaultZone = Object.hasOwn(districts, zone) ? zone : Object.keys(districts)[0];
  const validSafeCharPos = tuple(ground.safeCharPos, 3)
    && Math.abs(ground.safeCharPos[0]) <= MAX_COORD
    && Math.abs(ground.safeCharPos[1]) <= MAX_DIM
    && Math.abs(ground.safeCharPos[2]) <= MAX_COORD;
  return {
    landY,
    waterY: bounded(ground.waterY, MAX_DIM),
    slabHalf,
    clampLimit: boundedPos(ground.clampLimit, MAX_COORD, slabHalf),
    safeCharPos: validSafeCharPos ? [...ground.safeCharPos] : [0, landY, 0],
    defaultZone,
    defaultDistrictKey: Object.hasOwn(districts, district) ? district : defaultZone,
    floating: {
      slabMargin: Math.min(slabHalf, Math.max(0, bounded(floating.slabMargin, MAX_COORD, 0))),
      waterCircles: list(floating.waterCircles)
        .filter(c => isObject(c) && Math.abs(c.x) <= MAX_COORD && Math.abs(c.z) <= MAX_COORD && boundedPos(c.r, MAX_COORD, 0) > 0)
        .map(({ x, z, r }) => ({ x, z, r })),
    },
  };
}

function normalizeCamera(raw) {
  const camera = object(raw);
  const controls = object(camera.controls);
  const focus = object(camera.roomFocus);
  const near = boundedPos(camera.near, MAX_COORD, 0.5);
  const minDistance = boundedPos(controls.minDistance, MAX_COORD, 8);
  const minPolarAngle = Math.max(0, Math.min(Math.PI, bounded(controls.minPolarAngle, Math.PI, 0.2)));
  return {
    fov: Math.min(179, boundedPos(camera.fov, 179, 35)),
    near,
    far: Number.isFinite(camera.far) && camera.far > near && camera.far <= 100000 ? camera.far : Math.max(600, near * 2),
    position: tuple(camera.position, 3) && camera.position.every(v => Math.abs(v) <= MAX_COORD) ? [...camera.position] : [0, 48, 70],
    target: tuple(camera.target, 3) && camera.target.every(v => Math.abs(v) <= MAX_COORD) ? [...camera.target] : [0, 0, 0],
    controls: {
      minDistance,
      maxDistance: Math.max(minDistance, boundedPos(controls.maxDistance, MAX_COORD, 160)),
      minPolarAngle,
      maxPolarAngle: Math.max(minPolarAngle, Math.min(Math.PI, bounded(controls.maxPolarAngle, Math.PI, 1.45))),
      enablePan: controls.enablePan !== false,
    },
    followOffset: tuple(camera.followOffset, 3) && camera.followOffset.every(v => Math.abs(v) <= MAX_DIM) ? [...camera.followOffset] : [0, 12, 15],
    roomFocus: {
      distance: boundedPos(focus.distance, MAX_COORD, 16),
      minElevation: bounded(focus.minElevation, MAX_DIM, 0.4),
      targetYOffset: bounded(focus.targetYOffset, MAX_DIM, 1.5),
    },
  };
}

function normalizeOverflow(raw, districts, ground, walkNodes) {
  const o = object(raw);
  const zone = Object.hasOwn(districts, str(o.zone)) ? str(o.zone) : ground.defaultZone;
  const node = value => Object.hasOwn(walkNodes, str(value)) ? value.trim() : undefined;
  const shared = {
    prefix: !isUnsafeKey(str(o.prefix)) && str(o.prefix).slice(0, 16) || 'S',
    startIndex: Number.isInteger(o.startIndex) ? boundedPos(o.startIndex, MAX_COORD, 1) : 1,
    zone,
    padY: bounded(o.padY, MAX_DIM, ground.landY),
    padR: boundedPos(o.padR, MAX_DIM, 4.5),
    leftRoadNode: node(o.leftRoadNode),
    rightRoadNode: node(o.rightRoadNode),
  };
  if (o.layout === 'arc') return {
    ...shared, layout: 'arc',
    angleStart: bounded(o.angleStart, Math.PI * 2, -0.78),
    angleStep: bounded(o.angleStep, Math.PI * 2, 0.31),
    perRing: Number.isInteger(o.perRing) ? boundedPos(o.perRing, MAX_STEPS, 6) : 6,
    radiusStart: boundedPos(o.radiusStart, MAX_COORD, ground.slabHalf),
    radiusStep: boundedPos(o.radiusStep, MAX_DIM, 11.5),
    zOffset: bounded(o.zOffset, MAX_COORD, 0),
    leftThreshold: bounded(o.leftThreshold, MAX_COORD, -6),
    rightThreshold: bounded(o.rightThreshold, MAX_COORD, 6),
    centerRoadNode: node(o.centerRoadNode),
  };
  const xAbs = boundedPos(o.xAbs, MAX_COORD, Math.min(MAX_COORD, ground.slabHalf + 10));
  return {
    ...shared, layout: 'sides', xAbs,
    leftZone: Object.hasOwn(districts, str(o.leftZone)) ? str(o.leftZone) : zone,
    rightZone: Object.hasOwn(districts, str(o.rightZone)) ? str(o.rightZone) : zone,
    xLeft: bounded(o.xLeft, MAX_COORD, -xAbs),
    xRight: bounded(o.xRight, MAX_COORD, xAbs),
    zStart: bounded(o.zStart, MAX_COORD, 0),
    zStep: boundedPos(o.zStep, MAX_DIM, 14),
    width: boundedPos(o.width, MAX_DIM),
    depth: boundedPos(o.depth, MAX_DIM),
    shape: str(o.shape) || undefined,
    plinthStyle: str(o.plinthStyle) || undefined,
    leftPlinthStyle: str(o.leftPlinthStyle) || undefined,
    rightPlinthStyle: str(o.rightPlinthStyle) || undefined,
    faceYawLeft: bounded(o.faceYawLeft, MAX_DIM, 1.57),
    faceYawRight: bounded(o.faceYawRight, MAX_DIM, -1.57),
  };
}

function normalizeFerry(raw, plotIds, walkNodes) {
  const ferry = object(raw);
  const berthPlotId = str(ferry.berthPlotId);
  const islandLandGroup = str(ferry.islandLandGroup);
  const seMinX = bounded(ferry.seMinX, MAX_COORD);
  const seMinZ = bounded(ferry.seMinZ, MAX_COORD);
  const points = value => Array.isArray(value) && value.length >= 2 && value.length <= 64
    && Array.from(value).every(p => coordinates(p, 2));
  if (!plotIds.has(berthPlotId) || !islandLandGroup || isUnsafeKey(islandLandGroup)
    || seMinX === undefined || seMinZ === undefined || !coordinates(ferry.defaultDeckAnchor, 3)
    || !points(ferry.seToMainCruise) || !points(ferry.mainToSeCruise)) return null;
  const docks = {};
  for (const side of ['main', 'se']) {
    const { label, walkNode, gangplank, faceHarborYaw, berth } = object(ferry.docks?.[side]);
    const { x, y, z, yaw } = object(berth);
    if (typeof walkNode !== 'string' || !Object.hasOwn(walkNodes, walkNode)
      || !coordinates(gangplank, 3) || !coordinates([x, y, z], 3)
      || [yaw, faceHarborYaw].some(angle => bounded(angle, MAX_DIM) === undefined)) return null;
    docks[side] = { id: side, label: str(label), walkNode, gangplank: [...gangplank], faceHarborYaw, berth: { x, y, z, yaw } };
  }
  return {
    berthPlotId, islandLandGroup, seMinX, seMinZ, docks,
    defaultDeckAnchor: [...ferry.defaultDeckAnchor],
    seToMainCruise: ferry.seToMainCruise.map(p => [...p]),
    mainToSeCruise: ferry.mainToSeCruise.map(p => [...p]),
  };
}

function normalizeWorldSpots(rawSpots) {
  if (rawSpots === undefined) return { ok: true, spots: [] };
  if (!Array.isArray(rawSpots) || rawSpots.length > MAX_WORLD_SPOTS) return { ok: false, spots: [] };
  const spots = [];
  const seen = new Set();
  for (const item of rawSpots) {
    if (!isObject(item)) return { ok: false, spots: [] };
    const id = str(item.id);
    const label = str(item.label);
    if (!id || !SPOT_ID_RE.test(id) || isUnsafeKey(id) || seen.has(id) || !label || label.length > 80) {
      return { ok: false, spots: [] };
    }
    if (!tuple(item.position, 3) || Math.abs(item.position[0]) > MAX_COORD
      || Math.abs(item.position[1]) > MAX_DIM || Math.abs(item.position[2]) > MAX_COORD) {
      return { ok: false, spots: [] };
    }
    let yaw = 0;
    if (item.yaw !== undefined) {
      const y = bounded(item.yaw, MAX_COORD);
      if (y === undefined) return { ok: false, spots: [] };
      yaw = y;
    }
    let pose = 'stand';
    if (item.pose !== undefined) {
      if (typeof item.pose !== 'string' || !WORLD_POSES.has(item.pose)) return { ok: false, spots: [] };
      pose = item.pose;
    }
    let seatHeight;
    if (item.seatHeight !== undefined) {
      const sh = boundedPos(item.seatHeight, 4);
      if (sh === undefined) return { ok: false, spots: [] };
      seatHeight = sh;
    } else if (pose === 'sit') {
      seatHeight = 0.46;
    }
    let room;
    if (item.room !== undefined) {
      if (typeof item.room !== 'string') return { ok: false, spots: [] };
      const r = str(item.room);
      if (!r || r.length > 64) return { ok: false, spots: [] };
      room = r;
    }
    let floor;
    if (item.floor !== undefined) {
      const fl = boundedPos(item.floor, 100);
      if (fl === undefined) return { ok: false, spots: [] };
      floor = fl;
    }
    let aliases;
    if (item.aliases !== undefined) {
      if (!Array.isArray(item.aliases) || item.aliases.length > 16) return { ok: false, spots: [] };
      aliases = [];
      for (const a of item.aliases) {
        if (typeof a !== 'string') return { ok: false, spots: [] };
        const clean = str(a);
        if (!clean || clean.length > 40) return { ok: false, spots: [] };
        aliases.push(clean);
      }
    }
    let sense;
    if (item.sense !== undefined) {
      if (typeof item.sense !== 'string') return { ok: false, spots: [] };
      const s = str(item.sense);
      if (!s || s.length > 240) return { ok: false, spots: [] };
      sense = s;
    }
    let walkNode;
    if (item.walkNode !== undefined) {
      if (typeof item.walkNode === 'string') {
        const wn = str(item.walkNode);
        if (!wn || wn.length > 64 || isUnsafeKey(wn)) return { ok: false, spots: [] };
        walkNode = wn;
      } else if (Array.isArray(item.walkNode) && item.walkNode.length > 0 && item.walkNode.length <= 8) {
        walkNode = [];
        for (const entry of item.walkNode) {
          if (typeof entry !== 'string') return { ok: false, spots: [] };
          const wn = str(entry);
          if (!wn || wn.length > 64 || isUnsafeKey(wn)) return { ok: false, spots: [] };
          walkNode.push(wn);
        }
      } else {
        return { ok: false, spots: [] };
      }
    }
    seen.add(id);
    spots.push({
      id,
      label,
      position: [...item.position],
      yaw,
      pose,
      ...(seatHeight !== undefined ? { seatHeight } : {}),
      ...(room !== undefined ? { room } : {}),
      ...(floor !== undefined ? { floor } : {}),
      ...(walkNode !== undefined ? { walkNode } : {}),
      ...(aliases?.length ? { aliases } : {}),
      ...(sense !== undefined ? { sense } : {}),
    });
  }
  return { ok: true, spots };
}

function normalizeWorldSensory(raw) {
  if (raw === undefined) return { ok: true, sensory: undefined };
  if (!isObject(raw)) return { ok: false, sensory: undefined };
  const sensory = {};
  for (const key of ['day', 'dusk', 'night', 'rain']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'string') return { ok: false, sensory: undefined };
    const text = str(raw[key]);
    if (!text || text.length > 240) return { ok: false, sensory: undefined };
    sensory[key] = text;
  }
  return { ok: true, sensory: Object.keys(sensory).length ? sensory : undefined };
}

export function validateWorldManifest(raw) {
  if (!isObject(raw) || raw.schemaVersion !== 1 || !WORLD_THEME_ID_RE.test(str(raw.id)) || isUnsafeKey(str(raw.id))) return null;
  const id = raw.id.trim();
  const districtEntries = Object.entries(object(raw.districts));
  if (!districtEntries.length || districtEntries.some(([key, value]) => !str(key) || isUnsafeKey(str(key)) || !str(value?.name) || !isObject(value))) return null;
  const districts = Object.fromEntries(districtEntries.map(([zone, district]) => [str(zone), {
    id: str(zone),
    name: str(district.name),
    en: str(district.en) || str(district.name),
    color: str(district.color) || '#8899aa',
    icon: str(district.icon),
    backdropKind: ['water', 'park'].includes(district.backdropKind) ? district.backdropKind : 'street',
  }]));

  const spotsRes = normalizeWorldSpots(raw.spots);
  const sensoryRes = normalizeWorldSensory(raw.sensory);
  if (!spotsRes.ok || !sensoryRes.ok) return null;
  let defaultSpot;
  if (raw.defaultSpot !== undefined) {
    if (typeof raw.defaultSpot !== 'string') return null;
    const ds = str(raw.defaultSpot);
    if (!ds || !spotsRes.spots.some(s => s.id === ds)) return null;
    defaultSpot = ds;
  } else if (spotsRes.spots.length) {
    defaultSpot = spotsRes.spots[0].id;
  }

  if ((raw.plots !== undefined && (!Array.isArray(raw.plots) || raw.plots.length > MAX_PLOTS))
    || !isObject(raw.walkNodes) || !Array.isArray(raw.walkEdges) || raw.walkEdges.length > MAX_WALK_EDGES) return null;
  const plots = [];
  const plotIds = new Set();
  const plotZoneById = new Map();
  for (const plot of raw.plots ?? []) {
    const pid = str(plot?.id);
    const pzone = str(plot?.zone);
    if (!isObject(plot) || !pid || pid.length > 64 || isUnsafeKey(pid) || plotIds.has(pid) || !Object.hasOwn(districts, pzone)
      || ![plot.x, plot.z, plot.padY].every(Number.isFinite)
      || Math.abs(plot.x) > MAX_COORD || Math.abs(plot.z) > MAX_COORD || Math.abs(plot.padY) > MAX_DIM
      || !boundedPos(plot.padR, MAX_DIM, 0)) return null;
    const normalized = { id: pid, zone: pzone, x: plot.x, z: plot.z, padY: plot.padY, padR: plot.padR };
    for (const key of ['roadNode', 'shape', 'plinthStyle', 'emptyStyle', 'label']) {
      if (str(plot[key])) normalized[key] = str(plot[key]);
    }
    for (const key of ['width', 'depth', 'maxHeight']) {
      if (boundedPos(plot[key], MAX_DIM, 0)) normalized[key] = plot[key];
    }
    for (const key of ['faceYaw', 'faceYawDeg']) {
      if (bounded(plot[key], MAX_COORD) !== undefined) normalized[key] = plot[key];
    }
    if (coordinates(plot.road, 2)) normalized.road = [...plot.road];
    if (typeof plot.isFerryBerth === 'boolean') normalized.isFerryBerth = plot.isFerryBerth;
    if (tuple(plot.doorPos, 3) && Math.abs(plot.doorPos[0]) <= MAX_COORD && Math.abs(plot.doorPos[1]) <= MAX_DIM && Math.abs(plot.doorPos[2]) <= MAX_COORD) {
      normalized.doorPos = [...plot.doorPos];
    }
    plots.push(normalized);
    plotIds.add(pid);
    plotZoneById.set(pid, pzone);
  }
  if (!plots.length && !spotsRes.spots.length) return null;

  const nodeEntries = Object.entries(raw.walkNodes);
  if (!nodeEntries.length || nodeEntries.length > MAX_WALK_NODES || nodeEntries.some(([key, node]) => !str(key) || isUnsafeKey(str(key)) || !isObject(node)
    || ![node.x, node.y, node.z].every(Number.isFinite)
    || Math.abs(node.x) > MAX_COORD || Math.abs(node.z) > MAX_COORD || Math.abs(node.y) > MAX_DIM)) return null;
  const walkNodes = Object.fromEntries(nodeEntries.map(([key, { x, y, z }]) => [str(key), { x, y, z }]));
  for (const spot of spotsRes.spots) {
    if (spot.walkNode === undefined) continue;
    const refs = Array.isArray(spot.walkNode) ? spot.walkNode : [spot.walkNode];
    if (refs.some(ref => !Object.hasOwn(walkNodes, ref))) return null;
  }
  const walkEdges = [];
  for (const edge of raw.walkEdges) {
    if (!(Array.isArray(edge) ? edge.length === 2 : isObject(edge))) return null;
    const [from, to] = Array.isArray(edge) ? edge : [edge.from, edge.to];
    if (typeof from !== 'string' || typeof to !== 'string'
      || !Object.hasOwn(walkNodes, from) || !Object.hasOwn(walkNodes, to)) return null;
    if (Array.isArray(edge)) {
      walkEdges.push([from, to]);
    } else {
      const arch = normalizeArch(edge.arch);
      walkEdges.push({ from, to, kind: str(edge.kind) || 'walk', ...(arch ? { arch } : {}) });
    }
  }

  const zoneKeywords = [];
  for (const keyword of list(raw.zoneKeywords).slice(0, MAX_ZONE_KEYWORD_RULES)) {
    const { zone, pattern, keywords: rawWords, flags = '' } = object(keyword);
    if (typeof zone !== 'string' || !Object.hasOwn(districts, zone)) continue;
    let terms = [];
    if (Array.isArray(rawWords)) {
      terms = rawWords.map(w => str(w).toLowerCase()).filter(w => w && w.length <= 64);
    } else if (typeof pattern === 'string' && pattern.length > 0 && pattern.length <= MAX_PATTERN_LEN
      && typeof flags === 'string' && /^[gimsuy]*$/.test(flags) && LITERAL_PATTERN_RE.test(pattern)) {
      terms = pattern.split('|').map(w => w.trim().toLowerCase()).filter(w => w && w.length <= 64);
    }
    const keywords = [...new Set(terms)].slice(0, MAX_KEYWORDS_PER_RULE);
    if (!keywords.length) continue;
    zoneKeywords.push({
      zone,
      keywords,
      ...(typeof pattern === 'string' ? { pattern } : {}),
      flags: typeof flags === 'string' ? flags.replace(/[gy]/g, '') : 'i',
    });
  }

  const ground = normalizeGround(raw.ground, districts);
  const door = object(raw.door);
  const routing = object(raw.routing);
  const fallbackNode = str(door.fallbackNode);
  const zoneOrder = strings(raw.zoneOrder).filter(zone => Object.hasOwn(districts, zone));
  const seenRegions = new Set();
  const regions = list(raw.regions).flatMap(region => {
    if (!isObject(region) || !str(region.id)) return [];
    const regionId = str(region.id);
    if (seenRegions.has(regionId) || isUnsafeKey(regionId)) return [];
    seenRegions.add(regionId);
    const regionZones = strings(region.zones).filter(zone => Object.hasOwn(districts, zone));
    const regionPlots = strings(region.plots).filter(pid =>
      plotIds.has(pid) && (!regionZones.length || regionZones.includes(plotZoneById.get(pid))));
    return [{
      id: regionId,
      name: localized(region.name, regionId),
      ...(str(region.about) ? { about: str(region.about) } : {}),
      landGroup: str(region.landGroup) || 'main',
      zones: regionZones,
      plots: regionPlots,
    }];
  });
  const transits = list(raw.transits).flatMap(transit => {
    if (!isObject(transit) || !Array.isArray(transit.between) || transit.between.length !== 2) return [];
    const between = strings(transit.between);
    if (between.length !== 2) return [];
    const mode = ['ferry', 'bridge', 'ropeway'].includes(transit.mode) ? transit.mode : 'walk';
    const docks = stringMap(transit.docks);
    return [{
      between, mode,
      ...(str(transit.vesselPlot) ? { vesselPlot: str(transit.vesselPlot) } : {}),
      ...(Object.keys(docks).length ? { docks } : {}),
      ...(str(transit.defaultVesselName) ? { defaultVesselName: str(transit.defaultVesselName) } : {}),
    }];
  });
  const outdoorSpots = list(raw.outdoorSpots).flatMap(spot => {
    if (!isObject(spot) || !str(spot.id) || !str(spot.label)) return [];
    return [{
      id: str(spot.id), label: str(spot.label),
      ...(str(spot.region) ? { region: str(spot.region) } : {}),
      ...(str(spot.sense) ? { sense: str(spot.sense) } : {}),
    }];
  });
  const cover = assetPath(raw.cover, SAFE_COVER_PATH_RE);
  const renderAdapter = str(raw.render?.adapter);
  const ferry = normalizeFerry(raw.ferry, plotIds, walkNodes);
  if (raw.ferry !== undefined && !ferry) return null;
  return {
    schemaVersion: 1, id,
    name: localized(raw.name, id),
    displayName: localized(raw.displayName, undefined),
    order: bounded(raw.order, MAX_COORD, 100),
    buttonLabel: localized(raw.buttonLabel, undefined),
    buttonTitle: localized(raw.buttonTitle, undefined),
    optionLabel: localized(raw.optionLabel, undefined),
    defaultFallbackZoneKind: ['water', 'park', 'street'].includes(raw.defaultFallbackZoneKind) ? raw.defaultFallbackZoneKind : undefined,
    icon: str(raw.icon), tier: str(raw.tier), about: str(raw.about), backdropStyle: str(raw.backdropStyle),
    ...(cover ? { cover } : {}),
    model: normalizeModel(raw.model),
    render: { adapter: str(raw.render?.adapter) },
    ground, camera: normalizeCamera(raw.camera), districts, regions, plots,
    preferredById: stringMap(raw.preferredById),
    priorityOrder: [...new Set(strings(raw.priorityOrder))],
    zoneOrder: zoneOrder.length ? zoneOrder : Object.keys(districts),
    zoneKeywords,
    overflow: normalizeOverflow(raw.overflow, districts, ground, walkNodes),
    door: {
      radiusOffset: bounded(door.radiusOffset, MAX_DIM, 0.45),
      yOffset: bounded(door.yOffset, MAX_DIM, 0.12),
      maxDistRatio: boundedPos(door.maxDistRatio, MAX_DIM),
      fallbackNode: Object.hasOwn(walkNodes, fallbackNode) ? fallbackNode : Object.keys(walkNodes)[0],
    },
    routing: {
      walkSpacing: boundedPos(routing.walkSpacing, MAX_DIM, 3.2),
      stairSpacing: boundedPos(routing.stairSpacing, MAX_DIM),
      stairDyThreshold: boundedPos(routing.stairDyThreshold, MAX_DIM),
      southZThreshold: bounded(routing.southZThreshold, MAX_COORD),
      southSpacing: boundedPos(routing.southSpacing, MAX_DIM),
    },
    ...(ferry ? { ferry } : {}),
    ...(spotsRes.spots.length ? { spots: spotsRes.spots, defaultSpot } : {}),
    ...(sensoryRes.sensory ? { sensory: sensoryRes.sensory } : {}),
    walkNodes, walkEdges, transits, outdoorSpots,
  };
}

export function deriveWorldMeta(manifest) {
  const districts = Object.values(manifest.districts);
  const regions = manifest.regions.length ? manifest.regions : districts.map(district => ({
    id: district.id,
    name: { zh: district.name, en: district.en },
    landGroup: 'main',
    zones: [district.id],
  }));
  return {
    schemaVersion: 1,
    theme: manifest.id,
    name: manifest.name,
    ...(manifest.about ? { about: manifest.about } : {}),
    districts: Object.fromEntries(districts.map(d => [d.id, d.name])),
    plotZones: Object.fromEntries(manifest.plots.map(p => [p.id, p.zone])),
    regions: regions.map(region => ({
      ...region,
      plots: [...new Set([
        ...(region.plots ?? []),
        ...manifest.plots.filter(p => region.zones.includes(p.zone)).map(p => p.id),
      ])],
    })),
    transits: manifest.transits,
    outdoorSpots: manifest.outdoorSpots,
    ...(manifest.spots?.length ? { spots: manifest.spots, defaultSpot: manifest.defaultSpot } : {}),
    ...(manifest.sensory ? { sensory: manifest.sensory } : {}),
  };
}

export function isWorldFloatingSpot(manifest, plot) {
  if (!plot) return false;
  if (plot.overflow) return true;
  const { slabHalf, floating } = manifest.ground;
  const safeHalf = slabHalf - floating.slabMargin;
  return Math.abs(plot.x) + (plot.width ?? 8) * 0.5 > safeHalf
    || Math.abs(plot.z) + (plot.depth ?? 8) * 0.5 > safeHalf
    || floating.waterCircles.some(c => Math.hypot(plot.x - c.x, plot.z - c.z) < c.r);
}

export function getWorldPlots(manifest, plotConfigs, { defaultY } = {}) {
  return resolveThemePlots(manifest.id, manifest.plots, {
    plotConfigs,
    walkNodes: manifest.walkNodes,
    defaultY: defaultY ?? (() => manifest.ground.landY),
    defaultZone: manifest.ground.defaultZone,
  });
}

function fnv1a(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function inferWorldZone(manifest, scene) {
  const explicit = scene.worldMap?.zone;
  if (typeof explicit === 'string' && Object.hasOwn(manifest.districts, explicit)) return explicit;
  const name = typeof scene.name === 'string' ? scene.name : `${scene.name?.zh || ''} ${scene.name?.en || ''}`;
  const text = `${scene.id || ''} ${name}`.slice(0, MAX_ZONE_INPUT_LEN).toLowerCase();
  const hit = manifest.zoneKeywords.find(({ keywords }) => keywords.some(kw => text.includes(kw)));
  return hit?.zone ?? manifest.zoneOrder[fnv1a(scene.id || scene.key || '') % manifest.zoneOrder.length];
}

function makeOverflowPlot(manifest, index, id) {
  const { overflow: o, walkNodes } = manifest;
  const base = { id, padY: o.padY, padR: o.padR, overflow: true };
  if (o.layout === 'arc') {
    const angle = o.angleStart + (index % o.perRing) * o.angleStep;
    const radius = Math.min(MAX_COORD - Math.abs(o.zOffset), o.radiusStart + Math.floor(index / o.perRing) * o.radiusStep);
    const x = +((Math.sin(angle) * radius).toFixed(2));
    const z = +((Math.cos(angle) * radius + o.zOffset).toFixed(2));
    const roadNode = x < o.leftThreshold ? o.leftRoadNode : x > o.rightThreshold ? o.rightRoadNode : o.centerRoadNode;
    const road = Object.hasOwn(walkNodes, roadNode) ? [walkNodes[roadNode].x, walkNodes[roadNode].z] : undefined;
    return { ...base, zone: o.zone, x, z, faceYaw: Math.atan2(-x, -z) + Math.PI, roadNode, road };
  }
  const left = index % 2 === 0;
  return {
    ...base, zone: left ? o.leftZone : o.rightZone,
    x: left ? o.xLeft : o.xRight,
    z: Math.min(MAX_COORD, o.zStart + Math.floor(index / 2) * o.zStep),
    faceYaw: left ? o.faceYawLeft : o.faceYawRight,
    roadNode: left ? o.leftRoadNode : o.rightRoadNode,
    width: o.width, depth: o.depth, shape: o.shape,
    plinthStyle: (left ? o.leftPlinthStyle : o.rightPlinthStyle) ?? o.plinthStyle,
  };
}

export function assignWorldPlots(manifest, sceneList, themeOverrides = null, {
  plotConfigs, themeCopies, otherThemePlotIds, plots = getWorldPlots(manifest, plotConfigs),
} = {}) {
  const usedPlotIds = new Set(plots.map(p => p.id));
  const { districts, priorityOrder, overflow } = manifest;
  let nextPlotIndex = overflow.startIndex;
  const overflowIds = [];
  return {
    plots,
    ...assignPlotsWithOverrides({
      theme: manifest.id,
      sceneList,
      plots,
      districts,
      defaultDistrictKey: manifest.ground.defaultDistrictKey,
      preferredById: manifest.preferredById,
      inferZone: scene => inferWorldZone(manifest, scene),
      createOverflowPlot(index) {
        // The layout engine requests the same indices for default and overridden placement.
        while (overflowIds.length <= index) {
          while (usedPlotIds.has(`${overflow.prefix}${nextPlotIndex}`)) nextPlotIndex++;
          const id = `${overflow.prefix}${nextPlotIndex++}`;
          usedPlotIds.add(id);
          overflowIds.push(id);
        }
        return makeOverflowPlot(manifest, index, overflowIds[index]);
      },
      priorityFn(scene) {
        const index = priorityOrder.indexOf(scene.id);
        return index >= 0 ? index : priorityOrder.length + Number(Boolean(scene.candidate));
      },
      themeOverrides,
      themeCopies,
      otherThemePlotIds,
    }),
  };
}

export function worldDoorPos(manifest, plot, doorHeight) {
  const { door, walkNodes } = manifest;
  const roadNode = Object.hasOwn(walkNodes, plot.roadNode) ? walkNodes[plot.roadNode] : walkNodes[door.fallbackNode];
  const [rx, rz] = plot.road ?? [roadNode.x, roadNode.z];
  const dx = rx - plot.x, dz = rz - plot.z;
  const yaw = Math.atan2(dx, dz);
  if (tuple(plot.doorPos, 3)) {
    const [x, y, z] = plot.doorPos;
    return { pos: { x, y, z }, yaw: plot.faceYaw ?? yaw };
  }
  const padRadius = (plot.padR || 5.8) + door.radiusOffset;
  const radius = door.maxDistRatio ? Math.min((Math.hypot(dx, dz) || 1) * door.maxDistRatio, padRadius) : padRadius;
  const x = plot.x + Math.sin(yaw) * radius, z = plot.z + Math.cos(yaw) * radius;
  const y = doorHeight?.(x, z, plot, roadNode) ?? plot.padY + door.yOffset;
  return { pos: { x, y, z }, yaw };
}

const clampUnit = value => Math.max(0, Math.min(1, value));
const smoothstep = u => u * u * (3 - 2 * u);
const lerp = (a, b, t) => a + (b - a) * t;

function archHeight(arch, point, t) {
  if (arch.mode === 'linear-rise') return point.y + Math.sin(t * Math.PI) * arch.rise;
  if (arch.mode === 'smoothstep-sin2') {
    const u = clampUnit((point.z - arch.zStart) / (arch.zEnd - arch.zStart));
    return lerp(arch.startY, arch.endY, smoothstep(u)) + Math.sin(u * Math.PI) ** 2 * arch.rise + arch.yOffset;
  }
  const dx = arch.b[0] - arch.a[0], dz = arch.b[1] - arch.a[1];
  const u = clampUnit(((point.x - arch.a[0]) * dx + (point.z - arch.a[1]) * dz) / (dx * dx + dz * dz));
  const baseY = Number.isFinite(arch.startY) && Number.isFinite(arch.endY)
    ? lerp(arch.startY, arch.endY, u)
    : arch.baseY;
  return baseY + Math.sin(u * Math.PI) * arch.rise;
}

export function expandWorldWalkSegment(manifest, a, b, arch, sampleWalkY) {
  const { walkSpacing, stairSpacing, stairDyThreshold, southZThreshold, southSpacing } = manifest.routing;
  const dy = Math.abs(a.y - b.y);
  const distance = Math.hypot(a.x - b.x, dy, a.z - b.z);
  const spacing = southSpacing && Math.min(a.z, b.z) >= southZThreshold ? southSpacing
    : (stairSpacing && dy > stairDyThreshold ? stairSpacing : walkSpacing);
  const verticalSteps = stairDyThreshold ? Math.ceil(dy / stairDyThreshold) : 0;
  const steps = Math.min(MAX_STEPS, arch?.steps ?? Math.max(2, Math.ceil(distance / spacing), verticalSteps));
  const points = [{ ...a }];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const point = { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
    if (arch) point.y = archHeight(arch, point, t);
    else if (sampleWalkY) point.y = sampleWalkY(point);
    points.push(point);
  }
  return points;
}

export function plotSideForWorldFerry(manifest, plot) {
  const ferry = manifest.ferry;
  if (!ferry || !plot) return 'main';
  if (plot.id === ferry.berthPlotId || plot.isFerryBerth) return 'ferry';
  const onIsland = manifest.regions.some(region => region.landGroup === ferry.islandLandGroup
    && (region.plots.includes(plot.id) || (!plot.custom && !plot.overflow && region.zones.includes(plot.zone))));
  return onIsland || (plot.x >= ferry.seMinX && plot.z >= ferry.seMinZ) ? 'se' : 'main';
}

function lerpAngle(a, b, t) {
  const tau = Math.PI * 2;
  const delta = ((b - a + Math.PI) % tau + tau) % tau - Math.PI;
  return a + delta * t;
}

function ferryCatmull(points, u) {
  const last = points.length - 1;
  const index = Math.min(0.999999, clampUnit(u)) * last;
  const i = Math.floor(index), t = index - i;
  const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(last, i + 2)];
  return b.map((v, axis) => {
    const p = a[axis], q = c[axis], r = d[axis];
    return 0.5 * (2 * v + (-p + q) * t + (2 * p - 5 * v + 4 * q - r) * t ** 2 + (-p + 3 * v - 3 * q + r) * t ** 3);
  });
}

function cruiseYaw(points, u, delta = 0.005) {
  const [x0, z0] = ferryCatmull(points, u - delta);
  const [x1, z1] = ferryCatmull(points, u + delta);
  return Math.atan2(z1 - z0, -(x1 - x0));
}

export function sampleWorldFerryPose(manifest, direction, rawU) {
  const ferry = manifest.ferry;
  if (!ferry) return null;
  const westbound = direction === 'se_to_main';
  const points = westbound ? ferry.seToMainCruise : ferry.mainToSeCruise;
  const from = ferry.docks[westbound ? 'se' : 'main'].berth;
  const to = ferry.docks[westbound ? 'main' : 'se'].berth;
  const u = clampUnit(Number.isFinite(rawU) ? rawU : 0);
  const departureEnd = westbound ? 0.08 : 0.16;
  const arrivalStart = westbound ? 0.88 : 0.86;
  const y = lerp(from.y, to.y, u);
  if (u < departureEnd) {
    const fraction = u / departureEnd, t = smoothstep(fraction);
    const [x, z] = points[0];
    const yaw = westbound ? from.yaw : lerpAngle(from.yaw, cruiseYaw(points, 0, 0.01), smoothstep(clampUnit((t - 0.58) / 0.42)));
    return { x: lerp(from.x, x, t), y, z: lerp(from.z, z, t), yaw, speed: (westbound ? 0 : 0.22) + Math.sin(fraction * Math.PI) * 0.35 };
  }
  if (u > arrivalStart) {
    const fraction = (u - arrivalStart) / (1 - arrivalStart), t = smoothstep(fraction);
    const [x, z] = points.at(-1);
    return { x: lerp(x, to.x, t), y, z: lerp(z, to.z, t), yaw: to.yaw, speed: Math.sin(fraction * Math.PI) * 0.35 };
  }
  const fraction = (u - departureEnd) / (arrivalStart - departureEnd);
  const t = smoothstep(fraction);
  const [x, z] = ferryCatmull(points, t);
  let yaw = cruiseYaw(points, t);
  const turnStart = westbound ? 0.78 : 0.74;
  if (westbound && t < 0.15) yaw = lerpAngle(from.yaw, yaw, smoothstep(t / 0.15));
  else if (t > turnStart) yaw = lerpAngle(yaw, to.yaw, smoothstep((t - turnStart) / (1 - turnStart)));
  return { x, y, z, yaw, speed: 0.25 + 0.75 * Math.sin(fraction * Math.PI) };
}

export function getWorldFerryDeckPos(manifest, pose, deckAnchor) {
  if (!manifest.ferry || !pose) return null;
  const [x, y, z] = coordinates(deckAnchor, 3) ? deckAnchor : manifest.ferry.defaultDeckAnchor;
  const cos = Math.cos(pose.yaw), sin = Math.sin(pose.yaw);
  return [pose.x + x * cos + z * sin, pose.y + y, pose.z - x * sin + z * cos];
}

export function createWorldRouter(manifest, assignments = new Map(), { doorHeight, sampleWalkY } = {}) {
  const roadKey = id => `NODE:${id}`;
  const doorKey = id => `PLOT:${id}`;
  const nodes = new Map(Object.entries(manifest.walkNodes).map(([id, node]) => [roadKey(id), node]));
  const adj = new Map([...nodes.keys()].map(id => [id, []]));
  function addEdge(from, to, kind = 'walk', arch) {
    const a = nodes.get(from), b = nodes.get(to);
    if (!a || !b) return;
    const distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    adj.get(from).push({ from, to, distance, kind, arch });
    adj.get(to).push({ from: to, to: from, distance, kind, arch });
  }
  for (const edge of manifest.walkEdges) {
    if (Array.isArray(edge)) addEdge(roadKey(edge[0]), roadKey(edge[1]));
    else addEdge(roadKey(edge.from), roadKey(edge.to), edge.kind, edge.arch);
  }
  const plots = new Map(manifest.plots.map(plot => [plot.id, plot]));
  for (const [, info] of assignments) plots.set(info.plot.id, info.plot);
  for (const [id, plot] of plots) {
    const dKey = doorKey(id);
    nodes.set(dKey, worldDoorPos(manifest, plot, doorHeight).pos);
    adj.set(dKey, []);
    const targetRoad = Object.hasOwn(manifest.walkNodes, plot.roadNode) ? plot.roadNode : manifest.door.fallbackNode;
    addEdge(dKey, roadKey(targetRoad));
  }

  function shortestChain(start, goal, landOnly = false) {
    if (!nodes.has(start) || !nodes.has(goal)) return null;
    const distances = new Map([[start, 0]]);
    const previous = new Map();
    const unvisited = new Set(nodes.keys());
    while (unvisited.size) {
      let best, distance = Infinity;
      for (const id of unvisited) {
        const d = distances.get(id) ?? Infinity;
        if (d < distance) { best = id; distance = d; }
      }
      if (best === undefined) break;
      if (best === goal) {
        const chain = [];
        for (let edge = previous.get(goal); edge; edge = previous.get(edge.from)) chain.push(edge);
        return chain.reverse();
      }
      unvisited.delete(best);
      for (const edge of adj.get(best)) {
        if (landOnly && edge.kind === 'ferry') continue;
        const nextDistance = distance + edge.distance;
        if (unvisited.has(edge.to) && nextDistance < (distances.get(edge.to) ?? Infinity)) {
          distances.set(edge.to, nextDistance);
          previous.set(edge.to, edge);
        }
      }
    }
    return null;
  }

  const ferry = manifest.ferry;
  function expandEdge(edge) {
    const a = nodes.get(edge.from), b = nodes.get(edge.to);
    if (ferry && edge.kind === 'ferry') {
      const direction = edge.from === roadKey(ferry.docks.main.walkNode) ? 'main_to_se' : 'se_to_main';
      const points = [{ ...a }];
      for (let i = 1; i < 24; i++) {
        const pose = sampleWorldFerryPose(manifest, direction, i / 24);
        points.push({ x: pose.x, y: Math.max(0.55, pose.y + 1.4), z: pose.z });
      }
      return points;
    }
    return expandWorldWalkSegment(manifest, a, b, edge.arch, sampleWalkY);
  }

  function expandChain(chain, allWalk = false) {
    const legs = [];
    for (const edge of chain) {
      let leg = legs.at(-1);
      const kind = allWalk ? 'walk' : edge.kind;
      if (leg?.kind !== kind) {
        if (leg) leg.pts.push({ ...nodes.get(edge.from) });
        leg = { kind, pts: [] };
        legs.push(leg);
      }
      leg.pts.push(...expandEdge(edge));
    }
    if (legs.length) legs.at(-1).pts.push({ ...nodes.get(chain.at(-1).to) });
    return legs;
  }

  const endpoint = id => plots.has(id) ? doorKey(id) : roadKey(id);
  function findJourney(fromPlotId, toPlotId) {
    const start = endpoint(fromPlotId), goal = endpoint(toPlotId);
    if (!nodes.has(start) || !nodes.has(goal)) return null;
    if (start === goal) return { legs: [] };
    if (ferry && plots.has(fromPlotId) && plots.has(toPlotId)) {
      const fromDock = plotSideForWorldFerry(manifest, plots.get(fromPlotId));
      const toDock = plotSideForWorldFerry(manifest, plots.get(toPlotId));
      const walk = (from, to) => {
        const chain = shortestChain(from, to, true);
        return chain && expandChain(chain, true);
      };
      const dockKey = side => roadKey(ferry.docks[side].walkNode);
      if (fromDock === toDock) {
        const legs = walk(start, goal);
        return legs && { legs };
      }
      if (toDock === 'ferry') {
        const legs = walk(start, dockKey(fromDock));
        return legs && { legs: [...legs, { kind: 'board', dock: fromDock }] };
      }
      if (fromDock === 'ferry') {
        const legs = walk(dockKey(toDock), goal);
        return legs && { legs: [{ kind: 'disembark', dock: toDock }, ...legs] };
      }
      const departure = walk(start, dockKey(fromDock));
      const arrival = walk(dockKey(toDock), goal);
      if (!departure || !arrival) return null;
      return { legs: [
        ...departure, { kind: 'board', dock: fromDock }, { kind: 'sail', fromDock, toDock },
        { kind: 'disembark', dock: toDock }, ...arrival,
      ] };
    }
    const chain = shortestChain(start, goal);
    return chain ? { legs: expandChain(chain) } : null;
  }

  function findPath(fromPlotId, toPlotId) {
    const start = endpoint(fromPlotId), goal = endpoint(toPlotId);
    if (start === goal) {
      const point = nodes.get(start);
      return point ? [{ ...point }] : null;
    }
    const chain = shortestChain(start, goal);
    return chain ? [...chain.flatMap(expandEdge), { ...nodes.get(goal) }] : null;
  }
  return { findPath, findJourney };
}

export function resolveWorldMapFacts(manifest, scenes, savedBucket, { otherThemePlotIds } = {}) {
  const { scenes: overrides, plots: plotConfigs, copies: themeCopies } = normalizeThemeBucket(savedBucket);
  const { assignments, unplacedScenes } = assignWorldPlots(manifest, scenes, overrides, { plotConfigs, themeCopies, otherThemePlotIds });
  const placements = new Map();
  for (const entry of assignments.values()) {
    if (!entry.isCopy) placements.set(entry.scene.id, {
      plot: entry.plot.id, zone: entry.plot.zone, districtName: entry.district?.name,
    });
  }
  for (const item of unplacedScenes) {
    if (item.hiddenByUser) placements.set(item.id, { hidden: true });
  }
  const router = createWorldRouter(manifest, assignments);
  return {
    placements,
    journeyKinds(fromId, toId) {
      const from = placements.get(fromId)?.plot, to = placements.get(toId)?.plot;
      return from && to ? router.findJourney(from, to)?.legs.map(leg => leg.kind) ?? [] : [];
    },
  };
}
