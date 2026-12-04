// Sculpted high-craft native Three.js hero landmarks & props for Rainshore Town.
// Uses beveled ExtrudeGeometry, LatheGeometry, CatmullRomCurve3 TubeGeometry,
// and organic vertex-perturbed foliage clusters with unified PBR material calibration.

import * as THREE from 'three';
import { BOUNDS, ZONES } from './config.mjs';

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shadowOn(obj, cast = true, receive = true) {
  obj.traverse(c => {
    if (c.isMesh) {
      c.castShadow = cast;
      c.receiveShadow = receive;
    }
  });
  return obj;
}

// ============================================================================
// 1. ARCHED CEDAR-AND-STONE CANAL FOOTBRIDGE (X=-1.2, Z: 0.05 -> 4.35)
// ============================================================================
export function createArchedBridge({ textures, glow }) {
  const g = new THREE.Group();
  g.name = 'Hero · Arched Canal Bridge';

  const { centerX, width, startZ, endZ } = ZONES.bridge;
  const span = endZ - startZ; // 4.30m
  const halfW = width * 0.5;  // 1.25m

  // Smooth arch profile matching world.json walkEdge arch (north y=0.18 -> peak 0.98 -> south y=0.40)
  function deckY(t) {
    const linear = THREE.MathUtils.lerp(BOUNDS.northSidewalkY, BOUNDS.southYardY, t);
    return linear + Math.sin(t * Math.PI) * 0.69;
  }

  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.canalStone,
    bumpMap: textures.canalStoneBump,
    bumpScale: 0.03,
    color: '#9aa0a8',
    roughness: 0.84,
    metalness: 0.06,
  });
  const graniteCapMat = new THREE.MeshStandardMaterial({
    color: '#7a818c',
    roughness: 0.72,
    metalness: 0.08,
  });
  const cedarMat = new THREE.MeshStandardMaterial({
    map: textures.cedarPlank,
    color: '#c99764',
    roughness: 0.64,
    metalness: 0.04,
  });
  const darkCedarMat = new THREE.MeshStandardMaterial({
    color: '#463327',
    roughness: 0.68,
    metalness: 0.06,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: '#2e2c2b',
    roughness: 0.42,
    metalness: 0.72,
  });
  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: '#fff2d0',
    emissive: '#ffbe62',
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });
  glow.register(lanternGlassMat, { day: 0.12, night: 1.75 });

  // Stone arch spandrel sides (ExtrudeGeometry for crisp arched bridge cheeks!)
  const archShape = new THREE.Shape();
  const segs = 24;
  archShape.moveTo(0, -0.95);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    archShape.lineTo(t * span, deckY(t) - 0.082);
  }
  archShape.lineTo(span, -0.95);
  // Underside true circular/parabolic stone arch opening clearing water at y=-0.68
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const zPos = t * span;
    const underY = -0.95 + Math.sin(t * Math.PI) * 1.48;
    archShape.lineTo(zPos, underY);
  }
  archShape.closePath();

  const archGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  // Rotate so shape X maps to +Z (startZ -> endZ) and extrude depth maps across X
  archGeo.rotateY(-Math.PI / 2);
  const archMesh = new THREE.Mesh(archGeo, stoneMat);
  archMesh.position.set(centerX + halfW, 0, startZ);
  g.add(archMesh);

  // Flush carved stone voussoir coping trim along both arch faces (decorative non-solid)
  const ribCount = 15;
  for (const side of [-1, 1]) {
    for (let i = 1; i < ribCount; i++) {
      const t = i / ribCount;
      const z = startZ + t * span;
      const y = -0.92 + Math.sin(t * Math.PI) * 1.48;
      const dy = Math.cos(t * Math.PI) * Math.PI * 1.48 / span;
      const block = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.15, 0.18), graniteCapMat);
      block.position.set(centerX + side * (halfW + 0.015), y + 0.08, z);
      block.rotation.x = Math.atan2(dy, 1);
      block.userData.visitorNonSolid = true;
      g.add(block);
    }
  }

  // Continuous gap-free curved cedar collision + visual bridge deck (eliminates vertical jitter)
  const deckSegs = 36;
  const deckW = width - 0.14;
  const deckX0 = centerX - deckW * 0.5;
  const deckX1 = centerX + deckW * 0.5;
  const deckZ0 = startZ - 0.06;
  const deckZ1 = endZ + 0.06;
  const deckPos = [];
  const deckUv = [];
  const deckIdx = [];
  const deckThick = 0.065;
  const surfY = zPos => {
    const t = THREE.MathUtils.clamp((zPos - startZ) / span, 0, 1);
    return deckY(t) + 0.014 * Math.sin(t * Math.PI);
  };
  for (let i = 0; i <= deckSegs; i++) {
    const u = i / deckSegs;
    const z = THREE.MathUtils.lerp(deckZ0, deckZ1, u);
    const yTop = surfY(z);
    const yBot = yTop - deckThick;
    // 4 vertices per slice: 0:topLeft, 1:topRight, 2:botLeft, 3:botRight
    deckPos.push(
      deckX0, yTop, z,
      deckX1, yTop, z,
      deckX0, yBot, z,
      deckX1, yBot, z,
    );
    const vCoord = u * 2.2;
    deckUv.push(0, vCoord, 1, vCoord, 0, vCoord, 1, vCoord);
  }
  for (let i = 0; i < deckSegs; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Top face (+Y outward CCW looking down): (a0, b0, b1), (a0, b1, a1)
    deckIdx.push(a + 0, b + 0, b + 1, a + 0, b + 1, a + 1);
    // Bottom face (-Y outward)
    deckIdx.push(a + 2, a + 3, b + 3, a + 2, b + 3, b + 2);
    // West side (-X outward)
    deckIdx.push(a + 0, a + 2, b + 2, a + 0, b + 2, b + 0);
    // East side (+X outward)
    deckIdx.push(a + 1, b + 3, a + 3, a + 1, b + 1, b + 3);
  }
  // North & South end caps
  deckIdx.push(0, 1, 3, 0, 3, 2);
  const last = deckSegs * 4;
  deckIdx.push(last + 0, last + 2, last + 3, last + 0, last + 3, last + 1);
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
  deckGeo.setIndex(deckIdx);
  deckGeo.computeVertexNormals();
  const deckMesh = new THREE.Mesh(deckGeo, cedarMat);
  deckMesh.name = 'Bridge Continuous Cedar Deck';
  g.add(deckMesh);

  // Tactile non-solid cross-plank trim slats layered cleanly atop the continuous deck
  const plankCount = 26;
  const plankGeo = new THREE.BoxGeometry(deckW - 0.04, 0.016, span / plankCount * 0.84);
  for (let i = 0; i < plankCount; i++) {
    const t = (i + 0.5) / plankCount;
    const z = startZ + t * span;
    const y = surfY(z);
    const slope = (surfY(z + 0.04) - surfY(z - 0.04)) / 0.08;
    const plank = new THREE.Mesh(plankGeo, cedarMat);
    plank.position.set(centerX, y - 0.002, z);
    plank.rotation.x = -Math.atan(slope);
    plank.userData.visitorNonSolid = true;
    g.add(plank);
  }

  // Curved cedar & bronze railings along West & East sides
  for (const side of [-1, 1]) {
    const rx = centerX + side * (halfW - 0.08);
    const railPtsTop = [];
    const railPtsMid = [];
    const balusterCount = 11;
    for (let i = 0; i <= balusterCount; i++) {
      const t = i / balusterCount;
      const z = startZ + 0.18 + t * (span - 0.36);
      const y = deckY(t);
      railPtsTop.push(new THREE.Vector3(rx, y + 0.88, z));
      railPtsMid.push(new THREE.Vector3(rx, y + 0.48, z));
      const isEnd = i === 0 || i === balusterCount || i === Math.floor(balusterCount / 2);
      const postW = isEnd ? 0.13 : 0.07;
      const postH = isEnd ? 0.98 : 0.88;
      const post = new THREE.Mesh(new THREE.BoxGeometry(postW, postH, postW), darkCedarMat);
      post.position.set(rx, y + postH * 0.5 - 0.025, z);
      g.add(post);
      if (isEnd) {
        // Bronze giboshi cap finial
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 0.11, 8), bronzeMat);
        cap.position.set(rx, y + postH + 0.055, z);
        cap.userData.visitorNonSolid = true;
        g.add(cap);
      }
    }
    const topCurve = new THREE.CatmullRomCurve3(railPtsTop);
    const midCurve = new THREE.CatmullRomCurve3(railPtsMid);
    const topRail = new THREE.Mesh(new THREE.TubeGeometry(topCurve, 22, 0.052, 6, false), darkCedarMat);
    const midRail = new THREE.Mesh(new THREE.TubeGeometry(midCurve, 22, 0.032, 6, false), darkCedarMat);
    g.add(topRail, midRail);

    // 4 Corner Stone Bollards & Glowing Bronze Bridge Lanterns
    // North bollards sit cleanly on the bridge shoulder (z = startZ + 0.21) so the north promenade stays open.
    for (const end of [0, 1]) {
      const zPier = end === 0 ? startZ + 0.21 : endZ - 0.02;
      const yBase = end === 0 ? BOUNDS.northSidewalkY : BOUNDS.southYardY;
      const px = centerX + side * (halfW + 0.12);
      const bSize = end === 0 ? 0.36 : 0.42;

      const bollard = new THREE.Mesh(new THREE.BoxGeometry(bSize, 0.72, bSize), graniteCapMat);
      bollard.position.set(px, yBase + 0.32, zPier);
      g.add(bollard);

      // Leave the SE bollard top (side === 1 && end === 1) clear for the Napping Orange Tabby Cat,
      // and mount the SE lantern slightly offset behind it!
      const lx = (side === 1 && end === 1) ? px + 0.34 : px;
      const lz = zPier;
      const lBaseY = (side === 1 && end === 1) ? yBase : yBase + 0.68;
      const lStemH = (side === 1 && end === 1) ? 1.18 : 0.48;

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.055, lStemH, 8), bronzeMat);
      stem.position.set(lx, lBaseY + lStemH * 0.5, lz);
      stem.userData.visitorNonSolid = true;
      g.add(stem);

      const lampY = lBaseY + lStemH + 0.14;
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.085, 0.24, 6), lanternGlassMat);
      glass.position.set(lx, lampY, lz);
      glass.userData.visitorNonSolid = true;
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.20, 0.13, 6), bronzeMat);
      hood.position.set(lx, lampY + 0.17, lz);
      hood.userData.visitorNonSolid = true;
      g.add(glass, hood);

      glow.addHalo(g, [lx, lampY, lz], { color: '#ffca72', scale: 1.55, opacityNight: 0.58 });
    }
  }

  return shadowOn(g, true, true);
}

