// High-density procedural builder DSL + vertex-color static geometry auto-merger
// Uses ONLY Three.js core + Coopanion allowlisted addons:
//   - three/addons/geometries/RoundedBoxGeometry.js
//   - three/addons/utils/BufferGeometryUtils.js
// Uses lightweight MeshStandardMaterial for architectural surfaces.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const TMP_A = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
const TMP_MID = new THREE.Vector3();

/**
 * Create a lightweight procedural architectural & furniture builder instance.
 * All geometries and materials created through this builder are cached and can be
 * automatically batched via `autoMerge(rootGroup)` into minimal vertex-colored draw calls.
 */
export function createBuilder({ glow = null, glowTexture = null } = {}) {
  const matCache = new Map();
  const cylGeoCache = new Map();
  const rboxGeoCache = new Map();
  const ownedGeos = [];
  const ownedMats = [];
  const ownedTexs = [];

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const unitOrbGeo = new THREE.SphereGeometry(1, 10, 7);
  const smallOrbGeo = new THREE.SphereGeometry(1, 5, 4);
  const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
  ownedGeos.push(unitBoxGeo, unitOrbGeo, smallOrbGeo, unitPlaneGeo);

  // Lazy soft radial glow canvas if none was passed in
  let radialTex = glowTexture;
  function getRadialGlowTex() {
    if (radialTex) return radialTex;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255, 248, 224, 1)');
    g.addColorStop(0.32, 'rgba(255, 224, 186, 0.66)');
    g.addColorStop(0.72, 'rgba(255, 208, 165, 0.16)');
    g.addColorStop(1, 'rgba(255, 204, 160, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    radialTex = new THREE.CanvasTexture(canvas);
    radialTex.colorSpace = THREE.SRGBColorSpace;
    ownedTexs.push(radialTex);
    return radialTex;
  }

  /**
   * Cached MeshStandardMaterial factory.
   * Passing `opts.glow` (e.g. `{ day: 0.08, night: 1.25 }` or `true`) creates a
   * dedicated tracked emissive material (kept separate in cache by its glow range
   * so multiple meshes sharing the same emissive behavior still batch together!).
   */
  function mat(color, opts = {}) {
    const roughness = opts.roughness ?? 0.74;
    const metalness = opts.metalness ?? 0.06;
    const emissive = opts.emissive ?? 0x000000;
    const intensity = opts.intensity ?? opts.emissiveIntensity ?? (emissive ? 1.0 : 0.0);
    const opacity = opts.opacity ?? 1.0;
    const transparent = opts.transparent ?? (opacity < 0.999);
    const depthWrite = opts.depthWrite ?? !transparent;
    const side = opts.side ?? THREE.FrontSide;
    const flatShading = Boolean(opts.flatShading);
    const map = opts.map ?? null;
    const emissiveMap = opts.emissiveMap ?? null;
    const bumpMap = opts.bumpMap ?? null;
    const bumpScale = opts.bumpScale ?? 0.02;
    const glowCfg = opts.glow ?? null;

    // Textured materials bypass string cache unless caller handles sharing
    if (map || emissiveMap || bumpMap) {
      const m = new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        emissive,
        emissiveIntensity: intensity,
        transparent,
        opacity,
        depthWrite,
        side,
        flatShading,
        map,
        emissiveMap,
        bumpMap,
        bumpScale,
        ...(opts.alphaTest != null ? { alphaTest: opts.alphaTest } : {}),
        ...(opts.polygonOffset ? { polygonOffset: true, polygonOffsetFactor: opts.polygonOffsetFactor ?? -1, polygonOffsetUnits: opts.polygonOffsetUnits ?? -1 } : {}),
      });
      ownedMats.push(m);
      if (glow && glowCfg) {
        const cfg = glowCfg === true ? { day: intensity * 0.1, night: intensity } : glowCfg;
        glow.register(m, cfg);
      }
      return m;
    }

    const glowKey = glowCfg
      ? (glowCfg === true ? `G:${intensity}` : `G:${glowCfg.day ?? 0.08}:${glowCfg.night ?? intensity}`)
      : '';
    const key = [
      color,
      roughness.toFixed(3),
      metalness.toFixed(3),
      emissive,
      intensity.toFixed(3),
      opacity.toFixed(3),
      transparent ? 1 : 0,
      depthWrite ? 1 : 0,
      side,
      flatShading ? 1 : 0,
      glowKey,
    ].join('|');

    if (!matCache.has(key)) {
      const m = new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        emissive,
        emissiveIntensity: intensity,
        transparent,
        opacity,
        depthWrite,
        side,
        flatShading,
      });
      matCache.set(key, m);
      ownedMats.push(m);
      if (glow && glowCfg) {
        const cfg = glowCfg === true ? { day: intensity * 0.1, night: intensity } : glowCfg;
        glow.register(m, cfg);
      }
    }
    return matCache.get(key);
  }

  function resolveMat(colorOrMat, opts) {
    if (colorOrMat && colorOrMat.isMaterial) return colorOrMat;
    return mat(colorOrMat, opts);
  }

  function applyMeshFlags(mesh, w, h, d, opts = {}) {
    const isTrans = Boolean(mesh.material?.transparent);
    mesh.receiveShadow = opts.receiveShadow ?? !isTrans;
    mesh.castShadow = opts.castShadow ?? ((w + h + d > 0.72) && !isTrans);
    if (opts.renderOrder != null) mesh.renderOrder = opts.renderOrder;
    if (opts.name) mesh.name = opts.name;
    if (opts.preserveBatch) mesh.userData.preserveBatch = true;
    if (opts.nonSolid) mesh.userData.visitorNonSolid = true;
    return mesh;
  }

  function group(parent, name = '', x = 0, y = 0, z = 0, rotY = 0) {
    const g = new THREE.Group();
    if (name) g.name = name;
    g.position.set(x, y, z);
    if (rotY) g.rotation.y = rotY;
    if (parent) parent.add(g);
    return g;
  }

  function box(parent, x, y, z, w, h, d, colorOrMat, opts = {}) {
    const m = resolveMat(colorOrMat, opts);
    const mesh = new THREE.Mesh(unitBoxGeo, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    applyMeshFlags(mesh, w, h, d, opts);
    if (parent) parent.add(mesh);
    return mesh;
  }

  function rbox(parent, x, y, z, w, h, d, radius, colorOrMat, opts = {}) {
    const r = Math.max(0.003, Math.min(w * 0.48, h * 0.48, d * 0.48, radius));
    const segs = opts.segments ?? (r >= 0.075 ? 2 : 1);
    const key = `${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}:${r.toFixed(3)}:${segs}`;
    if (!rboxGeoCache.has(key)) {
      const g = new RoundedBoxGeometry(w, h, d, segs, r);
      rboxGeoCache.set(key, g);
      ownedGeos.push(g);
    }
    const m = resolveMat(colorOrMat, opts);
    const mesh = new THREE.Mesh(rboxGeoCache.get(key), m);
    mesh.position.set(x, y, z);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    applyMeshFlags(mesh, w, h, d, opts);
    if (parent) parent.add(mesh);
    return mesh;
  }

  function cyl(parent, x, y, z, rTop, rBot, h, colorOrMat, opts = {}) {
    const maxR = Math.max(rTop, rBot, 0.001);
    const segs = opts.segments ?? (maxR < 0.045 ? 6 : 12);
    const openEnded = Boolean(opts.openEnded);
    const key = `${(rTop / maxR).toFixed(3)}:${(rBot / maxR).toFixed(3)}:${segs}:${openEnded ? 1 : 0}`;
    if (!cylGeoCache.has(key)) {
      const g = new THREE.CylinderGeometry(rTop / maxR, rBot / maxR, 1, segs, 1, openEnded);
      cylGeoCache.set(key, g);
      ownedGeos.push(g);
    }
    const m = resolveMat(colorOrMat, opts);
    const mesh = new THREE.Mesh(cylGeoCache.get(key), m);
    mesh.position.set(x, y, z);
    mesh.scale.set(maxR, h, maxR);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    applyMeshFlags(mesh, maxR * 2, h, maxR * 2, opts);
    if (parent) parent.add(mesh);
    return mesh;
  }

  function orb(parent, x, y, z, rx, ry, rz, colorOrMat, opts = {}) {
    const m = resolveMat(colorOrMat, opts);
    const geo = (opts.lowPoly || Math.max(rx, ry, rz) < 0.14) ? smallOrbGeo : unitOrbGeo;
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(rx, ry, rz);
    applyMeshFlags(mesh, rx * 2, ry * 2, rz * 2, opts);
    if (parent) parent.add(mesh);
    return mesh;
  }

  function strut(parent, a, b, radius, colorOrMat, opts = {}) {
    TMP_A.set(a[0], a[1], a[2]);
    TMP_B.set(b[0], b[1], b[2]);
    TMP_DIR.subVectors(TMP_B, TMP_A);
    const len = TMP_DIR.length();
    if (len < 1e-5) return null;
    TMP_MID.addVectors(TMP_A, TMP_B).multiplyScalar(0.5);
    const mesh = cyl(parent, TMP_MID.x, TMP_MID.y, TMP_MID.z, radius, radius, len, colorOrMat, {
      segments: opts.segments ?? (radius < 0.03 ? 6 : 8),
      ...opts,
    });
    mesh.quaternion.setFromUnitVectors(UP_AXIS, TMP_DIR.normalize());
    return mesh;
  }

  function polyline(parent, pts, radius, colorOrMat, opts = {}) {
    const g = group(parent, opts.name || '');
    for (let i = 1; i < pts.length; i++) {
      strut(g, pts[i - 1], pts[i], radius, colorOrMat, opts);
    }
    return g;
  }

  function tube(parent, pts, radius, colorOrMat, opts = {}) {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])));
    const tubularSegs = opts.tubularSegments ?? (radius < 0.025 ? 9 : 14);
    const radialSegs = opts.radialSegments ?? (radius < 0.025 ? 4 : 6);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
    ownedGeos.push(geo);
    const m = resolveMat(colorOrMat, opts);
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = opts.castShadow ?? false;
    mesh.receiveShadow = opts.receiveShadow ?? false;
    if (opts.nonSolid) mesh.userData.visitorNonSolid = true;
    if (opts.name) mesh.name = opts.name;
    if (opts.preserveBatch) mesh.userData.preserveBatch = true;
    if (parent) parent.add(mesh);
    return mesh;
  }

  function glassPane(parent, x, y, z, w, h, opts = {}) {
    const color = opts.color ?? '#b6dad4';
    const opacity = opts.opacity ?? 0.08;
    const m = mat(color, {
      roughness: opts.roughness ?? 0.14,
      metalness: opts.metalness ?? 0.08,
      opacity,
      transparent: true,
      depthWrite: false,
      side: opts.side ?? THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(unitPlaneGeo, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, 1);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = opts.renderOrder ?? 3;
    mesh.userData.visitorNonSolid = true;
    if (parent) parent.add(mesh);
    return mesh;
  }

  /**
   * Soft additive light-wash decal on walls, porch ceilings, or ground under lamps.
   * Zero point-light shader overhead while creating rich local warm GI pools.
   */
  function glowDecal(parent, x, y, z, w, h, opts = {}) {
    const m = new THREE.MeshBasicMaterial({
      color: opts.color ?? '#f5ba7d',
      map: getRadialGlowTex(),
      transparent: true,
      opacity: opts.opacity ?? 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      side: opts.side ?? THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    ownedMats.push(m);
    const mesh = new THREE.Mesh(unitPlaneGeo, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, 1);
    if (opts.horizontal) {
      mesh.rotation.x = -Math.PI / 2;
    } else {
      if (opts.rx) mesh.rotation.x = opts.rx;
      if (opts.ry) mesh.rotation.y = opts.ry;
      if (opts.rz) mesh.rotation.z = opts.rz;
    }
    mesh.renderOrder = 4;
    mesh.userData.preserveBatch = true;
    mesh.userData.visitorNonSolid = true;
    mesh.userData.glowDecalOpacity = opts.opacity ?? 0.28;
    if (parent) parent.add(mesh);
    return mesh;
  }

  /**
   * Crisp HiDPI procedural signage/label plane.
   */
  function sign(parent, text, x, y, z, w, h, opts = {}) {
    const canvas = document.createElement('canvas');
    const pxH = opts.canvasHeight ?? 128;
    const pxW = Math.min(1536, Math.max(96, Math.round(pxH * (w / Math.max(h, 0.01)))));
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    if (opts.bg) {
      ctx.fillStyle = opts.bg;
      ctx.fillRect(0, 0, pxW, pxH);
    }
    if (opts.border) {
      ctx.strokeStyle = opts.border;
      ctx.lineWidth = Math.max(3, Math.round(pxH * 0.04));
      ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, pxW - ctx.lineWidth, pxH - ctx.lineWidth);
    }
    ctx.fillStyle = opts.color ?? '#f7ecc8';
    ctx.font = opts.font ?? `bold ${Math.round(pxH * 0.62)}px "Yu Gothic", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = opts.align ?? 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pxW / 2, pxH * 0.52, pxW * 0.92);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    ownedTexs.push(tex);

    const emissiveHex = opts.emissive ?? (opts.glow ? '#ffffff' : 0x000000);
    const intensity = opts.intensity ?? (opts.glow ? 0.85 : 0);
    const m = mat('#ffffff', {
      map: tex,
      roughness: opts.roughness ?? 0.45,
      metalness: opts.metalness ?? 0.05,
      emissive: emissiveHex,
      emissiveMap: emissiveHex ? tex : null,
      intensity,
      glow: opts.glow ?? null,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(unitPlaneGeo, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, 1);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.visitorNonSolid = true;
    if (parent) parent.add(mesh);
    return mesh;
  }

  /**
   * Sculpted Japanese woven bamboo chochin lantern (LatheGeometry + 12 bamboo ribs).
   * Inspired by artisan Japanese architectural miniature craft.
   */
  function bambooLantern(parent, x, y, z, {
    radius = 0.145,
    height = 0.30,
    ribCount = 12,
    paperColor = '#fff1cf',
    emissive = '#ffbe70',
    dayIntensity = 0.12,
    nightIntensity = 1.45,
    capColor = '#2a2420',
    ribColor = '#46372b',
    withCord = 0.18,
  } = {}) {
    const g = group(parent, 'bamboo-lantern', x, y, z);
    g.userData.visitorNonSolid = true;
    // Lathe profile for plump lantern belly
    const pts = [];
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const py = (t - 0.5) * height;
      const r = Math.max(0.015, radius * (0.52 + 0.48 * Math.sin(t * Math.PI)));
      pts.push(new THREE.Vector2(r, py));
    }
    const bodyGeo = new THREE.LatheGeometry(pts, 20);
    ownedGeos.push(bodyGeo);
    const bodyMat = mat(paperColor, {
      roughness: 0.55,
      metalness: 0.02,
      emissive,
      intensity: nightIntensity,
      glow: { day: dayIntensity, night: nightIntensity },
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = false;
    body.receiveShadow = false;
    g.add(body);

    // Top & bottom dark lacquered wooden collars
    cyl(g, 0, height * 0.5 + 0.016, 0, radius * 0.56, radius * 0.62, 0.036, capColor, { segments: 14, roughness: 0.45, castShadow: false });
    cyl(g, 0, -height * 0.5 - 0.016, 0, radius * 0.60, radius * 0.52, 0.034, capColor, { segments: 14, roughness: 0.45, castShadow: false });

    // Horizontal bamboo hoop rings
    for (let ring = 1; ring <= 4; ring++) {
      const t = ring / 5;
      const ry = (t - 0.5) * height;
      const rr = radius * (0.52 + 0.48 * Math.sin(t * Math.PI)) + 0.004;
      const torusGeo = new THREE.TorusGeometry(rr, 0.0045, 5, 18);
      ownedGeos.push(torusGeo);
      const hoop = new THREE.Mesh(torusGeo, mat(ribColor, { roughness: 0.72, castShadow: false }));
      hoop.position.y = ry;
      hoop.rotation.x = Math.PI / 2;
      g.add(hoop);
    }

    // Vertical woven bamboo ribs hugging the lantern contour
    for (let i = 0; i < ribCount; i++) {
      const ang = (i / ribCount) * Math.PI * 2;
      const ribPts = [];
      for (let s = 0; s <= 6; s++) {
        const t = s / 6;
        const py = (t - 0.5) * height;
        const rr = radius * (0.52 + 0.48 * Math.sin(t * Math.PI)) + 0.005;
        ribPts.push([Math.cos(ang) * rr, py, Math.sin(ang) * rr]);
      }
      tube(g, ribPts, 0.0038, ribColor, { tubularSegments: 8, radialSegments: 4, roughness: 0.72 });
    }

    if (withCord > 0) {
      cyl(g, 0, height * 0.5 + 0.03 + withCord * 0.5, 0, 0.006, 0.006, withCord, capColor, { segments: 6, castShadow: false });
    }
    return g;
  }

  /**
   * Automatic vertex-color static geometry merger (inspired by coo-home-bench `a0`).
   * Recursively walks `root`:
   * - Respects `child.userData.preserveBatch === true` as an independent batch boundary
   *   (recursively merges INSIDE that subtree without pulling meshes out across the boundary,
   *   which keeps cutaway walls, roofs, animated doors, and hero props intact while slashing
   *   draw calls by 10x-20x!).
   * - Merges opaque non-textured MeshStandardMaterial meshes sharing the same material
   *   signature (roughness, metalness, emissive, emissiveIntensity, side, flatShading,
   *   castShadow, receiveShadow, and exact glow material identity if dynamically animated).
   */
  function autoMerge(root, inheritedNonSolid = false) {
    if (!root) return root;
    root.updateWorldMatrix(true, true);
    const invRoot = root.matrixWorld.clone().invert();
    const buckets = new Map();
    const rootNonSolid = inheritedNonSolid || Boolean(root.userData?.visitorNonSolid);

    // Track dynamic glow materials by unique id so day/night glow animations keep working!
    const dynamicMatIds = new WeakMap();
    let nextDynId = 1;

    function visit(node, parentNonSolid) {
      const nonSolid = parentNonSolid || Boolean(node.userData?.visitorNonSolid);
      if (node !== root && node.userData?.preserveBatch) {
        if (!node.userData.skipAutoMerge) {
          autoMerge(node, nonSolid);
        }
        return;
      }
      // Copy children list since recursion won't mutate this node until after visit
      for (let i = 0; i < node.children.length; i++) {
        visit(node.children[i], nonSolid);
      }
      if (!node.isMesh || node.isInstancedMesh) return;
      const m = node.material;
      if (
        !m ||
        !m.isMeshStandardMaterial ||
        m.map ||
        m.emissiveMap ||
        m.bumpMap ||
        m.vertexColors ||
        !node.geometry?.attributes?.position ||
        !node.geometry?.attributes?.normal
      ) {
        return;
      }
      // If material has emissive > 0, bucket by exact material instance so dynamic glow.update()
      // continues driving `emissiveIntensity` cleanly on the merged mesh!
      let dynTag = 'S';
      if (m.emissive && m.emissive.getHex() !== 0) {
        if (!dynamicMatIds.has(m)) dynamicMatIds.set(m, nextDynId++);
        dynTag = `E${dynamicMatIds.get(m)}`;
      }
      const key = [
        nonSolid ? 'NS' : 'S',
        dynTag,
        m.transparent ? `T${m.opacity.toFixed(3)}:${m.depthWrite ? 1 : 0}:${node.renderOrder}` : 'O',
        m.roughness.toFixed(3),
        m.metalness.toFixed(3),
        m.emissive ? m.emissive.getHex() : 0,
        m.emissiveIntensity.toFixed(3),
        m.side,
        m.flatShading ? 1 : 0,
        node.castShadow ? 1 : 0,
        node.receiveShadow ? 1 : 0,
      ].join('/');

      if (!buckets.has(key)) buckets.set(key, { nonSolid, list: [] });
      buckets.get(key).list.push(node);
    }

    visit(root, rootNonSolid);

    const relMatrix = new THREE.Matrix4();
    for (const bucket of buckets.values()) {
      const { nonSolid, list } = bucket;
      if (list.length < 2) continue;
      const parts = [];
      for (const mesh of list) {
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        relMatrix.multiplyMatrices(invRoot, mesh.matrixWorld);
        g.applyMatrix4(relMatrix);
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal') {
            g.deleteAttribute(attrName);
          }
        }
        const count = g.attributes.position.count;
        const colors = new Float32Array(count * 3);
        const c = mesh.material.color;
        for (let i = 0; i < colors.length; i += 3) {
          colors[i] = c.r;
          colors[i + 1] = c.g;
          colors[i + 2] = c.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        parts.push(g);
      }

      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!merged) continue;
      ownedGeos.push(merged);

      const sample = list[0];
      const origMat = sample.material;
      let mergedMat;
      if (origMat.emissive && origMat.emissive.getHex() !== 0) {
        // The source material can still be in use by another mesh.
        mergedMat = origMat.clone();
        mergedMat.color.setHex(0xffffff);
        mergedMat.vertexColors = true;
        ownedMats.push(mergedMat);
        glow?.mirror?.(origMat, mergedMat);
      } else {
        mergedMat = origMat.clone();
        mergedMat.color.setHex(0xffffff);
        mergedMat.vertexColors = true;
        ownedMats.push(mergedMat);
      }

      const mergedMesh = new THREE.Mesh(merged, mergedMat);
      mergedMesh.name = `merged_${root.name || 'group'}`;
      mergedMesh.castShadow = sample.castShadow;
      mergedMesh.receiveShadow = sample.receiveShadow;
      mergedMesh.renderOrder = sample.renderOrder;
      if (nonSolid) mergedMesh.userData.visitorNonSolid = true;
      for (const mesh of list) mesh.removeFromParent();
      root.add(mergedMesh);
    }

    return root;
  }

  /**
   * Collect all glowDecal meshes in a subtree so runtime can modulate their opacity with glowFactor.
   */
  function collectGlowDecals(root) {
    const decals = [];
    root.traverse(obj => {
      if (obj.isMesh && obj.userData?.glowDecalOpacity != null) {
        decals.push({ mesh: obj, mat: obj.material, baseOpacity: obj.userData.glowDecalOpacity });
      }
    });
    return decals;
  }

  function dispose() {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
    for (const t of ownedTexs) t.dispose();
    ownedGeos.length = 0;
    ownedMats.length = 0;
    ownedTexs.length = 0;
    matCache.clear();
    cylGeoCache.clear();
    rboxGeoCache.clear();
  }

  return {
    mat,
    group,
    box,
    rbox,
    cyl,
    orb,
    strut,
    polyline,
    tube,
    glassPane,
    glowDecal,
    sign,
    bambooLantern,
    autoMerge,
    collectGlowDecals,
    dispose,
  };
}
