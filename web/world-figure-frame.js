import * as kit from '/web/kit/body.js';

const W = 768, H = 1024, FLOOR = 986;
const root = document.getElementById('root');
const output = new OffscreenCanvas(W, H);
const ctx = output.getContext('2d');
const NS = 'http://www.w3.org/2000/svg';
const SKIP = new Set(['defs', 'title', 'desc', 'style', 'mask', 'clippath', 'filter', 'lineargradient', 'radialgradient']);
let body, port, generation, pack;
let dead = false, stepping = false, pendingScheme, appliedScheme;
let currentPose, walking = false, actionUntil = 0, scale = 2.66;
let pointerActive = false, offsetX = 0, lastFrame = 0;
let firstPixels = false;
const alphaProbe = new OffscreenCanvas(24, 32).getContext('2d', { willReadFrequently: true });
let schemeQueue = Promise.resolve();

function send(data, transfer = []) {
  if (!dead) port?.postMessage({ ...data, generation }, transfer);
}

function fail(error) {
  send({ type: 'error', message: String(error?.message || error).slice(0, 300) });
  dispose();
}

function dispose() {
  if (dead) return;
  dead = true;
  try { body?.dispose?.(); }
  finally {
    root.replaceChildren();
    port?.close();
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('贴图加载失败 ' + url));
    image.src = String(url);
  });
}

function picks(scheme) {
  const preset = pack.presets.find((p) => p.id === scheme);
  const parts = scheme?.split('-') ?? [];
  return preset?.pick ?? Object.fromEntries(pack.axes.map((axis, i) => [
    axis.id, axis.options.find((o) => o.id === parts[i])?.id ?? axis.options[0].id,
  ]));
}

function setScheme(scheme) {
  pendingScheme = scheme;
  schemeQueue = schemeQueue.then(async () => {
    if (dead || pendingScheme !== scheme) return;
    if (pack.id === 'coo') body.set?.({ skin: picks(scheme) });
    else if (body.setScheme) await body.setScheme(scheme, { fade: 0.25 });
    else body.set?.({ skin: { ...picks(scheme), scheme } });
    appliedScheme = scheme;
  }).catch(fail);
}

async function mount(p, scheme) {
  pack = p;
  if (pack.id === 'coo') scale = 1.88;
  const base = new URL(pack.baseUrl, location.href);
  const asset = (path) => new URL(path, base);
  const entry = asset(pack.entry);
  entry.searchParams.set('r', String(pack.revision));
  const [module, model] = await Promise.all([
    import(entry.href),
    pack.model ? fetch(asset(pack.model)).then((response) => {
      if (!response.ok) throw new Error('模型清单读取失败 ' + response.status);
      return response.json();
    }) : undefined,
  ]);
  const make = module[pack.export];
  if (typeof make !== 'function') throw new Error('缺少形象包导出 ' + pack.export);
  const mounted = await make(base, {
    model, scheme, kit, loadImage, asset, preview: true, previewSize: 1024,
    host: {
      root, bounds: () => ({ W, H, floorY: FLOOR, S: scale }),
      emit() {}, sound() {},
      start: { x: W / 2, facing: 1, enter: false, ...(pack.id === 'coo' ? { skin: picks(scheme) } : {}) },
    },
  });
  if (dead) { mounted?.dispose?.(); return; }
  body = mounted;
  appliedScheme = scheme;
  if (['step', 'layout', 'do'].some((key) => typeof body?.[key] !== 'function')) {
    throw new Error('形象包需提供 step、layout 和 do');
  }
  body.set?.({ roam: { enabled: false }, still: true });
  send({ type: 'ready', viewControl: typeof body.setViewDirection === 'function' });
}

function poseAndMotion(state) {
  const { moving, view, mirror, fast, pose, talk } = state;
  const layout = body.layout();
  const useView = typeof body.setViewDirection === 'function';
  body.setViewDirection?.({ view, moving, mirror });
  body.set?.({ still: !moving, voiceLevel: talk || null });
  if (pointerActive || ['drag', 'air', 'dance', 'dizzy'].includes(layout?.mode)) return;

  if (moving && pack.can.walk && body.walk) {
    const facing = useView ? 1 : mirror ? -1 : 1;
    const start = W / 2 - facing * 132, end = W / 2 + facing * 170;
    if (!['walk', 'run'].includes(layout?.mode) || layout.facing !== facing || (layout.x - W / 2) * facing > 124) {
      body.place?.(start, facing);
      body.walk(end, fast, 'world-walk');
    }
    walking = true;
    currentPose = undefined;
    return;
  }
  if (walking) {
    walking = false;
    body.stopWalk?.('world-walk');
    body.place?.(W / 2, 1);
  }
  if (performance.now() < actionUntil) return;
  if (currentPose !== pose || ((pose === 'sit' || pose === 'sleep') && layout?.mode === 'idle')) {
    currentPose = pose;
    body.set?.({ pose });
    body.do(pose);
  }
}

