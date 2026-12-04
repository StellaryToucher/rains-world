import { getRuntimeEnv, houseModuleUrl } from '../core/runtime-env.js';
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { disposeObject3D } from '../scenes/generic-scene-adapter.js';
import { createMiniSceneManager, createPlotGuideOverlay, createWorldPropManager, createWorldDragController } from './mini-loader.js';
import { assignWorldPlots, createWorldRouter, expandWorldWalkSegment, isWorldFloatingSpot, validateWorldManifest, worldDoorPos } from './map-engine.js';
import { getWorldRevision, hasWorldCatalogApi } from './world-manifests.js';
import {
  buildLayoutState, clearSceneLayoutOverride, clearThemeLayoutOverrides,
  createStudioBindings, setSceneLayoutOverride, swapOrMoveScenePlot,
} from './layout-overrides.js';

function todFromClock(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 5) return 2;
  if (h < 6.5) return 2 - (h - 5) / 1.5;
  if (h < 8) return 1 - (h - 6.5) / 1.5;
  if (h < 16) return 0;
  if (h < 17.5) return (h - 16) / 1.5;
  if (h < 19) return 1 + (h - 17.5) / 1.5;
  return 2;
}

function sceneLabel(scene) {
  return typeof scene.name === 'string' ? scene.name : (scene.name?.zh || scene.name?.en || scene.id);
}

const WORLD_VIEW_VALUES = ['explode', 'stack', 'f1', 'f2'];
const WORLD_WALL_VALUES = ['cutaway', 'low', 'full'];
const WORLD_ROOF_VALUES = ['open', 'semi', 'full'];

function normalizeWorldCap(raw, allowed) {
  if (raw === true) return true;
  if (!Array.isArray(raw)) return false;
  const list = [...new Set(raw.filter(v => allowed.includes(v)))];
  return list.length ? list : false;
}

function worldCapAllows(cap, value, allowed) {
  return Array.isArray(cap) ? cap.includes(value) : cap === true && allowed.includes(value);
}

function pickWorldSetting(cap, preferred, fallback, allowed) {
  if (!cap) return undefined;
  if (preferred && worldCapAllows(cap, preferred, allowed)) return preferred;
  if (fallback && worldCapAllows(cap, fallback, allowed)) return fallback;
  return Array.isArray(cap) ? cap[0] : allowed[0];
}