// ============================================================================
// 2. NAPPING ORANGE TABBY CAT (curled on SE Bridge Stone Bollard!)
// ============================================================================
export function createSleepingCat() {
  const g = new THREE.Group();
  g.name = 'Hero · Sleeping Orange Cat';
  g.userData.visitorNonSolid = true;

  const orangeMat = new THREE.MeshStandardMaterial({ color: '#e68c42', roughness: 0.82 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#f5dcc0', roughness: 0.86 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#b55b22', roughness: 0.85 });
  const noseMat = new THREE.MeshStandardMaterial({ color: '#e08585', roughness: 0.6 });

  // Cozy round curled body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), orangeMat);
  body.scale.set(1.25, 0.72, 1.0);
  body.position.set(0, 0.10, 0);
  g.add(body);

  // Subtle tabby back stripes
  for (let i = -1; i <= 1; i++) {
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.015, 6, 12, Math.PI * 0.9), stripeMat);
    stripe.rotation.y = Math.PI / 2;
    stripe.position.set(i * 0.055, 0.11, 0);
    g.add(stripe);
  }

  // Tucked head resting on paws
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), orangeMat);
  head.scale.set(1.06, 0.92, 0.98);
  head.position.set(0.14, 0.115, 0.06);
  g.add(head);

  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), creamMat);
  muzzle.position.set(0.21, 0.095, 0.09);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), noseMat);
  nose.position.set(0.245, 0.102, 0.105);
  g.add(muzzle, nose);

  // Pointed triangular ears
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.068, 4), orangeMat);
    ear.position.set(0.12 + s * 0.035, 0.20, 0.04 + s * 0.045);
    ear.rotation.z = -s * 0.22;
    ear.rotation.x = 0.18;
    g.add(ear);
  }

  // Front white paws tucked beneath chin
  const paw = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), creamMat);
  paw.scale.set(1.2, 0.5, 0.9);
  paw.position.set(0.16, 0.035, 0.10);
  g.add(paw);

  // Curled fluffy tail wrapping around flank
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.16, 0.08, -0.02),
    new THREE.Vector3(-0.20, 0.05, 0.10),
    new THREE.Vector3(-0.08, 0.045, 0.18),
    new THREE.Vector3(0.06, 0.045, 0.17),
  ]);
  const tail = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 16, 0.028, 8, false), orangeMat);
  const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.030, 8, 6), creamMat);
  tailTip.position.set(0.06, 0.045, 0.17);
  g.add(tail, tailTip);

  return shadowOn(g, true, true);
}

