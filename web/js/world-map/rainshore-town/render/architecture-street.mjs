// Rainshore Town's north-bank shops and terraced apartments.
import * as THREE from 'three';
import { createBuilder } from './builder.mjs';
import { BOUNDS, ZONES } from './config.mjs';

const GRADE = BOUNDS.northSidewalkY;
const FLOOR = BOUNDS.shopFloorY;
const HALF_PI = Math.PI / 2;
const SLATE = '#46596e';
const COPING = '#70849a';
const STEEL = '#a8b6bf';
const IRON = '#43505a';
const CREAM = '#eee4cf';
const CEDAR = '#af8158';
const WALNUT = '#77533e';
const TEAL = '#3c767c';
const BRASS = '#a7834e';
const PALETTE = ['#c97163', '#dca568', '#e7c879', '#88a987', '#7da8b4', '#8c86ae', '#e0ad9e', '#e8ddd0'];
const midpoint = (a, b) => (a + b) * 0.5;
const TIMBER_SUBFLOOR = 0.082;
const glass = { opacity: 0.08 };
const detail = { castShadow: false };

function addPointLight(parent, position, color, baseIntensity, distance, indoor) {
  const light = new THREE.PointLight(color, baseIntensity, distance, 2);
  light.position.set(...position);
  parent.add(light);
  return { light, baseIntensity, floor: 1, indoor };
}

