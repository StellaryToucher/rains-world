
import * as THREE from 'three';
import { createBuilder } from './builder.mjs';
import { BOUNDS, HOME_BEDROOM_Z, HOME_HEARTH, ZONES } from './config.mjs';
import { buildHomeInteriors } from './home-interiors.mjs';

const { minX, maxX, minZ, maxZ } = ZONES.home;
const { southYardY: yardY, homeFloor1Y: y1, homeFloor2Y: y2, homeGenkanY: genkanY } = BOUNDS;
const wingEdge = -4.4;
const ceiling = 6.56;
const wallHalf = 0.0975;
const corner = 0.12;
const cedar = ['#b28c68', '#bc9772', '#a98360', '#c19d79', '#ad8864'];
const granite = ['#8b9496', '#98a09e', '#848d8f', '#9da4a0'];
const slate = ['#4a5864', '#566470', '#4f5d68', '#5a6873', '#4d5c66', '#606e79'];
const plaster = '#dcd5c9';
const steel = '#394452';
const walnut = '#51382d';
const cedarDark = '#815b40';
const brass = '#bd965d';
const mid = (a, b) => (a + b) / 2;

function section(builder, parent, name, x = 0, y = 0, z = 0, angle = 0) {
  const group = builder.group(parent, name, x, y, z, angle);
  group.userData.preserveBatch = true;
  return group;
}

function warm(builder, color = '#ffcf92', night = 1.35) {
  return builder.mat('#fff0d1', { emissive: color, intensity: night, glow: { day: 0.13, night } });
}

function trimFrame(b, parent, x, low, high, width, z, depth, color, stile = 0.052) {
  for (const dx of [-1, 1]) b.box(parent, x + dx * (width - stile) / 2, mid(low, high), z, stile, high - low, depth, color);
  for (const y of [low + stile / 2, high - stile / 2]) b.box(parent, x, y, z, width - 2 * stile, stile, depth, color);
}

function shoji(b, parent, x, low, high, width, z, { opacity = 0.32, columns = 5, rows = 7 } = {}) {
  trimFrame(b, parent, x, low, high, width, z, 0.045, walnut, 0.042);
  const innerWidth = width - 0.084;
  const innerHeight = high - low - 0.084;
  b.glassPane(parent, x, mid(low, high), z, innerWidth, innerHeight, {
    color: '#fff0d2', roughness: 0.92, opacity,
  });
  for (let i = 1; i < columns; i++) {
    b.box(parent, x + (i / columns - 0.5) * innerWidth, mid(low, high), z, 0.018, innerHeight, 0.035, cedarDark);
  }
  for (let i = 1; i < rows; i++) {
    const y = low + 0.042 + innerHeight * i / rows;
    for (let j = 0; j < columns; j++) {
      const cell = innerWidth / columns;
      const left = x - innerWidth / 2 + j * cell + (j > 0 ? 0.009 : 0);
      const right = x - innerWidth / 2 + (j + 1) * cell - (j < columns - 1 ? 0.009 : 0);
      b.box(parent, mid(left, right), y, z, right - left, 0.018, 0.034, cedarDark);
    }
  }
  b.box(parent, x - width / 2 + 0.08, low + (high - low) * 0.46, z - 0.025, 0.027, 0.085, 0.011, walnut);
}

function buildArchWall(b, parent, shell, backing, { name, floor, a, end, outward, bays }) {
  const [nx, nz] = outward;
  const [ax, az] = a;
  const [bx, bz] = end;
  const length = Math.hypot(bx - ax, bz - az);
  const floorY = floor === 1 ? y1 : y2;
  const sideWall = ax === bx;
  const base = floor === 1 ? yardY - 0.035 : y2;
  const top = floor === 1 ? 3.47 : ceiling;
  const wall = section(b, parent, name, mid(ax, bx), 0, mid(az, bz), Math.atan2(nx, nz));
  shell.walls.push({ object: wall, outer: true, outward, a, b: end, floor });

  // The exterior face is local +Z. Project world-axis bay stops onto the wall tangent.
  const along = ax === bx
    ? z => -nx * (z - mid(az, bz))
    : x => nz * (x - mid(ax, bx));
  const openings = bays.map(({ from, to, ...bay }) => ({
    ...bay, l: Math.min(along(from), along(to)), r: Math.max(along(from), along(to)),
  }));
  const edges = [-length / 2, ...openings.flatMap(o => [o.l, o.r]), length / 2].sort((a, b) => a - b);

  function grout(left, right, low, high, color) {
    // The plaster wall supplies the solid backing. The exposed grout is a facing behind the tiles.
    const mesh = new THREE.Mesh(backing, b.mat(color));
    mesh.position.set(mid(left, right), mid(low, high), 0.105);
    mesh.scale.set(right - left, high - low, 1);
    mesh.receiveShadow = true;
    wall.add(mesh);
  }

  function wallBand(left, right, low, high) {
    if (high - low < 0.001 || right - left < 0.001) return;
    const width = right - left;
    b.box(wall, mid(left, right), mid(low, high), 0, width, high - low, wallHalf * 2, plaster);
    if (floor === 1 && low < 1.32) {
      const stoneTop = Math.min(1.32, high);
      grout(left, right, low, stoneTop, '#35414c');
      for (let row = 0; row < 5; row++) {
        const rowLow = Math.max(low, base + row * 0.184 + 0.006);
        const rowHigh = Math.min(stoneTop, base + (row + 1) * 0.184 - 0.006);
        if (rowLow >= rowHigh) continue;
        const start = -length / 2 - (row % 2) * 0.223;
        for (let cell = 0; start + cell * 0.446 < right; cell++) {
          const l = Math.max(left + 0.003, start + cell * 0.446 + 0.005);
          const r = Math.min(right - 0.003, start + (cell + 1) * 0.446 - 0.005);
          if (r - l < 0.015) continue;
          b.box(wall, mid(l, r), mid(rowLow, rowHigh), 0.121 + ((cell + row) % 3) * 0.002,
            r - l, rowHigh - rowLow, 0.024, slate[(cell * 5 + row * 3) % slate.length]);
        }
      }
    }
    const panelBase = Math.max(low, floor === 1 ? 1.32 : base);
    if (panelBase >= high) return;
    const count = Math.ceil(width / 0.96);
    const cellWidth = width / count;
    const breaks = [panelBase, ...[floorY + 1.22, floorY + 2.39].filter(y => y > panelBase && y < high), high];
    if (high - panelBase > 0.034) {
      grout(left, right, panelBase, high, '#b4bcb7');
    }
    for (let i = 0; i < count; i++) {
      for (let j = 1; j < breaks.length; j++) {
        const h = breaks[j] - breaks[j - 1];
        if (h > 0.015) {
          b.box(wall, left + (i + 0.5) * cellWidth, mid(breaks[j - 1], breaks[j]), 0.122,
            cellWidth - 0.010, h - 0.010, 0.020, plaster);
        }
      }
    }
  }

  for (let i = 1; i < edges.length; i++) {
    const l = edges[i - 1];
    const r = edges[i];
    const opening = openings.find(o => o.l < mid(l, r) && o.r > mid(l, r));
    wallBand(l, r, base, opening?.low ?? top);
    if (opening) wallBand(l, r, opening.high, top);
    if (!opening || opening.low >= floorY + 0.095) {
      const width = r - l - 0.044;
      if (width > 0) b.box(wall, mid(l, r), floorY + (sideWall ? 0.054 : 0.052), -0.108, width, 0.10, 0.032, '#b8afa2');
    }
  }
  b.box(wall, 0, top - 0.111, -0.124, length - (sideWall ? 0.088 : 0.08), 0.113, 0.075, cedarDark);

  for (const { l, r, low, high, type, columns = 3, slats, radiator } of openings) {
    const x = mid(l, r);
    const w = r - l;
    trimFrame(b, wall, x, low, high, w, 0, 0.27, walnut, 0.061);
    trimFrame(b, wall, x, low + 0.026, high - 0.052, w + 0.118, -0.127, 0.060, cedarDark, 0.048);
    // Keep the two sill ledges clear of the inner sash track.
    const isEntry = type === 'entry';
    const sillHeight = isEntry ? 0.045 : 0.034;
    b.rbox(wall, x, low + 0.084 - sillHeight / 2, 0.0605, w + 0.12, sillHeight, 0.197, 0.01, cedar[1]);
    b.rbox(wall, x, low + 0.067, -0.1355, w + 0.12, 0.034, 0.055, 0.01, cedar[1]);
    const isFrost = type === 'frost';
    const glassLeft = isEntry ? x + 0.38 : l + 0.062;
    const glassRight = type === 'engawa' ? l + w * 0.49 : r - 0.062;
    if (type !== 'slider') {
      b.glassPane(wall, mid(glassLeft, glassRight), mid(low, high), 0.008, glassRight - glassLeft,
        high - low - 0.104, { color: isFrost || isEntry ? '#d6e4d8' : '#b2d9d4', opacity: isFrost || isEntry ? 0.55 : 0.075 });
    }
    for (let j = 1; j < columns; j++) {
      b.box(wall, l + w * j / columns, mid(low, high), 0.014, 0.036, high - low - 0.045, 0.072, walnut);
    }
    if (isEntry) {
      // The fixed slatted leaf sits to one side of the genkan walk node.
      const left = l + 0.052;
      const right = x - 0.42;
      trimFrame(b, wall, mid(left, right), low + 0.050, high - 0.035, right - left, 0.045, 0.07, walnut);
      b.box(wall, mid(left, right), mid(low, high), 0.055, right - left - 0.086, high - low - 0.16, 0.034, cedarDark);
      for (let j = 1; j <= 15; j++) {
        b.box(wall, left + (right - left) * j / 16, mid(low, high), 0.087, 0.021, high - low - 0.12, 0.034, cedar[j % 5]);
      }
      b.box(wall, right - 0.068, low + 1.02, 0.123, 0.019, 0.18, 0.025, brass);
    }
    if (type === 'shoji' || type === 'engawa') {
      const panel = type === 'shoji' ? r - w * 0.245 : l + w * 0.245;
      shoji(b, wall, panel, low + 0.045, high - 0.062, w * 0.455 - 0.026, -0.067, {
        columns: w > 3 ? 7 : 5,
      });
      b.glowDecal(wall, panel, mid(low, high), -0.131, w * 0.45, high - low - 0.08, { opacity: 0.19 });
    }
    if (type === 'slider') {
      // The two leaves stack toward the south jamb, opening the north track to the terrace.
      const leafWidth = w * 0.34;
      for (const [offset, depth] of [[0.066, 0.035], [0.178, -0.037]]) {
        const panel = l + offset + leafWidth / 2;
        trimFrame(b, wall, panel, low + 0.058, high - 0.043, leafWidth, depth, 0.050, walnut, 0.036);
        b.glassPane(wall, panel, mid(low + 0.058, high - 0.043), depth, leafWidth - 0.072,
          high - low - 0.173, { color: '#b2d9d4', opacity: 0.12 });
        b.rbox(wall, panel + leafWidth / 2 - 0.071, low + 1.04, depth - 0.030,
          0.026, 0.146, 0.019, 0.006, brass);
      }
    }
    if (type === 'blind') {
      for (let j = 0; j < 13; j++) {
        b.box(wall, x, high - 0.13 - j * 0.042, -0.064, w - 0.155, 0.012, 0.058,
          cedar[j % 5], { rx: -0.23 });
      }
      for (const dx of [-w * 0.35, w * 0.35]) {
        b.strut(wall, [x + dx, high - 0.08, -0.086], [x + dx, high - 0.685, -0.086], 0.0025, walnut);
      }
    }
    const projection = isEntry ? 0.78 : 0.31;
    b.rbox(wall, x, high + 0.085, 0.095 + projection / 2, w + 0.29, 0.083, projection, 0.012, steel);
    b.box(wall, x, high + 0.039, 0.15 + projection * 0.65, w - 0.09, 0.012, 0.026, warm(b),
      { castShadow: false, receiveShadow: false });
    b.glowDecal(wall, x, high + 0.015, 0.134 + projection / 2, w + 0.20, projection * 1.15,
      { horizontal: true, opacity: 0.27 });
    if (high + 0.36 < top) {
      b.glowDecal(wall, x, high + 0.24, 0.153, w + 0.31, 0.46, { opacity: 0.21 });
    }
    if (radiator) {
      b.rbox(wall, x, floorY + 0.253, -0.170, 3.42, 0.282, 0.105, 0.017, '#796652');
      for (let j = 0; j < 55; j++) {
        b.box(wall, x - 1.655 + j * 0.0613, floorY + 0.253, -0.238, 0.029, 0.235, 0.036, cedar[j % 5]);
      }
    }
    if (slats) {
      const step = r + 0.053 < length / 2 - 0.21 ? 1 : -1;
      const edge = step === 1 ? r : l;
      for (let i = 0; i < 5; i++) {
        const sx = edge + step * (0.035 + i * 0.047);
        if (Math.abs(sx) < length / 2 - 0.072 && !openings.some(o => sx > o.l && sx < o.r)) {
          const start = floor === 1 ? 1.33 : base + 0.08;
          b.box(wall, sx, mid(start, top - 0.13), 0.155, 0.015, top - 0.13 - start, 0.069, cedar[i]);
        }
      }
    }
  }
  return wall;
}

