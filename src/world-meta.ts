/**
 * 声明式大世界导览图元数据读取与跨片区通行推导（纯只读数据，零城市/场景硬编码）。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOUSE_MIME_TYPES } from './figures.ts'
import { sceneName, type SceneManifest, type SceneRoom, type SceneSensory, type SceneSpot } from './scene-registry.ts'
import { adapterSha256, adapterSha256Cached, readTrustedAdapters, WORLD_TRUST_ID_RE, type TrustedAdapterEntry } from './scene-trust.ts'
import type { WorldMapThemeId } from './config.ts'

type LocalizedName = string | { zh?: string; en?: string }

export interface WorldRegionMeta {
  id: string
  name: LocalizedName
  about?: string
  landGroup: string
  zones: string[]
  plots: string[]
}

export interface WorldTransitMeta {
  between: [string, string]
  mode: 'ferry' | 'bridge' | 'ropeway' | 'walk'
  vesselPlot?: string
  docks?: Record<string, string>
  defaultVesselName?: string
}

export interface WorldOutdoorSpotMeta {
  id: string
  label: string
  region?: string
  sense?: string
}

export interface WorldMeta {
  schemaVersion: 1
  theme: string
  name: LocalizedName
  about?: string
  regions: WorldRegionMeta[]
  districts: Record<string, string>
  plotZones: Record<string, string>
  transits: WorldTransitMeta[]
  outdoorSpots: WorldOutdoorSpotMeta[]
  spots?: SceneSpot[]
  defaultSpot?: string
  sensory?: SceneSensory
}

export interface SceneLayoutOverride {
  plot?: string
  zone?: string
  hidden?: boolean
}

export interface SceneWorldPlacement {
  sceneId: string
  plot?: string
  zone?: string
  districtName?: string
  regionId?: string
  regionName?: string
  landGroup?: string
  hidden?: boolean
}

type MapFacts = {
  placements: ReadonlyMap<string, Omit<SceneWorldPlacement, 'sceneId'>>
  journeyKinds(fromId: string, toId: string): string[]
}

export type WorldManifest = {
  id: string
  order: number
  name: LocalizedName
  displayName?: LocalizedName
  about?: LocalizedName
  icon: string
  tier: string
  buttonLabel?: LocalizedName
  buttonTitle?: LocalizedName
  optionLabel?: LocalizedName
  cover?: string
  model: { file: string }
  render?: { adapter: string }
  districts: Record<string, unknown>
  walkNodes: Record<string, unknown>
  plots: readonly { id: string; zone: string }[]
  spots?: SceneSpot[]
  defaultSpot?: string
  sensory?: SceneSensory
}
export interface WorldScanOptions {
  houseDir: string
  worldsDir?: string
  extraWorldDirs?: readonly string[]
  installDir?: string
  trustedWorldsFile?: string
}
export interface WorldPackRecord {
  manifest: WorldManifest
  dir: string
  root: string
  source: 'house' | 'builtin' | 'installed'
  pureData: boolean
  hasScripts: boolean
  scriptFiles: string[]
  trusted: boolean
  revision?: string
}
type WorldPackScan = {
  records: WorldPackRecord[]
  manifests: WorldManifest[]
  invalidIds: string[]
  revisions?: Record<string, string>
}
type MapFactsOptions = { otherThemePlotIds?: Record<string, Set<string>> }
type MapEngine = {
  WORLD_THEME_ID_RE: RegExp
  validateWorldManifest(raw: unknown): WorldManifest | null
  deriveWorldMeta(manifest: WorldManifest): WorldMeta
  resolveWorldMapFacts(manifest: WorldManifest, scenes: readonly SceneManifest[], bucket: unknown, opts: MapFactsOptions): MapFacts
}
type PackRead = ({ state: 'valid' } & Pick<WorldPackRecord, 'manifest' | 'dir' | 'scriptFiles' | 'hasScripts' | 'pureData' | 'revision'>)
  | { state: 'absent' | 'invalid' }
type PackFiles = {
  PROTECTED_WORLD_IDS: ReadonlySet<string>
  WORLD_FORBIDDEN_SCRIPT_RE: RegExp
  WORLD_MODULE_SCRIPT_RE: RegExp
  isValidWorldRenderField(render: unknown): boolean
  verifyWorldRenderScripts(dir: string, adapter: string | undefined, scriptFiles: readonly string[]): void
  readWorldPackFile(root: string, id: string, opts?: { pureDataOnly?: boolean; allowScripts?: boolean }): PackRead
  scanWorldManifestRecords(root: string, fallbackRoot?: string, extraRoots?: readonly string[]):
    Omit<WorldPackScan, 'records'> & { records: Omit<WorldPackRecord, 'trusted'>[] }
  resolveWorldPackFile(dir: string, relPath: string): string | null
  resolveWorldPackChild(root: string, id: string, relPath: string): string | null
  isContainedWorldAsset(worldRoot: string, rawUrl: string, targetFile: string): boolean
  isWorldPackScriptFile(path: string): boolean
  verifyWorldModelAssets(dir: string, file: string): { ok: true } | { ok: false; reason: string }
}

// Custom house directories supply data. The executable logic comes from the plugin.
const sharedModules = new URL('../web/js/world-map/', import.meta.url)
export const [mapEngine, packFiles] = await Promise.all([
  import(new URL('map-engine.js', sharedModules).href) as Promise<MapEngine>,
  import(new URL('world-pack-files.js', sharedModules).href) as Promise<PackFiles>,
])
const bundledHouseDir = fileURLToPath(new URL('../web/', import.meta.url))
const worldRoot = (houseDir: string) => join(resolve(houseDir), 'js', 'world-map')
const bundledRoot = worldRoot(bundledHouseDir)
const FALLBACK_THEME = 'rainshore-town'
const THEME_RE = mapEngine.WORLD_THEME_ID_RE

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => nonEmpty(x)).map(x => x.trim()) : []

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) { /* fallback spin */ }
  }
}

