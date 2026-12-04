
import * as THREE from 'three';
import { BOUNDS, HOME_BEDROOM_Z } from './config.mjs';

const oak = '#b78d63';
const birch = '#c9a983';
const cedar = '#a9805f';
const walnut = '#583d32';
const dark = '#373737';
const brass = '#b99561';
const cream = '#ece1c9';
const teal = '#1e5a63';
const china = '#e9e5d6';
const sage = '#8c9880';
const chrome = '#aebec0';
const steel = '#4a5359';
const bookColors = ['#9b5147', '#a98760', '#546e69', '#3b5062', '#c7b795', '#7b8463', '#777188', '#bd865e', '#4d494c'];

function light(b, color = '#ffd09b', night = 1.40) {
  return b.mat('#fff2d6', { emissive: color, intensity: night, glow: { day: 0.16, night } });
}

function imageMaterial(b, map) {
  return b.mat('#ffffff', { map, roughness: 0.78 });
}

function art(b, parent, x, y, z, w, h, map, angle = 0, border = true) {
  const frame = b.group(parent, 'Framed artwork', x, y, z, angle);
  frame.userData.visitorNonSolid = true;
  if (border) {
    b.rbox(frame, 0, 0, 0, w + 0.082, h + 0.082, 0.042, 0.008, walnut);
    b.box(frame, 0, 0, 0.029, w + 0.044, h + 0.044, 0.020, cream);
  }
  b.box(frame, 0, 0, border ? 0.052 : 0.030, w, h, border ? 0.010 : 0.003,
    imageMaterial(b, map), { castShadow: false, nonSolid: true });
}

function led(b, g, x, y, z, width, depth, opacity = 0.27) {
  b.box(g, x, y, z, width, 0.025, depth + 0.028, walnut);
  b.box(g, x, y - 0.016, z, width - 0.022, 0.010, depth, light(b), { castShadow: false, receiveShadow: false });
  b.glowDecal(g, x, y - 0.040, z, width * 1.1, depth * 6, { horizontal: true, opacity });
}

function table(b, g, w, d, top, topColor = oak, legColor = walnut) {
  b.rbox(g, 0, top - 0.031, 0, w, 0.062, d, 0.025, topColor);
  const legZ = d / 2 - Math.min(0.12, d * 0.27);
  for (const x of [-w / 2 + 0.12, w / 2 - 0.12]) for (const z of [-legZ, legZ]) {
    b.strut(g, [x * 1.10, 0.03, z * 1.11], [x, top - 0.045, z], top > 0.65 ? 0.034 : 0.024, legColor);
  }
}

function chair(b, parent, x, z, angle, seat = teal) {
  const g = b.group(parent, 'Curved-back timber chair', x, 0, z, angle);
  g.userData.visitorNonSolid = true;
  for (const dx of [-0.186, 0.186]) {
    b.strut(g, [dx * 1.20, 0.025, 0.187], [dx, 0.43, 0.151], 0.025, oak);
    b.tube(g, [[dx * 1.15, 0.022, -0.19], [dx, 0.42, -0.154],
      [dx * 1.06, 0.68, -0.213], [dx * 1.14, 0.865, -0.234]], 0.025, oak);
  }
  b.rbox(g, 0, 0.405, 0.0, 0.438, 0.062, 0.427, 0.014, oak);
  b.rbox(g, 0, 0.447, 0.010, 0.423, 0.078, 0.39, 0.035, seat);
  b.tube(g, [[-0.218, 0.843, -0.208], [-0.13, 0.852, -0.241], [0, 0.862, -0.257],
    [0.13, 0.852, -0.241], [0.218, 0.843, -0.208]], 0.047, oak);
  b.rbox(g, 0, 0.774, -0.237, 0.398, 0.181, 0.078, 0.036, cream, { rx: -0.12 });
  return g;
}

function books(b, g, count, x, y, z, width, seed = 0, maxHeight = 0.29) {
  const pitch = width / count;
  for (let i = 0; i < count; i++) {
    const px = x + (i + 0.5) * pitch;
    const h = maxHeight * (0.56 + ((i * 7 + seed * 3) % 13) * 0.033);
    const bw = pitch * (0.70 + (i * 5 % 7) * 0.039);
    const cover = bookColors[(i * 5 + seed) % bookColors.length];
    const coverWidth = bw * 0.12;
    b.box(g, px, y + h / 2, z + 0.0735, bw, h, 0.016, cover);
    for (const side of [-1, 1]) {
      b.box(g, px + side * (bw - coverWidth) / 2, y + h / 2, z - 0.008,
        coverWidth, h, 0.147, cover);
    }
    b.box(g, px, y + h / 2, z - 0.013, bw * 0.76, h - 0.016, 0.130, '#d5cbb2');
    for (const band of [0.14, 0.78]) {
      b.box(g, px, y + band * h, z + 0.083, bw * 0.72, 0.006, 0.003, i % 3 ? '#c4ad80' : cream);
    }
    if (i % 3 === 1) b.box(g, px, y + h * 0.52, z + 0.083, bw * 0.33, 0.047, 0.004, '#d8c8a7');
  }
}

function shelf(b, g, width, height, depth, count) {
  for (const x of [-width / 2, width / 2]) b.box(g, x, height / 2, 0, 0.05, height, depth, cedar);
  const innerWidth = width - 0.05;
  b.box(g, 0, height / 2, -depth / 2 + 0.016, innerWidth, height - 0.008, 0.032, walnut);
  for (let i = 0; i <= count; i++) {
    b.box(g, 0, 0.020 + (height - 0.040) * i / count, 0.016, innerWidth, 0.040, depth - 0.032, birch);
  }
}

function bowl(b, g, x, y, z, r, color = china, filling = null) {
  b.cyl(g, x, y + r * 0.43, z, r, r * 0.55, r * 0.78, color, { openEnded: true, side: THREE.DoubleSide, segments: 16 });
  b.cyl(g, x, y + r * 0.12, z, r * 0.54, r * 0.52, r * 0.20, color, { segments: 16 });
  if (filling) b.cyl(g, x, y + r * 0.66, z, r * 0.87, r * 0.82, 0.009, filling, { segments: 16 });
}

function mug(b, g, x, y, z, color = '#aab4a1') {
  bowl(b, g, x, y, z, 0.046, color, '#73614a');
  b.tube(g, [[x + 0.036, y + 0.032, z], [x + 0.067, y + 0.032, z],
    [x + 0.068, y + 0.014, z], [x + 0.033, y + 0.011, z]], 0.006, color);
}

function paperBook(b, g, x, y, z, angle = 0, closed = false) {
  const book = b.group(g, closed ? 'Hardcover monograph' : 'Open sketchbook', x, y, z, angle);
  b.rbox(book, 0, 0.008, 0, 0.294, 0.015, 0.195, 0.005, '#596a6a');
  for (const d of [-1, 1]) {
    b.box(book, d * 0.071, 0.018, 0, 0.129, 0.012, 0.184, cream, { rz: d * -0.045 });
    for (let line = 0; line < 6 && !closed; line++) {
      b.box(book, d * 0.071, 0.024, -0.054 + line * 0.016, 0.092 - (line % 3) * 0.009, 0.001, 0.0015, '#9c9d91');
    }
  }
  if (closed) b.box(book, 0, 0.027, 0, 0.29, 0.007, 0.191, '#8b6250');
  else b.box(book, 0, 0.022, 0, 0.003, 0.003, 0.181, '#c3aa8a');
}

function berryVase(b, g, x, y, z, { color = '#657d78', fruit = '#eee9d8', size = 1 } = {}) {
  const vase = b.group(g, 'Glazed vase with branching berry stems', x, y, z);
  vase.userData.visitorNonSolid = true;
  vase.scale.setScalar(size);
  b.orb(vase, 0, 0.095, 0, 0.076, 0.088, 0.075, color);
  b.cyl(vase, 0, 0.172, 0, 0.038, 0.045, 0.066, color);
  b.cyl(vase, 0, 0.207, 0, 0.046, 0.045, 0.021, color, { openEnded: true, side: THREE.DoubleSide });
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4;
    const xx = Math.cos(a) * (0.076 + i * 0.021), zz = Math.sin(a) * (0.074 + i * 0.018);
    const yy = 0.37 + (i * 3 % 7) * 0.030;
    b.tube(vase, [[0, 0.193, 0], [xx * 0.23, 0.275, zz * 0.23], [xx * 0.75, yy - 0.047, zz * 0.75], [xx, yy, zz]], 0.0035, '#6d5947');
    for (let j = 0; j < 4; j++) {
      const dx = Math.cos(j * 2.4 + a) * (0.025 + j * 0.004);
      const dz = Math.sin(j * 2.4 + a) * (0.025 + j * 0.004);
      b.strut(vase, [xx * 0.70, yy - 0.051, zz * 0.70], [xx + dx, yy - j * 0.019, zz + dz], 0.0025, '#7f6b56');
      b.orb(vase, xx + dx, yy - j * 0.019, zz + dz, 0.014, 0.013, 0.012, fruit);
    }
  }
}

