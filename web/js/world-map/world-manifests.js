import { getRuntimeEnv, houseModuleUrl } from '../core/runtime-env.js';
import { compareWorldManifests, validateWorldManifest, WORLD_THEME_ID_RE } from './map-engine.js';

const manifests = new Map();
const signatures = new Map();
const revisions = new Map();
const trustedAdapters = new Map();
const listeners = new Set();
// Static hosts have no directory listing endpoint.
const staticFallbackIds = ['rainshore-town'];
let refreshInFlight, refreshEnv;
let catalogApiAvailable = false;
let rendererPreloader;

export function hasWorldCatalogApi() {
  return catalogApiAvailable;
}

export function getWorldRevision(id) {
  return revisions.get(id) ?? '';
}

export function getTrustedWorldAdapter(id) {
  return trustedAdapters.get(id);
}

export function setWorldRendererPreloader(fn) {
  rendererPreloader = fn;
}

function putManifest(id, raw, rev, adapter) {
  const manifest = validateWorldManifest(raw);
  if (manifest?.id !== id) {
    console.warn(`[world-map] ${id}/world.json 校验失败，保留既有清单`);
    return null;
  }
  const effectiveRev = typeof rev === 'string' ? rev : (revisions.get(id) ?? '');
  const trustedAdapter = adapter && adapter === manifest.render?.adapter ? adapter : undefined;
  const signature = JSON.stringify(manifest) + '\0' + effectiveRev + '\0' + (trustedAdapter ?? '');
  if (signature === signatures.get(id)) return manifests.get(id);
  manifests.set(id, manifest);
  signatures.set(id, signature);
  revisions.set(id, effectiveRev);
  if (trustedAdapter) trustedAdapters.set(id, trustedAdapter);
  else trustedAdapters.delete(id);
  return manifest;
}

export function registerWorldManifest(id, raw) {
  const previous = manifests.get(id);
  const manifest = putManifest(id, raw, undefined, getTrustedWorldAdapter(id));
  if (manifest && manifest !== previous) for (const listener of listeners) listener();
  return manifest;
}

export function onWorldManifestsChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getWorldManifest(id) {
  return manifests.get(id) ?? null;
}

export function getAllWorldManifests() {
  return [...manifests.values()].sort(compareWorldManifests);
}

export function localizeWorldLabel(value, language, fallback = '') {
  return typeof value === 'string' ? value : (value?.[language] || value?.zh || value?.en || fallback);
}

async function fetchManifestFile(env, id, timeoutMs, useWorldsApi = catalogApiAvailable) {
  const url = useWorldsApi ? `/worlds/${encodeURIComponent(id)}/world.json`
    : houseModuleUrl(`./${id}/world.json`, '/js/world-map/world-manifests.js', import.meta.url);
  try {
    const response = await env.assetFetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404 || response.status === 410) return { state: 'absent' };
    if (!response.ok) return { state: 'unknown' };
    const manifest = validateWorldManifest(await response.json());
    return manifest?.id === id ? { state: 'valid', manifest } : { state: 'invalid' };
  } catch (err) {
    return { state: err instanceof SyntaxError ? 'invalid' : 'unknown' };
  }
}