function buildExterior(b, floor1, floor2, shell, owned) {
  const backing = new THREE.PlaneGeometry(1, 1);
  owned.push(backing);
  const opening = (from, to, low, high, type, extra) => ({ from, to, low, high, type, ...extra });
  const north = [0, -1];
  const south = [0, 1];
  const west = [-1, 0];
  const east = [1, 0];
  const walls = [
    ['Living · canal panorama', 1, [minX, minZ], [-5.6, minZ], north, [opening(-11.46, -5.94, 1.19, 3.13, 'clear', { columns: 4, radiator: true, slats: true })]],
    ['Dining · canal picture window', 1, [-5.6, minZ], [-1.6, minZ], north, [opening(-5.24, -1.96, 1.13, 3.07, 'blind')]],
    ['Genkan · entrance', 1, [-1.6, minZ], [maxX, minZ], north, [opening(-1.40, 0.64, genkanY - 0.026, 2.90, 'entry', { columns: 1 })]],
    ['Living · engawa sliders', 1, [minX, minZ], [minX, 10.6], west, [opening(6.24, 10.36, y1 - 0.031, 3.08, 'engawa', { columns: 1 })]],
    ['Study · west reading bay', 1, [minX, 10.6], [minX, maxZ], west, [opening(10.85, 11.99, 1.47, 2.86, 'shoji', { columns: 2 })]],
    ['Study · south garden window', 1, [minX, maxZ], [-5.6, maxZ], south, [opening(-10.70, -6.40, 1.40, 2.98, 'shoji', { columns: 4 })]],
    ['Kitchen · wash-up window', 1, [-5.6, maxZ], [-1.6, maxZ], south, [opening(-3.34, -2.01, 1.81, 2.96, 'blind', { columns: 2 })]],
    ['Laundry · south clerestory', 1, [-1.6, maxZ], [maxX, maxZ], south, [opening(-1.24, 0.81, 2.48, 3.13, 'frost')]],
    ['Genkan and Dining · east bay', 1, [maxX, minZ], [maxX, 10.6], east, [opening(7.56, 10.15, 1.38, 3.05, 'blind')]],
    ['Washroom · east frosted bay', 1, [maxX, 10.6], [maxX, maxZ], east, [opening(11.19, 13.62, 1.73, 2.96, 'frost')]],
    ['Studio · north canal panorama', 2, [minX, minZ], [wingEdge, minZ], north, [opening(-11.40, -4.69, 4.21, 6.27, 'clear', { columns: 4 })]],
    ['West wing · clerestory and bedroom shoji', 2, [minX, minZ], [minX, maxZ], west, [
      opening(6.29, 9.34, 5.33, 6.23, 'clear'), opening(10.17, 13.71, 4.45, 6.10, 'shoji', { columns: 3, slats: true }),
    ]],
    ['Bedroom · timber garden facade', 2, [minX, maxZ], [wingEdge, maxZ], south, [opening(-10.89, -5.24, 5.94, 6.30, 'shoji', { columns: 4, slats: true })]],
    ['East wing · terrace sliders', 2, [wingEdge, minZ], [wingEdge, maxZ], east, [
      opening(6.33, 9.49, y2 - 0.036, 6.20, 'slider', { columns: 1, slats: true }),
      opening(10.09, 11.29, 5.47, 6.10, 'shoji', { columns: 1 }),
      opening(12.05, 13.93, 5.51, 6.19, 'clear', { columns: 2 }),
    ]],
  ];
  for (const [name, floor, a, end, outward, bays] of walls) {
    const sideWall = outward[0] !== 0;
    const startZ = sideWall && a[1] === minZ ? minZ + corner : a[1];
    const endZ = sideWall && end[1] === maxZ ? maxZ - corner : end[1];
    const w = buildArchWall(b, floor === 1 ? floor1 : floor2, shell, backing, {
      name, floor, a: [a[0], startZ], end: [end[0], endZ], outward, bays,
    });
    if (sideWall) {
      const low = floor === 1 ? yardY - 0.018 : y2 + 0.041;
      const high = floor === 1 ? 3.487 : ceiling + 0.017;
      for (const z of [a[1], end[1]].filter(z => z === minZ || z === maxZ)) {
        const x = -outward[0] * (z - mid(startZ, endZ));
        b.box(w, x, mid(low, high) + 0.006, 0, 0.042, high - low - 0.028, 0.120, steel);
        for (const depth of [-0.099, 0.099]) b.box(w, x, mid(low, high) + 0.005, depth, 0.24, high - low - 0.022, 0.024, steel);
      }
    }
    if (name === 'Genkan · entrance') {
      const fixtures = b.group(w, 'Facade-mounted house plaque, mailbox and intercom', mid(-1.6, maxX) - 0.92, 0, 0.14);
      b.rbox(fixtures, 0, 1.71, 0.014, 0.36, 0.136, 0.040, 0.009, brass);
      b.sign(fixtures, '01 · 雨岸居', 0, 1.71, 0.052, 0.319, 0.096, {
        bg: '#513c28', color: '#ffe2a5', glow: { day: 0.14, night: 0.90 },
      });
      b.glowDecal(fixtures, 0, 1.71, 0.072, 0.46, 0.24, { opacity: 0.20 });
      b.rbox(fixtures, 0, 1.40, 0.055, 0.355, 0.205, 0.110, 0.014, steel);
      b.box(fixtures, 0, 1.444, 0.112, 0.267, 0.022, 0.015, '#20282f');
      b.rbox(fixtures, 0, 1.15, 0.019, 0.095, 0.149, 0.046, 0.009, brass);
      for (let i = 0; i < 4; i++) b.box(fixtures, 0, 1.16 + i * 0.011, 0.044, 0.055, 0.004, 0.005, walnut);
      b.cyl(fixtures, 0, 1.112, 0.050, 0.012, 0.012, 0.011, warm(b), { rx: Math.PI / 2 });
    }
    if (name === 'Bedroom · timber garden facade') {
      // Architectural vertical cedar louver accent bay + warm brass wall sconce on SW 2F facade
      for (let i = 0; i < 14; i++) {
        b.box(w, -2.65 + i * 0.145, 5.10, 0.165, 0.038, 2.38, 0.072, cedar[i % 5]);
      }
      b.box(w, 1.35, 5.12, 0.185, 0.12, 0.28, 0.11, steel);
      b.box(w, 1.35, 5.12, 0.224, 0.075, 0.19, 0.055, warm(b, '#ffcf88', 2.1), { castShadow: false });
      b.glowDecal(w, 1.35, 5.05, 0.262, 1.45, 1.65, { opacity: 0.36 });
    }
  }
}


const genkan = [-1.6, 1.15, minZ, 7.55];
const hearth = HOME_HEARTH;
const stairwell = [-11.12, -7.52, 9.58, 10.56];
const stairs = { bottom: -11.06, top: -7.54, z: 10.07, width: 0.92, count: 22 };
const going = (stairs.top - stairs.bottom) / (stairs.count - 1);
const stairFoot = [
  stairwell[0], stairs.bottom + going / 2,
  stairs.z - stairs.width / 2, stairs.z + stairs.width / 2,
];

function subdivide([x1, x2, z1, z2], holes) {
  const xs = [...new Set([x1, x2, ...holes.flatMap(h => h.slice(0, 2)).filter(x => x > x1 && x < x2)])].sort((a, b) => a - b);
  const zs = [...new Set([z1, z2, ...holes.flatMap(h => h.slice(2)).filter(z => z > z1 && z < z2)])].sort((a, b) => a - b);
  const cells = [];
  for (let ix = 1; ix < xs.length; ix++) {
    for (let iz = 1; iz < zs.length; iz++) {
      const cell = [xs[ix - 1], xs[ix], zs[iz - 1], zs[iz]];
      const x = mid(...cell.slice(0, 2));
      const z = mid(...cell.slice(2));
      if (!holes.some(([l, r, n, s]) => x > l && x < r && z > n && z < s)) cells.push(cell);
    }
  }
  return cells;
}

function aroundOpening(rect, [l, r, n, s]) {
  const [x1, x2, z1, z2] = rect;
  if (r <= x1 || l >= x2 || s <= z1 || n >= z2) return [rect];
  return [
    [x1, x2, z1, n],
    [x1, x2, s, z2],
    [x1, l, Math.max(z1, n), Math.min(z2, s)],
    [r, x2, Math.max(z1, n), Math.min(z2, s)],
  ].filter(([left, right, north, south]) => right > left && south > north);
}

