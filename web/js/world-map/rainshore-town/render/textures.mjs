import * as THREE from 'three';
import { BOUNDS, HOME_BEDROOM_Z, HOME_HEARTH, ZONES } from './config.mjs';

const TAU = Math.PI * 2;
const JP = '"Hiragino Sans", "Yu Gothic", "Meiryo", "PingFang SC", "Microsoft YaHei", sans-serif';
const BRUSH = '"Yu Mincho", "Hiragino Mincho ProN", "MS Mincho", "Songti SC", "SimSun", ' + JP;
const SANS = '"Avenir Next", "Segoe UI", Arial, sans-serif';

function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const fract = (x) => x - Math.floor(x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => x * x * (3 - 2 * x);

function ramp(low, high, x) {
  return smooth(Math.max(0, Math.min(1, (x - low) / (high - low))));
}

// Periodic value noise, shared by maps that must agree at different resolutions.
function noiseField(columns, rows, random) {
  const values = Float32Array.from({ length: columns * rows }, random);
  return (u, v) => {
    const x = fract(u) * columns;
    const y = fract(v) * rows;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const right = (left + 1) % columns;
    const nextRow = ((top + 1) % rows) * columns;
    const row = top * columns;
    const sx = smooth(x - left);
    const sy = smooth(y - top);
    return lerp(lerp(values[row + left], values[row + right], sx),
      lerp(values[nextRow + left], values[nextRow + right], sx), sy);
  };
}

function canvas2D(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Rainshore Town needs a Canvas 2D context to generate textures.');
  return ctx;
}

function raster(ctx, sample) {
  const { width, height } = ctx.canvas;
  const image = ctx.createImageData(width, height);
  const { data } = image;
  let index = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = sample((x + 0.5) / width, v);
      data[index++] = r;
      data[index++] = g;
      data[index++] = b;
      data[index++] = a;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function fill(ctx, color, x = 0, y = 0, width = ctx.canvas.width, height = ctx.canvas.height) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, height);
}

function gradient(ctx, x0, y0, x1, y1, stops) {
  const paint = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) paint.addColorStop(at, color);
  return paint;
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function shape(ctx, color, trace) {
  ctx.beginPath();
  trace(ctx);
  ctx.fillStyle = color;
  ctx.fill();
}

function polygon(ctx, points, color) {
  shape(ctx, color, () => {
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
  });
}

function clipRect(ctx, x, y, width, height, draw) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  draw();
  ctx.restore();
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function ring(ctx, x, y, radius, color, width) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function label(ctx, value, x, y, font, color, { align = 'center', maxWidth, tracking = 0 } = {}) {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = `${tracking}px`;
  ctx.fillStyle = color;
  if (maxWidth === undefined) ctx.fillText(value, x, y);
  else ctx.fillText(value, x, y, maxWidth);
  ctx.letterSpacing = '0px';
}

const ROAD = {
  width: 2048, height: 512, minX: BOUNDS.minX, spanX: BOUNDS.size,
  minZ: ZONES.boulevard.minZ, spanZ: ZONES.boulevard.maxZ - ZONES.boulevard.minZ,
};
const roadX = (x) => (x - ROAD.minX) * ROAD.width / ROAD.spanX;
const roadY = (z) => (z - ROAD.minZ) * ROAD.height / ROAD.spanZ;
const TRACK_Z = ZONES.tramTrackZ;
const HALF_GAUGE = 1.067 / 2;
const RAIL_Z = [TRACK_Z - HALF_GAUGE, TRACK_Z + HALF_GAUGE];
const CROSSING_X = [ZONES.bridge.minX, ZONES.bridge.maxX];

function roadSurface() {
  const random = seededRandom(84821);
  const wear = noiseField(8, 19, random);
  const damp = noiseField(30, 16, random);
  const grain = noiseField(793, 215, random);
  const poolEdges = noiseField(98, 22, random);
  const pools = [
    [0.06, 0.08, 0.035, 0.048], [0.16, 0.38, 0.040, 0.083],
    [0.24, 0.94, 0.058, 0.047], [0.29, 0.19, 0.045, 0.065],
    [0.37, 0.78, 0.031, 0.102], [0.47, 0.08, 0.028, 0.059],
    [0.55, 0.35, 0.047, 0.111], [0.62, 0.91, 0.075, 0.061],
    [0.70, 0.13, 0.033, 0.064], [0.77, 0.55, 0.053, 0.091],
    [0.84, 0.32, 0.041, 0.066], [0.96, 0.87, 0.057, 0.078],
  ];
  return (ctx, roughness) => {
    const random = seededRandom(3397);
    raster(ctx, (u, v) => {
      const z = ROAD.minZ + v * ROAD.spanZ;
      const curb = 1 - ramp(0.008, 0.11, Math.min(v, 1 - v));
      const ballast = ramp(-0.06, 0.025, HALF_GAUGE - Math.abs(z - TRACK_Z));
      const weather = damp(u, v) - 0.5;
      const stone = grain(u, v) - 0.5;
      const dust = random() - 0.5;
      const tire = (1 - ramp(0.025, 0.13, Math.abs(z + 3.24)))
        + (1 - ramp(0.025, 0.14, Math.abs(z + 3.87)));
      let puddle = 0;
      const edge = (poolEdges(u, v) - 0.5) * 0.62 + weather * 0.4;
      for (const [x, y, rx, ry] of pools) {
        const dx = (u - x) / rx;
        const dy = (v - y) / ry;
        if (Math.abs(dx) > 1.24 || Math.abs(dy) > 1.24) continue;
        puddle = Math.max(puddle, 1 - ramp(0.56, 1.09, dx * dx + dy * dy + edge));
      }
      if (roughness) {
        const asphalt = 155 + weather * 24 + stone * 34 + dust * 12 - curb * 10 - tire * 5 - ballast * 8;
        const value = lerp(asphalt, 38 + weather * 26 + dust * 6, puddle);
        return [value, value, value];
      }
      const variation = weather * 10 + (wear(u, v) - 0.5) * 7 - tire * 2.5 - curb * 5 - ballast * 5;
      const aggregate = stone * 23 + dust * 9 + Math.max(0, stone + dust - 0.56) * 37;
      const tone = variation + aggregate * (1 - puddle * 0.79) - puddle * 7;
      return [38 + tone, 50 + tone, 72 + tone - ballast * 3];
    });
  };
}

function roadSetts(ctx) {
  const random = seededRandom(541);
  for (let row = 0; row < 6; row++) {
    const z = TRACK_Z - HALF_GAUGE + 0.069 + row * 0.158;
    const y = roadY(z);
    const height = roadY(z + 0.146) - y;
    for (let x = ROAD.minX - (row % 2) * 0.14; x < BOUNDS.maxX; x += 0.28) {
      const width = roadX(x + 0.267) - roadX(x);
      const shade = 48 + Math.floor(random() * 17);
      const left = roadX(x) + random() * 0.38;
      const top = y + random() * 0.65;
      fill(ctx, 'rgba(31, 42, 59, .43)', left, top, width + 1, height + 1);
      fill(ctx, `rgba(${shade}, ${shade + 3}, ${shade + 7}, .38)`, left + 1, top + 1, width - 1, height - 1);
      fill(ctx, 'rgba(110, 125, 140, .13)', left + 1, top + 1, width - 2, 1);
    }
  }
}

function roadPaint(ctx, roughness) {
  const ink = roughness ? 'rgb(119, 119, 119)' : '#dedfda';
  // Distress the paint itself so chips reveal the same surface under both maps.
  const paint = canvas2D(ctx.canvas.width, ctx.canvas.height);
  paint.scale(paint.canvas.width / ROAD.width, paint.canvas.height / ROAD.height);
  for (let bar = 0; bar < 9; bar++) {
    const z = -4.17 + bar * 0.365;
    fill(paint, ink, roadX(CROSSING_X[0]), roadY(z),
      roadX(CROSSING_X[1]) - roadX(CROSSING_X[0]), roadY(z + 0.218) - roadY(z));
  }
  fill(paint, ink, roadX(-2.97), roadY(-4.16), roadX(-2.79) - roadX(-2.97), roadY(-2.91) - roadY(-4.16));

  paint.save();
  paint.translate(roadX(-5.12), roadY(-3.53));
  paint.scale(ROAD.width / ROAD.spanX / 100, ROAD.height / ROAD.spanZ / 100);
  paint.rotate(Math.PI / 2);
  label(paint, '止', 0, 51, `900 43px ${JP}`, ink);
  label(paint, 'ま', 0, 0, `900 43px ${JP}`, ink);
  label(paint, 'れ', 0, -51, `900 43px ${JP}`, ink);
  paint.restore();

  for (let x = -16.1; x < 16.2; x += 2.22) {
    if (x + 0.92 > -3.25 && x < 0.8) continue;
    fill(paint, roughness ? '#777777' : '#8e969a', roadX(x), roadY(-2.826),
      roadX(x + 0.92) - roadX(x), roadY(-2.784) - roadY(-2.826));
  }

  paint.globalCompositeOperation = 'destination-out';
  const random = seededRandom(3721);
  for (let i = 0; i < 22000; i++) {
    const x = random() * ROAD.width;
    const y = random() * ROAD.height;
    const size = random();
    fill(paint, 'rgba(0, 0, 0, .43)', x, y, 0.5 + size * 2.1, 0.55 + size * 2.9);
  }
  ctx.drawImage(paint.canvas, 0, 0, ROAD.width, ROAD.height);
}

function roadHardware(ctx, roughness) {
  for (const z of RAIL_Z) {
    const y = roadY(z);
    const px = ROAD.height / ROAD.spanZ;
    fill(ctx, roughness ? '#5b5b5b' : '#273244', 0, y - px * 0.059, ROAD.width, px * 0.118);
    fill(ctx, roughness ? '#3c3c3c' : '#354153', 0, y - px * 0.034, ROAD.width, px * 0.068);
    fill(ctx, roughness ? '#2d2d2d' : '#77838e', 0, y - px * 0.023, ROAD.width, px * 0.046);
    fill(ctx, roughness ? '#292929' : '#a7b3bd', 0, y - px * 0.014, ROAD.width, px * 0.008);
    fill(ctx, roughness ? '#343434' : '#4a525b', 0, y + px * 0.014, ROAD.width, px * 0.009);
  }
  for (const [z, start] of [[-4.34, -15.7], [-0.73, -13.8]]) {
    for (let x = start; x < 16.5; x += 4.18) {
      if (x > -3.1 && x < 0.5) continue;
      const left = roadX(x);
      const y = roadY(z);
      fill(ctx, roughness ? '#595959' : '#363c45', left, y, 27, 9);
      fill(ctx, roughness ? '#222222' : '#263248', left + 2, y + 1, 23, 7);
      for (let slot = 0; slot < 6; slot++) {
        fill(ctx, roughness ? '#3b3b3b' : '#4a535c', left + 3 + slot * 4, y + 1, 1.5, 7);
      }
    }
  }
}

function drawRoad(ctx, surface, roughness) {
  surface(ctx, roughness);
  ctx.scale(ctx.canvas.width / ROAD.width, ctx.canvas.height / ROAD.height);
  if (!roughness) roadSetts(ctx);
  roadPaint(ctx, roughness);
  roadHardware(ctx, roughness);
}

// Each course closes around the U seam. An even number of courses keeps the
// running bond continuous through the V seam.
function masonry(columns, rows, width, height, random, irregularity = 0) {
  const courses = Array.from({ length: rows }, () => {
    const cuts = Array.from({ length: columns + 1 }, (_, i) => i / columns);
    for (let i = 1; i < columns; i++) cuts[i] += (random() - 0.5) * irregularity / columns;
    return { cuts, tones: Float32Array.from({ length: columns }, random) };
  });
  const shape = noiseField(29, 17, random);
  const courseShape = noiseField(11, 9, random);
  return (u, v) => {
    const vWarp = ramp(0.004, 0.044, Math.min(v, 1 - v));
    const uWarp = ramp(0.003, 0.034, Math.min(u, 1 - u));
    const warpedV = fract(v + (courseShape(u, v) - 0.5) * irregularity * vWarp * 0.018);
    const row = Math.floor(warpedV * rows);
    const x = fract(u + (row % 2) * 0.5 / columns + (shape(u, v) - 0.5) * irregularity * uWarp * 0.011);
    const { cuts, tones } = courses[row];
    let column = 0;
    while (x >= cuts[column + 1]) column++;
    const top = fract(warpedV * rows) * height / rows;
    const bottom = height / rows - top;
    const left = (x - cuts[column]) * width;
    const right = (cuts[column + 1] - x) * width;
    return { edge: Math.min(top, bottom, left, right), upper: Math.min(top, left), tone: tones[column] };
  };
}

function drawSidewalk(ctx) {
  const random = seededRandom(781);
  const blocks = masonry(4, 6, 512, 512, random, 0.06);
  const stains = noiseField(19, 15, random);
  const mineral = noiseField(171, 167, random);
  raster(ctx, (u, v) => {
    const { edge, upper, tone } = blocks(u, v);
    const chips = (mineral(u, v) - 0.5) * 19 + (random() - 0.5) * 14;
    const slab = 117 + (tone - 0.5) * 14 + (stains(u, v) - 0.5) * 13 + chips;
    const bevel = (1 - ramp(2, 4.4, upper)) * 23;
    const value = lerp(64 + chips * 0.34, slab + bevel, ramp(1, 2.35, edge));
    return [value, value + 12, value + 22];
  });
}

function stoneSurface() {
  const random = seededRandom(23811);
  const blocks = masonry(7, 6, 1024, 512, random, 0.75);
  const cloud = noiseField(37, 26, random);
  const mineral = noiseField(199, 101, random);
  const moss = noiseField(53, 21, random);
  return (ctx, bump) => {
    const random = seededRandom(42369);
    raster(ctx, (u, v) => {
      const { edge, upper, tone } = blocks(u, v);
      const texture = (mineral(u, v) - 0.5) * 25 + (cloud(u, v) - 0.5) * 24;
      const grains = (random() - 0.5) * 13;
      const face = ramp(1.7, 5.8, edge + texture * 0.038);
      if (bump) {
        const value = lerp(40 + texture * 0.44, 184 + tone * 36 + texture + grains * 0.32, face);
        return [value, value, value];
      }
      // A little dampness crosses the repeat boundary before fading into the dry face.
      const damp = Math.max(ramp(0.69, 0.90, v), 1 - ramp(0, 0.07, v));
      const algae = damp * ramp(0.35, 0.80, moss(u, v) + (1 - face) * 0.16);
      const bevel = (1 - ramp(3, 8, upper)) * 11;
      const stone = 115 + (tone - 0.5) * 41 + texture + grains + bevel;
      const value = lerp(64 + texture * 0.41, stone, face) - damp * 18;
      return [value - algae * 19, value + 9 + algae * 7, value + 20 - algae * 33];
    });
  };
}