function basket(b, g, x, y, z, r, h, textile = false) {
  b.cyl(g, x, y + h / 2, z, r, r * 0.79, h, '#9c825e', { openEnded: true, side: THREE.DoubleSide, segments: 18 });
  b.cyl(g, x, y + 0.016, z, r * 0.82, r * 0.78, 0.032, '#8f7656');
  for (let i = 0; i < 7; i++) {
    const f = (i + 0.5) / 7;
    b.cyl(g, x, y + h * f, z, r * (0.81 + f * 0.21), r * (0.81 + f * 0.21), h * 0.045,
      i % 2 ? '#c0a37a' : '#a98e64', { openEnded: true, side: THREE.DoubleSide, segments: 18 });
  }
  if (textile) b.rbox(g, x, y + h * 0.91, z, 1.6 * r, 0.095, 1.4 * r, 0.038, cream);
}

function foliage(b, g, x, y, z, height, type = 'fig') {
  const p = b.group(g, 'Potted ' + type, x, y, z);
  p.userData.visitorNonSolid = true;
  const r = height * (type === 'fig' ? 0.14 : 0.17);
  if (type === 'fig') basket(b, p, 0, 0, 0, r, r * 1.45);
  else b.cyl(p, 0, r * 0.59, 0, r, r * 0.74, r * 1.18, '#7b8b7d');
  b.cyl(p, 0, r * 1.35, 0, r * 0.82, r * 0.82, 0.019, '#5a493d');
  if (type === 'ivy' || type === 'pothos') {
    for (let i = 0; i < 4; i++) {
      const dz = (i - 1.5) * 0.032;
      b.tube(p, [[0, r, 0], [0.08, r * 1.9, dz], [0.19, r, dz * 2], [0.24, -height * 0.71, dz * 2.8]], 0.006, '#677954');
      for (let j = 0; j < 7; j++) {
        const lf = b.orb(p, 0.066 + j * 0.028, r * 1.38 - j * height * 0.11, dz * 1.9 + Math.sin(j * 2.4) * 0.043,
          0.053, 0.017, 0.039, ['#647c4d', '#6b8a54', '#8d9b64'][(j + i) % 3], { lowPoly: true });
        lf.rotation.z = j * 0.59;
      }
    }
    return;
  }
  for (let i = 0; i < 13; i++) {
    const a = i * 2.39996;
    const d = height * (type === 'fig' ? 0.19 : 0.12) * (0.6 + (i % 4) * 0.16);
    const lx = Math.cos(a) * d, lz = Math.sin(a) * d;
    const h = height * (0.43 + (i * 7 % 13) * 0.040);
    b.strut(p, [0, type === 'fig' ? h * 0.54 : r, 0], [lx, h, lz], height * 0.008, '#655845');
    const leaf = b.orb(p, lx, h, lz, height * 0.104,
      height * (type === 'fig' ? 0.029 : 0.212), height * (type === 'fig' ? 0.145 : 0.024),
      ['#527a58', '#436348', '#6b8956', '#7f935f'][i % 4], { lowPoly: true });
    leaf.rotation.set(0.2 + i * 0.11, a, i % 2 ? -0.39 : 0.41);
  }
}

function brassTaskLamp(b, g, x, y, z, angle = 0) {
  const lamp = b.group(g, 'Articulated brass task lamp', x, y, z, angle);
  b.cyl(lamp, 0, 0.022, 0, 0.085, 0.093, 0.039, walnut);
  b.cyl(lamp, 0, 0.048, 0, 0.049, 0.054, 0.024, brass);
  for (const d of [-1, 1]) {
    const dx = d * 0.012;
    b.strut(lamp, [dx, 0.051, 0], [dx + 0.066, 0.302, -0.09], 0.011, brass);
    b.strut(lamp, [dx + 0.066, 0.302, -0.09], [dx + 0.252, 0.382, 0.024], 0.010, brass);
  }
  b.cyl(lamp, 0.066, 0.302, -0.090, 0.022, 0.022, 0.043, walnut, { rz: Math.PI / 2 });
  b.cyl(lamp, 0.263, 0.354, 0.049, 0.040, 0.079, 0.081, brass, { rx: 0.26 });
  b.cyl(lamp, 0.263, 0.318, 0.039, 0.062, 0.067, 0.012, light(b), { rx: 0.26, castShadow: false });
  b.glowDecal(lamp, 0.263, 0.020, 0.06, 0.54, 0.44, { horizontal: true, opacity: 0.34 });
}


function buildUnderStairBookcase(b, g, t) {
  const north = 9.68, south = 10.50;
  const bays = [
    { west: -9.55, east: -8.93, height: 1.14, rows: 3 },
    { west: -8.93, east: -8.28, height: 1.56, rows: 4 },
    { west: -8.28, east: -7.62, height: 2.23, rows: 5 },
  ];
  for (const [i, { west, east, height, rows }] of bays.entries()) {
    const depth = south - north;
    const bay = b.group(g, 'Stepped under-stair cedar bookcase', (west + east) / 2, 0, (north + south) / 2, Math.PI);
    const width = east - west - 0.050;
    shelf(b, bay, width, height, depth - i * 0.004, rows);
    const pitch = (height - 0.040) / rows;
    const contentsZ = depth / 2 - 0.13;
    for (let row = 0; row < rows - 1; row++) {
      books(b, bay, 8, -width / 2 + 0.042, 0.04 + row * pitch, contentsZ, width - 0.084, i * 3 + row);
    }
    const displayY = 0.040 + (rows - 1) * pitch;
    if (i === 0) {
      bowl(b, bay, -0.13, displayY, contentsZ, 0.096, '#a6a796');
      bowl(b, bay, 0.095, displayY, contentsZ + 0.012, 0.070);
    } else {
      const sleeve = b.group(bay, 'Upright vinyl sleeve', -0.077, displayY + 0.159, contentsZ, 0.04 - i * 0.04);
      b.box(sleeve, 0, 0, 0.016, 0.31, 0.31, 0.014, walnut);
      art(b, sleeve, 0, 0, 0, 0.302, 0.302, t.recordSleeves[i - 1], 0, false);
      b.box(bay, -0.077, displayY + 0.015, contentsZ + 0.061, 0.35, 0.026, 0.042, oak);
      if (i === 2) foliage(b, bay, 0.117, displayY, contentsZ - 0.027, 0.37, 'pothos');
    }
  }
}