function floorPlane(parent, rect, y, material, owned, { holes = [], atlas = rect } = {}) {
  const [x1, x2, z1, z2] = rect;
  const geometry = new THREE.PlaneGeometry(x2 - x1, z2 - z1);
  if (holes.length || atlas !== rect) {
    const pos = [], uv = [], normals = [], indices = [];
    for (const [l, r, n, s] of subdivide(rect, holes)) {
      const first = pos.length / 3;
      for (const [x, z] of [[l, n], [r, n], [l, s], [r, s]]) {
        pos.push(x - mid(x1, x2), mid(z1, z2) - z, 0);
        uv.push((x - atlas[0]) / (atlas[1] - atlas[0]), 1 - (z - atlas[2]) / (atlas[3] - atlas[2]));
        normals.push(0, 0, 1);
      }
      indices.push(first, first + 2, first + 1, first + 2, first + 3, first + 1);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
  }
  owned.push(geometry);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(mid(x1, x2), y, mid(z1, z2));
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function blockRect(b, parent, [x1, x2, z1, z2], low, high, color) {
  b.box(parent, mid(x1, x2), mid(low, high), mid(z1, z2), x2 - x1, high - low, z2 - z1, color);
}

function plankedDeck(b, parent, [x1, x2, z1, z2], top, count, opts = {}) {
  const pitch = (z2 - z1) / count;
  for (let i = 0; i < count; i++) {
    b.box(parent, mid(x1, x2), top - 0.024, z1 + (i + 0.5) * pitch,
      x2 - x1, 0.048, pitch - 0.008, cedar[(i * 3 + Math.floor(i / 4)) % cedar.length], opts);
  }
}

function guardrail(b, parent, x, z, angle, length, glass = true, cap = cedar[1]) {
  const rail = b.group(parent, glass ? 'Cedar-capped balustrade' : 'Oak-capped stairwell guard', x, y2, z, angle);
  const bays = Math.ceil(length / 1.4);
  const pitch = length / bays;
  for (let i = 0; i <= bays; i++) b.box(rail, (i - bays / 2) * pitch, 0.53, 0, 0.038, 1.06, 0.055, steel);
  if (glass) {
    b.glassPane(rail, 0, 0.58, 0, length - 0.055, 0.87, { opacity: 0.14 });
  } else {
    const pickets = Math.ceil(length / 0.14);
    for (let i = 1; i < pickets; i++) {
      b.box(rail, (i / pickets - 0.5) * length, 0.60, 0, 0.019, 0.90, 0.021, steel);
    }
  }
  b.box(rail, 0, 0.144, 0, length, 0.032, 0.048, steel);
  b.rbox(rail, 0, 1.074, 0, length, 0.066, 0.093, 0.014, cap);
}

function buildFloors(b, floor1, floor2, textures, owned) {
  const footprint = [minX, maxX, minZ, maxZ];
  const west = [minX, wingEdge, minZ, maxZ];
  const terrace = [wingEdge, maxX, minZ, maxZ];
  const base = section(b, floor1, 'Stepped plinth and granite entrance');
  blockRect(b, base, [minX - 0.07, maxX + 0.07, minZ - 0.03, maxZ + 0.07], yardY - 0.019, 0.495, '#677375');
  const inset = wallHalf + 0.019;
  const foundation = [minX + inset, maxX - inset, minZ + inset, maxZ - inset];
  for (const cell of subdivide(foundation, [genkan, hearth])) blockRect(b, base, cell, 0.495, 0.652, '#93968b');
  blockRect(b, base, [genkan[0], genkan[1], minZ + inset, genkan[3]], 0.495, 0.532, '#58656c');
  blockRect(b, base, hearth, 0.495, 0.590, cedarDark);

  const mat1 = b.mat('#ffffff', { map: textures.homeFloor1Map, roughness: 0.64, metalness: 0.04 });
  floorPlane(base, footprint, 0.682, mat1, owned, { holes: [genkan, hearth] });
  floorPlane(base, genkan, 0.562, mat1, owned, { atlas: footprint });
  floorPlane(base, hearth, 0.62, mat1, owned, { atlas: footprint });
  b.rbox(base, -1.6, 0.619, mid(minZ + 0.028, 7.506), 0.085, 0.16, 7.506 - minZ - 0.028, 0.009, cedar[1]);
  b.rbox(base, mid(-1.6425, 1.131), 0.619, 7.55, 2.7735, 0.16, 0.088, 0.01, cedar[1]);
  const [hearthWest, hearthEast, hearthNorth, hearthSouth] = hearth;
  const edging = 0.035;
  for (const z of [hearthNorth + edging / 2, hearthSouth - edging / 2]) {
    b.box(base, mid(hearthWest, hearthEast), 0.662, z, hearthEast - hearthWest, 0.076, edging, walnut);
  }
  for (const x of [hearthWest + edging / 2, hearthEast - edging / 2]) {
    b.box(base, x, 0.662, mid(hearthNorth, hearthSouth), edging, 0.076, hearthSouth - hearthNorth - 2 * edging, walnut);
  }

  const porchNorth = 5.59;
  const porchSouth = 5.94;
  blockRect(b, base, [-1.46, 0.70, 5.34, porchNorth], yardY - 0.016, 0.478, granite[0]);
  blockRect(b, base, [-1.46, 0.70, porchNorth, porchSouth], yardY - 0.042, 0.556, '#5c6669');
  const courses = [[porchNorth + 0.0055, porchNorth + 0.1695], [porchNorth + 0.181, minZ - 0.006]];
  for (const [row, [n, s]] of courses.entries()) {
    for (let col = 0; col < 6; col++) {
      b.rbox(base, -1.46 + (col + 0.5) * 0.36, 0.538, mid(n, s),
        0.348, 0.042, s - n, 0.009, granite[(row * 3 + col) % 4], { nonSolid: true });
    }
  }

  const deck = section(b, floor2, 'Insulated west slab and cedar sky deck');
  const [left, right, north, south] = stairwell;
  const westCells = aroundOpening([minX + 0.019, wingEdge, minZ + 0.019, maxZ - 0.019], stairwell);
  for (const cell of westCells) blockRect(b, deck, cell, 3.46, 3.654, '#a2937f');
  const mat2 = b.mat('#ffffff', { map: textures.homeFloor2Map, roughness: 0.82 });
  floorPlane(deck, west, 3.684, mat2, owned, { holes: [stairwell] });
  blockRect(b, deck, [left - 0.023, left + 0.007, north + 0.008, south - 0.007], 3.412, 3.666, cedarDark);
  blockRect(b, deck, [left + 0.007, right - 0.006, north - 0.022, north + 0.008], 3.412, 3.666, cedarDark);
  const soffit = (z, depth, low, high, color, inset = 0) => {
    const start = Math.max(z - depth / 2, minZ + 0.12);
    const end = Math.min(z + depth / 2, maxZ - 0.128);
    const span = [minX + 0.12 + inset, wingEdge - 0.036 - inset, start, end];
    const opening = [left - inset, right + inset, north - inset, south + inset];
    for (const cell of aroundOpening(span, opening)) blockRect(b, deck, cell, low, high, color);
  };
  for (let i = 0; i < 41; i++) {
    const z = minZ + (i + 0.5) * (maxZ - minZ) / 41;
    soffit(z, 0.198, 3.426, 3.460, cedar[i % 5]);
  }
  for (const z of [6.45, 8.10, 10.48, 12.22, 14.01]) {
    soffit(z, 0.116, 3.331, 3.432, cedarDark, 0.007);
  }

  blockRect(b, deck, terrace, 3.491, y2 - 0.005, steel);
  plankedDeck(b, deck, terrace, y2, 39, { nonSolid: true });
  for (let i = 0; i < 28; i++) {
    b.box(deck, mid(wingEdge, maxX), 3.473, minZ + (i + 0.5) * 0.30, maxX - wingEdge - 0.038, 0.039, 0.291, cedar[i % 5]);
  }
  for (const z of [6.45, 8.1, 9.97, 11.62, 13.68]) {
    b.box(deck, mid(wingEdge, maxX), 3.389, z, maxX - wingEdge, 0.13, 0.15, cedarDark);
    if (z === 8.1) b.cyl(deck, -3.4, 3.31, z, 0.096, 0.096, 0.03, brass);
  }
  guardrail(b, deck, mid(wingEdge + 0.12, 1.15), 5.95, 0, 5.43);
  guardrail(b, deck, mid(wingEdge + 0.12, 1.15), 14.25, 0, 5.43);
  guardrail(b, deck, 1.15, 10.10, Math.PI / 2, 8.10);
  guardrail(b, deck, mid(left, right), north, 0, right - left, false, cedar[3]);
  // The north guard supplies the corner post. Start the west return past its oak cap.
  const westStart = north + 0.047;
  const westEnd = south - 0.081;
  guardrail(b, deck, left - 0.008, mid(westStart, westEnd), Math.PI / 2, westEnd - westStart, false, cedar[3]);
}

function partition(b, parent, name, x, z, angle, length, base, top, doors = [], bedroom = false) {
  const wall = b.group(parent, name, x, 0, z, angle);
  const height = top - base;
  const stops = [-length / 2, ...doors.flatMap(d => d.slice(0, 2)), length / 2];
  function infill(l, r, low, high) {
    b.box(wall, mid(l, r), mid(low, high), 0, r - l, high - low, 0.111, plaster);
    if (low !== base) return;
    for (const side of [-1, 1]) {
      const h = bedroom && side === 1 ? 1.04 : 0.78;
      const width = r - l - 0.102;
      if (width <= 0) continue;
      b.box(wall, mid(l, r), base + 0.051, side * 0.065, width, 0.098, 0.029, '#aa917a');
      b.box(wall, mid(l, r), base + mid(0.102, h - 0.024), side * 0.062,
        width, h - 0.126, 0.020, cedar[2]);
      b.box(wall, mid(l, r), base + h, side * 0.085, width, 0.044, 0.036, cedarDark);
      const count = Math.ceil((r - l) / 0.11);
      for (let i = 0; i < count; i++) {
        b.box(wall, mid(l, r) + ((i + 0.5) / count - 0.5) * width, base + mid(0.120, h - 0.042), side * 0.079,
          width / count - 0.019, h - 0.162, 0.026, cedar[(i + (side + 1)) % 5]);
      }
    }
    if (bedroom) b.box(wall, mid(l, r), base + 1.61, 0.065, r - l - 0.024, 0.99, 0.018, '#d2a389');
  }
  for (let i = 1; i < stops.length; i++) {
    const [l, r] = stops.slice(i - 1, i + 1);
    if (r - l < 0.001) continue;
    const door = doors.find(d => d[0] === l && d[1] === r);
    if (!door) {
      infill(l, r, base, top);
      continue;
    }
    const lintel = base + 2.27;
    infill(l, r, lintel, top);
    const width = r - l;
    for (const j of [l + 0.014, r - 0.014]) b.box(wall, j, mid(base, lintel - 0.0375), 0, 0.028, lintel - 0.0375 - base, 0.17, walnut);
    b.box(wall, mid(l, r), lintel, 0, width - 0.034, 0.075, 0.18, walnut);
    b.box(wall, mid(l, r), base + 0.009, 0, width - 0.06, 0.018, 0.09, cedarDark);
    const panelWidth = width * door[2];
    if (!panelWidth) continue;
    b.box(wall, r - panelWidth / 2, base + 1.10, 0.017, panelWidth - 0.033, 2.16, 0.055, walnut);
    b.box(wall, r - panelWidth / 2, base + 1.44, 0.056, panelWidth - 0.09, 1.38, 0.024, '#ba9a79');
    for (let row = 0; row < 5; row++) {
      b.box(wall, r - panelWidth / 2, base + 0.82 + row * 0.28, 0.073, panelWidth - 0.055, 0.018, 0.023, cedarDark);
    }
    b.rbox(wall, r - panelWidth + 0.061, base + 1.02, 0.061, 0.033, 0.11, 0.015, 0.006, brass);
    b.box(wall, r - panelWidth + 0.061, base + 1.02, 0.070, 0.016, 0.079, 0.006, '#2b2824');
  }
  // Keep the beam's top fixed and carry its underside below the soffit boards.
  b.box(wall, 0, top - 0.083, 0, length - 0.047, 0.092, 0.152, cedarDark);
}

function buildPartitions(b, floor1, floor2) {
  const g = section(b, floor1, 'First-floor timber partitions and floating stair');
  const west = minX + wallHalf + 0.025;
  const east = maxX - wallHalf - 0.025;
  const south = maxZ - wallHalf - 0.025;
  const studyX = mid(west, -5.707);
  partition(b, g, 'Living / Study pocket wall', studyX, 10.60, 0, -5.707 - west, y1, 3.54,
    [[-7.25 - studyX, -5.85 - studyX, 0]]);
  partition(b, g, 'Full-height Study / kitchen partition', -5.65, mid(10.60, south), -Math.PI / 2, south - 10.60, y1, 3.54);
  const divider = b.group(g, 'Two-bay washi dining divider', -5.65, 0, 7.50, -Math.PI / 2);
  for (const x of [-0.55, 0.55]) {
    shoji(b, divider, x, y1 + 0.17, y1 + 1.39, 1.038, 0, { opacity: 0.47, columns: 6, rows: 6 });
    b.box(divider, x, y1 + 0.086, 0, 1.038, 0.164, 0.06, cedarDark);
  }
  for (const x of [-1.069, 0, 1.069]) b.box(divider, x, y1 + 0.698, 0, 0.062, 1.396, 0.075, cedarDark);
  b.rbox(divider, 0, y1 + 1.413, 0, 2.20, 0.043, 0.105, 0.008, walnut);
  for (let i = 0; i < 11; i++) {
    b.box(g, -1.6, mid(y1, 3.48), 6.052 + i * 0.15, 0.09, 3.48 - y1, 0.058, cedar[i % 5]);
  }
  partition(b, g, 'Kitchen / washroom service wall', -1.6, mid(10.60, south), -Math.PI / 2, south - 10.60, y1, 3.54);
  const washroomX = mid(-1.543, east);
  partition(b, g, 'Washroom ajar pocket door', washroomX, 10.60, 0, east + 1.543, y1, 3.54,
    [[-1.10 - washroomX, -0.15 - washroomX, 0.14]]);

  const flight = section(b, g, 'Twenty-two floating honey-oak treads');
  const { z, width, bottom, top, count } = stairs;
  const rise = (y2 - y1) / (count - 1);
  const handrailZ = 9.59;
  const railStart = 2;
  // Continuous solid dark-steel stair carriage ramp under the treads for jitter-free climbing/descending.
  const rampA = [stairwell[0], y1 - 0.072];
  const rampB = [stairwell[1], y2 - 0.072];
  const rampAng = Math.atan2(rampB[1] - rampA[1], rampB[0] - rampA[0]);
  const rampThick = 0.050;
  const rampCx = mid(rampA[0], rampB[0]) + rampThick * 0.5 * Math.sin(rampAng);
  const rampCy = mid(rampA[1], rampB[1]) - rampThick * 0.5 * Math.cos(rampAng);
  b.box(flight, rampCx, rampCy, z, Math.hypot(rampB[0] - rampA[0], rampB[1] - rampA[1]),
    rampThick, width, steel, { rz: rampAng });
  for (let i = 0; i < count; i++) {
    const x = bottom + i * going;
    const y = y1 + i * rise;
    const left = i === 0 ? stairwell[0] : x - going / 2 + 0.002;
    const right = i === count - 1 ? stairwell[1] : x + going / 2;
    b.box(flight, mid(left, right), y - 0.043 + (i === 0 ? 0.004 : 0), z, right - left, 0.086, width,
      cedar[(i * 2 + 1) % 5], { nonSolid: true });
    if (i >= railStart) b.box(flight, x, y + 0.45, handrailZ, 0.023, 0.90, 0.024, steel, { nonSolid: true });
  }
  for (const dz of [-0.28, 0.28]) {
    slopedBox(b, flight, bottom, y1 - 0.125, top, y2 - 0.125, z + dz, 0.12, 0.068, steel);
  }
  const railLeft = bottom + railStart * going;
  slopedBox(b, flight, railLeft, y1 + railStart * rise + 0.883, top, y2 + 0.883, handrailZ, 0.040, 0.036, steel);
  b.strut(flight, [railLeft, y1 + railStart * rise + 0.921, handrailZ],
    [top, y2 + 0.921, handrailZ], 0.031, cedar[3]);

  const upper = section(b, floor2, 'Bedroom / Studio partition');
  const bedroomEast = wingEdge - wallHalf - 0.025;
  const bedroomX = mid(west, bedroomEast);
  partition(b, upper, 'Walnut pocket door to the canal studio', bedroomX, HOME_BEDROOM_Z, 0, bedroomEast - west, y2, ceiling,
    [[-7.10 - bedroomX, -5.70 - bedroomX, 0]], true);
}


function slopedBox(b, parent, x1, y1, x2, y2, z, thickness, depth, color) {
  return b.box(parent, mid(x1, x2), mid(y1, y2), z,
    Math.hypot(x2 - x1, y2 - y1), thickness, depth, color, { rz: Math.atan2(y2 - y1, x2 - x1) });
}

function ring(b, parent, owned, x, y, z, radius, tube, color, rx = 0, ry = 0) {
  const geometry = new THREE.TorusGeometry(radius, tube, 6, 28);
  owned.push(geometry);
  const mesh = new THREE.Mesh(geometry, b.mat(color));
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, 0);
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function buildRoof(b, root, shell, owned) {
  const roof = section(b, root, 'Folded standing-seam roof and skylight lanterns');
  shell.roof.push(roof);
  const west = -12.25, east = -4.05, north = 5.45, south = 14.75, ridge = -8.14;
  const pitch = x => 6.94 - Math.abs(x - ridge) * 0.044;
  const bright = '#7a8da0';
  const zinc = '#435469';
  const fascia = '#3c4b5e';
  const vents = [-7.18, -5.97];
  const ventZ = 13.52;
  const skylights = [7.19, 9.19, 11.66];
  const holes = skylights.map(z => [-10.96, -9.78, z - 0.395, z + 0.395]);
  function roofSheet(l, r, n, s, lower, upper, color) {
    const thickness = upper - lower;
    const rise = pitch(r) - pitch(l);
    const panel = b.box(roof, mid(l, r), mid(pitch(l), pitch(r)) + mid(lower, upper), mid(n, s), r - l, thickness, s - n, color);
    // Vertical cuts let adjacent sheets meet exactly at the ridge and skylight openings.
    const geometry = new THREE.BoxGeometry(1, 1, 1, Math.ceil((r - l) / 0.36));
    const position = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    for (let i = 0; i < position.count; i++) {
      position.setY(i, position.getY(i) + position.getX(i) * rise / thickness);
      normal.setX(i, normal.getX(i) - normal.getY(i) * rise / thickness);
    }
    panel.geometry = geometry;
    owned.push(geometry);
  }
  const copingHalf = 0.0745;
  const westEnd = west + copingHalf;
  const eastEnd = east - copingHalf;
  const westNorth = north + 0.073;
  const westSouth = south - 0.073;
  const [openingWest, openingEast] = holes[0];
  roofSheet(westEnd, openingWest, westNorth, westSouth, -0.066, 0.040, zinc);
  roofSheet(openingEast, ridge, westNorth, westSouth, -0.066, 0.040, zinc);
  for (const cell of subdivide([openingWest, openingEast, westNorth, westSouth], holes)) {
    roofSheet(...cell, -0.066, 0.040, zinc);
  }
  roofSheet(ridge, eastEnd, north + 0.065, south - 0.065, -0.066, 0.040, zinc);
  for (let i = 0; i < 26; i++) {
    const z = north + (i + 0.5) * (south - north) / 26;
    const seam = (l, r, depth = 0.023) => roofSheet(l, r, z - depth / 2, z + depth / 2, 0.018, 0.070, '#687c92');
    if (skylights.some(s => Math.abs(s - z) < 0.50)) {
      seam(west + 0.05, -11.05);
      seam(-9.68, ridge);
    } else seam(west + 0.05, ridge);
    if (Math.abs(z - ventZ) < 0.42) {
      const clearance = 0.528;
      seam(ridge, vents[0] - clearance, 0.020);
      seam(vents[0] + clearance, vents[1] - clearance, 0.020);
      seam(vents[1] + clearance, east - 0.06, 0.020);
    } else seam(ridge, east - 0.06, 0.020);
  }
  for (const z of [north, south]) {
    for (const [l, r] of [[westEnd, ridge], [ridge, eastEnd]]) {
      const inset = l === ridge ? 0.016 : 0;
      const fasciaDepth = 0.102 - inset;
      const copingDepth = 0.146 - inset;
      roofSheet(l, r, z - fasciaDepth / 2, z + fasciaDepth / 2, -0.275, 0.015, fascia);
      roofSheet(l, r, z - copingDepth / 2, z + copingDepth / 2, 0.001, 0.047, bright);
      const insetZ = z + (z === north ? 0.034 : -0.034);
      const halfTrim = (0.106 - inset) / 2;
      roofSheet(l, r, insetZ - halfTrim, insetZ + halfTrim, -0.232, -0.198, '#586b81');
    }
  }
  for (const x of [west, east]) {
    b.box(roof, x, pitch(x) - 0.13, 10.1, 0.104, 0.29, 9.27, fascia);
    b.box(roof, x, pitch(x) + 0.027, 10.1, 2 * copingHalf, 0.037, south - north + 0.146, bright);
  }
  for (const [l, r, n, s] of subdivide([west + 0.082, east - 0.080, north + 0.094, south - 0.094], holes)) {
    const count = Math.ceil((r - l) / 0.176);
    for (let i = 0; i < count; i++) {
      const w = (r - l) / count;
      b.box(roof, l + (i + 0.5) * w, 6.579, mid(n, s), w - 0.008, 0.033, s - n, cedar[i % 5]);
    }
  }
  for (const z of [5.69, 14.51]) {
    for (let i = 0; i < 8; i++) {
      const x = -11.77 + i * 1.04;
      b.cyl(roof, x, 6.55, z, 0.063, 0.063, 0.029, steel);
      b.cyl(roof, x, 6.531, z, 0.043, 0.043, 0.015, warm(b), { castShadow: false });
      b.glowDecal(roof, x, 6.501, z, 0.44, 0.32, { horizontal: true, opacity: 0.24 });
    }
  }
  for (const x of [-12.04, -4.19]) {
    for (const z of [7.04, 9.52, 11.28, 13.74]) {
      b.cyl(roof, x, 6.55, z, 0.064, 0.064, 0.029, steel);
      b.cyl(roof, x, 6.529, z, 0.043, 0.043, 0.016, warm(b), { castShadow: false });
    }
  }
  for (const z of skylights) {
    const x = -10.37;
    const y = pitch(x);
    for (const side of [-1, 1]) {
      b.rbox(roof, x + side * 0.624, y + 0.104, z, 0.106, 0.252, 0.91, 0.016, bright);
      b.rbox(roof, x, y + 0.104, z + side * 0.427, 1.142, 0.252, 0.091, 0.015, bright);
    }
    b.box(roof, x, y + 0.029, z, 1.20, 0.036, 0.784, warm(b, '#ffd7a8', 0.84), { castShadow: false });
    b.glassPane(roof, x, y + 0.223, z, 1.20, 0.80, { rx: -Math.PI / 2, color: '#e8eeea', opacity: 0.43 });
    for (const dx of [-0.20, 0.20]) b.box(roof, x + dx, y + 0.234, z, 0.031, 0.034, 0.80, steel);
    b.box(roof, x, y + 0.237, z, 1.26, 0.039, 0.038, steel);
    b.glowDecal(roof, x, 6.540, z, 1.52, 1.13, { horizontal: true, opacity: 0.29 });
  }

  for (const x of vents) {
    const z = ventZ;
    b.box(roof, x, 6.939, z, 1.04, 0.122, 0.80, steel);
    b.rbox(roof, x, 7.20, z, 0.95, 0.43, 0.65, 0.042, '#8f9d9f');
    b.box(roof, x, 7.21, z + 0.333, 0.84, 0.33, 0.027, steel);
    for (let i = 0; i < 10; i++) b.box(roof, x, 7.063 + i * 0.031, z + 0.354, 0.80, 0.009, 0.018, bright);
    b.cyl(roof, x, 7.424, z, 0.174, 0.174, 0.025, steel);
    for (const r of [0.058, 0.108, 0.159]) ring(b, roof, owned, x, 7.444, z, r, 0.005, bright, Math.PI / 2);
    for (const dx of [-0.13, 0.13]) b.strut(roof, [x + dx, 7.448, z - 0.092], [x - dx, 7.448, z + 0.092], 0.006, bright);
    b.tube(roof, [[x + 0.28, 7.06, z + 0.30], [x + 0.29, 6.99, 14.43], [x + 0.29, 6.65, 14.52], [x + 0.29, 6.05, 14.50]], 0.022, '#ad7b52');
    b.tube(roof, [[x + 0.35, 7.04, z + 0.31], [x + 0.36, 6.96, 14.45], [x + 0.36, 6.63, 14.51], [x + 0.36, 5.78, 14.50]], 0.017, '#353e49');
  }
  b.rbox(roof, -8.84, 7.10, 13.55, 1.27, 0.45, 1.04, 0.026, fascia);
  b.box(roof, -8.84, 7.344, 13.55, 1.37, 0.047, 1.16, bright);
  b.box(roof, -8.84, 7.12, 14.081, 0.65, 0.23, 0.025, '#263643');
  for (let i = 0; i < 7; i++) b.box(roof, -8.84, 7.024 + i * 0.032, 14.104, 0.61, 0.013, 0.034, bright);

  const panels = b.group(roof, 'Four rack-mounted photovoltaic panels', -6.66, 7.085, 9.28);
  panels.rotation.x = 0.13;
  for (const x of [-0.98, 0.98]) {
    for (const z of [-0.63, 0.63]) {
      b.box(panels, x, 0, z, 1.88, 0.043, 1.18, bright);
      b.box(panels, x, 0.031, z, 1.82, 0.022, 1.12, '#2e425a');
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 4; j++) b.box(panels, x - 0.75 + i * 0.30, 0.050, z - 0.42 + j * 0.28,
          0.287, 0.018, 0.267, ['#3a506c', '#3c546e', '#354a65'][(i * 2 + j) % 3]);
      }
      b.box(panels, x, -0.069, z, 0.065, 0.17, 0.99, bright);
    }
  }
}