// ============================================================================
// 3. SCULPTED TREES, WEEPING WILLOW, CRIMSON MAPLE & ONSEN BOULDERS
// ============================================================================
function createLeafCluster(radius, colorHex, seed, stretch = [1, 0.72, 1]) {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
    // Pure position-deterministic displacement so shared vertices on non-indexed Icosahedron stay 100% watertight
    const n = Math.sin(vx * 3.8 + seed) * Math.cos(vy * 3.4 + seed * 0.37) * Math.sin(vz * 4.1 - seed * 0.21) * 0.13
      + Math.cos(vx * 6.9 - vz * 6.2 + seed * 0.73) * Math.sin(vy * 5.8 + seed * 0.19) * 0.035;
    const k = 1 + n;
    pos.setXYZ(i, vx * k * stretch[0], vy * k * stretch[1], vz * k * stretch[2]);
  }
  geo.computeVertexNormals();
  const cluster = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: false,
  }));
  cluster.userData.visitorNonSolid = true;
  return cluster;
}

export function createWeepingWillow(seed = 101) {
  const g = new THREE.Group();
  g.name = 'Hero · Weeping Willow';
  const rand = seeded(seed);
  const barkMat = new THREE.MeshStandardMaterial({ color: '#473a32', roughness: 0.92 });

  // Graceful leaning trunk curving over the canal
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18, 1.15, -0.25),
    new THREE.Vector3(0.32, 2.35, -0.78),
    new THREE.Vector3(0.25, 3.25, -1.25),
  ]);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 16, 0.21, 8, false), barkMat);
  g.add(trunk);

  // Main upper crown branches + hanging willow frond ribbons
  const frondMat = new THREE.MeshStandardMaterial({
    color: '#2e5745',
    roughness: 0.84,
    side: THREE.DoubleSide,
  });
  const fronds = [];
  const crownCenters = [
    [0.25, 3.4, -1.25, 1.15],
    [-0.55, 3.0, -0.95, 0.95],
    [0.95, 2.95, -1.10, 0.92],
    [0.15, 2.85, -1.95, 0.88],
    [0.25, 3.85, -1.05, 0.82],
  ];
  crownCenters.forEach(([cx, cy, cz, r], idx) => {
    const shade = idx % 2 === 0 ? '#274d3d' : '#35624e';
    const cluster = createLeafCluster(r, shade, seed + idx * 17, [1.15, 0.68, 1.15]);
    cluster.position.set(cx, cy, cz);
    g.add(cluster);

    // Sub-branch
    const bCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.25, 2.25, -0.72),
      new THREE.Vector3((0.25 + cx) * 0.5, (2.25 + cy) * 0.5 + 0.15, (-0.72 + cz) * 0.5),
      new THREE.Vector3(cx, cy - 0.1, cz),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(bCurve, 8, 0.065, 6, false), barkMat));
  });

  // Hanging graceful willow fronds swaying softly over the water
  for (let i = 0; i < 22; i++) {
    const ang = (i / 22) * Math.PI * 2 + rand() * 0.25;
    const rad = 0.55 + rand() * 1.15;
    const fx = 0.25 + Math.cos(ang) * rad;
    const fz = -1.25 + Math.sin(ang) * rad;
    const fy = 2.85 + rand() * 0.55;
    const len = 1.15 + rand() * 1.05;
    const frondCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(Math.cos(ang) * 0.12, -len * 0.45, Math.sin(ang) * 0.12),
      new THREE.Vector3(Math.cos(ang) * 0.06, -len, Math.sin(ang) * 0.06),
    ]);
    const frond = new THREE.Mesh(new THREE.TubeGeometry(frondCurve, 7, 0.028, 4, false), frondMat);
    frond.position.set(fx, fy, fz);
    frond.userData.phase = rand() * Math.PI * 2;
    frond.userData.visitorNonSolid = true;
    g.add(frond);
    fronds.push(frond);
  }

  g.userData.visitorNonSolid = true;
  shadowOn(g, true, true);
  return {
    group: g,
    update(elapsed) {
      for (const f of fronds) {
        f.rotation.z = Math.sin(elapsed * 1.35 + f.userData.phase) * 0.055;
        f.rotation.x = Math.cos(elapsed * 1.05 + f.userData.phase) * 0.04;
      }
    },
  };
}