export function createWorldMapShell({
  manifest,
  sceneList = [],
  sceneRegistry = null,
  residentKey = '',
  options = {},
  lighting,
  renderPreset,
  hooks,
  getOtherThemePlotIds = null,
  onPose = () => {},
  onWalk = () => {},
  onArrive = () => {},
  onSettingChange = () => {},
}) {
  const { id: theme, ground, camera, districts } = manifest;
  const group = new THREE.Group();
  const overflowLayer = new THREE.Group();
  const miniLayer = new THREE.Group();
  const propLayer = new THREE.Group();
  const miniManager = createMiniSceneManager(miniLayer, sceneRegistry);
  let viewsCap = false;
  let wallsCap = false;
  let roofCap = false;
  const settings = {
    time: options.time || 'auto',
    weather: options.weather === 'rain' ? 'rain' : 'clear',
  };
  function syncSetting(key, value) {
    if (key === 'view' && worldCapAllows(viewsCap, value, WORLD_VIEW_VALUES)) {
      settings.view = value;
      onSettingChange('view', value);
    } else if (key === 'walls' && worldCapAllows(wallsCap, value, WORLD_WALL_VALUES)) {
      settings.walls = value;
      onSettingChange('walls', value);
    } else if (key === 'roof' && worldCapAllows(roofCap, value, WORLD_ROOF_VALUES)) {
      settings.roof = value;
      onSettingChange('roof', value);
    }
  }
  const hook = hooks?.({ group, overflowLayer, miniManager, manifest, syncSetting }) ?? {};
  const hookCaps = hook.capabilities && typeof hook.capabilities === 'object' ? hook.capabilities : {};
  viewsCap = typeof hook.setView === 'function' ? normalizeWorldCap(hookCaps.views, WORLD_VIEW_VALUES) : false;
  wallsCap = typeof hook.setWalls === 'function' ? normalizeWorldCap(hookCaps.walls, WORLD_WALL_VALUES) : false;
  roofCap = typeof hook.setRoof === 'function' ? normalizeWorldCap(hookCaps.roof, WORLD_ROOF_VALUES) : false;
  const floorsCap = Boolean(hookCaps.floors);
  if (viewsCap) settings.view = pickWorldSetting(viewsCap, options.view ?? hook.initialSettings?.view, 'stack', WORLD_VIEW_VALUES);
  if (wallsCap) settings.walls = pickWorldSetting(wallsCap, options.walls ?? hook.initialSettings?.walls, 'full', WORLD_WALL_VALUES);
  if (roofCap) settings.roof = pickWorldSetting(roofCap, options.roof ?? hook.initialSettings?.roof, 'full', WORLD_ROOF_VALUES);
  group.add(overflowLayer, miniLayer, propLayer);
  const defaultY = () => ground.landY;
  const isFloating = plot => isWorldFloatingSpot(manifest, plot);
  const propManager = createWorldPropManager(propLayer, { defaultY });
  let disposed = false;

  let routeLine = null;
  function clearRouteLine() {
    if (!routeLine) return;
    group.remove(routeLine);
    routeLine.geometry.dispose();
    routeLine.material.dispose();
    routeLine = null;
  }

  function buildRouteRibbon(curve) {
    clearRouteLine();
    const pts = curve.getSpacedPoints(72);
    const positions = [], indices = [];
    const up = new THREE.Vector3(0, 1, 0), tang = new THREE.Vector3(), side = new THREE.Vector3();
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      tang.subVectors(next, prev).normalize();
      side.crossVectors(up, tang).normalize().multiplyScalar(0.28);
      const p = pts[i];
      positions.push(p.x - side.x, p.y + 0.14, p.z - side.z, p.x + side.x, p.y + 0.14, p.z + side.z);
      if (i > 0) {
        const a = (i - 1) * 2, b = a + 1, c = i * 2, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    routeLine = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: '#ffe28a', transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
    }));
    group.add(routeLine);
  }

  let assignments = new Map();
  let currentPlots = manifest.plots;
  let unplacedScenes = [];
  let infoByKey = new Map();
  let router = null;
  let rooms = [];
  let spots = [];
  let lastCatalog = sceneList || [];
  let activeResidentKey = residentKey;
  let travel = null;
  let hostCtx = null;
  let tod = settings.time === 'day' ? 0 : settings.time === 'dusk' ? 1 : settings.time === 'night' ? 2 : todFromClock();
  let rain = settings.weather === 'rain' ? 1 : 0;

  let currentKey = residentKey;
  let charPos = [...ground.safeCharPos];
  let charYaw = 0;
  let charOnMap = false;
  const worldSpots = Array.isArray(manifest.spots) ? manifest.spots : [];
  let currentWorldSpot = '';
  let worldSpotPresentation = {};

  function findWorldSpot(query) {
    if (typeof query !== 'string' || !query.trim() || !worldSpots.length) return null;
    const exact = worldSpots.find(s => s.id === query);
    if (exact) return exact;
    const key = query.trim().toLowerCase();
    return worldSpots.find(s => s.id.toLowerCase() === key
      || s.label.toLowerCase() === key
      || s.aliases?.some(a => a.toLowerCase() === key)) ?? null;
  }

  function applyWorldSpotPose(ws, presentation = {}) {
    const bedPose = ws?.pose === 'lie' ? presentation.bedPose : undefined;
    const petSleep = presentation.petPosture === 'sleep';
    const petSit = presentation.petPosture === 'sit' && (ws?.pose ?? 'stand') === 'stand';
    const pose = bedPose === 'sit' ? 'sit' : (petSit ? 'sit' : (ws?.pose ?? 'stand'));
    onPose(pose, {
      seat: ws?.seatHeight ?? (pose === 'sit' ? 0.46 : 0),
      sleeping: bedPose === 'sleep' || petSleep,
    });
  }

  function doorAnchorFor(info) {
    const { pos, yaw } = worldDoorPos(manifest, info.plot);
    return { position: [pos.x, pos.y, pos.z], yaw };
  }

  function syncCatalog(nextList, nextResidentKey = activeResidentKey) {
    lastCatalog = nextList || [];
    activeResidentKey = nextResidentKey;
    const res = assignWorldPlots(manifest, lastCatalog, null, { otherThemePlotIds: getOtherThemePlotIds?.(theme) });
    currentPlots = res.plots;
    assignments = res.assignments;
    unplacedScenes = res.unplacedScenes || [];
    infoByKey = new Map();
    rooms = [];
    spots = [];
    for (const info of assignments.values()) {
      infoByKey.set(info.key, info);
      const assetKey = info.sourceKey || info.key;
      const label = sceneLabel(info.scene);
      const spotCount = info.scene.spots?.length || 0;
      const coverPath = info.scene.cover;
      const coverUrl = coverPath
        ? `/scenes/${encodeURIComponent(assetKey)}/${coverPath.split('/').map(encodeURIComponent).join('/')}?revision=${encodeURIComponent(info.scene.revision ?? 0)}`
        : '';
      rooms.push({
        id: info.key, name: info.isCopy ? `${label} · 复刻` : label,
        en: `${info.plot.id} · ${info.district.name}${info.isCopy ? ' · 建筑复刻' : (spotCount ? ` · ${spotCount} 个点位` : '')}`,
        icon: info.district.icon, floor: 1, defaultSpot: info.key, sceneKey: info.key,
        enterKey: assetKey, isCopy: Boolean(info.isCopy),
        district: info.district.name, coverUrl, resident: !info.isCopy && info.key === activeResidentKey,
      });
      if (!info.isCopy) spots.push({ id: info.key, room: info.key, label });
    }
    for (const ws of worldSpots) {
      if (!spots.some(s => s.id === ws.id)) spots.push({ ...ws, room: ws.room || '' });
    }
    router = createWorldRouter(manifest, assignments);
    hook.onSyncCatalog?.(res);
    plotGuides.syncPlots(currentPlots, new Set(assignments.keys()));
    miniManager.syncAssignments(assignments);
    studio?.syncPropsNow?.();

    if (!travel) placeCharacter(currentWorldSpot || activeResidentKey, worldSpotPresentation);
  }

  function getLayoutState(sceneKey) {
    const state = buildLayoutState({
      theme,
      sceneKey,
      assignments,
      plots: currentPlots,
      districts,
      sceneLabel,
    });
    if (state) state.fit = miniManager.getFitForKey(sceneKey);
    return state;
  }

  function setLayoutOverride(sceneKey, patch = {}) {
    if (!sceneKey || !infoByKey.has(sceneKey)) return null;
    if (typeof patch.plot === 'string' && patch.plot.trim()) {
      swapOrMoveScenePlot(theme, sceneKey, patch.plot.trim(), assignments);
    }
    const rest = {};
    if ('pos' in patch) rest.pos = patch.pos;
    if ('rotateDeg' in patch) rest.rotateDeg = patch.rotateDeg;
    if ('scale' in patch) rest.scale = patch.scale;
    if (Object.keys(rest).length) setSceneLayoutOverride(theme, sceneKey, rest);
    syncCatalog(lastCatalog, activeResidentKey);
    return getLayoutState(sceneKey);
  }

  const plotGuides = createPlotGuideOverlay(group, manifest.plots, {
    isFloating,
    hasNativeProp: hook.hasNativeProp,
    islandHalf: ground.slabHalf,
  });
  const studio = createStudioBindings({
    theme,
    districts,
    getPlots: () => currentPlots,
    getAssignments: () => assignments,
    getUnplaced: () => unplacedScenes,
    getCatalog: () => lastCatalog,
    syncAll: () => syncCatalog(lastCatalog, activeResidentKey),
    guideOverlay: plotGuides,
    propManager,
    defaultY,
    defaultSpawnPos: opts => hook.defaultSpawnPos?.(opts, hostCtx) ?? [ground.safeCharPos[0], ground.safeCharPos[2]],
    sceneLabel,
  });
  const dragCtrl = createWorldDragController({
    getPlots: () => currentPlots,
    clampLimit: ground.clampLimit,
    defaultY,
    getInfoByKey: () => infoByKey,
    getPropByUid: uid => studio.getPropByUid(uid),
    getScenePickables: () => miniManager.getPickables(),
    setLivePosition: (key, x, y, z) => miniManager.setLivePosition(key, x, y, z),
    setLivePlotPosition: (pid, x, y, z) => plotGuides.setLivePlotPosition(pid, x, y, z),
    setLivePropPosition: (uid, x, y, z) => propManager.setLivePropPosition(uid, x, y, z),
    setLayoutOverride,
    updatePlotOverride: (pid, patch) => studio.updatePlot(pid, patch),
    updatePropOverride: (uid, patch) => studio.updateProp(uid, patch),
    createPlot: opts => studio.createPlot(opts),
    guideOverlay: plotGuides,
    propManager,
  });

  function resetLayoutOverride(sceneKey) {
    const info = infoByKey.get(sceneKey);
    clearSceneLayoutOverride(theme, sceneKey, info?.placement?.defaultPlotId || null);
    syncCatalog(lastCatalog, activeResidentKey);
    return getLayoutState(sceneKey);
  }

  function resetAllLayoutOverrides(opts) {
    clearThemeLayoutOverrides(theme, opts);
    syncCatalog(lastCatalog, activeResidentKey);
  }

  syncCatalog(sceneList, residentKey);
  const ready = hook.ready && Promise.resolve(hook.ready).then(value => {
    if (!disposed) plotGuides.syncPlots(currentPlots, new Set(assignments.keys()));
    return value;
  });

  function setResidentKey(key, spotId = '', presentation = {}) {
    activeResidentKey = key;
    for (const r of rooms) r.resident = (!r.isCopy && r.id === key);
    if (!travel) placeCharacter(key === '' && spotId ? spotId : key, presentation);
  }

  function travelBetween(fromKey, toKey, onDone) {
    clearRouteLine();
    currentWorldSpot = '';
    const fromInfo = (fromKey && infoByKey.get(fromKey)) || (currentKey && infoByKey.get(currentKey)) || null;
    const toInfo = infoByKey.get(toKey);
    const rawPts = fromInfo && toInfo && fromInfo.key !== toInfo.key
      ? router.findPath(fromInfo.plot.id, toInfo.plot.id) : null;
    if (!rawPts || rawPts.length < 2) {
      if (toInfo) {
        currentKey = toInfo.key;
        charOnMap = true;
        const a = doorAnchorFor(toInfo);
        charPos = a.position; charYaw = a.yaw;
      }
      onDone?.();
      return false;
    }
    const points = rawPts.map(({ x, y, z }) => new THREE.Vector3(x, y, z));
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.25);
    const totalLen = Math.max(2, curve.getLength());
    const duration = Math.max(2.6, Math.min(5.6, totalLen / 11.5));
    buildRouteRibbon(curve);
    const p0 = curve.getPoint(0);
    charPos = [p0.x, p0.y, p0.z];
    charOnMap = true;
    travel = { fromKey: fromInfo.key, toKey: toInfo.key, curve, u: 0, duration, onDone };
    onPose('stand');
    onWalk(toInfo.key, `去${sceneLabel(toInfo.scene)}`);
    return true;
  }

  function cancelTravel() {
    travel = null;
    clearRouteLine();
  }

  const descriptor = {
    id: `__world_map_${theme}__`,
    isWorldMap: true,
    worldMapTheme: theme,
    name: manifest.displayName || manifest.name,
    get rooms() { return rooms; },
    get spots() { return spots; },
    get defaultSpot() { return currentKey || ''; },
    demoScript: [],
    capabilities: {
      views: viewsCap, walls: wallsCap, roof: roofCap, floors: floorsCap,
      perBuildingCutaway: typeof hook.setCutawayFocus === 'function',
      weather: ['clear', 'rain'], dayNight: true, bedPose: false, companionMirror: false, lightsAmbient: false,
    },
    camera,
    lighting,
  };

  function targetTod() {
    return settings.time === 'day' ? 0 : settings.time === 'dusk' ? 1 : settings.time === 'night' ? 2 : todFromClock();
  }

  function advance({ dt, frame }) {
    const tGoal = settings.time === 'auto' ? (frame % 60 === 1 ? todFromClock() : tod) : targetTod();
    tod += (tGoal - tod) * (1 - Math.exp(-dt * 2.4));
    const rGoal = settings.weather === 'rain' ? 1 : 0;
    rain += (rGoal - rain) * (1 - Math.exp(-dt * 2.5));

    let moving = false;
    const moveVec = { x: 0, z: 0 };
    let onStair = false;
    if (travel) {
      const prevX = charPos[0], prevZ = charPos[2];
      travel.u = Math.min(1, travel.u + dt / travel.duration);
      if (travel.polyline) {
        const edgeFrac = Math.min(0.18, 0.35 / Math.max(0.5, travel.duration));
        let frac = travel.u;
        if (edgeFrac > 0.001) {
          // Smooth gentle acceleration/deceleration at ends, steady walk speed in the middle
          const u = travel.u;
          const mid = 1 - 2 * edgeFrac;
          const totalArea = edgeFrac + mid;
          if (u < edgeFrac) frac = (0.5 * u * u / edgeFrac) / totalArea;
          else if (u <= 1 - edgeFrac) frac = (0.5 * edgeFrac + (u - edgeFrac)) / totalArea;
          else {
            const rem = 1 - u;
            frac = 1 - (0.5 * rem * rem / edgeFrac) / totalArea;
          }
        }
        const sample = sampleWalkPolyline(travel.polyline, frac * travel.polyline.totalLen);
        charPos = sample.pos;
        const targetYaw = Math.atan2(sample.tx, sample.tz);
        const diff = Math.atan2(Math.sin(targetYaw - charYaw), Math.cos(targetYaw - charYaw));
        charYaw += diff * Math.min(1, dt * 14);
        onStair = sample.onStair;
      } else {
        const smooth = travel.u * travel.u * (3 - 2 * travel.u);
        const pt = travel.curve.getPoint(smooth);
        const tan = travel.curve.getTangent(smooth);
        charPos = [pt.x, pt.y, pt.z];
        charYaw = Math.atan2(tan.x, tan.z);
      }
      moveVec.x = charPos[0] - prevX;
      moveVec.z = charPos[2] - prevZ;
      moving = true;
      if (travel.u >= 1) {
        const finished = travel;
        travel = null;
        clearRouteLine();
        if (finished.toWorldSpot) {
          const ws = finished.toWorldSpot;
          currentKey = '';
          currentWorldSpot = ws.id;
          worldSpotPresentation = finished.presentation || {};
          charPos = [...ws.position];
          charYaw = ws.yaw ?? 0;
          applyWorldSpotPose(ws, worldSpotPresentation);
          onArrive({
            room: ws.room || '', spot: ws.id,
            activity: '', emoji: '', since: new Date(),
          }, true);
        } else {
          currentKey = finished.toKey;
          currentWorldSpot = '';
          const info = infoByKey.get(currentKey);
          onArrive({
            room: currentKey, spot: currentKey,
            activity: info ? `刚走到${sceneLabel(info.scene)}` : '',
            emoji: '👣', since: new Date(),
          }, true);
        }
        finished.onDone?.();
      }
    }

    const activeFloor = travel
      ? (charPos[1] >= 2.2 ? 2 : 1)
      : (findWorldSpot(currentWorldSpot)?.floor ?? 1);
    return {
      lighting: { tod, rain, fogColor: hook.onFogCompute?.({ tod, rain }) },
      placement: { position: charPos, yaw: charYaw, moving, turnRate: 0, onStair, moveVec, visible: Boolean(travel || charOnMap), floor: activeFloor },
    };
  }

  let elapsed = 0;
  function update(frame) {
    const { dt, night, camDir, hovered, selected } = frame;
    elapsed += dt;
    const duskAmt = tod < 1 ? tod : Math.max(0, 2 - tod);
    const nightAmt = Math.max(0, tod - 1);
    const glowFactor = Math.max(duskAmt * 0.78, nightAmt);
    plotGuides.setNight(glowFactor);
    hook.update?.({ ...frame, elapsed, tod, rain, duskAmt, nightAmt, glowFactor, charPos, charOnMap, charMoving: Boolean(travel), activeSpot: currentWorldSpot });
    miniManager.syncLightingAndHighlights(night, camDir, {
      elapsed,
      residentKey: activeResidentKey,
      hoveredKey: hovered,
      selectedKey: selected,
    });
  }

  const ray = new THREE.Raycaster();
  function pick({ origin, direction }) {
    ray.ray.origin.fromArray(origin);
    ray.ray.direction.fromArray(direction);
    const hit = ray.intersectObjects(miniManager.getPickables(), false)[0];
    return hit?.object.userData.roomId ?? null;
  }

  function getRoomLabel(id) {
    const info = infoByKey.get(id);
    if (!info) return null;
    const h = miniManager.getHeightForKey(id);
    return { position: [info.plot.x, info.plot.padY + h + 1.05, info.plot.z], visible: true };
  }

  function getRoomFocusHint(id) {
    const info = infoByKey.get(id);
    if (!info) return null;
    const { distance, minElevation, targetYOffset } = camera.roomFocus;
    const hint = { target: [info.plot.x, info.plot.padY + targetYOffset, info.plot.z], distance, minElevation };
    return hook.getRoomFocusHint?.(info, hint) ?? hint;
  }

  function getFollowCameraHint() {
    const hint = {
      target: [charPos[0], charPos[1] + 1.0, charPos[2]],
      position: charPos.map((coordinate, axis) => coordinate + camera.followOffset[axis]),
    };
    return hook.getFollowCameraHint?.(charPos, hint) ?? hint;
  }

  function placeCharacter(key, presentation = {}) {
    const info = key ? infoByKey.get(key) : null;
    if (info) {
      const anchor = doorAnchorFor(info);
      currentKey = info.key;
      currentWorldSpot = '';
      worldSpotPresentation = {};
      charOnMap = true;
      charPos = anchor.position;
      charYaw = anchor.yaw;
      onPose('stand');
      return;
    }
    const ws = typeof key === 'string' && key ? findWorldSpot(key) : null;
    if (ws) {
      currentKey = '';
      currentWorldSpot = ws.id;
      worldSpotPresentation = presentation || {};
      charOnMap = true;
      charPos = [...ws.position];
      charYaw = ws.yaw ?? 0;
      applyWorldSpotPose(ws, worldSpotPresentation);
      return;
    }
    if (key === '') {
      const defSpot = findWorldSpot(manifest.defaultSpot) || worldSpots[0] || null;
      currentKey = '';
      if (defSpot) {
        currentWorldSpot = defSpot.id;
        worldSpotPresentation = presentation || {};
        charOnMap = true;
        charPos = [...defSpot.position];
        charYaw = defSpot.yaw ?? 0;
        applyWorldSpotPose(defSpot, worldSpotPresentation);
      } else {
        currentWorldSpot = '';
        worldSpotPresentation = {};
        charOnMap = true;
        charPos = [...ground.safeCharPos];
        charYaw = 0;
        onPose('stand');
      }
      return;
    }
    currentKey = '';
    currentWorldSpot = '';
    worldSpotPresentation = {};
    charOnMap = false;
    charPos = [...ground.safeCharPos];
    charYaw = 0;
  }

  function buildWalkPolyline(rawPoints, stairFlags = []) {
    const pts = [];
    const segStair = [];
    for (let i = 0; i < rawPoints.length; i++) {
      const p = rawPoints[i];
      const prev = pts.at(-1);
      if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) < 0.05) continue;
      if (prev) {
        const horiz = Math.hypot(p[0] - prev[0], p[2] - prev[2]);
        const dy = Math.abs(p[1] - prev[1]);
        segStair.push(Boolean(stairFlags[i - 1]) || (dy > 0.45 && dy / Math.max(0.1, horiz) > 0.32));
      }
      pts.push([p[0], p[1], p[2]]);
    }
    if (pts.length < 2) return null;
    const cumLen = [0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      cumLen.push(cumLen[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    return { pts, cumLen, segStair, totalLen: cumLen.at(-1) };
  }

  function sampleWalkPolyline(poly, dist) {
    const d = Math.max(0, Math.min(poly.totalLen, dist));
    let i = 1;
    while (i < poly.cumLen.length - 1 && poly.cumLen[i] < d) i++;
    const segStart = poly.cumLen[i - 1];
    const segLen = Math.max(1e-5, poly.cumLen[i] - segStart);
    const t = Math.max(0, Math.min(1, (d - segStart) / segLen));
    const a = poly.pts[i - 1], b = poly.pts[i];
    const tx = b[0] - a[0], tz = b[2] - a[2];
    return {
      pos: [a[0] + tx * t, a[1] + (b[1] - a[1]) * t, a[2] + tz * t],
      tx: Math.hypot(tx, tz) > 1e-4 ? tx : Math.sin(charYaw),
      tz: Math.hypot(tx, tz) > 1e-4 ? tz : Math.cos(charYaw),
      onStair: Boolean(poly.segStair[i - 1]),
    };
  }

  function pickWalkNodeCandidates(pos, explicitNode) {
    const walkNodes = manifest.walkNodes;
    if (!walkNodes) return [];
    if (Array.isArray(explicitNode)) {
      const valid = explicitNode.filter(id => typeof id === 'string' && Object.hasOwn(walkNodes, id));
      if (valid.length) return valid;
    } else if (typeof explicitNode === 'string' && Object.hasOwn(walkNodes, explicitNode)) {
      return [explicitNode];
    }
    const entries = Object.entries(walkNodes);
    if (!entries.length) return [];
    const [x, y, z] = pos;
    const scored = entries.map(([id, n]) => ({
      id,
      dy: Math.abs((n.y ?? 0) - y),
      d2: Math.hypot(n.x - x, n.z - z),
    }));
    const sameFloor = scored.filter(item => item.dy <= 0.85);
    const pool = sameFloor.length ? sameFloor : scored;
    pool.sort((a, b) => (a.d2 + a.dy * 4) - (b.d2 + b.dy * 4));
    const best = pool[0].d2 + pool[0].dy * 4;
    return pool.filter(item => (item.d2 + item.dy * 4) <= best + 1.25).slice(0, 3).map(item => item.id);
  }

  function expandArchPartial(fromPos, toPos) {
    const edges = Array.isArray(manifest.walkEdges) ? manifest.walkEdges : [];
    for (const edge of edges) {
      if (Array.isArray(edge) || !edge.arch || !Array.isArray(edge.arch.a) || !Array.isArray(edge.arch.b)) continue;
      const arch = edge.arch;
      const [ax, az] = arch.a, [bx, bz] = arch.b;
      const dx = bx - ax, dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-4) continue;
      const proj = p => ((p[0] - ax) * dx + (p[2] - az) * dz) / lenSq;
      const perp = p => Math.abs((p[0] - ax) * dz - (p[2] - az) * dx) / Math.sqrt(lenSq);
      const t0 = proj(fromPos), t1 = proj(toPos);
      if (t0 >= -0.05 && t0 <= 1.05 && t1 >= -0.05 && t1 <= 1.05 && perp(fromPos) <= 0.65 && perp(toPos) <= 0.65) {
        const hasSlope = Number.isFinite(arch.startY) && Number.isFinite(arch.endY);
        const steps = Math.max(4, Math.round(Math.abs(t1 - t0) * (arch.steps || 14)));
        const pts = [];
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const t = Math.max(0, Math.min(1, t0 + (t1 - t0) * u));
          const deckBase = hasSlope ? arch.startY + (arch.endY - arch.startY) * t : arch.baseY;
          pts.push([
            ax + dx * t,
            deckBase + arch.rise * Math.sin(Math.PI * t),
            az + dz * t,
          ]);
        }
        return pts;
      }
    }
    return null;
  }

  function findWorldSpotPolyline(fromPos, toSpot, fromSpot) {
    const directDist = Math.hypot(toSpot.position[0] - fromPos[0], toSpot.position[1] - fromPos[1], toSpot.position[2] - fromPos[2]);
    const sameRoomShort = fromSpot && fromSpot.room && fromSpot.room === toSpot.room
      && (fromSpot.floor ?? 1) === (toSpot.floor ?? 1)
      && Math.hypot(toSpot.position[0] - fromPos[0], toSpot.position[2] - fromPos[2]) <= 4.5
      && Math.abs(toSpot.position[1] - fromPos[1]) <= 0.35;
    if (sameRoomShort || !router || !manifest.walkNodes || !Object.keys(manifest.walkNodes).length) {
      return buildWalkPolyline([fromPos, toSpot.position]);
    }

    const startIds = pickWalkNodeCandidates(fromPos, fromSpot?.walkNode);
    const endIds = pickWalkNodeCandidates(toSpot.position, toSpot.walkNode);
    let best = null;
    for (const sId of startIds) {
      const sNode = manifest.walkNodes[sId];
      const leadDist = Math.hypot(sNode.x - fromPos[0], sNode.y - fromPos[1], sNode.z - fromPos[2]);
      for (const eId of endIds) {
        const eNode = manifest.walkNodes[eId];
        const tailDist = Math.hypot(toSpot.position[0] - eNode.x, toSpot.position[1] - eNode.y, toSpot.position[2] - eNode.z);
        const journey = router.findJourney(sId, eId);
        if (!journey) continue;
        const pts = [];
        const stairFlags = [];
        const leadArch = expandArchPartial(fromPos, [sNode.x, sNode.y, sNode.z]);
        if (leadArch) {
          for (let i = 0; i < leadArch.length; i++) {
            if (i > 0) stairFlags.push(false);
            pts.push(leadArch[i]);
          }
        } else {
          pts.push([fromPos[0], fromPos[1], fromPos[2]]);
          if (leadDist >= 0.05) {
            stairFlags.push(false);
            pts.push([sNode.x, sNode.y, sNode.z]);
          }
        }
        let pathLen = leadDist + tailDist;
        for (const leg of journey.legs) {
          const isStair = leg.kind === 'stair';
          for (let i = 0; i < leg.pts.length; i++) {
            const p = leg.pts[i];
            const prev = pts.at(-1);
            const seg = prev ? Math.hypot(p.x - prev[0], p.y - prev[1], p.z - prev[2]) : 0;
            if (seg < 0.05) continue;
            pathLen += seg;
            stairFlags.push(isStair);
            pts.push([p.x, p.y, p.z]);
          }
        }
        const tailArch = expandArchPartial([eNode.x, eNode.y, eNode.z], toSpot.position);
        if (tailArch) {
          for (let i = 1; i < tailArch.length; i++) {
            stairFlags.push(false);
            pts.push(tailArch[i]);
          }
        } else if (tailDist >= 0.05) {
          stairFlags.push(false);
          pts.push([...toSpot.position]);
        }
        if (!best || pathLen < best.pathLen) {
          best = { pathLen, pts, stairFlags };
        }
      }
    }
    if (best && best.pts.length >= 2) {
      return buildWalkPolyline(best.pts, best.stairFlags);
    }
    if (directDist < 0.08) return null;
    return buildWalkPolyline([fromPos, toSpot.position]);
  }

  function goToWorldSpot(ws, presentation = {}) {
    if (!ws) return false;
    if (travel && travel.toWorldSpot?.id === ws.id) {
      travel.presentation = { ...(presentation || {}) };
      return true;
    }
    if (!travel && currentWorldSpot === ws.id) {
      worldSpotPresentation = presentation || {};
      charPos = [...ws.position];
      charYaw = ws.yaw ?? 0;
      applyWorldSpotPose(ws, worldSpotPresentation);
      return true;
    }
    const dist = Math.hypot(ws.position[0] - charPos[0], ws.position[1] - charPos[1], ws.position[2] - charPos[2]);
    if (!charOnMap || dist <= 0.08) {
      cancelTravel();
      placeCharacter(ws.id, presentation);
      onArrive({ room: ws.room || '', spot: ws.id, activity: '', emoji: '', since: new Date() }, false);
      return true;
    }
    const fromSpot = !travel && currentWorldSpot ? findWorldSpot(currentWorldSpot) : null;
    cancelTravel();
    const polyline = findWorldSpotPolyline(charPos, ws, fromSpot);
    if (!polyline) {
      placeCharacter(ws.id, presentation);
      onArrive({ room: ws.room || '', spot: ws.id, activity: '', emoji: '', since: new Date() }, false);
      return true;
    }
    const duration = Math.max(0.6, Math.min(13.5, polyline.totalLen / 3.2));
    charOnMap = true;
    travel = {
      fromKey: currentWorldSpot || currentKey,
      toKey: '',
      toWorldSpot: ws,
      presentation: presentation || {},
      polyline,
      u: 0,
      duration,
      onDone: null,
    };
    onPose('stand');
    onWalk(ws.room || '', ws.label);
    return true;
  }

  function startAt(key = activeResidentKey, presentation = {}) {
    cancelTravel();
    placeCharacter(key, presentation);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    hostCtx = null;
    cancelTravel();
    hook.dispose?.();
    plotGuides.dispose();
    propManager.dispose();
    miniManager.disposeAll();
    group.removeFromParent();
    group.clear();
  }

  function reloadFromLayoutStore() {
    syncCatalog(lastCatalog, activeResidentKey);
  }

  function getBackdropCaptureAnchor(sceneKey) {
    const info = infoByKey.get(sceneKey);
    if (!info) return null;
    const rotRad = ((info.placement?.rotateDeg || 0) * Math.PI) / 180;
    const anchor = {
      theme,
      position: [info.plot.x, info.plot.padY + 5.0, info.plot.z],
      yaw: (info.plot.faceYaw || 0) + rotRad,
      zoneKind: isFloating(info.plot) ? 'water' : info.district.backdropKind,
    };
    return hook.getBackdropCaptureAnchor?.(info, anchor) ?? anchor;
  }

  function setCaptureIsolation(sceneKey, hidden) {
    miniManager.setSceneHidden?.(sceneKey, hidden);
    plotGuides.setTempHidden?.(hidden);
  }

  const setView = viewsCap ? value => {
    if (!worldCapAllows(viewsCap, value, WORLD_VIEW_VALUES)) return;
    settings.view = value;
    hook.setView(value);
    onSettingChange('view', value);
  } : null;
  const setWalls = wallsCap ? value => {
    if (!worldCapAllows(wallsCap, value, WORLD_WALL_VALUES)) return;
    settings.walls = value;
    hook.setWalls(value);
    onSettingChange('walls', value);
  } : null;
  const setRoof = roofCap ? value => {
    if (!worldCapAllows(roofCap, value, WORLD_ROOF_VALUES)) return;
    settings.roof = value;
    hook.setRoof(value);
    onSettingChange('roof', value);
  } : null;

  return {
    descriptor, renderPreset, group, advance, update, dispose, pick,
    onAttach: ctx => {
      hostCtx = ctx;
      hook.onAttach?.(ctx);
    },
    onDetach: () => {
      hook.onDetach?.();
      hostCtx = null;
    },
    ready,
    whenBuildingsReady: opts => miniManager.whenBuildingsReady(opts),
    syncCatalog, setResidentKey, travelBetween, cancelTravel,
    reloadFromLayoutStore, getBackdropCaptureAnchor, setCaptureIsolation,
    getLayoutState, setLayoutOverride, resetLayoutOverride, resetAllLayoutOverrides,
    setDragMode: dragCtrl.setDragMode,
    pickDragTarget: dragCtrl.pickDragTarget,
    beginDrag: dragCtrl.beginDrag,
    moveDrag: dragCtrl.moveDrag,
    endDrag: dragCtrl.endDrag,
    beginDrawPlot: dragCtrl.beginDrawPlot,
    moveDrawPlot: dragCtrl.moveDrawPlot,
    endDrawPlot: dragCtrl.endDrawPlot,
    cancelDrawPlot: dragCtrl.cancelDrawPlot,
    getDrawPlaneY: dragCtrl.getDrawPlaneY,
    getPlotsState: studio.getPlotsState,
    getEmptyPlots: studio.getEmptyPlots,
    getUnplacedScenes: studio.getUnplacedScenes,
    getAvailableScenes: studio.getAvailableScenes,
    placeSceneOnPlot: studio.placeSceneOnPlot,
    unplaceScene: studio.unplaceScene,
    deleteSceneCopy: studio.deleteSceneCopy,
    createPlot: studio.createPlot,
    updatePlot: studio.updatePlot,
    deleteOrResetPlot: studio.deleteOrResetPlot,
    selectPlot: studio.selectPlot,
    getPlotFocusHint: studio.getPlotFocusHint,
    getPropsState: studio.getPropsState,
    addProp: studio.addProp,
    updateProp: studio.updateProp,
    duplicateProp: studio.duplicateProp,
    removeProp: studio.removeProp,
    selectProp: studio.selectProp,
    getPropFocusHint: studio.getPropFocusHint,
    isTraveling: () => Boolean(travel),
    getRooms: () => rooms,
    getSpots: () => spots,
    getActions: () => [],
    getSettings: () => ({ ...settings }),
    getPresence: () => {
      const spotObj = travel ? travel.toWorldSpot : findWorldSpot(currentWorldSpot);
      const room = travel ? (travel.toWorldSpot?.room || travel.toKey) : (currentKey || spotObj?.room || '');
      const spot = travel ? (travel.toWorldSpot?.id || travel.toKey) : (currentKey || currentWorldSpot);
      return {
        room,
        spot,
        arrived: !travel,
        outdoor: !travel && charOnMap && !currentKey,
        ...(currentWorldSpot || travel?.toWorldSpot ? { worldSpot: travel?.toWorldSpot?.id || currentWorldSpot } : {}),
        targetRoom: travel ? (travel.toWorldSpot?.room || travel.toKey) : currentKey,
      };
    },
    resolveTarget: id => spots.find(s => s.id === id) ?? findWorldSpot(id) ?? null,
    getSpotAnchor: id => {
      const info = infoByKey.get(id);
      if (info) return { ...doorAnchorFor(info), pose: 'stand', floor: 1, seatHeight: 0 };
      const ws = findWorldSpot(id);
      if (ws) return {
        position: [...ws.position],
        yaw: ws.yaw ?? 0,
        pose: ws.pose ?? 'stand',
        floor: ws.floor ?? 1,
        seatHeight: ws.seatHeight ?? (ws.pose === 'sit' ? 0.46 : 0),
      };
      if (id === '' && charOnMap && !currentKey) {
        return { position: [...charPos], yaw: charYaw, pose: 'stand', floor: 1, seatHeight: 0 };
      }
      return null;
    },
    startAt,
    goTo: (id, presentation = {}) => {
      const ws = findWorldSpot(id);
      if (ws) return goToWorldSpot(ws, presentation);
      cancelTravel();
      placeCharacter(id, presentation);
      return true;
    },
    applyTarget: (id, presentation = {}) => {
      const ws = findWorldSpot(id);
      if (ws) return goToWorldSpot(ws, presentation);
      cancelTravel();
      placeCharacter(id, presentation);
      return true;
    },
    setTime: v => { settings.time = v; onSettingChange('time', v); },
    setWeather: v => { settings.weather = v === 'rain' ? 'rain' : 'clear'; onSettingChange('weather', settings.weather); },
    ...(typeof hook.setCutawayFocus === 'function' ? { setCutawayFocus: targets => { hook.setCutawayFocus(targets); } } : {}),
    ...(setView ? { setView } : {}),
    ...(setWalls ? { setWalls } : {}),
    ...(setRoof ? { setRoof } : {}),
    getRoomLabel, getRoomFocusHint, getFollowCameraHint,
    isBubbleVisible: () => true,
    setTraces: () => {},
    getTraces: () => ({ note: '', weather: '' }),
  };
}

