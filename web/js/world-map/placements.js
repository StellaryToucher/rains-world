import { assignWorldPlots, isWorldFloatingSpot, resolveWorldMapFacts } from './map-engine.js';
import { getAllWorldManifests, getWorldManifest, localizeWorldLabel } from './world-manifests.js';

export function getWorldMapThemeLabel(id, language = 'zh') {
  return localizeWorldLabel(getWorldManifest(id)?.name, language, id);
}

export function getAllKnownPlotIdsByTheme() {
  return new Map(getAllWorldManifests().map(({ id, plots }) => [id, new Set(plots.map(plot => plot.id))]));
}

export function resolveMapFacts(theme, scenes, savedBucket, { otherThemePlotIds = getAllKnownPlotIdsByTheme() } = {}) {
  const manifest = getWorldManifest(theme);
  return manifest ? resolveWorldMapFacts(manifest, scenes, savedBucket, { otherThemePlotIds })
    : { placements: new Map(), journeyKinds: () => [] };
}

export function resolveManifestSceneContext(theme, sceneList, sceneKey, isFloating) {
  const manifest = getWorldManifest(theme);
  if (manifest) {
    const { assignments } = assignWorldPlots(manifest, sceneList, null, { otherThemePlotIds: getAllKnownPlotIdsByTheme() });
    const info = [...assignments.values()].find(entry => entry.key === sceneKey || entry.scene?.id === sceneKey);
    if (info) {
      const { plot, district, placement } = info;
      const floating = Boolean(plot.overflow || (isFloating ? isFloating(plot) : isWorldFloatingSpot(manifest, plot)));
      return {
        theme, plotId: plot.id, zone: plot.zone,
        zoneKind: floating ? 'water' : district.backdropKind,
        yaw: (plot.faceYaw || 0) + (placement?.rotateDeg || 0) * Math.PI / 180,
        floating, placed: true,
      };
    }
  }
  return { theme, plotId: '', zone: '', zoneKind: manifest?.defaultFallbackZoneKind ?? 'street', yaw: 0, floating: false, placed: false };
}