export function createSculptedTree({ style = 'maple', height = 4.2, seed = 202 } = {}) {
  const g = new THREE.Group();
  g.name = `Hero · Sculpted Tree (${style})`;
  const rand = seeded(seed);
  const barkMat = new THREE.MeshStandardMaterial({
    color: style === 'maple' ? '#4a3a35' : '#3a312c',
    roughness: 0.9,
  });

  const palette = style === 'maple'
    ? ['#8f2c2c', '#b33b2e', '#c95432', '#732328']
    : style === 'pine'
      ? ['#1d3b32', '#264a3e', '#2d5848', '#173029']
      : ['#1f3a36', '#284a42', '#31594d', '#19302c'];

  // Organic curved trunk
  const leanX = (rand() - 0.5) * 0.65;
  const leanZ = (rand() - 0.5) * 0.65;
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.4, height * 0.32, leanZ * 0.4),
    new THREE.Vector3(leanX * 0.9, height * 0.65, leanZ * 0.8),
    new THREE.Vector3(leanX * 0.7, height * 0.85, leanZ * 0.6),
  ]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 12, height * 0.042, 7, false), barkMat));

  // Layered bonsai-inspired sculpted canopy pads
  const pads = style === 'pine' ? 6 : 7;
  for (let i = 0; i < pads; i++) {
    const t = i / (pads - 1);
    const ang = i * 2.39996 + rand() * 0.4;
    const dist = (1 - t * 0.55) * (height * 0.34);
    const py = height * (0.48 + t * 0.46);
    const px = leanX * 0.75 + Math.cos(ang) * dist;
    const pz = leanZ * 0.75 + Math.sin(ang) * dist;
    const r = height * (0.17 + (1 - t * 0.45) * 0.11);

    const branch = new THREE.CatmullRomCurve3([
      new THREE.Vector3(leanX * 0.6, py - height * 0.14, leanZ * 0.55),
      new THREE.Vector3(px, py - 0.08, pz),
    ]);
    const branchMesh = new THREE.Mesh(new THREE.TubeGeometry(branch, 5, height * 0.017, 5, false), barkMat);
    branchMesh.userData.visitorNonSolid = true;
    g.add(branchMesh);

    const pad = createLeafCluster(
      r,
      palette[i % palette.length],
      seed + i * 31,
      style === 'pine' ? [1.35, 0.48, 1.28] : [1.18, 0.58, 1.15],
    );
    pad.position.set(px, py, pz);
    g.add(pad);
  }

  return shadowOn(g, true, true);
}

export function createOnsenRocksAndFountain({ glow }) {
  const g = new THREE.Group();
  g.name = 'Hero · Onsen Boulders & Yukimi Lantern';
  const rockMat = new THREE.MeshStandardMaterial({ color: '#4c5259', roughness: 0.88, flatShading: true });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#38573b', roughness: 0.92, flatShading: true });
  const bambooMat = new THREE.MeshStandardMaterial({ color: '#6b8546', roughness: 0.52 });

  const specs = [
    [0.0, 0.36, 0.0, 0.72, 0.58, 0.65, 11],
    [0.62, 0.24, 0.35, 0.48, 0.38, 0.44, 23],
    [-0.55, 0.22, 0.42, 0.44, 0.34, 0.46, 37],
    [0.25, 0.16, -0.58, 0.36, 0.26, 0.38, 51],
  ];
  for (const [x, y, z, sx, sy, sz, seed] of specs) {
    const geo = new THREE.DodecahedronGeometry(1, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      // Position-deterministic rock faceting (watertight across non-indexed shared vertices)
      const k = 0.95 + Math.sin(vx * 2.9 + seed) * Math.cos(vy * 3.1 - seed * 0.4) * 0.14
        + Math.sin(vz * 4.3 + vx * 2.1 + seed * 0.7) * 0.06;
      pos.setXYZ(i, vx * sx * k, vy * sy * k, vz * sz * k);
    }
    geo.computeVertexNormals();
    const rock = new THREE.Mesh(geo, rockMat);
    rock.position.set(x, y, z);
    g.add(rock);

    // Moss cap on top
    const moss = new THREE.Mesh(new THREE.SphereGeometry(sx * 0.55, 8, 6), mossMat);
    moss.scale.set(1.1, 0.32, 0.95);
    moss.position.set(x, y + sy * 0.68, z);
    g.add(moss);
  }

  // Bamboo shishi-odoshi water spout leaning toward tub
  const spoutPost = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.92, 8), bambooMat);
  spoutPost.position.set(-0.22, 0.46, 0.12);
  const spoutPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.68, 8), bambooMat);
  spoutPipe.rotation.z = Math.PI * 0.42;
  spoutPipe.position.set(-0.48, 0.76, 0.12);
  g.add(spoutPost, spoutPipe);

  // Traditional Yukimi-doro (snow-viewing stone lantern) beside the rocks
  const lantern = createStoneLantern({ glow });
  lantern.position.set(0.35, 0, -1.65);
  g.add(lantern);

  return shadowOn(g, true, true);
}

