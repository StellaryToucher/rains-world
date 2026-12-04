import { getRuntimeEnv } from './runtime-env.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createPostPipeline } from './post.js';
import { createWorldBackdropController } from '../world-map/backdrop.js';
import { computeSolarPosition, currentClockHour, hourToTod, wrapClockHour } from './solar-clock.js';

const lin = color => new THREE.Color(color);
const TONE_MAPPING = {
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
  agx: THREE.AgXToneMapping,
  none: THREE.NoToneMapping,
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const RENDER_QUALITY_KEY = 'xiaoyu-house.render-quality';
const RENDER_QUALITY_PRESETS = {
  smooth:   { id: 'smooth',   label: '流畅', scale: 0.80, maxDpr: 1.50 },
  standard: { id: 'standard', label: '标准', scale: 1.00, maxDpr: 2.00 },
  ultra:    { id: 'ultra',    label: '超清', scale: 1.35, maxDpr: 2.50 },
};

function readStoredRenderQuality() {
  try {
    const v = window.localStorage?.getItem(RENDER_QUALITY_KEY);
    if (v && Object.hasOwn(RENDER_QUALITY_PRESETS, v)) return v;
  } catch { /* ignore */ }
  return 'standard';
}

function storeRenderQuality(id) {
  try { window.localStorage?.setItem(RENDER_QUALITY_KEY, id); } catch { /* ignore */ }
}

const HOST_LIGHTING_KEY_FIELDS = ['sunC', 'sunI', 'sunP', 'sky', 'ground', 'hemiI', 'bounceC', 'bounceI', 'envI', 'exp', 'night', 'top', 'bot'];
const DEFAULT_HOST_LIGHTING = {
  keys: [
    { sunC: '#ffe4b7', sunI: 1.65, sunP: [-30, 44, 24], sky: '#bce1ff', ground: '#839375', hemiI: 0.85,
      bounceC: '#fdf0d2', bounceI: 0.25, night: 0, exp: 1.04, top: '#82b9e5', bot: '#e2ecec' },
    { sunC: '#ffae78', sunI: 1.08, sunP: [-43, 17, 24], sky: '#f1ac99', ground: '#917983', hemiI: 0.60,
      bounceC: '#f9bc9c', bounceI: 0.24, night: 0.5, exp: 1.04, top: '#696d9d', bot: '#f3b68b' },
    { sunC: '#9dbbff', sunI: 0.48, sunP: [28, 38, -20], sky: '#5274ae', ground: '#334256', hemiI: 0.36,
      bounceC: '#6887c0', bounceI: 0.12, night: 1, top: '#111c39', bot: '#4b5a83' },
  ],
  rainTint: ['#5d728a', '#7c8fa3'],
  bouncePosition: [0, 10, 0],
  shadowBounds: { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 180 },
};

function normalizeHostLighting(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const flatPatch = {};
  for (const field of HOST_LIGHTING_KEY_FIELDS) {
    if (src[field] !== undefined) flatPatch[field] = src[field];
  }
  const srcKeys = Array.isArray(src.keys) && src.keys.length ? src.keys : null;
  const keys = DEFAULT_HOST_LIGHTING.keys.map((fallbackKey, index) => {
    const keyOverride = srcKeys ? srcKeys[Math.min(index, srcKeys.length - 1)] : null;
    const merged = { ...fallbackKey, ...(keyOverride && typeof keyOverride === 'object' ? keyOverride : {}), ...flatPatch };
    if (!Array.isArray(merged.sunP) || merged.sunP.length < 3) merged.sunP = fallbackKey.sunP;
    return merged;
  });
  return {
    ...DEFAULT_HOST_LIGHTING,
    ...src,
    keys,
    rainTint: Array.isArray(src.rainTint) && src.rainTint.length >= 2 ? src.rainTint : DEFAULT_HOST_LIGHTING.rainTint,
    bouncePosition: Array.isArray(src.bouncePosition) && src.bouncePosition.length >= 3 ? src.bouncePosition : DEFAULT_HOST_LIGHTING.bouncePosition,
    shadowBounds: src.shadowBounds && typeof src.shadowBounds === 'object'
      ? { ...DEFAULT_HOST_LIGHTING.shadowBounds, ...src.shadowBounds }
      : DEFAULT_HOST_LIGHTING.shadowBounds,
  };
}

export function createHost({ options, adapter: initial, character, driveCamera, onSelectRoom, onSelectPlot, onSelectProp, onFollowChange, onClock, onClockChange, onDragChange, onDragComplete, onDrawPlotChange, onDrawPlotComplete }) {
  const env = getRuntimeEnv();
  const $ = selector => env.domRoot.querySelector(selector);
  let adapter = initial, attachedAdapter = null, lighting, renderPreset, environment, characterVisible = true, postEnabled = true;
  let renderQuality = readStoredRenderQuality();
  let clockHour = null;
  let clockTimelapse = false;
  let lastSolarSunDir = null;
  const canvas = $('#scene');
  const skyEl = $('#sky');
  const starsEl = $('#stars');
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
    preserveDrawingBuffer: options.shot,
  });
  if (env.embedded) env.own(() => { renderer.dispose(); renderer.forceContextLoss(); });
  function computeEffectiveDpr() {
    const q = RENDER_QUALITY_PRESETS[renderQuality] || RENDER_QUALITY_PRESETS.standard;
    const baseDpr = Math.max(0.5, Number(window.devicePixelRatio) || 1);
    return +Math.max(0.5, Math.min(q.maxDpr, baseDpr * q.scale)).toFixed(3);
  }
  renderer.setPixelRatio(computeEffectiveDpr());
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  let lastRenderStats = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };

  function updateEnvironment() {
    environment?.dispose();
    environment = null;
    scene.environment = null;
    scene.environmentIntensity = lighting.environment?.intensity ?? 1;
    if (!lighting.environment || !hasHDR) return;
    const pmrem = new THREE.PMREMGenerator(renderer);
    try {
      if (lighting.environment.createTexture) {
        const res = lighting.environment.createTexture(renderer, pmrem);
        if (res?.isWebGLRenderTarget) {
          environment = res;
        } else if (res?.isTexture) {
          try { environment = pmrem.fromEquirectangular(res); }
          finally { if (lighting.environment.disposeSource !== false) res.dispose(); }
        }
      } else if (lighting.environment.texture?.isTexture) {
        environment = pmrem.fromEquirectangular(lighting.environment.texture);
      } else if (lighting.environment.createScene) {
        const studio = lighting.environment.createScene();
        try { environment = pmrem.fromScene(studio, 0.04); }
        finally { studio.dispose(); }
      } else {
        environment = gradientEnvironment(pmrem);
      }
      if (environment?.texture) scene.environment = environment.texture;
    } finally {
      pmrem.dispose();
    }
  }

  function gradientEnvironment(pmrem) {
    const { gradient, card } = lighting.environment;
    const envScene = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(20, 24, 16);
    const pos = skyGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const cTop = lin(gradient[0]), cMid = lin(gradient[1]), cBot = lin(gradient[2]), tmpC = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 20;
      if (y >= 0) tmpC.copy(cMid).lerp(cTop, Math.pow(y, 0.65));
      else tmpC.copy(cMid).lerp(cBot, Math.min(1, -y * 1.4));
      cols[i * 3] = tmpC.r; cols[i * 3 + 1] = tmpC.g; cols[i * 3 + 2] = tmpC.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const skyMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    envScene.add(new THREE.Mesh(skyGeo, skyMaterial));
    const warmCard = new THREE.Mesh(
      new THREE.PlaneGeometry(...card.size),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(card.color).multiplyScalar(card.intensity), side: THREE.DoubleSide }),
    );
    warmCard.position.fromArray(card.position);
    warmCard.lookAt(0, 0, 0);
    envScene.add(warmCard);
    try { return pmrem.fromScene(envScene, 0.04); }
    finally {
      skyGeo.dispose();
      skyMaterial.dispose();
      warmCard.geometry.dispose();
      warmCard.material.dispose();
    }
  }

  const camera = new THREE.PerspectiveCamera();
  const HOME = { pos: new THREE.Vector3(), target: new THREE.Vector3() };

  // WebGL2 guarantees renderable RGBA16F when either extension is available.
  const hasHDR = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const post = !options.noPost ? createPostPipeline(renderer, camera, hasHDR) : null;
  const worldBackdrop = createWorldBackdropController({ renderer, scene, hasHDR });
  let baseHideCssSky = false;
  let baseHideStars = false;
  let lastSkyTop = '', lastSkyBot = '', lastSkyStars = '', lastNightUi = null;

  function syncSkyBackdropVisibility() {
    const bd = worldBackdrop.getState();
    const bdVisible = Boolean(bd.active && bd.enabled && !bd.yieldedByScene);
    if (skyEl) skyEl.style.visibility = (baseHideCssSky || bdVisible) ? 'hidden' : '';
    if (starsEl) starsEl.style.visibility = (baseHideStars || bdVisible) ? 'hidden' : '';
  }

  const controls = new OrbitControls(camera, driveCamera ? null : canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 2.4;
  controls.maxDistance = 76;
  controls.minPolarAngle = 0.16;
  controls.maxPolarAngle = 1.40;
  controls.screenSpacePanning = true;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.8;

  const hemi = new THREE.HemisphereLight(0xffffff, 0xdddddd, 0.68);
  scene.add(hemi);

  // 4096×4096 高精度软阴影主光（阴影纹素密度较旧版提升 4 倍以上）
  const sun = new THREE.DirectionalLight(0xffffff, 1.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.00028;
  sun.shadow.normalBias = 0.018;
  sun.shadow.radius = 2.4;
  scene.add(sun, sun.target);

  // 反向漫反射暖补光（模拟木地板与庭院草坪间接反弹 GI）
  const bounce = new THREE.DirectionalLight(0xffdfba, 0.28);
  scene.add(bounce);

  scene.add(character.group);

  let cachedClientW = Math.max(1, canvas.clientWidth || 1);
  let cachedClientH = Math.max(1, canvas.clientHeight || 1);
  function resize() {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    cachedClientW = w;
    cachedClientH = h;
    // 每次 resize 动态同步物理 devicePixelRatio × 画质倍率，彻底解耦浏览器缩放与 3D 清晰度
    renderer.setPixelRatio(computeEffectiveDpr());
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const off = options.embed || w <= 900 || env.stageEl.classList.contains('zen') ? 0 : (w <= 1100 ? 132 : 150);
    if (off) camera.setViewOffset(w, h, off, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    if (post) post.setSize(w, h);
  }
  env.onResize(resize);
  // 监听跨高分屏移动或外部菜单修改浏览器缩放时的 DPR 变动
  let dprMedia = null;
  function watchDevicePixelRatio() {
    if (typeof window.matchMedia !== 'function') return;
    const cur = window.devicePixelRatio || 1;
    dprMedia = window.matchMedia(`(resolution: ${cur}dppx)`);
    const onChange = () => {
      resize();
      watchDevicePixelRatio();
    };
    env.listen(dprMedia, 'change', onChange, { once: true });
  }
  watchDevicePixelRatio();
  resize();

  function getRenderQualityState() {
    const q = RENDER_QUALITY_PRESETS[renderQuality] || RENDER_QUALITY_PRESETS.standard;
    const buf = new THREE.Vector2();
    renderer.getDrawingBufferSize(buf);
    return {
      preset: q.id,
      label: q.label,
      scale: q.scale,
      dpr: renderer.getPixelRatio(),
      bufferWidth: buf.x,
      bufferHeight: buf.y,
    };
  }

  function setRenderQuality(preset) {
    if (Object.hasOwn(RENDER_QUALITY_PRESETS, preset)) {
      renderQuality = preset;
      storeRenderQuality(renderQuality);
      resize();
    }
    return getRenderQualityState();
  }

  const cA = new THREE.Color(), cB = new THREE.Color();
  const tmpSolarVec = new THREE.Vector3();
  function mixHex(a, b, t) { return cA.set(a).lerp(cB.set(b), t).getStyle(); }
  function getClockState() {
    return {
      active: clockHour !== null,
      hour: clockHour !== null ? clockHour : currentClockHour(),
      timelapse: clockTimelapse,
    };
  }
  function setClockHour(nextHour, { keepTimelapse = false } = {}) {
    if (nextHour === null || nextHour === undefined || nextHour === '') {
      clockHour = null;
      clockTimelapse = false;
    } else {
      const n = Number(nextHour);
      if (!Number.isFinite(n)) return getClockState();
      clockHour = Math.max(0, Math.min(24, n));
      if (!keepTimelapse) clockTimelapse = false;
    }
    const st = getClockState();
    onClockChange?.(st);
    return st;
  }
  function setClockTimelapse(on) {
    clockTimelapse = Boolean(on);
    if (clockTimelapse && clockHour === null) {
      clockHour = currentClockHour();
    }
    const st = getClockState();
    onClockChange?.(st);
    return st;
  }
  function applyLighting({ tod, rain, fogColor, fogDensity, exposure }) {
    const useClock = clockHour !== null;
    const effTod = useClock ? hourToTod(clockHour) : tod;
    const i = Math.min(1, Math.floor(effTod)), t = effTod - i;
    const A = lighting.keys[i], B = lighting.keys[Math.min(2, i + 1)];
    const L = (a, b) => a + (b - a) * t;
    sun.color.copy(lin(A.sunC)).lerp(lin(B.sunC), t);
    sun.intensity = L(A.sunI, B.sunI) * (1 - rain * 0.38);
    sun.castShadow = sun.intensity > 0.001 && lighting.sunCastShadow !== false;
    if (useClock) {
      const center = lighting.shadowTarget || [0, 0, 0];
      const sp = computeSolarPosition(clockHour, lighting.keys, center);
      sun.position.set(sp[0], sp[1], sp[2]);
      tmpSolarVec.set(sp[0] - center[0], sp[1] - center[1], sp[2] - center[2]).normalize();
      lastSolarSunDir = [tmpSolarVec.x, tmpSolarVec.y, tmpSolarVec.z];
    } else {
      sun.position.set(L(A.sunP[0], B.sunP[0]), L(A.sunP[1], B.sunP[1]), L(A.sunP[2], B.sunP[2]));
      lastSolarSunDir = null;
    }
    hemi.color.copy(lin(A.sky)).lerp(lin(B.sky), t);
    hemi.groundColor.copy(lin(A.ground)).lerp(lin(B.ground), t);
    hemi.intensity = L(A.hemiI, B.hemiI);
    scene.environmentIntensity = (lighting.environment?.intensity ?? 1) * L(A.envI ?? 1, B.envI ?? 1);
    bounce.color.copy(lin(A.bounceC)).lerp(lin(B.bounceC), t);
    bounce.intensity = L(A.bounceI, B.bounceI) * (1 - rain * 0.2);
    renderer.toneMappingExposure = exposure ?? renderPreset.exposure ?? L(A.exp ?? 1.04, B.exp ?? 1.04);
    if (fogColor !== undefined && scene.fog) scene.fog.color.copy(lin(fogColor));
    if (typeof fogDensity === 'number' && Number.isFinite(fogDensity) && scene.fog?.isFogExp2) scene.fog.density = fogDensity;
    const bd = worldBackdrop.getState();
    const skyHidden = baseHideCssSky || Boolean(bd.active && bd.enabled && !bd.yieldedByScene);
    if (!skyHidden) {
      const root = (env.embedded ? env.stageEl : document.documentElement).style;
      let topC = mixHex(A.top, B.top, t), botC = mixHex(A.bot, B.bot, t);
      if (rain > 0.01) {
        const wetDay = rain * (1 - clamp((effTod - 1.0) / 0.8, 0, 1)) * 0.55;
        topC = mixHex(topC, lighting.rainTint[0], wetDay);
        botC = mixHex(botC, lighting.rainTint[1], wetDay);
      }
      const starsStr = (clamp((effTod - 1.1) / 0.8, 0, 1) * (1 - rain * 0.75)).toFixed(3);
      if (lastSkyTop !== topC) { root.setProperty('--sky-top', topC); lastSkyTop = topC; }
      if (lastSkyBot !== botC) { root.setProperty('--sky-bot', botC); lastSkyBot = botC; }
      if (lastSkyStars !== starsStr) { root.setProperty('--stars', starsStr); lastSkyStars = starsStr; }
    }
    const isNightUi = effTod > 1.35;
    if (lastNightUi !== isNightUi) {
      env.stageEl.classList.toggle('night', isNightUi);
      lastNightUi = isNightUi;
    }

    const nightAmt = Math.max(L(A.night, B.night), rain * 0.34);
    character.syncLighting(sun.position, sun.color, nightAmt);
    return { nightAmt, effTod };
  }

  let camTween = null;
  let followMode = options.follow;
  let followZoom = 1;
  let selected = null;

  function syncFollow() {
    if (!followMode) return;
    adapter.prepareFollow?.();
    selected = null;
    camTween = null;
  }

  function setFollow(on) {
    followMode = !!on;
    if (followMode) syncFollow();
    else followZoom = 1;
    onFollowChange(followMode);
  }

  function tweenCamera(toT, toP, dur = 1.1) {
    camTween = { t: 0, dur, fromT: controls.target.clone(), toT: toT.clone(), fromP: camera.position.clone(), toP: toP.clone() };
    if (options.shot) { controls.target.copy(toT); camera.position.copy(toP); camTween = null; }
  }

  function focusHint(hint) {
    if (!hint?.target) return;
    const target = new THREE.Vector3().fromArray(hint.target);
    const dir = camera.position.clone().sub(controls.target).normalize();
    dir.y = hint.elevation ?? Math.max(dir.y, hint.minElevation ?? -1);
    dir.normalize();
    tweenCamera(target, target.clone().add(dir.multiplyScalar(hint.distance ?? 18)));
  }

  function focusRoom(id) {
    const hint = adapter.getRoomFocusHint?.(id);
    if (hint) focusHint(hint);
  }

  let rooms = new Map(), labels = [];
  const labelsEl = $('#labels');
  const bubble = $('#bubble');
  const needle = $('#needle');
  function makeLabel(room) {
    const el = document.createElement('div');
    el.className = 'label';
    el.append(document.createElement('b'), document.createElement('small'));
    el.querySelector('b').textContent = room.name;
    el.querySelector('small').textContent = Number.isFinite(room.area) ? `${room.area.toFixed(1)}㎡` : '';
    el.onclick = () => onSelectRoom(room.id);
    labelsEl.append(el);
    return { id: room.id, el };
  }

  const v3 = new THREE.Vector3();
  const projOut = { x: 0, y: 0, ok: false };
  function project(position, out = projOut) {
    v3.fromArray(position).project(camera);
    out.x = (v3.x * 0.5 + 0.5) * cachedClientW;
    out.y = (-v3.y * 0.5 + 0.5) * cachedClientH;
    out.ok = v3.z > -1 && v3.z < 1;
    return out;
  }

  const ray = new THREE.Raycaster();
  const mouse = new THREE.Vector2(9, 9);
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const dragHit = new THREE.Vector3();
  let hovered = null, downAt = null, downButton = -1, mouseDirty = false;
  let dragMode = false, activeDrag = null;
  let drawPlotMode = false, drawPlotShape = 'rect', activeDraw = null;
  const tip = $('#tooltip');
  let tipTitleEl = null, tipSubEl = null;
  let lastTipClientX = 0, lastTipClientY = 0, hasTipPointer = false;
  function positionTooltip(clientX = lastTipClientX, clientY = lastTipClientY) {
    lastTipClientX = clientX;
    lastTipClientY = clientY;
    hasTipPointer = true;
    const origin = env.stageOrigin();
    const { width: vw, height: vh } = env.viewportSize();
    const pad = 8;
    const tw = tip.offsetWidth || 160;
    const th = tip.offsetHeight || 42;
    let x = clientX - origin.left + 14;
    let y = clientY - origin.top + 14;
    if (x + tw + pad > vw) x = clientX - origin.left - tw - 12;
    if (y + th + pad > vh) y = clientY - origin.top - th - 12;
    x = clamp(x, pad, Math.max(pad, vw - tw - pad));
    y = clamp(y, pad, Math.max(pad, vh - th - pad));
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  function setTooltipContent(title, sub) {
    if (!tipTitleEl || !tipSubEl || !tipTitleEl.isConnected) {
      tip.textContent = '';
      tipTitleEl = document.createElement('b');
      tipSubEl = document.createElement('span');
      tip.append(tipTitleEl, tipSubEl);
    }
    if (tipTitleEl.textContent !== title) tipTitleEl.textContent = title;
    if (tipSubEl.textContent !== sub) tipSubEl.textContent = sub;
    if (hasTipPointer) positionTooltip();
  }

  function setMouseFromEvent(e) {
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  function setDrawPlotMode(on, shape) {
    if (typeof shape === 'string' && shape) drawPlotShape = shape;
    const next = Boolean(on) && typeof adapter.beginDrawPlot === 'function';
    if (activeDraw) {
      adapter.cancelDrawPlot?.();
      activeDraw = null;
      controls.enabled = true;
    }
    drawPlotMode = next;
    if (drawPlotMode && !dragMode && typeof adapter.beginDrag === 'function') {
      dragMode = true;
      adapter.setDragMode?.(true);
      onDragChange?.(true);
    }
    canvas.style.cursor = drawPlotMode ? 'crosshair' : (dragMode ? 'grab' : '');
    if (drawPlotMode) tip.classList.remove('show');
    onDrawPlotChange?.({ active: drawPlotMode, shape: drawPlotShape });
    return { active: drawPlotMode, shape: drawPlotShape };
  }

  function setDragMode(on) {
    const next = Boolean(on) && typeof adapter.beginDrag === 'function';
    if (!next && drawPlotMode) setDrawPlotMode(false);
    if (activeDrag) {
      adapter.endDrag?.(activeDrag.target || activeDrag.id, { noSnap: false });
      activeDrag = null;
      controls.enabled = true;
    }
    dragMode = next;
    adapter.setDragMode?.(dragMode);
    if (!dragMode && !drawPlotMode) canvas.style.cursor = '';
    onDragChange?.(dragMode);
  }

  // 在捕获阶段拦截：圈地模式下左键拖拽直接绘制任意尺寸/形状地块；拖动模式下点中摆件/建筑/空位直拖，空白处仍可自由旋转镜头！
  canvas.addEventListener('pointerdown', (e) => {
    if (typeof canvas.focus === 'function' && env.activeElement !== canvas) {
      canvas.focus({ preventScroll: true });
    }
    setMouseFromEvent(e);
    if (drawPlotMode && e.button === 0 && typeof adapter.beginDrawPlot === 'function') {
      ray.setFromCamera(mouse, camera);
      const py = adapter.getDrawPlaneY?.() ?? 0.28;
      dragPlane.constant = -py;
      if (ray.ray.intersectPlane(dragPlane, dragHit)) {
        const ctx = adapter.beginDrawPlot(dragHit.x, dragHit.z, drawPlotShape);
        if (ctx) {
          activeDraw = { planeY: ctx.planeY ?? py, pointerId: e.pointerId };
          camTween = null;
          setFollow(false);
          controls.enabled = false;
          tip.classList.remove('show');
          canvas.style.cursor = 'crosshair';
          try { canvas.setPointerCapture(e.pointerId); } catch {}
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
      }
    }
    if (dragMode && e.button === 0 && typeof adapter.beginDrag === 'function') {
      ray.setFromCamera(mouse, camera);
      const rayPayload = { origin: ray.ray.origin.toArray(), direction: ray.ray.direction.toArray() };
      let target = adapter.pickDragTarget?.(rayPayload) ?? null;
      if (!target) {
        const hitId = adapter.pick?.(rayPayload) ?? null;
        if (hitId) target = { kind: 'scene', id: hitId };
      }
      if (target) {
        const hintY = target.kind === 'scene'
          ? ((adapter.getRoomFocusHint?.(target.id)?.target?.[1] ?? 1.5) - 1.5)
          : target.kind === 'plot'
            ? ((adapter.getPlotFocusHint?.(target.id)?.target?.[1] ?? 1.28) - 1.0)
            : ((adapter.getPropFocusHint?.(target.id)?.target?.[1] ?? 1.24) - 1.0);
        dragPlane.constant = -hintY;
        const hitOk = ray.ray.intersectPlane(dragPlane, dragHit);
        const ctx = adapter.beginDrag(target, hitOk ? dragHit.x : undefined, hitOk ? dragHit.z : undefined);
        if (ctx) {
          activeDrag = { ...ctx, target, pointerId: e.pointerId };
          dragPlane.constant = -ctx.planeY;
          if (ray.ray.intersectPlane(dragPlane, dragHit) && Array.isArray(ctx.pos)) {
            activeDrag.offX = dragHit.x - ctx.pos[0];
            activeDrag.offZ = dragHit.z - ctx.pos[1];
          }
          camTween = null;
          setFollow(false);
          controls.enabled = false;
          tip.classList.remove('show');
          canvas.style.cursor = 'grabbing';
          try { canvas.setPointerCapture(e.pointerId); } catch {}
          if (target.kind === 'scene') onSelectRoom(target.id, { noFocus: true });
          else if (target.kind === 'plot') onSelectPlot?.(target.id, { noFocus: true });
          else if (target.kind === 'prop') onSelectProp?.(target.id, { noFocus: true });
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
      }
    }
    downAt = [e.clientX, e.clientY];
    downButton = e.button;
    camTween = null;
  }, { capture: true });

  canvas.addEventListener('pointermove', (e) => {
    setMouseFromEvent(e);
    if (activeDraw) {
      ray.setFromCamera(mouse, camera);
      dragPlane.constant = -activeDraw.planeY;
      if (ray.ray.intersectPlane(dragPlane, dragHit)) {
        adapter.moveDrawPlot?.(dragHit.x, dragHit.z);
      }
      e.preventDefault();
      return;
    }
    if (activeDrag) {
      ray.setFromCamera(mouse, camera);
      dragPlane.constant = -activeDrag.planeY;
      if (ray.ray.intersectPlane(dragPlane, dragHit)) {
        adapter.moveDrag?.(activeDrag.target || activeDrag.id, dragHit.x - activeDrag.offX, dragHit.z - activeDrag.offZ, { noSnap: e.shiftKey });
      }
      e.preventDefault();
      return;
    }
    positionTooltip(e.clientX, e.clientY);
    mouseDirty = true;
    if (downAt && followMode && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) setFollow(false);
  });

  function finishActiveDraw(cancelled = false) {
    if (!activeDraw) return;
    const finished = activeDraw;
    activeDraw = null;
    controls.enabled = true;
    try { canvas.releasePointerCapture(finished.pointerId); } catch {}
    if (cancelled) {
      adapter.cancelDrawPlot?.();
      canvas.style.cursor = drawPlotMode ? 'crosshair' : (dragMode ? 'grab' : '');
      return;
    }
    const res = adapter.endDrawPlot?.();
    if (res?.created) {
      setDrawPlotMode(false);
      refreshRooms();
      onDrawPlotComplete?.(res);
    } else {
      canvas.style.cursor = drawPlotMode ? 'crosshair' : (dragMode ? 'grab' : '');
    }
  }

  function finishActiveDrag(e) {
    if (!activeDrag) return;
    const finished = activeDrag;
    activeDrag = null;
    controls.enabled = true;
    canvas.style.cursor = dragMode ? 'grab' : '';
    try { canvas.releasePointerCapture(finished.pointerId); } catch {}
    const res = adapter.endDrag?.(finished.target || finished.id, { noSnap: Boolean(e?.shiftKey) });
    refreshRooms();
    onDragComplete?.(res || finished.target || { kind: 'scene', id: finished.id });
  }

  canvas.addEventListener('pointerleave', () => { if (!activeDrag && !activeDraw) { mouse.set(9, 9); mouseDirty = true; } });
  // Retain the zoom OrbitControls applies between the capture and bubble listeners.
  let distanceBeforeWheel = 0;
  canvas.addEventListener('wheel', () => {
    distanceBeforeWheel = followMode ? controls.getDistance() : 0;
  }, { capture: true, passive: true });
  canvas.addEventListener('wheel', () => {
    if (followMode && distanceBeforeWheel > 0) followZoom *= controls.getDistance() / distanceBeforeWheel;
  }, { passive: true });
  canvas.addEventListener('pointerup', (e) => {
    if (activeDraw) { finishActiveDraw(false); downAt = null; downButton = -1; return; }
    if (activeDrag) { finishActiveDrag(e); downAt = null; downButton = -1; return; }
    if (downAt && downButton === 0 && e.button === 0 && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 5 && hovered) onSelectRoom(hovered);
    downAt = null;
    downButton = -1;
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (activeDraw) finishActiveDraw(true);
    finishActiveDrag(e);
    downAt = null;
    downButton = -1;
  });
  function updateHover() {
    if (activeDrag || activeDraw || drawPlotMode || !mouseDirty) return;
    mouseDirty = false;
    ray.setFromCamera(mouse, camera);
    const rayPayload = { origin: ray.ray.origin.toArray(), direction: ray.ray.direction.toArray() };
    if (dragMode && typeof adapter.pickDragTarget === 'function') {
      const target = adapter.pickDragTarget(rayPayload);
      if (target) {
        hovered = target.kind === 'scene' ? target.id : null;
        if (target.kind === 'scene') {
          const room = rooms.get(target.id);
          setTooltipContent(room?.name || target.id, '按住拖动移位（按住 Shift 自由微移）');
        } else if (target.kind === 'plot') {
          const pl = adapter.getPlotsState?.().find(p => p.id === target.id);
          setTooltipContent(pl ? `预留位 ${pl.id} (${pl.width}×${pl.depth}m)` : `预留位 ${target.id}`, '按住拖动移位 · 点击调整大小与朝向');
        } else {
          const pr = adapter.getPropsState?.().find(p => p.uid === target.id);
          setTooltipContent(pr?.label || '街景摆件', '按住拖动移位 · 点击旋转/缩放/高度微调');
        }
        tip.classList.add('show');
        canvas.style.cursor = 'grab';
        return;
      }
      hovered = null;
      tip.classList.remove('show');
      canvas.style.cursor = '';
      return;
    }
    hovered = adapter.pick?.(rayPayload) ?? null;
    const room = rooms.get(hovered);
    if (room) {
      setTooltipContent(room.name, [room.en, Number.isFinite(room.area) ? `${room.area.toFixed(1)}㎡` : ''].filter(Boolean).join(' · '));
      tip.classList.add('show');
      canvas.style.cursor = 'pointer';
    } else {
      tip.classList.remove('show');
      canvas.style.cursor = '';
    }
  }

  let lastBubbleOp = '', lastBubbleTf = '', lastNeedleTf = '';
  function updateProjection(placement) {
    const presence = adapter.getPresence();
    for (const item of labels) {
      const { id, el } = item;
      const anchor = adapter.getRoomLabel?.(id);
      if (!anchor) continue;
      const s = project(anchor.position);
      const here = id === presence.room;
      const visible = s.ok && anchor.visible;
      const nextOp = visible ? (here ? '1' : '0.88') : '0';
      const nextPe = visible ? 'auto' : 'none';
      const nextHere = Boolean(here && presence.arrived);
      if (item.op !== nextOp) { el.style.opacity = nextOp; item.op = nextOp; }
      if (item.pe !== nextPe) { el.style.pointerEvents = nextPe; item.pe = nextPe; }
      if (visible) {
        const tx = Math.round(s.x * 2) * 0.5;
        const ty = Math.round(s.y * 2) * 0.5;
        if (item.tx !== tx || item.ty !== ty) {
          el.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px)`;
          item.tx = tx;
          item.ty = ty;
        }
      }
      if (item.here !== nextHere) { el.classList.toggle('here', nextHere); item.here = nextHere; }
    }

    const bubbleAllowed = placement.visible
      && (adapter.isBubbleVisible?.(placement.floor) ?? true)
      && !character?.isOccluded?.();
    if (bubbleAllowed) {
      const s = project(character.headPosition());
      const inView = s.ok && s.x > -80 && s.x < cachedClientW + 80 && s.y > -40 && s.y < cachedClientH + 100;
      const nextOp = inView ? '1' : '0';
      if (lastBubbleOp !== nextOp) { bubble.style.opacity = nextOp; lastBubbleOp = nextOp; }
      if (inView && !bubble.classList.contains('empty')) {
        const bh = bubble.offsetHeight || 34;
        const bw = bubble.offsetWidth || 0;
        const minX = bw ? bw * 0.5 + 10 : 10;
        const maxX = Math.max(minX, cachedClientW - minX);
        const bx = clamp(s.x, minX, maxX);
        const by = clamp(s.y - 6, bh + 14, Math.max(bh + 14, cachedClientH - 12));
        const tf = `translate(-50%, -100%) translate(${(Math.round(bx * 2) * 0.5)}px, ${(Math.round(by * 2) * 0.5)}px)`;
        if (lastBubbleTf !== tf) { bubble.style.transform = tf; lastBubbleTf = tf; }
      }
    } else if (lastBubbleOp !== '0') {
      bubble.style.opacity = '0';
      lastBubbleOp = '0';
    }

    const azDeg = Math.round(controls.getAzimuthalAngle() * 572.9578) * 0.1;
    const nextNeedle = `rotate(${azDeg}deg)`;
    if (lastNeedleTf !== nextNeedle) { needle.style.transform = nextNeedle; lastNeedleTf = nextNeedle; }
  }

  let introTime = options.noIntro ? 99 : 0;
  let build = options.noIntro ? 1 : 0;
  let frame = 0;
  let lastNight = 0;
  const DEFAULT_MOTION = {
    lighting: { tod: 0.4, rain: 0 },
    placement: { position: [0, 0, 0], yaw: 0, moving: false, floor: 1, visible: false },
  };
  let lastGoodMotion = {
    lighting: { ...DEFAULT_MOTION.lighting },
    placement: { ...DEFAULT_MOTION.placement, position: [...DEFAULT_MOTION.placement.position] },
  };
  let adapterFaultShown = '';
  let adapterErrorBanner = null;

  function clearAdapterFault() {
    adapterFaultShown = '';
    adapterErrorBanner?.remove();
    adapterErrorBanner = null;
    lastGoodMotion = {
      lighting: { ...DEFAULT_MOTION.lighting },
      placement: { ...DEFAULT_MOTION.placement, position: [...DEFAULT_MOTION.placement.position] },
    };
  }

  function reportAdapterFault(reason) {
    const text = String(reason || '未知脚本错误');
    if (adapterFaultShown === text) return;
    adapterFaultShown = text;
    console.error('[house] adapter runtime error:', text);
    if (options.shot) return;
    const mountRoot = env.embedded ? env.domRoot : env.stageEl;
    if (!mountRoot?.append) return;
    adapterErrorBanner?.remove();
    const banner = document.createElement('div');
    banner.setAttribute('role', 'alert');
    banner.style.cssText = `position:${env.embedded ? 'absolute' : 'fixed'};left:50%;bottom:64px;transform:translateX(-50%);z-index:30;max-width:min(92%,560px);padding:10px 14px;border-radius:10px;background:rgba(28,18,18,0.92);color:#ffd6cc;border:1px solid rgba(255,138,112,0.5);font:13px/1.5 system-ui,sans-serif;display:flex;align-items:center;gap:10px;box-shadow:0 8px 24px rgba(0,0,0,0.35);pointer-events:auto;`;
    const msg = document.createElement('span');
    msg.textContent = `当前自定义脚本运行异常：${text}（已启用安全画面保底，可截图发给创作者或 Agent 修复）`;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭';
    close.style.cssText = 'flex:none;padding:3px 9px;border-radius:6px;border:1px solid rgba(255,214,204,0.35);background:transparent;color:inherit;cursor:pointer;font-size:12px;';
    close.addEventListener('click', () => {
      banner.remove();
      if (adapterErrorBanner === banner) adapterErrorBanner = null;
    });
    banner.append(msg, close);
    mountRoot.append(banner);
    adapterErrorBanner = banner;
  }

  function detachCurrent() {
    if (!attachedAdapter) return;
    const prev = attachedAdapter;
    attachedAdapter = null;
    try { prev.onDetach?.(); } catch (err) { console.warn('[house] adapter onDetach error:', err); }
  }

  function refreshRooms() {
    if (driveCamera) return;
    labelsEl.replaceChildren();
    rooms = new Map((adapter.getRooms?.() ?? []).map(room => [room.id, room]));
    labels = [...rooms.values()].filter(room => !room.minor && adapter.getRoomLabel?.(room.id)).map(makeLabel);
  }

  function setViewTarget(next, first = false, { sceneKey = '', worldContext = null } = {}) {
    clearAdapterFault();
    detachCurrent();
    scene.remove(adapter.group);
    adapter = next;
    const view = adapter.descriptor?.camera ?? {};
    const viewPos = Array.isArray(view.position) && view.position.length >= 3 ? view.position : [12, 10, 14];
    const viewTarget = Array.isArray(view.target) && view.target.length >= 3 ? view.target : [0, 0, 0];
    lighting = normalizeHostLighting(adapter.descriptor?.lighting);
    renderPreset = adapter.renderPreset ?? adapter.descriptor?.renderPreset ?? {};
    const tone = renderPreset.toneMapping;
    renderer.toneMapping = typeof tone === 'number' ? tone
      : Object.hasOwn(TONE_MAPPING, tone) ? TONE_MAPPING[tone] : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = renderPreset.exposure ?? lighting.keys[0].exp ?? 1.04;
    const postCfg = renderPreset.post ?? {};
    postEnabled = postCfg.enabled !== false;
    post?.setConfig(postCfg);
    const fog = renderPreset.fog;
    scene.fog = fog
      ? (fog.isFog || fog.isFogExp2 ? fog
        : fog.type === 'exp2' ? new THREE.FogExp2(fog.color ?? '#0b1721', fog.density ?? 0.02)
        : new THREE.Fog(fog.color ?? '#0b1721', fog.near ?? 20, fog.far ?? 120))
      : null;
    const bg = renderPreset.background;
    scene.background = bg == null ? null
      : (typeof bg === 'string' || typeof bg === 'number') ? new THREE.Color(bg) : bg;
    baseHideCssSky = Boolean(renderPreset.hideCssSky ?? lighting.hideCssSky ?? (scene.background != null));
    baseHideStars = Boolean(renderPreset.hideStars ?? lighting.hideStars);
    updateEnvironment();
    camera.fov = view.fov ?? 38;
    camera.near = view.near ?? 0.1;
    camera.far = view.far ?? 180;
    const cc = view.controls ?? renderPreset.controls ?? {};
    controls.minDistance = cc.minDistance ?? 2.4;
    controls.maxDistance = cc.maxDistance ?? 76;
    controls.minPolarAngle = cc.minPolarAngle ?? 0.16;
    controls.maxPolarAngle = cc.maxPolarAngle ?? 1.40;
    controls.enablePan = cc.enablePan ?? true;
    controls.rotateSpeed = cc.rotateSpeed ?? 0.7;
    controls.zoomSpeed = cc.zoomSpeed ?? 0.8;
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    HOME.pos.fromArray(viewPos);
    HOME.target.fromArray(viewTarget);
    camera.position.copy(HOME.pos).multiplyScalar(first && !options.noIntro ? 1.52 : 1);
    controls.target.copy(HOME.target);
    controls.update();
    camera.updateProjectionMatrix();
    const shadow = sun.shadow.camera;
    Object.assign(shadow, lighting.shadowBounds);
    shadow.updateProjectionMatrix();
    sun.shadow.bias = lighting.shadowBias ?? -0.00028;
    sun.shadow.normalBias = lighting.shadowNormalBias ?? 0.018;
    sun.shadow.radius = lighting.shadowRadius ?? 2.4;
    if (Array.isArray(lighting.shadowTarget) && lighting.shadowTarget.length >= 3) sun.target.position.fromArray(lighting.shadowTarget);
    else sun.target.position.set(0, 0, 0);
    bounce.position.fromArray(lighting.bouncePosition);
    scene.add(adapter.group);
    attachedAdapter = adapter;
    try {
      adapter.onAttach?.({ renderer, scene, camera, controls, post, isFirstPerson: Boolean(driveCamera) });
      if (driveCamera) {
        adapter.setView?.('stack');
        adapter.setWalls?.('full');
        adapter.setRoof?.('full');
      }
    } catch (err) {
      reportAdapterFault(err?.message || err);
    }
    worldBackdrop.applyForScene({ adapter, sceneKey, worldContext, cameraFar: camera.far });
    syncSkyBackdropVisibility();
    setDrawPlotMode(false);
    setDragMode(false);
    refreshRooms();
    camTween = selected = hovered = downAt = null;
    downButton = -1;
    tip.classList.remove('show');
    canvas.style.cursor = '';
    introTime = first && !options.noIntro ? 0 : 99;
    build = first && !options.noIntro ? 0 : 1;
    frame = 0;
    if (followMode && !first) adapter.prepareFollow?.();
  }
  setViewTarget(initial, true);

  function updateCamera(dt) {
    if (driveCamera) {
      driveCamera(camera, dt);
      camera.getWorldDirection(controls.target).add(camera.position);
      return;
    }
    if (camTween) {
      camTween.t += dt / camTween.dur;
      const e = ease(clamp(camTween.t, 0, 1));
      controls.target.lerpVectors(camTween.fromT, camTween.toT, e);
      camera.position.lerpVectors(camTween.fromP, camTween.toP, e);
      if (camTween.t >= 1) camTween = null;
    } else if (followMode) {
      const hint = adapter.getFollowCameraHint?.(frame);
      if (hint) {
        const target = new THREE.Vector3().fromArray(hint.target);
        const offset = new THREE.Vector3().fromArray(hint.position).sub(target);
        const distance = offset.length();
        if (distance > 0) followZoom = clamp(followZoom, controls.minDistance / distance, controls.maxDistance / distance);
        const position = offset.multiplyScalar(followZoom).add(target);
        if (options.shot && frame <= 3) {
          controls.target.copy(target);
          camera.position.copy(position);
        } else {
          const k = 1 - Math.exp(-dt * 2.8);
          controls.target.lerp(target, k);
          camera.position.lerp(position, k);
        }
      }
    } else if (introTime < 99) {
      camera.position.lerp(HOME.pos, 1 - Math.exp(-dt * 1.4));
    }
    controls.update();
  }

  function step(dt) {
    frame++;
    if (introTime < 99) {
      introTime += dt;
      build = ease(clamp((introTime - 0.25) / 1.6, 0, 1));
      if (introTime > 4) introTime = 99;
    }
    if (clockTimelapse) {
      if (clockHour === null) clockHour = currentClockHour();
      clockHour = wrapClockHour(clockHour + dt * 1.35);
      if (frame % 3 === 0) onClockChange?.(getClockState());
    }
    let motion = null;
    try {
      const rawMotion = adapter.advance({ dt, frame, introTime, introActive: introTime < 99, build });
      const pos = rawMotion?.placement?.position;
      if (!rawMotion || !rawMotion.placement || !Array.isArray(pos) || pos.length < 3 || !pos.every(Number.isFinite)) {
        throw new Error('advance() 未返回有效的 { lighting, placement } 对象（请检查是否遗漏 return）');
      }
      motion = {
        ...rawMotion,
        lighting: rawMotion.lighting ? { ...rawMotion.lighting } : { ...lastGoodMotion.lighting },
        placement: { ...rawMotion.placement, position: [pos[0], pos[1], pos[2]] },
      };
      lastGoodMotion = {
        lighting: { ...motion.lighting },
        placement: { ...motion.placement, position: [...motion.placement.position] },
      };
    } catch (err) {
      reportAdapterFault(err instanceof Error ? err.message : String(err));
      motion = {
        lighting: { ...lastGoodMotion.lighting },
        placement: { ...lastGoodMotion.placement, position: [...lastGoodMotion.placement.position] },
      };
    }
    motion.placement.visible = driveCamera ? characterVisible : (motion.placement.visible && characterVisible);
    const lightRes = applyLighting(motion.lighting);
    lastNight = lightRes.nightAmt;
    updateCamera(dt);
    camera.updateMatrixWorld();
    const { position } = motion.placement;
    const cx = camera.position.x - position[0], cz = camera.position.z - position[2];
    const distance = Math.hypot(cx, cz) || 1;
    character.update(dt, motion.placement, { x: cx / distance, z: cz / distance }, camera, canvas);
    const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z;
    const length = Math.hypot(dx, dz) || 1;
    const camDir = { x: dx / length, z: dz / length };

    try {
      adapter.update({
        dt, night: lastNight, camDir, followMode, hovered, selected, motion,
        solarHour: clockHour, solarTod: clockHour !== null ? lightRes.effTod : null, solarSunDir: lastSolarSunDir,
      });
    } catch (err) {
      reportAdapterFault(err instanceof Error ? err.message : String(err));
    }
    worldBackdrop.update(dt, { night: lastNight, rain: motion.lighting?.rain ?? 0, cameraPos: camera.position });
    if (!driveCamera) {
      if (frame % 2 === 0) updateHover();
      updateProjection(motion.placement);
    }
    if (frame % 30 === 1) onClock(new Date());
  }

  let lastTick;
  function tick(now) {
    renderer.info.reset();
    step(lastTick === undefined ? 0 : Math.min(0.05, (now - lastTick) / 1000));
    lastTick = now;
    const probeOcclusion = () => character.probeOcclusion?.(renderer, camera);
    if (post && postEnabled) post.render(scene, lastNight, probeOcclusion);
    else {
      renderer.render(scene, camera);
      probeOcclusion();
    }
    lastRenderStats = {
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
    };
    env.frame(tick);
  }

  {
    const st = $('#stars');
    for (let i = 0; i < 150; i++) {
      const s = document.createElement('i');
      s.style.left = Math.random() * 100 + '%';
      s.style.top = Math.random() * 70 + '%';
      s.style.animationDelay = (Math.random() * 4).toFixed(2) + 's';
      s.style.transform = `scale(${(0.4 + Math.random() * 0.9).toFixed(2)})`;
      st.append(s);
    }
  }

  function start() {
    env.frame(tick);
    if (options.shot) {
      setTimeout(() => console.log('[shot]', JSON.stringify({
        frame,
        cam: camera.position.toArray().map(v => +v.toFixed(2)),
        tgt: controls.target.toArray().map(v => +v.toFixed(2)),
        tween: !!camTween,
      })), 4000);
    }
  }

  if (env.embedded) env.own(() => {
    clearAdapterFault();
    detachCurrent();
    controls.dispose();
    worldBackdrop.dispose();
    post?.dispose?.();
    environment?.dispose();
    sun.shadow.dispose();
  });

  return {
    start, step, resize, focusRoom, focusHint, setFollow, syncFollow, isFollow: () => followMode, setViewTarget, detachCurrent, refreshRooms,
    setDragMode, isDragMode: () => dragMode,
    setDrawPlotMode, getDrawPlotState: () => ({ active: drawPlotMode, shape: drawPlotShape }),
    setCharacterVisible: visible => { characterVisible = visible; },
    captureWorldBackdrop: sceneKey => worldBackdrop.captureFromWorldMap({
      sceneKey, mapAdapter: adapter, characterGroup: character.group, currentNight: lastNight,
    }),
    refreshWorldBackdrop: (sceneKey, worldContext) => {
      worldBackdrop.applyForScene({ adapter, sceneKey, worldContext, cameraFar: camera.far });
      syncSkyBackdropVisibility();
    },
    setWorldBackdropEnabled: on => {
      const st = worldBackdrop.setEnabled(on);
      syncSkyBackdropVisibility();
      return st;
    },
    setWorldBackdropBlur: preset => worldBackdrop.setBlurPreset(preset),
    getWorldBackdropState: () => worldBackdrop.getState(),
    setRenderQuality,
    getRenderQualityState,
    setClockHour,
    setClockTimelapse,
    getClockState,
    getRenderStats: () => ({ ...lastRenderStats }),
    toggleFollow: () => setFollow(!followMode),
    selectRoom: id => { selected = id; },
    resetCamera: () => tweenCamera(HOME.target, HOME.pos),
  };
}