function buildLiving(b, g, t, animatedParts) {
  const sofa = b.group(g, 'Sculpted zelkova three-seat sofa', -10.45, 0, 7.36, Math.PI / 2);
  sofa.scale.x = 0.82;
  b.rbox(sofa, 0, 0.259, 0, 2.29, 0.17, 0.79, 0.041, oak);
  for (const x of [-1.12, 1.12]) {
    for (const z of [-0.32, 0.31]) b.strut(sofa, [x * 1.035, 0.016, z * 1.07], [x, 0.45, z], 0.041, walnut);
    b.tube(sofa, [[x, 0.61, -0.37], [x, 0.644, -0.23], [x, 0.621, 0.20], [x, 0.548, 0.38]], 0.050, oak);
  }
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.702;
    b.rbox(sofa, x, 0.386, 0.034, 0.685, 0.164, 0.674, 0.075, '#8a9489');
    b.rbox(sofa, x, 0.635, -0.282, 0.679, 0.413, 0.166, 0.075, '#929d8f', { rx: -0.19 });
    b.rbox(sofa, x + (i - 1) * 0.085, 0.553, -0.096, 0.313, 0.29, 0.125, 0.061,
      ['#a9634f', cream, '#ba965a'][i], { rx: -0.24, rz: (i - 1) * -0.21 });
  }
  b.rbox(sofa, 1.00, 0.662, 0.05, 0.31, 0.040, 0.46, 0.012, '#bdb3a2');
  b.rbox(sofa, 1.122, 0.53, 0.07, 0.051, 0.27, 0.43, 0.016, '#c3b9a8', { rz: -0.17 });
  for (let i = 0; i < 15; i++) b.box(sofa, 1.136, 0.401, -0.128 + i * 0.027, 0.010, 0.061, 0.009, '#ddd0af');

  const kotatsu = b.group(g, 'Inlaid sunken kotatsu and tea service', -8.0, -0.06, 8.10);
  kotatsu.scale.z = 0.66;
  const quilt = b.mat('#ffffff', { map: t.kotatsuQuiltMap, roughness: 0.91 });
  for (const x of [-0.43, 0.43]) for (const z of [-0.36, 0.36]) {
    b.box(kotatsu, x, 0.189, z, 0.075, 0.368, 0.074, walnut);
  }
  b.rbox(kotatsu, 0, 0.27, 0, 1.52, 0.25, 1.29, 0.112, quilt);
  for (const side of [-1, 1]) {
    b.rbox(kotatsu, side * 0.645, 0.192, 0, 0.178, 0.31, 1.18, 0.078, quilt, { rz: side * 0.30 });
    b.rbox(kotatsu, 0, 0.201, side * 0.55, 1.31, 0.28, 0.19, 0.077, quilt, { rx: -side * 0.27 });
  }
  b.rbox(kotatsu, 0, 0.403, 0, 1.19, 0.062, 0.91, 0.022, walnut);
  for (const [x, z, color] of [[-0.68, -1.16, '#9a7568'], [0.68, -1.16, '#a99261'], [-0.68, 0.33, sage]]) {
    b.rbox(kotatsu, x, 0.079, z, 0.46, 0.146, 0.46, 0.066, color, { ry: x * 0.32 });
    b.cyl(kotatsu, x, 0.149, z, 0.019, 0.019, 0.008, walnut);
  }
  b.orb(kotatsu, -0.247, 0.503, -0.145, 0.087, 0.063, 0.075, '#414942');
  b.cyl(kotatsu, -0.247, 0.562, -0.145, 0.054, 0.064, 0.018, '#54594b');
  b.orb(kotatsu, -0.247, 0.580, -0.145, 0.016, 0.013, 0.014, dark);
  b.tube(kotatsu, [[-0.317, 0.527, -0.145], [-0.308, 0.625, -0.145], [-0.247, 0.654, -0.145],
    [-0.18, 0.613, -0.145], [-0.176, 0.528, -0.145]], 0.009, dark);
  b.strut(kotatsu, [-0.252, 0.502, -0.204], [-0.258, 0.562, -0.270], 0.021, '#414942');
  for (const [x, z] of [[-0.38, 0.17], [-0.07, -0.24]]) {
    b.cyl(kotatsu, x, 0.441, z, 0.071, 0.071, 0.012, oak);
    bowl(b, kotatsu, x, 0.447, z, 0.048, '#99a088', '#7d8a52');
  }
  basket(b, kotatsu, 0.27, 0.439, -0.17, 0.121, 0.067);
  for (let i = 0; i < 5; i++) {
    const a = i * 2.39996;
    const x = 0.27 + Math.cos(a) * 0.059, z = -0.17 + Math.sin(a) * 0.054;
    b.orb(kotatsu, x, 0.506 + i % 2 * 0.015, z, 0.039, 0.032, 0.037, ['#cd7738', '#de8735', '#d58746'][i % 3]);
    b.orb(kotatsu, x, 0.539 + i % 2 * 0.015, z, 0.013, 0.004, 0.006, '#616f48');
  }
  paperBook(b, kotatsu, 0.27, 0.439, 0.198, -0.17);

  const media = b.group(g, 'Slatted birch media credenza', -8.20, 0, 6.38);
  b.rbox(media, 0, 0.286, 0, 3.58, 0.37, 0.49, 0.026, birch);
  b.box(media, 0, 0.284, 0.254, 3.48, 0.26, 0.018, walnut);
  for (let i = 0; i < 65; i++) b.box(media, -1.68 + i * 0.0525, 0.284, 0.271, 0.029, 0.251, 0.019, i % 3 ? cedar : oak);
  for (const x of [-1.59, 1.59]) for (const z of [-0.15, 0.15]) b.box(media, x, 0.061, z, 0.10, 0.125, 0.10, walnut);
  for (const x of [-0.78, 0.99]) {
    b.rbox(media, x, 0.590, -0.016, 0.20, 0.23, 0.17, 0.015, walnut);
    b.box(media, x, 0.591, 0.077, 0.18, 0.208, 0.018, dark);
    for (const [y, r] of [[0.55, 0.058], [0.657, 0.029]]) {
      b.cyl(media, x, y, 0.092, r, r, 0.017, '#53565a', { rx: Math.PI / 2 });
      b.cyl(media, x, y, 0.103, r * 0.40, r * 0.40, 0.011, '#24292d', { rx: Math.PI / 2 });
    }
  }
  b.rbox(media, -1.28, 0.511, 0.015, 0.49, 0.073, 0.35, 0.018, oak);
  b.cyl(media, -1.36, 0.557, 0.015, 0.133, 0.133, 0.019, dark, { segments: 24 });
  b.cyl(media, -1.36, 0.569, 0.015, 0.042, 0.042, 0.005, '#bd7b53');
  b.tube(media, [[-1.08, 0.55, -0.084], [-1.07, 0.592, -0.060],
    [-1.13, 0.588, 0.04], [-1.19, 0.569, 0.070]], 0.0055, chrome);
  const tv = b.group(media, 'Low rainy-night television', 0.16, 0.685, 0.008);
  tv.rotation.x = -0.11;
  b.rbox(tv, 0, 0, 0, 0.87, 0.439, 0.049, 0.012, dark);
  const screen = b.mat('#ffffff', {
    map: t.tvScreenMap, emissiveMap: t.tvScreenMap, emissive: '#b2d1eb', intensity: 0.76,
    roughness: 0.41, glow: { day: 0.24, night: 0.94 },
  });
  b.box(tv, 0, 0, 0.031, 0.831, 0.405, 0.017, screen, { castShadow: false, receiveShadow: false });
  for (const x of [-0.29, 0.29]) b.box(media, x + 0.16, 0.485, 0.03, 0.045, 0.028, 0.135, dark);
  animatedParts.push((elapsed, { glowFactor = 0 } = {}) => {
    screen.emissiveIntensity = (0.24 + glowFactor * 0.70) * (0.964 + 0.036 * Math.sin(elapsed * 3.7));
  });
  b.glowDecal(media, 0.17, 0.489, 0.21, 0.97, 0.29, { horizontal: true, color: '#9ebfdd', opacity: 0.20 });
  berryVase(b, media, 1.46, 0.473, -0.035, { color: '#878779', size: 0.52 });

  buildUnderStairBookcase(b, g, t);

  b.cyl(g, -11.31, 0.034, 6.42, 0.164, 0.18, 0.067, walnut);
  b.cyl(g, -11.31, 0.725, 6.42, 0.020, 0.026, 1.36, brass);
  b.orb(g, -11.31, 1.43, 6.42, 0.105, 0.13, 0.105, light(b));
  b.cyl(g, -11.31, 1.48, 6.42, 0.174, 0.247, 0.344,
    b.mat('#e6d3ac', { opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }),
    { openEnded: true, segments: 24 });
  b.glowDecal(g, -11.648, 1.47, 6.54, 1.55, 1.67, { ry: Math.PI / 2, opacity: 0.37 });
  foliage(b, g, -6.11, 0, 6.43, 1.68);

  // Mount AC neatly above Study pocket doorway so stairwell clearance stays completely unobstructed
  b.rbox(g, -6.55, 2.40, 10.47, 0.96, 0.275, 0.198, 0.055, '#e5e0d4', { nonSolid: true });
  for (let i = 0; i < 6; i++) b.box(g, -6.55, 2.302 + i * 0.015, 10.365, 0.82, 0.006, 0.011, '#8a9290', { nonSolid: true });
  art(b, g, -10.78, 1.67, 10.500, 0.29, 0.45, t.artDiptychLeftMap, Math.PI);
  art(b, g, -10.38, 1.67, 10.500, 0.29, 0.45, t.artDiptychRightMap, Math.PI);
}

function buildWaterDispenser(b, g) {
  const water = b.group(g, 'Water dispenser with blue returnable jug', 0.91, 0, 8.06, -Math.PI / 2);
  b.rbox(water, 0, 0.443, 0, 0.258, 0.885, 0.281, 0.028, '#d6d9ce');
  b.rbox(water, 0, 0.582, 0.145, 0.192, 0.235, 0.023, 0.014, '#718484');
  b.box(water, 0, 0.488, 0.166, 0.19, 0.023, 0.062, dark);
  for (const x of [-0.044, 0.044]) b.rbox(water, x, 0.65, 0.171, 0.024, 0.047, 0.048, 0.007, x > 0 ? '#637f91' : '#9c6352');
  const bottle = b.mat('#a1c7d7', { opacity: 0.53, roughness: 0.26, depthWrite: false });
  b.rbox(water, 0, 1.041, 0, 0.235, 0.322, 0.232, 0.060, bottle);
  for (const y of [0.944, 1.032, 1.116]) b.cyl(water, 0, y, 0, 0.118, 0.118, 0.017, bottle);
  b.cyl(water, 0, 0.89, 0, 0.046, 0.046, 0.055, '#688f9a');
}

function mealTray(b, g, x, z, angle) {
  const tray = b.group(g, 'Obon tray with rice, miso, pickles and chopsticks', x, 0.738, z, angle);
  b.rbox(tray, 0, 0.011, 0, 0.366, 0.023, 0.280, 0.011, walnut);
  b.rbox(tray, 0, 0.023, 0, 0.344, 0.009, 0.260, 0.006, '#9b7550');
  for (const d of [-1, 1]) {
    b.box(tray, 0, 0.028, d * 0.131, 0.333, 0.013, 0.013, cedar);
    b.box(tray, d * 0.172, 0.028, 0, 0.013, 0.013, 0.248, cedar);
  }
  bowl(b, tray, -0.088, 0.028, 0.007, 0.068, china);
  b.orb(tray, -0.088, 0.080, 0.007, 0.056, 0.024, 0.055, '#eee6cd');
  for (let i = 0; i < 10; i++) b.orb(tray, -0.089 + Math.sin(i * 2.4) * 0.035, 0.095 + i % 3 * 0.004,
    0.007 + Math.cos(i * 2.4) * 0.031, 0.009, 0.003, 0.005, '#fbf0d8');
  bowl(b, tray, 0.079, 0.028, 0.014, 0.062, '#583b35', '#b39258');
  for (const [px, pz] of [[0.052, -0.004], [0.091, 0.027], [0.072, 0.011]]) b.box(tray, px, 0.073, pz, 0.011, 0.005, 0.012, '#687748');
  bowl(b, tray, -0.002, 0.028, -0.082, 0.041, '#a7aba0');
  for (let i = 0; i < 4; i++) b.orb(tray, -0.020 + i * 0.014, 0.060, -0.082 + i % 2 * 0.012, 0.010, 0.006, 0.011, i % 2 ? '#9f7847' : '#8a935b');
  b.rbox(tray, -0.085, 0.037, 0.104, 0.034, 0.013, 0.038, 0.005, china);
  for (const zz of [0.095, 0.111]) b.strut(tray, [-0.129, 0.046, zz], [0.115, 0.041, zz - 0.007], 0.0042, cedar);
}