function teaSet(b, g, x, y, z, scale = 1) {
  const tray = b.group(g, 'Stoneware tea tray', x, y, z);
  tray.scale.setScalar(scale);
  b.rbox(tray, 0, 0.011, 0, 0.35, 0.022, 0.21, 0.009, walnut);
  b.orb(tray, -0.047, 0.075, 0, 0.065, 0.061, 0.058, '#657478');
  b.cyl(tray, -0.047, 0.129, 0, 0.053, 0.057, 0.016, '#57676a');
  b.orb(tray, -0.047, 0.143, 0, 0.014, 0.011, 0.014, cedarDark);
  b.tube(tray, [[-0.089, 0.104, -0.019], [-0.105, 0.169, 0], [-0.048, 0.192, 0], [0.010, 0.167, 0], [0.004, 0.106, 0.019]], 0.009, walnut);
  b.strut(tray, [-0.092, 0.069, 0], [-0.138, 0.125, 0.004], 0.015, '#657478');
  for (const oz of [-0.052, 0.054]) {
    b.cyl(tray, 0.103, 0.051, oz, 0.043, 0.030, 0.056, '#a4a792', { openEnded: true, side: THREE.DoubleSide });
    b.cyl(tray, 0.103, 0.045, oz, 0.032, 0.032, 0.010, '#657245');
  }
}

function branchPlant(b, g, x, y, z, size, seed, palette, bloom, count = 9) {
  const plant = b.group(g, 'Leafy planting', x, y, z);
  plant.userData.visitorNonSolid = true;
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996 + seed;
    const r = size * (0.16 + (i % 4) * 0.16);
    const h = size * (0.45 + (i * 7 % 13) * 0.045);
    const px = Math.cos(a) * r, pz = Math.sin(a) * r;
    b.strut(plant, [0, 0, 0], [px, h, pz], size * 0.015, '#596645', { segments: 5, nonSolid: true });
    for (const f of [0.52, 0.78, 1]) {
      const leaf = b.orb(plant, px * f, h * f, pz * f, size * 0.20, size * 0.067, size * 0.12,
        palette[(i + Math.round(f * 3)) % palette.length], { lowPoly: true, nonSolid: true });
      leaf.rotation.set(a * 0.40, -a, 0.38 - f);
    }
    if (bloom) {
      for (let k = 0; k < 4; k++) {
        const pr = size * 0.067;
        const ka = k * Math.PI * 0.5;
        b.orb(plant, px + Math.cos(ka) * pr, h + pr * 1.2, pz + Math.sin(ka) * pr, pr, pr * 0.56, pr, bloom, { lowPoly: true, nonSolid: true });
      }
      b.orb(plant, px, h + size * 0.106, pz, size * 0.044, size * 0.036, size * 0.044, '#e9ba6c', { lowPoly: true, nonSolid: true });
    }
  }
}

