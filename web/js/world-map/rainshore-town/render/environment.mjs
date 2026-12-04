// Environment engine for Rainshore Town V2:
// - Museum-grade 34m x 34m luminous slate diorama plinth + soft drop-shadow plate
// - 2048px World-Space Baked-GI Boulevard/Sidewalk/Promenade & South Sanctuary Yard (map + emissiveMap)
// - Sunken stone canal + waterfront pier + translucent edge water cross-sections
// - Staggered, multisample:0 real-time planar Reflectors (max 1 pass/frame for 100+ FPS)
// - Silky Day / Dusk / Night x Clear / Rain atmospheric sky dome shader
// - Roof-occluded 3D rain streaks + gossamer splash ripples
// - Drifting glowing river lanterns, swimming koi, animated vintage Enoden tram + vertex-color autoMerge

import * as THREE from 'three';
import { Reflector } from './reflector.mjs';
import { createBuilder } from './builder.mjs';
import { BOUNDS, RAIN_SHELTERS, ZONES } from './config.mjs';
import {
  createArchedBridge,
  createRetroPhoneBooth,
  createSculptedTree,
  createSleepingCat,
  createStoneLantern,
  createVintageTram,
  createWeepingWillow,
  createWoodenSkiff,
} from './hero-props.mjs';