export function createStoneLantern({ glow }) {
  const g = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#7b8085', roughness: 0.88 });
  const warmMat = new THREE.MeshStandardMaterial({
    color: '#ffefc8',
    emissive: '#ffb854',
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });
  glow.register(warmMat, { day: 0.05, night: 1.65 });

  // 3 curved stone legs + platform + firebox + wide hexagonal umbrella roof
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.34, 6), stoneMat);
    leg.position.set(Math.cos(a) * 0.14, 0.16, Math.sin(a) * 0.14);
    leg.rotation.z = Math.cos(a) * 0.22;
    leg.rotation.x = -Math.sin(a) * 0.22;
    g.add(leg);
  }
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.20, 0.08, 6), stoneMat);
  base.position.y = 0.34;
  const fire = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 6), warmMat);
  fire.position.y = 0.49;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.20, 6), stoneMat);
  roof.position.y = 0.68;
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), stoneMat);
  finial.position.y = 0.80;
  g.add(base, fire, roof, finial);
  glow.addHalo(g, [0, 0.50, 0], { color: '#ffc266', scale: 1.25, opacityNight: 0.52 });
  return shadowOn(g, true, true);
}

// ============================================================================
// 4. VINTAGE ENODEN-STYLE SINGLE-CAR LUMINOUS STREETCAR
// ============================================================================
export function createVintageTram({ glow }) {
  const g = new THREE.Group();
  g.name = 'Hero · Vintage Enoden Tram';

  const length = 7.4;
  const width = 2.08;
  const greenMat = new THREE.MeshStandardMaterial({ color: '#1f4d3a', roughness: 0.42, metalness: 0.18 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#efe5ce', roughness: 0.48, metalness: 0.08 });
  const goldTrimMat = new THREE.MeshStandardMaterial({ color: '#cfa34e', roughness: 0.35, metalness: 0.55 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#454a52', roughness: 0.65, metalness: 0.25 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: '#22262c', roughness: 0.52, metalness: 0.68 });
  const windowGlowMat = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: '#ffc970',
    emissiveIntensity: 1.35,
    roughness: 0.18,
    metalness: 0.1,
    transparent: true,
    opacity: 0.92,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#ffe9b0',
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#ff4242',
    emissive: '#ff2b2b',
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  glow.register(windowGlowMat, { day: 0.12, night: 1.45 });
  glow.register(headlightMat, { day: 0.35, night: 2.6 });
  glow.register(taillightMat, { day: 0.2, night: 1.7 });

  // Underframe & twin steel wheel bogies
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(length - 0.3, 0.34, width - 0.18), darkSteelMat);
  chassis.position.y = 0.42;
  g.add(chassis);
  for (const bx of [-2.15, 2.15]) {
    const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.28, width - 0.45), darkSteelMat);
    bogie.position.set(bx, 0.28, 0);
    g.add(bogie);
    for (const wx of [-0.45, 0.45]) {
      for (const wz of [-0.54, 0.54]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12), darkSteelMat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(bx + wx, 0.24, wz);
        g.add(wheel);
      }
    }
  }

  // Lower classic Enoden forest-green skirt with rounded corners (ExtrudeGeometry)
  const bodyShape = new THREE.Shape();
  const hl = length * 0.5, hw = width * 0.5, r = 0.32;
  bodyShape.moveTo(-hl + r, -hw);
  bodyShape.lineTo(hl - r, -hw);
  bodyShape.quadraticCurveTo(hl, -hw, hl, -hw + r);
  bodyShape.lineTo(hl, hw - r);
  bodyShape.quadraticCurveTo(hl, hw, hl - r, hw);
  bodyShape.lineTo(-hl + r, hw);
  bodyShape.quadraticCurveTo(-hl, hw, -hl, hw - r);
  bodyShape.lineTo(-hl, -hw + r);
  bodyShape.quadraticCurveTo(-hl, -hw, -hl + r, -hw);

  const lowerGeo = new THREE.ExtrudeGeometry(bodyShape, { depth: 0.88, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 });
  lowerGeo.rotateX(-Math.PI / 2);
  const lower = new THREE.Mesh(lowerGeo, greenMat);
  lower.position.y = 0.58;
  g.add(lower);

  // Golden pinstripe belt
  const stripeGeo = new THREE.ExtrudeGeometry(bodyShape, { depth: 0.08, bevelEnabled: false });
  stripeGeo.rotateX(-Math.PI / 2);
  const stripe = new THREE.Mesh(stripeGeo, goldTrimMat);
  stripe.scale.set(1.005, 1, 1.005);
  stripe.position.y = 1.44;
  g.add(stripe);

  // Upper cream window band & glowing warm interior core
  const innerCore = new THREE.Mesh(new THREE.BoxGeometry(length - 0.55, 0.96, width - 0.24), windowGlowMat);
  innerCore.position.y = 2.00;
  g.add(innerCore);

  // Cream window pillars & door frames around sides and ends
  const upperBandTop = new THREE.ExtrudeGeometry(bodyShape, { depth: 0.22, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 });
  upperBandTop.rotateX(-Math.PI / 2);
  const topTrim = new THREE.Mesh(upperBandTop, creamMat);
  topTrim.position.y = 2.48;
  g.add(topTrim);

  // Side mullions creating crisp retro train windows
  const pillarXs = [-3.3, -2.4, -1.5, -0.55, 0.55, 1.5, 2.4, 3.3];
  for (const px of pillarXs) {
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.02, 0.09), creamMat);
      p.position.set(px, 2.00, sz * (hw - 0.03));
      g.add(p);
    }
  }
  // Curved front/back cab divider mullions
  for (const sx of [-1, 1]) {
    for (const pz of [-0.42, 0.42]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.02, 0.14), creamMat);
      p.position.set(sx * (hl - 0.04), 2.00, pz);
      g.add(p);
    }
    // Classic central round headlight & twin red taillights
    const headHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.16, 12), darkSteelMat);
    headHousing.rotation.z = Math.PI / 2;
    headHousing.position.set(sx * (hl + 0.04), 2.74, 0);
    const headLens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.04, 12), headlightMat);
    headLens.rotation.z = Math.PI / 2;
    headLens.position.set(sx * (hl + 0.11), 2.74, 0);
    g.add(headHousing, headLens);

    for (const tz of [-0.66, 0.66]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.16), taillightMat);
      tail.position.set(sx * (hl + 0.02), 1.05, tz);
      g.add(tail);
    }
  }

  // Arched domed roof + rooftop AC box + diamond steel pantograph
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(hw * 0.92, hw * 0.98, length - 0.4, 12, 1, false, 0, Math.PI), roofMat);
  roof.rotation.z = Math.PI / 2;
  roof.rotation.x = -Math.PI / 2;
  roof.scale.set(1, 1, 0.36);
  roof.position.y = 2.70;
  g.add(roof);

  const ac = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.24, 1.15), roofMat);
  ac.position.set(-0.3, 3.06, 0);
  g.add(ac);

  // Diamond pantograph
  const panto = new THREE.Group();
  panto.position.set(1.65, 3.04, 0);
  for (const side of [-1, 1]) {
    const arm1 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6), darkSteelMat);
    arm1.position.set(side * 0.18, 0.28, 0);
    arm1.rotation.z = -side * 0.65;
    const arm2 = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.72, 6), darkSteelMat);
    arm2.position.set(side * 0.18, 0.74, 0);
    arm2.rotation.z = side * 0.65;
    panto.add(arm1, arm2);
  }
  const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 1.15), darkSteelMat);
  shoe.position.y = 1.02;
  panto.add(shoe);
  g.add(panto);

  // Soft volumetric GLSL headlight beam cone (facing +X travel direction, zero hard polygon edges!)
  const coneGeo = new THREE.ConeGeometry(1.55, 5.4, 24, 1, true);
  coneGeo.rotateZ(Math.PI / 2);
  coneGeo.translate(2.7, 0, 0);
  const coneMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#ffe2a4') },
      uOpacity: { value: 0.22 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // vUv.y = 1 at tip (lamp), 0 at far open base
        float along = smoothstep(0.0, 0.78, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.1);
        float a = along * edge * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const beam = new THREE.Mesh(coneGeo, coneMat);
  beam.position.set(hl + 0.12, 2.38, 0);
  beam.rotation.z = -0.22;
  g.add(beam);

  glow.addHalo(g, [hl + 0.18, 2.74, 0], { color: '#ffeaad', scale: 1.8, opacityNight: 0.72 });
  glow.addHalo(g, [-hl - 0.12, 2.74, 0], { color: '#ff8a70', scale: 1.0, opacityNight: 0.35 });

  shadowOn(g, true, true);
  beam.castShadow = false;
  beam.receiveShadow = false;

  return { group: g, beamMat: coneMat };
}