function buildEngawa(b, root) {
  const g = section(b, root, 'Mortised cedar engawa and moss-garden steps');
  const zone = ZONES.engawa;
  const x1 = zone.minX, x2 = zone.maxX, z1 = zone.minZ - 0.1, z2 = zone.maxZ + 0.1;
  const deckY = BOUNDS.homeEngawaY;
  blockRect(b, g, [x1 + 0.01, x2 - 0.01, z1 + 0.01, z2 - 0.01], deckY - 0.055, deckY - 0.004, cedarDark);
  plankedDeck(b, g, [x1, x2, z1, z2], deckY, 44, { nonSolid: true });
  // Smooth granite threshold step at North engawa approach so yard (0.40) -> engawa (0.64) splits into two 12 cm steps
  blockRect(b, g, [-12.90, -11.82, 5.86, 6.32], yardY - 0.01, yardY + 0.125, granite[1]);
  b.box(g, x1 + 0.049, deckY - 0.10, mid(z1, z2), 0.128, 0.166, z2 - z1 - 0.018, cedarDark);
  for (const z of [z1 + 0.06, z2 - 0.06]) {
    b.box(g, mid(x1 + 0.113, x2 - 0.020), deckY - 0.099, z, x2 - x1 - 0.133, 0.166, 0.09, cedarDark);
  }
  for (let i = 0; i < 7; i++) {
    const x = x1 - 0.29 - i * 0.22;
    const lift = i < 2 ? 0.066 - i * 0.009 : -0.007 - (i - 2) * 0.009;
    b.rbox(g, x, yardY + lift, 9.59 + Math.sin(i * 0.8) * 0.29,
      0.39, i < 2 ? 0.122 : 0.104, 0.42, 0.065, granite[i % 4], { ry: i * 0.38 });
  }
  for (let i = 0; i < 4; i++) {
    const z = 6.49 + i * 2.42;
    b.rbox(g, -14.04, 0.635, z, 0.26, 0.33, 0.26, 0.025, '#546266');
    b.box(g, -14.04, 1.87, z, 0.13, 2.29, 0.145, cedarDark);
    b.box(g, -14.04, 2.963, z, 0.23, 0.12, 0.23, cedar[2]);
    for (const d of [-1, 1]) b.strut(g, [-14.04, 2.66, z], [-14.04, 2.98, z + d * 0.325], 0.043, cedarDark);
  }
  b.box(g, -14.04, 3.01, 10.1, 0.14, 0.18, 7.80, cedarDark);
  for (let i = 0; i < 20; i++) {
    const z = 6.31 + i * 0.40;
    slopedBox(b, g, -14.33, 3.07, -11.73, 3.43, z, 0.112, 0.075, cedar[i % 5]);
    slopedBox(b, g, -14.37, 3.16, -11.73, 3.52, z, 0.045, 0.398, '#526476');
    slopedBox(b, g, -14.37, 3.194, -11.73, 3.554, z, 0.027, 0.027, '#7a8da0');
  }
  const gutter = [[-14.40, 3.106], [-14.437, 3.057], [-14.495, 3.046], [-14.548, 3.077], [-14.56, 3.122]];
  gutter.forEach(([x, y], i) => {
    if (i > 0) slopedBox(b, g, gutter[i - 1][0], gutter[i - 1][1], x, y, 10.1, 0.014, 7.984 - i * 0.003, '#8a7864');
  });
  b.tube(g, [[-14.48, 3.09, 13.82], [-14.34, 2.96, 13.82], [-14.18, 2.81, 13.82], [-14.18, 0.72, 13.82], [-14.36, 0.56, 13.92]], 0.029, '#a07050');
  b.cyl(g, -14.38, 0.479, 13.94, 0.25, 0.19, 0.145, '#626e70', { openEnded: true, side: THREE.DoubleSide });
  b.cyl(g, -14.38, 0.447, 13.94, 0.18, 0.18, 0.04, '#465959');
  b.box(g, -13.96, 2.905, 10.1, 0.022, 0.017, 7.46, warm(b, '#ffe2b0'), { castShadow: false, receiveShadow: false });
  b.glowDecal(g, -11.972, 2.75, 10.05, 4.5, 0.96, { ry: Math.PI / 2, opacity: 0.20 });
  b.glowDecal(g, -13.1, deckY + 0.018, 9.53, 2.2, 2.7, { horizontal: true, opacity: 0.26 });
  b.bambooLantern(g, -13.29, 2.48, 8.82, { radius: 0.205, height: 0.345, withCord: 0.48 });
  const bench = b.group(g, 'Cedar engawa bench', -13.52, deckY, 9.61);
  b.rbox(bench, 0, 0.185, 0, 0.59, 0.114, 1.68, 0.024, cedar[1]);
  for (const z of [-0.66, 0.65]) b.box(bench, 0, 0.076, z, 0.46, 0.15, 0.16, cedarDark);
  for (const z of [-0.31, 0.24]) b.rbox(bench, 0, 0.266, z, 0.49, 0.076, 0.48, 0.034, '#7e8973');
  teaSet(b, bench, 0, 0.244, 0.66, 0.72);
  b.cyl(g, -12.53, 0.824, 12.91, 0.28, 0.202, 0.37, '#496963');
  b.cyl(g, -12.53, 0.991, 12.91, 0.25, 0.25, 0.02, '#3e372d');
  branchPlant(b, g, -12.53, 0.998, 12.91, 0.64, 3, ['#3f664c', '#54714f', '#67825b'], '#b95260');
}

function buildPergola(b, floor2) {
  const g = section(b, floor2, 'Mortised cedar pergola and outdoor salon');
  for (const x of [-4.04, 0.78]) {
    for (const z of [x < -1 ? 7.29 : 6.66, 13.34]) {
      b.rbox(g, x, y2 + 0.073, z, 0.232, 0.146, 0.232, 0.017, steel);
      b.rbox(g, x, 4.94, z, 0.166, 2.24, 0.166, 0.014, cedar[2]);
      const ix = x < -1 ? 1 : -1;
      const iz = z < 10 ? 1 : -1;
      b.strut(g, [x, 5.35, z], [x, 5.99, z + iz * 0.68], 0.049, cedarDark);
      b.strut(g, [x, 5.42, z], [x + ix * 0.64, 6.04, z], 0.042, cedarDark);
    }
    b.rbox(g, x, 6.046, 10.0, 0.178, 0.244, 6.99, 0.024, cedarDark);
  }
  for (let i = 0; i < 15; i++) {
    const z = 6.51 + i * 0.499;
    b.rbox(g, -1.64, 6.254, z, 5.12, 0.165, 0.083, 0.027, cedar[i % 5]);
    for (const x of [-4.04, 0.78]) b.box(g, x, 6.151, z, 0.21, 0.063, 0.094, cedar[2]);
  }
  for (let i = 0; i < 8; i++) b.rbox(g, -3.96 + i * 0.662, 6.335, 10.0, 0.055, 0.073, 6.95, 0.012, cedar[i % 5]);

  for (const x of [-3.90, 0.64]) {
    const curve = t => [x, 6.12 - 0.49 * 4 * t * (1 - t), 6.64 + 6.71 * t];
    b.tube(g, Array.from({ length: 9 }, (_, i) => curve(i / 8)), 0.007, '#423a35', { tubularSegments: 28 });
    for (let i = 0; i < 9; i++) {
      const [x, y, z] = curve((i + 0.5) / 9);
      b.cyl(g, x, y - 0.016, z, 0.018, 0.016, 0.028, steel);
      b.orb(g, x, y - 0.046, z, 0.028, 0.034, 0.028, warm(b, '#ffca78', 2.6), { receiveShadow: false });
    }
  }
  b.bambooLantern(g, -1.62, 5.63, 10.0, { radius: 0.235, height: 0.33, withCord: 0.39, nightIntensity: 1.95 });
  b.glowDecal(g, -1.55, y2 + 0.018, 10.3, 4.95, 5.10, { horizontal: true, opacity: 0.44 });

  for (const [x, z, a] of [[-0.8, 10.2, -1.25], [-2.65, 11.32, 1.50]]) {
    const chair = b.group(g, 'Rattan terrace lounge chair', x, y2, z, a);
    for (const dx of [-0.31, 0.31]) {
      for (const dz of [-0.29, 0.28]) b.strut(chair, [dx * 1.09, 0.033, dz * 1.12], [dx, 0.52, dz], 0.028, cedarDark);
      b.rbox(chair, dx, 0.56, 0, 0.093, 0.058, 0.77, 0.016, cedar[1]);
    }
    b.rbox(chair, 0, 0.325, 0.04, 0.595, 0.13, 0.63, 0.034, '#ae8d5f');
    for (let i = 0; i < 17; i++) b.box(chair, -0.263 + i * 0.033, 0.332, 0.362, 0.011, 0.088, 0.012, cedar[1]);
    b.rbox(chair, 0, 0.416, 0.05, 0.57, 0.13, 0.59, 0.053, '#d9cbac');
    b.rbox(chair, 0, 0.631, -0.254, 0.57, 0.48, 0.101, 0.049, '#9c9a75', { rx: -0.22 });
  }
  const table = b.group(g, 'Coffee table and candle', -1.48, y2, 11.04);
  for (const x of [-0.29, 0.29]) for (const z of [-0.19, 0.19]) {
    b.strut(table, [x * 1.11, 0, z * 1.11], [x, 0.34, z], 0.026, cedarDark);
  }
  b.rbox(table, 0, 0.351, 0, 0.88, 0.069, 0.57, 0.022, cedar[1]);
  for (const x of [-0.25, 0.26]) {
    b.cyl(table, x, 0.427, 0.065, 0.042, 0.035, 0.082, '#a8b4a0');
    b.tube(table, [[x + 0.038, 0.451, 0.065], [x + 0.072, 0.450, 0.065], [x + 0.073, 0.419, 0.065], [x + 0.033, 0.407, 0.065]], 0.007, '#a8b4a0');
  }
  b.box(table, 0, 0.411, -0.07, 0.13, 0.045, 0.13, steel);
  b.box(table, 0, 0.57, -0.07, 0.13, 0.041, 0.13, steel);
  for (const x of [-0.055, 0.055]) for (const z of [-0.125, -0.015]) b.box(table, x, 0.489, z, 0.018, 0.145, 0.018, steel);
  b.orb(table, 0, 0.471, -0.07, 0.027, 0.043, 0.029, warm(b, '#ffc778', 1.8));
  b.glowDecal(table, 0, 0.403, -0.07, 0.5, 0.42, { horizontal: true, opacity: 0.25 });

  for (const [x, z, angle] of [[-2.63, 13.76, 0], [-0.32, 13.76, 0], [0.70, 8.00, Math.PI / 2]]) {
    const trough = b.group(g, 'Cedar herb trough', x, y2, z, angle);
    b.rbox(trough, 0, 0.216, 0, 1.71, 0.39, 0.47, 0.021, cedar[2]);
    b.box(trough, 0, 0.421, 0, 1.57, 0.024, 0.34, '#4c4437');
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      b.box(trough, 0, 0.13 + i * 0.104, side * 0.242, 1.68, 0.089, 0.024, cedar[(i + 1) % 5]);
    }
    for (let i = 0; i < 7; i++) {
      const px = -0.67 + i * 0.22;
      branchPlant(b, trough, px, 0.421, 0.053 * Math.sin(i * 1.9), i % 3 ? 0.31 : 0.51, i,
        ['#6c8055', '#4c6e58', '#879c69'], i % 3 === 1 ? '#8e78ab' : null, 5);
    }
  }
}


function gardenLantern(b, g, x, y, z, s = 1) {
  const lamp = b.group(g, 'Granite yukimi lantern', x, y, z);
  lamp.scale.setScalar(s);
  b.cyl(lamp, 0, 0.075, 0, 0.27, 0.31, 0.15, '#676e68', { segments: 8 });
  for (const a of [0, 2.09, 4.19]) {
    b.strut(lamp, [Math.cos(a) * 0.235, 0.12, Math.sin(a) * 0.235], [0, 0.40, 0], 0.060, '#5c6664');
  }
  b.cyl(lamp, 0, 0.40, 0, 0.23, 0.15, 0.12, '#67746f', { segments: 8 });
  b.box(lamp, 0, 0.544, 0, 0.23, 0.24, 0.23, warm(b, '#ffbd70', 1.65));
  for (const dx of [-0.126, 0.126]) for (const dz of [-0.126, 0.126]) {
    b.box(lamp, dx, 0.55, dz, 0.043, 0.24, 0.043, '#59645f');
  }
  b.cyl(lamp, 0, 0.684, 0, 0.25, 0.36, 0.084, '#69756e', { segments: 8 });
  b.cyl(lamp, 0, 0.773, 0, 0.102, 0.28, 0.099, '#78877d', { segments: 8 });
  b.orb(lamp, 0, 0.865, 0, 0.068, 0.061, 0.068, '#6e7871');
  b.glowDecal(lamp, 0, 0.022 / s, 0, 1.68, 1.68, { horizontal: true, opacity: 0.27 });
}