function drawWood(ctx, charred) {
  const random = seededRandom(charred ? 15701 : 49573);
  const planks = charred ? 9 : 6;
  const tones = Float32Array.from({ length: planks }, random);
  const warp = noiseField(5, 13, random);
  const pores = noiseField(23, 189, random);
  const stripes = noiseField(7, 87, random);
  const knots = [[0.20, 0.24], [0.71, 0.46], [0.48, 0.81]];
  raster(ctx, (u, v) => {
    const along = charred ? v : u;
    const across = charred ? u : v;
    const plank = across * planks;
    const edge = Math.min(fract(plank), 1 - fract(plank)) * 512 / planks;
    let fiber = across + (warp(along, across) - 0.5) * 0.028;
    let rings = 0;
    for (const [x, y] of knots) {
      const dx = (fract(along - x + 0.5) - 0.5) * 8;
      const dy = (fract(across - y + 0.5) - 0.5) * 28;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const fade = 1 - ramp(0.13, 1.2, distance);
      fiber += fade * (across < y ? -1 : 1) * 0.011;
      rings += fade * (Math.sin(distance * 32) - 0.7);
    }
    const grain = stripes(along, fiber) - 0.5;
    const pits = pores(along, fiber) - 0.5;
    const dust = random() - 0.5;
    const tone = tones[Math.floor(plank)] - 0.5;
    const face = ramp(0.7, 2.3, edge);
    if (charred) {
      const split = ramp(0.13, 0.48, -pits);
      const silver = Math.max(0, grain - 0.12) * 28;
      const value = lerp(37, 54 + grain * 24 + pits * 8 + tone * 13 + rings * 3 - split * 9 + dust * 4 + silver, face);
      return [value + silver * 0.28, value + 4, value + 14 - silver * 0.6 - tone * 7 * face];
    }
    const wood = grain * 34 + pits * 16 + tone * 32 + rings * 9 + dust * 6;
    const bevel = (1 - ramp(1, 4.5, edge)) * 14;
    return [lerp(105, 189 + wood + bevel, face), lerp(69, 135 + wood + bevel, face),
      lerp(43, 83 + wood * 0.77 + bevel, face)];
  });
}

function drawTatami(ctx) {
  const random = seededRandom(6573);
  const rush = noiseField(9, 154, random);
  const dye = noiseField(21, 19, random);
  raster(ctx, (u, v) => {
    const column = Math.floor(u * 96);
    const reed = Math.cos(TAU * (v * 128 + (column % 2) * 0.5));
    const thread = Math.sin(TAU * u * 96);
    const grain = (rush(u, v) - 0.5) * 27 + (random() - 0.5) * 9;
    const straw = reed * 14 + thread * 6 + grain;
    const distance = Math.min(u, 1 - u);
    const mat = ramp(0.041, 0.046, distance);
    const seam = 1 - ramp(0.001, 0.004, Math.abs(distance - 0.035));
    const stitch = (1 - ramp(0.0006, 0.0019, Math.abs(distance - 0.025)))
      * ramp(0.5, 0.88, Math.sin(TAU * v * 64));
    const brocade = Math.cos(TAU * v * 16) * Math.cos(TAU * u * 80) * 5;
    const fabric = 44 + seam * 9 + stitch * 17 + brocade + (dye(u, v) - 0.5) * 10 + reed * 2 + thread * 2;
    return [lerp(fabric, 200 + straw, mat), lerp(fabric + 14, 191 + straw, mat),
      lerp(fabric + 12, 143 + straw * 0.69, mat)];
  });
}

function drawPlaster(ctx) {
  const random = seededRandom(4398);
  const cloudy = noiseField(12, 13, random);
  const trowel = noiseField(19, 67, random);
  const pores = noiseField(131, 151, random);
  raster(ctx, (u, v) => {
    const mottling = cloudy(u, v) - 0.5;
    const scrape = trowel(u + v, v + mottling * 0.036) - 0.5;
    const pore = pores(u, v) - 0.5;
    const value = mottling * 12 + scrape * 8 + pore * 5 - ramp(0.22, 0.48, -pore) * 9
      + (random() - 0.5) * 4;
    return [221 + value, 214 + value, 202 + value];
  });
}

function drawBrick(ctx) {
  const random = seededRandom(3087);
  const blocks = masonry(5, 12, 512, 512, random, 0.18);
  const kiln = noiseField(53, 48, random);
  const grit = noiseField(189, 173, random);
  raster(ctx, (u, v) => {
    const { edge, upper, tone } = blocks(u, v);
    const pits = grit(u, v) - 0.5;
    const cloud = kiln(u, v) - 0.5;
    const face = ramp(2.0, 4.4, edge + cloud * 2);
    const core = (tone - 0.5) * 36 + cloud * 28 + pits * 19 + (random() - 0.5) * 14;
    const mortar = 162 + cloud * 22 + pits * 21 - (1 - ramp(0, 3, edge)) * 13;
    const rim = (1 - ramp(3, 6, upper)) * 10;
    return [lerp(mortar + 18, 151 + core + rim, face), lerp(mortar + 11, 81 + core * 0.78 + rim, face),
      lerp(mortar - 3, 65 + core * 0.60 + rim, face)];
  });
}

function drawRoof(ctx) {
  const random = seededRandom(4497);
  const clay = noiseField(41, 43, random);
  const granular = noiseField(184, 179, random);
  const panels = masonry(8, 8, 512, 512, random);
  raster(ctx, (u, v) => {
    const row = fract(v * 8);
    const curve = fract(u * 8);
    const roll = 0.5 + 0.5 * Math.cos(TAU * curve);
    const crest = ramp(0.63, 0.99, roll);
    const highlightDistance = fract(curve - 0.095 + 0.5) - 0.5;
    const glaze = Math.exp(-(highlightDistance ** 2) / 0.005);
    const lap = ramp(0.025, 0.15, row) * (1 - ramp(0.95, 1, row));
    const lip = ramp(0.82, 0.91, row) * (1 - ramp(0.965, 1, row));
    const { tone } = panels(u, v);
    const clayTone = (clay(u, v) - 0.5) * 10 + (granular(u, v) - 0.5) * 6 + (random() - 0.5) * 5;
    const body = 43 + crest * 20 + glaze * 13 + clayTone + (tone - 0.5) * 8 + lip * 19;
    const value = lerp(35 + clayTone * 0.57, body, lap);
    return [value, value + 10, value + 23 + crest * 5 * lap];
  });
}

function drawSoil(ctx) {
  const random = seededRandom(76008);
  const clods = noiseField(67, 59, random);
  const grit = noiseField(219, 197, random);
  const beds = noiseField(8, 21, random);
  raster(ctx, (u, v) => {
    const moisture = beds(u, v) - 0.5;
    const furrow = Math.sin(TAU * (v * 8 + moisture * 0.48));
    const clump = clods(u, v) - 0.5;
    const grain = grit(u, v) - 0.5;
    const mulch = ramp(0.23, 0.46, grain) * ramp(-0.08, 0.35, clump);
    const tone = 57 + furrow * 4 + moisture * 18 + clump * 22 + grain * 17 + (random() - 0.5) * 12;
    return [tone + mulch * 42, tone * 0.85 + mulch * 24, tone * 0.73 + mulch * 15];
  });
}

function recordGrooves(ctx, x, y, radius, color) {
  for (const fraction of [1, 0.83, 0.68, 0.52]) {
    ring(ctx, x, y, radius * fraction, color, fraction === 1 ? 2.6 : 1.35);
  }
  ellipse(ctx, x, y, radius * 0.32, radius * 0.32, color);
}

function neonStroke(ctx, color, core, width, trace) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.stroke();
  ctx.shadowBlur = 5;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = core;
  ctx.lineWidth = width * 0.39;
  ctx.stroke();
  ctx.restore();
}

function drawTramTimetable(ctx) {
  fill(ctx, '#4f3f31');
  fill(ctx, gradient(ctx, 0, 12, 0, 500, [[0, '#f3d9a6'], [0.51, '#fff0ce'], [1, '#ecd3a7']]),
    8, 8, 240, 496);
  fill(ctx, '#334b40', 8, 8, 240, 46);
  label(ctx, '雨岸電鉄', 128, 31, `800 23px ${JP}`, '#fff0cb', { tracking: 3.2 });
  label(ctx, '雨岸通り', 128, 86, `800 31px ${JP}`, '#3a2b24', { tracking: 4 });
  label(ctx, 'AMANE-DORI', 128, 116, `700 12px ${SANS}`, '#6a4f38', { tracking: 2.4 });
  fill(ctx, '#b7956d', 21, 134, 214, 1);

  const route = [[45, '港口'], [128, '雨岸通り'], [211, '運河前']];
  line(ctx, [[45, 161], [211, 161]], '#496454', 3.5);
  for (const [x, station] of route) {
    const current = x === 128;
    ellipse(ctx, x, 161, 6, 6, current ? '#99492c' : '#496454');
    ellipse(ctx, x, 161, 2.6, 2.6, '#ffecc9');
    label(ctx, station, x, 184, `700 12px ${JP}`, current ? '#8c3d27' : '#394c40');
  }

  fill(ctx, '#674c39', 21, 207, 214, 25);
  label(ctx, '時刻表', 31, 219, `800 13px ${JP}`, '#fff2d5', { align: 'left', tracking: 1 });
  label(ctx, '平日', 224, 219, `700 11px ${JP}`, '#fff2d5', { align: 'right' });
  fill(ctx, '#d7bd95', 21, 232, 214, 17);
  label(ctx, '時', 41, 240.5, `700 11px ${JP}`, '#48372a');
  label(ctx, '分', 72, 240.5, `700 11px ${JP}`, '#48372a', { align: 'left' });
  const timetables = ['08   28   48', '02   14   26   38   50', '04   16   28   40   52',
    '05   20   35   50', '06   26   46', '10   30   50'];
  for (let hour = 6; hour <= 22; hour++) {
    const row = hour - 6;
    const y = 249 + row * 14;
    const times = hour === 6 ? timetables[0] : hour <= 8 ? timetables[hour - 6]
      : hour < 17 ? timetables[3] : hour < 20 ? timetables[4] : timetables[5];
    if (row % 2 === 0) fill(ctx, 'rgba(141, 104, 69, .10)', 21, y, 214, 14);
    fill(ctx, 'rgba(120, 87, 54, .24)', 21, y + 13, 214, 1);
    label(ctx, String(hour).padStart(2, '0'), 41, y + 7, `700 11px ${SANS}`, '#4c382b');
    label(ctx, times, 71, y + 7, `600 11px ${SANS}`, '#4c382b', { align: 'left', tracking: 0.8 });
  }
  line(ctx, [[61, 232], [61, 487]], '#ad8b66', 1);
  ctx.strokeStyle = '#ad8b66';
  ctx.lineWidth = 1;
  ctx.strokeRect(21.5, 232.5, 213, 254);
}

function drawWindow(ctx) {
  fill(ctx, '#3b2a26');
  ctx.save();
  ctx.beginPath();
  ctx.rect(13, 13, 486, 486);
  ctx.clip();
  const room = ctx.createRadialGradient(278, 211, 21, 257, 242, 338);
  room.addColorStop(0, '#ffcc80');
  room.addColorStop(0.46, '#d28a52');
  room.addColorStop(1, '#624034');
  fill(ctx, room);

  fill(ctx, 'rgba(62, 34, 29, .44)', 54, 225, 164, 274);
  const random = seededRandom(11954);
  const books = ['#78504a', '#6b4d3e', '#875746', '#986644', '#5e4540'];
  for (let shelf = 0; shelf < 4; shelf++) {
    const y = 279 + shelf * 59;
    fill(ctx, 'rgba(65, 42, 33, .64)', 55, y, 159, 7);
    for (let x = 64; x < 201; x += 11 + random() * 7) {
      const height = 16 + random() * 32;
      fill(ctx, books[Math.floor(random() * books.length)], x, y - height, 9 + random() * 3, height);
      fill(ctx, 'rgba(255, 204, 123, .22)', x + 1, y - height + 4, 7, 1);
    }
  }
  line(ctx, [[306, 12], [306, 129]], 'rgba(75, 47, 37, .62)', 3.5);
  const lamplight = ctx.createRadialGradient(304, 174, 6, 304, 174, 105);
  lamplight.addColorStop(0, 'rgba(255, 226, 166, .82)');
  lamplight.addColorStop(1, 'rgba(255, 198, 115, 0)');
  fill(ctx, lamplight);
  ellipse(ctx, 306, 168, 27, 8, '#ffe3a1');
  ctx.beginPath();
  ctx.moveTo(271, 165);
  ctx.quadraticCurveTo(277, 139, 299, 132);
  ctx.quadraticCurveTo(307, 127, 314, 132);
  ctx.quadraticCurveTo(337, 141, 342, 165);
  ctx.quadraticCurveTo(304, 173, 271, 165);
  ctx.fillStyle = '#895a42';
  ctx.fill();

  fill(ctx, 'rgba(255, 215, 178, .20)');
  for (let x = -12; x < 520; x += 25) {
    const heavy = 1 - ramp(62, 206, Math.min(x, 512 - x));
    const cloth = gradient(ctx, x, 0, x + 26, 0, [
      [0, `rgba(121, 77, 65, ${0.10 + heavy * 0.20})`],
      [0.35, `rgba(255, 225, 190, ${0.12 + heavy * 0.46})`],
      [0.67, `rgba(255, 216, 172, ${0.02 + heavy * 0.22})`],
      [1, `rgba(121, 77, 65, ${0.10 + heavy * 0.20})`],
    ]);
    ctx.beginPath();
    ctx.moveTo(x, 13);
    ctx.bezierCurveTo(x + 8, 156, x - 9, 341, x + 2, 499);
    ctx.lineTo(x + 29, 499);
    ctx.bezierCurveTo(x + 16, 341, x + 34, 156, x + 26, 13);
    ctx.closePath();
    ctx.fillStyle = cloth;
    ctx.fill();
  }
  fill(ctx, gradient(ctx, 0, 13, 0, 58, [[0, 'rgba(68, 41, 31, .66)'], [1, 'rgba(68, 41, 31, 0)']]),
    13, 13, 486, 45);
  ctx.restore();
  ctx.strokeStyle = '#8b624a';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(12, 12, 488, 488);
  fill(ctx, '#805742', 10, 486, 492, 7);
  fill(ctx, '#4c342c', 10, 493, 492, 9);
}

