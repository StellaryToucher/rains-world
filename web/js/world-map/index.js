import { getRuntimeEnv } from '../core/runtime-env.js';
import { mountWorldMap as mountRainshoreTownWorldMap } from './rainshore-town/render/adapter.mjs';
import { getAllKnownPlotIdsByTheme, resolveManifestSceneContext } from './placements.js';
import {
  getAllWorldManifests, getTrustedWorldAdapter, getWorldManifest, getWorldRevision,
  localizeWorldLabel, onWorldManifestsChanged, setWorldRendererPreloader,
} from './world-manifests.js';
import { mountDeclarativeWorldMap } from './world-shell.js';

export { getAllKnownPlotIdsByTheme, getWorldMapThemeLabel } from './placements.js';

const renderers = new Map([
  ['rainshore-town', { mount: mountRainshoreTownWorldMap }],
]);
const dynamicRenderers = new Map();
const SAFE_WORLD_ADAPTER_RE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.m?js$/;
const rendererKey = (rev, adapter) => `${rev}\0${adapter}`;

async function preloadTrustedWorldRenderers() {
  if (typeof window === 'undefined') return;
  const active = new Set();
  const pending = [];
  for (const { id } of getAllWorldManifests()) {
    if (renderers.has(id)) continue;
    const adapter = getTrustedWorldAdapter(id);
    if (!adapter || !SAFE_WORLD_ADAPTER_RE.test(adapter)) continue;
    active.add(id);
    const rev = getWorldRevision(id);
    const key = rendererKey(rev, adapter);
    if (dynamicRenderers.get(id)?.key === key) continue;
    dynamicRenderers.delete(id);
    pending.push((async () => {
      try {
        const mod = await getRuntimeEnv().importModule('/worlds/' + encodeURIComponent(id) + '/' + adapter + (rev ? '?rev=' + encodeURIComponent(rev) : ''));
        const mount = mod.mountWorldMap || mod.default;
        if (typeof mount !== 'function') throw new Error('需要导出 mountWorldMap 或默认挂载函数');
        if (getTrustedWorldAdapter(id) !== adapter || getWorldRevision(id) !== rev) return;
        const isFloating = typeof mod.isFloating === 'function' ? mod.isFloating : undefined;
        dynamicRenderers.set(id, { key, adapter, mount, isFloating });
      } catch (err) {
        console.warn(`[world-map] 无法加载 ${id} 的渲染脚本 ${adapter}`, err);
      }
    })());
  }
  for (const id of dynamicRenderers.keys()) {
    if (!active.has(id)) dynamicRenderers.delete(id);
  }
  await Promise.all(pending);
}

setWorldRendererPreloader(preloadTrustedWorldRenderers);
if (typeof __RAINS_NATIVE_PANEL__ === 'undefined') await preloadTrustedWorldRenderers();

function getRenderer(manifest) {
  const adapter = manifest?.render?.adapter;
  if (!adapter) return undefined;
  const builtin = renderers.get(manifest.id);
  if (builtin) return builtin;
  const renderer = dynamicRenderers.get(manifest.id);
  if (renderer?.adapter === adapter && getTrustedWorldAdapter(manifest.id) === adapter
    && renderer.key === rendererKey(getWorldRevision(manifest.id), adapter)) return renderer;
}

export function getWorldMapThemes(language = 'zh') {
  return getAllWorldManifests().map(({ id, name, icon, order, buttonLabel, buttonTitle, optionLabel, districts, plots, about, tier }) => ({
    id, order, icon, name: localizeWorldLabel(name, language, id), en: localizeWorldLabel(name, 'en', id),
    buttonLabel: localizeWorldLabel(buttonLabel, language), buttonTitle: localizeWorldLabel(buttonTitle, language),
    optionLabel: localizeWorldLabel(optionLabel, language),
    districtCount: Object.keys(districts || {}).length,
    plotCount: Array.isArray(plots) ? plots.length : 0,
    about: localizeWorldLabel(about, language),
    tier: localizeWorldLabel(tier, language),
  }));
}

// Keep the exported array stable for existing consumers while the registry refreshes it in place.
export const WORLD_MAP_THEMES = getWorldMapThemes();

onWorldManifestsChanged(() => {
  WORLD_MAP_THEMES.splice(0, WORLD_MAP_THEMES.length, ...getWorldMapThemes());
});

export function normalizeWorldMapTheme(id) {
  if (getWorldManifest(id)) return id;
  return getWorldManifest('rainshore-town')?.id ?? getAllWorldManifests()[0]?.id ?? 'rainshore-town';
}

export function mountWorldMapByTheme(theme, params) {
  const key = normalizeWorldMapTheme(theme);
  const manifest = getWorldManifest(key);
  if (!manifest) throw new Error('没有可用的世界清单');
  const mountParams = { getOtherThemePlotIds: getAllKnownPlotIdsByTheme, ...params, manifest };
  const renderer = getRenderer(manifest);
  return renderer ? renderer.mount(mountParams) : mountDeclarativeWorldMap(mountParams);
}

export function classifyBackdropZoneKind(zone, { theme = 'rainshore-town', floating = false } = {}) {
  if (floating) return 'water';
  const manifest = getWorldManifest(theme);
  return manifest?.districts[zone]?.backdropKind ?? manifest?.defaultFallbackZoneKind ?? 'street';
}

export function resolveSceneWorldContext(theme, sceneList = [], sceneKey = '') {
  const key = normalizeWorldMapTheme(theme);
  return resolveManifestSceneContext(key, sceneList, sceneKey, getRenderer(getWorldManifest(key))?.isFloating);
}