function buildOnsen(b, yard, textures, owned, animatedParts) {
  const zone = ZONES.onsen;
  const x = mid(zone.minX, zone.maxX), z = 12.2;
  const g = section(b, yard, 'Hinoki bath and red maple courtyard');
  const bath = b.group(g, 'Stepped stave-built hinoki tub', x, yardY, z);
  const inner = [-1.43, 1.43, -0.94, 0.94];
  blockRect(b, bath, [-1.63, 1.63, -1.13, 1.13], 0, 0.12, '#7b6452');
  for (const side of [-1, 1]) {
    b.box(bath, side * 1.48, 0.288, 0, 0.125, 0.446, 1.857, cedarDark);
    b.box(bath, 0, 0.293, side * 0.983, 3.06, 0.456, 0.109, cedarDark);
    for (let i = 0; i < 22; i++) {
      b.box(bath, -1.485 + (i + 0.5) * 2.97 / 22, 0.314, side * 1.05, 0.128, 0.425, 0.091, cedar[i % 5]);
    }
    for (let i = 0; i < 15; i++) b.box(bath, side * 1.545, 0.314, -0.97 + (i + 0.5) * 1.94 / 15,
      0.090, 0.425, 0.122, cedar[(i + 2) % 5]);
    b.rbox(bath, 0, 0.548, side * 1.016, 3.27, 0.09, 0.183, 0.023, '#bd946b');
    b.rbox(bath, side * 1.53, 0.548, 0, 0.184, 0.09, 1.849, 0.022, '#bd946b');
    b.box(bath, 0, 0.393, side * 0.925, 2.82, 0.028, 0.028, warm(b, '#ffc487', 1.62));
    b.box(bath, side * 1.413, 0.392, 0, 0.031, 0.028, 1.82, warm(b, '#ffc487', 1.62));
    b.box(bath, 0, 0.238, side * 0.60, 2.75, 0.10, 0.46, cedar[2]);
  }
  const waterMaterial = b.mat('#528c8b', {
    roughness: 0.20, metalness: 0.18, emissive: '#62b3b0', intensity: 0.52,
    opacity: 0.84, depthWrite: false, glow: { day: 0.13, night: 0.66 },
  });
  const water = b.box(bath, mid(inner[0], inner[1]), 0.421, mid(inner[2], inner[3]), 2.86, 0.016, 1.88, waterMaterial,
    { renderOrder: 2, name: 'Glowing thermal water' });
  b.glowDecal(bath, 0.40, 0.452, -0.54, 2.04, 0.78, { horizontal: true, opacity: 0.24, color: '#ffd08b' });
  b.glowDecal(bath, -0.13, 0.472, 0.09, 2.55, 1.65, { horizontal: true, opacity: 0.28, color: '#7cc8cb' });
  b.rbox(bath, 0, 0.092, -1.52, 1.05, 0.18, 0.48, 0.021, cedar[1]);
  b.rbox(bath, 0, 0.194, -1.22, 1.01, 0.135, 0.411, 0.021, cedar[0]);

  const rockTones = ['#586368', '#646f74', '#717d82', '#5d6b6f'];
  for (let i = 0; i < 25; i++) {
    const a = 0.04 + i * Math.PI * 2 / 25;
    if (Math.sin(a) < -0.84 && Math.abs(Math.cos(a)) < 0.42) continue;
    const r = 0.21 + (i * 7 % 13) * 0.017;
    const px = x + Math.cos(a) * 1.99, pz = z + Math.sin(a) * 1.55;
    const rock = b.orb(g, px, yardY + r * 0.26, pz, r * 1.16, r * 0.71, r * 0.90, rockTones[i % 4]);
    rock.rotation.set(0.3, i * 0.58, -0.27);
    if (i % 3 !== 1) b.orb(g, px + 0.025 * Math.cos(a), yardY + r * 0.74 + 0.011, pz + 0.025 * Math.sin(a),
      r * 0.67, r * 0.21, r * 0.55, ['#626d47', '#586743', '#798052'][i % 3]);
  }

  for (const [px, pz] of [[2.48, 12.31], [7.91, 12.67], [5.20, 14.53]]) {
    const fence = b.group(g, 'Horizontal cedar bathing screen', px, yardY, pz, pz > 14 ? 0 : Math.PI / 2);
    const width = pz > 14 ? 5.12 : pz > 12.5 ? 3.56 : 3.38;
    for (let i = 0; i < 4; i++) b.box(fence, (i / 3 - 0.5) * width, 0.557, 0, 0.084, 1.115, 0.096, cedarDark);
    for (let i = 0; i < 7; i++) b.box(fence, 0, 0.20 + i * 0.14, 0.034, width, 0.103, 0.043, cedar[(i + 2) % 5]);
    b.rbox(fence, 0, 1.117, 0, width + 0.12, 0.058, 0.122, 0.014, cedarDark);
  }

  gardenLantern(b, g, 3.22, yardY, 13.40, 1.06);
  const spout = b.group(g, 'Bamboo shishi-odoshi and basin', 6.99, yardY, 13.41, 0.34);
  b.cyl(spout, 0, 0.16, 0, 0.34, 0.285, 0.30, '#667276', { openEnded: true, side: THREE.DoubleSide });
  b.cyl(spout, 0, 0.218, 0, 0.305, 0.30, 0.060, '#567875');
  ring(b, spout, owned, 0, 0.305, 0, 0.326, 0.027, '#7d8983', Math.PI / 2);
  for (const dz of [-0.14, 0.14]) b.cyl(spout, 0.22, 0.37, dz, 0.032, 0.042, 0.62, '#849253');
  b.strut(spout, [0.22, 0.54, -0.19], [0.22, 0.54, 0.19], 0.02, '#635444');
  const rocker = section(b, spout, 'Rocking bamboo water spout', 0.22, 0.54, 0);
  rocker.userData.skipAutoMerge = true;
  b.strut(rocker, [-0.34, 0, 0], [0.27, 0, 0], 0.051, '#899b54');
  b.cyl(rocker, -0.346, 0, 0, 0.034, 0.034, 0.004, '#465233', { rz: Math.PI / 2 });
  for (const px of [-0.27, 0.04, 0.20]) b.cyl(rocker, px, 0, 0, 0.054, 0.054, 0.016, '#a7a664', { rz: Math.PI / 2 });
  b.tube(spout, [[0.59, 0.30, 0], [0.58, 0.89, 0], [0.49, 0.99, 0], [0.25, 0.98, 0]], 0.025, '#8d9756');
  animatedParts.push(elapsed => {
    rocker.rotation.z = 0.16 + Math.pow(Math.max(0, Math.sin(elapsed * 1.08)), 9) * 0.48;
    water.position.y = 0.421 + 0.003 * Math.sin(elapsed * 1.8);
  });

  const bench = b.group(g, 'Stone bath bench with bucket and folded linens', 3.13, yardY, 11.65, Math.PI / 2);
  for (const px of [-0.40, 0.40]) b.rbox(bench, px, 0.174, 0, 0.19, 0.34, 0.35, 0.025, '#626e74');
  b.rbox(bench, 0, 0.368, 0, 1.08, 0.107, 0.43, 0.043, granite[0]);
  b.cyl(bench, -0.28, 0.529, 0.02, 0.136, 0.106, 0.214, cedar[1], { openEnded: true, side: THREE.DoubleSide });
  b.cyl(bench, -0.28, 0.455, 0.02, 0.107, 0.107, 0.033, cedarDark);
  for (const yy of [0.477, 0.599]) ring(b, bench, owned, -0.28, yy, 0.02, yy > 0.5 ? 0.135 : 0.113, 0.008, brass, Math.PI / 2);
  b.strut(bench, [-0.34, 0.50, 0.03], [-0.02, 0.693, 0.05], 0.016, cedarDark);
  b.orb(bench, -0.02, 0.691, 0.05, 0.065, 0.034, 0.057, cedar[1]);
  for (let i = 0; i < 3; i++) b.rbox(bench, 0.27, 0.436 + i * 0.026, 0, 0.31, 0.032, 0.267, 0.013, i === 1 ? '#c6aa89' : '#e8ddc5');

  const tree = b.group(g, 'Cloud-pruned crimson maple', 3.04, yardY, 14.03);
  tree.userData.visitorNonSolid = true;
  b.tube(tree, [[0, 0, 0], [0.10, 0.65, 0.065], [0.32, 1.40, 0.015], [0.62, 2.16, -0.25]], 0.064, '#644a3e', { nonSolid: true });
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4;
    const bx = 0.54 + Math.cos(a) * (0.64 + i % 3 * 0.13);
    const bz = -0.25 + Math.sin(a) * 0.74;
    const by = 1.64 + (i * 7 % 10) * 0.067;
    b.strut(tree, [0.28, 1.29, 0], [bx, by, bz], 0.024, '#694737', { nonSolid: true });
    for (let j = 0; j < 15; j++) {
      const ang = j * 2.4;
      const r = 0.10 + j * 0.028;
      const leaf = b.orb(tree, bx + Math.cos(ang) * r, by + (j % 3) * 0.061, bz + Math.sin(ang) * r,
        0.172, 0.062, 0.118, ['#a55243', '#803c42', '#b45942', '#98423c', '#bb6751'][(i + j * 3) % 5],
        { lowPoly: true, nonSolid: true });
      leaf.rotation.set(j * 0.22, ang, j * 0.43);
    }
  }

  const puffs = Array.from({ length: 9 }, (_, index) => {
    const material = new THREE.SpriteMaterial({
      map: textures.steamPuff, color: '#fff0dc', opacity: 0, depthWrite: false,
    });
    owned.push(material);
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 6;
    bath.add(sprite);
    return { sprite, phase: index / 9, azimuth: index * 2.39996 };
  });
  animatedParts.push((elapsed, { glowFactor = 0 } = {}) => {
    for (const { sprite, phase, azimuth } of puffs) {
      const t = (elapsed * 0.185 + phase) % 1;
      sprite.position.set(Math.cos(azimuth) * (0.65 + t * 0.56) + t * 0.28, 0.46 + t * 1.48,
        Math.sin(azimuth) * (0.42 + 0.21 * t) + Math.sin(elapsed * 0.45 + azimuth) * t * 0.22);
      const size = 0.42 + t * 0.90;
      sprite.scale.set(size, size * 0.81, 1);
      sprite.material.rotation = azimuth + t * 0.51;
      sprite.material.opacity = Math.sin(Math.PI * t) * (0.16 + glowFactor * 0.08);
    }
  });
}

function greenhousePlant(b, g, x, y, z, index) {
  const radius = 0.088 + (index * 3 % 5) * 0.012;
  const color = ['#ad654c', '#b37553', '#a96d51', '#a6a690', '#667d77'][index % 5];
  b.cyl(g, x, y + 0.065, z, radius, radius * 0.69, 0.13, color, { segments: 8, nonSolid: true });
  b.cyl(g, x, y + 0.126, z, radius * 1.04, radius * 1.04, 0.026, color, { segments: 8, nonSolid: true });
  b.cyl(g, x, y + 0.141, z, radius * 0.87, radius * 0.87, 0.006, '#584a3c', { segments: 8, nonSolid: true });
  branchPlant(b, g, x, y + 0.139, z, 0.13 + (index % 5) * 0.037, index,
    ['#557346', '#6b884f', '#809763', '#3d694b'], index % 4 === 1 ? '#d9a34f' : index % 5 === 2 ? '#c65b52' : null, 5);
}