// ============================================================================
// 5. MOORED WOODEN CANAL SKIFF, BICYCLES, RED PHONE BOOTH & VENDING MACHINES
// ============================================================================
export function createWoodenSkiff({ textures, glow }) {
  const g = new THREE.Group();
  g.name = 'Hero · Moored Wooden Skiff';
  const woodMat = new THREE.MeshStandardMaterial({ map: textures.cedarPlank, color: '#8f6440', roughness: 0.72 });
  const darkWood = new THREE.MeshStandardMaterial({ color: '#4d3625', roughness: 0.78 });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#fff1cc',
    emissive: '#ffaa44',
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });
  glow.register(lanternMat, { day: 0.08, night: 1.65 });

  // Pointed Japanese riverboat hull (ExtrudeGeometry)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-1.45, 0);
  hullShape.quadraticCurveTo(-0.75, 0.56, 0, 0.58);
  hullShape.quadraticCurveTo(0.85, 0.56, 1.55, 0);
  hullShape.quadraticCurveTo(0.85, -0.56, 0, -0.58);
  hullShape.quadraticCurveTo(-0.75, -0.56, -1.45, 0);

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.32, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 2 });
  hullGeo.rotateX(-Math.PI / 2);
  const hull = new THREE.Mesh(hullGeo, woodMat);
  hull.position.y = -0.10;
  g.add(hull);

  // Recessed interior floor & cross thwarts
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.05, 0.78), darkWood);
  deck.position.y = 0.06;
  g.add(deck);
  for (const sx of [-0.65, 0.05, 0.72]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.92), woodMat);
    seat.position.set(sx, 0.24, 0);
    g.add(seat);
  }
  // Wooden oar resting diagonally
  const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 1.9, 6), darkWood);
  oar.rotation.z = Math.PI / 2;
  oar.rotation.y = 0.22;
  oar.position.set(0.0, 0.28, 0.16);
  g.add(oar);

  // Small bow pole with glowing paper lantern
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.85, 6), darkWood);
  pole.position.set(1.22, 0.45, 0);
  pole.rotation.z = -0.22;
  const bowLantern = new THREE.Mesh(new THREE.SphereGeometry(0.10, 10, 8), lanternMat);
  bowLantern.scale.set(0.85, 1.15, 0.85);
  bowLantern.position.set(1.34, 0.78, 0);
  g.add(pole, bowLantern);
  glow.addHalo(g, [1.34, 0.78, 0], { color: '#ffba58', scale: 1.25, opacityNight: 0.52 });

  return shadowOn(g, true, true);
}