function parseLocalized(raw: unknown, fallback: string): LocalizedName {
  if (nonEmpty(raw)) return raw.trim()
  if (isObj(raw) && (nonEmpty(raw.zh) || nonEmpty(raw.en))) {
    return {
      ...(nonEmpty(raw.zh) ? { zh: raw.zh.trim() } : {}),
      ...(nonEmpty(raw.en) ? { en: raw.en.trim() } : {}),
    }
  }
  return fallback
}

function readJsonCached(file: string, cache: Map<string, { mtimeMs: number; value: unknown }>): unknown | null {
  try {
    if (!existsSync(file)) {
      cache.delete(file)
      return null
    }
    const { mtimeMs } = statSync(file)
    const hit = cache.get(file)
    if (hit && hit.mtimeMs === mtimeMs) return hit.value
    const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    cache.set(file, { mtimeMs, value: parsed })
    return parsed
  } catch {
    return null
  }
}

const metaCache = new Map<string, { mtimeMs: number; value: unknown }>()
const layoutCache = new Map<string, { mtimeMs: number; value: unknown }>()
const getHouseDir = (house: string | WorldScanOptions) => typeof house === 'string' ? house : house.houseDir

function resolveWorldScanRoots(house: string | WorldScanOptions) {
  const { houseDir, worldsDir, extraWorldDirs, installDir } = typeof house === 'string' ? { houseDir: house } : house
  return {
    primary: worldRoot(houseDir),
    fallback: bundledRoot,
    extraRoots: [
      ...(worldsDir?.trim() ? [resolve(worldsDir.trim())] : []),
      ...(extraWorldDirs ?? []).map(dir => resolve(dir)),
      ...(installDir ? [resolve(installDir)] : []),
    ],
  }
}

export function loadWorldManifest(house: string | WorldScanOptions, theme: string, { bundledFallback = true } = {}): WorldManifest | null {
  if (!nonEmpty(getHouseDir(house)) || !THEME_RE.test(theme)) return null
  if (bundledFallback) return findWorldPackRecord(house, theme)?.manifest ?? null
  const { primary, extraRoots } = resolveWorldScanRoots(house)
  const local = packFiles.readWorldPackFile(primary, theme)
  if (local.state === 'valid') return local.manifest
  if (local.state === 'invalid' || !extraRoots.length) return null
  return packFiles.scanWorldManifestRecords(primary, undefined, extraRoots).manifests.find(world => world.id === theme) ?? null
}

export function discoverWorldPackRecords(house: string | WorldScanOptions): WorldPackScan {
  const { primary, fallback, extraRoots } = resolveWorldScanRoots(house)
  const scan = packFiles.scanWorldManifestRecords(primary, fallback, extraRoots)
  const trusted = readWorldTrust(house)
  const records = scan.records.map(record => ({
    ...record,
    trusted: record.source === 'installed'
      ? matchesWorldTrust(record, trusted[record.manifest.id])
      : Boolean(record.manifest.render?.adapter || record.hasScripts),
  }))
  return { ...scan, records }
}

function readWorldTrust(house: string | WorldScanOptions) {
  const file = typeof house === 'string' ? undefined : house.trustedWorldsFile
    ?? (house.installDir ? join(resolve(house.installDir), '.trusted-worlds.json') : undefined)
  return readTrustedAdapters(file, WORLD_TRUST_ID_RE)
}

