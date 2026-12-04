import { DefaultLoadingManager } from '../../vendor/three/three.module.js';
import { VIEW_ASSET_ENDPOINT, viewAssetUrl } from './view-asset-url.js';

const standalone = {
  embedded: false,
  get domRoot() { return document; },
  get stageEl() { return document.body; },
  get activeElement() { return document.activeElement; },
  get language() { return document.documentElement.lang; },
  viewportSize: () => ({ width: window.innerWidth, height: window.innerHeight }),
  stageOrigin: () => ({ left: 0, top: 0 }),
  onResize: cb => window.addEventListener('resize', cb),
  assetUrl: path => path,
  assetFetch: (path, init) => fetch(path, init),
  apiFetch: (path, init) => fetch(path, init),
  importModule: url => import(url),
  subscribeEvents: path => new EventSource(path),
  getSearchParams: () => new URLSearchParams(location.search),
  replaceSearchParams: params => history.replaceState(null, '', '?' + params),
  navigateMode(mode, params) {
    location.href = (mode === 'visit' ? '/js/visit/index.html' : '/') + '?' + params;
  },
  reload: () => location.reload(),
  listen(target, type, fn, options) { target.addEventListener(type, fn, options); },
  own() {},
  checkActive() {},
  timeout: (...args) => setTimeout(...args),
  interval: (...args) => setInterval(...args),
  clearTimeout: id => clearTimeout(id),
  clearInterval: id => clearInterval(id),
  frame: cb => requestAnimationFrame(cb),
};

let activeRuntime = standalone;
export function getRuntimeEnv() { return activeRuntime; }

export function setEmbeddedRuntime(env) {
  activeRuntime = env;
  // External packs instantiate default Three loaders too. Custom managers
  // retain their package containment check and apply this modifier last.
  DefaultLoadingManager.setURLModifier(panelAssetUrl);
  env.own(() => {
    if (activeRuntime !== env) return;
    const signal = AbortSignal.abort();
    const inactive = () => Promise.reject(signal.reason);
    // Late pack callbacks cannot retain the detached console stage or bypass
    // the asset route by reverting to the standalone transport.
    activeRuntime = { embedded: true, signal, assetUrl: panelAssetUrl,
      assetFetch: inactive, apiFetch: inactive, importModule: inactive };
  });
}

export function panelAssetUrl(path) {
  const value = String(path);
  if (/^(data:|blob:|#)/.test(value)) return value;
  const url = new URL(value, location.origin + '/');
  if (url.origin !== location.origin || url.username || url.password) {
    throw new Error('House asset must use the console origin');
  }
  if (url.pathname === VIEW_ASSET_ENDPOINT) return url.href;
  return viewAssetUrl(url.pathname + url.search) + url.hash;
}

// esbuild emits one browser module. Resolve paths relative to the logical
// standalone module in the panel build, and preserve import.meta.url elsewhere.
export function houseModuleUrl(path, logicalPath, standaloneUrl) {
  return new URL(path, typeof __RAINS_NATIVE_PANEL__ === 'undefined'
    ? standaloneUrl : new URL(logicalPath, location.origin)).href;
}

export function scopeEvents(open) {
  // Match the EventSource callbacks used by the standalone views.
  const events = new EventTarget();
  let disposed = false;
  const stream = open({
    open: () => events.onopen?.(),
    close: () => { if (!disposed) events.onerror?.(); },
    message(text) {
      let frame;
      try { frame = JSON.parse(text); } catch { return; }
      if (typeof frame?.event === 'string') {
        events.dispatchEvent(new MessageEvent(frame.event, { data: JSON.stringify(frame.data) }));
      }
    },
  });
  events.close = () => {
    if (disposed) return;
    disposed = true;
    stream.dispose();
  };
  return events;
}

export function createStageScope(overrides) {
  const controller = new AbortController();
  const { signal } = controller;
  const cleanup = new Set();
  const timers = new Set();
  const frames = new Set();
  const refreshPetAppearanceCb = typeof overrides?.refreshPetAppearance === 'function'
    ? overrides.refreshPetAppearance
    : null;
  const env = {
    ...overrides,
    embedded: true,
    signal,
    get activeElement() { return env.domRoot.activeElement; },
    async refreshPetAppearance() {
      if (!refreshPetAppearanceCb || signal.aborted) return env.petAppearance;
      try {
        const next = await refreshPetAppearanceCb();
        if (signal.aborted) return env.petAppearance;
        if (next && typeof next === 'object') {
          env.petAppearance = next;
          return next;
        }
      } catch { /* Keep the last known descriptor on transient errors. */ }
      return env.petAppearance;
    },
    viewportSize: () => ({ width: env.stageEl.clientWidth, height: env.stageEl.clientHeight }),
    stageOrigin: () => env.stageEl.getBoundingClientRect(),
    assetUrl: panelAssetUrl,
    assetFetch: (path, init) => fetch(panelAssetUrl(path), { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }),
    importModule: path => import(panelAssetUrl(path)),
    onResize(cb) {
      const observer = new ResizeObserver(cb);
      observer.observe(env.stageEl);
      env.own(() => observer.disconnect());
    },
    listen(target, type, fn, options) {
      target.addEventListener(type, fn, { ...(typeof options === 'boolean' ? { capture: options } : options), signal });
    },
    subscribeEvents() {
      const events = scopeEvents(overrides.openStream);
      env.own(events.close);
      return events;
    },
    own(fn) {
      if (signal.aborted) fn();
      else cleanup.add(fn);
    },
    checkActive() { signal.throwIfAborted(); },
    timeout(fn, ms) {
      if (signal.aborted) return;
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) { timers.delete(id); clearTimeout(id); },
    interval(fn, ms) {
      if (signal.aborted) return;
      const id = setInterval(fn, ms);
      timers.add(id);
      return id;
    },
    clearInterval(id) { timers.delete(id); clearInterval(id); },
    frame(fn) {
      if (signal.aborted) return;
      const id = requestAnimationFrame(now => { frames.delete(id); fn(now); });
      frames.add(id);
      return id;
    },
    dispose() {
      if (signal.aborted) return;
      controller.abort();
      for (const id of timers) clearTimeout(id); // Browser timer IDs are shared by intervals.
      for (const id of frames) cancelAnimationFrame(id);
      for (const fn of Array.from(cleanup).reverse()) {
        try { fn(); } catch (error) { console.warn('House view cleanup failed', error); }
      }
      timers.clear();
      frames.clear();
      cleanup.clear();
    },
  };
  return env;
}