export function buildCommercialDistrict({ textures, glow }) {
  const builder = createBuilder({ glow, glowTexture: textures.softGlowSprite });
  const { box, rbox, cyl, orb, strut, tube, glassPane, glowDecal, sign, mat, group } = builder;
  const root = group(null, 'District · North Commercial Street');
  const commercialShells = [];
  const pointLights = [];
  const animations = [];
  const owned = [];
  const lamp = (color, emissive, night, day = night * 0.34) =>
    mat(color, { emissive, intensity: night, glow: { day, night } });
  const amber = lamp('#fff1cf', '#ffbe72', 1.55);
  const white = lamp('#fff7e2', '#fff1cc', 1.5, 0.86);
  const mint = lamp('#eafff8', '#96eee7', 1.65, 0.80);
  const chrome = mat(STEEL, { metalness: 0.68, roughness: 0.32 });
  const wood = mat('#f3c898', { map: textures.cedarPlank });
  const charred = mat('#9b8580', { map: textures.yakisugiWood });
  const plaster = mat('#fff3dc', { map: textures.plasterWall });
  const brick = mat('#db9a87', { map: textures.brickWall });
  const kawara = mat('#7790aa', { map: textures.roofTile });
  const tileWall = mat('#f1e8d5', { emissive: '#e2c69b', intensity: 0.13 });

  function pattern(draw, repeats = [1, 1]) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    draw(canvas.getContext('2d'));
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(...repeats);
    owned.push(map);
    return map;
  }

  function ceramic(grout, tones, rows, repeats) {
    const map = pattern(ctx => {
      ctx.fillStyle = grout;
      ctx.fillRect(0, 0, 256, 256);
      const h = 256 / rows;
      for (let row = 0; row < rows; row++) for (let col = 0; col < 6; col++) {
        const x = col * 64 - (row % 2) * 32;
        const y = row * h;
        ctx.fillStyle = tones[(col % 4 + row * 7) % tones.length];
        ctx.fillRect(x + 1, y + 1, 62, h - 2);
        ctx.fillStyle = '#ffffff48';
        ctx.fillRect(x + 3, y + 2, 58, 1.5);
      }
    }, repeats);
    return mat('#ffffff', { map, roughness: 0.46 });
  }

  function section(parent, name, x = 0, y = 0, z = 0, rotation = 0) {
    const object = group(parent, name, x, y, z, rotation);
    object.userData.preserveBatch = true;
    return object;
  }

  function moving(parent, name, x, y, z) {
    const object = section(parent, name, x, y, z);
    object.userData.skipAutoMerge = true;
    return object;
  }

  function building(id, name, roofY, twoStoreys = false) {
    const zone = ZONES[id];
    const main = group(root, name);
    const roof = section(main, name + ' roof');
    const shell = { id, roof: [roof], walls: [] };
    if (twoStoreys) shell.floor2 = [];
    commercialShells.push(shell);
    return { ...zone, main, roof, roofY, shell, x: midpoint(zone.minX, zone.maxX), z: midpoint(zone.minZ, zone.maxZ) };
  }

  // A wall's local +Z faces the street or alley. Coordinates in cutaway stay in world XZ.
  function wall(building, name, a, b, outward, floor = 1, parent = building.main) {
    const ry = Math.atan2(outward[0], outward[1]);
    const object = section(parent, name, midpoint(a[0], b[0]), 0, midpoint(a[1], b[1]), ry);
    building.shell.walls.push({ object, a, b, outward, floor, outer: true });
    return object;
  }

  const wallSpans = new WeakMap();

  function rectangleWalls(b, floor = 1, parent = b.main, { north = 0, south = 0 } = {}) {
    const { minX, maxX, minZ, maxZ } = b;
    const walls = {
      north: wall(b, 'North wall', [maxX, minZ], [minX, minZ], [0, -1], floor, parent),
      west: wall(b, 'West wall', [minX, minZ], [minX, maxZ], [-1, 0], floor, parent),
      east: wall(b, 'East wall', [maxX, maxZ], [maxX, minZ], [1, 0], floor, parent),
      south: wall(b, 'South storefront', [minX, maxZ], [maxX, maxZ], [0, 1], floor, parent),
    };
    const halfDepth = (maxZ - minZ) / 2;
    wallSpans.set(walls.west, [-halfDepth + north, halfDepth - south]);
    wallSpans.set(walls.east, [-halfDepth + south, halfDepth - north]);
    return walls;
  }

  function panel(parent, x0, x1, y0, y1, depth, material, z = -depth / 2) {
    const span = wallSpans.get(parent);
    if (span) {
      x0 = Math.max(x0, span[0]);
      x1 = Math.min(x1, span[1]);
    }
    if (x0 >= x1) return;
    box(parent, midpoint(x0, x1), midpoint(y0, y1), z, x1 - x0, y1 - y0, depth, material);
  }

  function surface(parent, x, y, z, w, h, material, { ry = 0, rx = 0, rz = 0, geometry } = {}) {
    const geo = geometry ?? new THREE.PlaneGeometry(1, 1);
    owned.push(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.scale.set(w, h, 1);
    parent.add(mesh);
    return mesh;
  }

  function artwork(texture, color = '#ffffff', emission = null, night = 1.1) {
    return mat(color, emission ? {
      map: texture, emissiveMap: texture, emissive: emission, intensity: night,
      glow: { day: night * 0.20, night }, roughness: 0.52,
    } : { map: texture });
  }

  function wash(parent, x, y, z, w, h, color, opacity = 0.30, orientation = { horizontal: true }) {
    return glowDecal(parent, x, y, z, w, h, { color, opacity, ...orientation });
  }

  function bar(parent, x, y, z, length, material = amber, alongZ = false) {
    const ry = alongZ ? HALF_PI : 0;
    box(parent, x, y + 0.034, z, length + 0.09, 0.045, 0.112, '#a9b4b6', { ry });
    rbox(parent, x, y, z, length, 0.044, 0.073, 0.017, material, { ry, ...detail });
  }

  function pendant(parent, x, y, z, material = amber, drop = 0.28, size = 0.12) {
    strut(parent, [x, y + 0.04, z], [x, y + drop, z], 0.009, IRON, { ...detail, nonSolid: true });
    cyl(parent, x, y + 0.035, z, size * 0.49, size * 1.02, size * 0.55, '#8f7256', { ...detail, nonSolid: true });
    orb(parent, x, y - size * 0.13, z, size * 0.83, size * 0.60, size * 0.83, material, { ...detail, nonSolid: true });
  }

  function barPendant(parent, x, z, y, ceiling, shadeRadius) {
    strut(parent, [x, y + 0.065, z], [x, ceiling, z], 0.009, IRON, { ...detail, nonSolid: true });
    cyl(parent, x, ceiling - 0.021, z, 0.052, 0.052, 0.042, BRASS, { ...detail, nonSolid: true });
    cyl(parent, x, y + 0.056, z, 0.043, shadeRadius, 0.13, BRASS, { segments: 12, openEnded: true, nonSolid: true });
    cyl(parent, x, y - 0.006, z, shadeRadius * 0.89, shadeRadius * 0.96, 0.012, amber, { segments: 12, ...detail, nonSolid: true });
    orb(parent, x, y - 0.041, z, 0.034, 0.059, 0.034, amber, { ...detail, nonSolid: true });
  }

  function framedSign(parent, label, x, y, z, w, h, options) {
    box(parent, x, y, z, w, h, 0.038, WALNUT);
    sign(parent, label, x, y, z + 0.036, w - 0.068, h - 0.060, options);
  }

  function deck(parent, b, y, color, height = 0.12, inset = 0.08) {
    box(parent, midpoint(b.minX, b.maxX), y - height / 2, midpoint(b.minZ, b.maxZ),
      b.maxX - b.minX - 2 * inset, height, b.maxZ - b.minZ - 2 * inset, color);
  }

  function boards(parent, x, y, z, width, depth, color = WALNUT) {
    // Plank bottoms are 18 mm below the finish. Leave 25 mm to the backing
    // and another 17 mm between the backing and the structural subfloor.
    box(parent, x, y - 0.016, z, width, 0.018, depth, color);
    const count = Math.ceil(width / 0.19);
    for (let i = 0; i < count; i++) {
      const w = width / count;
      box(parent, x - width / 2 + w * (i + 0.5), y - 0.009, z, w - 0.005, 0.018, depth - 0.032,
        ['#886344', '#936d4e', '#a47852', '#997051'][i % 4], { ...detail, nonSolid: true });
    }
  }

  function condenser(parent, x, y, z, width = 0.80, rotation = 0) {
    const unit = group(parent, 'Louvered condenser', x, y, z, rotation);
    for (const fx of [-0.31, 0.31]) box(unit, fx * width, 0.040, 0, 0.13, 0.08, 0.54, IRON);
    rbox(unit, 0, 0.29, 0, width, 0.46, 0.42, 0.025, '#bdc7c8');
    for (let i = -3; i <= 3; i++) box(unit, 0, 0.285 + i * 0.046, 0.216, width - 0.09, 0.017, 0.018, '#71868d', detail);
    const fans = width > 0.95 ? [-width * 0.23, width * 0.23] : [0];
    for (const fx of fans) {
      cyl(unit, fx, 0.291, 0.233, 0.143, 0.143, 0.013, '#526271', { rx: HALF_PI });
      cyl(unit, fx, 0.291, 0.25, 0.038, 0.038, 0.012, chrome, { rx: HALF_PI });
      for (let i = -3; i <= 3; i++) {
        const offset = i * 0.034;
        box(unit, fx + offset, 0.291, 0.248, 0.009, 2 * Math.sqrt(0.135 ** 2 - offset ** 2), 0.009, STEEL, detail);
      }
    }
  }

  function edgeFrame(outline, i) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const previous = outline[(i + outline.length - 1) % outline.length];
    const next = outline[(i + 2) % outline.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const start = Math.atan2(a[1] - previous[1], a[0] - previous[0]);
    const end = Math.atan2(next[1] - b[1], next[0] - b[0]);
    return {
      x: midpoint(a[0], b[0]), z: midpoint(a[1], b[1]),
      length: Math.hypot(b[0] - a[0], b[1] - a[1]), angle,
      startMiter: Math.tan((angle - start) / 2), endMiter: Math.tan((end - angle) / 2),
    };
  }

  function miteredStrip(parent, edge, y, height, depth, color, offset = 0, radius = 0) {
    const { x, z, length, angle, startMiter, endMiter } = edge;
    const centerX = x - Math.sin(angle) * offset;
    const centerZ = z + Math.cos(angle) * offset;
    const mesh = radius
      ? rbox(parent, centerX, y, centerZ, length, height, depth, radius, color, { ry: -angle })
      : box(parent, centerX, y, centerZ, length, height, depth, color, { ry: -angle });
    mesh.geometry = mesh.geometry.clone();
    owned.push(mesh.geometry);
    const position = mesh.geometry.attributes.position;
    const normal = mesh.geometry.attributes.normal;
    for (let i = 0; i < position.count; i++) {
      const u = position.getX(i) * mesh.scale.x / length + 0.5;
      const v = position.getZ(i) * mesh.scale.z + offset;
      const miter = THREE.MathUtils.lerp(startMiter, -endMiter, u);
      position.setX(i, position.getX(i) + miter * v / mesh.scale.x);
      const nx = normal.getX(i) / (1 - (startMiter + endMiter) * v / length);
      normal.setXYZ(i, nx, normal.getY(i), normal.getZ(i) - nx * miter * mesh.scale.z / mesh.scale.x);
    }
  }

  function insetOutline(outline, inset) {
    return outline.map((p, i) => {
      const { angle, startMiter } = edgeFrame(outline, i);
      return [p[0] + inset * (Math.cos(angle) * startMiter - Math.sin(angle)),
        p[1] + inset * (Math.sin(angle) * startMiter + Math.cos(angle))];
    });
  }

  function roofEdge(parent, edge, y, height = 0.23) {
    miteredStrip(parent, edge, y + height / 2, height, 0.132, SLATE);
    miteredStrip(parent, edge, y + height + 0.021, 0.054, 0.176, COPING, 0, 0.011);
  }

  function flatRoof(b) {
    const roofTop = b.roofY + 0.012;
    deck(b.roof, b, roofTop, SLATE, 0.182, 0.04);
    const { minX: x0, maxX: x1, minZ: z0, maxZ: z1 } = b;
    const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    corners.forEach((_, i) => roofEdge(b.roof, edgeFrame(corners, i), b.roofY - 0.018, 0.248));
    for (let x = x0 + 0.32; x < x1 - 0.17; x += 0.46) {
      box(b.roof, x + 0.012, roofTop + 0.002, b.z, 0.023, 0.046, z1 - z0 - 0.34, '#53677d', detail);
    }
  }

  function skylight(parent, x, y, z, w, d, lit = white) {
    rbox(parent, x, y + 0.075, z, w + 0.15, 0.15, d + 0.15, 0.02, COPING);
    box(parent, x, y + 0.156, z, w, 0.018, d, lit, detail);
    for (const dx of [-w / 2, 0, w / 2]) box(parent, x + dx, y + 0.182, z, 0.034, 0.035, d + 0.03, IRON);
    for (const dz of [-d / 2, d / 2]) for (const dx of [-w / 4, w / 4]) {
      box(parent, x + dx, y + 0.182, z + dz, w / 2 - 0.034, 0.035, 0.034, IRON);
    }
  }

  function framePane(parent, x0, x1, bottom, top, z, material = IRON, opts = glass) {
    if (x1 - x0 <= 0.046) {
      box(parent, midpoint(x0, x1), midpoint(bottom, top), z, x1 - x0 + 0.046, top - bottom + 0.038, 0.066, material);
      return;
    }
    glassPane(parent, midpoint(x0, x1), midpoint(bottom, top), z, x1 - x0 - 0.046, top - bottom - 0.038, opts);
    for (const x of [x0, x1]) box(parent, x, midpoint(bottom, top), z, 0.046, top - bottom + 0.038, 0.066, material);
    for (const y of [bottom, top]) box(parent, midpoint(x0, x1), y, z, x1 - x0 - 0.046, 0.038, 0.066, material);
  }

  function cup(parent, x, y, z, color = CREAM, coffee = false) {
    cyl(parent, x, y + 0.033, z, 0.046, 0.033, 0.064, color, { segments: 8, openEnded: true, ...detail, nonSolid: true });
    cyl(parent, x, y + (coffee ? 0.050 : 0.012), z, coffee ? 0.041 : 0.035, 0.033, 0.012,
      coffee ? '#69442e' : color, { segments: 8, ...detail, nonSolid: true });
    const handle = new THREE.TorusGeometry(0.023, 0.007, 4, 8);
    const hMesh = surface(parent, x + 0.047, y + 0.034, z, 1, 1, mat(color), { geometry: handle });
    hMesh.userData.visitorNonSolid = true;
  }

  function stackedBowls(parent, x, y, z, count, radius = 0.105, color = CREAM) {
    for (let i = 0; i < count; i++) {
      cyl(parent, x, y + 0.023 + i * 0.025, z, radius, radius * 0.55, 0.046, color,
        { segments: 10, openEnded: true, ...detail, nonSolid: true });
    }
    cyl(parent, x, y + count * 0.025 - 0.012, z, radius * 0.64, radius * 0.53, 0.018, color, { segments: 10, ...detail, nonSolid: true });
  }

  function stool(parent, x, y, z, seatHeight, seat = CEDAR) {
    cyl(parent, x, y + seatHeight - 0.028, z, 0.165, 0.159, 0.056, seat, { segments: 12, nonSolid: true });
    cyl(parent, x, y + seatHeight * 0.48, z, 0.077, 0.048, seatHeight * 0.87, WALNUT, { segments: 8, nonSolid: true });
    cyl(parent, x, y + 0.06, z, 0.11, 0.148, 0.095, WALNUT, { segments: 8, nonSolid: true });
    cyl(parent, x, y + 0.20, z, 0.119, 0.119, 0.023, IRON, { segments: 8, nonSolid: true });
  }

  function plant(parent, x, y, z, scale = 1, pot = '#b18064') {
    cyl(parent, x, y + 0.115 * scale, z, 0.145 * scale, 0.10 * scale, 0.23 * scale, pot, { segments: 10, nonSolid: true });
    cyl(parent, x, y + 0.234 * scale, z, 0.139 * scale, 0.139 * scale, 0.016, '#685849', { segments: 10, nonSolid: true });
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.40;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const height = (0.33 + (i % 3) * 0.063) * scale;
      const leaf = orb(parent, x + dx * 0.15 * scale, y + height, z + dz * 0.15 * scale,
        0.038 * scale, 0.14 * scale, 0.071 * scale, ['#668866', '#7c9b65', '#4a775d'][i % 3], { ...detail, lowPoly: true, nonSolid: true });
      leaf.quaternion.setFromUnitVectors(Y_AXIS, new THREE.Vector3(dx * 0.85, 0.6, dz * 0.85).normalize());
    }
  }

  function table(parent, x, y, z, w, d, height, color, legColor = IRON) {
    const top = y + height;
    rbox(parent, x, top - 0.025, z, w, 0.05, d, 0.017, color);
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      box(parent, x + dx * (w / 2 - 0.074), midpoint(y, top), z + dz * (d / 2 - 0.064),
        0.049, height - 0.03, 0.049, legColor);
    }
    return top;
  }

  function bottle(parent, x, y, z, color, scale = 1, cap = CREAM) {
    cyl(parent, x, y + 0.061 * scale, z, 0.035 * scale, 0.037 * scale, 0.122 * scale, color, { segments: 7, ...detail, nonSolid: true });
    cyl(parent, x, y + 0.137 * scale, z, 0.021 * scale, 0.035 * scale, 0.032 * scale, color, { segments: 7, ...detail, nonSolid: true });
    cyl(parent, x, y + 0.163 * scale, z, 0.020 * scale, 0.020 * scale, 0.023 * scale, cap, { segments: 7, ...detail, nonSolid: true });
    box(parent, x, y + 0.061 * scale, z + 0.037 * scale, 0.051 * scale, 0.047 * scale, 0.004, CREAM, { ...detail, nonSolid: true });
  }

  function espresso(parent, x, y, z) {
    rbox(parent, x, y + 0.19, z, 0.56, 0.38, 0.35, 0.036, chrome);
    box(parent, x, y + 0.145, z + 0.183, 0.49, 0.16, 0.013, IRON);
    box(parent, x, y + 0.041, z + 0.22, 0.52, 0.039, 0.13, chrome);
    for (const dx of [-0.11, 0.11]) {
      cyl(parent, x + dx, y + 0.18, z + 0.209, 0.042, 0.037, 0.034, chrome);
      strut(parent, [x + dx, y + 0.175, z + 0.22], [x + dx, y + 0.17, z + 0.30], 0.014, WALNUT, detail);
      cyl(parent, x + dx, y + 0.082, z + 0.23, 0.036, 0.027, 0.054, CREAM);
    }
    for (let i = 0; i < 4; i++) cyl(parent, x + 0.17, y + 0.403 + i * 0.029, z, 0.042, 0.036, 0.038, CREAM, detail);
    box(parent, x, y + 0.30, z + 0.181, 0.16, 0.042, 0.009, mint, detail);
  }

  function duct(parent, x, y, z, height = 0.39) {
    cyl(parent, x, y + height * 0.5, z, 0.083, 0.083, height, chrome);
    cyl(parent, x, y + height, z, 0.071, 0.13, 0.092, COPING);
    cyl(parent, x, y + 0.024, z, 0.132, 0.145, 0.048, SLATE);
  }

  const Y_AXIS = new THREE.Vector3(0, 1, 0);

  // The machiya's north and side walls expose clapboards below plaster infill.
  function buildRamen() {
    const b = building('ramen', '雨岸拉麺 · 深夜食堂', 3.31);
    const walls = rectangleWalls(b);
    const props = section(b.main, 'Hinoki bar and open kitchen');
    const width = b.maxX - b.minX;
    const depth = b.maxZ - b.minZ;
    const eaves = b.roofY;
    const ridge = 4.82;
    const span = depth / 2 + 0.31;
    const pitch = Math.atan2(ridge - eaves, span);
    deck(props, b, FLOOR - TIMBER_SUBFLOOR, '#88817a', 0.058);
    boards(props, b.x, FLOOR, b.z, width - 0.18, depth - 0.16, CEDAR);

    for (const face of ['north', 'west', 'east']) {
      const side = walls[face];
      const w = face === 'north' ? width : depth - 0.38;
      const lowerWidth = face === 'north' ? width : depth - 0.30;
      const upperOffset = face === 'north' ? 0 : face === 'west' ? -0.01 : 0.01;
      const upperWidth = face === 'north' ? width : depth - 0.32;
      panel(side, -lowerWidth / 2, lowerWidth / 2, GRADE, 1.22, 0.15, charred);
      panel(side, upperOffset - upperWidth / 2, upperOffset + upperWidth / 2, 1.22, eaves + 0.17, 0.15, plaster);
      for (let y = 0.42; y < 1.22; y += 0.134) box(side, 0, y, 0.011, w, 0.023, 0.035, WALNUT);
      for (const x of [-w / 2 + 0.07, 0, w / 2 - 0.07]) {
        panel(side, x - 0.058, x + 0.058, FLOOR - 0.012, eaves + 0.16, 0.18, WALNUT, 0.012);
      }
      for (const y of [1.22, eaves + 0.10]) box(side, 0, y, 0.027, w + 0.020, 0.094, 0.18, WALNUT);
    }
    const front = walls.south;
    const door = [-0.60, 1.00];
    for (const [a, c] of [[-width / 2, door[0]], [door[1], width / 2]]) {
      panel(front, a, c, GRADE, 0.88, 0.15, charred);
      for (let y = 0.42; y < 0.90; y += 0.135) box(front, midpoint(a, c), y, 0.016, c - a, 0.023, 0.038, WALNUT);
      framePane(front, a + 0.11, c - 0.11, 0.91, 2.35, -0.072, WALNUT);
      for (let x = a + 0.18; x < c - 0.13; x += 0.17) box(front, x, 1.62, -0.045, 0.021, 1.43, 0.024, WALNUT);
      box(front, midpoint(a, c), 1.24, -0.037, c - a, 0.025, 0.033, WALNUT);
    }
    panel(front, -width / 2, width / 2, 2.36, eaves + 0.15, 0.17, plaster);
    for (const x of [-2.53, ...door, 2.53]) {
      panel(front, x - 0.052, x + 0.052, FLOOR - 0.012, eaves + 0.134, 0.19, WALNUT, 0.016);
    }
    for (const y of [2.35, 3.08]) box(front, 0, y, 0.004, width + 0.016, 0.125, 0.19, WALNUT);
    for (const x0 of [-1.17, 0.89]) {
      const doorWidth = 0.70;
      framePane(front, x0, x0 + doorWidth, FLOOR + 0.03, 2.32, 0.043, WALNUT);
      for (let i = 1; i <= 7; i++) box(front, x0 + i * doorWidth / 8 + 0.010, 1.34, 0.051, 0.012, 1.89, 0.028, WALNUT);
      for (const y of [0.59, 1.08, 1.98]) box(front, x0 + doorWidth / 2, y, 0.054, doorWidth, 0.039, 0.036, WALNUT);
    }
    sign(front, '雨岸拉麺 · 深夜食堂', 0.12, 2.95, 0.034, 2.16, 0.30,
      { bg: '#574436', color: '#fff0d2', border: '#ae8e67', glow: { day: 0.15, night: 0.57 } });

    const noren = artwork(textures.ramenNoren);
    noren.side = THREE.DoubleSide;
    strut(front, [-0.70, 2.40, 0.147], [1.11, 2.40, 0.147], 0.022, CEDAR);
    for (let i = 0; i < 4; i++) {
      const hinge = moving(front, 'Split indigo noren ' + (i + 1), -0.46 + i * 0.439, 2.398, 0.156);
      hinge.userData.visitorNonSolid = true;
      const cloth = new THREE.PlaneGeometry(0.419, 0.47, 8, 4);
      const pos = cloth.getAttribute('position');
      const uv = cloth.getAttribute('uv');
      for (let v = 0; v < pos.count; v++) {
        const u = uv.getX(v);
        const drop = 1 - uv.getY(v);
        pos.setY(v, pos.getY(v) - 0.235 + 0.008 * Math.cos(u * 11 + i) * drop);
        pos.setZ(v, 0.020 * Math.sin(u * Math.PI * 2) * drop);
        uv.setX(v, (i + u) / 4);
      }
      cloth.computeVertexNormals();
      const norenMesh = surface(hinge, 0, 0, 0, 1, 1, noren, { geometry: cloth });
      norenMesh.userData.visitorNonSolid = true;
      animations.push(elapsed => {
        hinge.rotation.x = 0.055 + 0.12 * Math.sin(elapsed * 2.05 + i * 0.85);
        hinge.rotation.z = 0.024 * Math.sin(elapsed * 1.67 + i * 1.23);
      });
    }

    for (const x of [-14.7, -10.9]) {
      builder.bambooLantern(front, x - b.x, 2.48, 0.41,
        { radius: 0.17, height: 0.35, withCord: 0.21, capColor: WALNUT, ribColor: '#81543b' });
      wash(front, x - b.x, GRADE + 0.011, 0.67, 1.71, 1.22, '#ffb674', 0.40);
    }

    for (const direction of [-1, 1]) {
      const z = b.z + direction * span / 2;
      const roofLength = Math.hypot(span, ridge - eaves);
      const sheet = box(b.roof, b.x, midpoint(ridge, eaves), z, width + 0.56, 0.125, roofLength,
        kawara, { rx: direction * pitch });
      // Cut the ridge ends vertically while keeping the original eaves and tile UVs.
      sheet.geometry = sheet.geometry.clone();
      owned.push(sheet.geometry);
      const position = sheet.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        const localZ = position.getZ(i);
        if (localZ * direction < 0) {
          position.setZ(i, localZ - position.getY(i) * 0.125 * Math.tan(direction * pitch) / roofLength);
        }
      }
      for (let i = 0; i < 18; i++) {
        const x = b.x - 2.73 + i * 0.32;
        strut(b.roof, [x, eaves - 0.107, b.z + direction * (span + 0.05)],
          [x, ridge - 0.13, b.z], 0.036, CEDAR);
        strut(b.roof, [x, eaves + 0.069, b.z + direction * span],
          [x, ridge + 0.069, b.z], 0.035, ['#4c5f75', '#43566c', '#506378'][i % 3]);
        cyl(b.roof, x, eaves + 0.065, b.z + direction * (span + 0.012),
          0.055, 0.055, 0.035, SLATE, { rx: HALF_PI });
      }
      box(b.roof, b.x, eaves - 0.029, b.z + direction * span, width + 0.58, 0.103, 0.105, '#70563f');
    }
    for (const x of [b.minX + 0.07, b.maxX - 0.07]) {
      const gable = new THREE.Shape();
      gable.moveTo(-depth / 2, eaves - 0.04);
      gable.lineTo(0, ridge - 0.15);
      gable.lineTo(depth / 2, eaves - 0.04);
      gable.closePath();
      const face = x < b.x ? -1 : 1;
      surface(b.roof, x, 0, b.z, 1, 1, plaster, { ry: face * HALF_PI, geometry: new THREE.ShapeGeometry(gable) });
      for (const dz of [-1.72, -0.86, 0, 0.86, 1.72]) {
        const top = ridge - 0.19 - Math.abs(dz) * Math.tan(pitch);
        box(b.roof, x + face * 0.014, midpoint(eaves, top), b.z + dz, 0.081, top - eaves, 0.067, WALNUT);
      }
    }
    const ridgeProfile = Array.from({ length: 41 }, (_, i) => {
      const u = i / 20 - 1;
      const flare = Math.max(0, (Math.abs(u) - 0.88) / 0.12);
      return [b.x + u * (width / 2 + 0.38), ridge + 0.098 + 0.032 * u ** 2 + 0.10 * flare ** 2, b.z];
    });
    tube(b.roof, ridgeProfile, 0.106, SLATE, { tubularSegments: 48, radialSegments: 12 });
    for (const x of [b.minX - 0.30, b.maxX + 0.30]) {
      rbox(b.roof, x, ridge + 0.17, b.z, 0.085, 0.23, 0.27, 0.033, COPING);
      cyl(b.roof, x, ridge + 0.22, b.z, 0.062, 0.062, 0.099, SLATE, { rz: HALF_PI });
    }

    box(front, 0, 2.70, 0.34, width + 0.28, 0.089, 0.72, kawara, { rx: 0.22 });
    for (let i = 0; i < 18; i++) {
      const x = -2.58 + i * 0.305;
      strut(front, [x, 2.83, 0.013], [x, 2.667, 0.704], 0.032, SLATE);
    }
    const copper = '#ac795c';
    strut(front, [-2.75, 2.62, 0.72], [2.75, 2.58, 0.72], 0.043, copper);
    tube(front, [[2.60, 2.59, 0.72], [2.60, 2.50, 0.56], [2.60, 2.34, 0.12], [2.60, 0.34, 0.12]], 0.034, copper);
    bar(front, 0, 2.585, 0.35, 3.84);
    wash(props, b.x, FLOOR + 0.018, -7.87, 4.6, 3.08, '#ffcf98', 0.34);
    box(b.roof, b.x, 3.35, -8.67, width - 0.13, 0.10, 0.13, WALNUT);
    for (const x of [-14.0, -12.6, -11.29]) barPendant(b.roof, x, -8.67, 2.38, 3.30, 0.164);

    const counterZ = -8.67;
    const top = FLOOR + 0.99;
    rbox(props, -12.76, top - 0.042, counterZ, 3.90, 0.086, 0.65, 0.026, wood);
    box(props, -12.76, FLOOR + 0.43, counterZ - 0.075, 3.77, 0.86, 0.43, CEDAR);
    box(props, -14.59, FLOOR + 0.47, -9.26, 0.48, 0.94, 0.60, CEDAR);
    rbox(props, -14.59, top - 0.042, -9.2875, 0.54, 0.086, 0.585, 0.021, wood);
    for (let i = 0; i < 24; i++) box(props, -14.54 + i * 0.157, FLOOR + 0.45, counterZ + 0.151, 0.036, 0.83, 0.019, '#bd9367', detail);
    for (const x of [-14.1, -13.35, -12.6, -11.85, -11.1]) stool(props, x, FLOOR, -8.20, 0.50);
    for (let i = 0; i < 4; i++) {
      const x = -14.08 + i * 0.86;
      const z = counterZ + 0.087;
      cyl(props, x, top + 0.050, z, 0.121, 0.063, 0.092, i % 2 ? '#f1dfb9' : '#bd695d', { segments: 18 });
      cyl(props, x, top + 0.095, z, 0.106, 0.106, 0.014, '#c48f56', { segments: 18 });
      orb(props, x - 0.033, top + 0.111, z, 0.042, 0.012, 0.030, '#b57662', detail);
      orb(props, x + 0.048, top + 0.108, z - 0.029, 0.032, 0.012, 0.019, '#f6e3ad', detail);
      orb(props, x + 0.050, top + 0.118, z - 0.029, 0.015, 0.006, 0.012, '#e6aa54', detail);
      box(props, x - 0.023, top + 0.113, z - 0.059, 0.079, 0.013, 0.037, '#42604d', { ry: 0.34, ...detail });
      for (const dz of [0.105, 0.122]) box(props, x + 0.045, top + 0.009, z + dz, 0.218, 0.010, 0.008, WALNUT);
    }
    for (const x of [-13.63, -11.32]) {
      bottle(props, x, top, counterZ - 0.18, '#795143', 0.86, '#bb6259');
      bottle(props, x + 0.11, top, counterZ - 0.18, '#a75d42', 0.74, '#ead09e');
      cyl(props, x + 0.21, top + 0.06, counterZ - 0.18, 0.042, 0.037, 0.12, CREAM);
      for (let i = 0; i < 6; i++) box(props, x + 0.185 + i * 0.009, top + 0.146, counterZ - 0.18,
        0.004, 0.162 + i * 0.004, 0.004, CEDAR, detail);
    }

    surface(props, b.x, 1.477, -10.410, 4.76, 1.285,
      ceramic('#b9a68f', ['#eadccb', '#efe6d8', '#e5d6c5'], 4, [6, 2]));
    box(props, -12.78, FLOOR + 0.43, -10.04, 4.37, 0.86, 0.57, '#8b9599');
    box(props, -12.78, FLOOR + 0.88, -10.04, 4.46, 0.058, 0.63, chrome);
    const boilerX = -12.27;
    const boilerZ = -9.99;
    cyl(props, boilerX, 1.36, boilerZ, 0.217, 0.193, 0.35, chrome, { segments: 20 });
    cyl(props, boilerX, 1.524, boilerZ, 0.225, 0.225, 0.050, chrome, { segments: 20 });
    cyl(props, boilerX, 1.554, boilerZ, 0.185, 0.185, 0.014, '#bca17d', { segments: 20 });
    for (const x of [-0.25, 0.25]) box(props, boilerX + x, 1.46, boilerZ, 0.09, 0.038, 0.105, IRON);
    for (let i = 0; i < 4; i++) {
      const puffParent = moving(props, 'Boiler steam ' + (i + 1), boilerX, 1.57, boilerZ);
      const material = new THREE.SpriteMaterial({ map: textures.steamPuff, color: '#ffedde', depthWrite: false, opacity: 0 });
      owned.push(material);
      const puff = new THREE.Sprite(material);
      puff.renderOrder = 5;
      puffParent.add(puff);
      animations.push(elapsed => {
        const t = (elapsed * 0.33 + i / 4) % 1;
        puff.position.set(Math.sin(i * 1.8 + t * 3.2) * t * 0.15, t * 1.08, t * 0.26);
        puff.scale.setScalar(0.18 + t * 0.61);
        material.opacity = Math.sin(t * Math.PI) * 0.27;
      });
    }
    for (const [x, width] of [[-14.18, 1.68], [-11.35, 1.69]]) {
      for (const y of [1.53, 1.91]) {
        box(props, x, y, -10.26, width, 0.052, 0.30, WALNUT);
        for (const dx of [-0.66, 0.66]) box(props, x + dx, y - 0.072, -10.329, 0.038, 0.096, 0.13, IRON, detail);
        if (x < b.x) {
          for (const dx of [-0.58, -0.30, -0.02]) stackedBowls(props, x + dx, y + 0.026, -10.235, 5, 0.109, '#fff2dc');
          for (let i = 0; i < 4; i++) bottle(props, x + 0.22 + i * 0.13, y + 0.028, -10.25, i % 2 ? '#9a653e' : '#4e7255', 1.25);
        } else {
          for (let i = 0; i < 6; i++) bottle(props, x - 0.68 + i * 0.15, y + 0.028, -10.24, i % 2 ? '#9c5d37' : '#547551', 0.90, '#c5a77c');
          for (let i = 0; i < 3; i++) {
            const dx = x + 0.38 + i * 0.12;
            strut(props, [dx - 0.045, y + 0.031, -10.24], [dx + 0.034, y + 0.212, -10.24], 0.012, WALNUT, detail);
            orb(props, dx + 0.042, y + 0.224, -10.24, 0.045, 0.039, 0.022, chrome, detail);
          }
        }
      }
    }
    const menu = ['醤油拉麺 ¥850', '味噌拉麺 ¥900', '豚骨拉麺 ¥920', '焼餃子 ¥450', '生ビール ¥550'];
    for (const [i, label] of menu.entries()) {
      const x = b.x + (i - 2) * 0.88;
      strut(props, [x, 2.55, -10.443], [x, 2.43, -10.32], 0.007, IRON, detail);
      framedSign(props, label, x, 2.31, -10.32, 0.80, 0.27,
        { bg: '#e4bc88', color: '#50372a', canvasHeight: 128 });
    }
    bar(props, -12.60, 2.68, -10.17, 4.0);
    wash(props, -12.50, 1.77, -10.379, 4.4, 1.44, '#ffcc94', 0.29, {});

    const outdoors = section(b.main, 'Chalkboard and vintage bicycle');
    const easel = group(outdoors, 'A-frame menu', -13.95, GRADE, -5.42, -0.16);
    easel.userData.visitorNonSolid = true;
    for (const x of [-0.213, 0.213]) {
      strut(easel, [x, 0.04, 0.12], [x, 0.91, 0], 0.024, CEDAR);
      strut(easel, [x, 0.04, -0.18], [x, 0.91, 0], 0.024, CEDAR);
    }
    box(easel, 0, 0.54, 0.076, 0.41, 0.56, 0.035, WALNUT, { rx: -0.12 });
    sign(easel, '本日の拉麺', 0, 0.55, 0.106, 0.36, 0.49,
      { bg: '#4a5154', color: '#faebd2', font: 'bold 35px sans-serif', rx: -0.12 });
    bicycle(outdoors, -14.98, -5.42, '#9e6353', 0.10, 0.76);
    pointLights.push(addPointLight(b.main, [-12.6, 2.2, -6.2], '#ffba72', 2.9, 10.5, false));
  }


  function planSurface(parent, points, y, material) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => {
      if (i === 0) shape.moveTo(x, -z);
      else shape.lineTo(x, -z);
    });
    shape.closePath();
    surface(parent, 0, y, 0, 1, 1, material, { rx: -HALF_PI, geometry: new THREE.ShapeGeometry(shape) });
  }

  function buildKonbini() {
    const b = building('konbini', '雨岸マート AMANE SHORE 24H', 3.63);
    const props = section(b.main, 'Bright retail aisles and checkout');
    const radius = 1.35;
    const cx = b.maxX - radius;
    const cz = b.maxZ - radius;
    const slices = 10;
    const arc = Array.from({ length: slices + 1 }, (_, i) => {
      const angle = i * HALF_PI / slices;
      return [cx + radius * Math.cos(angle), cz + radius * Math.sin(angle)];
    });
    const outline = [[b.minX, b.minZ], [b.maxX, b.minZ], ...arc, [b.minX, b.maxZ]];
    const fascia = artwork(textures.konbiniSign, '#fff4de', '#fff2d3', 0.94);
    const width = b.maxX - b.minX;
    const depth = b.maxZ - b.minZ;
    const back = wall(b, 'Konbini north wall', outline[1], outline[0], [0, -1]);
    const west = wall(b, 'Konbini west wall', outline[0], outline.at(-1), [-1, 0]);
    const east = wall(b, 'Konbini east wrap', arc[0], outline[1], [1, 0]);
    const south = wall(b, 'Konbini south wrap and doors', outline.at(-1), arc.at(-1), [0, 1]);
    const corner = wall(b, 'Curved southeast corner', arc[0], arc.at(-1), [Math.SQRT1_2, Math.SQRT1_2]);
    panel(back, -width / 2, width / 2, GRADE, b.roofY, 0.16, tileWall);
    panel(west, -depth / 2 + 0.18, depth / 2 - 0.17, GRADE, b.roofY, 0.16, tileWall);

    function glazed(end, w, entrance, northReturn = 0) {
      const a = -w / 2;
      const c = w / 2 - northReturn;
      const segments = entrance ? [[a, entrance[0]], [entrance[1], c]] : [[a, c]];
      for (const [x0, x1] of segments) {
        panel(end, x0, x1, GRADE, 0.92, 0.15, '#455464');
        for (let x = x0 + 0.10; x < x1 - 0.016; x += 0.32) {
          rbox(end, x, 0.55, 0.017, 0.040, 0.728, 0.035, 0.009, '#697e8b', detail);
        }
        framePane(end, x0 + 0.010, x1 - 0.010, 0.944, 2.704, -0.035);
        const panes = Math.ceil((x1 - x0) / 1.16);
        for (let i = 1; i < panes; i++) box(end, x0 + i * (x1 - x0) / panes, 1.82, -0.012, 0.043, 1.8, 0.055, IRON);
      }
      panel(end, a, c, 2.72, 3.36, 0.19, IRON, 0.016);
      surface(end, midpoint(a, c), 3.04, 0.130, c - a - 0.035, 0.585, fascia);
      for (const y of [2.72, 3.37]) {
        box(end, midpoint(a, c), y, 0.051, c - a - 0.016, 0.092, 0.218, '#50636d');
      }
      panel(end, a, c, 3.36, b.roofY, 0.13, SLATE);
      bar(end, 0, 2.681, 0.14, w - 0.05);
      wash(end, 0, GRADE + 0.009, 0.42, w + 0.68, 1.65, '#ffe2a3', 0.41);
    }

    const southMid = midpoint(b.minX, cx);
    const doorA = -5.2 - southMid;
    const doorB = -3.4 - southMid;
    glazed(south, cx - b.minX, [doorA, doorB]);
    glazed(east, cz - b.minZ, null, 0.184);
    for (let i = 0; i < slices; i++) {
      const a = arc[i];
      const c = arc[i + 1];
      const angle = (i + 0.5) * HALF_PI / slices;
      const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const segment = group(corner, '', midpoint(a[0], c[0]) - corner.position.x, 0,
        midpoint(a[1], c[1]) - corner.position.z, HALF_PI - angle - corner.rotation.y);
      // Segment centers are initially in world axes and must be expressed in the corner's local axes.
      segment.position.applyAxisAngle(Y_AXIS, -corner.rotation.y);
      const frame = edgeFrame(outline, i + 2);
      const edge = { x: 0, z: 0, angle: 0, length,
        startMiter: -frame.endMiter, endMiter: -frame.startMiter };
      for (const [low, high, depth, color] of [[GRADE, 0.92, 0.15, '#455464'],
        [2.72, 3.36, 0.15, IRON], [3.36, b.roofY, 0.12, SLATE]]) {
        miteredStrip(segment, edge, midpoint(low, high), high - low, depth, color, -depth / 2);
      }
      glassPane(segment, 0, 1.82, -0.028, length + 0.006, 1.80, glass);
      if (i % 2 === 0) {
        box(segment, -length * 0.45, 1.82, -0.015, 0.037, 1.80, 0.05, IRON);
      }
      const geo = new THREE.PlaneGeometry(1, 1);
      const uv = geo.getAttribute('uv');
      for (let j = 0; j < uv.count; j++) uv.setX(j, (slices - 1 - i + uv.getX(j)) / slices);
      surface(segment, 0, 3.04, 0.020, length - 0.003, 0.585, fascia, { geometry: geo });
      for (const y of [0.92, 2.72, 3.37]) miteredStrip(segment, edge, y, 0.04, 0.091, IRON, 0.02);
      miteredStrip(segment, edge, 2.668, 0.033, 0.048, amber, 0.036);
    }
    for (let distance = 0.16; distance < radius * HALF_PI; distance += 0.32) {
      const angle = distance / radius;
      const origin = new THREE.Vector3(cx + (radius + 0.014) * Math.cos(angle) - corner.position.x,
        0.55, cz + (radius + 0.014) * Math.sin(angle) - corner.position.z);
      origin.applyAxisAngle(Y_AXIS, -corner.rotation.y);
      rbox(corner, origin.x, origin.y, origin.z, 0.039, 0.729, 0.034, 0.009,
        '#697e8b', { ry: HALF_PI - angle - corner.rotation.y, ...detail });
    }

    box(south, midpoint(doorA, doorB), FLOOR - 0.047, 0.194, 1.80, 0.058, 0.388, chrome);
    box(south, midpoint(doorA - 1.03, doorB), 2.513, 0.092, 2.88, 0.11, 0.245, IRON);
    framePane(south, doorA + 0.055, doorB - 0.055, 2.57, 2.704, -0.033);
    for (const [offset, z, bottom] of [[0.10, 0.068, 0.31], [0.035, 0.155, 0.332]]) {
      const door = group(south, 'Parked telescoping glass door', doorA - 0.51 - offset, 0, z);
      framePane(door, -0.44, 0.44, bottom, 2.441, 0, IRON);
      box(door, 0.35, 1.24, 0.038, 0.027, 0.266, 0.032, STEEL, detail);
      box(south, midpoint(doorA - 1.01, doorB), 2.458, z, 2.81, 0.024, 0.030, STEEL);
    }
    for (const [x, tex] of [[-8.69, textures.konbiniPosterA], [-5.70, textures.konbiniPosterB]]) {
      const local = x - southMid;
      strut(south, [local - 0.15, 2.685, -0.094], [local - 0.15, 2.22, -0.094], 0.004, STEEL);
      strut(south, [local + 0.15, 2.685, -0.094], [local + 0.15, 2.22, -0.094], 0.004, STEEL);
      box(south, local, 1.964, -0.107, 0.366, 0.514, 0.016, CREAM);
      surface(south, local, 1.964, -0.081, 0.346, 0.492, artwork(tex));
    }

    const floorMat = ceramic('#cdbfa8', ['#f5ecdc', '#f0e5d2', '#f4e9d9'], 4, [0.74, 0.74]);
    planSurface(props, outline, FLOOR, floorMat);
    for (const x of [-8.1, -6.52, -4.94, -3.36]) {
      bar(b.roof, x, 3.34, -8.14, 3.49, white, true);
      wash(props, x, FLOOR + 0.018, -8.08, 2.20, 4.25, '#ffecd1', 0.26);
    }

    // Low gondolas keep the rear cooler legible through the curved storefront.
    for (const [aisle, x, z, w] of [[0, -5.56, -8.20, 1.64], [1, -3.78, -8.20, 1.64]]) {
      const steps = 11;
      const shelf = group(props, 'Stocked gondola ' + (aisle + 1), x, FLOOR, z, HALF_PI);
      box(shelf, 0, 0.079, 0, w - 0.035, 0.158, 0.48, '#a9b4b3');
      box(shelf, 0, 0.55, 0, w - 0.08, 0.98, 0.065, '#d3d5c9');
      for (const dx of [-w / 2 + 0.026, w / 2 - 0.026]) box(shelf, dx, 0.56, 0, 0.052, 1.10, 0.47, '#9ca9a8');
      for (let row = 0; row < 3; row++) {
        const y = 0.21 + row * 0.31;
        box(shelf, 0, y, 0, w - 0.11, 0.034, 0.50, CREAM);
        for (const side of [-1, 1]) {
          box(shelf, 0, y + 0.003, side * 0.263, w - 0.11, 0.034, 0.018, '#c4cdc6', detail);
          for (let i = 0; i < steps; i++) {
            const px = ((i + 0.5) / steps - 0.5) * (w - 0.14);
            const pz = side * (0.16 + (i % 3) * 0.010);
            const seed = i + row * 3 + aisle * 9 + (side === 1 ? 1 : 0);
            const color = PALETTE[seed % PALETTE.length];
            const base = y + 0.019;
            if (seed % 7 === 0) {
              cyl(shelf, px, base + 0.058, pz, 0.061, 0.034, 0.116, color, { segments: 9, ...detail });
              cyl(shelf, px, base + 0.119, pz, 0.065, 0.065, 0.010, CREAM, { segments: 9, ...detail });
            } else if (seed % 7 === 1) {
              cyl(shelf, px, base + 0.057, pz, 0.066, 0.066, 0.064, CREAM,
                { rx: HALF_PI, segments: 3, ...detail });
              box(shelf, px, base + 0.032, pz + side * 0.034, 0.034, 0.033, 0.006, '#465e52', detail);
            } else if (seed % 7 === 2) {
              bottle(shelf, px, base, pz, color, 0.83);
            } else {
              const h = seed % 3 ? 0.153 : 0.059;
              rbox(shelf, px, base + h / 2, pz, 0.112, h, 0.081, 0.009, color, { segments: 1, ...detail });
              box(shelf, px, base + h * 0.61, pz + side * 0.042, 0.072, h * 0.33, 0.004, CREAM, detail);
            }
            if (i % 3 === 0) box(shelf, px, y + 0.007, side * 0.274, 0.076, 0.021, 0.005, '#fbf3e5', detail);
          }
        }
      }
    }

    const cooler = group(props, 'Refrigerated beverage wall', -4.96, FLOOR, -10.67);
    box(cooler, 0, 1.10, -0.19, 5.54, 2.20, 0.17, '#96afae');
    box(cooler, 0, 0.105, 0.02, 5.59, 0.19, 0.49, '#8e9e9f');
    box(cooler, 0, 2.199, 0.02, 5.60, 0.10, 0.49, '#d1dfd9');
    bar(cooler, 0, 2.121, 0.145, 5.46, mint);
    const coldBack = mat('#dcebe4', { emissive: '#bbf1e6', intensity: 0.23 });
    box(cooler, 0, 1.17, -0.091, 5.43, 1.87, 0.014, coldBack, detail);
    for (let r = 0; r < 4; r++) {
      const y = 0.34 + r * 0.43;
      box(cooler, 0, y, 0.023, 5.52, 0.031, 0.39, '#edf1e6');
      for (let i = 0; i < 43; i++) {
        const x = -2.65 + 0.125 * i;
        const ink = PALETTE[(Math.floor(i / 3) + r * 3) % 8];
        if ((i + r) % 4 === 0) {
          cyl(cooler, x, y + 0.109, 0.092, 0.043, 0.043, 0.182, ink, { segments: 9, ...detail });
          cyl(cooler, x, y + 0.202, 0.092, 0.035, 0.035, 0.008, chrome, { segments: 9, ...detail });
        } else bottle(cooler, x, y + 0.015, 0.096, ink, 1.21 + (i % 3) * 0.13);
      }
    }
    for (let i = 0; i < 6; i++) {
      const x = -2.78 + i * 0.926;
      if (i === 0) box(cooler, x, 1.16, 0.278, 0.046, 1.98, 0.066, STEEL);
      box(cooler, x + 0.926, 1.16, 0.278, 0.046, 1.98, 0.066, STEEL);
      glassPane(cooler, x + 0.463, 1.16, 0.278, 0.88, 1.90, glass);
      for (const y of [0.19, 2.13]) box(cooler, x + 0.463, y, 0.278, 0.88, 0.038, 0.066, STEEL);
      rbox(cooler, x + 0.818, 1.18, 0.318, 0.027, 0.215, 0.026, 0.009, chrome, detail);
    }

    const rack = group(props, 'Magazine and manga rack', -7.81, FLOOR, -5.95, Math.PI);
    box(rack, 0, 0.37, -0.077, 2.63, 0.74, 0.14, '#9b9d8b');
    for (let tier = 0; tier < 3; tier++) {
      const y = 0.27 + tier * 0.268;
      box(rack, 0, y, 0.079, 2.65, 0.025, 0.182, '#d9d8c9');
      for (let i = 0; i < 12; i++) {
        const x = (i - 5.5) * 0.21;
        const w = 0.132 + i % 3 * 0.018;
        const cover = PALETTE[(i + tier * 3) % 8];
        box(rack, x, y + 0.124, 0.047, w, 0.227, 0.023, cover, { rx: -0.13, ...detail });
        for (let j = 0; j < 3; j++) box(rack, x - 0.011, y + 0.174 - j * 0.037, 0.080 + j * 0.005,
          w * (0.74 - j * 0.14), 0.009, 0.004, i % 2 ? '#f9eccd' : '#5c6a76', detail);
      }
      box(rack, 0, y + 0.042, 0.174, 2.65, 0.026, 0.018, STEEL);
    }

    const checkout = group(props, 'Honey-cedar checkout', -7.35, FLOOR, -8.86);
    const cashTop = 0.96;
    const terrazzo = mat('#ffffff', { roughness: 0.55, map: pattern(ctx => {
      ctx.fillStyle = '#eee4d3';
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 480; i++) {
        const x = (i * 71 + i * i * 39) % 256;
        const y = (i * 127 + i * i * 23) % 256;
        ctx.fillStyle = ['#c3ae97', '#ab9381', '#fff9ec', '#d4caba'][i % 4];
        ctx.fillRect(x, y, 1 + i % 4, 1 + i % 3);
      }
    }, [2.4, 2.4]) });

    const cutout = { x: 0, z: -0.37, w: 0.345, d: 0.465 };
    const topPlan = new THREE.Shape();
    const outlineXZ = [[-0.99, -1.28], [0.39, -1.28], [0.39, 1.21], [-0.39, 1.21], [-0.39, -0.75], [-0.99, -0.75]];
    outlineXZ.forEach(([x, z], i) => i === 0 ? topPlan.moveTo(x, -z) : topPlan.lineTo(x, -z));
    topPlan.closePath();
    const recess = new THREE.Path();
    recess.moveTo(cutout.x - cutout.w / 2, -cutout.z - cutout.d / 2);
    recess.lineTo(cutout.x - cutout.w / 2, -cutout.z + cutout.d / 2);
    recess.lineTo(cutout.x + cutout.w / 2, -cutout.z + cutout.d / 2);
    recess.lineTo(cutout.x + cutout.w / 2, -cutout.z - cutout.d / 2);
    recess.closePath();
    topPlan.holes.push(recess);
    const topGeometry = new THREE.ExtrudeGeometry(topPlan, { depth: 0.064, bevelEnabled: false });
    surface(checkout, 0, cashTop - 0.064, 0, 1, 1, terrazzo, { rx: -HALF_PI, geometry: topGeometry });

    for (const [x, z, w, d] of [[0, -0.035, 0.65, 2.35], [-0.62, -1.015, 0.57, 0.40]]) {
      box(checkout, x, 0.05, z, w - 0.08, 0.10, d - 0.10, '#383839');
      box(checkout, x, 0.449, z, w, 0.698, d, '#996742');
      box(checkout, x, 0.825, z, w - 0.035, 0.064, d - 0.039, '#6d4934');
    }
    const slat = (x, z, ry, i) => rbox(checkout, x, 0.449, z, 0.035, 0.696, 0.028, 0.004,
      ['#cc9260', '#d7a171', '#b57b50', '#c48a59'][i % 4], { ry, ...detail });
    for (let i = 0; i < 40; i++) slat(0.335, -1.17 + i * 0.059, HALF_PI, i);
    for (let i = 0; i < 11; i++) slat(-0.30 + i * 0.059, 1.15, 0, i);
    rbox(checkout, 0.354, 0.867, -0.035, 2.30, 0.019, 0.026, 0.005, amber, { ry: HALF_PI, ...detail });
    rbox(checkout, 0, 0.858, 1.177, 0.65, 0.019, 0.024, 0.005, amber, detail);

    function displayFrame(parent, width, depth, height, closed) {
      const tx = width / 2;
      const tz = depth / 2;
      const post = 0.022;
      for (const x of [-tx, tx]) for (const z of [-tz, tz]) {
        box(parent, x, height / 2, z, post, height, post, chrome);
      }
      for (const z of closed ? [-tz, tz] : [tz]) {
        glassPane(parent, 0, height / 2, z, width - post, height - 0.036, { opacity: 0.115 });
      }
      for (const x of [-tx, tx]) {
        glassPane(parent, x, height / 2, 0, depth - post, height - 0.036, { ry: HALF_PI, opacity: 0.115 });
      }
      if (closed) {
        glassPane(parent, 0, height - 0.032, 0, width - 0.026, depth - 0.026, { rx: -HALF_PI, opacity: 0.115 });
      }
      for (const z of [-tz, tz]) box(parent, 0, height - 0.012, z, width - post, 0.024, 0.024, chrome);
      for (const x of [-tx, tx]) box(parent, x, height - 0.013, 0, 0.023, 0.022, depth - 0.024, chrome);
    }

    const oden = group(checkout, 'Recessed stainless oden warmer', cutout.x, cashTop, cutout.z, HALF_PI);
    box(oden, 0, -0.103, 0, 0.452, 0.054, 0.331, chrome);
    box(oden, 0, -0.031, 0, 0.418, 0.024, 0.302, '#a66a37');
    for (const z of [-0.172, 0.172]) box(oden, 0, -0.008, z, 0.490, 0.026, 0.037, chrome);
    for (const x of [-0.232, 0.232]) box(oden, x, -0.012, 0, 0.030, 0.034, 0.306, chrome);
    for (const x of [-0.073, 0.073]) box(oden, x, -0.002, 0, 0.012, 0.039, 0.295, '#583d2c');
    for (const z of [-0.077, 0.077]) for (const x of [-0.141, 0.141]) {
      box(oden, x, 0.001, z, 0.124, 0.033, 0.013, '#684930');
    }
    for (let i = 0; i < 12; i++) {
      const x = (i % 3 - 1) * 0.144 + (i < 6 ? -0.027 : 0.020);
      const z = (Math.floor(i / 3) - 1.5) * 0.064;
      const food = ['#e4bc86', '#f2dec0', '#947568'][i % 3];
      if (i % 3 === 0) cyl(oden, x, 0.003, z, 0.026, 0.028, 0.032, food, detail);
      else orb(oden, x, 0.009, z, 0.024, 0.023, 0.027, food, detail);
    }
    displayFrame(oden, 0.534, 0.443, 0.31, false);

    const warmer = group(checkout, 'Closed hot-snack showcase', 0.003, cashTop, -0.984, HALF_PI);
    rbox(warmer, 0, 0.030, 0, 0.555, 0.060, 0.448, 0.013, chrome);
    displayFrame(warmer, 0.517, 0.410, 0.464, true);
    rbox(warmer, 0, 0.483, 0, 0.56, 0.051, 0.46, 0.013, IRON);
    rbox(warmer, 0, 0.424, 0.127, 0.45, 0.019, 0.032, 0.005, amber, detail);
    for (const [row, y] of [0.107, 0.262].entries()) {
      for (const z of [-0.161, 0.161]) box(warmer, 0, y, z, 0.46, 0.016, 0.016, chrome, detail);
      for (let i = 0; i < 12; i++) box(warmer, -0.209 + i * 0.038, y + 0.003, 0, 0.009, 0.010, 0.304, chrome, detail);
      for (let i = 0; i < 8; i++) {
        const x = (i % 4 - 1.5) * 0.103;
        const z = i > 3 ? 0.080 : -0.071;
        const snack = orb(warmer, x, y + 0.039, z, 0.041, 0.033, 0.049,
          row ? '#f3dfbd' : i % 2 ? '#c28a49' : '#b97339', detail);
        if (!row) snack.rotation.y = (i % 3 - 1) * 0.33;
      }
    }
    sign(warmer, 'ホットスナック', 0, 0.483, 0.247, 0.469, 0.037,
      { bg: '#653d2d', color: '#fff2d5', canvasHeight: 80, glow: { day: 0.22, night: 0.61 } });
    sign(warmer, '揚げ物 · 肉まん', 0, 0.031, 0.242, 0.42, 0.041,
      { bg: '#8a542c', color: '#fff0cf', canvasHeight: 72 });

    for (const z of [0.17, 0.62]) {
      const pos = group(checkout, 'POS register, receipt printer and scanner', 0, cashTop, z, HALF_PI);
      rbox(pos, -0.029, 0.027, -0.089, 0.233, 0.054, 0.148, 0.010, IRON);
      strut(pos, [-0.029, 0.041, -0.09], [-0.029, 0.214, -0.124], 0.024, IRON, detail);
      const screen = group(pos, 'Tilted register screen', -0.029, 0.226, -0.114);
      screen.rotation.x = -0.31;
      rbox(screen, 0, 0, 0, 0.207, 0.144, 0.024, 0.010, '#394044');
      box(screen, 0, 0.001, 0.020, 0.176, 0.111, 0.008, mint, detail);
      for (let i = 0; i < 4; i++) box(screen, -0.029, -0.033 + i * 0.022, 0.028, 0.099 - i * 0.010, 0.006, 0.003, '#528174', detail);
      rbox(pos, 0.125, 0.052, -0.040, 0.093, 0.104, 0.121, 0.012, '#546066');
      box(pos, 0.125, 0.112, -0.017, 0.066, 0.041, 0.004, '#faf1de', { rx: 0.73, ...detail });
      rbox(pos, 0.136, 0.028, 0.095, 0.084, 0.056, 0.091, 0.010, IRON);
      box(pos, 0.136, 0.035, 0.148, 0.059, 0.023, 0.012, '#ba6b4f', detail);
      rbox(pos, -0.058, 0.017, 0.144, 0.16, 0.034, 0.143, 0.012, '#839289');
      for (const x of [-0.084, -0.027]) cyl(pos, x, 0.036, 0.144, 0.013, 0.013, 0.004, BRASS, { segments: 10, ...detail });
    }

    const coffee = group(checkout, 'Self-serve drip coffee and cup stack', -0.022, cashTop, 1.004, HALF_PI);
    rbox(coffee, -0.066, 0.025, 0.043, 0.258, 0.050, 0.286, 0.015, IRON);
    rbox(coffee, -0.066, 0.20, -0.063, 0.246, 0.36, 0.115, 0.014, '#5b6160');
    rbox(coffee, -0.066, 0.333, 0.057, 0.242, 0.115, 0.206, 0.014, chrome);
    cyl(coffee, -0.066, 0.424, 0.029, 0.077, 0.057, 0.105,
      mat('#d6eae6', { transparent: true, opacity: 0.25, depthWrite: false }), { openEnded: true, segments: 16 });
    cyl(coffee, -0.066, 0.478, 0.029, 0.078, 0.078, 0.015, IRON, detail);
    for (let i = 0; i < 15; i++) {
      const angle = i * 2.4;
      const radius = 0.045 * Math.sqrt((i + 1) / 15);
      const bean = orb(coffee, -0.066 + Math.cos(angle) * radius, 0.405 + i % 4 * 0.011,
        0.029 + Math.sin(angle) * radius, 0.013, 0.008, 0.009, i % 2 ? '#633d2a' : '#4b342a', detail);
      bean.rotation.y = angle;
    }
    box(coffee, -0.066, 0.337, 0.168, 0.117, 0.032, 0.012, mint, detail);
    cyl(coffee, -0.066, 0.259, 0.119, 0.022, 0.022, 0.05, IRON, detail);
    for (let i = 0; i < 6; i++) cyl(coffee, 0.111, 0.038 + i * 0.020, 0.082, 0.046, 0.031, 0.075,
      '#fff2d9', { segments: 12, openEnded: true, ...detail });
    sign(checkout, '淹れたて', 0, 0.97, -0.988, 0.31, 0.15, { bg: '#4e7258', color: '#fff0d6', rx: -HALF_PI });

    const service = group(props, 'West checkout service wall', -9.22, 0, -8.93, HALF_PI);
    framedSign(service, '淹れたてコーヒー · 揚げ物 · 宅配便 · 公共料金', 0, 2.89, 0.107, 3.53, 0.36,
      { bg: '#39694f', color: '#fff3d4', border: '#d5e7b7', glow: { day: 0.42, night: 1.10 } });
    const cabinet = group(service, 'Recessed tobacco and hot beverage shelves', 0.05, 1.475, 0.105);
    box(cabinet, 0, 0.601, -0.056, 3.312, 1.20, 0.048, '#525f51');
    for (const x of [-1.674, 1.674]) box(cabinet, x, 0.605, 0.011, 0.055, 1.238, 0.194, CEDAR);
    for (let row = 0; row <= 5; row++) {
      const y = 0.007 + row * 0.234;
      box(cabinet, 0, y, 0.020, 3.255, 0.035, 0.166, '#bfab8b');
      if (row === 5) break;
      box(cabinet, 0, y + 0.005, 0.115, 3.229, 0.042, 0.024, '#687e6b', detail);
      for (let i = 0; i < 10; i++) {
        const x = (i - 4.5) * 0.314;
        const tint = PALETTE[(i + row * 3) % 8];
        if (row >= 3 && i >= 6) {
          for (const dx of [-0.081, 0, 0.081]) bottle(cabinet, x + dx, y + 0.018, 0.050, tint, 0.88);
        } else {
          box(cabinet, x, y + 0.091, 0.042, 0.228, 0.145, 0.072, tint, detail);
          box(cabinet, x, y + 0.117, 0.086, 0.189, 0.041, 0.010, '#fbebd7', detail);
          box(cabinet, x - 0.047, y + 0.058, 0.088, 0.084, 0.017, 0.010, '#485c57', detail);
        }
      }
      sign(cabinet, row > 2 ? 'HOT      ¥160      ¥180      ¥150      ¥190      ¥140      ¥170' :
        '¥580      ¥540      ¥600      ¥560      ¥570      ¥500      ¥520', 0, y + 0.005, 0.144, 3.12, 0.033,
      { bg: '#f3edd8', color: '#385647', canvasHeight: 50 });
    }

    box(service, 0, 0.695, 0.265, 3.48, 0.83, 0.51, '#ae8b67');
    rbox(service, 0, 1.133, 0.271, 3.57, 0.061, 0.555, 0.017, terrazzo);
    for (const x of [-0.93, -0.34]) {
      const microwave = group(service, 'Stainless commercial microwave', x, 1.164, 0.266);
      rbox(microwave, 0, 0.136, 0, 0.51, 0.27, 0.355, 0.021, chrome);
      rbox(microwave, -0.068, 0.139, 0.181, 0.305, 0.181, 0.033, 0.020, '#4a5256');
      for (const y of [0.102, 0.126, 0.150, 0.174]) box(microwave, -0.068, y, 0.201, 0.229, 0.006, 0.006, '#626b6c', detail);
      box(microwave, 0.069, 0.137, 0.216, 0.017, 0.124, 0.023, STEEL, detail);
      box(microwave, 0.171, 0.208, 0.187, 0.083, 0.037, 0.014, mint, detail);
      for (const y of [0.126, 0.078]) cyl(microwave, 0.171, y, 0.19, 0.017, 0.017, 0.016, IRON, { rx: HALF_PI, detail });
    }
    cyl(service, 0.38, 1.272, 0.288, 0.10, 0.123, 0.216, chrome, { segments: 18 });
    cyl(service, 0.38, 1.398, 0.288, 0.086, 0.104, 0.035, IRON);
    tube(service, [[0.46, 1.364, 0.288], [0.53, 1.345, 0.288], [0.53, 1.235, 0.288], [0.48, 1.216, 0.288]], 0.013, IRON, detail);
    strut(service, [0.29, 1.264, 0.288], [0.24, 1.347, 0.309], 0.025, chrome, detail);
    for (let i = 0; i < 4; i++) {
      const y = 1.178 + i * 0.067;
      const tint = ['#648279', '#718b7c', '#58756d', '#729589'][i];
      rbox(service, 1.09, y, 0.290, 0.345, 0.027, 0.26, 0.01, tint);
      for (const x of [0.908, 1.272]) box(service, x, y + 0.040, 0.29, 0.022, 0.063, 0.28, tint);
      for (const z of [0.153, 0.427]) {
        for (let j = 0; j < 8; j++) box(service, 0.931 + j * 0.045, y + 0.041, z, 0.016, 0.063, 0.016, tint, detail);
        box(service, 1.09, y + 0.073, z, 0.357, 0.022, 0.024, tint);
      }
    }

    const staff = group(props, 'Framed staff door', -8.64, FLOOR, -10.82);
    box(staff, 0, 1.049, 0.019, 0.82, 2.096, 0.050, '#667668');
    for (const x of [-0.456, 0.456]) box(staff, x, 1.081, 0.014, 0.071, 2.162, 0.078, WALNUT);
    box(staff, 0, 2.13, 0.014, 0.834, 0.078, 0.078, WALNUT);
    sign(staff, 'STAFF', 0, 1.66, 0.062, 0.32, 0.115, { bg: '#f2e6cf', color: '#486050', border: '#898470' });
    rbox(staff, 0.29, 0.99, 0.074, 0.105, 0.028, 0.050, 0.012, chrome, detail);

    for (const [x, z, label] of [[-6.84, -6.72, 'おにぎり · 弁当'], [-5.20, -9.55, 'ドリンク · 乳製品'], [-3.87, -6.84, 'お菓子 · パン']]) {
      for (const dx of [-0.39, 0.39]) strut(b.roof, [x + dx, 2.77, z], [x + dx, 3.50, z], 0.007, IRON, detail);
      box(b.roof, x, 2.65, z, 1.13, 0.254, 0.045, '#488066');
      for (const dir of [-1, 1]) sign(b.roof, label, x, 2.65, z + dir * 0.041, 1.075, 0.201,
        { bg: '#e9edcc', border: '#7ea989', color: '#325e4e', ry: dir < 0 ? Math.PI : 0 });
    }

    const roofTop = b.roofY + 0.012;
    const roofPlan = insetOutline(outline, 0.04);
    planSurface(b.roof, roofPlan, roofTop, mat(SLATE));
    planSurface(b.roof, roofPlan, b.roofY - 0.13, mat('#ebe7d6', { side: THREE.DoubleSide }));
    outline.forEach((_, i) => roofEdge(b.roof, edgeFrame(outline, i), b.roofY - 0.018, 0.208));
    const ribPlan = insetOutline(outline, 0.17);
    for (let x = b.minX + 0.33; x < b.maxX - 0.14; x += 0.36) {
      const ends = ribPlan.flatMap(([x0, z0], i) => {
        const [x1, z1] = ribPlan[(i + 1) % ribPlan.length];
        return x >= Math.min(x0, x1) && x < Math.max(x0, x1)
          ? [THREE.MathUtils.lerp(z0, z1, (x - x0) / (x1 - x0))] : [];
      });
      if (ends.length === 2) {
        const [rear, front] = ends;
        box(b.roof, x, roofTop + 0.002, midpoint(rear, front), 0.021, 0.046, front - rear, '#546a80', detail);
      }
    }
    for (const x of [-6.58, -5.36]) condenser(b.roof, x, b.roofY, -9.57, 1.04);
    for (const dz of [0, 0.11]) {
      tube(b.roof, [[-7.05, 4.01, -9.79 + dz], [-7.31, 3.76, -9.82 + dz], [-7.33, 3.72, -10.31 + dz],
        [-4.72, 3.72, -10.31 + dz], [-4.73, 3.90, -9.74 + dz]], 0.033, dz ? '#a9856b' : '#d0b8a2',
      { tubularSegments: 32 });
    }
    skylight(b.roof, -4.18, b.roofY, -7.77, 0.82, 1.09);
    const pylon = group(b.roof, 'AMANE SHORE rooftop pylon', -8.65, b.roofY, -10.20);
    cyl(pylon, 0, 0.95, 0, 0.062, 0.089, 1.90, '#71918a');
    rbox(pylon, 0, 1.76, 0, 1.22, 0.54, 0.16, 0.037, '#407e6b');
    for (const dz of [-0.089, 0.089]) {
      sign(pylon, '雨岸マート 24H', 0, 1.76, dz, 1.13, 0.44,
        { bg: '#f2edca', color: '#31675b', border: '#6ba48e', glow: { day: 0.18, night: 0.80 }, ry: dz < 0 ? Math.PI : 0 });
    }

    const outdoors = section(b.main, 'Vending, recycling and bicycle');
    const vending = group(outdoors, 'Red beverage vending machine', -9.65, GRADE, -5.95);
    rbox(vending, 0, 0.88, 0, 0.59, 1.76, 0.54, 0.048, '#aa514d');
    rbox(vending, 0, 0.96, 0.271, 0.53, 1.57, 0.028, 0.02, '#d17467');
    surface(vending, 0, 0.995, 0.290, 0.49, 1.47, artwork(textures.vendingFront, '#fff2e6', '#ffe3cb', 0.64));
    rbox(vending, 0.028, 0.292, 0.298, 0.310, 0.133, 0.025, 0.015, IRON);
    box(vending, 0.027, 0.327, 0.314, 0.270, 0.032, 0.007, '#78878b', detail);
    box(vending, 0.181, 0.891, 0.309, 0.053, 0.105, 0.014, chrome, detail);
    wash(outdoors, -9.65, GRADE + 0.010, -5.19, 1.29, 1.23, '#ffc4a3', 0.27);
    const bin = group(outdoors, 'Bottle recycling bin', -9.77, GRADE, -6.55);
    rbox(bin, 0, 0.33, 0, 0.40, 0.66, 0.38, 0.047, '#739587');
    for (const x of [-0.097, 0.097]) {
      cyl(bin, x, 0.668, 0.01, 0.075, 0.075, 0.018, STEEL, { segments: 14 });
      cyl(bin, x, 0.680, 0.01, 0.058, 0.058, 0.009, IRON, { segments: 14 });
    }
    for (const x of [-7.70, -6.94]) {
      cyl(outdoors, x, GRADE + 0.26, -5.48, 0.043, 0.053, 0.52, IRON);
      cyl(outdoors, x, GRADE + 0.453, -5.48, 0.044, 0.044, 0.062, '#d3a150');
    }
    bicycle(outdoors, -7.12, -5.535, '#4c7969', 0.055, 0.82);
    pointLights.push(addPointLight(b.main, [-5.6, 2.6, -7.8], '#fff0d0', 2.5, 11.0, true));
  }


  function earthenArch(parent, x, bottom, spring, halfWidth, rise, top) {
    const arc = Array.from({ length: 17 }, (_, i) => {
      const a = i * Math.PI / 16;
      return [x + halfWidth * Math.cos(a), spring + rise * Math.sin(a)];
    });
    const opening = new THREE.Shape();
    opening.moveTo(x - halfWidth, bottom);
    opening.lineTo(x + halfWidth, bottom);
    arc.forEach(([px, py]) => opening.lineTo(px, py));
    opening.closePath();
    const spandrel = new THREE.Shape();
    spandrel.moveTo(x + halfWidth, top);
    arc.forEach(([px, py]) => spandrel.lineTo(px, py));
    spandrel.lineTo(x - halfWidth, top);
    spandrel.closePath();
    surface(parent, 0, 0, -0.047, 1, 1, mat('#c5ddd6', {
      opacity: glass.opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }), { geometry: new THREE.ShapeGeometry(opening) });
    surface(parent, 0, 0, -0.017, 1, 1, brick, { geometry: new THREE.ShapeGeometry(spandrel) });
    tube(parent, arc.map(([px, py]) => [px, py, 0.013]), 0.043, WALNUT, { tubularSegments: 18 });
    for (const [i, [px, py]] of arc.entries()) {
      const angle = i * Math.PI / 16;
      box(parent, px + 0.088 * Math.cos(angle), py + 0.077 * Math.sin(angle), 0.019,
        0.114, 0.083, 0.081, ['#ddc9ab', '#cfb89c', '#e7d3b6'][i % 3], { rz: angle - HALF_PI });
    }
    for (const px of [x - halfWidth, x, x + halfWidth]) {
      const y = px === x ? spring + rise : spring;
      box(parent, px, midpoint(bottom, y), -0.019, 0.061, y - bottom, 0.094, WALNUT);
    }
    box(parent, x, spring, -0.019, halfWidth * 2, 0.055, 0.084, WALNUT);
    rbox(parent, x, bottom - 0.028, 0.035, halfWidth * 2 + 0.23, 0.092, 0.23, 0.018, CREAM);
  }

  function bench(parent, x, y, z, w, d, seatColor, backColor) {
    for (const dx of [-w * 0.41, w * 0.41]) box(parent, x + dx, y + 0.185, z, 0.078, 0.37, d - 0.04, IRON, { nonSolid: true });
    rbox(parent, x, y + 0.385, z, w, 0.105, d, 0.028, seatColor, { nonSolid: true });
    if (backColor) rbox(parent, x, y + 0.64, z + d / 2 - 0.036, w, 0.45, 0.087, 0.030, backColor, { nonSolid: true });
  }

  function bookcase(parent, x, y, z, width, height, tiers, columns, depth = 0.28) {
    const clearWidth = width - 0.055;
    const back = z - depth / 2 + 0.0165;
    box(parent, x, y + height / 2, back, clearWidth, height, 0.033, WALNUT);
    for (const dx of [-width / 2, width / 2]) box(parent, x + dx, y + height / 2, z, 0.055, height, depth, WALNUT);
    for (let row = 0; row <= tiers; row++) {
      const sy = y + row * height / tiers;
      box(parent, x, sy, z + 0.0165, clearWidth, 0.046, depth - 0.033, CEDAR);
      if (row >= tiers) continue;
      for (let i = 0; i < columns; i++) {
        const h = height / tiers * (0.42 + ((i * 13 + row * 7) % 9) * 0.045);
        const w = width / columns * (0.63 + ((i + row) % 3) * 0.10);
        const px = x + ((i + 0.5) / columns - 0.5) * (width - 0.10);
        box(parent, px, sy + 0.031 + h / 2, z + 0.027, w, h, depth * 0.60,
          PALETTE[(i + row * 3) % 8], { rz: i % 7 === 3 ? -0.12 : 0, ...detail });
        box(parent, px, sy + h * 0.82, z + 0.027 + depth * 0.306, w * 0.74, 0.013, 0.006, CREAM, detail);
      }
    }
  }

  function buildVinyl() {
    const b = building('vinylCafe', '潮音レコード & 珈琲', 6.20, true);
    const props = section(b.main, 'Vinyl and espresso bar');
    const lounge = section(b.main, '2F reading and jazz lounge');
    const room = section(lounge, 'Books, leather booths and lamps');
    b.shell.floor2.push(lounge);
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const upper = FLOOR + 3;
    const first = rectangleWalls(b);
    const second = rectangleWalls(b, 2, lounge);
    deck(props, b, FLOOR - TIMBER_SUBFLOOR, '#a38b74', 0.058);
    boards(props, b.x, FLOOR, b.z, w - 0.21, d - 0.17);
    const holeX = 0.02;
    const holeZ0 = -9.75;
    const holeZ1 = -7.55;
    function upperFloorRect(x0, x1, z0, z1) {
      const rw = x1 - x0;
      const rd = z1 - z0;
      const cx = midpoint(x0, x1);
      const cz = midpoint(z0, z1);
      box(room, cx, upper - TIMBER_SUBFLOOR - 0.049, cz, rw, 0.098, rd, '#987e70');
      boards(room, cx, upper, cz, rw, rd);
    }
    upperFloorRect(holeX, b.maxX - 0.17, b.minZ + 0.175, b.maxZ - 0.175);
    upperFloorRect(b.minX + 0.17, holeX, b.minZ + 0.175, holeZ0);
    upperFloorRect(b.minX + 0.17, holeX, holeZ1, b.maxZ - 0.175);

    // Walkable 45-degree timber-and-iron staircase connecting 1F (-6.75) to 2F (-9.75) along West wall
    const stair = group(props, 'Vinyl interior 1F-2F staircase', 0, 0, 0);
    const stairX = -0.40;
    const stairZTop = -9.75;
    const stairZBot = -6.75;
    const rampY1 = upper - 0.015;
    const rampY2 = FLOOR - 0.015;
    const rampDz = stairZBot - stairZTop;
    const rampDy = rampY2 - rampY1;
    const rampLen = Math.hypot(rampDz, rampDy);
    const rampRx = -Math.atan2(rampDy, rampDz);
    const rampThick = 0.06;
    box(stair, stairX, (rampY1 + rampY2) * 0.5 - Math.cos(rampRx) * rampThick * 0.5,
      (stairZTop + stairZBot) * 0.5 - Math.sin(rampRx) * rampThick * 0.5, 0.80, rampThick, rampLen, IRON, { rx: rampRx });
    const stairSteps = 16;
    for (let i = 0; i < stairSteps; i++) {
      const p = (i + 0.5) / stairSteps;
      const tz = THREE.MathUtils.lerp(stairZBot, stairZTop, p);
      const ty = FLOOR + (upper - FLOOR) * (i + 1) / stairSteps;
      box(stair, stairX, ty - 0.024, tz, 0.78, 0.044, 0.21, i % 2 ? CEDAR : '#9c724c', { nonSolid: true });
      if (i % 3 === 0 || i === stairSteps - 1) {
        strut(stair, [0.00, ty - 0.04, tz], [0.00, ty + 0.86, tz], 0.014, IRON, { ...detail, nonSolid: true });
      }
    }
    for (const sx of [stairX - 0.36, stairX + 0.36]) {
      strut(stair, [sx, FLOOR - 0.07, stairZBot], [sx, upper - 0.07, stairZTop], 0.036, IRON, { nonSolid: true });
    }
    strut(stair, [0.00, FLOOR + 0.88, stairZBot], [0.00, upper + 0.88, stairZTop], 0.024, WALNUT, { nonSolid: true });
    strut(stair, [0.00, FLOOR + 0.48, stairZBot], [0.00, upper + 0.48, stairZTop], 0.012, IRON, { nonSolid: true });

    // 2F stairwell safety rails around the east and south edges of the floor opening
    const railTopY = upper + 0.88;
    const railMidY = upper + 0.46;
    box(room, holeX, railTopY, midpoint(holeZ0, holeZ1), 0.055, 0.052, holeZ1 - holeZ0 + 0.05, WALNUT);
    box(room, holeX, railMidY, midpoint(holeZ0, holeZ1), 0.024, 0.024, holeZ1 - holeZ0, IRON);
    for (let i = 0; i <= 3; i++) {
      const rz = THREE.MathUtils.lerp(holeZ0, holeZ1, i / 3);
      box(room, holeX, upper + 0.44, rz, 0.036, 0.88, 0.036, IRON);
    }
    box(room, midpoint(-0.80, holeX), railTopY, holeZ1, holeX + 0.82, 0.052, 0.055, WALNUT);
    box(room, midpoint(-0.80, holeX), railMidY, holeZ1, holeX + 0.80, 0.024, 0.024, IRON);
    box(room, -0.40, upper + 0.44, holeZ1, 0.036, 0.88, 0.036, IRON);
    for (const [floor, bottom, top] of [[first, FLOOR, upper], [second, upper, b.roofY]]) {
      const base = floor === first ? GRADE : bottom;
      panel(floor.north, -w / 2, w / 2, base, top, 0.18, brick);
      panel(floor.west, -d / 2 + 0.18, d / 2 - 0.18, base, top, 0.17, brick);
      panel(floor.east, -d / 2 + 0.18, -1.43, base, top, 0.17, brick);
      panel(floor.east, 0.13, d / 2 - 0.18, base, top, 0.17, brick);
      const sideSill = bottom + 0.57;
      const sideHead = top - 0.56;
      panel(floor.east, -1.43, 0.13, base, sideSill, 0.17, brick);
      if (floor === second) earthenArch(floor.east, -0.65, sideSill, sideHead - 0.35, 0.78, 0.35, top);
      else {
        framePane(floor.east, -1.43, 0.13, sideSill, sideHead, -0.061, WALNUT);
        panel(floor.east, -1.43, 0.13, sideHead, top, 0.17, brick);
        for (const y of [sideSill, sideHead]) box(floor.east, -0.65, y, 0.028, 1.73, 0.11, 0.17, CREAM);
      }
      for (const x of [-w / 2 + 0.09, w / 2 - 0.09]) {
        for (let i = 0; i < 9; i++) {
          const y = bottom + 0.16 + i * 0.31;
          const length = i % 2 ? 0.30 : 0.19;
          box(floor.south, x, y, 0.027, length, 0.16, 0.12, i % 2 ? '#d4bca3' : '#e3cfb0');
        }
      }
      box(floor.south, 0, top - 0.073, 0.030, w + 0.06, 0.126, 0.166, '#d6bfa5');
    }

    const sx = first.south;
    panel(sx, -w / 2, w / 2, 2.49, upper, 0.18, brick);
    for (const [x0, x1] of [[-2.9, -0.85], [0.65, 2.9]]) {
      panel(sx, x0, x1, GRADE, 0.78, 0.17, brick);
      framePane(sx, x0 + 0.13, x1 - 0.10, 0.79, 2.49, -0.069, WALNUT);
      box(sx, midpoint(x0, x1), 1.61, -0.044, 0.054, 1.69, 0.086, WALNUT);
      rbox(sx, midpoint(x0, x1), 0.771, 0.019, x1 - x0 - 0.11, 0.10, 0.22, 0.019, CREAM);
    }
    framePane(sx, -0.85, 0.65, 2.36, 2.49, -0.065, WALNUT);
    framePane(sx, -1.35, -0.85, FLOOR + 0.030, 2.36, -0.042, WALNUT);
    framePane(sx, 0.65, 1.15, FLOOR + 0.030, 2.36, -0.043, WALNUT);
    box(sx, -0.10, FLOOR - 0.029, 0.08, 1.53, 0.060, 0.58, '#b99f8f');
    box(sx, 0, 2.987, 0.036, 4.86, 0.444, 0.137, WALNUT);
    surface(sx, 0, 2.987, 0.122, 4.73, 0.375, artwork(textures.vinylFasciaSign, '#fff0d6', '#ffd6ad', 1.04));

    const awning = group(sx, 'Striped canvas awning', 0, 2.63, 0.45);
    awning.userData.visitorNonSolid = true;
    const awningW = 5.33;
    for (let i = 0; i < 24; i++) {
      const x = ((i + 0.5) / 24 - 0.5) * awningW;
      const stripe = i % 2 ? '#e8d9b9' : '#a75655';
      box(awning, x, 0, -0.065, awningW / 24 - 0.001, 0.036, 0.85, stripe, { rx: 0.25, nonSolid: true });
      box(awning, x, -0.150, 0.341, awningW / 24 - 0.001, 0.134, 0.024, stripe, { nonSolid: true });
      cyl(awning, x, -0.208, 0.341, awningW / 48 - 0.002, awningW / 48 - 0.002, 0.010, stripe,
        { rx: HALF_PI, segments: 6, nonSolid: true });
    }
    for (const x of [-2.43, 2.43]) {
      tube(sx, [[x, 2.24, 0.035], [x, 2.31, 0.29], [x, 2.53, 0.74]], 0.021, IRON);
      strut(sx, [x, 2.53, 0.04], [x, 2.53, 0.72], 0.020, IRON);
    }
    bar(sx, 0, 2.50, 0.34, 4.64);
    wash(sx, 0, GRADE + 0.009, 0.54, 5.85, 1.81, '#ffc199', 0.35);

    const tx = second.south;
    panel(tx, -w / 2, w / 2, upper, 3.84, 0.18, brick);
    const arches = [-1.85, 0, 1.85];
    let last = -w / 2;
    for (const x of arches) {
      panel(tx, last, x - 0.78, 3.84, b.roofY - 0.08, 0.18, brick);
      earthenArch(tx, x, 3.84, 5.29, 0.78, 0.48, b.roofY - 0.08);
      last = x + 0.78;
    }
    panel(tx, last, w / 2, 3.84, b.roofY - 0.08, 0.18, brick);
    const blade = group(second.east, 'Coral neon corner blade', b.z + 5.55, 4.20, 4.92 - b.maxX, -0.25);
    for (const y of [-0.88, 0.88]) {
      box(blade, -0.15, y, -0.06, 0.30, 0.079, 0.14, IRON);
      box(blade, -0.29, y, -0.06, 0.049, 0.19, 0.16, STEEL);
    }
    rbox(blade, 0, 0, 0, 0.190, 2.35, 0.67, 0.028, '#48536a');
    const neon = artwork(textures.vinylNeonSign, '#ffd7de', '#ff92a7', 1.72);
    surface(blade, 0.112, 0, 0, 0.622, 2.30, neon, { ry: HALF_PI });
    surface(blade, -0.112, 0, 0, 0.622, 2.30, neon, { ry: -HALF_PI });
    surface(blade, 0, 0, 0.352, 0.171, 2.28, lamp('#ffc2c6', '#ff6d92', 1.25));
    wash(blade, 0.00, 0, 0.373, 1.25, 2.75, '#fc799d', 0.36);

    const covers = textures.recordSleeves.map(tex => artwork(tex));
    for (let i = 0; i < 2; i++) {
      const bin = group(props, 'Vinyl flip-bin ' + (i + 1), 0.36, FLOOR, -7.65 - i * 1.29, HALF_PI);
      box(bin, 0, 0.387, 0, 1.19, 0.77, 0.68, WALNUT);
      box(bin, 0, 0.64, 0.323, 1.24, 0.20, 0.06, CEDAR);
      box(bin, 0, 0.83, -0.322, 1.24, 0.32, 0.06, CEDAR);
      for (const x of [-0.60, -0.20, 0.20, 0.60]) box(bin, x, 0.78, 0, 0.029, 0.28, 0.67, CEDAR);
      for (let lane = 0; lane < 3; lane++) for (let row = 0; row < 7; row++) {
        const x = (lane - 1) * 0.397;
        const y = 0.821 + row * 0.013;
        const z = 0.24 - row * 0.078;
        box(bin, x, y, z, 0.314, 0.302, 0.025, PALETTE[(lane + row + i * 2) % 8], { rx: -0.20, ...detail });
        surface(bin, x, y + 0.003, z + 0.030, 0.30, 0.29, covers[(lane + row * 3 + i * 2) % covers.length], { rx: -0.20 });
      }
    }
    const counter = group(props, 'Walnut espresso bar', 2.65, FLOOR, -9.39);
    rbox(counter, 0, 0.49, -0.035, 3.69, 0.97, 0.65, 0.027, WALNUT);
    rbox(counter, 0, 1.00, 0, 3.81, 0.082, 0.77, 0.022, wood);
    for (let i = 0; i < 34; i++) {
      box(counter, -1.78 + i * 0.108, 0.52, 0.30, 0.041, 0.84, 0.022,
        i % 3 ? '#916548' : '#a87b54', detail);
    }
    strut(counter, [-1.73, 0.25, 0.361], [1.73, 0.25, 0.361], 0.016, BRASS, detail);
    espresso(counter, 0.99, 1.041, -0.02);
    const dome = mat('#d8e3d6', { side: THREE.DoubleSide, opacity: 0.16, transparent: true, depthWrite: false });
    cyl(counter, -1.25, 1.057, 0.027, 0.181, 0.181, 0.032, CREAM, { segments: 16 });
    orb(counter, -1.25, 1.119, 0.027, 0.176, 0.109, 0.176, dome);
    for (let i = 0; i < 5; i++) orb(counter, -1.25 + 0.10 * Math.cos(i * 1.25), 1.101,
      0.027 + 0.10 * Math.sin(i * 1.25), 0.043, 0.028, 0.036, '#c58c56', detail);

    for (const x of [1.49, 2.54, 3.59]) {
      const seat = group(props, 'Brass and walnut bar stool', x, FLOOR, -8.74);
      seat.userData.visitorNonSolid = true;
      cyl(seat, 0, 0.622, 0, 0.169, 0.160, 0.055, WALNUT, { segments: 12, nonSolid: true });
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
        strut(seat, [dx * 0.112, 0.595, dz * 0.112], [dx * 0.128, 0.012, dz * 0.128], 0.014, BRASS, { nonSolid: true });
      }
      const ringMesh = surface(seat, 0, 0.25, 0, 1, 1, mat(BRASS, { metalness: 0.58, roughness: 0.39 }),
        { rx: -HALF_PI, geometry: new THREE.TorusGeometry(0.162, 0.013, 5, 14) });
      ringMesh.userData.visitorNonSolid = true;
      barPendant(props, x, -9.37, 2.37, upper - 0.175, 0.129);
    }

    const glassJar = mat('#d8eadc', { side: THREE.DoubleSide, opacity: 0.22, transparent: true, depthWrite: false });
    const copper = mat('#b77d54', { metalness: 0.51, roughness: 0.37 });
    for (const [row, y] of [1.65, 2.05, 2.45].entries()) {
      const shelf = group(props, 'Lit floating walnut bar shelf', 2.77, y, -10.55);
      box(shelf, 0, 0, 0.080, 3.31, 0.060, 0.298, WALNUT);
      for (const x of [-1.38, 1.38]) {
        box(shelf, x, -0.091, -0.004, 0.043, 0.15, 0.048, IRON, detail);
        strut(shelf, [x, -0.132, 0.015], [x, -0.029, 0.169], 0.009, IRON, detail);
      }
      box(shelf, 0, -0.039, 0.192, 3.05, 0.016, 0.022, amber, detail);
      for (const x of [-1.22, -0.83]) {
        if (row === 1) {
          cyl(shelf, x, 0.116, 0.109, 0.073, 0.092, 0.168, copper, { segments: 16 });
          cyl(shelf, x, 0.211, 0.109, 0.058, 0.079, 0.027, copper, { segments: 16 });
          orb(shelf, x, 0.239, 0.109, 0.019, 0.015, 0.019, WALNUT, detail);
          tube(shelf, [[x - 0.07, 0.076, 0.17], [x - 0.138, 0.10, 0.18], [x - 0.173, 0.183, 0.18],
            [x - 0.212, 0.194, 0.16]], 0.013, copper, detail);
          tube(shelf, [[x + 0.063, 0.18, 0.09], [x + 0.13, 0.168, 0.09], [x + 0.104, 0.071, 0.09]], 0.014, WALNUT, detail);
        } else {
          cyl(shelf, x, 0.126, 0.098, 0.079, 0.079, 0.183, glassJar, { openEnded: true, segments: 16, ...detail });
          cyl(shelf, x, 0.085, 0.098, 0.065, 0.069, 0.105, row ? '#754c35' : '#573d33', { segments: 14 });
          cyl(shelf, x, 0.228, 0.098, 0.081, 0.081, 0.022, CEDAR, { segments: 16 });
          for (let i = 0; i < 7; i++) orb(shelf, x + 0.043 * Math.cos(i * 2.4), 0.14, 0.098 + 0.046 * Math.sin(i * 2.4),
            0.014, 0.009, 0.015, i % 2 ? '#8b5e41' : '#694834', detail);
        }
      }
      for (let i = 0; i < 4; i++) {
        const x = -0.40 + i * 0.205;
        const glaze = i % 2 ? '#9bac91' : '#f0e3cc';
        cup(shelf, x, 0.03, 0.092, glaze);
        if (i % 2 === row % 2) cup(shelf, x + 0.004, 0.087, 0.093, glaze);
      }
      for (let i = 0; i < 4; i++) bottle(shelf, 0.47 + i * 0.167, 0.032, 0.106,
        ['#a96d45', '#92532e', '#b78443', '#765042'][i], 1.45, BRASS);
      if (row > 0) {
        plant(shelf, 1.34, 0.031, 0.106, 0.48, '#a38568');
        const vine = [[1.34, 0.17, 0.11], [1.44, 0.08, 0.244], [1.48, -0.13, 0.25], [1.38, -0.27, 0.27]];
        tube(shelf, vine, 0.005, '#61794e', detail);
        for (let i = 0; i < 4; i++) {
          const leaf = orb(shelf, 1.423 + 0.068 * Math.sin(i * 1.83), 0.056 - i * 0.091, 0.258 + i * 0.008,
            0.039, 0.061, 0.012, i % 2 ? '#7c985d' : '#55794c', detail);
          leaf.rotation.z = i % 2 ? 0.64 : -0.71;
        }
      }
    }

    const menu = group(props, 'Framed chalkboard coffee and jazz menu', 0.14, 2.40, -10.563);
    box(menu, 0, 0, 0, 1.43, 0.647, 0.046, WALNUT);
    box(menu, 0, 0, 0.035, 1.35, 0.568, 0.025, '#37413a');
    for (const [y, label] of [[0.195, '本日の珈琲 · JAZZ'], [0.049, 'BLEND  ¥520'], [-0.070, 'LATTE  ¥580'], [-0.189, 'MATCHA  ¥600']]) {
      sign(menu, label, 0, y, 0.065, 1.26, 0.108, { bg: '#37413a', color: '#f0e6ce', canvasHeight: 96 });
    }
    for (const [i, x] of [-0.31, 0.60].entries()) {
      box(props, x, 1.796, -10.56, 0.431, 0.431, 0.048, WALNUT);
      surface(props, x, 1.796, -10.518, 0.377, 0.377, covers[i * 3]);
    }
    wash(props, 2.79, 1.95, -10.583, 3.65, 1.94, '#ffbd83', 0.36, {});
    wash(props, 0.13, 2.0, -10.584, 1.45, 1.96, '#ffc78f', 0.23, {});
    wash(props, 2.28, FLOOR + 0.019, -7.95, 4.0, 3.8, '#fbc28c', 0.29);

    function cafeTable(x, z, alongZ) {
      const tableGroup = group(props, 'Round oak café table and curved chairs', x, FLOOR, z, alongZ ? HALF_PI : 0);
      const top = 0.75;
      cyl(tableGroup, 0, top - 0.026, 0, 0.326, 0.309, 0.052, '#b48357', { segments: 28 });
      cyl(tableGroup, 0, 0.359, 0, 0.047, 0.071, 0.70, BRASS);
      cyl(tableGroup, 0, 0.028, 0, 0.175, 0.192, 0.056, '#736052', { segments: 18 });
      for (const dx of [-0.142, 0.143]) {
        cyl(tableGroup, dx, top + 0.010, 0.07, 0.081, 0.068, 0.020, CREAM, detail);
        cup(tableGroup, dx - 0.014, top + 0.023, 0.068, dx < 0 ? '#f1e3cb' : '#a4b199', true);
      }
      cyl(tableGroup, 0, top + 0.056, -0.113, 0.030, 0.042, 0.111, '#b18d75', detail);
      strut(tableGroup, [0, top + 0.089, -0.112], [0.034, top + 0.237, -0.133], 0.004, '#65835b', detail);
      orb(tableGroup, 0.033, top + 0.244, -0.132, 0.027, 0.024, 0.027, '#cc9d91', detail);
      for (const side of [-1, 1]) {
        const chair = group(tableGroup, 'Curved oak café chair', side * 0.55, 0, 0, -side * HALF_PI);
        chair.userData.visitorNonSolid = true;
        cyl(chair, 0, 0.438, 0, 0.179, 0.168, 0.057, '#9f714d', { segments: 12, nonSolid: true });
        for (const dx of [-1, 1]) for (const dz of [-1, 1]) strut(chair,
          [dx * 0.106, 0.414, dz * 0.094], [dx * 0.137, 0.012, dz * 0.127], 0.016, WALNUT, { nonSolid: true });
        for (const dx of [-0.143, 0.143]) strut(chair, [dx, 0.423, -0.091], [dx, 0.739, -0.162], 0.016, WALNUT, { nonSolid: true });
        tube(chair, [[-0.155, 0.737, -0.155], [-0.079, 0.796, -0.173], [0.079, 0.796, -0.173],
          [0.155, 0.737, -0.155]], 0.035, '#a67958', { tubularSegments: 8, radialSegments: 6, nonSolid: true });
      }
    }
    cafeTable(3.70, -6.20, false);
    cafeTable(4.25, -7.54, true);

    const station = group(props, 'Vinyl listening station', -0.36, FLOOR, -10.16);
    const stationTop = table(station, 0, 0, 0, 0.71, 0.58, 0.88, WALNUT);
    rbox(station, 0, stationTop + 0.043, 0, 0.61, 0.085, 0.41, 0.022, '#9a7153');
    const record = moving(station, 'Spinning listening record', -0.10, stationTop + 0.09, 0.01);
    record.userData.visitorNonSolid = true;
    cyl(record, 0, 0.006, 0, 0.173, 0.173, 0.012, '#424951', { segments: 18, nonSolid: true });
    cyl(record, 0, 0.019, 0, 0.054, 0.054, 0.007, '#ca8867', { segments: 12, nonSolid: true });
    box(record, 0.027, 0.026, 0.012, 0.028, 0.003, 0.009, CREAM, { nonSolid: true });
    animations.push(elapsed => { record.rotation.y = elapsed * 3.49; });
    tube(station, [[0.252, stationTop + 0.125, -0.141], [0.15, stationTop + 0.119, -0.041],
      [0.054, stationTop + 0.108, 0.023]], 0.010, chrome);

    bookcase(room, 2.48, upper + 0.067, -10.43, 4.04, 2.35, 5, 14, 0.35);
    for (const [i, x] of [0.10, 1.80, 3.69].entries()) {
      bench(room, x, upper, -7.19, 1.30, 0.46, '#a06552', null);
      rbox(room, x, upper + 0.64, -7.38, 1.30, 0.45, 0.087, 0.030, '#865448', { nonSolid: true });
      const lampTop = table(room, x, upper, -6.47, 0.80, 0.63, 0.75, CEDAR);
      const lx = x + 0.15;
      cyl(room, lx, lampTop + 0.014, -6.61, 0.084, 0.084, 0.027, '#ab8b53');
      cyl(room, lx, lampTop + 0.135, -6.61, 0.016, 0.022, 0.242, '#b2965f');
      orb(room, lx, lampTop + 0.249, -6.61, 0.122, 0.062, 0.114, amber, detail);
      orb(room, lx, lampTop + 0.288, -6.61, 0.119, 0.044, 0.11, i === 1 ? '#bba66e' : '#7d9c7d', detail);
      box(room, x - 0.14, lampTop + 0.02, -6.41, 0.22, 0.035, 0.15, PALETTE[i + 2], { ry: -0.28 });
      wash(room, x, lampTop + 0.017, -6.49, 0.74, 0.58, '#ffd891', 0.48);
      pendant(b.roof, x, 5.75, -8.39, amber, 0.26, 0.108);
    }
    plant(room, 4.35, upper, -7.55, 1.31, '#a77154');
    wash(room, 1.85, upper + 0.018, -8.0, 5.20, 4.30, '#ffd1a0', 0.32);
    wash(room, b.x, 4.70, -10.239, 4.96, 2.22, '#ffc994', 0.22, {});
    flatRoof(b);
    for (const x of [0.14, 1.38]) condenser(b.roof, x, b.roofY, -9.69, 0.92);
    skylight(b.roof, 2.93, b.roofY, -7.39, 1.17, 1.12, amber);
    duct(b.roof, 4.34, b.roofY, -10.13);
    pointLights.push(addPointLight(b.main, [2.60, 2.49, -8.58], '#ffd6a5', 6.4, 9.5, true));
  }

  function buildLaundry() {
    const b = building('laundry', '波音コインランドリー', 3.30);
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const props = section(b.main, 'Laundry appliances and folding area');
    const walls = rectangleWalls(b);
    deck(props, b, FLOOR - 0.020, '#c4d4cb');
    surface(props, b.x, FLOOR, b.z, w, d,
      ceramic('#aebfb6', ['#c1d4cd', '#c8dbd2', '#c3d8d5'], 4, [4, 3.5]), { rx: -HALF_PI });
    const mintTile = ceramic('#a8bdb3', ['#caddd4', '#d8e8df', '#ccdfd4', '#c8ddd4'], 4, [5, 2]);
    for (const face of ['north', 'east', 'west']) {
      const wallWidth = face === 'north' ? w : d - 0.32;
      if (face === 'north') {
        panel(walls[face], -w / 2, w / 2, GRADE, b.roofY, 0.15, tileWall);
      } else {
        // Match the inside face of the plinth, window frame and projecting fascia at the storefront.
        for (const [low, high, south] of [[GRADE, 0.56, 0.15], [0.56, 2.67, 0.088], [2.67, b.roofY, 0.079]]) {
          const left = -d / 2 + (face === 'east' ? south : 0.15);
          const right = d / 2 - (face === 'east' ? 0.15 : south);
          panel(walls[face], left, right, low, high, 0.15, tileWall);
        }
      }
      const tileWidth = face === 'north' ? w - 0.34 : wallWidth - 0.035;
      surface(walls[face], 0, midpoint(FLOOR, 1.55), -0.170, tileWidth, 1.55 - FLOOR, mintTile, { ry: Math.PI });
      box(walls[face], 0, 1.55, -0.189, tileWidth - 0.037, 0.050, 0.052, wood);
    }
    const doorMiddle = 8.30 - b.x;
    const doorHalf = 0.85;
    for (const [x0, x1] of [[-2.50, doorMiddle - doorHalf], [doorMiddle + doorHalf, 2.50]]) {
      panel(walls.south, x0, x1, GRADE, 0.56, 0.15, TEAL);
      framePane(walls.south, x0 + 0.02, x1 - 0.02, 0.56, 2.67, -0.055, STEEL);
      box(walls.south, midpoint(x0, x1), 1.62, -0.035, 0.043, 2.12, 0.061, STEEL);
    }
    box(walls.south, doorMiddle, FLOOR - 0.020, 0.194, 1.70, 0.036, 0.388, chrome);
    framePane(walls.south, doorMiddle - doorHalf, doorMiddle + doorHalf, 2.43, 2.67, -0.033, STEEL);
    panel(walls.south, -2.5, 2.5, 2.67, b.roofY, 0.22, '#b8ccc4', 0.031);
    surface(walls.south, 0, 2.99, 0.158, 4.83, 0.49,
      artwork(textures.laundrySign, '#e2ffed', '#a0f3e1', 1.18));
    bar(walls.south, 0, 2.625, 0.165, 4.79, mint);
    wash(walls.south, 0, GRADE + 0.009, 0.52, 5.43, 1.85, '#92ede2', 0.40);
    for (const x of [6.98, 8.30, 9.62]) {
      bar(b.roof, x, 3.05, -7.78, 3.11, mint, true);
      wash(props, x, FLOOR + 0.018, -7.81, 1.30, 4.10, '#b3f5e9', 0.33);
    }

    const windowMat = mat('#c3e2dc', { opacity: 0.14, depthWrite: false, transparent: true, side: THREE.DoubleSide });
    const perforation = new THREE.CircleGeometry(0.011, 8);
    owned.push(perforation);
    for (let i = 0; i < 5; i++) {
      const washX = 6.79 + i * 0.72;
      const machine = group(props, 'Stainless washer ' + (i + 1), washX, FLOOR, -9.67);
      machine.scale.x = 0.82;
      box(machine, 0, 0.634, -0.34, 0.75, 1.29, 0.08, '#8f9fa6');
      for (const x of [-0.35, 0.35]) box(machine, x, 0.652, -0.011, 0.077, 1.28, 0.65, chrome);
      box(machine, 0, 0.079, -0.025, 0.702, 0.158, 0.66, '#8a9a9f');
      rbox(machine, 0, 1.244, -0.006, 0.798, 0.132, 0.70, 0.025, chrome);
      const front = new THREE.Shape();
      front.moveTo(-0.374, 0.133);
      front.lineTo(0.374, 0.133);
      front.lineTo(0.374, 1.185);
      front.lineTo(-0.374, 1.185);
      front.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 0.614, 0.256, 0, Math.PI * 2, true);
      front.holes.push(hole);
      surface(machine, 0, 0, 0.325, 1, 1, chrome, { geometry: new THREE.ShapeGeometry(front, 16) });
      const faceRim = new THREE.TorusGeometry(0.252, 0.038, 8, 28);
      surface(machine, 0, 0.614, 0.343, 1, 1, chrome, { geometry: faceRim });
      cyl(machine, 0, 0.614, 0.208, 0.247, 0.239, 0.18, chrome, { rx: HALF_PI, openEnded: true, segments: 28 });
      surface(machine, 0, 0.614, 0.371, 1, 1, windowMat, { geometry: new THREE.CircleGeometry(0.219, 28) });
      box(machine, 0.266, 0.622, 0.374, 0.070, 0.101, 0.033, IRON);
      box(machine, 0, 1.117, 0.350, 0.704, 0.127, 0.071, IRON, { rx: -0.25 });
      box(machine, -0.115, 1.119, 0.394, 0.18, 0.042, 0.013, mint, { rx: -0.25, ...detail });
      for (const x of [0.043, 0.107, 0.17]) orb(machine, x, 1.132, 0.399, 0.015, 0.015, 0.009, amber, detail);
      cyl(machine, 0.259, 1.122, 0.406, 0.036, 0.036, 0.015, chrome, { rx: HALF_PI });
      const rotor = moving(machine, 'Spinning stainless drum ' + (i + 1), 0, 0.614, 0.198);
      cyl(rotor, 0, 0, 0.007, 0.234, 0.234, 0.024, chrome, { rx: HALF_PI, segments: 24, ...detail });
      const ports = new THREE.InstancedMesh(perforation, mat('#596d78'), 32);
      const offset = new THREE.Matrix4();
      for (let j = 0; j < 32; j++) {
        const radius = j < 16 ? 0.201 : 0.164;
        const angle = (j + (j >= 16 ? 0.5 : 0)) * Math.PI / 8;
        ports.setMatrixAt(j, offset.makeTranslation(radius * Math.cos(angle), radius * Math.sin(angle), 0.020));
      }
      ports.instanceMatrix.needsUpdate = true;
      rotor.add(ports);
      owned.push(ports);
      for (let j = 0; j < 3; j++) {
        const angle = j * 2.094 + i;
        const cloth = orb(rotor, 0.118 * Math.cos(angle), 0.118 * Math.sin(angle), 0.084,
          0.101, 0.054, 0.053, PALETTE[(i + j * 3) % 8], detail);
        cloth.rotation.z = angle + HALF_PI;
      }
      animations.push(elapsed => { rotor.rotation.z = -elapsed * (2.25 + i * 0.31) + i * 1.3; });
    }

    const waiting = group(props, 'West wall cedar waiting bench', 6.12, FLOOR, -7.82, HALF_PI);
    for (const x of [-0.78, 0.78]) box(waiting, x, 0.205, 0.013, 0.082, 0.41, 0.32, CEDAR);
    rbox(waiting, 0, 0.422, 0.035, 1.98, 0.084, 0.384, 0.016, wood);
    rbox(waiting, 0, 0.63, -0.143, 1.98, 0.36, 0.057, 0.022, wood);
    for (const [i, x] of [-0.65, 0, 0.65].entries()) {
      const fabric = i % 2 ? '#91b8ae' : '#eadfca';
      rbox(waiting, x, 0.484, 0.052, 0.602, 0.071, 0.320, 0.031, fabric);
      rbox(waiting, x + 0.037, 0.669, -0.081, 0.49, 0.237, 0.093, 0.034, fabric, { rx: -0.11 });
    }
    const magazines = group(props, 'Cedar magazine stand beside bench', 6.14, FLOOR, -6.51, HALF_PI);
    box(magazines, 0, 0.333, -0.090, 0.42, 0.666, 0.045, wood);
    for (const x of [-0.216, 0.216]) box(magazines, x, 0.269, 0, 0.036, 0.538, 0.205, CEDAR);
    for (const [j, y] of [0.20, 0.405].entries()) {
      box(magazines, 0, y, 0.023, 0.38, 0.027, 0.176, wood);
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * 0.118;
        box(magazines, x, y + 0.093, 0.031, 0.103, 0.166, 0.017, PALETTE[i + j * 3], { rx: -0.16, ...detail });
        box(magazines, x, y + 0.127, 0.073, 0.080, 0.026, 0.006, CREAM, detail);
      }
      box(magazines, 0, y + 0.046, 0.129, 0.40, 0.050, 0.024, CEDAR);
    }

    const folding = group(props, 'East wall oak folding counter', 10.335, FLOOR, -7.81, -HALF_PI);
    const top = table(folding, 0, 0, 0, 1.95, 0.624, 0.91, wood, '#f5eee1');
    box(folding, 0, 0.219, 0, 1.79, 0.045, 0.51, '#e7dfcc');
    box(folding, 0, 0.831, 0.267, 1.92, 0.085, 0.040, '#f3e9d9');
    for (const [i, x] of [-0.45, 0.45].entries()) {
      const tint = i ? '#78a59e' : '#cfa29f';
      const y = 0.243;
      rbox(folding, x, y + 0.025, 0, 0.41, 0.05, 0.336, 0.018, tint);
      for (const z of [-0.155, 0.155]) {
        for (let j = 0; j < 8; j++) box(folding, x - 0.175 + j * 0.05, y + 0.118, z, 0.016, 0.162, 0.018, tint, detail);
        rbox(folding, x, y + 0.211, z, 0.417, 0.031, 0.032, 0.010, tint);
      }
      for (const dx of [-0.192, 0.192]) {
        for (const z of [-0.099, 0, 0.099]) box(folding, x + dx, y + 0.116, z, 0.018, 0.156, 0.017, tint, detail);
        rbox(folding, x + dx, y + 0.211, 0, 0.031, 0.031, 0.28, 0.011, tint);
      }
      for (let j = 0; j < 4; j++) rbox(folding, x + j * 0.009, top + 0.022 + j * 0.041, 0.026 + j * 0.009,
        0.40 - j * 0.019, 0.046, 0.304 - j * 0.009, 0.015, PALETTE[(i * 4 + j + 2) % 8], detail);
    }

    const soap = group(props, 'Wall-mounted detergent dispenser', 10.619, 0.94, -9.01, -HALF_PI);
    rbox(soap, 0, 0.333, 0.097, 0.48, 0.666, 0.192, 0.025, '#659693');
    box(soap, 0, 0.371, 0.197, 0.365, 0.221, 0.021, '#d5e6db');
    for (let i = 0; i < 4; i++) box(soap, -0.139 + i * 0.092, 0.37, 0.225, 0.068, 0.131, 0.019, PALETTE[i + 2], detail);
    box(soap, 0, 0.119, 0.208, 0.249, 0.068, 0.026, IRON);
    sign(soap, '洗剤', 0, 0.563, 0.21, 0.37, 0.112, { bg: '#427e7c', glow: { day: 0.25, night: 0.65 } });

    const change = group(props, 'Stainless coin change machine', 10.517, FLOOR, -6.52, -HALF_PI);
    rbox(change, 0, 0.573, 0, 0.382, 1.145, 0.224, 0.022, chrome);
    sign(change, '両替機', 0, 0.991, 0.130, 0.310, 0.168, { bg: '#4d827d', color: '#fff5dd', border: '#a4c3ad' });
    box(change, 0, 0.791, 0.124, 0.19, 0.071, 0.026, IRON);
    box(change, 0.017, 0.792, 0.145, 0.112, 0.017, 0.009, mint, detail);
    box(change, 0, 0.455, 0.130, 0.246, 0.089, 0.035, '#536568');
    const waste = group(props, 'Round mesh wastebasket', 10.448, FLOOR, -6.026);
    cyl(waste, 0, 0.028, 0, 0.146, 0.131, 0.056, IRON, { segments: 16 });
    for (const y of [0.08, 0.151, 0.222, 0.293, 0.365]) {
      surface(waste, 0, y, 0, 1, 1, chrome, {
        rx: -HALF_PI, geometry: new THREE.TorusGeometry(0.139 + y * 0.083, 0.006, 5, 16),
      });
    }
    for (let i = 0; i < 22; i++) {
      const dx = Math.cos(i * Math.PI / 11);
      const dz = Math.sin(i * Math.PI / 11);
      strut(waste, [dx * 0.14, 0.046, dz * 0.14], [dx * 0.169, 0.369, dz * 0.169], 0.005, IRON, detail);
    }

    const northGuide = group(walls.north, 'Washer price and cycle guide', 0, 0, -0.215, Math.PI);
    framedSign(northGuide, '洗濯 30分 ¥400 · 乾燥 10分 ¥100', 0, 1.96, 0, 2.35, 0.335,
      { bg: '#e7eddb', color: '#3a615b', border: '#8b9f84' });
    const westGuide = group(walls.west, 'Laundry use guide above waiting bench', 0, 0, -0.217, Math.PI);
    framedSign(westGuide, 'ご利用案内', 0, 2.08, 0, 1.26, 0.325,
      { bg: '#e7eddb', color: '#3a615b', border: '#8b9f84' });

    const monstera = group(props, 'Potted monstera', 6.22, FLOOR, -6.15);
    cyl(monstera, 0, 0.112, 0, 0.142, 0.101, 0.224, '#aa876e', { segments: 18 });
    cyl(monstera, 0, 0.225, 0, 0.135, 0.131, 0.016, '#5d5142', { segments: 18 });
    const leaf = new THREE.Shape();
    leaf.moveTo(0, 0);
    leaf.bezierCurveTo(-0.13, -0.017, -0.153, 0.066, -0.102, 0.089);
    leaf.lineTo(-0.046, 0.098);
    leaf.bezierCurveTo(-0.170, 0.116, -0.104, 0.161, -0.071, 0.174);
    leaf.lineTo(-0.024, 0.157);
    leaf.bezierCurveTo(-0.111, 0.20, -0.029, 0.245, 0, 0.278);
    leaf.bezierCurveTo(0.058, 0.239, 0.123, 0.188, 0.039, 0.151);
    leaf.lineTo(0.081, 0.167);
    leaf.bezierCurveTo(0.151, 0.14, 0.134, 0.103, 0.052, 0.092);
    leaf.lineTo(0.110, 0.083);
    leaf.bezierCurveTo(0.165, 0.030, 0.081, -0.022, 0, 0);
    leaf.closePath();
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.4;
      const x = Math.sin(angle) * 0.123;
      const z = Math.cos(angle) * 0.123;
      const y = 0.38 + i % 4 * 0.098;
      strut(monstera, [0, 0.23, 0], [x, y, z], 0.008, '#5d764c', detail);
      surface(monstera, x, y, z, 0.90, 0.89, mat(['#457559', '#608857', '#3e6651'][i % 3]), {
        rx: 0.69 + i % 3 * 0.17, ry: angle, geometry: new THREE.ShapeGeometry(leaf, 4),
      });
    }

    flatRoof(b);
    condenser(b.roof, 9.55, b.roofY, -8.88, 0.96);
    for (const [x, z, h] of [[6.62, -9.40, 0.39], [7.05, -9.08, 0.49], [9.98, -7.04, 0.35]]) duct(b.roof, x, b.roofY, z, h);
    pointLights.push(addPointLight(b.main, [8.3, 2.3, -7.4], '#9ae8ee', 1.8, 8.8, true));
  }


  function curtain(parent, x, y, z, side, height, color) {
    // One pleated surface per curtain keeps the fabric continuous at every fold.
    const geometry = new THREE.PlaneGeometry(1, 1, 24, 4);
    const position = geometry.attributes.position;
    const colors = [];
    const cloth = new THREE.Color(color);
    const stripe = new THREE.Color('#dec9ae');
    for (let i = 0; i < position.count; i++) {
      const u = 0.5 + side * position.getX(i);
      const v = 0.5 - position.getY(i);
      const fold = Math.cos(u * Math.PI * 18);
      const drop = height - 0.083 * Math.sin(u * 4);
      position.setXYZ(i, side * (0.58 * u - 0.01), -v * drop, fold * 0.036);
      const thread = Math.cos(u * Math.PI * 6) > 0.52 ? stripe : cloth;
      colors.push(thread.r, thread.g, thread.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const fabric = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.94 });
    owned.push(fabric);
    const fabricMesh = surface(parent, x, y, z, 1, 1, fabric, { geometry });
    fabricMesh.userData.visitorNonSolid = true;
    rbox(parent, x + side * 0.222, y - height * 0.68, z + 0.038, 0.35, 0.036, 0.026, 0.012, '#bba184', { ...detail, nonSolid: true });
  }

  function balconyDoor(parent, x0, x1, y, roomColor) {
    const top = y + 2.26;
    framePane(parent, x0, x1, y + 0.075, top, -0.125, '#697477', { opacity: 0.09, color: '#cbded6' });
    for (const x of [midpoint(x0, x1) - 0.022, midpoint(x0, x1) + 0.022]) {
      box(parent, x, midpoint(y + 0.075, top), -0.124, 0.032, 2.185, 0.058, IRON);
    }
    for (const dx of [-0.085, 0.085]) {
      box(parent, midpoint(x0, x1) + dx, y + 1.03, -0.091, 0.023, 0.167, 0.027, chrome, detail);
    }
    box(parent, midpoint(x0, x1), y + 0.040, -0.045, x1 - x0 + 0.07, 0.06, 0.203, '#b0a59a');
    strut(parent, [x0 + 0.02, top + 0.09, -0.24], [x1 - 0.02, top + 0.09, -0.24], 0.012, '#936f52');
    curtain(parent, x0 + 0.08, top + 0.076, -0.249, 1, 1.97, roomColor);
    curtain(parent, x1 - 0.07, top + 0.077, -0.242, -1, 1.91, '#eee2c9');
  }

  function railing(parent, a, b, y, spacing = 0.154, { skipStart = false, skipEnd = false } = {}) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.ceil(len / spacing);
    for (let i = Number(skipStart); i <= count - Number(skipEnd); i++) {
      const t = i / count;
      box(parent, THREE.MathUtils.lerp(a[0], b[0], t), y + 0.49, THREE.MathUtils.lerp(a[1], b[1], t),
        i === 0 || i === count ? 0.044 : 0.020, 0.94, i === 0 || i === count ? 0.044 : 0.020, IRON, detail);
    }
    for (const [height, radius] of [[0.12, 0.016], [0.955, 0.030]]) {
      strut(parent, [a[0], y + height, a[1]], [b[0], y + height, b[1]], radius, IRON);
    }
  }

  function apartmentFloor(parent, b, y, recesses) {
    const z0 = b.minZ + 0.065;
    const z1 = b.maxZ - 0.065;
    const edges = [...new Set([b.minX + 0.065, b.maxX - 0.065, ...recesses.flatMap(r => [r.minX, r.maxX])])]
      .sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      const minX = edges[i - 1];
      const maxX = edges[i];
      let minZ = z0;
      for (const recess of recesses) {
        if (minX >= recess.maxX || maxX <= recess.minX) continue;
        if (recess.minZ > minZ) {
          deck(parent, { minX, maxX, minZ, maxZ: recess.minZ }, y + 0.009, '#97928a', 0.174, 0);
        }
        minZ = recess.maxZ;
      }
      if (minZ < z1) deck(parent, { minX, maxX, minZ, maxZ: z1 }, y + 0.009, '#97928a', 0.174, 0);
    }
    for (const recess of recesses) {
      deck(parent, recess, y - TIMBER_SUBFLOOR, '#97928a', 0.083, 0);
    }
  }

  function buildApartment() {
    const b = building('apartment', '雨岸ハイツ 3F', 9.28, true);
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const concrete = '#7a8388';
    const trim = '#566370';
    const plasterInside = mat('#f2dfc3', { emissive: '#eac295', intensity: 0.16 });
    const temperature = ['#ffd699', '#ffca84', '#ffe4b5'];
    const westEnds = [7.31, 10.64];
    const cornerEnds = [11.25, 14.72];
    const stairMidX = 5.90;
    const handrail = new THREE.CylinderGeometry(1, 1, 1, 8, 6, true);
    owned.push(handrail);
    const roomRear = -12.56;
    const roomFront = -11.01;
    const alcoveRear = -15.775;
    const recesses = [
      { minX: 13.76, maxX: 15.18, minZ: alcoveRear, maxZ: roomRear },
      ...[westEnds, cornerEnds].map(([a, c]) => ({
        minX: a - 0.07, maxX: c + 0.07, minZ: roomRear, maxZ: roomFront,
      })),
    ];

    for (let floor = 0; floor < 3; floor++) {
      const y = FLOOR + floor * 3;
      const top = y + 3;
      const story = section(b.main, (floor + 1) + 'F apartment and terrace');
      if (floor > 0) b.shell.floor2.push(story);
      const rooms = section(story, 'Two furnished recessed apartment units');
      const faces = rectangleWalls(b, floor + 1, story, { north: 0.18, south: 0.22 });
      apartmentFloor(rooms, b, y, recesses);
      panel(faces.north, -w / 2, w / 2, y, top, 0.18, concrete);
      panel(faces.south, -w / 2, w / 2, y + 2.26, top, 0.22, concrete);
      const left = westEnds.map(x => x - b.x);
      const right = cornerEnds.map(x => x - b.x);
      for (const [a, c] of [[-w / 2, left[0]], [left[1], right[0]], [right[1], w / 2]]) {
        panel(faces.south, a, c, y, y + 2.26, 0.22, concrete);
        for (let py = y + 0.23; py < y + 2.25; py += 0.20) {
          box(faces.south, midpoint(a, c), py, 0.006, c - a, 0.014, 0.016, trim, detail);
        }
      }
      for (const [a, c] of [left, right]) {
        balconyDoor(faces.south, a, c, y, '#e9d6b7');
        for (const x of [a, c]) panel(faces.south, x - 0.077, x + 0.077, y + 0.07, y + 2.34, 0.16, trim, -0.005);
        rbox(faces.south, midpoint(a, c), y + 2.309, 0.018, c - a + 0.18, 0.119, 0.18, 0.015, trim);
      }

      // The east unit turns the corner, with an adjoining alcove behind the east slider.
      const eastA = -0.90;
      const eastB = 1.98;
      panel(faces.east, -d / 2, eastA, y, top, 0.20, concrete);
      panel(faces.east, eastB, d / 2, y, top, 0.20, concrete);
      panel(faces.east, eastA, eastB, y + 2.26, top, 0.20, concrete);
      balconyDoor(faces.east, eastA, eastB, y, '#e8d9c0');
      for (const x of [eastA, eastB]) panel(faces.east, x - 0.073, x + 0.073, y + 0.065, y + 2.34, 0.16, trim, -0.003);
      box(faces.east, midpoint(eastA, eastB), y + 2.31, 0.02, eastB - eastA + 0.16, 0.11, 0.18, trim);

      // Alternate landings meet real west-wall door openings.
      const landing = floor % 2 ? -11.57 : -15.33;
      const opening = landing - b.z;
      const westOpenings = [[-0.38, 0.44], [opening - 0.42, opening + 0.42]].sort((a, c) => a[0] - c[0]);
      let edge = -d / 2;
      for (const [low, high] of westOpenings) {
        panel(faces.west, edge, low, y, top, 0.18, concrete);
        edge = high;
      }
      panel(faces.west, edge, d / 2, y, top, 0.18, concrete);
      panel(faces.west, -0.38, 0.44, y, y + 0.98, 0.18, concrete);
      panel(faces.west, -0.38, 0.44, y + 2.20, top, 0.18, concrete);
      panel(faces.west, opening - 0.42, opening + 0.42, y + 2.22, top, 0.18, trim);
      framePane(faces.west, -0.38, 0.44, y + 1.01, y + 2.20, -0.116, trim,
        { opacity: 0.09, color: '#d8dfda' });
      box(faces.west, 0.043, y + 1.602, -0.11, 0.042, 1.18, 0.047, trim);
      box(faces.west, 0.033, y + 0.98, -0.026, 0.99, 0.088, 0.13, COPING);
      for (const v of [opening - 0.42, opening + 0.42]) {
        panel(faces.west, v - 0.035, v + 0.035, y + 0.009, y + 2.26, 0.14, trim, 0.010);
      }
      box(faces.west, opening - 0.33, y + 1.11, -0.34, 0.066, 2.17, 0.47, trim);
      wash(faces.west, opening, y + 1.64, 0.001, 0.98, 1.53, '#ffd9ad', 0.19, {});
      bar(faces.west, opening, y + 2.42, 0.052, 0.35, amber);
      for (const [face, width] of [[faces.south, w], [faces.east, d], [faces.north, w], [faces.west, d]]) {
        const edge = { x: 0, z: 0, angle: 0, length: width, startMiter: -1, endMiter: -1 };
        miteredStrip(face, edge, top - 0.077, 0.123, 0.206, trim, 0.032);
        miteredStrip(face, edge, top - 0.145, 0.028, 0.056, COPING, 0.116);
      }

      for (const [unit, ends] of [westEnds, cornerEnds].entries()) {
        const x = midpoint(...ends);
        const width = ends[1] - ends[0];
        const hue = temperature[(floor + unit * 2) % temperature.length];
        const dim = floor === 2 && unit === 0;
        const fixture = lamp('#fff1d6', hue, dim ? 0.53 : 1.36, dim ? 0.19 : 0.53);
        boards(rooms, x, y + 0.008, midpoint(roomRear, roomFront), width + 0.14, roomFront - roomRear, CEDAR);
        const backLeft = ends[0] - 0.145;
        const backRight = unit ? 13.719 : ends[1] + 0.12;
        box(rooms, midpoint(backLeft, backRight), y + 1.27, -12.52,
          backRight - backLeft, 2.54, 0.09, plasterInside);
        const partitionFront = -11.22;
        const partitionRear = -12.475;
        box(rooms, ends[0] - 0.09, y + 1.27, midpoint(partitionRear, partitionFront),
          0.11, 2.54, partitionFront - partitionRear, plasterInside);
        if (!unit) box(rooms, ends[1] + 0.07, y + 1.27, midpoint(partitionRear, partitionFront),
          0.10, 2.54, partitionFront - partitionRear, plasterInside);
        pendant(rooms, x + 0.12, y + 2.12, -11.81, fixture, 0.72, 0.18);
        wash(rooms, x, y + 0.016, -11.84, width - 0.09, 1.52, hue, dim ? 0.18 : 0.44);
        wash(rooms, x - 0.28, y + 1.49, -12.469, unit ? 1.42 : 2.80, 1.72, hue,
          dim ? 0.12 : 0.29, {});
        bookcase(rooms, ends[0] + 0.40, y + 0.035, -12.29, 0.65, 1.42, 4, 7, 0.26);
        if ((floor + unit) % 2 === 0) {
          const sofaX = ends[1] - (unit ? 1.75 : 0.71);
          bench(rooms, sofaX, y + 0.01, -12.16, 1.08, 0.41, '#b58870', null);
          rbox(rooms, sofaX, y + 0.61, -12.345, 1.08, 0.36, 0.08, 0.028, '#a87963');
          for (const dx of [-0.34, 0.31]) rbox(rooms, sofaX + dx, y + 0.52, -12.20,
            0.21, 0.18, 0.094, 0.033, PALETTE[(floor + 2) % 8], { rz: dx * 0.48 });
          table(rooms, sofaX, y + 0.012, -11.67, 0.65, 0.32, 0.35, CEDAR);
        } else {
          const deskX = ends[0] + 1.39;
          const deskTop = table(rooms, deskX, y + 0.013, -12.19, 0.98, 0.43, 0.70, CEDAR, WALNUT);
          stool(rooms, deskX, y + 0.014, -11.81, 0.41, '#a5775e');
          box(rooms, deskX - 0.10, deskTop + 0.018, -12.13, 0.29, 0.035, 0.15, '#c39b79', { ry: 0.20 });
          box(rooms, deskX + 0.98, y + 0.142, -12.03, 0.81, 0.269, 0.79, '#9d785d');
          rbox(rooms, deskX + 0.98, y + 0.302, -12.03, 0.80, 0.10, 0.76, 0.027, '#b1a896');
          rbox(rooms, deskX + 0.98, y + 0.375, -12.25, 0.56, 0.07, 0.23, 0.027, '#f1e2c7');
        }
        if (unit) {
          boards(rooms, 14.47, y + 0.010, midpoint(alcoveRear, roomRear), 1.42, roomRear - alcoveRear, CEDAR);
          box(rooms, 13.76, y + 1.27, midpoint(-15.82, roomRear), 0.082, 2.54, roomRear + 15.82, plasterInside);
          box(rooms, midpoint(13.801, 15), y + 1.27, -15.59, 15 - 13.801, 2.54, 0.10, plasterInside);
          pendant(rooms, 14.54, y + 2.16, -14.09, fixture, 0.67, 0.15);
          table(rooms, 14.13, y + 0.016, -14.66, 0.56, 0.85, 0.72, WALNUT);
          stool(rooms, 14.50, y + 0.016, -14.48, 0.41, '#ac856d');
          plant(rooms, 14.44, y + 0.012, -13.02, 0.73);
          wash(rooms, 14.44, y + 0.018, -14.15, 1.37, 2.75, hue, 0.40);
          wash(rooms, 13.805, y + 1.50, -14.17, 2.53, 1.58, hue, 0.26, { ry: HALF_PI });
        }
      }

      if (floor > 0) {
        const terrace = section(story, 'Cantilevered balconies and drying rail');
        box(terrace, b.x, y - 0.085, -10.35, w + 0.15, 0.17, 1.28, '#aca69b');
        box(terrace, b.x, y - 0.128, -9.70, w + 0.19, 0.059, 0.074, COPING);
        for (const x of [7.35, 10.92, 14.67]) box(terrace, x, y - 0.183, -10.60, 0.23, 0.092, 0.74, trim);
        railing(terrace, [6.79, -9.74], [15.22, -9.74], y);
        railing(terrace, [15.22, -9.74], [15.22, -10.95], y, 0.154, { skipStart: true });
        if (floor === 2) railing(terrace, [6.79, -9.74], [6.79, -10.95], y, 0.154, { skipStart: true });
        box(terrace, 15.505, y - 0.064, -14.07, 0.61, 0.128, 3.13, '#aca69b');
        railing(terrace, [15.77, -15.61], [15.77, -12.52], y);
        railing(terrace, [15.15, -15.61], [15.77, -15.61], y, 0.154, { skipEnd: true });
        railing(terrace, [15.15, -12.52], [15.77, -12.52], y, 0.154, { skipEnd: true });
        for (const x of [7.47, 14.49]) condenser(terrace, x, y, -10.66, 0.64);
        for (const [x, z, scale] of [[8.53, -9.99, 0.79], [10.93, -10.30, 1.05], [13.11, -10.02, 0.74]]) {
          plant(terrace, x + floor * 0.08, y, z, scale);
        }
        if (floor === 1) {
          for (const x of [11.75, 13.26]) {
            strut(terrace, [x, y + 0.03, -10.20], [x, y + 1.61, -10.20], 0.020, chrome);
          }
          strut(terrace, [11.67, y + 1.59, -10.20], [13.34, y + 1.59, -10.20], 0.018, chrome);
          for (const [i, x] of [11.99, 12.48, 12.89].entries()) {
            rbox(terrace, x, y + 1.39 - i * 0.017, -10.211, 0.34, 0.42, 0.034, 0.012, PALETTE[i + 4], { rz: i * 0.06 });
            box(terrace, x + 0.10, y + 1.58, -10.208, 0.020, 0.084, 0.036, CEDAR, detail);
          }
        }
      }

      const climber = section(story, 'Steel landing and exterior stair');
      box(climber, stairMidX, y - 0.055, landing, 1.72, 0.107, 0.71, trim);
      if (floor > 0) railing(climber, [5.06, landing - 0.34], [5.06, landing + 0.34], y, 0.16);
      if (floor === 1) railing(climber, [5.06, landing + 0.34], [6.74, landing + 0.34], y, 0.16, { skipStart: true });
      if (floor === 2) {
        railing(climber, [5.06, landing - 0.34], [6.74, landing - 0.34], y, 0.16, { skipStart: true });
        railing(climber, [5.06, landing + 0.34], [5.88, landing + 0.34], y, 0.16, { skipStart: true });
      }
      if (floor < 2) {
        const flightX = floor === 0 ? 5.46 : 6.32;
        const fromEdge = floor === 0 ? -14.975 : -11.925;
        const toEdge = floor === 0 ? -11.925 : -14.975;
        // Continuous solid steel soffit ramp connecting landings cleanly across offset switchback flights
        const z1 = -14.98;
        const z2 = -11.92;
        const y1 = floor === 0 ? y - 0.035 : top - 0.035;
        const y2 = floor === 0 ? top - 0.035 : y - 0.035;
        const dz = z2 - z1;
        const dy = y2 - y1;
        const len = Math.hypot(dz, dy);
        const rx = -Math.atan2(dy, dz);
        const thick = 0.06;
        box(climber, flightX, (y1 + y2) * 0.5 - Math.cos(rx) * thick * 0.5,
          (z1 + z2) * 0.5 - Math.sin(rx) * thick * 0.5, 0.80, thick, len, trim, { rx });
        const steps = 18;
        for (let i = 0; i < steps; i++) {
          const p = (i + 0.5) / steps;
          const z = THREE.MathUtils.lerp(fromEdge, toEdge, p);
          const stepY = y + 3 * (i + 1) / steps - (i === steps - 1 ? 0.010 : 0);
          box(climber, flightX, stepY - 0.024, z, 0.80, 0.047, 0.045, trim, { nonSolid: true });
          for (let j = 0; j < 10; j++) box(climber, flightX - 0.37 + j * 0.082,
            stepY - 0.014, z, 0.029, 0.027, 0.18, '#697885', { ...detail, nonSolid: true });
          if (i % 3 === floor + 1) for (const x of [flightX - 0.39, flightX + 0.39]) {
            strut(climber, [x, stepY - 0.06, z], [x, stepY + 0.94, z], 0.020, IRON, { ...detail, nonSolid: true });
          }
        }
        for (const x of [flightX - 0.39, flightX + 0.39]) {
          strut(climber, [x, y - 0.12, fromEdge], [x, top - 0.12, toEdge], 0.061, IRON);
          strut(climber, [x, y + 0.95, fromEdge], [x, top + 0.95, toEdge], 0.027, IRON, { openEnded: true }).geometry = handrail;
          strut(climber, [x, y + 0.56, fromEdge], [x, top + 0.56, toEdge], 0.013, trim);
        }
      }
    }

    const ground = section(b.main, 'Mailboxes, meters and drainpipes');
    const mail = group(ground, 'Apartment mailboxes', 10.96, GRADE, -10.79);
    for (let row = 0; row < 2; row++) for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.225;
      const y = 0.96 + row * 0.187;
      rbox(mail, x, y, 0, 0.219, 0.181, 0.151, 0.014, chrome);
      box(mail, x, y + 0.039, 0.079, 0.123, 0.015, 0.010, IRON, detail);
      box(mail, x - 0.055, y - 0.032, 0.079, 0.047, 0.025, 0.010, CREAM, detail);
    }
    sign(mail, '雨岸ハイツ', 0, 1.40, 0.031, 0.68, 0.20, { bg: '#6f7f87', color: '#f7e4c7', border: '#a6b4b9' });
    for (let i = 0; i < 3; i++) {
      const x = 14.82 + i * 0.104;
      rbox(ground, x, 0.81, -10.86, 0.083, 0.21, 0.105, 0.012, i % 2 ? '#8e9e9f' : '#c0bbae');
      cyl(ground, x, 0.856, -10.801, 0.027, 0.027, 0.018, IRON, { rx: HALF_PI, segments: 10 });
      tube(ground, [[x, 0.72, -10.84], [x, 0.49, -10.84], [x + 0.034, 0.42, -10.82], [x + 0.034, 0.24, -10.82]], 0.012, COPING);
    }
    for (const [x, z] of [[6.89, -10.93], [15.14, -10.94], [15.26, -15.86]]) {
      tube(ground, [[x - 0.12, 9.14, z - 0.06], [x, 9.02, z], [x, 0.52, z], [x + 0.10, 0.27, z + 0.10]],
        0.042, '#8c9c9d', { tubularSegments: 25 });
      for (let y = 0.70; y < 9.1; y += 0.58) cyl(ground, x, y, z, 0.050, 0.050, 0.035, IRON, { segments: 10, ...detail });
    }

    flatRoof(b);
    const pentX = 8.07;
    const pentZ = -14.61;
    box(b.roof, pentX, b.roofY + 0.94, pentZ, 2.05, 1.88, 1.75, concrete);
    box(b.roof, pentX, b.roofY + 1.88, pentZ, 2.21, 0.13, 1.91, COPING);
    rbox(b.roof, pentX - 0.37, b.roofY + 0.89, pentZ + 0.89, 0.73, 1.76, 0.063, 0.021, '#677881');
    box(b.roof, pentX - 0.61, b.roofY + 0.94, pentZ + 0.932, 0.024, 0.16, 0.037, chrome);
    bar(b.roof, pentX - 0.37, b.roofY + 1.78, pentZ + 0.98, 0.44, amber);
    for (const x of [8.54, 10.01, 11.48]) condenser(b.roof, x, b.roofY, -11.86, 1.17);
    duct(b.roof, 10.57, b.roofY, -15.37, 0.49);
    const tank = group(b.roof, 'Elevated stainless water tank', 13.23, b.roofY, -13.62);
    for (const dx of [-0.59, 0.59]) for (const dz of [-0.59, 0.59]) {
      box(tank, dx, 0.622, dz, 0.081, 1.196, 0.081, IRON);
      box(tank, dx, 0.054, dz, 0.19, 0.108, 0.19, COPING);
      strut(tank, [dx, 0.11, dz], [-dx, 1.11, dz], 0.026, IRON);
    }
    box(tank, 0, 1.177, 0, 1.37, 0.12, 1.38, IRON);
    cyl(tank, 0, 1.87, 0, 0.686, 0.686, 1.20, chrome, { segments: 20 });
    cyl(tank, 0, 2.51, 0, 0.48, 0.686, 0.17, chrome, { segments: 20 });
    cyl(tank, 0, 2.64, 0, 0.18, 0.18, 0.13, STEEL, { segments: 12 });
    for (const y of [1.33, 1.55, 1.91, 2.27, 2.44]) cyl(tank, 0, y, 0, 0.699, 0.699, 0.044, COPING, { segments: 20 });
    for (const x of [-0.16, 0.16]) strut(tank, [x, 0, 0.81], [x, 2.62, 0.76], 0.021, chrome);
    for (let i = 0; i < 11; i++) strut(tank, [-0.16, 0.18 + i * 0.222, 0.79], [0.16, 0.18 + i * 0.222, 0.79], 0.016, chrome);
    tube(tank, [[0.49, 1.91, -0.50], [0.79, 1.91, -0.54], [0.87, 1.60, -0.54], [0.87, 0.15, -0.54],
      [0.77, 0.13, -0.88]], 0.042, '#a48c76');
    const mast = group(b.roof, 'Directional rooftop TV antenna', 9.96, b.roofY, -14.94, 0.31);
    cyl(mast, 0, 1.02, 0, 0.023, 0.036, 2.04, chrome, { segments: 8 });
    strut(mast, [-0.69, 1.91, 0], [0.87, 1.91, 0], 0.014, STEEL);
    for (let i = 0; i < 7; i++) {
      const x = -0.61 + i * 0.226;
      const span = 0.51 - i * 0.043;
      strut(mast, [x, 1.91, -span], [x, 1.91, span], 0.010, chrome, detail);
    }
    for (const dz of [-0.41, 0.41]) strut(mast, [0, 1.26, 0], [-0.44, 0, dz], 0.009, IRON, { segments: 6, ...detail });
  }


  function bicycle(parent, x, z, color, direction, scale) {
    const bike = group(parent, 'Parked commuter bicycle', x, GRADE, z, direction);
    bike.userData.visitorNonSolid = true;
    bike.scale.setScalar(scale);
    const tire = mat('#505b60');
    const wheelY = 0.309;
    for (const dx of [-0.56, 0.56]) {
      surface(bike, dx, wheelY, 0, 1, 1, tire, { geometry: new THREE.TorusGeometry(0.282, 0.023, 5, 16) });
      surface(bike, dx, wheelY, 0.009, 1, 1, chrome, { geometry: new THREE.TorusGeometry(0.267, 0.010, 4, 16) });
      cyl(bike, dx, wheelY, 0, 0.034, 0.034, 0.072, chrome, { rx: HALF_PI, segments: 6 });
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        strut(bike, [dx, wheelY, 0], [dx + 0.264 * Math.cos(a), wheelY + 0.264 * Math.sin(a), 0],
          0.003, STEEL, { segments: 4, ...detail });
      }
    }
    const rear = [-0.56, wheelY, 0];
    const crank = [-0.076, 0.323, 0];
    const saddle = [-0.25, 0.754, 0];
    const head = [0.36, 0.748, 0];
    for (const [a, b] of [[rear, crank], [rear, saddle], [saddle, crank], [head, saddle],
      [crank, head], [head, [0.56, wheelY, 0]]]) strut(bike, a, b, 0.018, color);
    strut(bike, saddle, [-0.278, 0.887, 0], 0.015, chrome);
    rbox(bike, -0.285, 0.891, 0, 0.239, 0.051, 0.115, 0.021, '#746555');
    tube(bike, [head, [0.313, 0.886, 0], [0.29, 0.927, 0.15], [0.18, 0.913, 0.18]], 0.015, chrome);
    cyl(bike, crank[0], crank[1], 0.042, 0.075, 0.075, 0.028, IRON, { rx: HALF_PI, segments: 8 });
    strut(bike, [-0.078, 0.325, 0.051], [0.005, 0.233, 0.055], 0.009, chrome);
    box(bike, 0.006, 0.235, 0.092, 0.059, 0.019, 0.108, IRON);
    strut(bike, [-0.18, 0.27, 0.016], [-0.27, 0.016, 0.114], 0.008, STEEL);
    for (const dx of [-0.56, 0.56]) {
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const a = 0.21 + i * 0.453;
        pts.push([dx + 0.318 * Math.cos(a), wheelY + 0.318 * Math.sin(a), 0]);
      }
      tube(bike, pts, 0.023, color, { tubularSegments: 8, radialSegments: 4 });
    }
  }

  function crate(parent, x, y, z, color, rotation = 0) {
    const c = group(parent, 'Returnable beverage crate', x, y, z, rotation);
    c.userData.visitorNonSolid = true;
    box(c, 0, 0.018, 0, 0.46, 0.036, 0.33, color);
    for (const dx of [-0.214, 0.214]) for (const dz of [-0.151, 0.151]) {
      box(c, dx, 0.127, dz, 0.032, 0.253, 0.035, color);
    }
    for (const py of [0.073, 0.143, 0.224]) {
      for (const dz of [-0.151, 0.151]) box(c, 0, py, dz, 0.443, 0.045, 0.023, color);
      for (const dx of [-0.214, 0.214]) box(c, dx, py, 0, 0.023, 0.045, 0.315, color);
    }
  }

  function buildStreet() {
    const streets = section(root, 'Utility poles, side lanes and promenade');
    const poleZ = -5.35;
    const poles = [-15.8, -8.5, 5.2, 14.2];
    const cable = '#454c58';
    for (const [i, x] of poles.entries()) {
      const trunk = i % 2 ? '#8b918d' : '#786d60';
      cyl(streets, x, GRADE + 3.80, poleZ, 0.108, 0.149, 7.36, trunk, { segments: 12 });
      cyl(streets, x, GRADE + 0.10, poleZ, 0.171, 0.177, 0.20, '#909995', { segments: 12 });
      for (const y of [0.42, 0.50, 0.58]) cyl(streets, x, GRADE + y, poleZ, 0.147, 0.147, 0.035, '#68767c');
      for (const y of [6.48, 7.18]) {
        box(streets, x, GRADE + y, poleZ, 0.103, 0.078, 1.37, IRON);
        for (const dz of [-0.55, 0, 0.55]) {
          strut(streets, [x, GRADE + y, poleZ + dz], [x, GRADE + y + 0.18, poleZ + dz], 0.018, STEEL);
          for (const h of [0.069, 0.114, 0.158]) cyl(streets, x, GRADE + y + h, poleZ + dz,
            0.042, 0.057, 0.035, '#e8e8d5', { segments: 8, ...detail });
        }
        strut(streets, [x, GRADE + y - 0.28, poleZ], [x, GRADE + y, poleZ + 0.47], 0.023, IRON);
      }
      cyl(streets, x + 0.281, 5.92, poleZ - 0.075, 0.217, 0.217, 0.62, '#a4ada9', { segments: 16 });
      for (const y of [5.61, 6.22]) cyl(streets, x + 0.281, y, poleZ - 0.075, 0.232, 0.232, 0.054, COPING, { segments: 16 });
      for (const dx of [0.21, 0.34]) {
        cyl(streets, x + dx, 6.30, poleZ - 0.075, 0.043, 0.061, 0.15, CREAM);
        tube(streets, [[x + dx, 6.37, poleZ - 0.075], [x + dx + 0.13, 6.54, poleZ - 0.08],
          [x, 6.67, poleZ - 0.30]], 0.016, cable);
      }
      tube(streets, [[x, 3.65, poleZ], [x, 3.92, poleZ + 0.24], [x, 4.01, poleZ + 0.67],
        [x, 3.92, poleZ + 0.86]], 0.032, IRON);
      cyl(streets, x, 3.865, poleZ + 0.86, 0.10, 0.169, 0.106, COPING);
      orb(streets, x, 3.793, poleZ + 0.86, 0.134, 0.088, 0.131, amber, detail);
      wash(streets, x, GRADE + 0.010, -4.58, 2.67, 1.26, '#ffc792', 0.25);
    }

    function catenary(x0, x1, y, z, sag, radius) {
      const scale = 1.46;
      const rim = Math.cosh(scale);
      const points = Array.from({ length: 13 }, (_, i) => {
        const step = i / 12;
        return [THREE.MathUtils.lerp(x0, x1, step), y + sag * (Math.cosh(scale * (2 * step - 1)) - rim) / (rim - 1), z];
      });
      tube(streets, points, radius, cable, { tubularSegments: 16, radialSegments: 4, nonSolid: true });
    }
    for (let i = 1; i < poles.length; i++) for (const [height, offset] of [[6.67, -0.55], [6.67, 0.55], [7.37, -0.55], [7.37, 0.55]]) {
      const width = poles[i] - poles[i - 1];
      catenary(poles[i - 1], poles[i], GRADE + height, poleZ + offset, width * 0.046, 0.012);
    }
    catenary(BOUNDS.minX + 0.20, BOUNDS.maxX - 0.20, 4.35, ZONES.tramTrackZ, 0.11, 0.011);

    const mirror = group(streets, 'Convex road mirror', -10.0, GRADE, -4.65, -0.38);
    cyl(mirror, 0, 1.10, 0, 0.045, 0.056, 2.20, '#e8b75a');
    for (let y = 0.19; y < 1.30; y += 0.23) cyl(mirror, 0, y, 0, 0.056, 0.056, 0.101, IRON, { segments: 10 });
    const mirrorHead = group(mirror, 'Orange mirror hood and convex lens', 0, 2.14, 0.047);
    mirrorHead.rotation.x = -0.13;
    cyl(mirrorHead, 0, 0, 0, 0.322, 0.321, 0.079, '#d1844b', { rx: HALF_PI, segments: 32 });
    const mirrorMat = mat('#d5e3e9', { metalness: 0.98, roughness: 0.078 });
    orb(mirrorHead, 0, 0, 0.042, 0.288, 0.288, 0.057, mirrorMat);
    surface(mirrorHead, 0, 0, 0.073, 1, 1, mat('#e59151'),
      { geometry: new THREE.TorusGeometry(0.308, 0.019, 6, 32) });
    sign(mirror, '注意', 0, 1.59, 0.056, 0.227, 0.126, { bg: '#f4d17f', color: '#5f5842', border: '#b3824b' });

    for (const [a, b] of [[-16.3, -13.65], [-11.38, -10.43], [-9.21, -6.82], [-5.89, -5.31],
      [0.48, 1.00], [2.83, 4.42], [5.65, 7.25], [9.33, 11.12], [12.90, 15.83]]) {
      const z = -4.47;
      tube(streets, [[a, GRADE, z], [a, GRADE + 0.58, z], [a + 0.10, GRADE + 0.69, z],
        [b - 0.10, GRADE + 0.69, z], [b, GRADE + 0.58, z], [b, GRADE, z]], 0.028, '#91aaa4',
      { tubularSegments: 22 });
      strut(streets, [a, GRADE + 0.35, z], [b, GRADE + 0.35, z], 0.019, '#91aaa4');
      for (const x of [a, b]) cyl(streets, x, GRADE + 0.018, z, 0.067, 0.072, 0.036, IRON, { segments: 8 });
    }

    for (const x of [0.08, 1.15, 2.22, 3.29]) {
      box(streets, x, midpoint(GRADE, 0.25), -11.15, 0.81, 0.25 - GRADE, 0.49, '#9a9d91');
      condenser(streets, x, 0.25, -11.15, 0.67, Math.PI);
    }
    for (const [x, direction] of [[-1.75, 1], [5.56, -1]]) {
      for (let i = 0; i < 3; i++) {
        crate(streets, x - direction * 0.010, GRADE + i * 0.248, -8.55, i % 2 ? '#caa954' : '#668ca7', direction * i * 0.044);
      }
      crate(streets, x, GRADE, -9.03, '#c0a262', direction * 0.07);
      strut(streets, [x - direction * 0.26, 2.67, -6.81], [x + direction * 0.12, 2.67, -6.81], 0.022, IRON);
      pendant(streets, x + direction * 0.12, 2.37, -6.81, amber, 0.30, 0.13);
      wash(streets, x + direction * 0.23, GRADE + 0.009, -7.22, 0.93, 2.70, '#ffd096', 0.42);
      wash(streets, x - direction * 0.215, 1.84, -6.91, 1.25, 1.58, '#ffb675', 0.27, { ry: direction * HALF_PI });
    }

    for (const [a, b] of [[-16.20, -2.60], [0.20, 16.20]]) {
      const z = 0.22;
      strut(streets, [a, GRADE + 0.86, z], [b, GRADE + 0.86, z], 0.033, CEDAR);
      strut(streets, [a, GRADE + 0.44, z], [b, GRADE + 0.44, z], 0.020, IRON);
      const count = Math.ceil((b - a) / 1.45);
      for (let i = 0; i <= count; i++) box(streets, a + i / count * (b - a), GRADE + 0.43, z, 0.059, 0.86, 0.059, IRON);
    }
    const stop = group(streets, 'Enoden tram shelter', 11.3, GRADE, -0.22);
    for (const x of [-1.32, 1.32]) box(stop, x, 1.15, 0.28, 0.075, 2.3, 0.075, '#547568');
    rbox(stop, 0, 2.34, 0.04, 3.15, 0.10, 1.15, 0.025, '#506d67');
    bar(stop, 0, 2.25, 0.04, 2.45);
    bench(stop, -0.28, 0, 0.16, 1.85, 0.30, CEDAR, null);
    box(stop, 1.05, 1.28, 0.25, 0.68, 1.25, 0.08, '#527869', { nonSolid: true });
    const timetable = artwork(textures.tramTimetable, '#fff0d4', '#ffe4ad', 0.95);
    surface(stop, 1.05, 1.28, 0.203, 0.58, 1.14, timetable, { ry: Math.PI });
    surface(stop, 1.05, 1.28, 0.297, 0.58, 1.14, timetable);
    wash(stop, 0, 0.009, 0.02, 3.44, 1.10, '#ffd8a2', 0.31);
    for (const x of [-12.2, -4.5, 4.2, 14.4]) {
      cyl(streets, x, GRADE + 1.83, -0.54, 0.042, 0.068, 3.66, IRON, { segments: 8 });
      tube(streets, [[x, 3.74, -0.54], [x, 4.11, -0.80], [x, 3.92, -1.10]], 0.027, IRON, { nonSolid: true });
      cyl(streets, x, 3.87, -1.10, 0.083, 0.151, 0.09, COPING, { nonSolid: true });
      orb(streets, x, 3.77, -1.10, 0.115, 0.098, 0.115, amber, { ...detail, nonSolid: true });
    }
    const beacon = mat('#ffcf66', { emissive: '#ff9d1a', intensity: 0.4 });
    const beaconDecals = [];
    for (const [x, z] of [[0.42, -0.72], [-2.85, -4.55]]) {
      cyl(streets, x, GRADE + 1.175, z, 0.036, 0.042, 2.35, IRON, { segments: 8 });
      box(streets, x, GRADE + 2.12, z, 0.219, 0.42, 0.16, IRON);
      const dynamic = moving(streets, 'Tram warning beacon', x, GRADE + 2.16, z + 0.075);
      orb(dynamic, 0, 0, 0, 0.078, 0.079, 0.049, beacon, detail);
      const decal = wash(dynamic, 0, 0, 0.053, 0.57, 0.58, '#ffa828', 0.35, {});
      decal.material.forceSinglePass = true;
      beaconDecals.push(decal);
    }
    animations.push((elapsed, state) => {
      const near = Math.abs((state.tramX ?? -20) + 1.2) < 7.5;
      const pulse = near ? (Math.sin(elapsed * 10.5) > 0 ? 2.4 : 0.35) : 0.25 * (state.glowFactor ?? 1);
      beacon.emissiveIntensity = pulse;
      for (const decal of beaconDecals) decal.material.opacity = Math.min(0.70, pulse * 0.30);
    });
  }

  buildRamen();
  buildKonbini();
  buildVinyl();
  buildLaundry();
  buildApartment();
  buildStreet();
  builder.autoMerge(root);

  const batches = packStreetMeshes(root);
  function update(elapsed, state = {}) {
    for (const animate of animations) animate(elapsed, state);
    batches.washGain.value = 0.33 + 0.67 * (state.glowFactor ?? 1);
  }
  update(0);

  return {
    root,
    commercialShells,
    pointLights,
    update,
    dispose() {
      root.removeFromParent();
      for (const { light: object } of pointLights) object.removeFromParent();
      batches.dispose();
      builder.dispose();
      for (const resource of owned.splice(0)) resource.dispose();
      animations.length = 0;
      root.clear();
    },
  };
}