export function createRetroPhoneBooth({ glow }) {
  const g = new THREE.Group();
  g.name = 'Hero · Retro Red Phone Booth';
  const redMat = new THREE.MeshStandardMaterial({ color: '#c42b2b', roughness: 0.36, metalness: 0.28 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#d8eeff',
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.36,
  });
  const lightMat = new THREE.MeshStandardMaterial({
    color: '#fff5d8',
    emissive: '#ffd285',
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const phoneMat = new THREE.MeshStandardMaterial({ color: '#1f7a58', roughness: 0.35, metalness: 0.2 });
  glow.register(lightMat, { day: 0.15, night: 2.1 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.12, 1.06), redMat);
  base.position.y = 0.06;
  const topTrim = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.12, 1.10), redMat);
  topTrim.position.y = 2.18;
  const crownSign = new THREE.Mesh(new THREE.BoxGeometry(1.00, 0.16, 1.00), lightMat);
  crownSign.position.y = 2.32;
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.10, 1.16), redMat);
  roofCap.position.y = 2.45;
  const roofPeak = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.07, 0.92), redMat);
  roofPeak.position.y = 2.53;
  g.add(base, topTrim, crownSign, roofCap, roofPeak);

  // 4 corner posts + glass walls + mullions
  for (const sx of [-0.47, 0.47]) {
    for (const sz of [-0.47, 0.47]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.12, 0.09), redMat);
      post.position.set(sx, 1.15, sz);
      g.add(post);
    }
  }
  const glassBox = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.98, 0.92), glassMat);
  glassBox.position.y = 1.14;
  const ceilingLight = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.62), lightMat);
  ceilingLight.position.y = 2.12;
  // Classic green Japanese payphone inside
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, 0.26), new THREE.MeshStandardMaterial({ color: '#3b4048', roughness: 0.6 }));
  pedestal.position.set(0, 0.52, -0.26);
  const payphone = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.22), phoneMat);
  payphone.position.set(0, 1.14, -0.26);
  g.add(glassBox, ceilingLight, pedestal, payphone);

  glow.addHalo(g, [0, 1.78, 0], { color: '#ffd994', scale: 2.1, opacityNight: 0.56 });
  return shadowOn(g, true, true);
}

export function createVendingMachine({ color = '#cf2e2e', glow }) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.22 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#242933', roughness: 0.55, metalness: 0.4 });
  const displayMat = new THREE.MeshStandardMaterial({
    color: '#f2faff',
    emissive: '#cceeff',
    emissiveIntensity: 1.55,
    roughness: 0.2,
  });
  glow.register(displayMat, { day: 0.25, night: 1.85 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.96, 1.86, 0.66), bodyMat);
  body.position.y = 0.93;
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.86, 0.06), displayMat);
  panel.position.set(0, 1.24, 0.32);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.28, 0.08), darkMat);
  slot.position.set(0, 0.42, 0.31);
  g.add(body, panel, slot);

  // Tiny colorful beverage cans inside illuminated display
  const canColors = ['#ff5a5f', '#2ecc71', '#3498db', '#f1c40f', '#e67e22', '#ffffff'];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 6; col++) {
      const can = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.11, 6),
        new THREE.MeshStandardMaterial({ color: canColors[(row * 3 + col) % canColors.length], roughness: 0.3 }),
      );
      can.position.set(-0.28 + col * 0.112, 0.98 + row * 0.25, 0.355);
      g.add(can);
    }
  }
  glow.addHalo(g, [0, 1.24, 0.44], { color: '#d4f0ff', scale: 1.6, opacityNight: 0.45 });
  return shadowOn(g, true, true);
}

export function createCommuterBike(frameColor = '#2e5968') {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.38, metalness: 0.55 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#1b1d22', roughness: 0.85 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#cfd6de', roughness: 0.25, metalness: 0.85 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.72 });

  for (const wx of [-0.52, 0.52]) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.032, 8, 20), tireMat);
    tire.position.set(wx, 0.32, 0);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.07, 8), chromeMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(wx, 0.32, 0);
    g.add(tire, hub);
  }
  const bar = (a, b, r = 0.018, mat = frameMat) => {
    const c = new THREE.LineCurve3(new THREE.Vector3(...a), new THREE.Vector3(...b));
    return new THREE.Mesh(new THREE.TubeGeometry(c, 2, r, 6, false), mat);
  };
  g.add(
    bar([-0.52, 0.32, 0], [-0.08, 0.34, 0]),
    bar([-0.52, 0.32, 0], [-0.16, 0.74, 0]),
    bar([-0.08, 0.34, 0], [-0.16, 0.84, 0]),
    bar([-0.08, 0.34, 0], [0.38, 0.74, 0]),
    bar([0.52, 0.32, 0], [0.34, 0.94, 0]),
    bar([0.34, 0.94, -0.24], [0.34, 0.94, 0.24], 0.015, chromeMat),
  );
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.055, 0.13), leatherMat);
  saddle.position.set(-0.18, 0.86, 0);
  const basket = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.20, 0.30), chromeMat);
  basket.position.set(0.50, 0.76, 0);
  g.add(saddle, basket);
  return shadowOn(g, true, true);
}