function matchesWorldTrust(record: Omit<WorldPackRecord, 'trusted'>, entry: TrustedAdapterEntry | undefined): boolean {
  const adapter = record.manifest.render?.adapter
  const files = entry?.files
  if (!record.hasScripts || !adapter || entry?.adapter !== adapter || !files || files[adapter] !== entry.sha256) return false
  const paths = Object.keys(files).sort()
  if (paths.length !== record.scriptFiles.length || paths.some((path, i) => path !== record.scriptFiles[i])) return false
  try {
    return record.scriptFiles.every(rel => adapterSha256Cached(join(record.dir, rel)) === files[rel])
  } catch {
    return false
  }
}

export function findWorldPackRecord(house: string | WorldScanOptions, worldId: string): WorldPackRecord | null {
  if (typeof worldId !== 'string' || !THEME_RE.test(worldId)) return null
  return discoverWorldPackRecords(house).records.find(record => record.manifest.id === worldId) ?? null
}

export function discoverWorldPacks(house: string | WorldScanOptions): WorldManifest[] {
  return discoverWorldPackRecords(house).manifests
}

export function listWorldCatalog(house: string | WorldScanOptions): WorldManifest[] {
  return discoverWorldPacks(house)
}

export function listWorldCatalogScan(
  house: string | WorldScanOptions,
): { manifests: WorldManifest[]; invalidIds: string[]; revisions: Record<string, string>; trustedAdapters: Record<string, string> } {
  const { records, manifests, invalidIds, revisions } = discoverWorldPackRecords(house)
  const trustedAdapters = Object.fromEntries(records.flatMap(({ manifest, trusted }) =>
    trusted && manifest.render?.adapter ? [[manifest.id, manifest.render.adapter]] : [],
  ))
  return { manifests, invalidIds, revisions: revisions ?? {}, trustedAdapters }
}

export function isPathInExtraWorldRoots(options: string | WorldScanOptions, targetFile: string): boolean {
  let realTarget: string
  try {
    realTarget = realpathSync(targetFile)
  } catch {
    return false
  }
  const { extraRoots } = resolveWorldScanRoots(options)
  for (const dir of extraRoots) {
    let realRoot: string
    try {
      realRoot = realpathSync(dir)
    } catch {
      continue
    }
    const rel = relative(realRoot, realTarget)
    if (rel === '' || (rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
      return true
    }
  }
  return false
}

export function worldThumbnail(record: Pick<WorldPackRecord, 'manifest' | 'dir'>, maxBytes = 1024 * 1024): string | null {
  const names = record.manifest.cover ? [record.manifest.cover] : ['cover', 'preview']
    .flatMap(base => ['png', 'jpg', 'jpeg', 'webp'].map(ext => base + '.' + ext))
  for (const name of names) {
    const mime = HOUSE_MIME_TYPES[extname(name).toLowerCase()]
    const file = packFiles.resolveWorldPackFile(record.dir, name)
    if (!file || !mime) continue
    try {
      if (statSync(file).size >= maxBytes) continue
      const bytes = readFileSync(file)
      if (bytes.length < maxBytes) return `data:${mime};base64,${bytes.toString('base64')}`
    } catch { /* The preview may have been removed. */ }
  }
  return null
}

const INERT_WORLD_ASSET_TYPES = new Set([
  '.json', '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ktx2', '.svg',
])

export function resolveServedWorldAsset(path: string, options: string | WorldScanOptions) {
  const match = /^\/worlds\/([a-z0-9][a-z0-9_-]{0,31})\/(.+)$/i.exec(path)
  if (!match || /%2f|%5c|%00/i.test(path)) return null
  try {
    const rel = decodeURIComponent(match[2]!)
    const extension = extname(rel).toLowerCase()
    const script = extension === '.js' || extension === '.mjs'
    if (!script && !INERT_WORLD_ASSET_TYPES.has(extension)) return null
    const record = findWorldPackRecord(options, match[1]!)
    if (!record || (script && (record.source !== 'installed' || !record.trusted || !record.scriptFiles.includes(rel)))) return null
    if (lstatSync(join(record.root, record.manifest.id)).isSymbolicLink()) return null
    const target = packFiles.resolveWorldPackFile(record.dir, rel)
    if (!target) return null
    const bytes = script ? readFileSync(target) : undefined
    if (bytes && adapterSha256(bytes) !== readWorldTrust(options)[record.manifest.id]?.files?.[rel]) return null
    return { target, extension, bytes }
  } catch { return null }
}

export function worldCatalog(options: string | WorldScanOptions) {
  const { manifests, invalidIds, revisions, trustedAdapters } = listWorldCatalogScan(options)
  return { ok: true, worlds: manifests, invalidIds, revisions, trustedAdapters }
}

export async function serveWorldRequest(
  req: IncomingMessage, res: ServerResponse, options: string | WorldScanOptions, cors: Record<string, string> = {},
): Promise<boolean> {
  if (req.method !== 'GET') return false
  const path = (req.url ?? '').split('?', 1)[0]!
  if (path === '/api/worlds') {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(worldCatalog(options)))
    return true
  }
  if (!/^\/worlds(?:[/%\\]|$)/i.test(path)) return false
  const asset = resolveServedWorldAsset(path, options)
  let content: Buffer | undefined
  try { if (asset) content = asset.bytes ?? await readFile(asset.target) } catch { /* Concurrent uninstall. */ }
  res.writeHead(content && asset ? 200 : 404, { ...cors, ...(content && asset ? {
    'Content-Type': HOUSE_MIME_TYPES[asset.extension] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ...(asset.extension === '.svg' ? { 'Content-Security-Policy': "sandbox; default-src 'none'" } : {}),
  } : {}) })
  res.end(content)
  return true
}