// A shared texture atlas and per-vertex surface data preserve the builder's PBR
// materials across cutaway sections. The sections still own their visibility
// state, which each batch reads immediately before color and shadow rendering.
function createStreetAtlas(maps) {
  const width = 2048;
  const padding = 8;
  const entries = [...maps].map(map => ({
    map, image: map.image,
    w: Math.min(1024, map.image.width), h: Math.min(512, map.image.height),
  })).sort((a, b) => b.h - a.h || b.w - a.w);
  let x = padding;
  let y = padding;
  let row = 0;
  for (const entry of entries) {
    if (x + entry.w + padding > width) {
      x = padding;
      y += row + 2 * padding;
      row = 0;
    }
    Object.assign(entry, { x, y });
    x += entry.w + 2 * padding;
    row = Math.max(row, entry.h);
  }
  const height = THREE.MathUtils.ceilPowerOfTwo(y + row + padding);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const regions = new Map();
  for (const entry of entries) {
    const { image, map, x: left, y: top, w, h } = entry;
    const repeatS = map.wrapS === THREE.RepeatWrapping;
    const repeatT = map.wrapT === THREE.RepeatWrapping;
    // Extend each tile into the gutter, wrapping the opposite edge for repeated maps.
    for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
      const srcX = sx && (sx > 0) !== repeatS ? image.width - 1 : 0;
      const srcY = sy && (sy > 0) !== repeatT ? image.height - 1 : 0;
      const dx = sx === -1 ? left - padding : sx === 1 ? left + w : left;
      const dy = sy === -1 ? top - padding : sy === 1 ? top + h : top;
      ctx.drawImage(image, srcX, srcY, sx ? 1 : image.width, sy ? 1 : image.height,
        dx, dy, sx ? padding : w, sy ? padding : h);
    }
    regions.set(map, {
      rect: [left / width, 1 - (top + h) / height, w / width, h / height],
      wrap: Number(repeatS) + 2 * Number(repeatT),
    });
    if (map.matrixAutoUpdate) map.updateMatrix();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, regions };
}