function drawGlow(ctx) {
  const random = seededRandom(137);
  raster(ctx, (u, v) => {
    const distance = Math.hypot(u - 0.5, v - 0.5) * 2;
    const gaussian = Math.exp(-4.6 * distance * distance);
    const alpha = gaussian * (1 - ramp(0.69, 0.99, distance));
    // Dither within one 8-bit alpha step to smooth the fade on gradient tails.
    return [255, 249, 235, alpha * 255 + random() - 0.5];
  });
}

function drawSteam(ctx) {
  const random = seededRandom(26731);
  const drift = noiseField(17, 19, random);
  const vapor = [
    [0.30, 0.58, 0.245, 0.19, 0.36], [0.44, 0.55, 0.23, 0.23, 0.50],
    [0.57, 0.43, 0.23, 0.27, 0.61], [0.71, 0.44, 0.23, 0.19, 0.36],
    [0.49, 0.33, 0.18, 0.19, 0.27], [0.72, 0.62, 0.22, 0.135, 0.16],
  ];
  raster(ctx, (u, v) => {
    const eddy = (drift(u, v) - 0.5) * 0.11;
    let transmission = 1;
    for (const [x, y, rx, ry, density] of vapor) {
      const dx = (u - x) / rx;
      const dy = (v - y) / ry;
      const falloff = 1 - ramp(0.05, 1.24, dx * dx + dy * dy + eddy);
      transmission *= 1 - density * falloff;
    }
    return [255, 255, 255, 255 * (1 - transmission) + random() - 0.5];
  });
}

function drawAsphaltTile(ctx, roughness) {
  const random = seededRandom(9127);
  const moisture = noiseField(9, 11, random);
  const aggregate = noiseField(184, 209, random);
  const mottling = noiseField(38, 32, random);
  raster(ctx, (u, v) => {
    const damp = ramp(0.40, 0.76, moisture(u, v) + (mottling(u, v) - 0.5) * 0.14);
    const grain = (aggregate(u, v) - 0.5) * 19 + (random() - 0.5) * 9;
    const tone = grain * (1 - 0.55 * damp) + (mottling(u, v) - 0.5) * 8 - damp * 5 + 2;
    if (!roughness) return [38 + tone, 50 + tone, 72 + tone];
    const value = lerp(156 + grain, 56 + grain * 0.4, damp);
    return [value, value, value];
  });
}

// Paint in metres. With CanvasTexture's default flipY, the north edge lands at
// v=1 on PlaneGeometry after rotation about X by -PI/2.
function setWorldCoordinates(ctx, { minX, maxX, minZ, maxZ }) {
  ctx.scale(ctx.canvas.width / (maxX - minX), ctx.canvas.height / (maxZ - minZ));
  ctx.translate(-minX, -minZ);
}

function lightGradient(ctx, color, stops) {
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [at, alpha] of stops) glow.addColorStop(at, `rgba(${color.join(',')}, ${alpha})`);
  return glow;
}

function paintLightPool(ctx, x, y, rx, ry, [r, g, b], strength, skew = 0) {
  const color = [r, g, b];
  ctx.save();
  ctx.transform(1, 0, skew, 1, x, y);
  ctx.scale(rx, ry);
  fill(ctx, lightGradient(ctx, color, [
    [0, strength], [0.23, strength * 0.79], [0.50, strength * 0.37],
    [0.78, strength * 0.10], [1, 0],
  ]), -1, -1, 2, 2);
  ctx.restore();

  const random = seededRandom(Math.round(x * 10657 + y * 83909 + r * 521 + b + rx * 1009));
  const strokes = Math.floor(8 + rx * ry * 1.4);
  const tint = Array.from({ length: 12 }, (_, i) => `rgba(${r},${g},${b},${strength * (0.10 + i * 0.064)})`);
  for (let i = 0; i < strokes; i++) {
    const angle = random() * TAU;
    const radius = Math.sqrt(random()) * 0.94;
    const dy = Math.sin(angle) * ry * radius;
    const px = x + Math.cos(angle) * rx * radius + skew * dy;
    const py = y + dy;
    const width = lerp(0.06, 0.32, random() ** 1.6);
    const height = lerp(0.006, 0.035, random());
    const alpha = Math.floor((1 - radius * 0.72) * (0.24 + random() * 0.76) * tint.length);
    polygon(ctx, [[px, py], [px + width * 0.36, py - height], [px + width, py - height * 0.28],
      [px + width * 0.83, py + height * 0.58], [px + width * 0.23, py + height]], tint[alpha]);
  }
}

function aggregateGrains(ctx, x, z, width, depth, count, random, palette, size = 0.018) {
  for (let i = 0; i < count; i++) {
    const gx = x + random() * width;
    const gz = z + random() * depth;
    const n = size * (0.24 + random() ** 1.6);
    fill(ctx, palette[Math.floor(random() * palette.length)], gx, gz, n, n * (0.5 + random() * 0.66));
  }
}

const STONE_GRAIN = ['#f3f3df26', '#c0cdd347', '#3a475a45', '#46546436'];
const PAVER_TONES = ['#6d7a85', '#717e89', '#74818b', '#78858f', '#7c8892'];
const COURT_TONES = ['#586572', '#5b6875', '#5f6c79', '#64717e', '#687582'];

function layPavers(ctx, x, z, width, depth, slabW, slabD, shades, random, {
  mortar = '#43505f', light = '#d5dcd84c', bevel = 0.009, joint = 0.017, stagger = 0.5,
} = {}) {
  clipRect(ctx, x, z, width, depth, () => {
    fill(ctx, mortar, x, z, width, depth);
    for (let row = 0; z + row * slabD < z + depth; row++) {
      const top = z + row * slabD + joint * 0.5;
      for (let left = x - (row % 2) * slabW * stagger; left < x + width; left += slabW) {
        const faceX = left + joint * 0.5;
        const w = slabW - joint;
        const d = slabD - joint;
        const shade = shades[Math.floor(random() * shades.length)];
        fill(ctx, shade, faceX, top, w, d);
        fill(ctx, light, faceX, top, w, bevel);
        fill(ctx, light, faceX, top + bevel, bevel, d - bevel);
        fill(ctx, '#27344448', faceX + w - bevel, top + bevel, bevel, d - bevel);
        fill(ctx, '#27344448', faceX, top + d - bevel, w, bevel);
      }
    }
  });
}

function puddle(ctx, x, z, rx, ry, random, stone) {
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(rx, ry);
  const outline = Array.from({ length: 10 }, (_, i) => {
    const angle = i * TAU / 10;
    const radius = 0.62 + random() * 0.46;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  });
  const edge = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  shape(ctx, lightGradient(ctx, stone ? [49, 65, 82] : [22, 33, 52], [[0, 0.36], [0.63, 0.28], [1, 0.04]]), () => {
    ctx.moveTo(...edge(outline.at(-1), outline[0]));
    for (let i = 0; i < outline.length; i++) {
      ctx.quadraticCurveTo(...outline[i], ...edge(outline[i], outline[(i + 1) % outline.length]));
    }
    ctx.closePath();
  });
  ctx.restore();
}

function wornStripe(ctx, x, z, width, depth, color, random, pats) {
  clipRect(ctx, x, z, width, depth, () => {
    fill(ctx, color, x, z, width, depth);
    aggregateGrains(ctx, x, z, width, depth, pats, random, ['#3541564c', '#32425982', '#f7f0d85e'], 0.031);
    for (let i = 0; i < pats / 11; i++) {
      const px = x + random() * width;
      const pz = z + random() * depth;
      fill(ctx, '#3641555c', px, pz, 0.042 + random() * 0.18, 0.007 + random() * 0.012);
    }
  });
}

function drawBoulevard(ctx) {
  const { boulevard: street, northSidewalk: walk, promenade: prom, tramTrackZ } = ZONES;
  const { minX, size } = BOUNDS;
  const streetDepth = street.maxZ - street.minZ;
  const random = seededRandom(20151);
  fill(ctx, '#2e3a50');
  setWorldCoordinates(ctx, { minX, maxX: BOUNDS.maxX, minZ: walk.minZ, maxZ: prom.maxZ });
  fill(ctx, gradient(ctx, 0, street.minZ, 0, street.maxZ,
    [[0, '#222d42'], [0.53, '#2e3a50'], [1, '#263248']]), minX, street.minZ, size, streetDepth);
  layPavers(ctx, minX, walk.minZ, size, walk.maxZ - walk.minZ, 0.68, 0.416, PAVER_TONES, random);
  layPavers(ctx, minX, prom.minZ, size, prom.maxZ - prom.minZ, 0.72, 0.315, PAVER_TONES, random);
  for (const [z, depth] of [[walk.minZ, walk.maxZ - walk.minZ], [prom.minZ, prom.maxZ - prom.minZ]]) {
    clipRect(ctx, minX, z, size, depth, () => {
      for (let i = 0; i < 42; i++) puddle(ctx, minX + random() * size, z + random() * depth,
        0.10 + random() * 0.43, 0.05 + random() * 0.18, random, true);
      aggregateGrains(ctx, minX, z, size, depth, 9000, random, STONE_GRAIN);
    });
  }
  layPavers(ctx, minX, walk.maxZ - 0.14, size, 0.14, 0.83, 0.15, PAVER_TONES, random, { joint: 0.015 });
  layPavers(ctx, minX, prom.minZ, size, 0.118, 0.83, 0.128, PAVER_TONES, random, { joint: 0.015 });
  fill(ctx, '#9ba6ae99', minX, walk.maxZ - 0.016, size, 0.016);
  fill(ctx, '#aab7bc80', minX, prom.minZ, size, 0.013);

  clipRect(ctx, minX, street.minZ, size, streetDepth, () => {
    for (let i = 0; i < 140; i++) {
      const x = minX + random() * size;
      const z = street.minZ + random() * streetDepth;
      const rx = 0.11 + random() ** 2 * 0.73;
      const rz = 0.04 + random() * 0.24;
      puddle(ctx, x, z, rx, rz, random, false);
      if (i % 4 !== 0) continue;
      for (const scale of [0.19, 0.38, 0.66]) {
        ctx.beginPath();
        ctx.ellipse(x + rx * 0.21, z - rz * 0.14, rx * scale * 0.6, rz * scale, 0,
          0.23 * i, 0.23 * i + Math.PI * 1.45);
        ctx.strokeStyle = '#a3bdd735';
        ctx.lineWidth = 0.007;
        ctx.stroke();
      }
    }
    aggregateGrains(ctx, minX, street.minZ, size, streetDepth, 35000, random,
      ['#adb7c342', '#748aa749', '#a09a8c33', '#1e293f66'], 0.023);
    for (const z of [-4.22, -0.78]) wornStripe(ctx, minX, z - 0.024, size, 0.048, '#cdd3d2', random, 2400);
    for (let bar = 0; bar < 7; bar++) {
      wornStripe(ctx, -2.55, -4.11 + bar * 0.465, 2.70, 0.245, '#dfdbcd', random, 540);
    }
    for (const z of [tramTrackZ - 0.53, tramTrackZ + 0.53]) {
      fill(ctx, '#263244', minX, z - 0.064, size, 0.128);
      aggregateGrains(ctx, minX, z - 0.064, size, 0.128, 1800, random, STONE_GRAIN, 0.029);
      fill(ctx, '#202c41', minX, z - 0.021, size, 0.042);
      fill(ctx, '#7b8996', minX, z - 0.026, size, 0.012);
      fill(ctx, '#76838f', minX, z + 0.018, size, 0.011);
      fill(ctx, '#b9c4c64d', minX, z - 0.028, size, 0.006);
    }
    wornStripe(ctx, 9.8, -0.69, 3, 0.066, '#dabd62', random, 160);
  });
}

function drawBoulevardGlow(ctx) {
  const { northSidewalk: walk, promenade: prom } = ZONES;
  const { minX } = BOUNDS;
  fill(ctx, '#000000');
  setWorldCoordinates(ctx, { minX, maxX: BOUNDS.maxX, minZ: walk.minZ, maxZ: prom.maxZ });
  paintLightPool(ctx, -12.8, -4.6, 3.85, 4.15, [252, 178, 102], 0.78, 0.15);
  paintLightPool(ctx, -9.1, -4.7, 2.05, 2.55, [246, 122, 105], 0.56, 0.20);
  paintLightPool(ctx, -5.7, -4.5, 4.18, 3.62, [252, 228, 178], 0.68, -0.10);
  paintLightPool(ctx, -5.7, -4.5, 3.92, 3.45, [138, 218, 210], 0.36, -0.29);
  paintLightPool(ctx, -1.2, -3.8, 2.38, 2.48, [248, 198, 138], 0.44);
  paintLightPool(ctx, -1.2, -0.9, 2.75, 2.48, [248, 198, 138], 0.52);
  paintLightPool(ctx, 1.9, -4.5, 3.35, 3.22, [248, 138, 142], 0.62, 0.15);
  paintLightPool(ctx, 1.9, -4.5, 2.95, 2.52, [250, 188, 126], 0.42, -0.42);
  paintLightPool(ctx, 8.3, -4.6, 3.68, 3.38, [132, 218, 224], 0.64, -0.16);
  paintLightPool(ctx, 12.0, -4.6, 1.98, 2.68, [244, 134, 110], 0.54, 0.19);
  paintLightPool(ctx, 11.3, -0.3, 3.18, 2.85, [252, 204, 142], 0.62);
  for (const x of [-9, -3.5, 4.5, 13.5]) paintLightPool(ctx, x, -0.2, 2.05, 1.85, [248, 202, 136], 0.44);
}

