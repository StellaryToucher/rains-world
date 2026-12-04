import { houseModuleUrl } from '../core/runtime-env.js';
export { createWorldMapShell, mountDeclarativeWorldMap } from './world-shell.js';
export { createMiniSceneManager, createPlotGuideOverlay, createWorldPropManager, createWorldDragController } from './mini-loader.js';
export {
  buildLayoutState, clearSceneLayoutOverride, clearThemeLayoutOverrides, createStudioBindings,
  setSceneLayoutOverride, swapOrMoveScenePlot,
} from './layout-overrides.js';
export {
  assignWorldPlots, createWorldRouter, expandWorldWalkSegment, getWorldPlots, inferWorldZone,
  isWorldFloatingSpot, validateWorldManifest, worldDoorPos, getWorldFerryDeckPos,
  plotSideForWorldFerry, sampleWorldFerryPose,
} from './map-engine.js';
export { getAllKnownPlotIdsByTheme } from './placements.js';
export { getWorldManifest, getWorldRevision, hasWorldCatalogApi } from './world-manifests.js';
export { collectObject3DResources, disposeObject3D, disposeResources } from '../scenes/generic-scene-adapter.js';
export { computeSolarSkyYaw } from '../core/solar-clock.js';
export { createTerrainWalk } from '../visit/terrain-walk.js';

export const DRACO_DECODER_PATH = houseModuleUrl('../../vendor/three/addons/libs/draco/gltf/', '/js/world-map/world-sdk.js', import.meta.url);