export function isContainedWorldAsset(houseDir: string, reqUrl: string, targetFile: string): boolean {
  if (!nonEmpty(houseDir)) return false
  return packFiles.isContainedWorldAsset(worldRoot(houseDir), reqUrl, targetFile)
}

export function resolveAvailableWorldIds(house: string | WorldScanOptions): Set<string> {
  return new Set(discoverWorldPacks(house).map(pack => pack.id))
}

function readWorldMetaFile(houseDir: string, theme: string): WorldMeta | null {
  if (!nonEmpty(houseDir) || !THEME_RE.test(theme)) return null
  const file = packFiles.resolveWorldPackChild(worldRoot(houseDir), theme, 'world-meta.json')
  if (!file) return null
  const raw = readJsonCached(file, metaCache)
  if (!isObj(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.regions)) return null

  const regions: WorldRegionMeta[] = []
  for (const item of raw.regions) {
    if (!isObj(item) || !nonEmpty(item.id) || !nonEmpty(item.landGroup)) continue
    regions.push({
      id: item.id.trim(),
      name: parseLocalized(item.name, item.id.trim()),
      ...(nonEmpty(item.about) ? { about: item.about.trim() } : {}),
      landGroup: item.landGroup.trim(),
      zones: strArray(item.zones),
      plots: strArray(item.plots),
    })
  }
  if (!regions.length) return null

  const districts: Record<string, string> = {}
  if (isObj(raw.districts)) {
    for (const [k, v] of Object.entries(raw.districts)) {
      if (nonEmpty(k) && nonEmpty(v)) districts[k.trim()] = v.trim()
    }
  }

  const plotZones: Record<string, string> = {}
  if (isObj(raw.plotZones)) {
    for (const [k, v] of Object.entries(raw.plotZones)) {
      if (nonEmpty(k) && nonEmpty(v)) plotZones[k.trim()] = v.trim()
    }
  }

  const transits: WorldTransitMeta[] = []
  if (Array.isArray(raw.transits)) {
    for (const item of raw.transits) {
      if (!isObj(item) || !Array.isArray(item.between) || item.between.length !== 2) continue
      const [a, b] = item.between
      if (!nonEmpty(a) || !nonEmpty(b)) continue
      const mode = item.mode === 'ferry' || item.mode === 'bridge' || item.mode === 'ropeway' || item.mode === 'walk'
        ? item.mode : 'walk'
      const docks: Record<string, string> = {}
      if (isObj(item.docks)) {
        for (const [k, v] of Object.entries(item.docks)) {
          if (nonEmpty(k) && nonEmpty(v)) docks[k.trim()] = v.trim()
        }
      }
      transits.push({
        between: [a.trim(), b.trim()],
        mode,
        ...(nonEmpty(item.vesselPlot) ? { vesselPlot: item.vesselPlot.trim() } : {}),
        ...(Object.keys(docks).length ? { docks } : {}),
        ...(nonEmpty(item.defaultVesselName) ? { defaultVesselName: item.defaultVesselName.trim() } : {}),
      })
    }
  }

  const outdoorSpots: WorldOutdoorSpotMeta[] = []
  if (Array.isArray(raw.outdoorSpots)) {
    for (const item of raw.outdoorSpots) {
      if (!isObj(item) || !nonEmpty(item.id) || !nonEmpty(item.label)) continue
      outdoorSpots.push({
        id: item.id.trim(),
        label: item.label.trim(),
        ...(nonEmpty(item.region) ? { region: item.region.trim() } : {}),
        ...(nonEmpty(item.sense) ? { sense: item.sense.trim() } : {}),
      })
    }
  }

  return {
    schemaVersion: 1,
    theme: nonEmpty(raw.theme) ? raw.theme.trim() : theme,
    name: parseLocalized(raw.name, theme),
    ...(nonEmpty(raw.about) ? { about: raw.about.trim() } : {}),
    regions,
    districts,
    plotZones,
    transits,
    outdoorSpots,
  }
}