function drawLawn(ctx, x, z, width, depth, blades, random) {
  fill(ctx, gradient(ctx, x, z, x + width, z + depth,
    [[0, '#354d42'], [0.48, '#425c4c'], [1, '#374e42']]), x, z, width, depth);
  clipRect(ctx, x, z, width, depth, () => {
    for (let i = 0; i < 74; i++) {
      const px = x + random() * width;
      const pz = z + random() * depth;
      ellipse(ctx, px, pz, 0.05 + random() * 0.46, 0.04 + random() * 0.16,
        i % 2 ? '#b7ba6b0b' : '#263b3520');
    }
    const tips = ['#90a07945', '#b1b79036', '#20373175', '#55774a75'];
    for (let i = 0; i < blades; i++) {
      const gx = x + random() * width;
      const gz = z + random() * depth;
      const h = 0.011 + random() * 0.031;
      polygon(ctx, [[gx, gz], [gx + h * 0.36, gz - h], [gx + h * 0.42, gz]], tips[i % tips.length]);
    }
  });
}

function drawGravelCourt(ctx, random) {
  const x = 2;
  const z = 9.4;
  const w = 6.6;
  const d = 5.8;
  clipRect(ctx, x, z, w, d, () => {
    fill(ctx, gradient(ctx, x, z, x + w, z + d, [[0, '#899498'], [0.55, '#7c868a'], [1, '#717d81']]), x, z, w, d);
    for (let i = 0; i < 41; i++) {
      for (const [offset, color, weight] of [[0.024, '#4b595e50', 0.033], [0, '#d5dcd454', 0.024]]) {
        const r = 0.29 + i * 0.137 + offset;
        ctx.beginPath();
        ctx.ellipse(5.18, 12.12, r * 1.15, r * 0.81, -0.11, 0, TAU);
        ctx.strokeStyle = color;
        ctx.lineWidth = weight;
        ctx.stroke();
      }
    }
    aggregateGrains(ctx, x, z, w, d, 13500, random, ['#e3e1cc71', '#65727680', '#36464e55', '#adb6b681'], 0.032);
  });
}