function buildDining(b, g, t) {
  const diningZ = 7.55;
  const dining = b.group(g, 'Four-place oak dining table', -3.15, 0, diningZ);
  table(b, dining, 1.75, 0.96, 0.734, oak);
  b.rbox(dining, 0, 0.742, 0, 1.79, 0.021, 0.224, 0.005, '#8c9b80');
  for (let i = 0; i < 38; i++) b.box(dining, -0.875 + i * 0.0473, 0.753, 0, 0.0035, 0.002, 0.216, i % 2 ? '#9ca88e' : '#7f8d76');
  for (const x of [-0.886, 0.886]) b.rbox(dining, x, 0.707, 0, 0.023, 0.070, 0.224, 0.007, '#8c9b80');
  for (const [x, z, angle] of [[-0.51, 0.265, 0.058], [0.47, 0.264, -0.04], [-0.52, -0.26, 3.10], [0.51, -0.26, 3.19]]) {
    mealTray(b, dining, x, z, angle);
  }
  berryVase(b, dining, -0.13, 0.753, -0.014, { color: '#86a49a', size: 0.98 });
  const bento = b.group(dining, 'Lidded floral lacquer bento', 0.295, 0.753, 0.010, 0.19);
  b.rbox(bento, 0, 0.037, 0, 0.252, 0.072, 0.181, 0.020, '#795244');
  b.rbox(bento, 0, 0.079, 0, 0.265, 0.028, 0.19, 0.012, '#cab08b');
  b.rbox(bento, 0, 0.099, 0, 0.243, 0.006, 0.175, 0.003, imageMaterial(b, t.bentoLidMap));

  for (const x of [-3.66, -2.65]) {
    chair(b, g, x, diningZ - 0.72, 0);
    chair(b, g, x, diningZ + 0.72, Math.PI);
  }
  b.bambooLantern(g, -3.15, 2.68 - BOUNDS.homeFloor1Y, diningZ, {
    radius: 0.43, height: 0.27, ribCount: 12, withCord: 0.61, ribColor: '#302a26', nightIntensity: 1.63,
  });
  b.glowDecal(g, -3.15, 0.773, diningZ, 1.65, 0.86, { horizontal: true, opacity: 0.38 });
  for (const x of [-4.40, -2.10]) b.glowDecal(g, x, 0.022, diningZ, 1.36, 2.47, { horizontal: true, opacity: 0.16 });
  buildWaterDispenser(b, g);

  const cabinet = b.group(g, 'Low glass-front cedar tea credenza', -3.15, 0, 6.26);
  b.rbox(cabinet, 0, 0.857, 0, 1.70, 0.046, 0.38, 0.012, birch);
  b.box(cabinet, 0, 0.097, -0.009, 1.63, 0.073, 0.342, walnut);
  for (const x of [-0.74, 0.74]) for (const z of [-0.115, 0.115]) {
    b.box(cabinet, x, 0.033, z, 0.047, 0.066, 0.055, walnut);
  }
  b.box(cabinet, 0, 0.480, -0.169, 1.60, 0.692, 0.032, cedar);
  for (const x of [-0.809, 0.809]) b.box(cabinet, x, 0.4785, 0.004, 0.035, 0.69, 0.356, cedar);
  b.box(cabinet, 0, 0.466, -0.022, 1.58, 0.034, 0.270, oak);
  for (const x of [-0.398, 0.398]) {
    const door = b.group(cabinet, 'Glazed cedar credenza door', x, 0.48, 0.164);
    for (const side of [-1, 1]) {
      b.box(door, side * 0.373, 0, 0, 0.038, 0.682, 0.040, walnut);
      b.box(door, 0, side * 0.322, 0, 0.708, 0.037, 0.040, walnut);
    }
    b.glassPane(door, 0, 0, 0, 0.702, 0.602, { opacity: 0.19, color: '#c6d8ca' });
    b.box(door, -Math.sign(x) * 0.34, 0, 0.019, 0.027, 0.108, 0.014, brass);
  }
  for (let i = 0; i < 6; i++) b.cyl(cabinet, -0.47, 0.491 + i * 0.017, -0.022, 0.123, 0.102, 0.014, i % 2 ? china : '#92a395');
  for (const x of [-0.14, 0.12, 0.38, 0.62]) {
    mug(b, cabinet, x, 0.489, -0.04, x > 0 ? '#8e9e8c' : china);
    bowl(b, cabinet, x, 0.136, -0.025, 0.090, x > 0 ? china : '#8ea398');
  }
  led(b, cabinet, 0, 0.819, 0.036, 1.43, 0.029);
}