function packStreetMeshes(root) {
  root.updateWorldMatrix(true, true);
  const parts = [root];
  const opaque = [];
  const opaqueNonSolid = [];
  const shadowCasters = [];
  const shadowCastersNonSolid = [];
  const glazing = [];
  const washes = [];
  const visibility = { value: null };
  const emissions = { value: null };
  const washGain = { value: 1 };
  const emissionSources = [null];
  const ids = new Map();
  const maps = new Set();
  const owned = [];

  function collect(node, part, inheritedNonSolid = false) {
    if (node.userData.skipAutoMerge) return;
    const nonSolid = inheritedNonSolid || Boolean(node.userData?.visitorNonSolid);
    if (node.isGroup && node.userData.preserveBatch) {
      part = parts.push(node) - 1;
    }
    if (node.isMesh) {
      const m = node.material;
      const wash = node.userData.glowDecalOpacity != null;
      const entries = wash ? washes
        : m.transparent ? glazing
          : node.castShadow ? (nonSolid ? shadowCastersNonSolid : shadowCasters)
            : (nonSolid ? opaqueNonSolid : opaque);
      entries.push({ mesh: node, part });
      if (m.map) maps.add(m.map);
      if (m.emissive?.getHex() && !ids.has(m)) ids.set(m, emissionSources.push(m) - 1);
    }
    for (const child of node.children) collect(child, part, nonSolid);
  }
  collect(root, 0);
  visibility.value = new Float32Array(parts.length);
  emissions.value = new Float32Array(emissionSources.length);
  const atlas = createStreetAtlas(maps);
  const atlasUniform = { value: atlas.texture };
  owned.push(atlas.texture);
  const inverse = root.matrixWorld.clone().invert();

  function syncVisibility() {
    for (let i = 0; i < parts.length; i++) {
      let visible = true;
      for (let object = parts[i]; object; object = object.parent) {
        if (!object.visible) {
          visible = false;
          break;
        }
      }
      visibility.value[i] = Number(visible);
    }
  }

  function injectVisibility(shader) {
    shader.uniforms.streetVisible = visibility;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float streetPart;\nuniform float streetVisible[' + parts.length + '];')
      .replace('#include <project_vertex>', [
        '#include <project_vertex>',
        'if (streetVisible[int(streetPart)] < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
      ].join('\n'));
  }

  function createMaterial(pass) {
    const wash = pass === 'wash';
    const isGlass = pass === 'glass';
    const basePass = pass.replace(/-nonsolid$/, '');
    const common = { vertexColors: true, side: THREE.DoubleSide, forceSinglePass: true };
    const material = wash
      ? new THREE.MeshBasicMaterial({
        ...common, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
      })
      : new THREE.MeshStandardMaterial({
        ...common, metalness: 1, roughness: 1, transparent: isGlass, depthWrite: !isGlass,
        shadowSide: THREE.FrontSide,
      });
    material.customProgramCacheKey = () => ['rainshore-street', basePass, parts.length, emissionSources.length].join(':');
    material.onBeforeCompile = shader => {
      injectVisibility(shader);
      shader.uniforms.streetAtlas = atlasUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', [
          '#include <common>',
          'attribute vec4 streetRect;',
          'attribute vec4 streetSurface;',
          'attribute vec4 streetEmission;',
          'varying vec2 vStreetUv;',
          'varying vec4 vStreetRect;',
          'varying vec4 vStreetSurface;',
          'varying vec4 vStreetEmission;',
        ].join('\n'))
        .replace('#include <uv_vertex>', [
          '#include <uv_vertex>',
          'vStreetUv = uv;',
          'vStreetRect = streetRect;',
          'vStreetSurface = streetSurface;',
          'vStreetEmission = streetEmission;',
        ].join('\n'));
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', [
          '#include <common>',
          'uniform sampler2D streetAtlas;',
          'varying vec2 vStreetUv;',
          'varying vec4 vStreetRect;',
          'varying vec4 vStreetSurface;',
          'varying vec4 vStreetEmission;',
          ...(wash ? ['uniform float streetWashGain;'] : [
            'uniform float streetEmissionGain[' + emissionSources.length + '];',
          ]),
        ].join('\n'))
        .replace('#include <map_fragment>', [
          'vec2 streetUV = clamp(vStreetUv, vec2(0.0), vec2(1.0));',
          'float wrapping = floor(vStreetSurface.w + 0.5);',
          'if (mod(wrapping, 2.0) > 0.0) streetUV.x = fract(vStreetUv.x);',
          'if (wrapping > 1.0) streetUV.y = fract(vStreetUv.y);',
          'vec2 streetDx = dFdx(vStreetUv) * vStreetRect.zw;',
          'vec2 streetDy = dFdy(vStreetUv) * vStreetRect.zw;',
          'vec4 streetTexel = vec4(1.0);',
          'if (vStreetRect.z > 0.0) streetTexel = textureGrad(streetAtlas, vStreetRect.xy + streetUV * vStreetRect.zw, streetDx, streetDy);',
          'diffuseColor *= streetTexel;',
          'diffuseColor.a *= vStreetSurface.z' + (wash ? ' * streetWashGain;' : ';'),
        ].join('\n'));
      if (wash) {
        shader.uniforms.streetWashGain = washGain;
      } else {
        shader.uniforms.streetEmissionGain = emissions;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vStreetSurface.x;')
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vStreetSurface.y;')
          .replace('#include <emissivemap_fragment>', [
            'float emissionIndex = floor(abs(vStreetEmission.w) + 0.5);',
            'totalEmissiveRadiance += vStreetEmission.rgb * streetEmissionGain[int(emissionIndex)]',
            '  * (vStreetEmission.w < -0.5 ? streetTexel.rgb : vec3(1.0));',
          ].join('\n'));
      }
    };
    owned.push(material);
    return material;
  }

  function stitch(sources, pass, castShadow = false) {
    if (!sources.length) return;
    const count = sources.reduce((sum, { mesh }) => sum + mesh.geometry.attributes.position.count, 0);
    const indexCount = sources.reduce((sum, { mesh }) =>
      sum + (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count), 0);
    const geometry = new THREE.BufferGeometry();
    const buffers = {};
    for (const [name, size] of [
      ['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['streetPart', 1],
      ['streetRect', 4], ['streetSurface', 4], ['streetEmission', 4],
    ]) {
      buffers[name] = new THREE.BufferAttribute(new Float32Array(count * size), size);
      geometry.setAttribute(name, buffers[name]);
    }
    const indices = count > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    const relative = new THREE.Matrix4();
    const normalMatrix = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const texel = new THREE.Vector2();
    let vertex = 0;
    let index = 0;
    for (const { mesh, part } of sources) {
      const m = mesh.material;
      const g = mesh.geometry;
      const { position, normal, uv, color } = g.attributes;
      const region = atlas.regions.get(m.map);
      const rect = region?.rect ?? [0, 0, 0, 0];
      const emission = m.emissive;
      const emissionId = (ids.get(m) ?? 0) * (m.emissiveMap ? -1 : 1);
      relative.multiplyMatrices(inverse, mesh.matrixWorld);
      normalMatrix.getNormalMatrix(relative);
      const reverse = relative.determinant() < 0;
      const length = g.index?.count ?? position.count;
      for (let triangle = 0; triangle < length; triangle += 3) {
        const a = triangle;
        const b = triangle + (reverse ? 2 : 1);
        const c = triangle + (reverse ? 1 : 2);
        indices[index++] = vertex + (g.index ? g.index.getX(a) : a);
        indices[index++] = vertex + (g.index ? g.index.getX(b) : b);
        indices[index++] = vertex + (g.index ? g.index.getX(c) : c);
      }
      for (let i = 0; i < position.count; i++, vertex++) {
        v.fromBufferAttribute(position, i).applyMatrix4(relative);
        buffers.position.setXYZ(vertex, v.x, v.y, v.z);
        v.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix);
        buffers.normal.setXYZ(vertex, v.x, v.y, v.z);
        if (m.map && uv) {
          texel.fromBufferAttribute(uv, i).applyMatrix3(m.map.matrix);
          buffers.uv.setXY(vertex, texel.x, m.map.flipY ? texel.y : 1 - texel.y);
        }
        buffers.color.setXYZ(vertex,
          m.color.r * (color ? color.getX(i) : 1),
          m.color.g * (color ? color.getY(i) : 1),
          m.color.b * (color ? color.getZ(i) : 1));
        buffers.streetPart.setX(vertex, part);
        buffers.streetRect.setXYZW(vertex, ...rect);
        buffers.streetSurface.setXYZW(vertex, m.roughness ?? 1, m.metalness ?? 0, m.opacity, region?.wrap ?? 0);
        buffers.streetEmission.setXYZW(vertex, emission?.r ?? 0, emission?.g ?? 0, emission?.b ?? 0, emissionId);
      }
      mesh.removeFromParent();
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();
    const batch = new THREE.Mesh(geometry, createMaterial(pass));
    batch.name = 'Street render batch · ' + pass;
    batch.castShadow = castShadow;
    batch.receiveShadow = pass !== 'wash';
    batch.userData.visitorNonSolid = pass === 'wash' || pass === 'glass' || pass.endsWith('-nonsolid');
    batch.renderOrder = pass === 'wash' ? 4 : pass === 'glass' ? 3 : 0;
    batch.onBeforeRender = () => {
      syncVisibility();
      for (let i = 1; i < emissionSources.length; i++) emissions.value[i] = emissionSources[i].emissiveIntensity;
    };
    if (castShadow) {
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      depth.onBeforeCompile = injectVisibility;
      depth.customProgramCacheKey = () => 'rainshore-cutaway-depth:' + parts.length;
      batch.customDepthMaterial = depth;
      batch.onBeforeShadow = syncVisibility;
      owned.push(depth);
    }
    root.add(batch);
    owned.push(geometry);
  }

  stitch(shadowCasters, 'architecture', true);
  stitch(shadowCastersNonSolid, 'architecture-nonsolid', true);
  stitch(opaque, 'details');
  stitch(opaqueNonSolid, 'details-nonsolid');
  stitch(glazing, 'glass');
  stitch(washes, 'wash');
  return {
    washGain,
    dispose() {
      for (const resource of owned.splice(0)) resource.dispose();
    },
  };
}