function stepPath(ctx, points, random) {
  const curve = new THREE.SplineCurve(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const count = Math.max(1, Math.round(curve.getLength() / 0.59));
  const steps = curve.getSpacedPoints(count);
  for (let i = 0; i < steps.length; i++) {
    const { x, y } = steps[i];
    const direction = curve.getTangent(i / count);
    const corners = Array.from({ length: 9 }, (_, j) => {
      const angle = j / 9 * TAU;
      const radius = 0.8 + random() * 0.23;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(direction.y, direction.x) + Math.PI / 2 + (random() - 0.5) * 0.35);
    ctx.scale(0.32 + random() * 0.13, 0.20 + random() * 0.045);
    polygon(ctx, corners.map(([a, b]) => [a + 0.07, b + 0.16]), '#2b3a436c');
    polygon(ctx, corners, '#a3aaab');
    polygon(ctx, corners.map(([a, b]) => [a * 0.95, b * 0.9 + 0.026]),
      gradient(ctx, 0, -1, 0, 1, [[0, '#919da2'], [1, '#737f85']]));
    ctx.save();
    ctx.clip();
    aggregateGrains(ctx, -1, -1, 2, 2, 115, random, STONE_GRAIN, 0.058);
    ctx.restore();
    ctx.restore();
  }
}

function drawSouthYard(ctx) {
  const { minX, maxX, maxZ, size } = BOUNDS;
  const minZ = ZONES.canal.maxZ;
  const random = seededRandom(58931);
  setWorldCoordinates(ctx, { minX, maxX, minZ, maxZ });
  layPavers(ctx, minX, minZ, size, maxZ - minZ, 0.86, 0.49, COURT_TONES, random);
  aggregateGrains(ctx, minX, minZ, size, maxZ - minZ, 28000, random, STONE_GRAIN);
  layPavers(ctx, -2.5, minZ, 18.1, 9.6 - minZ, 0.77, 0.46, COURT_TONES, random);
  aggregateGrains(ctx, -2.5, minZ, 18.1, 9.6 - minZ, 12500, random, STONE_GRAIN);
  drawLawn(ctx, -16.6, 5.05, 5.1, 14.3 - 5.05, 9000, random);
  drawLawn(ctx, -16.6, 14.3, 32.2, 16.6 - 14.3, 13000, random);
  drawGravelCourt(ctx, random);

  stepPath(ctx, [[-1.2, 4.4], [-0.95, 5.02], [-0.2, 5.9]], random);
  stepPath(ctx, [[-0.42, 5.34], [1.45, 6.53], [1.95, 8.10], [3.18, 9.62], [4.84, 10.38]], random);
  stepPath(ctx, [[3.18, 9.62], [6.03, 8.96], [8.94, 9.10], [11.85, 9.92]], random);
  stepPath(ctx, [[-1.9, 4.85], [-4.86, 4.84], [-8.63, 4.92], [-11.99, 5.38], [-13.05, 6.82]], random);
}

function drawSouthYardGlow(ctx) {
  const { minX, maxX, maxZ } = BOUNDS;
  const minZ = ZONES.canal.maxZ;
  fill(ctx, '#000000');
  setWorldCoordinates(ctx, { minX, maxX, minZ, maxZ });
  paintLightPool(ctx, -1.2, 4.5, 3.00, 2.25, [248, 202, 138], 0.58);
  paintLightPool(ctx, -8.6, 5.4, 3.20, 2.35, [252, 202, 136], 0.68, 0.17);
  paintLightPool(ctx, -4.5, 5.4, 2.45, 2.15, [252, 202, 136], 0.62);
  paintLightPool(ctx, -0.2, 5.5, 2.48, 1.92, [252, 202, 136], 0.70, -0.20);
  paintLightPool(ctx, -13.0, 9.8, 2.75, 5.25, [252, 194, 126], 0.58, 0.10);
  paintLightPool(ctx, -8.2, 14.8, 3.80, 2.20, [248, 196, 130], 0.44);
  paintLightPool(ctx, 5.2, 12.2, 3.85, 3.98, [252, 204, 134], 0.62);
  paintLightPool(ctx, 11.9, 12.2, 4.35, 3.98, [248, 218, 152], 0.68, -0.15);
  paintLightPool(ctx, 4.8, 7.0, 2.38, 1.78, [248, 212, 158], 0.40);
  paintLightPool(ctx, 11.5, 7.2, 2.55, 1.98, [246, 198, 132], 0.42);
}

const OAK_TONES = ['#a98562', '#b3906c', '#9f7c5a', '#b89774', '#a4805d'];
const WALNUT_TONES = ['#80624e', '#8e6d56', '#98765b', '#88674f', '#916d55'];

function layFloorboards(ctx, x, z, width, depth, palette, random) {
  const boardDepth = 0.19;
  clipRect(ctx, x, z, width, depth, () => {
    fill(ctx, '#6f5346', x, z, width, depth);
    for (let row = 0; row * boardDepth < depth; row++) {
      const top = z + row * boardDepth;
      for (let left = x - (row % 4) * 0.61; left < x + width;) {
        const length = 1.58 + random() * 1.28;
        fill(ctx, palette[Math.floor(random() * palette.length)], left, top, length - 0.008, boardDepth - 0.009);
        fill(ctx, '#ffe5bd58', left + 0.006, top, length - 0.016, 0.007);
        fill(ctx, '#55392c40', left + 0.009, top + boardDepth - 0.017, length - 0.022, 0.008);
        fill(ctx, '#ffe2b354', left, top + 0.009, 0.007, boardDepth - 0.021);
        for (let grain = 0; grain < 19; grain++) {
          const gz = top + 0.016 + random() * (boardDepth - 0.037);
          const start = left + 0.012 + random() * length * 0.75;
          const end = start + (left + length - 0.014 - start) * (0.22 + random() * 0.77);
          const curve = (random() - 0.5) * 0.026;
          ctx.beginPath();
          ctx.moveTo(start, gz);
          ctx.bezierCurveTo(lerp(start, end, 0.27), gz + curve, lerp(start, end, 0.69), gz - curve * 0.7, end, gz);
          ctx.lineWidth = 0.003 + random() * 0.004;
          ctx.strokeStyle = grain % 3 ? '#6546372e' : '#ffdbab36';
          ctx.stroke();
        }
        if (random() < 0.29) {
          const kx = left + length * (0.2 + random() * 0.6);
          const kz = top + 0.055 + random() * 0.076;
          for (const scale of [1, 0.72, 0.44]) {
            ctx.beginPath();
            ctx.ellipse(kx, kz, 0.084 * scale, 0.017 * scale, 0.06, 0, TAU);
            ctx.strokeStyle = '#65432c50';
            ctx.lineWidth = 0.005;
            ctx.stroke();
          }
          ellipse(ctx, kx, kz, 0.025, 0.005, '#74503c80');
        }
        left += length;
      }
    }
  });
}

function weave(ctx, width, height, step, random) {
  // Broken warp and weft lines leave the dye pattern visible through the weave.
  for (let y = step * 0.5; y < height; y += step) {
    const offset = random() * step * 6;
    fill(ctx, '#fff0cf28', 0, y, width, step * 0.23);
    for (let x = -offset; x < width; x += step * 7) {
      fill(ctx, '#3c404233', x, y + step * 0.29, step * (2 + random() * 3), step * 0.25);
    }
  }
  for (let x = step * 0.5; x < width; x += step * 1.4) {
    fill(ctx, '#fff1d523', x, 0, step * (0.15 + random() * 0.18), height);
  }
}

function diamond(ctx, x, y, rx, ry, color) {
  polygon(ctx, [[x, y - ry], [x + rx, y], [x, y + ry], [x - rx, y]], color);
}

function rug(ctx, x, z, w, d, random, pattern) {
  ctx.save();
  ctx.translate(x, z);
  fill(ctx, '#292e3b2b', 0.018, 0.027, w, d);
  clipRect(ctx, 0, 0, w, d, () => {
    fill(ctx, pattern === 'kilim' ? '#826452' : '#dcd0b1', 0, 0, w, d);
    if (pattern === 'kilim') {
      fill(ctx, '#ae806a', 0.115, 0.115, w - 0.23, d - 0.23);
      fill(ctx, '#544b4d', 0.155, 0.155, w - 0.31, d - 0.31);
      for (const fraction of [0.24, 0.50, 0.76]) {
        const center = w * fraction;
        diamond(ctx, center, d * 0.50, w * 0.135, d * 0.38, '#cca478');
        diamond(ctx, center, d * 0.50, w * 0.108, d * 0.31, '#6a776d');
        diamond(ctx, center, d * 0.50, w * 0.071, d * 0.22, '#a56957');
        diamond(ctx, center, d * 0.50, w * 0.033, d * 0.098, '#e5c59a');
        for (const edge of [0.145, 0.855]) diamond(ctx, center, d * edge, 0.09, 0.057, '#d1a989');
      }
    } else {
      for (const [fraction, band] of [[0.12, 0.05], [0.23, 0.016], [0.42, 0.038], [0.59, 0.023], [0.83, 0.073]]) {
        fill(ctx, '#879785', 0, d * fraction, w, d * band);
        fill(ctx, '#afb39c', 0, d * (fraction + band), w, 0.020);
      }
      for (const edge of [0.04, w - 0.078]) {
        fill(ctx, '#7b8c7b', edge, 0, 0.038, d);
        fill(ctx, '#aaa68a', edge + 0.013, 0, 0.009, d);
      }
    }
    weave(ctx, w, d, 0.013, random);
    ctx.strokeStyle = '#e9d9b694';
    ctx.lineWidth = 0.009;
    ctx.setLineDash([0.017, 0.018]);
    ctx.strokeRect(0.024, 0.024, w - 0.048, d - 0.048);
    ctx.setLineDash([]);
  });
  for (let strand = 0.087; strand < w - 0.045; strand += 0.025) {
    for (const [edge, direction] of [[0, -1], [d, 1]]) {
      const end = edge + (0.022 + random() * 0.030) * direction;
      line(ctx, [[strand, edge], [strand + (random() - 0.5) * 0.021, end]],
        pattern === 'kilim' ? '#c6a680' : '#e1d6b7', 0.007 + random() * 0.004);
    }
  }
  ctx.restore();
}

function layTatami(ctx, x, z, width, depth, vertical, random) {
  ctx.save();
  ctx.translate(x, z);
  if (vertical) {
    ctx.translate(width, 0);
    ctx.rotate(Math.PI / 2);
  }
  const w = vertical ? depth : width;
  const d = vertical ? width : depth;
  clipRect(ctx, 0, 0, w, d, () => {
    fill(ctx, '#273631', 0, 0, w, d);
    fill(ctx, gradient(ctx, 0, 0, w, d, [[0, '#d0c898'], [0.62, '#c6be8e'], [1, '#cbc391']]),
      0.023, 0.046, w - 0.046, d - 0.092);
    // Rush bundles run along the length, with crosswise binding in offset rows.
    for (let y = 0.050; y < d - 0.049; y += 0.010) {
      fill(ctx, y % 0.03 < 0.014 ? '#77754844' : '#fbebb653', 0.023, y, w - 0.046, 0.0035);
      for (let x = 0.025 + random() * 0.054; x < w - 0.043; x += 0.034 + random() * 0.015) {
        fill(ctx, '#766d464f', x, y + 0.0035, 0.014 + random() * 0.014, 0.003);
      }
    }
    for (const edge of [0.005, d - 0.046]) {
      fill(ctx, '#2d3b38', 0.006, edge, w - 0.012, 0.041);
      fill(ctx, '#8c907178', 0.011, edge + 0.005, w - 0.022, 0.003);
      fill(ctx, '#a4a2876b', 0.011, edge + 0.034, w - 0.022, 0.003);
      for (let x = 0.028; x < w - 0.026; x += 0.023) {
        diamond(ctx, x, edge + 0.021, 0.010, 0.009, '#92977b83');
        diamond(ctx, x, edge + 0.021, 0.004, 0.004, '#3e554e');
      }
    }
  });
  ctx.restore();
}

function threshold(ctx, x, z, width, depth) {
  fill(ctx, '#523e37', x, z, width, depth);
  fill(ctx, '#ba936f', x + 0.01, z + 0.01, width - 0.02, depth - 0.02);
  fill(ctx, '#e6b686', x + 0.01, z + 0.013, width - 0.02, 0.012);
  fill(ctx, '#785440', x + width - 0.025, z + 0.022, 0.008, depth - 0.035);
}

function drawHomeFloor1(ctx) {
  const { minX, maxX, minZ, maxZ } = ZONES.home;
  const random = seededRandom(2092);
  fill(ctx, '#a98562');
  setWorldCoordinates(ctx, ZONES.home);
  layFloorboards(ctx, minX, minZ, maxX - minX, maxZ - minZ, OAK_TONES, random);
  layFloorboards(ctx, minX, 10.6, -5.6 - minX, maxZ - 10.6, WALNUT_TONES, random);

  layPavers(ctx, -1.6, minZ, maxX + 1.6, 7.6 - minZ, 0.31, 0.29,
    ['#505b64', '#535e66', '#57636b', '#5c6870'], random, { mortar: '#404a56', joint: 0.014, stagger: 0 });
  aggregateGrains(ctx, -1.6, minZ, maxX + 1.6, 7.6 - minZ, 2400, random, STONE_GRAIN, 0.014);
  threshold(ctx, -1.645, minZ, 0.09, 7.6 - minZ + 0.045);
  threshold(ctx, -1.645, 7.555, maxX + 1.645, 0.09);

  layPavers(ctx, -5.6, 10.6, 4.0, maxZ - 10.6, 0.34, 0.34,
    ['#9aa49e', '#9ea8a0', '#a2aca4', '#a7b0a8'], random,
    { mortar: '#717b76', light: '#edefd872', joint: 0.013, stagger: 0 });
  layPavers(ctx, -1.6, 10.6, maxX + 1.6, maxZ - 10.6, 0.105, 0.105,
    ['#8e9b99', '#92a09d', '#9ba8a5', '#9eada8', '#84958f'], random,
    { mortar: '#6d7b79', light: '#e2e3ca6c', joint: 0.009, bevel: 0.005, stagger: 0 });
  const bathX = -0.38;
  const bathZ = 12.31;
  fill(ctx, '#39474956', bathX + 0.027, bathZ + 0.028, 0.89, 0.58);
  fill(ctx, '#7a604a', bathX, bathZ, 0.89, 0.58);
  for (let slat = 0; slat < 11; slat++) {
    const x = bathX + 0.011 + slat * 0.080;
    fill(ctx, slat % 2 ? '#bc976c' : '#c59d72', x, bathZ + 0.012, 0.070, 0.555);
    fill(ctx, '#edd4a3a6', x, bathZ + 0.012, 0.009, 0.549);
    fill(ctx, '#97765751', x + 0.039, bathZ + 0.030, 0.006, 0.517);
  }

  rug(ctx, -10.7, 6.7, 4.2, 3.0, random, 'stripe');
  const [west, east, north, south] = HOME_HEARTH;
  threshold(ctx, west, north, east - west, south - north);
  layTatami(ctx, west + 0.035, north + 0.035, east - west - 0.07, south - north - 0.07, false, random);
  rug(ctx, -9.6, 11.2, 3.4, 2.4, random, 'kilim');
}

function drawHomeFloor2(ctx) {
  const { minX, minZ, maxZ } = ZONES.home;
  const maxX = -4.4;
  const bedroomZ = HOME_BEDROOM_Z;
  const random = seededRandom(6845);
  const cellW = (maxX - minX) / 4;
  const cellD = (maxZ - bedroomZ) / 3;
  fill(ctx, '#a98562');
  setWorldCoordinates(ctx, { minX, maxX, minZ, maxZ });
  layFloorboards(ctx, minX, minZ, maxX - minX, bedroomZ - minZ, OAK_TONES, random);
  rug(ctx, -10.4, 6.3, 4.4, 2.5, random, 'stripe');
  // Interlocked six-mat layout. No four corners meet at a single joint.
  const layout = [[0, 0, 1, 2], [0, 2, 2, 1], [1, 0, 2, 1], [1, 1, 2, 1], [2, 2, 2, 1], [3, 0, 1, 2]];
  for (const [col, row, cols, rows] of layout) {
    layTatami(ctx, minX + col * cellW, bedroomZ + row * cellD, cols * cellW, rows * cellD, rows > cols, random);
  }
  rug(ctx, -6.765, bedroomZ + 0.055, 0.73, 2.25, random, 'stripe');
  threshold(ctx, minX, bedroomZ - 0.035, maxX - minX, 0.07);
}

function stroke(ctx, color, width, trace) {
  ctx.beginPath();
  trace(ctx);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function shadeDisc(ctx, x, y, rx, ry, color, stops) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  fill(ctx, lightGradient(ctx, color, stops), -1, -1, 2, 2);
  ctx.restore();
}

function drawBedQuilt(ctx) {
  const random = seededRandom(7080);
  const w = 512;
  const band = w * 0.76;
  fill(ctx, gradient(ctx, 0, 0, w, band, [[0, '#bb8b79'], [0.53, '#a7786a'], [1, '#8e6158']]));
  clipRect(ctx, 0, 0, w, band, () => {
    for (let row = 0; row < 9; row++) {
      for (let col = -1; col < 9; col++) {
        const x = col * 72 + (row % 2) * 36;
        const y = row * 48;
        shadeDisc(ctx, x, y + 22, 42, 33, [250, 198, 169], [[0, 0.30], [0.6, 0.14], [1, 0]]);
        shadeDisc(ctx, x, y, 12, 10, [86, 47, 49], [[0, 0.56], [0.46, 0.21], [1, 0]]);
        ellipse(ctx, x, y - 0.7, 1.5, 1.25, '#deb19a');
      }
    }
    weave(ctx, w, band, 2.65, random);
    ctx.setLineDash([3.4, 3.6]);
    stroke(ctx, '#714b4868', 2.0, () => {
      for (let col = -5; col < 13; col++) {
        const x = col * 72;
        ctx.moveTo(x, 1);
        ctx.lineTo(x + 333, 445);
        ctx.moveTo(x, 1);
        ctx.lineTo(x - 333, 445);
      }
    });
    stroke(ctx, '#f2d7bbd2', 0.95, () => {
      for (let col = -5; col < 13; col++) {
        const x = col * 72;
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 333, 444);
        ctx.moveTo(x, 0);
        ctx.lineTo(x - 333, 444);
      }
    });
    ctx.setLineDash([]);
  });

  ctx.save();
  ctx.translate(0, band);
  const height = w - band;
  fill(ctx, gradient(ctx, 0, 0, w, height, [[0, '#674641'], [0.6, '#533c38'], [1, '#68463b']]), 0, 0, w, height);
  for (let y = 17; y < height; y += 30) {
    for (let col = -1; col <= 11; col++) {
      const x = col * 53 + (y % 60 < 30 ? 26.5 : 0);
      diamond(ctx, x, y, 25.5, 13.2, '#c19370');
      diamond(ctx, x, y, 22.7, 11.4, '#93604d');
      diamond(ctx, x, y, 13.6, 8, '#dbb189');
      diamond(ctx, x, y, 7, 4.5, '#635c55');
    }
  }
  weave(ctx, w, height, 2.1, random);
  for (const y of [1, 5, height - 9, height - 4]) fill(ctx, '#d9ad85af', 0, y, w, 1.6);
  ctx.restore();
}

function drawKotatsuQuilt(ctx) {
  const random = seededRandom(8126);
  const w = 512;
  fill(ctx, '#33445d');
  for (const vertical of [false, true]) {
    ctx.save();
    if (vertical) ctx.transform(0, 1, 1, 0, 0, 0);
    for (let y = 0; y < w; y += 128) {
      fill(ctx, '#b47362df', 0, y + 8, w, 34);
      fill(ctx, '#e8d5b8d6', 0, y + 20, w, 11);
      fill(ctx, '#e8d5b8a0', 0, y + 48, w, 2);
      fill(ctx, '#daae8cb4', 0, y + 53, w, 1.6);
      fill(ctx, '#71869d86', 0, y + 83, w, 15);
      fill(ctx, '#dec6a663', 0, y + 111, w, 4);
    }
    ctx.restore();
  }
  for (let i = 0; i < 8; i++) {
    const p = (i + 0.5) * 64;
    shadeDisc(ctx, p, 211 + (i % 3) * 53, 26, 350, [248, 215, 173], [[0, 0.16], [1, 0]]);
    shadeDisc(ctx, p + 23, 255, 15, 345, [38, 43, 62], [[0, 0.23], [1, 0]]);
  }
  weave(ctx, w, w, 2.1, random);
  ctx.strokeStyle = '#f3d0a8b5';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(8.5, 8.5, 495, 495);
  ctx.setLineDash([]);
}

function drawSubwayTile(ctx) {
  const random = seededRandom(43871);
  const palette = ['#1b5c64', '#1d6068', '#20676e', '#256e76', '#236971', '#246872'];
  fill(ctx, '#c3cec2');
  for (let row = 0; row < 4; row++) {
    const y = row * 64 + 2;
    for (let col = 0; col < 4; col++) {
      const x = col * 128 - row % 2 * 64 + 2;
      const shade = palette[Math.floor(random() * palette.length)];
      const flecks = Array.from({ length: 75 }, () => [2 + random() * 120, 2 + random() * 56, 0.4 + random() * 2.6]);
      for (const offset of row % 2 && col === 0 ? [0, 512] : [0]) {
        ctx.save();
        ctx.translate(x + offset, y);
        shape(ctx, '#407a7c', () => ctx.roundRect(0, 0, 124, 60, 2.2));
        shape(ctx, gradient(ctx, 6, 1, 23, 59, [[0, '#50888a'], [0.11, shade], [0.67, shade], [1, '#194f58']]),
          () => ctx.roundRect(1, 1, 122, 58, 1.8));
        ctx.clip();
        shadeDisc(ctx, 38, 13, 75, 34, [185, 232, 217], [[0, 0.22], [0.45, 0.09], [1, 0]]);
        stroke(ctx, '#b1ded590', 1.05, () => {
          ctx.moveTo(5, 3);
          ctx.bezierCurveTo(35, 2, 70, 4, 108, 3);
        });
        for (const [px, py, r] of flecks) ellipse(ctx, px, py, r, r * 0.55, '#c0e6df14');
        ctx.restore();
      }
    }
  }
}

const PAPER = '#f1e6cb';
const INK = '#655347';

function paper(ctx, seed, light = '#fbf0d7', dark = '#e5d2b4') {
  const { width, height } = ctx.canvas;
  fill(ctx, gradient(ctx, 0, 0, width, height, [[0, light], [0.52, PAPER], [1, dark]]));
  const random = seededRandom(seed);
  aggregateGrains(ctx, 0, 0, width, height, Math.floor(width * height / 17), random,
    ['#fff8e685', '#7e645124', '#fff8e6aa'], 1.9);
}

function paperGrain(ctx, seed, palette = ['#f7ead334', '#775a4930']) {
  const { width, height } = ctx.canvas;
  aggregateGrains(ctx, 0, 0, width, height, Math.floor(width * height / 26),
    seededRandom(seed), palette, 1.75);
}

function hanko(ctx, x, y, size) {
  fill(ctx, '#ad463d', x, y, size, size);
  ctx.strokeStyle = '#f4d4ad';
  ctx.lineWidth = 0.72;
  ctx.strokeRect(x + 2, y + 2, size - 4, size - 4);
  for (const [text, fraction] of [['雨', 0.34], ['岸', 0.69]]) {
    label(ctx, text, x + size / 2, y + size * fraction, `800 ${size * 0.36}px ${BRUSH}`, '#f4d4ad');
  }
}

function berries(ctx, x, y, size) {
  for (const [dx, dy, scale] of [[-0.9, 0, 0.71], [0.12, -0.4, 0.85], [0.73, 0.45, 0.64]]) {
    const px = x + dx * size;
    const py = y + dy * size;
    ellipse(ctx, px, py, size * scale, size * scale * 0.87, '#ac4f42');
    ellipse(ctx, px - size * 0.19, py - size * 0.25, size * scale * 0.46, size * scale * 0.29, '#dc8160');
    ellipse(ctx, px + size * 0.36, py + size * 0.3, size * 0.14, size * 0.15, '#693e38');
  }
}

function drawMountainMoon(ctx) {
  paper(ctx, 4287, '#fff2d4', '#d5ccb2');
  shadeDisc(ctx, 339, 103, 118, 100, [250, 214, 143], [[0, 0.80], [0.37, 0.38], [1, 0]]);
  ellipse(ctx, 337, 100, 54, 54, gradient(ctx, 313, 53, 358, 147, [[0, '#fff2bd'], [1, '#efd69a']]));
  shape(ctx, '#a9b5a0', () => {
    ctx.moveTo(0, 166);
    ctx.bezierCurveTo(52, 161, 75, 135, 116, 117);
    ctx.bezierCurveTo(163, 100, 201, 121, 237, 153);
    ctx.bezierCurveTo(267, 179, 301, 189, 341, 170);
    ctx.bezierCurveTo(396, 146, 430, 117, 512, 149);
    ctx.lineTo(512, 384);
    ctx.lineTo(0, 384);
  });
  shape(ctx, gradient(ctx, 0, 151, 0, 322, [[0, '#819e92'], [0.75, '#9cac9a'], [1, '#869e91']]), () => {
    ctx.moveTo(0, 211);
    ctx.bezierCurveTo(79, 176, 104, 149, 167, 160);
    ctx.bezierCurveTo(216, 169, 243, 207, 296, 207);
    ctx.bezierCurveTo(398, 204, 425, 153, 512, 177);
    ctx.lineTo(512, 384);
    ctx.lineTo(0, 384);
  });
  shape(ctx, gradient(ctx, 0, 206, 0, 383, [[0, '#708f82'], [0.73, '#789989'], [1, '#55776f']]), () => {
    ctx.moveTo(0, 238);
    ctx.bezierCurveTo(121, 183, 165, 270, 277, 240);
    ctx.bezierCurveTo(368, 213, 429, 202, 512, 221);
    ctx.lineTo(512, 384);
    ctx.lineTo(0, 384);
  });
  shape(ctx, '#ced4bba1', () => {
    ctx.moveTo(0, 210);
    ctx.bezierCurveTo(104, 178, 168, 233, 243, 228);
    ctx.bezierCurveTo(365, 216, 367, 189, 512, 196);
    ctx.bezierCurveTo(418, 206, 374, 237, 272, 245);
    ctx.bezierCurveTo(140, 248, 81, 207, 0, 225);
  });
  shape(ctx, gradient(ctx, 230, 240, 245, 384, [[0, '#cfdbc3'], [0.55, '#ebdfbd'], [1, '#d9dbb8']]), () => {
    ctx.moveTo(280, 238);
    ctx.bezierCurveTo(370, 258, 339, 271, 264, 283);
    ctx.bezierCurveTo(170, 300, 187, 314, 306, 340);
    ctx.bezierCurveTo(349, 351, 346, 363, 327, 384);
    ctx.lineTo(197, 384);
    ctx.bezierCurveTo(256, 349, 225, 344, 178, 324);
    ctx.bezierCurveTo(105, 286, 214, 280, 267, 272);
    ctx.bezierCurveTo(324, 264, 330, 257, 280, 238);
  });
  shape(ctx, '#54746a', () => {
    ctx.moveTo(0, 289);
    ctx.bezierCurveTo(49, 268, 71, 294, 122, 299);
    ctx.bezierCurveTo(121, 330, 147, 341, 190, 362);
    ctx.lineTo(178, 384);
    ctx.lineTo(0, 384);
  });
  shape(ctx, '#456c64', () => {
    ctx.moveTo(512, 271);
    ctx.bezierCurveTo(436, 261, 393, 282, 351, 296);
    ctx.bezierCurveTo(322, 306, 340, 323, 404, 334);
    ctx.bezierCurveTo(443, 344, 393, 371, 373, 384);
    ctx.lineTo(512, 384);
  });
  const random = seededRandom(867);
  for (let i = 0; i < 86; i++) {
    const y = 242 + random() * 138;
    const x = random() * 502;
    fill(ctx, i % 2 ? '#f2e0ba42' : '#365c5540', x, y, 2 + random() * 13, 0.65);
  }
  stroke(ctx, '#584839', 4.5, () => {
    ctx.moveTo(-7, 144);
    ctx.bezierCurveTo(21, 121, 49, 94, 78, 68);
    ctx.bezierCurveTo(92, 54, 120, 46, 146, 30);
  });
  for (const [start, bend, end] of [[[25, 115], [50, 115], [90, 105]], [[63, 80], [61, 59], [47, 37]],
    [[86, 61], [112, 64], [137, 67]], [[111, 48], [116, 30], [114, 14]]]) {
    stroke(ctx, '#78513e', 1.8, () => {
      ctx.moveTo(...start);
      ctx.quadraticCurveTo(...bend, ...end);
    });
    berries(ctx, end[0], end[1], 5);
    berries(ctx, lerp(bend[0], end[0], 0.63), lerp(bend[1], end[1], 0.63), 4.2);
  }
  berries(ctx, 147, 30, 5.7);
  paperGrain(ctx, 451);
  hanko(ctx, 467, 333, 24);
}

function drawDiptych(ctx, right) {
  const w = 256;
  paper(ctx, right ? 618 : 619);
  const x = right ? 155 : 174;
  const y = right ? 105 : 111;
  ellipse(ctx, x, y, 42, 42, gradient(ctx, x - 20, y - 38, x + 12, y + 36,
    [[0, '#efca7d'], [1, '#cf9253']]));
  fill(ctx, '#b6b7a2a4', 22, 173, 137, 1);
  fill(ctx, '#b6b7a28a', 89, 178, 144, 1);
  if (right) {
    shape(ctx, '#9ba797', () => {
      ctx.moveTo(0, 238);
      ctx.quadraticCurveTo(51, 212, 92, 226);
      ctx.quadraticCurveTo(172, 248, 256, 216);
      ctx.lineTo(256, 337);
      ctx.lineTo(0, 337);
    });
    shape(ctx, '#c2c7ae', () => {
      ctx.moveTo(0, 285);
      ctx.bezierCurveTo(72, 257, 146, 288, 256, 249);
      ctx.lineTo(256, 346);
      ctx.lineTo(0, 346);
    });
    stroke(ctx, '#506d65', 6, () => {
      ctx.moveTo(55, 265);
      ctx.quadraticCurveTo(144, 196, 239, 264);
    });
    stroke(ctx, '#7c7160', 2, () => {
      ctx.moveTo(55, 273);
      ctx.quadraticCurveTo(144, 205, 239, 272);
    });
    for (let px = 66; px < 233; px += 14) {
      const t = (px - 55) / 184;
      const py = lerp(265, 264, t) - 138 * t * (1 - t);
      line(ctx, [[px, py], [px, py + 13]], '#69776b', 1.6);
    }
    stroke(ctx, '#4f5a4d', 9, () => {
      ctx.moveTo(16, 351);
      ctx.bezierCurveTo(42, 285, 5, 247, 56, 194);
      ctx.quadraticCurveTo(72, 174, 82, 145);
    });
    for (const [px, py, rx, ry] of [[45, 222, 44, 16], [83, 183, 49, 15], [91, 152, 42, 13], [106, 141, 30, 9]]) {
      ellipse(ctx, px, py, rx, ry, '#527367');
      ellipse(ctx, px + rx * 0.16, py - ry * 0.29, rx * 0.68, ry * 0.68, '#688578');
      for (let j = -3; j < 4; j++) {
        line(ctx, [[px + j * rx * 0.21, py], [px + j * rx * 0.21 + 7, py - 6]], '#9caa82', 0.75);
      }
    }
  } else {
    shape(ctx, '#79918b', () => {
      ctx.moveTo(0, 245);
      ctx.quadraticCurveTo(60, 192, 135, 237);
      ctx.quadraticCurveTo(182, 268, 256, 217);
      ctx.lineTo(256, 346);
      ctx.lineTo(0, 346);
    });
    shape(ctx, '#354960', () => {
      ctx.moveTo(0, 278);
      ctx.bezierCurveTo(58, 265, 36, 175, 109, 176);
      ctx.bezierCurveTo(139, 179, 150, 206, 150, 218);
      ctx.bezierCurveTo(101, 182, 90, 219, 123, 251);
      ctx.bezierCurveTo(173, 305, 220, 239, 256, 267);
      ctx.lineTo(256, 346);
      ctx.lineTo(0, 346);
    });
    stroke(ctx, '#e0ddc2', 3.2, () => {
      ctx.moveTo(0, 289);
      ctx.bezierCurveTo(72, 259, 53, 161, 122, 185);
      ctx.quadraticCurveTo(146, 195, 150, 214);
      ctx.bezierCurveTo(101, 173, 83, 215, 121, 250);
    });
    for (let i = 0; i < 4; i++) {
      stroke(ctx, '#839c9b', 1.35, () => {
        ctx.moveTo(0, 307 + i * 9);
        ctx.bezierCurveTo(67, 266 + i * 14, 80, 266 + i * 4, 124, 284 + i * 12);
        ctx.quadraticCurveTo(179, 316 + i * 6, 256, 282 + i * 10);
      });
    }
    stroke(ctx, '#775547', 2.2, () => {
      ctx.moveTo(0, 120);
      ctx.quadraticCurveTo(30, 92, 70, 86);
      ctx.moveTo(31, 97);
      ctx.quadraticCurveTo(43, 79, 45, 65);
    });
    for (const [px, py] of [[45, 65], [64, 85], [50, 90], [25, 102]]) berries(ctx, px, py, 3.8);
  }
  paperGrain(ctx, right ? 6713 : 6791);
  fill(ctx, PAPER, 0, 344, w, 40);
  label(ctx, right ? '運河の松' : '浜の波', 21, 360, `700 12px ${BRUSH}`, INK, { align: 'left', tracking: 2 });
  hanko(ctx, 217, 353, 17);
}

function drawStudyPrint(ctx) {
  paper(ctx, 87902);
  ctx.strokeStyle = '#886d555e';
  ctx.lineWidth = 1;
  ctx.strokeRect(19.5, 19.5, 345, 473);
  label(ctx, '雨岸の住まい', 37, 48, `700 20px ${BRUSH}`, INK, { align: 'left', tracking: 2 });
  label(ctx, 'NORTH ELEVATION   /   1:50', 37, 70, `600 9px ${SANS}`, INK, { align: 'left', tracking: 1.7 });
  const sepia = '#70594c';
  const pencil = '#9a796458';
  const floor = 291;
  for (const x of [47, 89, 125, 171, 221, 266, 328]) line(ctx, [[x, 105], [x, 316]], pencil, 0.65);
  for (const y of [146, 205, 249, floor]) line(ctx, [[35, y], [347, y]], pencil, 0.65);
  stroke(ctx, sepia, 1.6, () => {
    ctx.moveTo(39, 185);
    ctx.quadraticCurveTo(90, 175, 139, 135);
    ctx.lineTo(233, 135);
    ctx.quadraticCurveTo(275, 167, 343, 182);
    ctx.lineTo(330, 191);
    ctx.quadraticCurveTo(273, 181, 230, 148);
    ctx.lineTo(141, 148);
    ctx.quadraticCurveTo(90, 184, 52, 193);
    ctx.closePath();
    ctx.moveTo(45, 231);
    ctx.quadraticCurveTo(111, 225, 129, 204);
    ctx.lineTo(259, 204);
    ctx.quadraticCurveTo(297, 225, 338, 227);
    ctx.lineTo(328, 234);
    ctx.lineTo(55, 237);
    ctx.closePath();
  });
  for (const [x, y, w, h] of [[60, 237, 263, 54], [91, 185, 205, 20], [56, 289, 270, 6], [174, 247, 46, 42]]) {
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = sepia;
    ctx.strokeRect(x, y, w, h);
  }
  for (const [x, y, w, h] of [[76, 246, 70, 39], [239, 247, 65, 38], [141, 158, 87, 42]]) {
    ctx.strokeStyle = sepia;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    for (let pane = 1; pane < 5; pane++) line(ctx, [[x + w * pane / 5, y], [x + w * pane / 5, y + h]], sepia, 0.7);
    for (let pane = 1; pane < 4; pane++) line(ctx, [[x, y + h * pane / 4], [x + w, y + h * pane / 4]], sepia, 0.7);
  }
  line(ctx, [[37, 304], [346, 304]], sepia, 0.9);
  for (let x = 50; x < 340; x += 10) line(ctx, [[x, 304], [x + 3, 308]], pencil, 0.9);
  label(ctx, '玄関 / GENKAN', 198, 322, `600 9px ${JP}`, INK, { tracking: 0.9 });
  line(ctx, [[36, 341], [347, 341]], pencil, 1);

  label(ctx, '庭の植物', 37, 367, `700 13px ${BRUSH}`, INK, { align: 'left', tracking: 1.8 });
  label(ctx, 'FERN STUDY', 37, 385, `600 9px ${SANS}`, INK, { align: 'left', tracking: 1.35 });
  stroke(ctx, sepia, 1.15, () => {
    ctx.moveTo(158, 458);
    ctx.quadraticCurveTo(169, 414, 263, 366);
  });
  for (let i = 0; i < 15; i++) {
    const t = i / 16;
    const x = (1 - t) ** 2 * 158 + 2 * t * (1 - t) * 169 + t ** 2 * 263;
    const y = (1 - t) ** 2 * 458 + 2 * t * (1 - t) * 414 + t ** 2 * 366;
    for (const side of [-1, 1]) {
      const size = Math.sin(Math.PI * (t * 0.82 + 0.14)) * 24;
      stroke(ctx, i % 2 ? '#77714f' : '#826d53', 0.8, () => {
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + size * side, y - size, x + size * (1.3 * side + 0.36), y - size * 1.4);
        ctx.quadraticCurveTo(x + size * side * 0.6, y - size * 0.2, x, y);
      });
    }
  }
  hanko(ctx, 319, 444, 23);
}