function buildKitchen(b, g, t) {
  const work = b.group(g, 'Fitted glazed-teal kitchen', -3.18, 0, 13.72);
  work.scale.x = 2.80 / 3.03;
  const stone = '#c9c5b5';
  b.box(work, 0, 0.355, 0, 2.95, 0.67, 0.70, teal);
  b.box(work, 0, 0.062, -0.019, 2.91, 0.12, 0.59, '#314749');
  for (let i = 0; i < 5; i++) {
    const x = -1.169 + i * 0.585;
    b.rbox(work, x, 0.411, -0.357, 0.568, 0.673, 0.047, 0.011, i % 2 ? teal : '#245f66');
    b.box(work, x, 0.408, -0.391, 0.478, 0.54, 0.020, '#20565d');
    b.rbox(work, x, 0.659, -0.408, 0.179, 0.019, 0.036, 0.006, brass);
    for (const d of [-1, 1]) b.box(work, x + d * 0.070, 0.659, -0.392, 0.015, 0.015, 0.043, brass);
  }
  const sinkX = 0.425, sinkZ = -0.034;
  for (const [x, w] of [[-0.6925, 1.645], [1.1175, 0.795]]) {
    b.rbox(work, x, 0.831, 0, w, 0.058, 0.762, 0.014, stone);
  }
  for (const z of [-0.313, 0.281]) b.rbox(work, sinkX, 0.831, z, 0.59, 0.058, z < 0 ? 0.133 : 0.195, 0.012, stone);
  // The four counter pieces and the cavity below the top form the actual sink.
  b.box(work, sinkX, 0.704, sinkZ, 0.567, 0.034, 0.434, chrome);
  for (const x of [sinkX - 0.276, sinkX + 0.276]) b.box(work, x, 0.774, sinkZ, 0.025, 0.154, 0.444, chrome);
  for (const z of [sinkZ - 0.212, sinkZ + 0.212]) b.box(work, sinkX, 0.774, z, 0.535, 0.152, 0.024, chrome);
  b.cyl(work, sinkX + 0.10, 0.726, sinkZ + 0.071, 0.031, 0.031, 0.012, '#687b80');
  for (const x of [-0.014, 0, 0.014]) b.box(work, sinkX + 0.10 + x, 0.733, sinkZ + 0.071, 0.004, 0.003, 0.033, '#3e535a');
  b.cyl(work, sinkX, 0.887, 0.276, 0.050, 0.053, 0.056, chrome);
  b.tube(work, [[sinkX, 0.893, 0.276], [sinkX, 1.10, 0.276], [sinkX, 1.19, 0.213],
    [sinkX, 1.17, 0.095], [sinkX, 1.098, 0.058]], 0.019, chrome, { roughness: 0.27, metalness: 0.49 });
  b.strut(work, [sinkX + 0.02, 0.907, 0.275], [sinkX + 0.097, 0.946, 0.276], 0.012, chrome);
  b.rbox(work, 0.57, 0.538, -0.428, 0.183, 0.241, 0.037, 0.016, '#e5d9bc', { rx: -0.11 });
  for (let i = 0; i < 4; i++) b.box(work, 0.57, 0.44 + i * 0.012, -0.450, 0.172, 0.003, 0.007, i === 2 ? '#a78164' : '#c0ac90');

  for (let i = 0; i < 12; i++) {
    const x = 1.105 + (i % 3 - 1) * 0.080, z = -0.11 + Math.floor(i / 3) * 0.077;
    b.orb(work, x, 0.861, z, 0.010, 0.002, 0.017, ['#8f8a7b', '#ad9d8b', '#ddd5bf'][i % 3]);
  }
  for (const z of [-0.21, 0.14]) b.strut(work, [0.836, 0.916, z], [1.32, 0.916, z], 0.008, chrome);
  for (let i = 0; i < 8; i++) {
    const x = 0.867 + i * 0.06;
    b.tube(work, [[x, 0.994, -0.21], [x, 0.901, -0.16], [x, 0.894, 0.077], [x, 0.995, 0.14]], 0.0055, chrome);
  }
  for (let i = 0; i < 4; i++) {
    b.cyl(work, 0.93 + i * 0.070, 1.003, -0.037, 0.103, 0.10, 0.019, i % 2 ? china : '#a6b6a8',
      { rz: Math.PI * 0.45, segments: 20 });
  }

  b.rbox(work, -0.902, 0.874, -0.020, 0.854, 0.042, 0.522, 0.013, '#353d41');
  for (const x of [-1.14, -0.690]) {
    b.cyl(work, x, 0.905, -0.025, 0.121, 0.131, 0.020, '#656c6b');
    b.cyl(work, x, 0.922, -0.025, 0.068, 0.068, 0.015, dark);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      b.box(work, x + Math.cos(a) * 0.102, 0.928, -0.025 + Math.sin(a) * 0.102,
        0.087, 0.019, 0.021, dark, { ry: -a });
    }
    b.cyl(work, x, 0.902, -0.228, 0.023, 0.026, 0.021, '#707c7e');
  }
  b.rbox(work, -1.14, 1.028, -0.02, 0.284, 0.209, 0.269, 0.042, '#a76750');
  b.cyl(work, -1.14, 1.132, -0.02, 0.139, 0.133, 0.037, '#a26c54');
  b.orb(work, -1.14, 1.165, -0.02, 0.035, 0.020, 0.034, walnut);
  for (const x of [-1.32, -0.96]) b.rbox(work, x, 1.052, -0.02, 0.081, 0.036, 0.061, 0.012, dark);
  b.orb(work, -0.69, 1.014, -0.027, 0.101, 0.082, 0.096, '#768686');
  b.tube(work, [[-0.776, 1.041, -0.027], [-0.737, 1.145, -0.027],
    [-0.644, 1.146, -0.027], [-0.605, 1.042, -0.027]], 0.012, dark);
  b.strut(work, [-0.697, 1.021, -0.105], [-0.697, 1.084, -0.161], 0.016, chrome);

  const tile = b.mat('#ffffff', { map: t.tealSubwayTileMap, roughness: 0.37 });
  // The tile courses stop below the actual sink-window opening and return full-height behind the stove.
  for (const [x, width, height] of [[-0.8875, 1.255, 0.678], [0.6275, 1.775, 0.266]]) {
    const y = 0.861 + height / 2;
    b.box(work, x, y - 0.005, 0.432, width, height - 0.010, 0.104, '#dcd5c9');
    b.box(work, x, y, 0.371, width - 0.004, height - 0.004, 0.022, tile);
  }
  b.rbox(work, -0.925, 1.70, 0.251, 1.09, 0.149, 0.505, 0.026, chrome);
  b.box(work, -0.925, 2.014, 0.395, 0.336, 0.54, 0.215, chrome);
  for (let i = 0; i < 16; i++) b.box(work, -1.34 + i * 0.055, 1.618, 0.16, 0.026, 0.008, 0.19, '#6d7879');
  led(b, work, -0.92, 1.612, -0.004, 0.81, 0.040, 0.30);
  b.glowDecal(work, -0.895, 1.24, 0.342, 1.02, 0.53, { opacity: 0.26 });
  b.box(work, -0.96, 1.382, 0.337, 0.78, 0.062, 0.045, walnut);
  for (let i = 0; i < 5; i++) {
    const x = -1.25 + i * 0.148;
    b.rbox(work, x, 1.433, 0.312, 0.028, 0.111, 0.024, 0.007, walnut);
    if (i < 3) b.box(work, x, 1.310, 0.314, 0.036 + i * 0.010, 0.154 + i * 0.016, 0.012, chrome, { rz: (i - 1) * 0.05 });
    else b.orb(work, x, 1.287, 0.311, 0.040, 0.049, 0.012, i === 3 ? chrome : oak);
  }

  const cart = b.group(g, 'Oak rolling butcher-block prep cart', -3.55, 0, 11.75);
  for (const x of [-0.32, 0.32]) for (const z of [-0.168, 0.168]) {
    b.box(cart, x, 0.397, z, 0.049, 0.68, 0.049, oak);
    b.cyl(cart, x, 0.055, z, 0.052, 0.052, 0.035, dark, { rx: Math.PI / 2 });
    b.box(cart, x, 0.092, z, 0.048, 0.083, 0.061, chrome);
  }
  for (const y of [0.24, 0.745]) b.rbox(cart, 0, y, 0, 0.760, 0.057, 0.438, 0.016, birch);
  b.rbox(cart, -0.174, 0.788, -0.03, 0.272, 0.025, 0.213, 0.009, oak, { ry: 0.16 });
  b.box(cart, -0.112, 0.807, -0.03, 0.151, 0.008, 0.036, chrome, { ry: -0.23 });
  b.rbox(cart, -0.222, 0.812, -0.05, 0.096, 0.015, 0.021, 0.006, walnut, { ry: -0.23 });
  bowl(b, cart, 0.236, 0.776, 0.02, 0.099, '#aab6a7');
  basket(b, cart, -0.195, 0.267, 0, 0.139, 0.151);
  for (const y of [0.295, 0.336, 0.374]) {
    b.cyl(cart, 0.233, y, 0.025, 0.105, 0.096, 0.033, '#60696a');
    b.box(cart, 0.253, y, 0.112, 0.034, 0.017, 0.126, dark);
  }

  const pantry = b.group(g, 'Cedar pantry and labeled spice jars', -1.86, 0, 12.05, -Math.PI / 2);
  shelf(b, pantry, 1.0, 1.95, 0.30, 4);
  led(b, pantry, 0, 1.433, 0.058, 0.88, 0.028);
  b.glowDecal(pantry, 0, 1.252, -0.100, 0.88, 0.44, { opacity: 0.29 });
  for (const [i, label] of ['珈琲', '白胡椒', '七味', '黒胡麻'].entries()) {
    const x = -0.355 + i * 0.228;
    b.cyl(pantry, x, 1.118, 0.066, 0.062, 0.062, 0.181, b.mat('#cdd9ce', { opacity: 0.33, depthWrite: false }));
    b.cyl(pantry, x, 1.086, 0.066, 0.054, 0.054, 0.116, ['#6d5140', '#cfbf96', '#a6774a', '#535656'][i]);
    b.cyl(pantry, x, 1.215, 0.066, 0.069, 0.069, 0.032, walnut);
    b.sign(pantry, label, x, 1.106, 0.133, 0.091, 0.044, { bg: '#ccbd9c', color: '#4e483f', canvasHeight: 64 });
  }
  b.cyl(pantry, -0.21, 0.671, 0.025, 0.143, 0.117, 0.297, china);
  b.cyl(pantry, -0.21, 0.827, 0.025, 0.147, 0.147, 0.037, cream);
  b.cyl(pantry, -0.21, 0.85, 0.025, 0.04, 0.038, 0.022, walnut);
  for (let i = 0; i < 6; i++) bowl(b, pantry, 0.24, 0.535 + i * 0.038, 0.046, 0.106, i % 2 ? china : '#8ea398');

  const fridge = b.group(g, 'Rounded cream double-door refrigerator', -5.12, 0, 13.52, Math.PI);
  b.rbox(fridge, 0, 0.871, -0.177, 0.846, 1.72, 0.806, 0.087, '#d3c6ae');
  for (const [y, h] of [[0.601, 1.056], [1.454, 0.574]]) {
    b.rbox(fridge, 0, y, 0.247, 0.812, h, 0.085, 0.041, '#eaddc3');
    b.tube(fridge, [[-0.282, y + 0.135, 0.286], [-0.282, y + 0.121, 0.335],
      [-0.282, y - 0.102, 0.333], [-0.282, y - 0.134, 0.288]], 0.017, chrome);
  }
  b.sign(fridge, '雨岸便り', 0.084, 1.446, 0.307, 0.158, 0.096,
    { bg: '#b0a18b', color: '#f4e8c3', border: '#efe0bb', canvasHeight: 80 });
  for (let i = 0; i < 4; i++) {
    b.orb(fridge, -0.015 + i * 0.052, 1.56 + Math.sin(i * 2.0) * 0.033, 0.297,
      0.016, 0.016, 0.009, ['#ac634d', '#6e8990', '#b19c58', '#718756'][i]);
  }
}


function laptop(b, g, x, y, z, t, widescreen = false) {
  const laptop = b.group(g, widescreen ? 'Studio drafting display' : 'Open laptop', x, y, z, Math.PI);
  if (widescreen) {
    b.rbox(laptop, 0, 0.023, -0.035, 0.31, 0.041, 0.216, 0.013, dark);
    b.box(laptop, 0, 0.162, -0.047, 0.073, 0.274, 0.054, dark);
  }
  b.rbox(laptop, 0, 0.022, widescreen ? 0.19 : 0.07, widescreen ? 0.36 : 0.337,
    0.027, widescreen ? 0.132 : 0.234, 0.012, '#747e7d');
  for (let row = 0; row < 4; row++) for (let i = 0; i < 10; i++) {
    b.box(laptop, -0.127 + i * 0.027, 0.037, (widescreen ? 0.163 : 0.038) + row * 0.020,
      0.021, 0.005, 0.013, '#414a4b');
  }
  const screen = b.group(laptop, 'Raised display panel', 0, widescreen ? 0.38 : 0.136, widescreen ? -0.048 : -0.055);
  screen.rotation.x = widescreen ? -0.048 : -0.20;
  const width = widescreen ? 0.61 : 0.326, height = widescreen ? 0.33 : 0.188;
  b.rbox(screen, 0, 0, 0, width, height, 0.027, 0.010, dark);
  b.box(screen, 0, 0, 0.021, width - 0.028, height - 0.021, 0.019, b.mat('#d1d9cf', {
    map: t.tvScreenMap, emissiveMap: t.tvScreenMap, emissive: '#dec29c',
    roughness: 0.55, intensity: 0.65, glow: { day: 0.22, night: 0.65 },
  }), { castShadow: false, receiveShadow: false });
}