async function discoverBrowserManifests(env, timeoutMs) {
  let catalog;
  try {
    const response = await env.apiFetch('/api/worlds', { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    const parsed = response.ok ? await response.json() : null;
    if (parsed?.ok === true && Array.isArray(parsed.worlds)) catalog = parsed;
  } catch { /* static hosting or the catalog is temporarily unavailable */ }

  const validWorlds = catalog?.worlds.map(validateWorldManifest);
  if (!catalog || validWorlds.some((manifest, i) => !manifest || manifest.id !== catalog.worlds[i]?.id)) {
    const pulled = await Promise.all(staticFallbackIds.map(id => fetchManifestFile(env, id, timeoutMs, false)));
    return { manifests: pulled.filter(item => item.state === 'valid').map(item => item.manifest), authoritative: false };
  }

  catalogApiAvailable = true;
  const worlds = validWorlds;
  const catalogInvalid = new Set(
    (Array.isArray(catalog.invalidIds) ? catalog.invalidIds : [])
      .filter(id => typeof id === 'string' && WORLD_THEME_ID_RE.test(id)),
  );
  const listed = new Set(worlds.map(item => item.id));
  // Keep cached manifests on invalid or still-present files; only drop confirmed absent entries.
  const missing = [...manifests.keys()].filter(id => !listed.has(id) && !catalogInvalid.has(id));
  const checks = await Promise.all(missing.map(id => fetchManifestFile(env, id, timeoutMs)));
  const revisionsMap = (catalog.revisions && typeof catalog.revisions === 'object') ? catalog.revisions : {};
  return {
    manifests: worlds,
    revisions: revisionsMap,
    trustedAdapters: catalog.trustedAdapters,
    invalidIds: [
      ...catalogInvalid,
      ...missing.filter((id, i) => ['invalid', 'unknown', 'valid'].includes(checks[i].state)),
    ],
    authoritative: true,
  };
}

async function discoverNodeManifests() {
  if (typeof __RAINS_NATIVE_PANEL__ !== 'undefined') throw new Error('House catalog requires a browser');
  else {
    const [{ fileURLToPath }, { scanWorldManifestDirectory }] = await Promise.all([
      import('node:url'), import('./world-pack-files.js'),
    ]);
    return { ...scanWorldManifestDirectory(fileURLToPath(new URL('./', import.meta.url))), authoritative: true };
  }
}

async function refresh(env, timeoutMs) {
  const found = typeof __RAINS_NATIVE_PANEL__ === 'undefined' && typeof window === 'undefined'
    ? await discoverNodeManifests()
    : await discoverBrowserManifests(env, timeoutMs);
  if (env.signal?.aborted) return { manifests: getAllWorldManifests(), changedIds: [], removedIds: [] };
  const changedIds = [], removedIds = [];
  const seen = new Set(found.invalidIds);
  const listed = new Set();
  for (const raw of found.manifests) {
    const id = raw.id;
    seen.add(id);
    listed.add(id);
    const rev = typeof found.revisions?.[id] === 'string' ? found.revisions[id] : undefined;
    const adapter = found.trustedAdapters?.[id];
    const previous = signatures.get(id);
    const updated = putManifest(id, raw, rev, typeof adapter === 'string' ? adapter : undefined);
    if (updated && signatures.get(id) !== previous) changedIds.push(id);
  }
  if (found.authoritative) {
    for (const id of manifests.keys()) {
      if (seen.has(id)) continue;
      manifests.delete(id);
      signatures.delete(id);
      revisions.delete(id);
      trustedAdapters.delete(id);
      removedIds.push(id);
    }
  }
  // A retained manifest may still be useful as data after trust can no longer be confirmed.
  for (const id of trustedAdapters.keys()) {
    if (listed.has(id)) continue;
    putManifest(id, manifests.get(id), revisions.get(id));
    changedIds.push(id);
  }
  await rendererPreloader?.();
  if (changedIds.length || removedIds.length) for (const listener of listeners) listener();
  return { manifests: getAllWorldManifests(), changedIds, removedIds };
}

export function refreshWorldManifests({ timeoutMs = 4000 } = {}) {
  const env = getRuntimeEnv();
  if (refreshInFlight && refreshEnv === env) return refreshInFlight;
  refreshEnv = env;
  const pending = refresh(env, timeoutMs).finally(() => {
    if (refreshInFlight === pending) { refreshInFlight = undefined; refreshEnv = undefined; }
  });
  return refreshInFlight = pending;
}

export async function preloadWorldManifests(opts) {
  return (await refreshWorldManifests(opts)).manifests;
}

if (typeof __RAINS_NATIVE_PANEL__ === 'undefined') await preloadWorldManifests();
