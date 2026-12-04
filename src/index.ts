/** 扩展入口：默认导出 WorldDefinition。 */
export { HOUSE as default, createHouseWorld, HOUSE_CONFIG_GROUP, houseConfigGroups } from './definition.ts'
export { HOUSE_DEFAULTS, WORLD_THEME_ID_RE, normalizeWorldMapThemeId, type HouseConfigSection, type WorldMapThemeId } from './config.ts'
export {
  detectRasterImageMime,
  downloadRemoteCatalogZip,
  fetchRemoteCoverDataUrl,
  fetchRemoteSceneCatalog,
  hydrateRemoteCatalogCovers,
  isAllowedCatalogUrl,
  readBundledStarterCatalog,
  readBundledStarterZip,
  resolveDefaultStarterPacksDir,
  type RemoteCoverCacheEntry,
  type SceneCatalogItem,
  type SceneCatalogResult,
} from './scene-catalog.ts'
export { HouseWorld } from './world.ts'
export { HOUSE_GO_SPEC } from './tools.ts'
export {
  cleanPetSayScript,
  extractStudyBookmark,
  mapActivityLocation,
  mapCrossSceneActivity,
  mapDesktopFigureToOutfit,
  normalizePetAction,
  resolveSceneByQuery,
  resolveSceneTarget,
  supportsStudyNote,
  type BedPose,
} from './mapper.ts'
export {
  buildAmbientTransitionLine,
  buildCatalogChangeBrief,
  buildExternalSwitchBrief,
  buildSensoryReceipt,
  buildSessionLocationBrief,
  formatSceneLayout,
  formatScenePeek,
  formatWardrobeSummary,
  formatWorldCatalog,
  resolveHouseTarget,
  resolveOutfitInput,
  resolveOutfitSelection,
} from './sensory.ts'
export {
  buildTransitPhrase,
  discoverWorldPackRecords,
  discoverWorldPacks,
  findWorldPackRecord,
  isPathInExtraWorldRoots,
  listWorldCatalog,
  loadWorldManifest,
  loadWorldLayoutOverrides,
  loadWorldMeta,
  resolveAvailableWorldIds,
  resolveScenePlacements,
  serveWorldRequest,
  worldThumbnail,
  type SceneWorldPlacement,
  type WorldMeta,
  type WorldPackRecord,
  type WorldScanOptions,
} from './world-meta.ts'
export {
  WorldImporter, PROTECTED_WORLD_IDS, WORLD_THUMB_MAX,
  computeWorldPackFingerprint, recoverInterruptedWorldInstalls,
  type StagedWorldImport, type StagedWorldPack, type WorldExportResult,
  type WorldImportCommitOptions, type WorldImporterOptions,
} from './world-import.ts'
export { zipFiles } from './zip.ts'
export { buildCreatorKitZip, creatorKitPrompts, resolveCreatorKitDir } from './creator-kit.ts'
export { withDirectoryLock, withWorldsInstallLock } from './scene-trust.ts'
export {
  resolvePackAssetPath,
  scanInstalledFigures,
  type InstalledFigurePack,
} from './figures.ts'
export { fetchRealWeather, interpretWmoWeather, interpretWttrWeather, type WeatherSnapshot } from './weather.ts'