function drawBentoLid(ctx) {
  fill(ctx, gradient(ctx, 0, 0, 256, 256, [[0, '#fcf0d8'], [0.45, '#eee1c5'], [1, '#d3bd98']]));
  stroke(ctx, '#9f784d', 2.3, () => ctx.roundRect(12, 12, 232, 232, 13));
  stroke(ctx, '#c9a673', 1, () => ctx.roundRect(18, 18, 220, 220, 9));
  stroke(ctx, '#9a754ec4', 1.5, () => {
    ctx.moveTo(88, 179);
    ctx.bezierCurveTo(118, 172, 125, 144, 135, 126);
    ctx.quadraticCurveTo(145, 107, 176, 91);
    ctx.moveTo(125, 145);
    ctx.quadraticCurveTo(112, 120, 95, 117);
    ctx.moveTo(112, 164);
    ctx.quadraticCurveTo(135, 162, 154, 151);
  });
  for (const [x, y, radius] of [[134, 122, 16], [95, 116, 12], [176, 89, 10], [154, 151, 9]]) {
    for (let petal = 0; petal < 5; petal++) {
      const angle = petal * TAU / 5 - Math.PI / 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ellipse(ctx, radius * 0.67, 0, radius * 0.62, radius * 0.38, '#ba905a');
      ellipse(ctx, radius * 0.77, -radius * 0.05, radius * 0.40, radius * 0.25, '#d6af70');
      ctx.restore();
    }
    ellipse(ctx, x, y, radius * 0.18, radius * 0.18, '#8d6645');
  }
  paperGrain(ctx, 4874);
}

function drawTV(ctx) {
  const random = seededRandom(6084);
  fill(ctx, gradient(ctx, 0, 0, 0, 288, [[0, '#2b3656'], [0.63, '#665d77'], [1, '#46566e']]));
  shadeDisc(ctx, 352, 122, 177, 119, [240, 140, 137], [[0, 0.46], [0.60, 0.20], [1, 0]]);
  ellipse(ctx, 347, 87, 18, 18, '#e1a3a5a9');
  shape(ctx, '#495976', () => {
    ctx.moveTo(0, 163);
    ctx.quadraticCurveTo(78, 96, 154, 164);
    ctx.quadraticCurveTo(221, 192, 307, 147);
    ctx.quadraticCurveTo(360, 119, 424, 168);
    ctx.quadraticCurveTo(461, 181, 512, 145);
    ctx.lineTo(512, 288);
    ctx.lineTo(0, 288);
  });
  for (let x = 6; x < 512;) {
    const w = 13 + random() * 25;
    const h = 14 + random() * 54;
    const y = 214 - h;
    fill(ctx, random() < 0.42 ? '#3a4862' : '#33405b', x, y, w - 2, h);
    for (let wy = y + 7; wy < 211; wy += 8) {
      for (let wx = x + 4; wx < x + w - 6; wx += 6) {
        if (random() > 0.44) fill(ctx, random() < 0.21 ? '#8bd9d4' : '#e2b689', wx, wy, 2.8, 2);
      }
    }
    x += w;
  }
  fill(ctx, '#35435d', 0, 213, 512, 75);
  for (let i = 0; i < 150; i++) {
    const x = random() * 512;
    const y = 216 + random() * 63;
    fill(ctx, i % 3 === 0 ? '#95c8d65c' : '#e3ab8250', x, y, 2 + random() * 21, 0.5 + random() * 1.1);
  }
  for (let i = 0; i < 140; i++) {
    const x = random() * 512;
    const y = random() * 270;
    const length = 4 + random() * 23;
    line(ctx, [[x, y], [x - length * 0.25, y + length]], i % 4 ? '#bcd7e354' : '#f6c7ac73', 0.65);
  }
  for (let i = 0; i < 30; i++) {
    const x = random() * 512;
    const y = random() * 261;
    ellipse(ctx, x, y, 0.9 + random() * 2.1, 1.4 + random() * 2, '#d3e0e578');
  }
  stroke(ctx, '#29374e', 22, () => ctx.roundRect(4, 4, 504, 280, 33));
  stroke(ctx, '#8790a565', 2.3, () => ctx.roundRect(13, 13, 486, 262, 24));
  fill(ctx, '#35435b', 175, 0, 10, 288);
  fill(ctx, '#8790a554', 176, 15, 1.4, 257);
  fill(ctx, gradient(ctx, 0, 257, 0, 288, [[0, '#475671'], [1, '#2c394f']]), 0, 263, 512, 25);
}