const num = (el, name) => Number(el.getAttribute(name)) || 0;
function shape(el, tag) {
  if (tag === 'path') return new Path2D(el.getAttribute('d') || '');
  const p = new Path2D();
  if (tag === 'ellipse' || tag === 'circle') {
    const rx = num(el, tag === 'circle' ? 'r' : 'rx');
    const ry = tag === 'circle' ? rx : num(el, 'ry');
    if (rx > 0 && ry > 0) p.ellipse(num(el, 'cx'), num(el, 'cy'), rx, ry, 0, 0, 2 * Math.PI);
  } else if (tag === 'line') {
    p.moveTo(num(el, 'x1'), num(el, 'y1'));
    p.lineTo(num(el, 'x2'), num(el, 'y2'));
  } else if (tag === 'rect') {
    const x = num(el, 'x'), y = num(el, 'y'), w = num(el, 'width'), h = num(el, 'height');
    const rx = num(el, 'rx') || num(el, 'ry');
    if (rx) p.roundRect(x, y, w, h, rx);
    else p.rect(x, y, w, h);
  } else if (tag === 'polygon' || tag === 'polyline') {
    const points = Array.from(el.points);
    if (points.length) {
      p.moveTo(points[0].x, points[0].y);
      for (const pt of points.slice(1)) p.lineTo(pt.x, pt.y);
      if (tag === 'polygon') p.closePath();
    }
  } else return null;
  return p;
}

const masks = [];

function clearLayer(layer) {
  layer.resetTransform();
  layer.globalAlpha = 1;
  layer.globalCompositeOperation = 'source-over';
  layer.clearRect(0, 0, W, H);
}