function buildStudy(b, g, t) {
  const desk = b.group(g, 'Oak trestle study desk', -8.60, 0, 13.28);
  b.rbox(desk, 0, 0.711, 0, 2.28, 0.066, 0.74, 0.021, oak);
  for (const x of [-0.83, 0.83]) {
    for (const z of [-0.26, 0.26]) b.strut(desk, [x, 0.015, z * 1.05], [x, 0.682, z * 0.60], 0.040, walnut);
    b.box(desk, x, 0.285, 0, 0.075, 0.067, 0.47, oak);
  }
  b.box(desk, 0, 0.296, 0.07, 1.66, 0.063, 0.075, walnut);
  laptop(b, desk, 0.40, 0.744, 0.038, t);
  brassTaskLamp(b, desk, -0.89, 0.748, 0.155, -0.27);
  paperBook(b, desk, -0.375, 0.749, -0.091, -0.21);
  b.strut(desk, [-0.44, 0.779, -0.117], [-0.27, 0.779, -0.077], 0.0055, '#ad795b');
  b.cyl(desk, 0.88, 0.812, 0.214, 0.043, 0.034, 0.126, '#87988c', { openEnded: true, side: THREE.DoubleSide });
  for (let i = 0; i < 5; i++) {
    b.strut(desk, [0.88, 0.758, 0.214], [0.852 + i * 0.013, 0.926 + i % 3 * 0.017, 0.206 + (i % 2) * 0.021],
      0.0045, bookColors[i]);
  }
  for (let i = 0; i < 3; i++) paperBook(b, desk, -0.12 + i * 0.026, 0.749 + i * 0.033, 0.224, i * 0.08, true);
  chair(b, g, -8.60, 12.43, 0, '#6e8278');

  const bookcase = b.group(g, 'Full-height atelier bookcase', -11.35, 0, 12.98, Math.PI / 2);
  shelf(b, bookcase, 2.27, 2.38, 0.55, 6);
  for (let i = 0; i < 5; i++) books(b, bookcase, 13, -1.04, i * 2.38 / 6 + 0.045, 0.077, 1.48, i + 4, 0.31);
  for (let i = 0; i < 4; i++) {
    b.rbox(bookcase, 0.74, 0.070 + i * 0.044, 0.06, 0.32, 0.039, 0.232, 0.008, bookColors[i + 2], { ry: i * 0.07 });
  }
  const model = b.group(bookcase, 'Miniature wooden architectural study', -0.76, 2.032, 0.037, 0.16);
  b.box(model, 0, 0.014, 0, 0.46, 0.028, 0.295, walnut);
  b.box(model, 0, 0.11, 0, 0.327, 0.18, 0.231, birch);
  b.box(model, 0.04, 0.122, 0.119, 0.183, 0.094, 0.01, '#63716e');
  for (const s of [-1, 1]) b.box(model, s * 0.084, 0.218, 0, 0.203, 0.029, 0.282, cedar, { rz: s * -0.31 });
  for (const x of [-0.05, 0, 0.05]) b.box(model, x, 0.123, 0.127, 0.012, 0.097, 0.014, walnut);

  const pinboard = b.group(g, 'Architectural pinboard and botanical print', -5.785, 1.80, 13.44, -Math.PI / 2);
  b.rbox(pinboard, 0, 0, 0, 0.72, 0.52, 0.033, 0.015, walnut);
  b.box(pinboard, 0, 0, 0.027, 0.671, 0.473, 0.019, '#a88c6e');
  for (const [i, x] of [-0.21, -0.005, 0.189].entries()) {
    b.box(pinboard, x, (i % 2) * 0.12 - 0.042, 0.040, 0.124, 0.164, 0.009, i % 2 ? '#c0bb9b' : cream, { rz: (i - 1) * 0.2 });
    b.orb(pinboard, x, (i % 2) * 0.12 + 0.024, 0.047, 0.009, 0.012, 0.010, '#a05c4b');
  }
  art(b, g, -10.08, 1.533, 10.704, 0.38, 0.50, t.artStudyPrintMap);

  const console = b.group(g, 'Study console with red nanten berries', -5.98, 0, 12.20, -Math.PI / 2);
  table(b, console, 0.77, 0.275, 0.79, birch);
  b.box(console, 0, 0.683, 0.039, 0.64, 0.112, 0.212, walnut);
  b.box(console, 0, 0.681, 0.157, 0.126, 0.016, 0.025, brass);
  berryVase(b, console, 0.135, 0.79, 0.01, { color: '#2856a5', fruit: '#bd5246', size: 0.95 });
  paperBook(b, console, -0.17, 0.79, 0.0, 0.05, true);
}

function buildGenkan(b, g) {
  const cabinet = b.group(g, 'Slatted cedar shoe cabinet', 0.84, 0, 6.65, -Math.PI / 2);
  b.rbox(cabinet, 0, 0.452, 0, 0.95, 0.779, 0.392, 0.026, cedar);
  for (const x of [-0.36, 0.36]) b.box(cabinet, x, 0.049, 0, 0.105, 0.094, 0.30, walnut);
  b.box(cabinet, 0, 0.435, 0.206, 0.874, 0.641, 0.032, walnut);
  for (let i = 0; i < 22; i++) b.box(cabinet, -0.414 + i * 0.0393, 0.434, 0.231, 0.023, 0.62, 0.022, i % 2 ? cedar : birch);
  b.rbox(cabinet, 0, 0.847, 0, 0.985, 0.058, 0.428, 0.014, birch);
  for (const x of [-0.064, 0.064]) b.box(cabinet, x, 0.494, 0.248, 0.015, 0.098, 0.028, brass);
  b.rbox(cabinet, -0.195, 0.89, 0.03, 0.274, 0.028, 0.157, 0.010, brass);
  for (let i = 0; i < 2; i++) b.box(cabinet, -0.23 + 0.065 * i, 0.913, 0.009, 0.054, 0.012, 0.020, '#605c51', { ry: 0.29 * i });
  berryVase(b, cabinet, 0.24, 0.879, -0.012, { color: '#728582', size: 0.59 });
  for (let i = 0; i < 3; i++) for (const dx of [-0.064, 0.064]) {
    const x = -1.29 + i * 0.326 + dx, z = 7.33;
    b.rbox(g, x, 0.015, z, 0.105, 0.030, 0.222, 0.013, '#a18a62', { nonSolid: true });
    b.rbox(g, x, 0.042, z - 0.037, 0.107, 0.056, 0.115, 0.022, ['#969775', '#b49e78', '#aca58c'][i], { nonSolid: true });
    for (let k = 0; k < 5; k++) b.box(g, x, 0.071, z - 0.087 + k * 0.016, 0.076, 0.004, 0.006, '#c3b491', { nonSolid: true });
  }
  b.cyl(g, 0.78, 0.232, 7.274, 0.151, 0.113, 0.436, '#59736c', { openEnded: true, side: THREE.DoubleSide });
  b.cyl(g, 0.78, 0.052, 7.274, 0.110, 0.105, 0.071, '#59736c');
  for (const [i, color] of ['#b89748', '#46516d'].entries()) {
    const umbrella = b.group(g, 'Folded guest umbrella', 0.762 + i * 0.09, 0.07, 7.23 + i * 0.075, i);
    umbrella.rotation.z = (i - 0.5) * 0.32;
    b.cyl(umbrella, 0, 0.28, 0, 0.057, 0.016, 0.54, color, { segments: 8 });
    b.cyl(umbrella, 0, 0.167, 0, 0.04, 0.036, 0.032, walnut);
    b.tube(umbrella, [[0, 0.51, 0], [0, 0.65, 0], [0.041, 0.689, 0], [0.081, 0.658, 0], [0.075, 0.62, 0]], 0.013, walnut);
  }
  const hooks = b.group(g, 'Coat hooks and folded rain jacket', 1.063, 0, 6.47, -Math.PI / 2);
  b.box(hooks, 0, 1.62, 0, 0.75, 0.084, 0.065, walnut);
  for (const x of [-0.257, 0, 0.257]) {
    b.tube(hooks, [[x, 1.583, 0.034], [x, 1.55, 0.08], [x, 1.584, 0.105], [x, 1.627, 0.093]], 0.009, brass);
  }
  b.rbox(hooks, 0.248, 1.262, 0.09, 0.32, 0.565, 0.080, 0.033, '#6b8278');
  b.rbox(hooks, 0.249, 1.554, 0.079, 0.223, 0.178, 0.097, 0.042, '#708a80');
  for (const d of [-1, 1]) b.rbox(hooks, 0.25 + d * 0.176, 1.286, 0.087, 0.095, 0.469, 0.070, 0.031, '#607a71', { rz: d * 0.21 });
  b.box(hooks, 0.25, 1.273, 0.135, 0.011, 0.512, 0.008, '#a7a68c');
}