/**
 * 优先读取 `js/world-map/<theme>/world.json`，其次读取同目录的 `world-meta.json`。
 * 缺失时优雅回退到默认世界 `rainshore-town`（可通过 `fallbackTheme: null` 显式关闭回退）。
 */
export function loadWorldMeta(
  house: string | WorldScanOptions,
  theme: string = FALLBACK_THEME,
  opts?: { fallbackTheme?: string | null },
): WorldMeta | null {
  const houseDir = getHouseDir(house)
  if (!nonEmpty(houseDir) || !THEME_RE.test(theme)) return null
  const manifest = loadWorldManifest(houseDir, theme, { bundledFallback: false })
  if (manifest) return mapEngine.deriveWorldMeta(manifest)
  const primary = readWorldMetaFile(houseDir, theme)
  if (primary) return primary
  if (typeof house !== 'string') {
    const discovered = loadWorldManifest(house, theme)
    if (discovered) return mapEngine.deriveWorldMeta(discovered)
  }
  const fallback = opts && 'fallbackTheme' in opts ? opts.fallbackTheme : FALLBACK_THEME
  if (fallback && fallback !== theme && THEME_RE.test(fallback)) {
    const fallbackManifest = loadWorldManifest(house, fallback, { bundledFallback: typeof house !== 'string' })
    return fallbackManifest ? mapEngine.deriveWorldMeta(fallbackManifest) : readWorldMetaFile(houseDir, fallback)
  }
  return null
}

/**
 * 若大世界自身声明了 spots（一体式可居住世界），构造供后端感官/解析/点位校验使用的空间描述（仅内部只读使用，scene 状态仍保持 ''）。
 */
export function buildWorldLivingSpace(meta: WorldMeta | null | undefined): SceneManifest | null {
  if (!meta?.spots?.length) return null
  const roomSpots = new Map<string, SceneSpot>()
  for (const spot of meta.spots) {
    if (spot.room && !roomSpots.has(spot.room)) roomSpots.set(spot.room, spot)
  }
  const rooms: SceneRoom[] = [...roomSpots.entries()].map(([id, first]) => ({
    id,
    name: meta.districts[id] || id,
    ...(first.floor !== undefined ? { floor: first.floor } : {}),
    defaultSpot: first.id,
  }))
  const defaultSpot = meta.spots.some(s => s.id === meta.defaultSpot)
    ? meta.defaultSpot!
    : meta.spots[0]!.id
  return {
    schemaVersion: 1,
    id: `__world__:${meta.theme}`,
    name: meta.name,
    defaultSpot,
    camera: { position: [0, 12, 15], target: [0, 0, 0], fov: 40 },
    bounds: { min: [-100, -10, -100], max: [100, 100, 100] },
    spots: meta.spots,
    ...(rooms.length ? { rooms } : {}),
    capabilities: {
      views: false,
      walls: false,
      roof: false,
      floors: false,
      dayNight: true,
      weather: ['clear', 'rain'],
      bedPose: meta.spots.some(s => s.pose === 'lie'),
      companionMirror: false,
      lightsAmbient: false,
    },
    ...(meta.about ? { about: meta.about } : {}),
    ...(meta.sensory ? { sensory: meta.sensory } : {}),
    revision: 0,
    path: '',
  }
}

function collectOtherThemePlotIds(house: string | WorldScanOptions): Record<string, Set<string>> {
  return Object.fromEntries(discoverWorldPacks(house).map(pack =>
    [pack.id, new Set(pack.plots.map(plot => plot.id))]))
}

export interface WorldLayoutDocument {
  version: 2
  updatedAt: string
  themes: Record<string, unknown>
}

function normalizeLayoutDoc(raw: unknown): WorldLayoutDocument | null {
  if (!isObj(raw)) return null
  const themes = isObj(raw.themes) ? { ...raw.themes } : {}
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.trim() : ''
  return { version: 2, updatedAt, themes }
}

/**
 * 读取当前生效的世界布局：若用户数据目录存在 data/world-layout.json，则与前端目录默认布局按 updatedAt 取较新者，
 * 既保护社区只读包目录（永不向 node_modules 写入），也允许在开发配置中同步布局。
 */