function vineTrellis(b, g, x, y, z, length, height, eggplant = false) {
  const trellis = b.group(g, 'Botanical trellis', 0, 0, 0);
  trellis.userData.visitorNonSolid = true;
  for (const px of [x - length / 2, x, x + length / 2]) {
    for (const dz of [-0.28, 0.28]) b.strut(trellis, [px, y, z + dz], [px, y + height, z], 0.018, '#968857', { nonSolid: true });
  }
  b.strut(trellis, [x - length * 0.57, y + height, z], [x + length * 0.57, y + height, z], 0.022, '#a39863', { nonSolid: true });
  for (let i = 0; i < 7; i++) {
    const px = x + (i / 6 - 0.5) * length;
    const drift = i % 2 ? 0.15 : -0.16;
    b.tube(trellis, [[px, y, z + drift], [px + 0.09, y + height * 0.33, z - 0.1], [px - 0.07, y + height * 0.68, z + 0.08], [px + 0.09, y + height * 0.94, z]],
      0.012, '#537143', { tubularSegments: 7, radialSegments: 4, nonSolid: true });
    for (let j = 1; j <= 7; j++) {
      const py = y + j * height / 9;
      const leaf = b.orb(trellis, px + Math.sin(j * 2.3 + i) * 0.14, py, z + Math.cos(j * 2 + i) * 0.13,
        0.104, 0.030, 0.071, ['#526f44', '#607f49', '#668b50'][(i + j) % 3], { lowPoly: true, nonSolid: true });
      leaf.rotation.set(0.42, i + j, 0.42);
      if ((i + j) % 3 === 0) {
        b.orb(trellis, px + 0.065, py - 0.05, z + 0.14, 0.030, eggplant ? 0.052 : 0.028, 0.027,
          eggplant ? '#644762' : ['#aa5140', '#cf5944', '#cf7850'][j % 3], { lowPoly: true, nonSolid: true });
      }
    }
  }
}

function buildGreenhouse(b, yard, textures, owned) {
  const { minX: l, maxX: r, minZ: n, maxZ: s } = ZONES.greenhouse;
  const center = mid(l, r);
  const g = section(b, yard, 'Gabled glass botanical conservatory');
  const glass = { color: '#c4e0d8', opacity: 0.13 };
  const sill = yardY + 0.42;
  const eave = 2.64;
  const ridge = 3.36;
  const floor = b.mat('#b1aca0', { map: textures.sidewalkTile, roughness: 0.90 });
  floorPlane(g, [l, r, n, s], yardY + 0.055, floor, owned);
  function wall(x, z, angle, length, openings) {
    const gable = b.group(g, 'Steel mullions on stone stem wall', x, 0, z, angle);
    const edges = [-length / 2, ...openings, length / 2];
    for (let i = 1; i < edges.length; i++) {
      const [a, b1] = edges.slice(i - 1, i + 1);
      const width = b1 - a;
      if (i % 2 === 1) {
        b.box(gable, mid(a, b1), mid(yardY + 0.026, sill), 0, width - 0.024, sill - yardY - 0.026, 0.16, '#695f59');
        const bricks = Math.max(1, Math.ceil(width / 0.24));
        for (let row = 0; row < 4; row++) {
          for (let j = 0; j < bricks; j++) {
            b.box(gable, a + (j + 0.5) * width / bricks, yardY + 0.056 + row * 0.095, 0.09,
              width / bricks - 0.012, 0.078, 0.043, ['#8d7161', '#9b8272', '#897365', '#a38a76'][(row + j) % 4]);
          }
        }
        b.glassPane(gable, mid(a, b1), mid(sill, eave), 0, width - 0.023, eave - sill, glass);
        const bays = Math.ceil(width / 0.79);
        for (let j = 1; j < bays; j++) b.box(gable, a + j * width / bays, mid(sill, eave), 0, 0.035, eave - sill, 0.048, steel);
        b.box(gable, mid(a, b1), sill, 0, width, 0.053, 0.194, '#58615e');
        b.box(gable, mid(a, b1), 1.84, 0, width, 0.027, 0.044, steel);
      } else {
        b.box(gable, mid(a, b1), eave - 0.31, 0, width, 0.044, 0.062, steel);
        b.glassPane(gable, mid(a, b1), eave - 0.146, 0, width - 0.035, 0.27, glass);
      }
    }
    for (const x of edges) b.box(gable, x, mid(yardY - 0.016, eave - 0.035), 0,
      0.055, eave - 0.035 - yardY + 0.016, 0.061, steel);
    b.box(gable, 0, eave, 0, length, 0.07, 0.09, steel);
  }
  wall(center, n + 0.035, 0, r - l - 0.07, [-0.68, 0.64]);
  wall(center, s - 0.035, 0, r - l - 0.07, []);
  wall(l + 0.035, mid(n, s), -Math.PI / 2, s - n - 0.264, [-1.91, -0.61]);
  wall(r - 0.035, mid(n, s), Math.PI / 2, s - n - 0.264, []);
  for (const x of [l + 0.035, r - 0.035]) for (const z of [n + 0.062, s - 0.062]) {
    b.box(g, x, mid(yardY, eave), z, 0.105, eave - yardY, 0.158, steel);
  }

  const run = (r - l) / 2;
  const tilt = Math.atan2(ridge - eave, run);
  for (const d of [-1, 1]) {
    const x = center + d * run / 2;
    const pane = b.glassPane(g, x, mid(eave, ridge), mid(n, s), Math.hypot(run, ridge - eave), s - n,
      { ...glass, rx: -Math.PI / 2 });
    pane.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), -d * tilt);
    for (let i = 0; i <= 8; i++) {
      b.strut(g, [center + d * run, eave, n + i * (s - n) / 8], [center, ridge, n + i * (s - n) / 8], 0.024, steel);
    }
    // A transparent triangular end pane closes the gable without adding a horizontal seam.
    for (const z of [n + 0.033, s - 0.033]) {
      const shape = new THREE.Shape().moveTo(center, eave).lineTo(center + d * run, eave).lineTo(center, ridge).closePath();
      const geo = new THREE.ShapeGeometry(shape);
      owned.push(geo);
      const pane = new THREE.Mesh(geo, b.mat('#c4e0d8', { opacity: 0.13, depthWrite: false, side: THREE.DoubleSide }));
      pane.position.z = z;
      pane.renderOrder = 3;
      pane.userData.visitorNonSolid = true;
      g.add(pane);
    }
  }
  b.box(g, center, ridge, mid(n, s), 0.068, 0.065, s - n + 0.16, steel);
  for (let i = 0; i < 9; i++) {
    const z = n + (i + 0.5) * (s - n) / 9;
    b.cyl(g, center, ridge + 0.068, z, 0, 0.031, 0.110, steel);
  }

  for (const [x, z, length, offset] of [[l + 0.90, 13.20, 2.52, 0], [r - 0.90, 12.31, 3.74, 20]]) {
    for (const dz of [-length / 2 + 0.06, length / 2 - 0.06]) {
      for (const dx of [-0.33, 0.33]) b.box(g, x + dx, 1.008, z + dz, 0.050, 1.11, 0.060, cedarDark);
    }
    for (const [tier, y] of [0.83, 1.48].entries()) {
      b.box(g, x, y, z, 0.78, 0.052, length, cedar[tier]);
      const count = offset ? 11 : 8;
      for (let i = 0; i < count; i++) {
        greenhousePlant(b, g, x + (i % 2 ? 0.168 : -0.169), y + 0.027,
          z + (i / (count - 1) - 0.5) * (length - 0.27), offset + tier * count + i);
      }
    }
    for (const dz of [-length * 0.38, length * 0.38]) b.strut(g, [x, 2.75, z + dz], [x, 2.28, z + dz], 0.011, steel);
    b.box(g, x, 2.263, z, 0.106, 0.053, length * 0.90, steel);
    b.box(g, x, 2.231, z, 0.068, 0.021, length * 0.87, warm(b, '#ffd397', 1.68), { castShadow: false, receiveShadow: false });
    b.glowDecal(g, x, 1.524, z, 0.75, length, { horizontal: true, opacity: 0.32 });
  }
  const tomato = b.group(g, 'Trellised cherry tomatoes', center + 0.38, yardY, s - 0.53);
  b.rbox(tomato, 0, 0.245, 0, 2.39, 0.38, 0.47, 0.023, cedarDark);
  b.box(tomato, 0, 0.442, 0, 2.22, 0.028, 0.39, '#514136');
  vineTrellis(b, tomato, 0, 0.456, 0, 2.06, 1.49);
  const can = b.group(g, 'Copper watering can and folded potting-soil bag', r - 1.51, yardY + 0.06, s - 0.91);
  b.cyl(can, 0, 0.118, 0, 0.116, 0.122, 0.21, '#a87552');
  b.tube(can, [[-0.08, 0.074, 0], [-0.20, 0.113, 0], [-0.275, 0.206, 0], [-0.34, 0.252, 0]], 0.025, '#a87552');
  b.tube(can, [[0.10, 0.20, 0], [0.235, 0.26, 0], [0.236, 0.110, 0], [0.11, 0.089, 0]], 0.016, '#8f6348');
  b.rbox(can, -0.46, 0.11, -0.15, 0.29, 0.22, 0.36, 0.062, '#a7976c', { ry: -0.20 });
  b.sign(can, '培養土', -0.46, 0.15, 0.03, 0.16, 0.068, { bg: '#8d9269', color: '#fff0c7' });
}


function buildKitchenGarden(b, yard, textures, owned) {
  const zone = ZONES.gardenBeds;
  const g = section(b, yard, 'Four cedar kitchen-garden beds');
  const soil = b.mat('#ffffff', { map: textures.gardenSoil, roughness: 0.94 });
  const bedWidth = 2.29, bedDepth = 1.44;
  for (const [col, x] of [zone.minX + 1.21, zone.maxX - 1.21].entries()) {
    for (const [row, z] of [zone.minZ + 0.78, zone.maxZ - 0.78].entries()) {
      const l = x - bedWidth / 2, r = x + bedWidth / 2, n = z - bedDepth / 2, s = z + bedDepth / 2;
      const top = yardY + 0.34;
      blockRect(b, g, [l + 0.052, r - 0.052, n + 0.052, s - 0.052], yardY - 0.018, top - 0.057, '#504439');
      floorPlane(g, [l, r, n, s], top - 0.027, soil, owned);
      for (const sign of [-1, 1]) {
        b.rbox(g, x, mid(yardY, top), z + sign * bedDepth / 2, bedWidth + 0.07, 0.34, 0.097, 0.018, cedar[2 + col]);
        b.rbox(g, x + sign * bedWidth / 2, mid(yardY, top), z, 0.097, 0.34, bedDepth - 0.106, 0.018, cedar[2 + row]);
        for (const dz of [-1, 1]) {
          b.box(g, x + sign * bedWidth / 2, top - 0.09, z + dz * bedDepth / 2, 0.118, 0.15, 0.116, steel);
          b.cyl(g, x + sign * (bedWidth / 2 - 0.03), top + 0.003, z + dz * (bedDepth / 2 - 0.031), 0.011, 0.011, 0.009, brass);
        }
      }
      if (row === 1) vineTrellis(b, g, x, top, z + 0.12, 1.87, 1.11, col === 1);
      for (let i = 0; i < 18; i++) {
        const px = x - 0.91 + i % 6 * 0.36;
        const pz = z - 0.50 + Math.floor(i / 6) * (row ? 0.15 : 0.49);
        if (col === 0 && row === 0 && i < 12) {
          for (let leaf = 0; leaf < 8; leaf++) {
            const a = leaf * 2.4;
            const r = 0.036 + leaf * 0.013;
            const obj = b.orb(g, px + Math.cos(a) * r, top + 0.155 - leaf * 0.009, pz + Math.sin(a) * r,
              0.137, 0.059, 0.095, ['#759263', '#9eaa68', '#5f7c4d'][leaf % 3], { lowPoly: true, nonSolid: true });
            obj.rotation.set(0.29, a, 0.39);
          }
        } else {
          if (row === 0) b.orb(g, px, top - 0.003, pz, 0.040, 0.024, 0.042, '#bf7b46', { lowPoly: true, nonSolid: true });
          branchPlant(b, g, px, top - 0.027, pz, 0.17 + (i % 4) * 0.023, i,
            ['#638053', '#738d50', '#7f985b'], null, 4);
        }
      }
    }
  }
  for (const x of [zone.minX + 0.22, zone.maxX - 0.22]) {
    for (const z of [zone.minZ + 0.12, zone.maxZ - 0.13]) {
      b.cyl(g, x, yardY + 0.17, z, 0.044, 0.057, 0.348, brass);
      b.cyl(g, x, yardY + 0.326, z, 0.063, 0.065, 0.05, warm(b, '#ffc485', 1.65));
      b.cyl(g, x, yardY + 0.363, z, 0.063, 0.069, 0.036, brass);
      b.glowDecal(g, x, yardY + 0.022, z, 0.86, 0.86, { horizontal: true, opacity: 0.26 });
    }
  }
}

