import { getRuntimeEnv } from './runtime-env.js';
const safeKey = /^[a-z0-9][a-z0-9-]{0,63}$/;
const safeAdapter = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.m?js$/;

export function sceneName(name) {
  return typeof name === 'string' ? name : name?.zh || name?.en || '';
}

export function createSceneRegistry() {
  const env = getRuntimeEnv();
  let catalog = { scenes: [], defaultScene: '', problems: [] };
  let request = 0;
  const worldMapMetaCache = new Map();

  async function hydrateWorldMapMeta(scenes) {
    await Promise.all(scenes.map(async (scene) => {
      if (scene.worldMap && typeof scene.worldMap === 'object') return;
      if (scene.builtin) return;
      const key = scene.key ?? scene.id;
      if (!safeKey.test(key)) return;
      const cacheKey = `${key}:${scene.revision ?? 0}`;
      if (worldMapMetaCache.has(cacheKey)) {
        const cached = worldMapMetaCache.get(cacheKey);
        if (cached) scene.worldMap = cached;
        return;
      }
      try {
        const res = await env.assetFetch('/scenes/' + encodeURIComponent(key) + '/scene.json?revision=' + encodeURIComponent(scene.revision ?? 0));
        if (!res.ok) {
          worldMapMetaCache.set(cacheKey, null);
          return;
        }
        const raw = await res.json();
        const wm = raw?.worldMap && typeof raw.worldMap === 'object' && !Array.isArray(raw.worldMap) ? raw.worldMap : null;
        worldMapMetaCache.set(cacheKey, wm);
        if (wm) scene.worldMap = wm;
      } catch {
        worldMapMetaCache.set(cacheKey, null);
      }
    }));
  }

  async function refresh() {
    const token = ++request;
    try {
      const response = await env.apiFetch('/api/scenes', { cache: 'no-store' });
      if (!response.ok) return catalog;
      const next = await response.json();
      if (token === request && Array.isArray(next.scenes)) {
        const filtered = next.scenes.filter(s => safeKey.test(s.key ?? s.id));
        await hydrateWorldMapMeta(filtered);
        if (token === request) catalog = { ...next, scenes: filtered };
      }
    } catch { /* The previous catalog is usable across a temporary connection failure. */ }
    return catalog;
  }

  function find(key) {
    return catalog.scenes.find(scene => (scene.key ?? scene.id) === key);
  }

  async function load(scene) {
    const key = scene.key ?? scene.id;
    const adapter = scene.render?.adapter;
    if (safeKey.test(key) && scene.render?.trusted === true && safeAdapter.test(adapter)) {
      return env.importModule('/scenes/' + key + '/' + adapter + '?revision=' + encodeURIComponent(scene.revision));
    }
    return import('../scenes/generic-scene-adapter.js');
  }

  return { refresh, find, load, catalog: () => catalog };
}