export function readMergedWorldLayout(houseDir: string, dataDir?: string): WorldLayoutDocument {
  const pkgFile = nonEmpty(houseDir) ? join(resolve(houseDir), 'js', 'world-map', 'world-layout.json') : ''
  const userFile = nonEmpty(dataDir) ? join(resolve(dataDir), 'world-layout.json') : ''
  const pkgDoc = pkgFile ? normalizeLayoutDoc(readJsonCached(pkgFile, layoutCache)) : null
  const userDoc = userFile ? normalizeLayoutDoc(readJsonCached(userFile, layoutCache)) : null

  if (pkgDoc && userDoc) {
    const pkgTime = Date.parse(pkgDoc.updatedAt) || 0
    const userTime = Date.parse(userDoc.updatedAt) || 0
    if (userTime > pkgTime) return userDoc
    if (pkgTime > userTime) return pkgDoc
    return Object.keys(userDoc.themes).length > 0 ? userDoc : pkgDoc
  }
  return userDoc ?? pkgDoc ?? { version: 2, updatedAt: '', themes: {} }
}

export function writeUserWorldLayoutAtomic(
  dataDir: string,
  houseDir: string,
  payload: unknown,
  opts: { baseUpdatedAt?: string; force?: boolean } = {},
): { ok: true; layout: WorldLayoutDocument } | { ok: false; status: number; error: string } {
  if (!nonEmpty(dataDir)) return { ok: false, status: 500, error: '未配置用户数据目录，无法保存世界布局' }
  if (!isObj(payload)) return { ok: false, status: 400, error: '世界布局配置必须为 JSON 对象' }
  const current = readMergedWorldLayout(houseDir, dataDir)
  if (!opts.force && typeof opts.baseUpdatedAt === 'string' && opts.baseUpdatedAt.trim() !== current.updatedAt) {
    return {
      ok: false,
      status: 409,
      error: '共享世界布局已被更新，请再点一次确认覆盖保存，或放弃草稿恢复最新版本。',
    }
  }
  const rawThemes = isObj(payload.themes) ? payload.themes : {}
  const themes: Record<string, unknown> = {}
  for (const [themeKey, bucket] of Object.entries(rawThemes)) {
    if (!THEME_RE.test(themeKey) || !isObj(bucket)) continue
    themes[themeKey] = {
      scenes: isObj(bucket.scenes) ? { ...bucket.scenes } : {},
      plots: isObj(bucket.plots) ? { ...bucket.plots } : {},
      props: Array.isArray(bucket.props) ? bucket.props.filter(isObj) : [],
      copies: Array.isArray(bucket.copies) ? bucket.copies.filter(isObj) : [],
    }
  }
  const nextUpdatedAt = new Date(Math.max(Date.now(), (Date.parse(current.updatedAt) || 0) + 1)).toISOString()
  const next: WorldLayoutDocument = { version: 2, updatedAt: nextUpdatedAt, themes }
  const dir = resolve(dataDir)
  const dst = join(dir, 'world-layout.json')
  const tmp = `${dst}.tmp-${process.pid}-${randomUUID()}`
  let wrote = false
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    wrote = true
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        renameSync(tmp, dst)
        wrote = false
        break
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if ((code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') && attempt < 2) {
          sleepSyncMs(15 * (attempt + 1))
          continue
        }
        throw err
      }
    }
    layoutCache.delete(dst)
    return { ok: true, layout: next }
  } catch (err) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : '保存世界布局失败' }
  } finally {
    if (wrote) {
      try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    }
  }
}

export function loadWorldLayoutOverrides(houseDir: string, theme = FALLBACK_THEME, dataDir?: string): Record<string, SceneLayoutOverride> {
  if (!nonEmpty(houseDir) || !THEME_RE.test(theme)) return {}
  const raw = readMergedWorldLayout(houseDir, dataDir)
  if (!isObj(raw.themes)) return {}
  const themeEntry = raw.themes[theme]
  if (!isObj(themeEntry) || !isObj(themeEntry.scenes)) return {}

  const out: Record<string, SceneLayoutOverride> = {}
  for (const [id, spec] of Object.entries(themeEntry.scenes)) {
    if (!nonEmpty(id) || !isObj(spec)) continue
    const hidden = spec.hidden === true
    const plot = !hidden && nonEmpty(spec.plot) ? spec.plot.trim() : undefined
    const zone = !hidden && nonEmpty(spec.zone) ? spec.zone.trim() : undefined
    if (hidden || plot || zone) {
      out[id.trim()] = {
        ...(hidden ? { hidden: true } : {}),
        ...(plot ? { plot } : {}),
        ...(zone ? { zone } : {}),
      }
    }
  }
  return out
}