function bicycle(b, parent, owned, x, z, angle, color) {
  const g = b.group(parent, 'Mamachari step-through bicycle', x, yardY + 0.047, z, angle);
  const rear = -0.58, front = 0.60, radius = 0.318;
  for (const px of [rear, front]) {
    ring(b, g, owned, px, 0.34, 0, radius, 0.024, '#2e3235');
    ring(b, g, owned, px, 0.34, 0, radius - 0.025, 0.010, '#b2b6b1');
    b.cyl(g, px, 0.34, 0, 0.040, 0.040, 0.125, '#8e9a9e', { rx: Math.PI / 2 });
    for (let i = 0; i < 16; i++) {
      const t = i * Math.PI / 8;
      b.strut(g, [px, 0.34, (i % 2 ? 1 : -1) * 0.050],
        [px + Math.cos(t) * (radius - 0.033), 0.34 + Math.sin(t) * (radius - 0.033), 0], 0.0028, '#a6ada9');
    }
    b.tube(g, Array.from({ length: 7 }, (_, i) => {
      const a = (0.15 + i * 0.12) * Math.PI;
      return [px + Math.cos(a) * 0.353, 0.34 + Math.sin(a) * 0.353, 0];
    }), 0.021, color, { tubularSegments: 14 });
  }
  const crank = [-0.11, 0.34, 0], saddle = [-0.30, 0.87, 0], head = [0.43, 0.85, 0];
  for (const [a, c] of [[crank, saddle], [saddle, [rear, 0.34, 0]], [[rear, 0.34, 0], crank], [[0.51, 0.60, 0], head]]) {
    b.strut(g, a, c, 0.026, color);
  }
  b.tube(g, [crank, [0.11, 0.41, 0], [0.33, 0.56, 0], head], 0.028, color);
  for (const dz of [-0.068, 0.068]) {
    b.strut(g, [0.45, 0.76, dz * 0.6], [front, 0.34, dz], 0.014, color);
    b.strut(g, [rear, 0.34, dz], [rear + 0.02, 0.725, dz], 0.009, '#a1acac');
  }
  b.strut(g, head, [0.38, 1.06, 0], 0.019, '#aab4b2');
  b.tube(g, [[0.23, 1.061, -0.22], [0.38, 1.10, -0.10], [0.39, 1.07, 0], [0.38, 1.10, 0.10], [0.23, 1.061, 0.22]], 0.014, '#a5acad');
  for (const dz of [-0.21, 0.21]) b.strut(g, [0.19, 1.055, dz], [0.27, 1.07, dz * 0.91], 0.024, '#353537');
  b.rbox(g, -0.31, 0.921, 0, 0.235, 0.064, 0.146, 0.034, '#674b3e');
  ring(b, g, owned, -0.11, 0.34, 0.069, 0.116, 0.015, '#343c3f');
  b.box(g, -0.36, 0.366, 0.059, 0.49, 0.076, 0.048, color);
  for (const d of [-1, 1]) {
    b.strut(g, [-0.11, 0.34, d * 0.084], [-0.20, 0.34 + d * 0.11, d * 0.107], 0.010, '#acb4b1');
    b.box(g, -0.20, 0.34 + d * 0.11, d * 0.145, 0.068, 0.028, 0.09, '#343c3f');
  }
  for (const dz of [-0.115, -0.056, 0, 0.056, 0.115]) b.strut(g, [-0.85, 0.729, dz], [-0.35, 0.729, dz], 0.010, '#a1acac');
  b.box(g, -0.88, 0.699, 0, 0.032, 0.042, 0.092, '#a44542');
  for (const dz of [-0.153, 0.153]) {
    for (let i = 0; i < 8; i++) b.strut(g, [0.47 + i * 0.047, 0.791, dz * 0.85], [0.44 + i * 0.052, 1.016, dz], 0.0045, steel);
    for (const y of [0.806, 0.872, 0.94, 1.016]) b.strut(g, [0.43, y, dz], [0.83, y, dz], 0.006, steel);
  }
  for (const px of [0.43, 0.83]) for (let i = 0; i < 6; i++) {
    const z = (i - 2.5) * 0.060;
    b.strut(g, [px, 0.796, z * 0.81], [px, 1.016, z], 0.0045, steel);
  }
  for (const y of [0.807, 0.882, 0.946, 1.016]) for (const px of [0.43, 0.83]) {
    b.strut(g, [px, y, -0.153], [px, y, 0.153], 0.006, steel);
  }
  b.box(g, 0.635, 0.794, 0, 0.39, 0.015, 0.278, steel);
  b.cyl(g, 0.807, 0.742, 0, 0.043, 0.043, 0.047, '#d8d4bc', { rz: Math.PI / 2 });
}

function buildBikeShelter(b, yard, owned) {
  const { minX: l, maxX: r, minZ: n, maxZ: s } = ZONES.bikeShelter;
  const g = section(b, yard, 'Ribbed polycarbonate bicycle pavilion');
  const center = mid(l, r), zc = mid(n, s);
  blockRect(b, g, [l, r, n, s], yardY - 0.016, yardY + 0.046, '#788284');
  for (const x of [l + 0.15, r - 0.15]) {
    for (const z of [n + 0.13, s - 0.13]) {
      b.box(g, x, 1.395, z, 0.05, 1.92, 0.09, steel);
      for (const d of [-1, 1]) b.box(g, x + d * 0.032, 1.395, z, 0.020, 1.926, 0.118, steel);
      b.box(g, x, yardY + 0.055, z, 0.19, 0.064, 0.19, '#a1a6a0');
    }
    b.box(g, x, 2.33, zc, 0.11, 0.09, s - n, steel);
  }
  const archY = x => 2.35 + 0.20 * (1 - Math.pow((x - center) / ((r - l) / 2), 2));
  for (let j = 0; j <= 20; j++) {
    const z = n + 0.025 + (s - n - 0.05) * j / 20;
    const points = Array.from({ length: 9 }, (_, i) => {
      const x = l + 0.018 + (r - l - 0.036) * i / 8;
      return [x, archY(x), z];
    });
    b.tube(g, points, j % 5 === 0 ? 0.025 : 0.009, j % 5 === 0 ? steel : '#81989c',
      { tubularSegments: 12, radialSegments: 5 });
  }
  for (let i = 0; i < 12; i++) {
    const x1 = l + (r - l) * i / 12, x2 = l + (r - l) * (i + 1) / 12;
    const pane = b.glassPane(g, mid(x1, x2), mid(archY(x1), archY(x2)) + 0.039, zc,
      Math.hypot(x2 - x1, archY(x2) - archY(x1)) - 0.004, s - n,
      { rx: -Math.PI / 2, opacity: 0.24, color: '#bbd1d0' });
    pane.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), Math.atan2(archY(x2) - archY(x1), x2 - x1));
  }
  b.sign(g, '駐輪場 · 01-03', center, 2.273, n + 0.030, 1.45, 0.26,
    { ry: Math.PI, bg: '#304b52', border: '#ba9d6e', glow: { day: 0.13, night: 1.16 } });
  b.box(g, center, 2.189, zc, 2.61, 0.035, 0.06, warm(b), { castShadow: false, receiveShadow: false });
  b.glowDecal(g, center, yardY + 0.065, zc, 3.75, 2.75, { horizontal: true, opacity: 0.30 });
  for (const [i, x] of [center - 1.12, center, center + 1.12].entries()) {
    bicycle(b, g, owned, x, zc + (i - 1) * 0.14, Math.PI / 2 + (i - 1) * 0.08, ['#47767c', '#ae6754', '#82875f'][i]);
    b.rbox(g, x, yardY + 0.081, n + 0.81, 0.29, 0.106, 0.15, 0.016, '#a6a9a2');
    b.strut(g, [x - 0.15, yardY + 0.055, n + 0.92], [x - 0.15, yardY + 0.28, n + 0.93], 0.022, steel);
  }
}

function buildGardenEdges(b, yard) {
  const g = section(b, yard, 'Stone garden boundary and iron pickets');
  // Stop the canal rails at the bridge bollards' outside faces.
  const bollardReach = 0.12 + 0.21 + 0.02;
  const westBollard = ZONES.bridge.minX - bollardReach;
  const eastBollard = ZONES.bridge.maxX + bollardReach;
  const segments = [
    [[-16.8, 4.22], [westBollard, 4.22]], [[eastBollard, 4.22], [5.45, 4.22]], [[7.75, 4.22], [16.8, 4.22]],
    [[-16.7, 4.35], [-16.7, 16.32]], [[-16.8, 16.45], [16.8, 16.45]], [[16.7, 4.35], [16.7, 16.32]],
  ];
  for (const [[ax, az], [bx, bz]] of segments) {
    const length = Math.hypot(bx - ax, bz - az);
    const line = b.group(g, 'Iron-and-stone rail section', mid(ax, bx), yardY, mid(az, bz), Math.atan2(az - bz, bx - ax));
    const canal = az === 4.22;
    const count = Math.ceil(length / 0.43);
    for (let i = 0; i < count; i++) b.box(line, (i + 0.5) * length / count - length / 2, 0.045, canal ? -0.035 : 0,
      length / count - 0.012, 0.09, canal ? 0.146 : 0.22, granite[i % 4]);
    for (const h of [0.225, 0.55]) b.box(line, 0, h, 0, length, 0.031, 0.039, steel);
    const span = length - 0.05;
    const uprights = Math.ceil(span / 0.184);
    for (let i = 0; i <= uprights; i++) {
      const x = (i / uprights - 0.5) * span;
      b.box(line, x, 0.352, 0, 0.020, 0.524, 0.027, steel);
      b.cyl(line, x, 0.634, 0, 0, 0.023, 0.039, steel, { segments: 4 });
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = -15.10 + Math.sin(i * 1.1) * 0.63;
    const z = 7.08 + i * 0.51;
    b.orb(g, x, yardY + 0.016, z, 0.24, 0.073, 0.19, ['#65734b', '#6f7851', '#596949'][i % 3], { lowPoly: true, nonSolid: true });
    if (i % 2 === 0) branchPlant(b, g, x, yardY + 0.033, z, 0.22, i, ['#5c744d', '#718659'], null, 4);
  }
}

export function buildHomeDistrict({ textures, glow }) {
  const builder = createBuilder({ glow, glowTexture: textures.softGlowSprite });
  const root = builder.group(null, 'District · Rainshore Hero House and Sanctuary');
  const homeShell = { roof: [], floor2: [], walls: [] };
  const owned = [];
  const animatedParts = [];
  const floor1Group = section(builder, root, 'Rainshore House · First floor');
  const floor2Group = section(builder, root, 'Rainshore House · Second floor and terrace');
  const yard = section(builder, root, 'Rainshore House · South sanctuary yard');
  homeShell.floor2.push(floor2Group);

  buildFloors(builder, floor1Group, floor2Group, textures, owned);
  buildExterior(builder, floor1Group, floor2Group, homeShell, owned);
  buildPartitions(builder, floor1Group, floor2Group);
  buildRoof(builder, root, homeShell, owned);
  buildEngawa(builder, root);
  buildPergola(builder, floor2Group);
  buildOnsen(builder, yard, textures, owned, animatedParts);
  buildGreenhouse(builder, yard, textures, owned);
  buildKitchenGarden(builder, yard, textures, owned);
  buildBikeShelter(builder, yard, owned);
  buildGardenEdges(builder, yard);
  const interiors = buildHomeInteriors({ builder, textures, glow, floor1Group, floor2Group, homeShell });
  animatedParts.push(...interiors.animatedParts);
  builder.autoMerge(root);

  const pointLights = [...interiors.pointLights];
  function light(parent, position, color, baseIntensity, distance, indoor) {
    const object = new THREE.PointLight(color, baseIntensity, distance, 2);
    object.position.set(...position);
    parent.add(object);
    pointLights.push({ light: object, baseIntensity, indoor });
  }
  light(floor1Group, [-6.0, 2.85, 8.2], '#ffcb8e', 3.4, 12.0, true);
  light(floor1Group, [-6.2, 2.80, 12.2], '#ffc888', 2.6, 10.5, true);
  light(floor2Group, [-8.0, 5.85, 10.6], '#ffca8c', 3.2, 11.5, true);
  light(yard, [5.2, 1.45, 12.2], '#ffb96c', 2.1, 10.0, false);

  const decals = builder.collectGlowDecals(root);
  return {
    root,
    homeShell,
    pointLights,
    update(elapsed, state = {}) {
      const gain = THREE.MathUtils.clamp(state.glowFactor ?? 0, 0, 1);
      for (const { mat, baseOpacity } of decals) mat.opacity = baseOpacity * (0.12 + 0.88 * gain);
      for (const animate of animatedParts) animate(elapsed, state);
    },
    dispose() {
      root.removeFromParent();
      root.clear();
      builder.dispose();
      for (const resource of owned) resource.dispose();
      owned.length = 0;
      animatedParts.length = 0;
      decals.length = 0;
    },
  };
}
