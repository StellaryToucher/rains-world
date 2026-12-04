import * as THREE from 'three';
import { glowTexture } from './core/avatar-textures.js';
import { createFigureSandboxHost } from './core/figure-sandbox-host.js';
import { getRuntimeEnv } from './core/runtime-env.js';

const CHAR_H = 1.42;
const CHAR_W = CHAR_H * 768 / 1024;
const sharedLight = {
  uTint: { value: new THREE.Color('#ffffff') },
  uNight: { value: 0 },
};

const CARD_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const CARD_FRAG = /* glsl */`
  uniform sampler2D uMap;
  uniform vec3 uTint;
  uniform float uNight;
  varying vec2 vUv;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < 0.012) discard;
    vec3 light = mix(uTint, vec3(1.02, 0.91, 0.80), uNight * 0.62);
    gl_FragColor = vec4(tex.rgb * mix(vec3(1.0), light, 0.18) * 1.08, tex.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function syncAvatarLighting(_sunDir, sunColor, night = 0) {
  sharedLight.uTint.value.copy(sunColor);
  sharedLight.uNight.value = night;
}

export function createAvatar({ mirror, onStatus } = {}) {
  const env = getRuntimeEnv();
  const root = new THREE.Group();
  root.userData.isAvatar = true;
  const figure = createFigureSandboxHost({ mirror, onStatus });
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...sharedLight, uMap: { value: figure.texture } },
    vertexShader: CARD_VERT,
    fragmentShader: CARD_FRAG,
    transparent: true,
    forceSinglePass: true,
    toneMapped: true,
    alphaTest: 0.38,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  // The shadow pass takes the source material's map and alpha cutoff.
  mat.map = figure.texture;
  const depthMat = new THREE.MeshDepthMaterial();
  const standRig = new THREE.Group();
  const flipNode = new THREE.Group();
  root.add(standRig);
  standRig.add(flipNode);

  const geometry = new THREE.PlaneGeometry(CHAR_W, CHAR_H);
  geometry.translate(0, CHAR_H / 2 - 0.038, 0);
  const fullMesh = new THREE.Mesh(geometry, mat);
  fullMesh.castShadow = true;
  fullMesh.customDepthMaterial = depthMat;
  fullMesh.renderOrder = 8;
  flipNode.add(fullMesh);

  // 随身小道具
  const hipRefY = CHAR_H * 0.335 - 0.036;
  const bookProp = new THREE.Group();
  bookProp.position.set(0, hipRefY + 0.16, 0.075);
  bookProp.rotation.x = -0.45;
  [-1, 1].forEach(s => {
    const cov = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.009, 0.145),
      new THREE.MeshStandardMaterial({ color: s < 0 ? '#cc7b5e' : '#8da8bf', roughness: 0.65 }),
    );
    cov.position.set(s * 0.054, 0, 0);
    cov.rotation.z = s * -0.24;
    const pg = new THREE.Mesh(
      new THREE.BoxGeometry(0.10, 0.011, 0.135),
      new THREE.MeshStandardMaterial({ color: '#fdf9f0', roughness: 0.85 }),
    );
    pg.position.set(s * 0.051, 0.008, 0);
    pg.rotation.z = s * -0.24;
    bookProp.add(cov, pg);
  });
  bookProp.visible = false;
  flipNode.add(bookProp);

  const cupProp = new THREE.Group();
  cupProp.position.set(0.02, hipRefY + 0.19, 0.072);
  const cupBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.030, 0.072, 16),
    new THREE.MeshStandardMaterial({ color: '#fdf8ef', roughness: 0.35 }),
  );
  const teaTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.031, 0.031, 0.008, 14),
    new THREE.MeshStandardMaterial({ color: '#c4844e', roughness: 0.22 }),
  );
  teaTop.position.y = 0.033;
  cupProp.add(cupBody, teaTop);
  cupProp.visible = false;
  flipNode.add(cupProp);

  const ringMat = new THREE.MeshBasicMaterial({ color: '#ffd392', transparent: true, opacity: 0.55, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.265, 48), ringMat);
  const ring2Mat = new THREE.MeshBasicMaterial({ color: '#ffe0ad', transparent: true, opacity: 0, depthWrite: false });
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.29, 48), ring2Mat);
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#ffd9a4', transparent: true, opacity: 0.24, depthWrite: false }),
  );
  for (const mesh of [ring, ring2, halo]) {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.016;
    mesh.renderOrder = 3;
    root.add(mesh);
  }

  let state = { pose: 'stand', seat: 0, sleeping: false };
  let view = 'front', mirrorView = false, packId;
  let frameState;
  let talk = 0, time = 0;
  const top = new THREE.Vector3(), foot = new THREE.Vector3(), anchor = new THREE.Vector3();
  const topView = new THREE.Vector3(), footView = new THREE.Vector3();
  const head = new THREE.Vector3();
  const camUp = new THREE.Vector3(0, 1, 0);
  let hasCamUp = false;
  const occPos = new THREE.Vector3(), occDir = new THREE.Vector3(), occView = new THREE.Vector3();
  const occBufSize = new THREE.Vector2();

  const OCC_COLS = 12, OCC_ROWS = 16, OCC_COUNT = OCC_COLS * OCC_ROWS, RING_COUNT = 3;
  const OCC_BASE_Y = 0.037;
  const OCC_HEIGHT = 0.90 * CHAR_H;
  const occGroup = new THREE.Group();
  const occMvp = new THREE.Matrix4();
  const occBits = new Uint8Array(OCC_COUNT);
  const occVerts = new Float32Array(OCC_COUNT * 18);
  const occCorners = new Float32Array(OCC_COUNT * 12);
  {
    const cellW = CHAR_W / OCC_COLS;
    const cellH = OCC_HEIGHT / OCC_ROWS;
    const hw = cellW * 0.46;
    const hh = cellH * 0.46;
    let ptr = 0;
    let cPtr = 0;
    for (let row = 0; row < OCC_ROWS; row++) {
      const cy = OCC_BASE_Y + (row + 0.5) * cellH;
      for (let col = 0; col < OCC_COLS; col++) {
        const cx = -CHAR_W * 0.5 + (col + 0.5) * cellW;
        const x0 = cx - hw, x1 = cx + hw, y0 = cy - hh, y1 = cy + hh;
        occVerts[ptr++] = x0; occVerts[ptr++] = y0; occVerts[ptr++] = 0;
        occVerts[ptr++] = x1; occVerts[ptr++] = y0; occVerts[ptr++] = 0;
        occVerts[ptr++] = x1; occVerts[ptr++] = y1; occVerts[ptr++] = 0;
        occVerts[ptr++] = x0; occVerts[ptr++] = y0; occVerts[ptr++] = 0;
        occVerts[ptr++] = x1; occVerts[ptr++] = y1; occVerts[ptr++] = 0;
        occVerts[ptr++] = x0; occVerts[ptr++] = y1; occVerts[ptr++] = 0;
        occCorners[cPtr++] = -1; occCorners[cPtr++] = -1;
        occCorners[cPtr++] = 1; occCorners[cPtr++] = -1;
        occCorners[cPtr++] = 1; occCorners[cPtr++] = 1;
        occCorners[cPtr++] = -1; occCorners[cPtr++] = -1;
        occCorners[cPtr++] = 1; occCorners[cPtr++] = 1;
        occCorners[cPtr++] = -1; occCorners[cPtr++] = 1;
      }
    }
  }
  let occGl = null;
  let occRings = null;
  let occProg = null;
  let occMvpLoc = null;
  let occPadLoc = null;
  let occVao = null;
  let occVbo = null;
  let occCornerVbo = null;
  let occSeq = 0;
  let occMaskCanvas = null;
  let occMaskCtx = null;
  let occMaskImg = null;
  let lastMaskKey = '';
  let lastMaskUrl = '';

  function buildMaskUrl(bits, key) {
    if (key === lastMaskKey && lastMaskUrl) return lastMaskUrl;
    if (!occMaskCanvas && typeof document !== 'undefined') {
      occMaskCanvas = document.createElement('canvas');
      occMaskCanvas.width = OCC_COLS;
      occMaskCanvas.height = OCC_ROWS;
      occMaskCtx = occMaskCanvas.getContext?.('2d') || null;
      occMaskImg = occMaskCtx?.createImageData?.(OCC_COLS, OCC_ROWS) || null;
    }
    if (!occMaskCtx || !occMaskImg || typeof occMaskCanvas?.toDataURL !== 'function') return '';
    const data = occMaskImg.data;
    for (let y = 0; y < OCC_ROWS; y++) {
      const row = OCC_ROWS - 1 - y;
      for (let col = 0; col < OCC_COLS; col++) {
        const off = (y * OCC_COLS + col) * 4;
        const v = bits[row * OCC_COLS + col] ? 255 : 0;
        data[off] = 255;
        data[off + 1] = 255;
        data[off + 2] = 255;
        data[off + 3] = v;
      }
    }
    occMaskCtx.putImageData(occMaskImg, 0, 0);
    lastMaskKey = key;
    lastMaskUrl = occMaskCanvas.toDataURL('image/png');
    return lastMaskUrl;
  }

  function releaseOccQueries() {
    if (occGl && !occGl.isContextLost()) {
      if (occRings) {
        for (const ring of occRings) {
          for (const q of ring.queries) occGl.deleteQuery(q);
        }
      }
      if (occVao) occGl.deleteVertexArray(occVao);
      if (occVbo) occGl.deleteBuffer(occVbo);
      if (occCornerVbo) occGl.deleteBuffer(occCornerVbo);
      if (occProg) occGl.deleteProgram(occProg);
    }
    occRings = null;
    occProg = null;
    occMvpLoc = null;
    occPadLoc = null;
    occVao = null;
    occVbo = null;
    occCornerVbo = null;
    occGl = null;
    lastMaskKey = '';
    lastMaskUrl = '';
  }

  env.own(() => {
    releaseOccQueries();
  });

  function ensureOccResources(gl) {
    if (occGl && occGl !== gl) releaseOccQueries();
    if (occRings && occProg && occVao) return true;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) return false;
    gl.shaderSource(vs, '#version 300 es\nlayout(location=0) in vec3 aPos;\nlayout(location=1) in vec2 aCorner;\nuniform mat4 uMvp;\nuniform vec2 uPadNdc;\nvoid main(){vec4 c=uMvp*vec4(aPos,1.0);c.xy+=aCorner*uPadNdc*c.w;gl_Position=c;}');
    gl.shaderSource(fs, '#version 300 es\nprecision lowp float;\nvoid main(){}');
    gl.compileShader(vs);
    gl.compileShader(fs);
    const prog = gl.createProgram();
    if (!prog || !gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (prog) gl.deleteProgram(prog);
      return false;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return false;
    }
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const cornerVbo = gl.createBuffer();
    if (!vao || !vbo || !cornerVbo) {
      if (vao) gl.deleteVertexArray(vao);
      if (vbo) gl.deleteBuffer(vbo);
      if (cornerVbo) gl.deleteBuffer(cornerVbo);
      gl.deleteProgram(prog);
      return false;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, occVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerVbo);
    gl.bufferData(gl.ARRAY_BUFFER, occCorners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    occGl = gl;
    occProg = prog;
    occMvpLoc = gl.getUniformLocation(prog, 'uMvp');
    occPadLoc = gl.getUniformLocation(prog, 'uPadNdc');
    occVao = vao;
    occVbo = vbo;
    occCornerVbo = cornerVbo;
    occRings = Array.from({ length: RING_COUNT }, () => ({
      seq: 0,
      pending: false,
      queries: Array.from({ length: OCC_COUNT }, () => gl.createQuery()),
    }));
    return true;
  }

  function probeOcclusion(renderer, camera) {
    if (!figure.isDomProjected() || !renderer?.capabilities?.isWebGL2) return;
    if (!root.visible) {
      figure.setOcclusion(null);
      return;
    }
    const gl = renderer.getContext();
    if (!gl || gl.isContextLost()) return;
    if (!ensureOccResources(gl)) return;

    let newestReady = null;
    for (const ring of occRings) {
      if (!ring.pending) continue;
      let ready = true;
      for (let i = OCC_COUNT - 1; i >= 0; i--) {
        if (!gl.getQueryParameter(ring.queries[i], gl.QUERY_RESULT_AVAILABLE)) {
          ready = false;
          break;
        }
      }
      if (!ready) continue;
      ring.pending = false;
      if (!newestReady || ring.seq > newestReady.seq) newestReady = ring;
    }
    if (newestReady) {
      let visCount = 0;
      let firstRow = -1, lastRow = -1;
      let key = '';
      for (let i = 0; i < OCC_COUNT; i++) {
        const hit = gl.getQueryParameter(newestReady.queries[i], gl.QUERY_RESULT) ? 1 : 0;
        occBits[i] = hit;
        if (hit) {
          visCount++;
          const r = (i / OCC_COLS) | 0;
          if (firstRow === -1) firstRow = r;
          lastRow = r;
        }
        key += hit ? '1' : '0';
      }
      if (visCount === 0) {
        figure.setOcclusion({ occluded: true, clipTop: 0, clipBottom: 0, maskUrl: '', maskKey: '0' });
      } else if (visCount === OCC_COUNT) {
        figure.setOcclusion({ occluded: false, clipTop: 0, clipBottom: 0, maskUrl: '', maskKey: '1' });
      } else {
        const maskUrl = buildMaskUrl(occBits, key);
        if (maskUrl) {
          figure.setOcclusion({ occluded: false, clipTop: 0, clipBottom: 0, maskUrl, maskKey: key });
        } else {
          const clipBottom = firstRow === 0 ? 0 : Math.min(92, Math.round((OCC_BASE_Y + (firstRow / OCC_ROWS) * 0.90) * 100));
          const clipTop = lastRow === OCC_ROWS - 1 ? 0 : Math.min(92, Math.round((1 - (OCC_BASE_Y + ((lastRow + 1) / OCC_ROWS) * 0.90)) * 100));
          figure.setOcclusion({ occluded: false, clipTop, clipBottom, maskUrl: '', maskKey: `${clipTop}:${clipBottom}` });
        }
      }
    }

    const freeRing = occRings.find((ring) => !ring.pending);
    if (!freeRing) return;

    root.updateWorldMatrix(true, false);
    occPos.set(0, standRig.position.y, 0);
    root.localToWorld(occPos);
    occView.copy(occPos).applyMatrix4(camera.matrixWorldInverse);
    if (-occView.z <= Math.max(camera.near || 0.05, 0.05)) {
      figure.setOcclusion(null);
      return;
    }
    occDir.subVectors(camera.position, occPos);
    const dist = occDir.length();
    if (dist > 0.001) {
      occDir.divideScalar(dist);
      occPos.addScaledVector(occDir, Math.min(0.035, dist * 0.04));
    }
    occGroup.position.copy(occPos);
    occGroup.quaternion.copy(camera.quaternion);
    occGroup.updateMatrixWorld(true);
    occMvp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    occMvp.multiply(occGroup.matrixWorld);

    renderer.getDrawingBufferSize?.(occBufSize);
    const viewDepth = Math.max(0.1, -occView.z);
    const cellPxX = (CHAR_W / OCC_COLS) * 0.92 * (Math.abs(camera.projectionMatrix.elements[0]) / viewDepth) * (occBufSize.x * 0.5);
    const cellPxY = (OCC_HEIGHT / OCC_ROWS) * 0.92 * (Math.abs(camera.projectionMatrix.elements[5]) / viewDepth) * (occBufSize.y * 0.5);
    const padNdcX = occBufSize.x > 0 && cellPxX < 1.35 ? ((1.35 - cellPxX) / occBufSize.x) : 0;
    const padNdcY = occBufSize.y > 0 && cellPxY < 1.35 ? ((1.35 - cellPxY) / occBufSize.y) : 0;

    const qType = gl.ANY_SAMPLES_PASSED_CONSERVATIVE ?? gl.ANY_SAMPLES_PASSED;
    try {
      gl.useProgram(occProg);
      gl.bindVertexArray(occVao);
      gl.uniformMatrix4fv(occMvpLoc, false, occMvp.elements);
      if (occPadLoc) gl.uniform2f(occPadLoc, padNdcX, padNdcY);
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      for (let i = 0; i < OCC_COUNT; i++) {
        gl.beginQuery(qType, freeRing.queries[i]);
        gl.drawArrays(gl.TRIANGLES, i * 6, 6);
        gl.endQuery(qType);
      }
      freeRing.seq = ++occSeq;
      freeRing.pending = true;
    } finally {
      gl.bindVertexArray(null);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      renderer.resetState();
    }
  }

  function setPose(pose, opts = {}) {
    state = { pose, seat: opts.seat || 0, prop: opts.prop, sleeping: opts.sleeping ?? (pose === 'lie') };
  }

  function update(dt, placement, camDir) {
    const { yaw, moving, moveVec, onStair } = placement;
    time += dt;
    talk *= Math.exp(-dt * 9);
    const lying = state.pose === 'lie';
    const sitting = !moving && state.pose === 'sit';
    const sitBed = !moving && lying;
    const seated = sitting || sitBed;

    const moveLength = moving && moveVec ? Math.hypot(moveVec.x, moveVec.z) : 0;
    const fx = moveLength > 0.0015 ? moveVec.x / moveLength : Math.sin(yaw);
    const fz = moveLength > 0.0015 ? moveVec.z / moveLength : Math.cos(yaw);
    const depth = fx * camDir.x + fz * camDir.z;
    const screenX = fx * camDir.z - fz * camDir.x;
    const sideLimit = moving ? (view === 'side' ? 0.68 : 0.82) : (view === 'side' ? 0.40 : 0.52);
    if (Math.abs(depth) < sideLimit) view = 'side';
    else if (depth < (view === 'back' ? -0.40 : -0.48)) view = 'back';
    else view = 'front';
    if (Math.abs(screenX) > 0.12) mirrorView = screenX < 0;

    frameState = {
      view, mirror: mirrorView, moving, fast: onStair,
      pose: !moving && state.sleeping ? 'sleep' : (sitBed || sitting) ? 'sit' : 'stand',
      talk: talk > 0.025 ? talk : 0, night: sharedLight.uNight.value > 0.6,
    };
    figure.step(dt, frameState);

    const pixels = figure.hasPixels();
    const showProps = packId === 'pinkdevil';
    bookProp.visible = pixels && showProps && !moving && !lying && view === 'front' && state.prop === 'book';
    cupProp.visible = pixels && showProps && !moving && !lying && view === 'front' && state.prop === 'cup';
    bookProp.rotation.z = Math.sin(time * 1.5) * 0.04;
    standRig.visible = pixels;
    standRig.rotation.y = Math.atan2(camDir.x, camDir.z) - yaw;
    standRig.position.y = seated ? Math.max(0.02, state.seat - 0.01) : 0;
    // The sandbox owns mirroring, so the 3D plane always uses the frame as drawn.
    flipNode.position.z = seated ? (view === 'back' ? -0.04 : 0.17) : 0.04;
    flipNode.rotation.x = seated ? -0.10 : -0.11;

    ring.visible = ring2.visible = halo.visible = !lying;
    ringMat.opacity = 0.38 + Math.sin(time * 2.4) * 0.16;
    ring.scale.setScalar(1 + Math.sin(time * 2.4) * 0.055);
    const pulse = (time * (moving ? 0.85 : 0.45)) % 1;
    ring2.scale.setScalar(1 + pulse * 0.72);
    ring2Mat.opacity = (1 - pulse) * (moving ? 0.34 : 0.18);
  }

  function project(camera, rect) {
    root.updateWorldMatrix(true, false);
    const baseY = standRig.position.y;
    root.localToWorld(foot.set(0, baseY, 0));
    // Measure billboard height along the camera's screen-up axis so tilting to top-down view never shrinks the 2D character.
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
    hasCamUp = true;
    top.copy(foot).addScaledVector(camUp, CHAR_H);
    footView.copy(foot).applyMatrix4(camera.matrixWorldInverse);
    topView.copy(top).applyMatrix4(camera.matrixWorldInverse);
    const nearCut = Math.max(camera.near || 0.05, 0.05) + 0.02;
    if (-footView.z <= nearCut || -topView.z <= nearCut) {
      figure.showProjection({ x: 0, top: 0, height: 1, visible: false });
      return;
    }
    top.project(camera);
    foot.project(camera);
    const inDepth = top.z >= -1 && top.z <= 1 && foot.z >= -1 && foot.z <= 1;
    anchor.copy(top).lerp(foot, 0.5);
    const rawHeight = (top.y - foot.y) * rect.height / 2;
    const height = Math.min(rect.height * 2, Math.max(1, rawHeight));
    figure.showProjection({
      x: rect.left + (anchor.x + 1) * rect.width / 2,
      top: rect.top + (1 - top.y) * rect.height / 2,
      height,
      visible: root.visible && inDepth && rawHeight > 0 && Math.abs(anchor.x) < 1.2 && Math.abs(anchor.y) < 1.2 && Math.abs(anchor.z) < 1,
    });
  }

  function headWorld() {
    const baseY = standRig.position.y;
    const h = (state.pose === 'sit' || state.pose === 'lie') ? 0.96 : (CHAR_H + 0.08);
    if (hasCamUp) {
      return root.localToWorld(head.set(0, baseY, 0)).addScaledVector(camUp, h);
    }
    if (state.pose === 'sit' || state.pose === 'lie') head.set(0, state.seat + 0.96, 0);
    else head.set(0, CHAR_H + 0.08, 0);
    return root.localToWorld(head);
  }

  return {
    root, update, setPose, headWorld, project, probeOcclusion, clear: figure.clear,
    isOccluded: figure.isOccluded,
    isPresented: () => root.visible && figure.isPresenting(frameState),
    activate(pack, scheme) { packId = pack.id; figure.activate(pack, scheme); },
    talkPulse(level = 0.8) { talk = Math.max(talk, Math.min(1, level)); },
    doAction: figure.do,
  };
}