function sceneDeclaredPlot(scene: SceneManifest, theme: string, meta: WorldMeta | null): string | undefined {
  const plot = scene.worldMap?.plot
  if (typeof plot === 'string' && plot.trim()) {
    const p = plot.trim()
    if (!meta || Object.hasOwn(meta.plotZones, p)) return p
    return undefined
  }
  if (isObj(plot)) {
    const pick = plot[theme]
    if (nonEmpty(pick)) {
      const p = pick.trim()
      if (!meta || Object.hasOwn(meta.plotZones, p)) return p
    }
  }
  return undefined
}

function sceneDeclaredZone(scene: SceneManifest, theme: string, meta: WorldMeta | null): string | undefined {
  const zone = scene.worldMap?.zone
  if (typeof zone === 'string' && zone.trim()) {
    const z = zone.trim()
    if (!meta || Object.hasOwn(meta.districts, z)) return z
    return undefined
  }
  if (isObj(zone)) {
    const pick = zone[theme]
    if (nonEmpty(pick)) {
      const z = pick.trim()
      if (!meta || Object.hasOwn(meta.districts, z)) return z
    }
  }
  return undefined
}

export function resolveScenePlacements(
  scenes: readonly SceneManifest[],
  meta: WorldMeta | null,
  overrides: Readonly<Record<string, SceneLayoutOverride>> = {},
): Map<string, SceneWorldPlacement> {
  const map = new Map<string, SceneWorldPlacement>()
  const theme = meta?.theme ?? FALLBACK_THEME
  for (const scene of scenes) {
    const ov = overrides[scene.id]
    if (ov?.hidden === true) {
      map.set(scene.id, { sceneId: scene.id, hidden: true })
      continue
    }
    const plot = ov?.plot ?? sceneDeclaredPlot(scene, theme, meta)
    const zone = ov?.zone ?? (plot && meta?.plotZones[plot]) ?? sceneDeclaredZone(scene, theme, meta)
    const region = meta?.regions.find(r => (plot && r.plots.includes(plot)) || (zone && r.zones.includes(zone)))
    const districtName = zone ? meta?.districts[zone] : undefined
    map.set(scene.id, {
      sceneId: scene.id,
      ...(plot ? { plot } : {}),
      ...(zone ? { zone } : {}),
      ...(districtName ? { districtName } : {}),
      ...(region ? { regionId: region.id, regionName: sceneName(region.name), landGroup: region.landGroup } : {}),
    })
  }
  return map
}

export function resolveWorldFacts(theme: WorldMapThemeId, house: string | WorldScanOptions, dataDir: string, scenes: readonly SceneManifest[]) {
  const houseDir = getHouseDir(house)
  const record = findWorldPackRecord(house, theme)
  const manifest = record?.manifest
  const baseMeta: WorldMeta = manifest ? mapEngine.deriveWorldMeta(manifest) : {
    schemaVersion: 1, theme, name: theme, regions: [], districts: {}, plotZones: {}, transits: [], outdoorSpots: [],
  }
  const localManifestAbsent = packFiles.readWorldPackFile(worldRoot(houseDir), theme).state === 'absent'
  const localLegacyMeta = localManifestAbsent && record?.source !== 'installed' ? readWorldMetaFile(houseDir, theme) : null
  const meta: WorldMeta = localLegacyMeta ? {
    ...baseMeta,
    name: localLegacyMeta.name,
    ...(localLegacyMeta.about ? { about: localLegacyMeta.about } : {}),
    regions: localLegacyMeta.regions.length ? localLegacyMeta.regions : baseMeta.regions,
    districts: Object.keys(localLegacyMeta.districts).length ? { ...baseMeta.districts, ...localLegacyMeta.districts } : baseMeta.districts,
    transits: localLegacyMeta.transits.length ? localLegacyMeta.transits : baseMeta.transits,
    outdoorSpots: localLegacyMeta.outdoorSpots.length ? localLegacyMeta.outdoorSpots : baseMeta.outdoorSpots,
  } : baseMeta
  const savedBucket = readMergedWorldLayout(houseDir, dataDir).themes[theme]
  const resolved: MapFacts = manifest
    ? mapEngine.resolveWorldMapFacts(manifest, scenes, savedBucket, { otherThemePlotIds: collectOtherThemePlotIds(house) })
    : { placements: new Map(), journeyKinds: () => [] }
  const placements = new Map<string, SceneWorldPlacement>()
  for (const scene of scenes) {
    const placement = resolved.placements.get(scene.id)
    const region = meta.regions.find(r => (placement?.zone && r.zones.includes(placement.zone))
      || (manifest && placement?.plot && r.plots.includes(placement.plot)))
    placements.set(scene.id, {
      sceneId: scene.id,
      ...placement,
      ...(region ? { regionId: region.id, regionName: sceneName(region.name), landGroup: region.landGroup } : {}),
    })
  }
  return { meta, placements, journeyKinds: resolved.journeyKinds }
}