function buildWashroom(b, g) {
  const vanity = b.group(g, 'Floating oak vanity and backlit mirror', -1.19, 0, 11.64, Math.PI / 2);
  b.rbox(vanity, 0, 0.633, 0, 0.80, 0.36, 0.46, 0.023, oak);
  b.rbox(vanity, 0, 0.825, 0, 0.85, 0.058, 0.495, 0.016, birch);
  for (const x of [-0.184, 0.184]) {
    b.box(vanity, x, 0.628, 0.24, 0.349, 0.281, 0.040, cedar);
    b.box(vanity, x, 0.701, 0.267, 0.141, 0.015, 0.029, brass);
  }
  bowl(b, vanity, -0.024, 0.856, 0.042, 0.179, china);
  b.cyl(vanity, -0.025, 0.879, 0.043, 0.025, 0.025, 0.009, chrome);
  b.tube(vanity, [[0.067, 0.854, -0.15], [0.066, 1.038, -0.15], [0.05, 1.09, -0.10], [0.048, 1.081, -0.009]], 0.015, brass);
  b.cyl(vanity, 0, 1.52, -0.216, 0.297, 0.297, 0.036,
    light(b, '#ffd6a4', 0.85), { rx: Math.PI / 2, segments: 36 });
  b.cyl(vanity, 0, 1.52, -0.188, 0.277, 0.277, 0.020, '#a9b8b4',
    { rx: Math.PI / 2, segments: 36, metalness: 0.62, roughness: 0.14 });
  b.glowDecal(vanity, 0, 1.52, -0.252, 0.94, 0.94, { opacity: 0.39 });

  const washer = b.group(g, 'Front-load washer and laundry linens', 0.61, 0, 12.88, -Math.PI / 2);
  b.box(washer, 0, 0.020, 0, 0.54, 0.036, 0.52, '#3a434b');
  b.rbox(washer, 0, 0.456, 0, 0.598, 0.837, 0.59, 0.041, '#dbdfd6');
  b.cyl(washer, 0, 0.449, 0.302, 0.218, 0.218, 0.049, '#818e92', { rx: Math.PI / 2, segments: 24 });
  b.cyl(washer, 0, 0.449, 0.334, 0.181, 0.181, 0.03, '#394b55', { rx: Math.PI / 2, segments: 24 });
  b.cyl(washer, 0, 0.449, 0.353, 0.150, 0.150, 0.012,
    b.mat('#9eacaf', { opacity: 0.40, depthWrite: false }), { rx: Math.PI / 2, segments: 24 });
  b.orb(washer, -0.061, 0.408, 0.354, 0.078, 0.069, 0.011, '#777e7a');
  b.box(washer, 0.139, 0.765, 0.310, 0.183, 0.051, 0.018, '#626f6c');
  b.cyl(washer, -0.189, 0.769, 0.323, 0.035, 0.035, 0.042, chrome, { rx: Math.PI / 2 });
  for (let i = 0; i < 3; i++) b.rbox(washer, 0.012, 0.897 + i * 0.052, 0.021, 0.345, 0.052, 0.29, 0.022, i === 1 ? '#9dac9a' : cream);
  basket(b, g, -0.48, 0, 13.76, 0.207, 0.355, true);

  const toilet = b.group(g, 'Japanese washlet toilet', 0.57, 0, 13.80, Math.PI);
  b.rbox(toilet, 0, 0.216, 0.029, 0.35, 0.42, 0.54, 0.12, china);
  b.rbox(toilet, 0, 0.396, 0.064, 0.40, 0.115, 0.595, 0.054, '#e1e1d9');
  b.rbox(toilet, 0, 0.462, 0.078, 0.395, 0.062, 0.532, 0.026, china, { rx: 0.028 });
  b.rbox(toilet, 0, 0.505, -0.202, 0.337, 0.372, 0.151, 0.043, china);
  b.box(toilet, 0, 0.693, -0.21, 0.100, 0.009, 0.054, chrome);
}


function bedsideStand(b, parent, x, z, lampColor, timepiece = false) {
  const g = b.group(parent, 'Walnut nightstand with Akari lamp', x, 0, z);
  for (const dx of [-0.20, 0.20]) for (const dz of [-0.158, 0.158]) {
    b.strut(g, [dx * 1.14, 0.019, dz * 1.10], [dx, 0.36, dz], 0.027, walnut);
  }
  b.rbox(g, 0, 0.405, 0, 0.516, 0.259, 0.443, 0.022, walnut);
  b.rbox(g, 0, 0.425, -0.229, 0.46, 0.150, 0.021, 0.010, '#735242');
  b.box(g, 0, 0.431, -0.253, 0.143, 0.014, 0.028, brass);
  b.rbox(g, 0, 0.544, 0, 0.532, 0.037, 0.452, 0.012, birch);
  b.cyl(g, -0.079, 0.577, 0.047, 0.093, 0.100, 0.042, walnut);
  b.cyl(g, -0.079, 0.64, 0.047, 0.025, 0.055, 0.113, brass);
  b.bambooLantern(g, -0.079, 0.805, 0.047, {
    radius: 0.129, height: 0.245, ribCount: 16, withCord: 0, paperColor: '#fff1d9',
    emissive: lampColor, capColor: '#8b6c52', ribColor: '#d1bd95', nightIntensity: 1.37,
  });
  b.glowDecal(g, -0.079, 0.582, 0.047, 0.46, 0.388, { horizontal: true, opacity: 0.38 });
  b.glowDecal(g, -0.061, 0.94, 0.439, 0.74, 1.02, { opacity: 0.36 });
  for (let i = 0; i < 2; i++) b.rbox(g, 0.109 + i * 0.008, 0.575 + i * 0.027, -0.107, 0.177, 0.025, 0.143, 0.007,
    i ? '#8e7766' : '#76817a', { ry: i * 0.14 });
  if (timepiece) {
    b.rbox(g, 0.113, 0.626, 0.097, 0.15, 0.113, 0.067, 0.018, oak);
    b.cyl(g, 0.113, 0.626, 0.061, 0.041, 0.041, 0.007, cream, { rx: Math.PI / 2 });
    b.strut(g, [0.113, 0.626, 0.056], [0.136, 0.644, 0.056], 0.0026, walnut);
    b.strut(g, [0.113, 0.626, 0.056], [0.109, 0.651, 0.056], 0.0026, walnut);
  }
}

function buildBedroom(b, g, t, _anim, homeShell) {
  const x = -9.20;
  const southAccent = b.group(g, 'Bedroom south wall accent');
  southAccent.userData.preserveBatch = true;
  b.box(southAccent, x, 1.669, 14.183, 4.79, 1.138, 0.058, '#cf9f87');
  b.box(southAccent, x, 0.587, 14.156, 4.83, 0.980, 0.036, '#997656');
  for (let i = 0; i < 48; i++) {
    b.box(southAccent, x - 2.35 + i * 0.100, 0.566, 14.128, 0.094, 0.934, 0.029, [cedar, '#b58c6b', '#a87e60', '#b89473'][i % 4]);
  }
  b.rbox(southAccent, x, 1.072, 14.122, 4.86, 0.052, 0.055, 0.010, walnut);
  b.box(southAccent, x, 0.050, 14.132, 4.86, 0.096, 0.055, '#ad927a');
  art(b, southAccent, x, 1.800, 14.113, 1.12, 0.842, t.artMountainMoonMap, Math.PI);
  homeShell?.walls?.push({ object: southAccent, outer: true, outward: [0, 1], a: [x - 2.43, 14.18], b: [x + 2.43, 14.18], floor: 2 });

  const bed = b.group(g, 'Birch and walnut double bed with stitched duvet', x, 0, 12.88);
  bed.scale.z = 0.94;
  b.rbox(bed, 0, 0.162, 0, 1.862, 0.262, 2.41, 0.035, walnut);
  b.rbox(bed, 0, 0.264, 0, 1.914, 0.105, 2.478, 0.030, birch);
  for (const dx of [-0.81, 0.81]) for (const dz of [-1.05, 1.05]) b.box(bed, dx, 0.069, dz, 0.083, 0.126, 0.10, walnut);
  b.rbox(bed, 0, 0.381, 0.019, 1.773, 0.245, 2.30, 0.104, '#ebdfcf');
  b.rbox(bed, 0, 0.634, 1.249, 1.940, 0.933, 0.119, 0.030, walnut);
  b.rbox(bed, 0, 0.746, 1.172, 1.852, 0.575, 0.053, 0.015, '#47362e');
  for (let i = 0; i < 23; i++) {
    b.rbox(bed, -0.874 + i * 0.0795, 0.747, 1.131, 0.048, 0.558, 0.057, 0.009, i % 5 ? walnut : '#a78662');
    if (i % 5 === 0) b.box(bed, -0.874 + i * 0.0795, 0.747, 1.103, 0.009, 0.51, 0.015, '#c8aa74');
  }
  const duvet = b.mat('#ffffff', { map: t.bedQuiltMap, roughness: 0.91 });
  b.rbox(bed, 0.0, 0.522, -0.259, 1.819, 0.183, 1.791, 0.076, duvet, { segments: 3, nonSolid: true });
  b.rbox(bed, 0, 0.445, -1.078, 1.819, 0.259, 0.23, 0.102, duvet, { segments: 3, rx: 0.26, nonSolid: true });
  for (const d of [-1, 1]) {
    b.rbox(bed, d * 0.829, 0.472, -0.269, 0.190, 0.246, 1.705, 0.083, duvet, { rz: d * -0.15, nonSolid: true });
    b.rbox(bed, d * 0.398, 0.570, 0.868, 0.679, 0.189, 0.430, 0.091, '#ede3ce', { rx: d * 0.035, ry: d * 0.08, nonSolid: true });
    b.rbox(bed, d * 0.400, 0.558, 0.672, 0.622, 0.025, 0.031, 0.008, '#c9bca3', { ry: d * 0.08, nonSolid: true });
  }
  b.rbox(bed, 0, 0.620, 0.552, 1.80, 0.062, 0.205, 0.023, '#efe5d2', { nonSolid: true });
  b.box(bed, 0, 0.653, 0.493, 1.71, 0.008, 0.016, '#d1c2a8', { nonSolid: true });
  bedsideStand(b, g, -10.6, 13.60, '#ffcc99');
  bedsideStand(b, g, -7.8, 13.60, '#ffca8b', true);

  const wardrobe = b.group(g, 'Reeded cedar sliding wardrobe', -4.75, 0, 12.45, -Math.PI / 2);
  b.rbox(wardrobe, 0, 1.182, 0.006, 2.414, 2.32, 0.603, 0.035, walnut);
  for (const [i, xx] of [-0.80, 0, 0.80].entries()) {
    b.box(wardrobe, xx, 1.168, 0.318 + (i % 2) * 0.018, 0.78, 2.187, 0.042, cedar);
    b.box(wardrobe, xx, 1.911, 0.348 + (i % 2) * 0.018, 0.708, 0.689, 0.021, cream);
    b.box(wardrobe, xx, 0.820, 0.351 + (i % 2) * 0.018, 0.724, 1.378, 0.019, '#8c674c');
    for (let j = 0; j < 16; j++) b.rbox(wardrobe, xx - 0.338 + j * 0.045,
      0.826, 0.37 + (i % 2) * 0.018, 0.030, 1.347, 0.025, 0.010, [cedar, '#b28a65', '#ac845f'][j % 3]);
    b.rbox(wardrobe, xx + 0.275, 1.24, 0.391 + (i % 2) * 0.019, 0.055, 0.192, 0.016, 0.008, walnut);
    b.box(wardrobe, xx + 0.275, 1.24, 0.40 + (i % 2) * 0.019, 0.023, 0.145, 0.009, '#373330');
  }

  const mirror = b.group(g, 'Leaning oak dressing mirror', -7.11, 0.92, 13.99, Math.PI - 0.14);
  mirror.rotation.x = -0.112;
  b.rbox(mirror, 0, 0, 0, 0.455, 1.64, 0.079, 0.023, birch);
  b.rbox(mirror, 0, 0, 0.046, 0.380, 1.54, 0.015, 0.007, '#a1aeaa', { metalness: 0.68, roughness: 0.16 });
  const stool = b.group(g, 'Low dressing stool', -6.83, 0, 13.13, 0.22);
  table(b, stool, 0.48, 0.337, 0.316, oak);
  b.rbox(stool, 0, 0.346, 0, 0.438, 0.074, 0.307, 0.035, '#9b9b85');
  basket(b, g, -6.73, 0, 13.85, 0.205, 0.40, true);
  foliage(b, g, -11.17, 0, 11.13, 0.76, 'snake plant');
  // Framed minimalist print & wooden wall peg rail on the North bedroom partition wall (left of pocket door)
  const artZ = HOME_BEDROOM_Z + 0.11;
  art(b, g, -9.45, 1.76, artZ, 0.72, 0.96, t.artDiptychRightMap);
  art(b, g, -8.52, 1.76, artZ, 0.72, 0.96, t.artDiptychLeftMap);
  b.rbox(g, -10.55, 1.46, artZ, 0.88, 0.068, 0.032, 0.010, cedar);
  for (let i = 0; i < 4; i++) {
    b.cyl(g, -10.85 + i * 0.20, 1.46, artZ + 0.035, 0.014, 0.016, 0.065, walnut, { rx: Math.PI / 2 });
  }
  b.rbox(g, -10.45, 1.24, artZ + 0.035, 0.22, 0.34, 0.045, 0.018, '#d4c8b0');
}