// ============================================================================
// 6. HERO SCULPTED INTERIOR FURNITURE (Curved Sofa, Kotatsu, Turntable, Espresso)
// ============================================================================
export function createSculptedSofa() {
  const g = new THREE.Group();
  const oakMat = new THREE.MeshStandardMaterial({ color: '#9c6e42', roughness: 0.56 });
  const fabricMat = new THREE.MeshStandardMaterial({ color: '#d9d0be', roughness: 0.92 });
  const pillowMat = new THREE.MeshStandardMaterial({ color: '#b5563c', roughness: 0.88 });

  // Oak base frame & tapered legs
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.10, 2.15), oakMat);
  base.position.y = 0.24;
  g.add(base);
  for (const lx of [-0.36, 0.36]) {
    for (const lz of [-0.96, 0.96]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.02, 0.24, 8), oakMat);
      leg.position.set(lx, 0.12, lz);
      g.add(leg);
    }
  }
  // Curved sculptural oak armrests
  for (const sz of [-1.02, 1.02]) {
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.38, 0.24, sz),
      new THREE.Vector3(-0.38, 0.62, sz),
      new THREE.Vector3(0.36, 0.60, sz),
      new THREE.Vector3(0.38, 0.24, sz),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(armCurve, 14, 0.038, 8, false), oakMat));
  }
  // Plush rounded seat & back cushions
  for (const cz of [-0.48, 0.48]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.92), fabricMat);
    seat.position.set(0.04, 0.37, cz);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.48, 0.90), fabricMat);
    back.position.set(-0.28, 0.64, cz);
    back.rotation.z = 0.14;
    g.add(seat, back);
  }
  // Accent rust throw pillow
  const cushion = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), pillowMat);
  cushion.scale.set(0.55, 0.95, 1.0);
  cushion.position.set(-0.12, 0.56, -0.68);
  cushion.rotation.y = 0.35;
  g.add(cushion);

  return shadowOn(g, true, true);
}

export function createKotatsuWithTea({ glow }) {
  const g = new THREE.Group();
  const quiltMat = new THREE.MeshStandardMaterial({ color: '#586e75', roughness: 0.94 });
  const topMat = new THREE.MeshStandardMaterial({ color: '#b8834d', roughness: 0.48 });
  const heaterGlow = new THREE.MeshStandardMaterial({
    color: '#ff9640',
    emissive: '#ff6a1a',
    emissiveIntensity: 1.5,
  });
  glow.register(heaterGlow, { day: 0.2, night: 1.6 });

  // Softly draped kotatsu futon skirt (Lathe / rounded frustum)
  const quilt = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.98, 0.38, 8), quiltMat);
  quilt.rotation.y = Math.PI / 8;
  quilt.scale.set(1.0, 1.0, 1.24);
  quilt.position.y = 0.20;
  const tabletop = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.055, 1.28), topMat);
  tabletop.position.y = 0.41;
  const underGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.85), heaterGlow);
  underGlow.rotation.x = -Math.PI / 2;
  underGlow.position.y = 0.025;
  g.add(quilt, tabletop, underGlow);

  // Ceramic tray, kyusu teapot, 2 matcha cups, bowl of glowing mikan oranges!
  const tray = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.02, 0.28), new THREE.MeshStandardMaterial({ color: '#3b281d', roughness: 0.45 }));
  tray.position.set(0.05, 0.45, 0.05);
  const teapot = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 8), new THREE.MeshStandardMaterial({ color: '#2b2b30', roughness: 0.35 }));
  teapot.scale.set(1, 0.78, 1);
  teapot.position.set(0.0, 0.50, 0.02);
  g.add(tray, teapot);
  for (const [cx, cz] of [[0.14, -0.02], [0.12, 0.11]]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.026, 0.058, 10), new THREE.MeshStandardMaterial({ color: '#e6dec8', roughness: 0.4 }));
    cup.position.set(cx, 0.485, cz);
    g.add(cup);
  }
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.07, 0.05, 12), new THREE.MeshStandardMaterial({ color: '#c4b8a0', roughness: 0.6 }));
  bowl.position.set(-0.14, 0.465, -0.24);
  g.add(bowl);
  const orangeMat = new THREE.MeshStandardMaterial({ color: '#f0821d', roughness: 0.48 });
  for (const [ox, oy, oz] of [[-0.17, 0.50, -0.24], [-0.11, 0.50, -0.22], [-0.14, 0.54, -0.25]]) {
    const mikan = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 6), orangeMat);
    mikan.position.set(ox, oy, oz);
    g.add(mikan);
  }

  return shadowOn(g, true, true);
}

export function createVinylTurntable() {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.38), new THREE.MeshStandardMaterial({ color: '#5c3c24', roughness: 0.48 }));
  plinth.position.y = 0.04;
  const platter = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.02, 20), new THREE.MeshStandardMaterial({ color: '#141518', roughness: 0.22, metalness: 0.35 }));
  platter.position.set(-0.04, 0.09, 0);
  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.024, 14), new THREE.MeshStandardMaterial({ color: '#e05868', roughness: 0.5 }));
  label.position.set(-0.04, 0.092, 0);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.22, 6), new THREE.MeshStandardMaterial({ color: '#d8dee6', metalness: 0.85, roughness: 0.2 }));
  arm.rotation.z = Math.PI / 2;
  arm.rotation.y = 0.42;
  arm.position.set(0.11, 0.115, -0.04);
  g.add(plinth, platter, label, arm);
  return { group: shadowOn(g, true, true), platter };
}