function paintMasked(el, mask, alpha, dest, depth) {
  if (!masks[depth]) {
    masks[depth] = {
      art: new OffscreenCanvas(W, H).getContext('2d'),
      alpha: new OffscreenCanvas(W, H).getContext('2d'),
    };
  }
  const { art, alpha: ink } = masks[depth];
  clearLayer(art);
  clearLayer(ink);
  svgPaint(el, alpha, art, depth + 1, true);
  const m = el.getScreenCTM?.();
  if (!m) return;
  ink.setTransform(m.a, m.b, m.c, m.d, m.e + offsetX, m.f);
  ink.fillStyle = 'white';
  for (const child of mask.children) {
    const path = shape(child, child.localName.toLowerCase());
    if (path) {
      const style = getComputedStyle(child);
      ink.globalAlpha = Number(style.fillOpacity) * Number(style.opacity);
      ink.fill(path, style.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
    }
  }
  art.resetTransform();
  art.globalAlpha = 1;
  art.globalCompositeOperation = 'destination-in';
  art.drawImage(ink.canvas, 0, 0);
  dest.resetTransform();
  dest.globalAlpha = 1;
  dest.drawImage(art.canvas, 0, 0);
}

function svgPaint(el, alpha = 1, dest = ctx, maskDepth = 0, skipMask = false) {
  const tag = el.localName.toLowerCase();
  if (SKIP.has(tag) || (tag === 'ellipse' && el.classList.contains('shadow'))) return;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return;
  const opacity = alpha * Number(style.opacity);
  if (!opacity) return;
  const maskId = /^url\(#([^()]+)\)$/.exec(el.getAttribute('mask') || '')?.[1];
  const mask = maskId && !skipMask && document.getElementById(maskId);
  if (mask?.getAttribute?.('maskContentUnits') === 'userSpaceOnUse') {
    paintMasked(el, mask, alpha, dest, maskDepth);
    return;
  }
  if (tag === 'svg' || tag === 'g' || tag === 'a') {
    for (const child of el.children) svgPaint(child, opacity, dest, maskDepth);
    return;
  }
  const m = el.getScreenCTM?.();
  if (!m) return;
  dest.setTransform(m.a, m.b, m.c, m.d, m.e + offsetX, m.f);
  dest.globalAlpha = opacity;
  if (tag === 'foreignobject') {
    for (const canvas of el.querySelectorAll('canvas')) {
      const box = canvas.getBoundingClientRect();
      if (!canvas.width || !canvas.height || !box.width || !box.height) continue;
      // The pack can use preserveDrawingBuffer:false. Copy before yielding to the browser.
      if (canvas === el.firstElementChild || el.children.length === 1) {
        dest.drawImage(canvas, num(el, 'x'), num(el, 'y'), num(el, 'width'), num(el, 'height'));
      } else {
        dest.setTransform(1, 0, 0, 1, offsetX, 0);
        dest.drawImage(canvas, box.left, box.top, box.width, box.height);
      }
    }
    return;
  }
  const path = shape(el, tag);
  if (!path) return;
  if (style.fill !== 'none' && !style.fill.startsWith('url(')) {
    dest.fillStyle = style.fill;
    dest.globalAlpha = opacity * Number(style.fillOpacity);
    dest.fill(path, style.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
  }
  if (style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0 && !style.stroke.startsWith('url(')) {
    dest.strokeStyle = style.stroke;
    dest.globalAlpha = opacity * Number(style.strokeOpacity);
    dest.lineWidth = parseFloat(style.strokeWidth);
    dest.lineCap = style.strokeLinecap;
    dest.lineJoin = style.strokeLinejoin;
    dest.miterLimit = Number(style.strokeMiterlimit) || 4;
    dest.setLineDash(style.strokeDasharray === 'none' ? [] : style.strokeDasharray.split(/[ ,]+/).map(parseFloat).filter(Number.isFinite));
    dest.lineDashOffset = parseFloat(style.strokeDashoffset) || 0;
    dest.stroke(path);
  }
}

function capture(layout) {
  const surfaces = root.querySelectorAll('svg.kit, canvas');
  if (!surfaces.length) return null;
  ctx.resetTransform();
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H);
  offsetX = walking && Number.isFinite(layout?.x) ? W / 2 - layout.x : 0;
  for (const el of surfaces) {
    if (el.namespaceURI === NS) {
      svgPaint(el);
    } else if (!el.closest('svg.kit')) {
      const r = el.getBoundingClientRect();
      ctx.setTransform(1, 0, 0, 1, offsetX, 0);
      ctx.globalAlpha = 1;
      if (el.width && el.height && r.width && r.height) ctx.drawImage(el, r.left, r.top, r.width, r.height);
    }
  }
  if (!firstPixels) {
    alphaProbe.clearRect(0, 0, 24, 32);
    alphaProbe.drawImage(output, 0, 0, 24, 32);
    const data = alphaProbe.getImageData(0, 0, 24, 32).data;
    firstPixels = data.some((value, index) => index % 4 === 3 && value > 8);
    if (!firstPixels) return undefined;
  }
  return output.transferToImageBitmap();
}

function tick(message) {
  if (stepping || message.frame <= lastFrame) return;
  lastFrame = message.frame;
  stepping = true;
  try {
    const theme = message.state.night ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
    poseAndMotion(message.state);
    body.step(Math.max(0, Math.min(0.05, message.dt)), true);
    const layout = body.layout();
    const bitmap = capture(layout);
    if (bitmap === undefined) {
      send({ type: 'frame', frame: message.frame, scheme: appliedScheme, pending: true });
      return;
    }
    send({ type: 'frame', frame: message.frame, scheme: appliedScheme, pixelCapture: !!bitmap, bitmap }, bitmap ? [bitmap] : []);
  } finally {
    stepping = false;
  }
}

function handle(event) {
  const message = event.data;
  if (dead || message?.generation !== generation) return;
  if (message.type === 'dispose') { dispose(); return; }
  if (!body) return;
  try {
    if (message.type === 'tick') tick(message);
    else if (message.type === 'scheme') setScheme(message.scheme);
    else if (message.type === 'do') {
      if (['jump', 'hop', 'spin', 'turn', 'dance', 'dizzy', 'stand'].includes(message.word)) {
        body.do('stand');
        actionUntil = performance.now() + 2800;
        currentPose = undefined;
      }
      body.do(message.word);
    } else if (message.type === 'pointer') {
      if (message.event === 'down') pointerActive = true;
      if (message.event === 'up' || message.event === 'cancel') pointerActive = false;
      const p = message.point;
      body.pointer?.(message.event, p && { x: p.x - offsetX, y: p.y, t: performance.now() });
    }
  } catch (error) { fail(error); }
}

function handshake(event) {
  if (port || event.source !== parent || event.origin !== location.origin ||
      event.data?.type !== 'world-figure-init' || event.ports.length !== 1) return;
  const expectedPack = new URLSearchParams(location.search).get('pack');
  if (!expectedPack || event.data.pack?.id !== expectedPack) return;
  window.removeEventListener('message', handshake);
  port = event.ports[0];
  generation = event.data.generation;
  port.onmessage = handle;
  void mount(event.data.pack, event.data.scheme).catch(fail);
}
window.addEventListener('message', handshake);
window.addEventListener('error', (event) => { if (event.message) fail(event.error ?? event.message); });
window.addEventListener('unhandledrejection', (event) => fail(event.reason));
window.addEventListener('pagehide', dispose, { once: true });