function buildStudio(b, g, t) {
  const bench = b.group(g, 'Canal panorama window-seat millwork', -8.37, 0, 6.37);
  b.rbox(bench, 0, 0.23, 0, 4.38, 0.42, 0.61, 0.023, birch);
  b.rbox(bench, 0, 0.465, 0, 4.32, 0.133, 0.56, 0.054, '#9aab9b');
  for (let i = 0; i < 4; i++) {
    const x = -1.64 + i * 1.094;
    b.box(bench, x, 0.236, 0.311, 1.05, 0.308, 0.026, i % 2 ? oak : birch);
    b.box(bench, x, 0.287, 0.329, 0.124, 0.014, 0.028, brass);
  }
  for (const [i, x] of [-1.68, -0.89, 0.94, 1.63].entries()) {
    const cushion = b.group(bench, 'Patterned reading-nook throw cushion', x, 0.654, -0.114, (i - 1.5) * 0.17);
    cushion.rotation.x = -0.31;
    cushion.rotation.z = (i - 1.5) * 0.15;
    b.rbox(cushion, 0, 0, 0, 0.353, 0.286, 0.112, 0.054, ['#aa755a', '#c3ae80', '#768983', '#a19d79'][i]);
    for (let j = 0; j < 5; j++) b.box(cushion, (j - 2) * 0.042, 0, 0.057, 0.012, 0.19, 0.003,
      i % 2 ? '#d1bd95' : '#c9aa87', { rz: 0.26 });
  }
  const tea = b.group(g, 'Low cedar tea table and sketchbook', -8.65, 0, 7.60);
  table(b, tea, 0.96, 0.29, 0.392, cedar);
  mug(b, tea, 0.245, 0.392, -0.024);
  paperBook(b, tea, -0.207, 0.393, 0.002, 0.18);

  const desk = b.group(g, 'Canal mezzanine secondary drafting station', -11.15, 0, 7.75, Math.PI / 2);
  table(b, desk, 1.72, 0.60, 0.74, oak);
  const display = b.group(desk, 'Desktop display and keyboard', -0.17, 0.74, -0.062, Math.PI);
  laptop(b, display, 0, 0, 0, t, true);
  brassTaskLamp(b, desk, 0.62, 0.741, -0.132, 2.5);
  b.box(desk, 0.32, 0.745, 0.117, 0.404, 0.010, 0.245, '#526c5f');
  for (let i = 0; i < 10; i++) b.box(desk, 0.146 + i * 0.038, 0.751, 0.117, 0.001, 0.002, 0.224, '#9ca98e');
  for (let i = 0; i < 6; i++) b.box(desk, 0.32, 0.751, 0.011 + i * 0.041, 0.36, 0.001, 0.0015, '#9ca98e');
  b.box(desk, 0.46, 0.757, 0.14, 0.28, 0.010, 0.028, chrome, { ry: 0.27 });
  for (let i = 0; i < 13; i++) b.box(desk, 0.334 + i * 0.018, 0.763, 0.162 - i * 0.005,
    0.001, 0.002, i % 2 ? 0.008 : 0.013, '#6d7369', { ry: 0.27 });
  const swivel = b.group(g, 'Five-caster swivel chair', -10.31, 0, 7.86, -Math.PI / 2 + 0.09);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5, x = 0.277 * Math.cos(a), z = 0.277 * Math.sin(a);
    b.strut(swivel, [0, 0.115, 0], [x, 0.055, z], 0.024, steel);
    b.cyl(swivel, x, 0.041, z, 0.037, 0.037, 0.028, dark, { rx: Math.PI / 2 });
  }
  b.cyl(swivel, 0, 0.238, 0, 0.039, 0.047, 0.273, chrome);
  b.rbox(swivel, 0, 0.408, 0, 0.458, 0.108, 0.405, 0.046, '#839489');
  b.rbox(swivel, 0, 0.67, -0.192, 0.414, 0.31, 0.092, 0.043, '#849389', { rx: -0.143 });

  const vinyl = b.group(g, 'Studio vinyl and art-book credenza', -9.20, 0, 9.35, Math.PI);
  shelf(b, vinyl, 2.35, 0.585, 0.41, 2);
  for (let i = 0; i < 2; i++) books(b, vinyl, 17, -1.09, 0.04 + i * 0.2725, 0.073, 1.54, i + 5, 0.248);
  for (let i = 0; i < 3; i++) art(b, vinyl, 0.74 - i * 0.233, 0.732, 0.060 + i * 0.043,
    0.283, 0.283, t.recordSleeves[(i + 2) % t.recordSleeves.length], i * 0.08 - 0.13, false);
  b.cyl(vinyl, -0.96, 0.700, 0.038, 0.064, 0.095, 0.175, '#728e87');
  b.orb(vinyl, -0.96, 0.825, 0.038, 0.081, 0.061, 0.082, light(b));
  b.cyl(vinyl, -0.96, 0.883, 0.038, 0.050, 0.139, 0.090, '#aea081', { openEnded: true, side: THREE.DoubleSide });
  b.glowDecal(vinyl, -0.96, 0.605, 0.038, 0.64, 0.41, { horizontal: true, opacity: 0.34 });
  foliage(b, vinyl, 0.873, 0.585, 0.074, 0.30, 'ivy');
  art(b, g, -5.05, 1.64, HOME_BEDROOM_Z - 0.10, 0.49, 0.64, t.artStudyPrintMap, Math.PI);
}

export function buildHomeInteriors({ builder, textures, floor1Group, floor2Group, homeShell }) {
  const animatedParts = [];
  const rooms = [
    ['living', floor1Group, BOUNDS.homeFloor1Y, buildLiving],
    ['dining', floor1Group, BOUNDS.homeFloor1Y, buildDining],
    ['kitchen', floor1Group, BOUNDS.homeFloor1Y, buildKitchen],
    ['study', floor1Group, BOUNDS.homeFloor1Y, buildStudy],
    ['genkan', floor1Group, BOUNDS.homeGenkanY, buildGenkan],
    ['washroom', floor1Group, BOUNDS.homeFloor1Y, buildWashroom],
    ['bedroom2F', floor2Group, BOUNDS.homeFloor2Y, buildBedroom],
    ['studio2F', floor2Group, BOUNDS.homeFloor2Y, buildStudio],
  ];
  for (const [name, parent, height, build] of rooms) {
    const group = builder.group(parent, name, 0, height, 0);
    group.userData.preserveBatch = true;
    build(builder, group, textures, animatedParts, homeShell);
    builder.autoMerge(group);
    group.userData.skipAutoMerge = true;
  }
  return { animatedParts, pointLights: [] };
}