const RECORDS = [
  { title: '潮風', subtitle: 'TIDELINE SUNSET', artist: 'MIO AOKI', sky: '#dc8b70', ink: '#394661', pale: '#fff0c2' },
  { title: '夜航', subtitle: 'COBALT LOCAL', artist: 'THE PLATFORM TRIO', sky: '#4c6a9e', ink: '#273854', pale: '#f2dfac' },
  { title: '珈琲時間', subtitle: 'CAFÉ AT TEN', artist: 'NAMI & THE FOUR', sky: '#ce796d', ink: '#614450', pale: '#f8e1bb' },
  { title: '緑の波', subtitle: 'EMERALD GROOVES', artist: 'HARBOR QUARTET', sky: '#5e927e', ink: '#345450', pale: '#f0dc9e' },
];

function drawRecordSleeve(ctx, index) {
  const { title, subtitle, artist, sky, ink, pale } = RECORDS[index];
  fill(ctx, sky);
  ctx.strokeStyle = pale;
  ctx.lineWidth = 1;
  ctx.strokeRect(10.5, 10.5, 235, 235);
  clipRect(ctx, 17, 60, 222, 144, () => {
    fill(ctx, ink, 17, 60, 222, 144);
    if (index === 0) {
      fill(ctx, '#db8e74', 17, 60, 222, 81);
      ellipse(ctx, 165, 119, 43, 43, '#ffe1a0');
      fill(ctx, ink, 17, 140, 222, 64);
      for (let y = 143; y < 201; y += 5.9) {
        const width = 52 + (y - 143) * 1.54;
        const left = 165 - width * 0.5 + Math.sin(y * 0.33) * 13;
        fill(ctx, '#e8a47b', left, y, width, 1 + (y - 143) * 0.056);
      }
      polygon(ctx, [[17, 141], [61, 128], [99, 142], [17, 150]], '#52617a');
    } else if (index === 1) {
      fill(ctx, '#415e91', 17, 60, 222, 144);
      ellipse(ctx, 162, 106, 25, 25, pale);
      const random = seededRandom(570);
      for (let x = 21; x < 236; x += 19) {
        const y = 107 + random() * 62;
        fill(ctx, x % 2 ? '#2d405f' : '#344d79', x, y, 16, 206 - y);
        for (let tile = y + 8; tile < 189; tile += 8) {
          fill(ctx, random() > 0.4 ? '#ebcb93' : '#7696b1', x + 3 + random() * 4, tile, 2.8, 2);
        }
      }
      stroke(ctx, '#b8a9a4', 3.5, () => {
        ctx.moveTo(13, 189);
        ctx.bezierCurveTo(93, 183, 136, 159, 241, 160);
      });
      line(ctx, [[16, 196], [241, 166]], '#d9ab88', 1.1);
    } else if (index === 2) {
      fill(ctx, '#a55c57', 17, 60, 222, 144);
      for (let x = 10; x < 241; x += 24) polygon(ctx, [[x, 60], [x + 11, 60], [x + 88, 204], [x + 68, 204]], '#c07165');
      ellipse(ctx, 127, 174, 71, 16, '#764b51');
      ellipse(ctx, 129, 164, 56, 12, '#e7bb96');
      stroke(ctx, pale, 6.5, () => ctx.ellipse(170, 130, 16, 12, -0.36, 0, TAU));
      shape(ctx, pale, () => {
        ctx.moveTo(90, 111);
        ctx.lineTo(165, 111);
        ctx.bezierCurveTo(166, 151, 151, 164, 128, 164);
        ctx.bezierCurveTo(105, 164, 89, 145, 90, 111);
      });
      ellipse(ctx, 128, 112, 37, 6.7, '#81624c');
      for (const x of [119, 135]) stroke(ctx, '#ffe0b9bc', 1.9, () => {
        ctx.moveTo(x, 101);
        ctx.bezierCurveTo(x - 16, 89, x + 18, 84, x + 1, 71);
      });
    } else {
      for (let i = 0; i < 12; i++) {
        const y = 66 + i * 12.4;
        stroke(ctx, '#86b09a', 2.5, () => {
          ctx.moveTo(5, y);
          ctx.bezierCurveTo(84, y + 40, 134, y - 40, 249, y);
        });
      }
      ellipse(ctx, 145, 131, 55, 55, '#31504e');
      recordGrooves(ctx, 145, 131, 54, '#a5b89a');
      ellipse(ctx, 145, 131, 14, 14, pale);
      ellipse(ctx, 145, 131, 2.8, 2.8, ink);
    }
  });
  paperGrain(ctx, 878 + index);
  label(ctx, title, 21, 29, `800 22px ${BRUSH}`, pale, { align: 'left', tracking: 1.3 });
  label(ctx, artist, 235, 46, `600 8px ${SANS}`, pale, { align: 'right', tracking: 1 });
  label(ctx, subtitle, 128, 223, `800 15px ${SANS}`, pale, { maxWidth: 202, tracking: 1.7 });
}

function shoreLogo(ctx, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius);
  ellipse(ctx, 0, 0, 1, 1, '#287e75');
  ring(ctx, 0, 0, 0.84, '#a3d8bd', 0.026);
  shape(ctx, '#fff1cb', () => {
    ctx.moveTo(0, -0.68);
    ctx.bezierCurveTo(-0.13, -0.47, -0.43, -0.19, -0.43, 0.12);
    ctx.bezierCurveTo(-0.43, 0.64, 0.45, 0.64, 0.45, 0.12);
    ctx.bezierCurveTo(0.45, -0.14, 0.20, -0.39, 0, -0.68);
  });
  ctx.lineCap = 'round';
  stroke(ctx, '#ee8a67', 0.11, () => {
    ctx.moveTo(-0.65, 0.35);
    ctx.bezierCurveTo(-0.20, 0.05, 0.17, 0.57, 0.67, 0.24);
  });
  ctx.restore();
}

function drawKonbiniSign(ctx) {
  fill(ctx, gradient(ctx, 0, 0, 0, 216, [[0, '#feffe6'], [0.54, '#ffefcc'], [1, '#ead4a7']]), 0, 0, 2048, 216);
  for (const [y, height, color] of [[0, 11, '#388e82'], [11, 10, '#70c4ae'], [25, 5, '#ee8e68'],
    [181, 8, '#ee8e68'], [192, 16, '#68c2aa'], [208, 8, '#388e82']]) fill(ctx, color, 0, y, 2048, height);
  fill(ctx, '#fff7dc91', 0, 32, 2048, 2);
  shadeDisc(ctx, 1024, 62, 950, 91, [255, 252, 226], [[0, 0.86], [0.55, 0.49], [1, 0]]);
  shoreLogo(ctx, 406, 106, 62);
  label(ctx, '雨岸マート', 518, 86, `900 84px ${JP}`, '#255d58',
    { align: 'left', maxWidth: 674, tracking: 5 });
  label(ctx, 'A M A N E  S H O R E', 527, 147, `800 25px ${SANS}`, '#39786e', { align: 'left', tracking: 3.7 });
  fill(ctx, '#b78d68', 1260, 54, 2, 107);
  label(ctx, '24 OPEN', 1461, 107, `800 61px ${SANS}`, '#29645d', { tracking: 4 });
  for (const x of [128, 1919]) shoreLogo(ctx, x, 106, 36);
}

function drawVinylFasciaSign(ctx) {
  fill(ctx, gradient(ctx, 0, 0, 0, 192, [[0, '#60453e'], [0.54, '#4d3a3b'], [1, '#49363a']]), 0, 0, 1024, 192);
  const gold = '#cca57b';
  stroke(ctx, gold, 1.7, () => ctx.roundRect(11, 11, 1002, 170, 3));
  stroke(ctx, '#9d765e', 0.85, () => ctx.roundRect(17, 17, 990, 158, 2));
  recordGrooves(ctx, 118, 96, 56, gold);
  ellipse(ctx, 118, 96, 3.2, 3.2, '#5a4040');
  line(ctx, [[204, 38], [204, 154]], gold, 1.3);
  label(ctx, '潮音レコード & 珈琲', 602, 71, `800 55px ${BRUSH}`, '#fff0cc', { tracking: 2.6, maxWidth: 742 });
  label(ctx, 'SHIO-NE VINYL & COFFEE', 602, 129, `700 25px ${SANS}`, '#e7c29a', { tracking: 3.7 });
  for (const x of [27, 997]) for (const y of [26, 166]) ellipse(ctx, x, y, 2.2, 2.2, gold);
}

function drawVinylNeonSign(ctx) {
  const pink = '#fb758d';
  fill(ctx, gradient(ctx, 0, 0, 256, 0, [[0, '#293449'], [0.51, '#3c384c'], [1, '#283348']]), 0, 0, 256, 768);
  neonStroke(ctx, pink, '#ffd5d8', 4.6, () => ctx.roundRect(24, 21, 208, 726, 29));
  stroke(ctx, '#bd799280', 1.1, () => ctx.roundRect(33, 30, 190, 708, 20));
  label(ctx, 'SHIO-NE', 128, 62, `700 17px ${SANS}`, '#ffd5bb', { tracking: 4 });
  for (const [index, glyph] of [...'レコード·珈琲'].entries()) {
    const y = 123 + index * 77;
    if (glyph === 'ー') {
      neonStroke(ctx, pink, '#ffe3db', 8, () => {
        ctx.moveTo(128, y - 20);
        ctx.lineTo(128, y + 20);
      });
      continue;
    }
    const color = index > 4 ? '#f8b490' : pink;
    const font = `700 ${glyph === '·' ? 55 : 69}px ${JP}`;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.lineJoin = 'round';
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = color;
    ctx.strokeText(glyph, 128, y);
    ctx.shadowBlur = 0;
    label(ctx, glyph, 128, y, font, '#ffe0d5');
    ctx.restore();
  }
  neonStroke(ctx, pink, '#ffe3db', 3.1, () => {
    for (const radius of [20, 13, 5.3]) {
      ctx.moveTo(128 + radius, 701);
      ctx.arc(128, 701, radius, 0, TAU);
    }
  });
}

function drawLaundrySign(ctx) {
  fill(ctx, gradient(ctx, 0, 0, 0, 192, [[0, '#b0e0cb'], [0.50, '#64b1a8'], [1, '#398a86']]), 0, 0, 1024, 192);
  stroke(ctx, '#e1f2e1', 2.1, () => ctx.roundRect(11, 11, 1002, 170, 5));
  fill(ctx, '#367a78', 34, 31, 140, 129);
  stroke(ctx, '#f1fff0', 3.5, () => ctx.roundRect(41, 38, 126, 115, 10));
  ring(ctx, 104, 103, 34, '#f4ffed', 4.0);
  ring(ctx, 104, 103, 25.8, '#9bd5c0', 1.8);
  stroke(ctx, '#d7f5e6', 2.7, () => {
    ctx.moveTo(83, 104);
    ctx.bezierCurveTo(96, 91, 110, 116, 125, 101);
  });
  ellipse(ctx, 55, 51, 2.7, 2.7, '#f1fff0');
  fill(ctx, '#d7f5e6', 130, 49, 22, 3);
  label(ctx, '波音コインランドリー', 592, 70, `900 56px ${JP}`, '#2f6268', { maxWidth: 794, tracking: 1.45 });
  fill(ctx, '#387e80', 197, 112, 775, 36);
  label(ctx, '24H COIN LAUNDRY', 584, 131, `800 25px ${SANS}`, '#f2ffef', { tracking: 5.1 });
  line(ctx, [[200, 163], [971, 163]], '#d5f4de86', 1);
}

function drawNoren(ctx) {
  const random = seededRandom(11193);
  const dye = noiseField(22, 16, random);
  raster(ctx, (u, v) => {
    const panel = fract(u * 4);
    const edge = Math.min(panel, 1 - panel);
    const folds = Math.sin(TAU * panel) * 7;
    const fiber = Math.sin(TAU * v * 115) * 1.7 + Math.sin(TAU * u * 193) * 2.3;
    const tone = 48 + folds + fiber + (dye(u, v) - 0.5) * 10 + (random() - 0.5) * 6;
    const slit = ramp(0.12, 0.145, v) * (1 - ramp(0.006, 0.038, edge));
    return [lerp(tone, 36, slit), lerp(tone + 12, 45, slit), lerp(tone + 36, 67, slit)];
  });
  fill(ctx, '#2c3756d9', 0, 0, 512, 24);
  fill(ctx, '#9aacbb64', 0, 24, 512, 1.5);
  for (let i = 0; i < 4; i++) {
    const x = i * 128;
    fill(ctx, '#b4b9ce59', x + 8, 240, 111, 1.4);
    ctx.save();
    ctx.translate(x + 64, 111);
    ctx.rotate([-0.055, 0.035, -0.065, 0.025][i]);
    label(ctx, '雨岸拉麺'[i], 0, 0, `800 ${[80, 79, 76, 81][i]}px ${BRUSH}`, '#fff2d7', { maxWidth: 106 });
    ctx.restore();
  }
  ctx.save();
  ctx.translate(448, 195);
  ring(ctx, 0, 0, 23, '#fff0d5', 2.2);
  for (const y of [-5, 2, 9]) stroke(ctx, '#fff0d5', 2.2, () => {
    ctx.moveTo(-14, y);
    ctx.bezierCurveTo(-2, y - 9, 2, y + 9, 14, y);
  });
  ctx.restore();
}