function createSoftPlinthShadow(parent) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.shadowColor = 'rgba(0,0,0,1)';
  ctx.shadowBlur = 30;
  ctx.fillStyle = 'rgba(0,0,0,0.96)';
  ctx.fillRect(88, 88, 336, 336);
  const map = new THREE.CanvasTexture(canvas);
  const size = BOUNDS.size * (512 / 336);
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({
      map,
      color: '#03060f',
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  plate.rotation.x = -Math.PI / 2;
  plate.position.set(0.15, BOUNDS.plinthBottomY - 0.13, 0.15);
  plate.renderOrder = -4;
  parent.add(plate);
  return plate;
}

function createDynamicSkyDome(parent) {
  const uniforms = {
    viewRotation: { value: new THREE.Matrix3() },
    viewScale: { value: new THREE.Vector2(1, 1) },
    uTod: { value: 2.0 },
    uRain: { value: 1.0 },
    uTime: { value: 0.0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `
      varying vec2 vScreen;
      void main() {
        vScreen = position.xy;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform mat3 viewRotation;
      uniform vec2 viewScale;
      uniform float uTod;
      uniform float uRain;
      uniform float uTime;
      varying vec2 vScreen;

      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float cloud(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      void main() {
        vec3 ray = normalize(viewRotation * vec3(vScreen * viewScale, -1.0));
        vec2 az = normalize(ray.xz + vec2(0.0001));
        float elev = ray.y;

        float duskAmt = uTod < 1.0 ? uTod : max(0.0, 2.0 - uTod);
        float nightAmt = clamp(uTod - 1.0, 0.0, 1.0);
        float dayAmt = clamp(1.0 - uTod, 0.0, 1.0);

        // Soft velvet-indigo museum night backdrop + Crisp Shinkai Day + Golden Twilight Dusk
        vec3 dayTop = mix(vec3(0.24, 0.53, 0.88), vec3(0.34, 0.42, 0.53), uRain * 0.65);
        vec3 dayBot = mix(vec3(0.82, 0.90, 0.97), vec3(0.58, 0.66, 0.76), uRain * 0.62);

        vec3 duskTop = mix(vec3(0.08, 0.12, 0.28), vec3(0.09, 0.12, 0.23), uRain * 0.48);
        vec3 duskBot = mix(vec3(0.78, 0.40, 0.36), vec3(0.40, 0.28, 0.37), uRain * 0.55);

        vec3 nightBase = vec3(0.008, 0.012, 0.032);
        vec3 nightDome = vec3(0.022, 0.033, 0.068);

        float mistY = -0.28;
        float band = exp(-pow((elev - mistY) / 0.095, 2.0));
        float dome = exp(-pow((elev - mistY - 0.035) / 0.24, 2.0));

        vec2 cUv = az * 2.8 + vec2(elev * 1.9 + uTime * 0.005, elev * 8.5);
        float c = 0.65 * cloud(cUv) + 0.35 * cloud(cUv * 2.65 + 1.7);
        float warmDir = 0.5 + 0.5 * dot(az, normalize(vec2(-0.88, -0.16)));

        // Night velvet atmospheric glow (deep velvety bottom, crisp luminous horizon mist)
        vec3 nightHaze = mix(vec3(0.118, 0.175, 0.268), vec3(0.188, 0.168, 0.242), warmDir);
        vec3 nightRgb = nightBase + nightDome * dome + nightHaze * band * (0.68 + 0.25 * c)
                      + vec3(0.022, 0.018, 0.034) * (c - 0.45) * dome;

        // Day & Dusk blend
        float horizonBlend = clamp(smoothstep(0.46, -0.34, elev), 0.0, 1.0);
        vec3 dayRgb = mix(dayTop, dayBot, pow(horizonBlend, 1.32) * 0.84 + dome * 0.16)
                    + (c - 0.45) * 0.055 * dome;
        vec3 duskRgb = mix(duskTop, duskBot, pow(horizonBlend, 1.30) * 0.82 + dome * 0.18)
                     + vec3(0.36, 0.18, 0.10) * warmDir * band * (0.65 + 0.30 * c)
                     + (c - 0.45) * 0.045 * dome;

        vec3 rgb = dayRgb * dayAmt + duskRgb * duskAmt + nightRgb * nightAmt;

        // Subtle photographic edge vignette
        rgb *= 1.0 - 0.24 * smoothstep(0.48, 1.54, length(vScreen * vec2(0.91, 0.78)));
        rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(max(rgb, vec3(0.0)), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  mesh.layers.set(1);
  mesh.onBeforeRender = (_r, _s, cam) => {
    uniforms.viewRotation.value.setFromMatrix4(cam.matrixWorld);
    const e = cam.projectionMatrix.elements;
    uniforms.viewScale.value.set(1 / Math.max(1e-5, e[0]), 1 / Math.max(1e-5, e[5]));
  };
  parent.add(mesh);
  return { mesh, uniforms };
}

/**
 * Helper to create a horizontal plane strip sampling an exact world-Z slice
 * of a world-mapped CanvasTexture (spanning [mapMinZ, mapMaxZ]).
 */
function createWorldZSlicePlane(width, z0, z1, mapMinZ, mapMaxZ, material, y) {
  const geo = new THREE.PlaneGeometry(width, z1 - z0);
  const span = mapMaxZ - mapMinZ;
  const vTop = 1.0 - (z0 - mapMinZ) / span; // North edge (-Z, local +Y)
  const vBot = 1.0 - (z1 - mapMinZ) / span; // South edge (+Z, local -Y)
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const origV = uv.getY(i);
    uv.setY(i, origV > 0.5 ? vTop : vBot);
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, y, (z0 + z1) * 0.5);
  mesh.receiveShadow = true;
  return mesh;
}

function createPlinthAndTerrain(root, textures, glow, builder) {
  const g = new THREE.Group();
  g.name = 'Terrain · Plinth, Baked-GI Boulevard & Stone Canal';

  const canalStoneLong = textures.canalStone.clone();
  canalStoneLong.repeat.set(12, 1);
  canalStoneLong.needsUpdate = true;
  const canalBumpLong = textures.canalStoneBump.clone();
  canalBumpLong.repeat.set(12, 1);
  canalBumpLong.needsUpdate = true;
  const backApronTile = textures.sidewalkTile.clone();
  backApronTile.repeat.set(14, 5);
  backApronTile.needsUpdate = true;

  // Luminous Japanese blue-slate architectural plinth & coping tones (zero dead-black crush!)
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#2b364a', roughness: 0.70, metalness: 0.16 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#58667a', roughness: 0.56, metalness: 0.24 });
  const curbMat = new THREE.MeshStandardMaterial({ color: '#788490', roughness: 0.62, metalness: 0.10 });
  const stoneMat = new THREE.MeshStandardMaterial({
    map: canalStoneLong,
    bumpMap: canalBumpLong,
    bumpScale: 0.032,
    color: '#bac4d0',
    roughness: 0.76,
    metalness: 0.06,
  });
  const backApronMat = new THREE.MeshStandardMaterial({
    map: backApronTile,
    color: '#9aa8b8',
    roughness: 0.68,
    metalness: 0.06,
  });

  // 2048px World-Space Baked-GI Boulevard + Sidewalk + Canal Promenade
  // Crisp clean daytime albedo (`map`) + pure night/dusk baked radial GI & wet shimmer (`emissiveMap`)!
  const boulevardGIMat = new THREE.MeshStandardMaterial({
    map: textures.boulevardGIMap,
    emissive: '#ffffff',
    emissiveMap: textures.boulevardGIGlowMap || textures.boulevardGIMap,
    emissiveIntensity: 0.92,
    color: '#ffffff',
    roughness: 0.56,
    metalness: 0.08,
  });
  glow.register(boulevardGIMat, { day: 0.0, night: 0.92 });

  // 2048px World-Space Baked-GI South Sanctuary Courtyard + Moss Lawn + Stepping Stones!
  const southYardGIMat = new THREE.MeshStandardMaterial({
    map: textures.southYardGIMap,
    emissive: '#ffffff',
    emissiveMap: textures.southYardGIGlowMap || textures.southYardGIMap,
    emissiveIntensity: 0.78,
    color: '#ffffff',
    roughness: 0.64,
    metalness: 0.06,
  });
  glow.register(southYardGIMat, { day: 0.0, night: 0.78 });

  const railMetalMat = new THREE.MeshStandardMaterial({ color: '#9ca8b8', roughness: 0.28, metalness: 0.82 });

  const H = BOUNDS.half; // 17.0
  const S = BOUNDS.size; // 34.0

  // 1. Lower solid diorama pedestal beneath the canal bed (Y: -1.70 -> -1.31, cleanly 3.5cm below canalBed!)
  const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(S + 0.32, 0.39, S + 0.32), plinthMat);
  baseSlab.position.set(0, -1.505, 0);
  baseSlab.receiveShadow = true;
  g.add(baseSlab);

  // Architectural beveled plinth foot rim (strictly below baseSlab: Y: -1.80 -> -1.71, zero coplanar face!)
  const rim = new THREE.Mesh(new THREE.BoxGeometry(S + 0.44, 0.09, S + 0.44), trimMat);
  rim.position.set(0, BOUNDS.plinthBottomY - 0.055, 0);
  g.add(rim);

  // 2. North Bank Solid Mass (strictly north of northWall, zero overlap on X=±17!)
  const northBodyMaxZ = ZONES.canal.minZ - 0.30;
  const northLen = northBodyMaxZ - BOUNDS.minZ;
  const northCenterZ = (BOUNDS.minZ + northBodyMaxZ) * 0.5;
  const northBodyMinY = BOUNDS.canalBedY - 0.01; // -1.29 (2cm above baseSlab top -1.31)
  const northBodyH = (BOUNDS.roadY - 0.025) - northBodyMinY;
  const northBody = new THREE.Mesh(new THREE.BoxGeometry(S, northBodyH, northLen), plinthMat);
  northBody.position.set(0, northBodyMinY + northBodyH * 0.5, northCenterZ);
  northBody.receiveShadow = true;
  g.add(northBody);

  // North Stone Canal Embankment Wall facing South (Z: +0.06 -> +0.34, Y: -1.29 -> +0.07, zero overlap with northBody/coping!)
  const northWall = new THREE.Mesh(new THREE.BoxGeometry(S, 1.36, 0.28), stoneMat);
  northWall.position.set(0, -0.61, ZONES.canal.minZ - 0.10);
  northWall.receiveShadow = true;
  g.add(northWall);

  // North Canal Coping Ledge (Y: +0.08 -> +0.165, Z: +0.14 -> +0.36, cleanly below GI promenade Y=0.182 & above northWall!)
  const northCoping = new THREE.Mesh(new THREE.BoxGeometry(S, 0.085, 0.22), curbMat);
  northCoping.position.set(0, 0.1225, ZONES.canal.minZ - 0.05);
  northCoping.receiveShadow = true;
  g.add(northCoping);

  // Raised North Promenade body (Z: -0.54 -> +0.04, Y: +0.015 -> +0.155, strictly between curb & northWall!)
  const promBody = new THREE.Mesh(new THREE.BoxGeometry(S, 0.14, 0.58), plinthMat);
  promBody.position.set(0, 0.085, -0.25);
  promBody.receiveShadow = true;
  g.add(promBody);
  g.add(createWorldZSlicePlane(S, -0.6, 0.3, -5.6, 0.3, boulevardGIMat, BOUNDS.northSidewalkY + 0.002));

  // Wet Boulevard Asphalt (Z: -4.4 -> -0.6, Y=0.002) — Exact World-Mapped Baked GI slice!
  g.add(createWorldZSlicePlane(S, -4.4, -0.6, -5.6, 0.3, boulevardGIMat, BOUNDS.roadY + 0.002));

  // Flush twin steel tram rails along Z = -1.75 (narrow gauge 1.067m)
  for (const dz of [-0.533, 0.533]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(S, 0.022, 0.052), railMetalMat);
    rail.position.set(0, BOUNDS.roadY + 0.015, ZONES.tramTrackZ + dz);
    rail.receiveShadow = true;
    g.add(rail);
  }

  // North Sidewalk & Commercial Apron body:
  // Back apron covers Z: -17.0 -> -5.625 (2.5cm north of storefront line Z=-5.60 -> ZERO coplanar Z-fighting!)
  const backApronMaxZ = -5.625;
  const backApronLen = backApronMaxZ - BOUNDS.minZ; // 11.375
  const northApron = new THREE.Mesh(new THREE.BoxGeometry(S, 0.165, backApronLen), backApronMat);
  northApron.position.set(0, 0.0975, backApronMaxZ - backApronLen * 0.5);
  northApron.receiveShadow = true;
  g.add(northApron);
  // Front sidewalk structural sub-slab (Z: -5.58 -> -4.46, Y: +0.015 -> +0.155, cleanly between backApron & curb!)
  const walkSub = new THREE.Mesh(new THREE.BoxGeometry(S, 0.14, 1.12), plinthMat);
  walkSub.position.set(0, 0.085, -5.02);
  walkSub.receiveShadow = true;
  g.add(walkSub);
  // Baked-GI North Sidewalk Top Strip (Z: -5.63 -> -4.4, Y=0.182, seamlessly meets backApron at -5.625)
  g.add(createWorldZSlicePlane(S, -5.63, -4.4, -5.63, 0.3, boulevardGIMat, BOUNDS.northSidewalkY + 0.002));

  // Helper for seamless beveled granite ramps (walkable continuous incline with outward +Y top face)
  function addGraniteRamp(z1, y1, z2, y2, width, thick = 0.14) {
    const dz = z2 - z1;
    const dy = y2 - y1;
    const len = Math.hypot(dz, dy);
    const rx = -Math.atan2(dy, dz);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, thick, len), curbMat);
    mesh.position.set(
      ZONES.bridge.centerX,
      (y1 + y2) * 0.5 - Math.cos(rx) * thick * 0.5,
      (z1 + z2) * 0.5 - Math.sin(rx) * thick * 0.5,
    );
    mesh.rotation.x = rx;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  }

  // Crisp light-catching Granite Curb Strips along Z = -4.4 and Z = -0.6, opened cleanly at the crosswalk
  const crossMinX = ZONES.bridge.minX;
  const crossMaxX = ZONES.bridge.maxX;
  for (const cz of [-4.40, -0.60]) {
    for (const [xA, xB] of [[BOUNDS.minX, crossMinX], [crossMaxX, BOUNDS.maxX]]) {
      const w = xB - xA;
      const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.187, 0.10), curbMat);
      curb.position.set((xA + xB) * 0.5, 0.1015, cz);
      curb.receiveShadow = true;
      g.add(curb);
    }
  }
  // Smooth crosswalk apron ramps linking North Sidewalk / Promenade (Y=0.182) to Wet Boulevard (Y=0.003)
  addGraniteRamp(-4.42, BOUNDS.northSidewalkY + 0.002, -3.88, BOUNDS.roadY + 0.003, crossMaxX - crossMinX, 0.12);
  addGraniteRamp(-1.12, BOUNDS.roadY + 0.003, -0.58, BOUNDS.northSidewalkY + 0.002, crossMaxX - crossMinX, 0.12);

  // 3. South Bank Elevated Residential Sanctuary (Z: +4.42 -> +17.0, strictly south of southWall -> ZERO overlap!)
  const southLen = BOUNDS.maxZ - ZONES.canal.maxZ; // 12.9 (for GI top plane)
  const southCenterZ = (ZONES.canal.maxZ + BOUNDS.maxZ) * 0.5; // 10.55
  const southBodyMinZ = ZONES.canal.maxZ + 0.32; // +4.42
  const southBodyLen = BOUNDS.maxZ - southBodyMinZ; // 12.58
  const southBodyMinY = BOUNDS.canalBedY - 0.01; // -1.29
  const southBodyH = (BOUNDS.southYardY - 0.03) - southBodyMinY; // up to +0.37 (32mm below GI plane!)
  const southBody = new THREE.Mesh(new THREE.BoxGeometry(S, southBodyH, southBodyLen), plinthMat);
  southBody.position.set(0, southBodyMinY + southBodyH * 0.5, (southBodyMinZ + BOUNDS.maxZ) * 0.5);
  southBody.receiveShadow = true;
  g.add(southBody);

  // South Top Ground Plane — 2048px World-Mapped Baked-GI Courtyard + Stepping Stones + Zen Gravel + Moss Lawn!
  const southTop = new THREE.Mesh(new THREE.PlaneGeometry(S, southLen), southYardGIMat);
  southTop.rotation.x = -Math.PI / 2;
  southTop.position.set(0, BOUNDS.southYardY + 0.002, southCenterZ);
  southTop.receiveShadow = true;
  g.add(southTop);

  // South Stone Canal Embankment Wall facing North (Z: +4.06 -> +4.36, Y: -1.29 -> +0.29), split cleanly around Pier (X: 4.6..8.6)
  const addSouthWallSeg = (x1, x2) => {
    const w = x2 - x1;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 1.58, 0.30), stoneMat);
    wall.position.set((x1 + x2) * 0.5, -0.50, ZONES.canal.maxZ + 0.11);
    wall.receiveShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w, 0.085, 0.24), curbMat);
    cap.position.set((x1 + x2) * 0.5, 0.3425, ZONES.canal.maxZ + 0.04);
    cap.receiveShadow = true;
    g.add(wall, cap);
  };
  addSouthWallSeg(-H, ZONES.pier.minX);
  addSouthWallSeg(ZONES.pier.maxX, H);

  // 4. Waterfront Stone Steps & Pier (X: 4.63..8.57, inset 3cm from southWall ends, Y: -1.29 -> -0.30)
  const pierW = ZONES.pier.maxX - ZONES.pier.minX - 0.06;
  const pierCx = (ZONES.pier.minX + ZONES.pier.maxX) * 0.5;
  const pierDeck = new THREE.Mesh(new THREE.BoxGeometry(pierW, 0.99, 1.35), stoneMat);
  pierDeck.position.set(pierCx, -0.795, 3.60);
  pierDeck.receiveShadow = true;
  pierDeck.castShadow = true;
  g.add(pierDeck);
  // Continuous solid stone ramp under the visual treads so walking down/up the waterfront steps is seamless
  {
    const z1 = 3.22, y1 = -0.300;
    const z2 = 4.10, y2 = BOUNDS.southYardY + 0.002;
    const dz = z2 - z1, dy = y2 - y1, len = Math.hypot(dz, dy), rx = -Math.atan2(dy, dz), thick = 0.24;
    const pierRamp = new THREE.Mesh(new THREE.BoxGeometry(2.2, thick, len), curbMat);
    pierRamp.position.set(pierCx, (y1 + y2) * 0.5 - Math.cos(rx) * thick * 0.5, (z1 + z2) * 0.5 - Math.sin(rx) * thick * 0.5);
    pierRamp.rotation.x = rx;
    pierRamp.receiveShadow = true;
    pierRamp.castShadow = true;
    g.add(pierRamp);
  }
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const stepY = THREE.MathUtils.lerp(0.35, -0.22, t);
    const stepZ = THREE.MathUtils.lerp(4.04, 3.30, t);
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.10, 0.20), curbMat);
    step.position.set(pierCx, stepY - 0.05, stepZ);
    step.receiveShadow = true;
    step.castShadow = true;
    step.userData.visitorNonSolid = true;
    g.add(step);
  }
  const cleat = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.24, 8), trimMat);
  cleat.position.set(pierCx - 1.35, -0.18, 3.08);
  g.add(cleat);

  // 5. Recessed Warm Quay Lanterns embedded in stone embankment walls
  const quayLightMat = new THREE.MeshStandardMaterial({
    color: '#ffefcc',
    emissive: '#ffae48',
    emissiveIntensity: 1.6,
    roughness: 0.25,
  });
  glow.register(quayLightMat, { day: 0.06, night: 1.8 });
  for (const qx of [-11.5, -5.8, 2.8, 10.6]) {
    const boxN = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.08), quayLightMat);
    boxN.position.set(qx, -0.22, ZONES.canal.minZ + 0.06);
    g.add(boxN);
    glow.addHalo(g, [qx, -0.22, ZONES.canal.minZ + 0.14], { color: '#ffbd66', scale: 1.15, opacityNight: 0.40 });

    if (qx < 4.2 || qx > 8.8) {
      const boxS = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.08), quayLightMat);
      boxS.position.set(qx + 0.6, -0.12, ZONES.canal.maxZ - 0.06);
      g.add(boxS);
      glow.addHalo(g, [qx + 0.6, -0.12, ZONES.canal.maxZ - 0.14], { color: '#ffbd66', scale: 1.15, opacityNight: 0.40 });
    }
  }

  // 6. Canal Bed (pebbled dark slate floor at Y = -1.28)
  const bedMat = new THREE.MeshStandardMaterial({ color: '#1a2836', roughness: 0.90 });
  const canalBed = new THREE.Mesh(new THREE.PlaneGeometry(S, ZONES.canal.width + 0.2), bedMat);
  canalBed.rotation.x = -Math.PI / 2;
  canalBed.position.set(0, BOUNDS.canalBedY + 0.005, ZONES.canal.centerZ);
  canalBed.receiveShadow = true;
  g.add(canalBed);

  // Translucent cutaway glass-water end-caps on West & East diorama edges (X = ±17.0)
  const waterEndMat = new THREE.MeshStandardMaterial({
    color: '#20566c',
    roughness: 0.18,
    metalness: 0.05,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  for (const sx of [-1, 1]) {
    const cap = new THREE.Mesh(
      new THREE.PlaneGeometry(ZONES.canal.width, BOUNDS.waterY - BOUNDS.canalBedY),
      waterEndMat,
    );
    cap.rotation.y = sx * Math.PI / 2;
    cap.position.set(sx * H, (BOUNDS.waterY + BOUNDS.canalBedY) * 0.5, ZONES.canal.centerZ);
    g.add(cap);
  }

  builder.autoMerge(g);
  root.add(g);
  return { group: g };
}

function createDualReflectors(root) {
  // Reflector 1: Wet Asphalt Street Reflector (Y = 0.011, Z: -4.4 -> -0.6) — multisample: 0 for buttery FPS
  const roadVert = Reflector.ReflectorShader.vertexShader
    .replace('varying vec4 vUv;', 'varying vec4 vUv; varying vec2 vPavement;')
    .replace('vUv = textureMatrix', 'vPavement = position.xy; vUv = textureMatrix');

  const roadShader = {
    uniforms: {
      ...THREE.UniformsUtils.clone(Reflector.ReflectorShader.uniforms),
      uClock: { value: 0 },
      uRain: { value: 1.0 },
      uNight: { value: 1.0 },
    },
    vertexShader: roadVert,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uClock;
      uniform float uRain;
      uniform float uNight;
      varying vec4 vUv;
      varying vec2 vPavement;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 p = vPavement;
        vec2 q = vUv.xy / vUv.w;
        float ripple = noise(vec2(p.x * 2.4, p.y * 44.0 + uClock * 0.65));
        float puddle = noise(p * vec2(0.45, 1.35)) + noise(p * vec2(1.4, 6.0)) * 0.28;

        float distAmt = mix(0.25, 1.0, uRain);
        q.x += (0.0009 * sin(p.y * 16.0 + noise(p * 3.0) * 3.0 + uClock * 1.4) + 0.0032 * (ripple - 0.5)) * distAmt;
        q.y += (0.0015 * (noise(p * vec2(4.0, 18.0) + uClock * 0.14) - 0.5)) * distAmt;

        vec3 rgb = texture2D(tDiffuse, q).rgb * 0.50;
        rgb += texture2D(tDiffuse, q + vec2(0.0022, 0.0009)).rgb * 0.25;
        rgb += texture2D(tDiffuse, q - vec2(0.0022, 0.0009)).rgb * 0.25;

        float luma = dot(rgb, vec3(0.23, 0.61, 0.16));
        float wetMask = mix(0.14, 0.22 + 0.72 * smoothstep(0.28, 0.92, puddle), uRain);
        float nightBoost = mix(0.40, 1.0, uNight);
        float alpha = wetMask * smoothstep(0.005, 0.24, luma) * (0.68 + 0.22 * ripple) * mix(0.22, 0.80, uRain) * nightBoost;
        gl_FragColor = vec4(rgb * vec3(0.95, 0.94, 1.02), clamp(alpha, 0.0, 0.82));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };

  const roadReflector = new Reflector(new THREE.PlaneGeometry(BOUNDS.size - 0.12, 3.76), {
    textureWidth: 768,
    textureHeight: 512,
    multisample: 0,
    clipBias: 0.003,
    shader: roadShader,
  });
  roadReflector.material.transparent = true;
  roadReflector.material.depthWrite = false;
  roadReflector.material.polygonOffset = true;
  roadReflector.material.polygonOffsetFactor = -2;
  roadReflector.material.polygonOffsetUnits = -2;
  roadReflector.rotation.x = -Math.PI / 2;
  roadReflector.position.set(0, BOUNDS.roadReflectY + 0.008, -2.50);
  roadReflector.renderOrder = 2;
  root.add(roadReflector);

  // Reflector 2: Flowing Rippled Canal Water Reflector (Y = -0.68, Z: +0.3 -> +4.1) — multisample: 0
  const waterVert = Reflector.ReflectorShader.vertexShader
    .replace('varying vec4 vUv;', 'varying vec4 vUv; varying vec2 vWater;')
    .replace('vUv = textureMatrix', 'vWater = position.xy; vUv = textureMatrix');

  const waterShader = {
    uniforms: {
      ...THREE.UniformsUtils.clone(Reflector.ReflectorShader.uniforms),
      uClock: { value: 0 },
      uRain: { value: 1.0 },
      uTod: { value: 2.0 },
    },
    vertexShader: waterVert,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uClock;
      uniform float uRain;
      uniform float uTod;
      varying vec4 vUv;
      varying vec2 vWater;

      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
          mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float rainRings(vec2 p, float t) {
        vec2 cell = floor(p * 1.05);
        vec2 local = fract(p * 1.05) - 0.5;
        float seed = hash2(cell);
        float phase = fract(t * 0.68 + seed * 7.13);
        vec2 center = (vec2(hash2(cell + 13.7), hash2(cell + 29.1)) - 0.5) * 0.50;
        float d = length(local - center);
        return sin((d - phase * 0.42) * 28.0) * exp(-abs(d - phase * 0.42) * 20.0) * (1.0 - phase) * smoothstep(0.0, 0.12, phase);
      }

      void main() {
        vec2 p = vWater;
        vec2 q = vUv.xy / vUv.w;

        float w1 = vnoise(vec2(p.x * 1.2 - uClock * 0.35, p.y * 2.8 + uClock * 0.12));
        float w2 = vnoise(vec2(p.x * 3.4 - uClock * 0.62, p.y * 7.5 - uClock * 0.20));
        float rings = (rainRings(p, uClock) + rainRings(p * 1.35 + 3.1, uClock * 1.15)) * uRain;

        q.x += (w1 - 0.5) * 0.0085 + (w2 - 0.5) * 0.004 + rings * 0.0045;
        q.y += (w2 - 0.5) * 0.0065 + rings * 0.0045;

        vec3 refl = texture2D(tDiffuse, q).rgb * 0.52;
        refl += texture2D(tDiffuse, q + vec2(0.0024, 0.0014)).rgb * 0.24;
        refl += texture2D(tDiffuse, q - vec2(0.0024, 0.0014)).rgb * 0.24;

        float dayAmt = clamp(1.0 - uTod, 0.0, 1.0);
        float duskAmt = uTod < 1.0 ? uTod : max(0.0, 2.0 - uTod);
        float nightAmt = clamp(uTod - 1.0, 0.0, 1.0);

        vec3 baseCol = vec3(0.12, 0.31, 0.36) * dayAmt
                     + vec3(0.13, 0.19, 0.26) * duskAmt
                     + vec3(0.032, 0.068, 0.115) * nightAmt;

        float edgeDist = min(abs(p.y + 1.88), abs(p.y - 1.88));
        float shoreAO = smoothstep(0.0, 0.42, edgeDist);

        float reflWeight = mix(0.62, 0.86, nightAmt + duskAmt * 0.5);
        vec3 col = mix(baseCol * (0.68 + 0.32 * shoreAO), refl * vec3(0.95, 0.98, 1.05), reflWeight);
        col += vec3(0.55, 0.72, 0.92) * max(rings, 0.0) * (0.035 + 0.035 * nightAmt);

        gl_FragColor = vec4(col, 0.90);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };

  const waterReflector = new Reflector(new THREE.PlaneGeometry(BOUNDS.size - 0.06, ZONES.canal.width - 0.04), {
    textureWidth: 640,
    textureHeight: 384,
    multisample: 0,
    clipBias: 0.003,
    shader: waterShader,
  });
  waterReflector.material.transparent = true;
  waterReflector.material.depthWrite = false;
  waterReflector.rotation.x = -Math.PI / 2;
  waterReflector.position.set(0, BOUNDS.waterY, ZONES.canal.centerZ);
  waterReflector.renderOrder = 3;
  root.add(waterReflector);

  // Staggered reflection scheduler: AT MOST 1 reflector renders on any given frame!
  let dirtyRoad = true;
  let dirtyWater = true;
  let lastRoadTime = -10;
  let lastWaterTime = -10;
  let clockNow = 0;
  let frameToken = 0;
  let renderedFrame = -1;
  let firstPersonMode = false;

  const origRoadRender = roadReflector.onBeforeRender;
  roadReflector.onBeforeRender = function (...args) {
    if (firstPersonMode) {
      const p = args[2]?.position;
      if (p && ((p.z > 5.8 && p.y < 3.4) || (p.z < -6.3 && p.y < 3.0))) return;
    }
    const minInterval = dirtyRoad ? (firstPersonMode ? 0.13 : 0.09) : (firstPersonMode ? 0.28 : 0.24);
    if (clockNow - lastRoadTime < minInterval || renderedFrame === frameToken) return;
    const prevWaterVis = waterReflector.visible;
    waterReflector.visible = false;
    origRoadRender.apply(this, args);
    waterReflector.visible = prevWaterVis;
    dirtyRoad = false;
    lastRoadTime = clockNow;
    renderedFrame = frameToken;
  };

  const origWaterRender = waterReflector.onBeforeRender;
  waterReflector.onBeforeRender = function (...args) {
    if (firstPersonMode) {
      const p = args[2]?.position;
      if (p && ((p.z < -6.4 && p.y < 3.0) || (p.z > 10.6 && p.y < 3.4))) return;
    }
    const minInterval = dirtyWater ? (firstPersonMode ? 0.13 : 0.09) : (firstPersonMode ? 0.28 : 0.24);
    if (clockNow - lastWaterTime < minInterval || renderedFrame === frameToken) return;
    const prevRoadVis = roadReflector.visible;
    roadReflector.visible = false;
    origWaterRender.apply(this, args);
    roadReflector.visible = prevRoadVis;
    dirtyWater = false;
    lastWaterTime = clockNow;
    renderedFrame = frameToken;
  };

  return {
    roadReflector,
    waterReflector,
    setFirstPerson(v) {
      firstPersonMode = Boolean(v);
    },
    invalidate() {
      dirtyRoad = true;
      dirtyWater = true;
    },
    update(elapsed, { tod, rain }) {
      clockNow = elapsed;
      frameToken++;
      const nightAmt = Math.max(0, Math.min(1, tod - 1));
      roadReflector.visible = rain > 0.08;
      roadShader.uniforms.uClock.value = elapsed;
      roadShader.uniforms.uRain.value = rain;
      roadShader.uniforms.uNight.value = nightAmt;

      waterShader.uniforms.uClock.value = elapsed;
      waterShader.uniforms.uRain.value = rain;
      waterShader.uniforms.uTod.value = tod;
    },
    dispose() {
      roadReflector.dispose?.();
      waterReflector.dispose?.();
    },
  };
}

function createRainSystem(root) {
  const count = 2000;
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count);
  const extents = new Float32Array(count);

  let s = 88421;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = -BOUNDS.half + 0.3 + rnd() * (BOUNDS.size - 0.6);
    positions[i * 3 + 1] = rnd() * 11.5;
    positions[i * 3 + 2] = -BOUNDS.half + 0.3 + rnd() * (BOUNDS.size - 0.6);
    velocities[i] = 5.4 + rnd() * 2.8;
    extents[i] = 0.14 + rnd() * 0.16;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('velocity', new THREE.BufferAttribute(velocities, 1));
  geo.setAttribute('extent', new THREE.BufferAttribute(extents, 1));

  const shelterCode = RAIN_SHELTERS.map(([x0, x1, z0, z1, ry, isHome], idx) => {
    const cond = `step(${x0.toFixed(2)}, p.x) * step(p.x, ${x1.toFixed(2)}) * step(${z0.toFixed(2)}, p.z) * step(p.z, ${z1.toFixed(2)})`;
    return `float s${idx} = ${cond}${isHome ? ' * (1.0 - homeOpen * 0.85)' : ''}; if (s${idx} > 0.5 && p.y < ${ry.toFixed(2)}) hidden = 1.0;`;
  }).join('\n');

  const uniforms = {
    uClock: { value: 0 },
    uIntensity: { value: 1.0 },
    uHomeOpen: { value: 0.0 },
    uNight: { value: 1.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float velocity;
      attribute float extent;
      uniform float uClock;
      uniform float uIntensity;
      uniform float uHomeOpen;
      varying float vAlpha;
      varying float vExtent;

      void main() {
        vec3 p = position;
        float y = mod(p.y - uClock * velocity, 11.5);
        p.x += (11.5 - y) * 0.035;
        p.z -= (11.5 - y) * 0.014;
        p.y = y - 0.4;

        float hidden = 0.0;
        float homeOpen = uHomeOpen;
        ${shelterCode}

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp((extent * 540.0) / dist, 2.2, 28.0) * step(0.02, uIntensity) * (1.0 - hidden);
        vAlpha = uIntensity * (1.0 - hidden) * smoothstep(-0.3, 1.2, p.y) * smoothstep(11.1, 8.8, p.y);
        vExtent = extent;
      }
    `,
    fragmentShader: `
      uniform float uNight;
      varying float vAlpha;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        vec2 rot = vec2(uv.x * 0.992 - uv.y * 0.125, uv.x * 0.125 + uv.y * 0.992);
        float w = smoothstep(0.095, 0.0, abs(rot.x));
        float h = smoothstep(0.50, 0.04, abs(rot.y));
        float a = w * h * vAlpha * mix(0.30, 0.54, uNight);
        if (a < 0.01) discard;
        vec3 col = mix(vec3(0.84, 0.90, 0.98), vec3(0.78, 0.87, 1.0), uNight);
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 10;
  root.add(points);

  const splashCount = 30;
  const ringGeo = new THREE.RingGeometry(0.036, 0.044, 16);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#9ec4f0',
    transparent: true,
    opacity: 0.10,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const splashes = new THREE.InstancedMesh(ringGeo, ringMat, splashCount);
  const splashData = [];
  for (let i = 0; i < splashCount; i++) {
    const onCanal = i < 18;
    splashData.push({
      x: -14.5 + rnd() * 29.0,
      y: onCanal ? BOUNDS.waterY + 0.015 : BOUNDS.roadY + 0.018,
      z: onCanal ? (ZONES.canal.minZ + 0.35 + rnd() * (ZONES.canal.width - 0.7)) : (-4.1 + rnd() * 3.2),
      phase: rnd(),
      speed: 0.85 + rnd() * 0.55,
    });
  }
  root.add(splashes);

  const dummy = new THREE.Object3D();

  return {
    setHomeOpen(open) {
      uniforms.uHomeOpen.value = open ? 1.0 : 0.0;
    },
    update(elapsed, { tod, rain }) {
      uniforms.uClock.value = elapsed;
      uniforms.uIntensity.value = rain;
      uniforms.uNight.value = Math.max(0, Math.min(1, tod - 1));

      splashes.visible = rain > 0.08;
      ringMat.opacity = rain * 0.10;
      if (splashes.visible) {
        for (let i = 0; i < splashCount; i++) {
          const d = splashData[i];
          const p = (elapsed * d.speed + d.phase) % 1;
          const fadeScale = p > 0.82 ? (1.0 - p) / 0.18 : 1.0;
          const sc = (0.35 + p * 2.0) * fadeScale;
          dummy.position.set(d.x, d.y, d.z);
          dummy.scale.set(sc, 1, sc);
          dummy.updateMatrix();
          splashes.setMatrixAt(i, dummy.matrix);
        }
        splashes.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

function createRiverLanternsAndKoi(root, glow) {
  const group = new THREE.Group();
  group.name = 'Ecosystem · River Lanterns & Koi';

  // Instanced River Lantern parts + sprites = just 2 draw calls for all 7 lanterns!
  const woodMat = new THREE.MeshStandardMaterial({ color: '#6b492c', roughness: 0.72 });
  const paperMat = new THREE.MeshStandardMaterial({
    color: '#fff4d4',
    emissive: '#ffaa3d',
    emissiveIntensity: 1.75,
    roughness: 0.35,
  });
  glow.register(paperMat, { day: 0.14, night: 1.95 });

  const raftGeo = new THREE.BoxGeometry(0.28, 0.04, 0.28);
  const shadeGeo = new THREE.BoxGeometry(0.18, 0.24, 0.18);
  const lanternCount = 7;
  const rafts = new THREE.InstancedMesh(raftGeo, woodMat, lanternCount);
  const shades = new THREE.InstancedMesh(shadeGeo, paperMat, lanternCount);
  group.add(rafts, shades);

  const lanternData = [];
  for (let i = 0; i < lanternCount; i++) {
    const halo = glow.addHalo(group, [0, BOUNDS.waterY + 0.18, 1.3], { color: '#ffbf5e', scale: 1.10, opacityNight: 0.50 });
    lanternData.push({
      startX: -15.5 + i * 4.5,
      // Keep drifting lanterns strictly in the North/Center canal channel (Z: 0.85..1.65) so ZERO lantern clips the moored skiff at Z=2.60!
      baseZ: 0.92 + (i % 3) * 0.32 + Math.sin(i * 2.1) * 0.10,
      speed: 0.26 + (i % 3) * 0.05,
      phase: i * 1.4,
      halo,
    });
  }

  // Instanced Swimming Koi = 1 draw call for all 10 fish!
  const koiColors = ['#f05a28', '#fff5ea', '#f5b82e', '#e8432e', '#ffd478'];
  const koiCount = 10;
  const koiGeo = new THREE.SphereGeometry(0.058, 8, 6);
  koiGeo.scale(2.45, 0.62, 0.78);
  const koiMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, emissive: '#6e3214', emissiveIntensity: 0.14 });
  const koiMesh = new THREE.InstancedMesh(koiGeo, koiMat, koiCount);
  const koiColorObj = new THREE.Color();
  const koiData = [];
  for (let i = 0; i < koiCount; i++) {
    koiColorObj.set(koiColors[i % koiColors.length]);
    koiMesh.setColorAt(i, koiColorObj);
    koiData.push({
      cx: -10.5 + (i * 2.45) % 22.0,
      cz: 1.2 + (i % 4) * 0.52,
      rx: 1.2 + (i % 3) * 0.65,
      rz: 0.38 + (i % 2) * 0.22,
      speed: 0.38 + (i % 4) * 0.08,
      phase: i * 0.92,
    });
  }
  if (koiMesh.instanceColor) koiMesh.instanceColor.needsUpdate = true;
  group.add(koiMesh);

  root.add(group);
  const dummy = new THREE.Object3D();

  return {
    update(elapsed) {
      for (let i = 0; i < lanternCount; i++) {
        const d = lanternData[i];
        const x = ((d.startX + elapsed * d.speed + 16.5) % 33.0) - 16.5;
        const z = d.baseZ + Math.sin(elapsed * 0.7 + d.phase) * 0.11;
        const y = BOUNDS.waterY + 0.018 + Math.sin(elapsed * 2.1 + d.phase) * 0.012;
        const ry = Math.sin(elapsed * 0.6 + d.phase) * 0.25;
        const edge = Math.max(0.001, Math.min(1, (16.5 - Math.abs(x)) / 1.4));

        dummy.position.set(x, y, z);
        dummy.rotation.set(0, ry, 0);
        dummy.scale.setScalar(edge);
        dummy.updateMatrix();
        rafts.setMatrixAt(i, dummy.matrix);

        dummy.position.set(x, y + 0.14 * edge, z);
        dummy.updateMatrix();
        shades.setMatrixAt(i, dummy.matrix);

        d.halo.position.set(x, y + 0.16, z);
        d.halo.scale.setScalar(1.10 * edge);
      }
      rafts.instanceMatrix.needsUpdate = true;
      shades.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < koiCount; i++) {
        const d = koiData[i];
        const a = elapsed * d.speed + d.phase;
        const x = d.cx + Math.cos(a) * d.rx;
        const z = d.cz + Math.sin(a * 2.0) * d.rz * 0.55;
        const dx = -Math.sin(a) * d.rx;
        const dz = Math.cos(a * 2.0) * d.rz * 1.1;
        dummy.position.set(x, BOUNDS.waterY - 0.16, z);
        dummy.rotation.set(0, Math.atan2(-dz, dx) + Math.sin(elapsed * 7.5 + d.phase) * 0.08, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        koiMesh.setMatrixAt(i, dummy.matrix);
      }
      koiMesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function buildEnvironmentAndHeroes({ worldRoot, textures, glow }) {
  const envBuilder = createBuilder({ glow, glowTexture: textures.softGlowSprite });

  const sky = createDynamicSkyDome(worldRoot);
  createSoftPlinthShadow(worldRoot);
  createPlinthAndTerrain(worldRoot, textures, glow, envBuilder);
  const reflectors = createDualReflectors(worldRoot);
  const rainSystem = createRainSystem(worldRoot);
  const ecosystem = createRiverLanternsAndKoi(worldRoot, glow);

  // Static Hero Landmarks batched via vertex-color autoMerge (< 18 draw calls total!)
  const heroStatic = new THREE.Group();
  heroStatic.name = 'Heroes · Static Landmarks (Batched)';

  heroStatic.add(createArchedBridge({ textures, glow }));

  const cat = createSleepingCat();
  cat.position.set(ZONES.bridge.centerX + ZONES.bridge.width * 0.5 + 0.12, BOUNDS.southYardY + 0.68, ZONES.bridge.endZ - 0.02);
  cat.rotation.y = -0.65;
  cat.scale.setScalar(1.22);
  heroStatic.add(cat);

  const maple = createSculptedTree({ style: 'maple', height: 4.2, seed: 211 });
  maple.position.set(14.6, BOUNDS.southYardY, 4.75);
  const pineSW = createSculptedTree({ style: 'pine', height: 3.6, seed: 307 });
  pineSW.position.set(-15.5, BOUNDS.southYardY, 15.3);
  // Keep NW background trees cleanly >= 2.6m behind the Ramen & Konbini rear walls (Z <= -13.6) so ZERO branches enter interiors!
  const cedarNW1 = createSculptedTree({ style: 'cedar', height: 6.2, seed: 401 });
  cedarNW1.position.set(-14.6, BOUNDS.northSidewalkY, -14.8);
  const cedarNW2 = createSculptedTree({ style: 'cedar', height: 5.2, seed: 419 });
  cedarNW2.position.set(-11.2, BOUNDS.northSidewalkY, -15.0);
  const mapleRear = createSculptedTree({ style: 'maple', height: 4.2, seed: 433 });
  mapleRear.position.set(-16.1, BOUNDS.northSidewalkY, -14.2);
  const nwLantern = createStoneLantern({ glow });
  nwLantern.position.set(-9.9, BOUNDS.northSidewalkY, -12.6);
  heroStatic.add(maple, pineSW, cedarNW1, cedarNW2, mapleRear, nwLantern);

  const phoneBooth = createRetroPhoneBooth({ glow });
  phoneBooth.position.set(12.2, BOUNDS.northSidewalkY, -5.95);
  phoneBooth.rotation.y = -0.12;
  heroStatic.add(phoneBooth);

  // Wooden riverside bench at canal.bench ([-7.5, 0.4, 4.7]), facing north (-Z) over the canal, seat height 0.44m.
  const canalBench = envBuilder.group(heroStatic, 'Hero · Riverside Cedar Bench', -7.5, BOUNDS.southYardY, 4.7);
  canalBench.userData.visitorNonSolid = true;
  const benchCedar = ['#b5875a', '#a97b50', '#bc8f61', '#a07349'];
  const benchIron = '#3a4450';
  for (let i = 0; i < 4; i++) {
    envBuilder.rbox(canalBench, 0, 0.422, -0.15 + i * 0.10, 1.52, 0.036, 0.092, 0.008, benchCedar[i], { nonSolid: true });
  }
  for (const bz of [-0.12, 0.12]) {
    envBuilder.box(canalBench, 0, 0.386, bz, 1.32, 0.032, 0.034, benchIron, { nonSolid: true });
  }
  for (let i = 0; i < 2; i++) {
    envBuilder.rbox(canalBench, 0, 0.63 + i * 0.16, 0.22 + i * 0.03, 1.52, 0.105, 0.032, 0.008, benchCedar[i + 1], { rx: -0.18, nonSolid: true });
  }
  for (const dx of [-0.64, 0.64]) {
    envBuilder.box(canalBench, dx, 0.205, -0.15, 0.048, 0.41, 0.048, benchIron, { nonSolid: true });
    envBuilder.box(canalBench, dx, 0.205, 0.18, 0.048, 0.41, 0.048, benchIron, { nonSolid: true });
    envBuilder.box(canalBench, dx, 0.14, 0.015, 0.036, 0.036, 0.34, benchIron, { nonSolid: true });
    envBuilder.box(canalBench, dx, 0.39, 0.015, 0.046, 0.042, 0.40, benchIron, { nonSolid: true });
    envBuilder.strut(canalBench, [dx, 0.40, 0.18], [dx, 0.85, 0.265], 0.024, benchIron, { nonSolid: true });
    envBuilder.rbox(canalBench, dx, 0.59, 0.02, 0.056, 0.036, 0.41, 0.008, benchCedar[0], { nonSolid: true });
    envBuilder.strut(canalBench, [dx, 0.41, -0.15], [dx, 0.58, -0.15], 0.020, benchIron, { nonSolid: true });
  }

  // Batch all static bridge, cat, trees, lantern, bench, and phone booth opaque parts!
  envBuilder.autoMerge(heroStatic);
  worldRoot.add(heroStatic);

  // Animated hero props (batch internal static parts of skiff & tram cleanly!)
  const heroDynamic = new THREE.Group();
  heroDynamic.name = 'Heroes · Animated Props';

  const willow = createWeepingWillow(107);
  willow.group.position.set(-13.2, BOUNDS.southYardY, 4.45);
  willow.group.rotation.y = 0.15;
  willow.group.userData.visitorNonSolid = true;
  heroDynamic.add(willow.group);

  const skiff = createWoodenSkiff({ textures, glow });
  skiff.position.set(6.5, BOUNDS.waterY + 0.02, 2.58);
  skiff.rotation.y = 0.08;
  skiff.userData.visitorNonSolid = true;
  envBuilder.autoMerge(skiff);
  heroDynamic.add(skiff);

  const tram = createVintageTram({ glow });
  tram.group.position.set(3.6, BOUNDS.roadY + 0.02, ZONES.tramTrackZ);
  tram.group.userData.visitorNonSolid = true;
  envBuilder.autoMerge(tram.group);
  heroDynamic.add(tram.group);

  worldRoot.add(heroDynamic);

  // Smooth tram cycle (32s loop): offset +9.6s so at elapsed=0 tram frames the bridge/Vinyl Cafe at X≈+3.6
  // without ever blocking the glowing curved 24h Konbini storefront in the hero shot!
  let currentTramX = 3.6;
  function updateTram(elapsed, glowFactor) {
    const cycle = 32.0;
    const t = (elapsed + 9.6) % cycle;
    let x;
    if (t < 15.5) {
      const u = t / 15.5;
      const eased = 1 - Math.pow(1 - u, 2.05);
      x = THREE.MathUtils.lerp(-20.5, 10.6, eased);
    } else if (t < 20.5) {
      x = 10.6;
    } else {
      const u = (t - 20.5) / 11.5;
      const eased = Math.pow(u, 1.8);
      x = THREE.MathUtils.lerp(10.6, 21.5, eased);
    }
    currentTramX = x;
    tram.group.position.x = x;
    const moving = t < 15.3 || t > 20.6;
    tram.group.position.y = BOUNDS.roadY + 0.02 + (moving ? Math.sin(elapsed * 14.0) * 0.007 : 0);
    // Smoothly scale & hide tram strictly INSIDE the ±17.0 diorama boundary (|X| <= 15.8) so it NEVER floats in the void!
    const visFactor = THREE.MathUtils.clamp((15.8 - Math.abs(x)) / 2.2, 0, 1);
    tram.group.visible = visFactor > 0.02;
    tram.group.scale.setScalar(0.001 + 0.999 * THREE.MathUtils.smoothstep(visFactor, 0, 0.55));
    tram.beamMat.uniforms.uOpacity.value = (0.03 + glowFactor * 0.22) * visFactor;
  }

  return {
    reflectors,
    rainSystem,
    getTramX: () => currentTramX,
    setFirstPerson: v => reflectors.setFirstPerson(v),
    invalidateReflections: () => reflectors.invalidate(),
    update(elapsed, state) {
      const { tod, rain, glowFactor } = state;
      sky.uniforms.uTod.value = tod;
      sky.uniforms.uRain.value = rain;
      sky.uniforms.uTime.value = elapsed;

      reflectors.update(elapsed, state);
      rainSystem.update(elapsed, state);
      ecosystem.update(elapsed);
      willow.update(elapsed);
      updateTram(elapsed, glowFactor);

      skiff.position.y = BOUNDS.waterY + 0.025 + Math.sin(elapsed * 1.45) * 0.022;
      skiff.rotation.z = Math.sin(elapsed * 1.15) * 0.032;
      skiff.rotation.x = Math.cos(elapsed * 0.95) * 0.018;
    },
    dispose() {
      reflectors.dispose();
      envBuilder.dispose();
    },
  };
}