function buildDeclarativeRoads(manifest) {
  const MAX_ROAD_SEGMENTS = 16384;
  const material = new THREE.MeshStandardMaterial({ color: '#b3b0a2', roughness: 0.94, side: THREE.DoubleSide });
  const vertices = [];
  let segments = 0;
  for (const edge of manifest.walkEdges) {
    if (segments >= MAX_ROAD_SEGMENTS) break;
    if (edge.kind === 'ferry') continue;
    const [from, to] = Array.isArray(edge) ? edge : [edge.from, edge.to];
    const a = manifest.walkNodes[from], b = manifest.walkNodes[to];
    const points = [...expandWorldWalkSegment(manifest, a, b, edge.arch), b];
    for (let i = 1; i < points.length; i++) {
      if (segments >= MAX_ROAD_SEGMENTS) break;
      const p = points[i - 1], q = points[i];
      const dx = q.x - p.x, dz = q.z - p.z;
      const span = Math.hypot(dx, dz);
      if (!span) continue;
      const sx = -dz * 0.65 / span, sz = dx * 0.65 / span;
      const corners = [
        [p.x - sx, p.y + 0.025, p.z - sz], [p.x + sx, p.y + 0.025, p.z + sz],
        [q.x - sx, q.y + 0.025, q.z - sz], [q.x + sx, q.y + 0.025, q.z + sz],
      ];
      for (const index of [0, 1, 2, 2, 1, 3]) vertices.push(...corners[index]);
      segments++;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

// The host drives its hemisphere and directional lights from these day, dusk and night keys.
function createDeclarativeLighting(manifest) {
  const half = Math.max(16, Math.min(120, Math.ceil((manifest?.ground?.slabHalf ?? 42) * 1.15)));
  const sunScale = Math.max(1, half / 42);
  const landY = manifest?.ground?.landY ?? 0;
  const scalePos = ([x, y, z]) => [
    +(x * sunScale).toFixed(2),
    +(y * sunScale + landY).toFixed(2),
    +(z * sunScale).toFixed(2),
  ];
  return {
    keys: [
      { sunC: '#ffe4b7', sunI: 1.65, sunP: scalePos([-30, 44, 24]), sky: '#bce1ff', ground: '#839375', hemiI: 0.85,
        bounceC: '#fdf0d2', bounceI: 0.25, night: 0, top: '#82b9e5', bot: '#e2ecec' },
      { sunC: '#ffae78', sunI: 1.08, sunP: scalePos([-43, 17, 24]), sky: '#f1ac99', ground: '#917983', hemiI: 0.60,
        bounceC: '#f9bc9c', bounceI: 0.24, night: 0.5, top: '#696d9d', bot: '#f3b68b' },
      { sunC: '#9dbbff', sunI: 0.48, sunP: scalePos([28, 38, -20]), sky: '#5274ae', ground: '#334256', hemiI: 0.36,
        bounceC: '#6887c0', bounceI: 0.12, night: 1, top: '#111c39', bot: '#4b5a83' },
    ],
    rainTint: ['#687d97', '#aebfcd'],
    bouncePosition: [25, 22, 18],
    shadowTarget: [0, landY, 0],
    shadowBounds: { left: -half, right: half, top: half, bottom: -half, near: 1, far: Math.max(120, Math.ceil(half * 3.8)) },
    shadowBias: -0.00035,
    shadowNormalBias: 0.025,
    shadowRadius: 2.0,
    sunCastShadow: true,
  };
}

function setupDeclarativeWorld({ group, manifest }) {
  const terrain = new THREE.Group();
  group.add(terrain);
  const { landY, slabHalf, waterY } = manifest.ground;
  const top = new THREE.Mesh(
    new THREE.BoxGeometry(slabHalf * 2, 1.6, slabHalf * 2),
    new THREE.MeshStandardMaterial({ color: '#789866', roughness: 0.93 }),
  );
  top.position.y = landY - 0.8;
  top.receiveShadow = true;
  terrain.add(top, buildDeclarativeRoads(manifest));
  if (waterY !== undefined) {
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(slabHalf * 8, slabHalf * 8),
      new THREE.MeshStandardMaterial({ color: '#5596b2', roughness: 0.43 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = waterY;
    terrain.add(water);
  }
  let gltfRoots = [];
  let wrapper = null;
  let disposed = false;
  const ready = manifest.model.file ? loadModel() : Promise.resolve(true);

  async function loadModel() {
    const env = getRuntimeEnv();
    const useCatalogApi = typeof location !== 'undefined' && hasWorldCatalogApi();
    const base = useCatalogApi ? new URL(`/worlds/${encodeURIComponent(manifest.id)}/`, location.href)
      : new URL(houseModuleUrl(`./${encodeURIComponent(manifest.id)}/`, '/js/world-map/world-shell.js', import.meta.url));
    const rev = useCatalogApi ? getWorldRevision(manifest.id) : '';
    const draco = new DRACOLoader();
    draco.setDecoderPath(houseModuleUrl('../../vendor/three/addons/libs/draco/gltf/', '/js/world-map/world-shell.js', import.meta.url));
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(path => {
      const url = new URL(path, base);
      if (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === base.origin)) return path;
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || /%2f|%5c/i.test(url.pathname)) {
        throw new Error('glTF 资源必须位于当前世界包内');
      }
      if (rev && !url.searchParams.has('rev')) url.searchParams.set('rev', rev);
      return env.assetUrl(url.href);
    });
    try {
      const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
      const modelUrl = new URL(manifest.model.file, base);
      if (rev) modelUrl.searchParams.set('rev', rev);
      const gltf = await loader.loadAsync(modelUrl.href);
      if (disposed) {
        disposeObject3D(...gltf.scenes);
        return false;
      }
      gltfRoots = gltf.scenes;
      wrapper = new THREE.Group();
      wrapper.add(gltf.scene);
      const { scale, yaw, centerXZ, groundY, position } = manifest.model;
      if (Array.isArray(scale)) gltf.scene.scale.set(...scale);
      else if (scale !== undefined) gltf.scene.scale.setScalar(scale);
      if (yaw !== undefined) gltf.scene.rotation.y = yaw;
      wrapper.updateMatrixWorld(true);
      if (centerXZ || groundY !== undefined) {
        const box = new THREE.Box3().setFromObject(gltf.scene);
        if (!box.isEmpty()) {
          if (centerXZ) {
            const center = box.getCenter(new THREE.Vector3());
            gltf.scene.position.x -= center.x;
            gltf.scene.position.z -= center.z;
          }
          if (groundY !== undefined) gltf.scene.position.y += groundY - box.min.y;
        }
      }
      const castOpt = manifest.model.castShadow !== false;
      const recvOpt = manifest.model.receiveShadow !== false;
      gltf.scene.traverse(obj => {
        if (!obj.isMesh) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const translucent = mats.length > 0 && mats.every(m => m?.transparent && (m.opacity ?? 1) < 0.85);
        obj.receiveShadow = recvOpt;
        obj.castShadow = castOpt && !translucent;
      });
      if (position) wrapper.position.set(...position);
      group.add(wrapper);
      top.visible = false;
      return true;
    } catch (error) {
      if (!disposed) console.warn(`[world-map] ${manifest.id} 的 glTF 加载失败`, error);
      return false;
    } finally {
      draco.dispose();
    }
  }

  return {
    ready,
    dispose() {
      disposed = true;
      disposeObject3D(...[terrain, wrapper, ...gltfRoots].filter(Boolean));
      wrapper = null;
      gltfRoots = [];
    },
  };
}

const LIGHTING_KEY_FIELDS = ['sunC', 'sunI', 'sunP', 'sky', 'ground', 'hemiI', 'bounceC', 'bounceI', 'envI', 'exp', 'night', 'top', 'bot'];

// Expands flat shorthands (e.g. { sunI: 0, hemiI: 0, bounceI: 0 }) or partial
// keyframe tables on top of createDeclarativeLighting(manifest).
function resolveDeclarativeLighting(manifest, override) {
  const base = createDeclarativeLighting(manifest);
  if (!override || typeof override !== 'object') return base;
  const flatKeyPatch = {};
  for (const field of LIGHTING_KEY_FIELDS) {
    if (override[field] !== undefined) flatKeyPatch[field] = override[field];
  }
  const srcKeys = Array.isArray(override.keys) && override.keys.length ? override.keys : null;
  const keys = base.keys.map((fallbackKey, index) => {
    const src = srcKeys ? srcKeys[Math.min(index, srcKeys.length - 1)] : null;
    return { ...fallbackKey, ...(src && typeof src === 'object' ? src : {}), ...flatKeyPatch };
  });
  return {
    ...base,
    ...override,
    keys,
    rainTint: Array.isArray(override.rainTint) && override.rainTint.length >= 2 ? override.rainTint : base.rainTint,
    bouncePosition: Array.isArray(override.bouncePosition) && override.bouncePosition.length >= 3 ? override.bouncePosition : base.bouncePosition,
    shadowBounds: override.shadowBounds && typeof override.shadowBounds === 'object'
      ? { ...base.shadowBounds, ...override.shadowBounds }
      : base.shadowBounds,
    shadowTarget: Array.isArray(override.shadowTarget) && override.shadowTarget.length >= 3 ? override.shadowTarget : base.shadowTarget,
  };
}

export function mountDeclarativeWorldMap({ manifest: raw, lighting, ...params }) {
  const manifest = validateWorldManifest(raw);
  if (!manifest) throw new Error('世界清单校验失败');
  return createWorldMapShell({
    ...params,
    manifest,
    lighting: resolveDeclarativeLighting(manifest, lighting),
    hooks: setupDeclarativeWorld,
  });
}