function posterCup(ctx, x, y, matcha) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 83, 49, 11, '#59413c45');
  shape(ctx, gradient(ctx, -38, 12, 40, 12,
    [[0, '#c8ac8e'], [0.33, '#f9e7c1'], [1, '#d5bc93']]), () => {
    ctx.moveTo(-36, 5);
    ctx.lineTo(36, 5);
    ctx.lineTo(27, 77);
    ctx.quadraticCurveTo(0, 87, -27, 77);
    ctx.closePath();
  });
  ellipse(ctx, 0, 6, 37, 10, '#fff1cf');
  ellipse(ctx, 0, 5, 31, 7.5, matcha ? '#688253' : '#81543d');
  stroke(ctx, '#f5d6a0', 1.8, () => ctx.ellipse(0, 5, 17, 3.6, 0, 0.3, TAU - 0.3));
  shoreLogo(ctx, 0, 45, 16);
  ctx.restore();
}

function drawKonbiniPoster(ctx, matcha) {
  const accent = matcha ? '#3d7262' : '#984e40';
  const light = matcha ? '#edf0cc' : '#fff0d3';
  const bg = matcha ? '#95ba98' : '#d5886e';
  fill(ctx, gradient(ctx, 0, 0, 256, 364, [[0, light], [0.52, bg], [1, accent]]));
  ctx.strokeStyle = light;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(8.5, 8.5, 239, 347);
  shoreLogo(ctx, 33, 32, 15);
  label(ctx, '雨岸マート', 55, 32, `800 12px ${JP}`, accent, { align: 'left', tracking: 1.2 });
  label(ctx, matcha ? '抹茶とおにぎり' : 'おでんと珈琲', 128, 71, `900 29px ${BRUSH}`, accent,
    { maxWidth: 224, tracking: 0.75 });
  label(ctx, matcha ? 'MATCHA & ONIGIRI' : 'ODEN & HOT COFFEE', 128, 101,
    `800 11px ${SANS}`, accent, { tracking: 1.4 });
  ellipse(ctx, 120, 210, 89, 89, light);
  ellipse(ctx, 120, 210, 80, 80, matcha ? '#c6d8ae' : '#edbb90');
  if (matcha) {
    for (const [x, y, scale] of [[30, 232, 0.75], [39, 254, 0.91]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      shape(ctx, '#fff1d4', () => {
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(11, -28, 38, -59);
        ctx.quadraticCurveTo(47, -68, 56, -54);
        ctx.quadraticCurveTo(72, -34, 85, -5);
        ctx.quadraticCurveTo(92, 10, 75, 12);
        ctx.lineTo(13, 12);
        ctx.quadraticCurveTo(-3, 11, 0, 0);
      });
      polygon(ctx, [[27, 11], [31, -19], [56, -21], [60, 11]], '#3d5b4f');
      ctx.restore();
    }
  } else {
    ellipse(ctx, 83, 233, 63, 22, '#8852474d');
    shape(ctx, '#925b4d', () => {
      ctx.moveTo(23, 210);
      ctx.lineTo(144, 210);
      ctx.quadraticCurveTo(136, 256, 82, 256);
      ctx.quadraticCurveTo(33, 254, 23, 210);
    });
    ellipse(ctx, 83, 211, 61, 25, '#f5d098');
    ellipse(ctx, 83, 211, 53, 20, '#be8155');
    ellipse(ctx, 59, 209, 19, 12, '#e6c292');
    ellipse(ctx, 104, 205, 15, 12, '#e8c290');
    polygon(ctx, [[76, 211], [115, 223], [70, 227]], '#a27459');
    ellipse(ctx, 113, 208, 6.6, 6.6, '#e2a55c');
    for (const x of [67, 104]) stroke(ctx, '#fff3ccbe', 2.0, () => {
      ctx.moveTo(x, 190);
      ctx.bezierCurveTo(x - 16, 178, x + 12, 164, x + 2, 151);
    });
  }
  posterCup(ctx, 173, 171, matcha);
  fill(ctx, light, 21, 307, 214, 31);
  label(ctx, matcha ? '宇治抹茶   ¥240' : 'あったかおでん   ¥130〜', 128, 322,
    `800 16px ${JP}`, accent, { maxWidth: 194, tracking: 1 });
  paperGrain(ctx, matcha ? 4751 : 4750);
}

function drawVending(ctx) {
  const random = seededRandom(53091);
  fill(ctx, gradient(ctx, 0, 0, 256, 512, [[0, '#ecac91'], [0.24, '#ca625a'], [1, '#a54748']]));
  fill(ctx, '#f7e9d8', 10, 10, 236, 365);
  fill(ctx, '#c95d58', 15, 18, 226, 36);
  shoreLogo(ctx, 32, 36, 12);
  label(ctx, '雨岸ドリンク', 132, 36, `800 19px ${JP}`, '#fff2d5', { tracking: 2.1 });
  const colors = [
    ['#e6996a', '#a7c293', '#e7e2c3', '#6b9cbc', '#cc7d72', '#d9ac6e'],
    ['#89c6c1', '#bbd29d', '#c69082', '#e9c078', '#9eaaad', '#c1a4b4'],
    ['#dfc893', '#a9846e', '#f3d4a1', '#c6846f', '#bd9c79', '#dddccb'],
  ];
  const drinks = [['桃', '茶', '水', 'ラムネ', '苺', '柚子'], ['ソーダ', '抹茶', '梅', 'レモン', '水', 'ぶどう'],
    ['ミルク', '珈琲', 'ゆず', '紅茶', '玄米茶', '茶']];
  for (let row = 0; row < 3; row++) {
    const y = 61 + row * 100;
    const hot = row === 2;
    fill(ctx, gradient(ctx, 15, y, 15, y + 75, [[0, '#fdf5d8'], [0.65, '#e2e4d0'], [1, '#8b9b9c']]), 15, y, 226, 73);
    for (let col = 0; col < 6; col++) {
      const x = 23 + col * 36;
      const h = 38 + random() * 19;
      const top = y + 67 - h;
      const shade = colors[row][col];
      ellipse(ctx, x + 13, y + 68, 13, 3.4, '#4e667275');
      shape(ctx, gradient(ctx, x, 0, x + 25, 0, [[0, '#6e7780'], [0.19, shade], [0.62, shade], [1, '#77878b']]),
        () => ctx.roundRect(x, top, 25, h, [3, 3, 2, 2]));
      ellipse(ctx, x + 12.5, top + 1, 10.7, 2.3, '#dedecd');
      fill(ctx, '#fcf4d9b2', x + 1, top + h * 0.34, 23, h * 0.36);
      label(ctx, drinks[row][col], x + 12.5, top + h * 0.52, `700 8px ${JP}`, '#3d5154', { maxWidth: 21 });
      fill(ctx, '#fff3cd76', x + 4, top + 5, 1.5, h * 0.67);
    }
    fill(ctx, hot ? '#c26052' : '#488eae', 15, y + 73, 226, 20);
    label(ctx, hot ? 'HOT' : 'COLD', 21, y + 83, `800 9px ${SANS}`, '#fff8e6', { align: 'left' });
    for (const x of [80, 136, 193]) {
      label(ctx, '¥130', x, y + 83, `700 9px ${SANS}`, '#fff8e6');
      ellipse(ctx, x + 17, y + 83, 2.6, 2.6, '#e5d99e');
    }
  }
  fill(ctx, '#f5e5d3', 16, 381, 224, 107);
  shape(ctx, '#586778', () => ctx.roundRect(31, 409, 127, 63, 7));
  shape(ctx, '#343f52', () => ctx.roundRect(39, 417, 111, 43, 5));
  fill(ctx, '#969f9e', 40, 451, 109, 3);
  fill(ctx, '#b6bbb1', 171, 400, 55, 76);
  fill(ctx, '#527775', 179, 406, 39, 12);
  label(ctx, '¥130', 198, 412, `700 8px ${SANS}`, '#dff1bc');
  fill(ctx, '#6c7680', 178, 429, 39, 17);
  fill(ctx, '#273752', 184, 435, 26, 4);
  fill(ctx, '#969f9c', 186, 434, 24, 1);
  label(ctx, '硬貨', 198, 457, `700 8px ${JP}`, '#4d6169');
  fill(ctx, '#737f85', 188, 465, 22, 4);
}

function atDesignSize(ctx, width, height, draw) {
  ctx.scale(ctx.canvas.width / width, ctx.canvas.height / height);
  draw(ctx);
}

export function createTextureBank() {
  const textures = [];
  const road = roadSurface();
  const stone = stoneSurface();

  function makeTexture(name, width, height, draw, { repeat = false, data = false, topDown = false } = {}) {
    const ctx = canvas2D(width, height);
    draw(ctx);
    const texture = new THREE.CanvasTexture(ctx.canvas);
    texture.name = name;
    texture.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.wrapS = texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    if (topDown) {
      // Keep the canvas in top-down UV order and convert the boulevard's plane UVs.
      texture.flipY = false;
      texture.repeat.y = -1;
      texture.offset.y = 1;
    }
    textures.push(texture);
    return texture;
  }

  function dispose() {
    for (const texture of textures.splice(0)) texture.dispose();
  }

  try {
    return {
      roadAlbedo: makeTexture('roadAlbedo', 2048, 512, (ctx) => drawRoad(ctx, road, false), { topDown: true }),
      roadRoughness: makeTexture('roadRoughness', 1024, 256, (ctx) => drawRoad(ctx, road, true),
        { data: true, topDown: true }),
      wetAsphalt: makeTexture('wetAsphalt', 512, 512, (ctx) => drawAsphaltTile(ctx, false), { repeat: true }),
      asphaltRoughness: makeTexture('asphaltRoughness', 512, 512, (ctx) => drawAsphaltTile(ctx, true),
        { repeat: true, data: true }),
      sidewalkTile: makeTexture('sidewalkTile', 512, 512, drawSidewalk, { repeat: true }),
      canalStone: makeTexture('canalStone', 1024, 512, (ctx) => stone(ctx, false), { repeat: true }),
      canalStoneBump: makeTexture('canalStoneBump', 512, 256, (ctx) => stone(ctx, true), { repeat: true, data: true }),
      cedarPlank: makeTexture('cedarPlank', 512, 512, (ctx) => drawWood(ctx, false), { repeat: true }),
      yakisugiWood: makeTexture('yakisugiWood', 512, 512, (ctx) => drawWood(ctx, true), { repeat: true }),
      tatamiMat: makeTexture('tatamiMat', 512, 512, drawTatami, { repeat: true }),
      plasterWall: makeTexture('plasterWall', 512, 512, drawPlaster, { repeat: true }),
      brickWall: makeTexture('brickWall', 512, 512, drawBrick, { repeat: true }),
      roofTile: makeTexture('roofTile', 512, 512, drawRoof, { repeat: true }),
      konbiniFascia: makeTexture('konbiniFascia', 1024, 256, (ctx) => atDesignSize(ctx, 2048, 216, drawKonbiniSign)),
      vinylSignMain: makeTexture('vinylSignMain', 1024, 256, (ctx) => atDesignSize(ctx, 1024, 192, drawVinylFasciaSign)),
      vinylNeonVertical: makeTexture('vinylNeonVertical', 256, 1024, (ctx) => atDesignSize(ctx, 256, 768, drawVinylNeonSign)),
      tramTimetable: makeTexture('tramTimetable', 256, 512, drawTramTimetable),
      windowCurtainLit: makeTexture('windowCurtainLit', 512, 512, drawWindow),
      softGlowSprite: makeTexture('softGlowSprite', 256, 256, drawGlow),
      steamPuff: makeTexture('steamPuff', 256, 256, drawSteam),
      gardenSoil: makeTexture('gardenSoil', 512, 512, drawSoil, { repeat: true }),
      boulevardGIMap: makeTexture('boulevardGIMap', 2048, 512, drawBoulevard),
      boulevardGIGlowMap: makeTexture('boulevardGIGlowMap', 2048, 512, drawBoulevardGlow),
      southYardGIMap: makeTexture('southYardGIMap', 2048, 1024, drawSouthYard),
      southYardGIGlowMap: makeTexture('southYardGIGlowMap', 2048, 1024, drawSouthYardGlow),
      homeFloor1Map: makeTexture('homeFloor1Map', 1536, 992, drawHomeFloor1),
      homeFloor2Map: makeTexture('homeFloor2Map', 1024, 1160, drawHomeFloor2),
      bedQuiltMap: makeTexture('bedQuiltMap', 512, 512, drawBedQuilt),
      kotatsuQuiltMap: makeTexture('kotatsuQuiltMap', 512, 512, drawKotatsuQuilt),
      tealSubwayTileMap: makeTexture('tealSubwayTileMap', 512, 256, drawSubwayTile, { repeat: true }),
      artMountainMoonMap: makeTexture('artMountainMoonMap', 512, 384, drawMountainMoon),
      artDiptychLeftMap: makeTexture('artDiptychLeftMap', 256, 384, (ctx) => drawDiptych(ctx, false)),
      artDiptychRightMap: makeTexture('artDiptychRightMap', 256, 384, (ctx) => drawDiptych(ctx, true)),
      artStudyPrintMap: makeTexture('artStudyPrintMap', 384, 512, drawStudyPrint),
      bentoLidMap: makeTexture('bentoLidMap', 256, 256, drawBentoLid),
      tvScreenMap: makeTexture('tvScreenMap', 512, 288, drawTV),
      recordSleeves: RECORDS.map((_, i) => makeTexture(`recordSleeves[${i}]`, 256, 256, (ctx) => drawRecordSleeve(ctx, i))),
      konbiniSign: makeTexture('konbiniSign', 2048, 216, drawKonbiniSign),
      konbiniPosterA: makeTexture('konbiniPosterA', 256, 364, (ctx) => drawKonbiniPoster(ctx, false)),
      konbiniPosterB: makeTexture('konbiniPosterB', 256, 364, (ctx) => drawKonbiniPoster(ctx, true)),
      vinylNeonSign: makeTexture('vinylNeonSign', 256, 768, drawVinylNeonSign),
      vinylFasciaSign: makeTexture('vinylFasciaSign', 1024, 192, drawVinylFasciaSign),
      laundrySign: makeTexture('laundrySign', 1024, 192, drawLaundrySign),
      ramenNoren: makeTexture('ramenNoren', 512, 256, drawNoren),
      tramStopSign: makeTexture('tramStopSign', 256, 512, drawTramTimetable),
      vendingFront: makeTexture('vendingFront', 256, 512, drawVending),
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