export function buildTransitPhrase(
  fromScene: SceneManifest | undefined,
  toScene: SceneManifest,
  scenes: readonly SceneManifest[],
  meta: WorldMeta | null,
  placements: ReadonlyMap<string, SceneWorldPlacement>,
  routeKinds?: readonly string[],
): string {
  if (!meta || !fromScene || fromScene.id === toScene.id || routeKinds?.length === 0) return ''
  const fromP = placements.get(fromScene.id)
  const toP = placements.get(toScene.id)
  if (!fromP || !toP) return ''

  const fromLabel = fromP.districtName ?? fromP.regionName ?? sceneName(fromScene.name)
  const toRegion = toP.regionName ?? toP.districtName ?? ''
  const fromGroup = fromP.landGroup
  const toGroup = toP.landGroup

  // 优先识别「登船 / 靠岸下船」（即便船泊位 SE4 与目标岛上场景如 SE1 同属一个 landGroup，也要准确描述登船/下船）
  const vesselTransit = meta.transits.find(
    t => t.mode === 'ferry' && t.vesselPlot && (toP.plot === t.vesselPlot || fromP.plot === t.vesselPlot),
  )
  if (vesselTransit) {
    const vesselScene = scenes.find(s => placements.get(s.id)?.plot === vesselTransit.vesselPlot)
    const vesselName = vesselScene ? sceneName(vesselScene.name) : (vesselTransit.defaultVesselName ?? '渡轮')
    const fromDock = fromGroup ? vesselTransit.docks?.[fromGroup] : undefined
    const toDock = toGroup ? vesselTransit.docks?.[toGroup] : undefined
    if (toP.plot === vesselTransit.vesselPlot && (!routeKinds || routeKinds.includes('board'))) {
      return fromDock
        ? `从${fromLabel}走到${fromDock}，登上了${vesselName}，`
        : `从${fromLabel}登上了${vesselName}，`
    }
    if (fromP.plot === vesselTransit.vesselPlot && (!routeKinds || routeKinds.includes('disembark'))) {
      return toDock
        ? `从${vesselName}靠岸${toDock}走上岸，`
        : `从${vesselName}下了船，`
    }
  }

  const matchBetween = (a?: string, b?: string) => a && b && a !== b
    ? meta.transits.find(
      t => (t.between[0] === a && t.between[1] === b)
        || (t.between[1] === a && t.between[0] === b),
    )
    : undefined

  const transit = matchBetween(fromGroup, toGroup) ?? matchBetween(fromP.regionId, toP.regionId)
  if (transit) {
    const fromDock = (fromGroup && transit.docks?.[fromGroup]) || (fromP.regionId && transit.docks?.[fromP.regionId])
    if (transit.mode === 'ferry' && (!routeKinds || routeKinds.includes('sail'))) {
      const vesselScene = transit.vesselPlot
        ? scenes.find(s => placements.get(s.id)?.plot === transit.vesselPlot)
        : undefined
      const vesselName = vesselScene ? sceneName(vesselScene.name) : (transit.defaultVesselName ?? '渡轮')
      return fromDock
        ? `从${fromLabel}经${fromDock}乘${vesselName}跨过海湾，`
        : `从${fromLabel}乘${vesselName}跨过海湾，`
    }
    if (transit.mode === 'ropeway' && (!routeKinds || routeKinds.includes('ropeway'))) {
      const cable = transit.defaultVesselName ?? '索道'
      return fromDock
        ? `从${fromLabel}经${fromDock}乘${cable}前往${toRegion || '对岸'}，`
        : `从${fromLabel}乘${cable}越过山谷，`
    }
    if (transit.mode === 'bridge' && (!routeKinds || routeKinds.includes('bridge'))) {
      return fromDock
        ? `从${fromLabel}经${fromDock}过桥前往${toRegion || '对岸'}，`
        : `从${fromLabel}走过跨海大桥，`
    }
  }

  if (routeKinds && routeKinds.some(kind => kind !== 'walk')) return ''
  if (fromP.regionId && toP.regionId && fromP.regionId !== toP.regionId && toRegion) {
    return `从${fromP.regionName ?? fromLabel}沿街走到${toRegion}，`
  }
  if (fromP.districtName && toP.districtName && fromP.districtName !== toP.districtName) {
    return `从${fromP.districtName}沿街走到${toP.districtName}，`
  }
  return ''
}
