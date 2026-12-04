import { PetAppearanceProbe, type PetAppearance } from './pet-appearance.ts'
/**
 * 「雨的世界」World（路线 A 旁路同步底座 + 路线 B 居住感知与双层感官反馈）。
 *
 * - 底层自动同步（路线 A 底座）：outputTap() 截获桌宠 pet_say / pet_ask / pet_act / pet_set 及书房文件读写，
 *   只读同步 <dataDir>/life.json 与每 30 分钟现实天气；
 * - 路线 B（aware=true）：注入 ENV_PROMPT.md 场景与衣橱说明，注册 house_go 自主移动/换装/自言自语工具，
 *   返回第一层「当场感官回执」，并在变天落雨或久待入夜亮灯时经 pushDeferred(piggyback) 捎送第二层「静默环境微感」（绝不单独唤醒）。
 */
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  BlobInput,
  EventEnvelope,
  OutputTap,
  RunPhase,
  ToolDef,
  ToolOutcome,
  World,
  WorldHost,
  WorldWebUiDecl,
} from 'cortico/core/types.ts'
import type { Language } from 'cortico/core/language.ts'
import { buildCreatorKitZip, CREATOR_KIT_FILENAME, creatorKitPrompts } from './creator-kit.ts'
import { houseConfigGroups, normalizeWorldMapThemeId, resolveDefaultHouseDir, WORLD_THEME_ID_RE, type HouseConfigSection, type WorldMapThemeId, visitorHelperUrl } from './config.ts'
import { findInstalledFigure, isDesktopPetWebDir, resolveDesktopPetWebDir, scanSharedFigures, type InstalledFigurePack, type OutfitSelection } from './figures.ts'
import {
  DEFAULT_PACK_CATALOG_MIRRORS,
  DEFAULT_PACK_CATALOG_URL,
  downloadRemoteCatalogZip,
  fetchRemotePackCatalog,
  hydrateRemoteCatalogCovers,
  readBundledStarterCatalog,
  readBundledStarterZip,
  resolveDefaultStarterPacksDir,
  type CatalogPackKind,
  type PackCatalogResult,
  type RemoteCoverCacheEntry,
  type SceneCatalogItem,
  type SceneCatalogResult,
} from './scene-catalog.ts'

/** 与本机扩展版 Cortico 的 WorldDeliveryContext / WorldDeliverySupplement 保持结构兼容，同时确保可针对官方 Coopanion 内核零错误通过 tsc。 */
export interface HouseDeliveryContext {
  readonly events: readonly EventEnvelope[]
  readonly signal?: AbortSignal
}
export interface HouseDeliverySupplement {
  readonly type: string
  readonly text: string
  readonly sourceCursors: readonly number[]
}
import {
  cleanPetSayScript,
  DESKTOP_WAKING_MOTIONS,
  extractPostureFromActions,
  extractScriptPosture,
  extractStudyBookmark,
  mapCrossSceneActivity,
  mapSceneActivity,
  resolveSceneByQuery,
  resolveSceneTarget,
  sceneRoomName,
  supportsBedPose,
  supportsStudyNote,
  resolveDesktopFigureSelection,
  normalizePetAction,
  shortActivityText,
  SPOT_ROOM,
  type BedPose,
} from './mapper.ts'
import {
  buildAmbientTransitionLine,
  buildCatalogChangeBrief,
  buildExternalSwitchBrief,
  buildSensoryReceipt,
  buildSessionLocationBrief,
  formatSceneLayout,
  formatScenePeek,
  formatWardrobeSummary,
  formatWorldCatalog,
  outfitShortName,
  resolveHouseTarget,
  resolveOutfitSelection,
  SPOT_DETAILS,
} from './sensory.ts'
import { PACK_ID_RE, scanScenes, sceneName, sceneThumbnail, selectDefaultScene, type SceneManifest, type SceneScanOptions } from './scene-registry.ts'
import { decodeBase64Bytes, IMPORT_MAX_RAW_BYTES, SceneImporter, THUMB_MAX } from './scene-import.ts'
import { filesFromZip, IMPORT_MAX_ENTRIES, IMPORT_MAX_FILE_BYTES } from './zip.ts'
import { HouseServer, type ExternalStatePatchResult, type HouseLivePayload } from './server.ts'
import { HOUSE_CHAT, type ChatSend } from './chat-mirror.ts'
import { HOUSE_GO_SPEC, HOUSE_LOOK_SPEC } from './tools.ts'
import { BROWSER_MISSING_MESSAGE, captureHouseLook } from './look-capture.ts'
import { fetchRealWeather, type WeatherSnapshot } from './weather.ts'
import { buildTransitPhrase, buildWorldLivingSpace, discoverWorldPackRecords, mapEngine, resolveAvailableWorldIds, resolveWorldFacts, worldThumbnail, type WorldScanOptions } from './world-meta.ts'
import { canExportWorld, PROTECTED_WORLD_IDS, recoverInterruptedWorldInstalls, WORLD_THUMB_MAX, WorldImporter } from './world-import.ts'

const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url))

function importRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('场景操作参数无效')
  return value as Record<string, unknown>
}

function sceneIdArg(value: unknown): string {
  if (typeof value !== 'string' || !PACK_ID_RE.test(value)) throw new Error('场景 ID 无效')
  return value
}

function sceneIdsArg(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > IMPORT_MAX_ENTRIES) throw new Error('场景 ID 列表无效')
  return value.map(sceneIdArg)
}

function worldIdArg(value: unknown): string {
  if (typeof value !== 'string' || !WORLD_THEME_ID_RE.test(value)) throw new Error('世界 ID 无效')
  return value
}

function worldIdsArg(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > IMPORT_MAX_ENTRIES) throw new Error('世界 ID 列表无效')
  return value.map(worldIdArg)
}

function importToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw new Error('导入预览令牌无效')
  return value
}

interface WorldCatalogBaseline {
  theme: string
  sceneIds: string[]
}

interface WorldLocation {
  scene: string
  spot: string
}

export interface PersistedHouseState {
  version?: number
  scene: string
  spot: string
  room: string
  activity: string
  emoji: string
  outfit: string
  figureScheme?: string
  outfitAtMs?: number
  source: 'self' | 'life' | 'tool' | 'sleep' | 'idle'
  bedPose?: BedPose
  bedPoseAtMs?: number
  sinceMs: number
  activityThroughMs: number
  selectedInBatch?: boolean
  updatedAtMs: number
  studyNote?: string
  studyNoteAtMs?: number
  ambientDay?: string
  ambientCount?: number
  lastAmbientAtMs?: number
  duskNotedDay?: string
  knownSceneIds?: string[]
  knownWorldCatalog?: WorldCatalogBaseline
  activeMapTheme?: WorldMapThemeId
  worldLocations?: Partial<Record<WorldMapThemeId, WorldLocation>>
}

interface LifeJsonSnapshot {
  activity?: string
  activityUntil?: number
  activitySetAt?: number
}

export interface HouseLogEntry {
  at: string
  kind: 'move' | 'self' | 'user' | 'say' | 'act' | 'outfit' | 'note' | 'weather' | 'ambient'
  summary: string
}

export interface HouseWorldOptions {
  cfg: HouseConfigSection
  dataDir: string
  botDir?: string
  repoRoot?: string
  desktopPetWebDir?: string
  starterPacksDir?: string
  timezone: string
  botName: string
  fetchImpl?: typeof fetch
}

const STATE_FILE = 'house.json'
const TICK_MS = 12_000
const DESKTOP_SYNC_MS = 1_500
const ACTION_STAGGER_MS = 450
const WEATHER_TTL_MS = 30 * 60_000
const WEATHER_STALE_MS = 3 * WEATHER_TTL_MS
const WEATHER_BACKOFF_MS = [60_000, 120_000, 300_000, 600_000] as const
const STUDY_NOTE_TTL_MS = 12 * 3600_000
const AMBIENT_COOLDOWN_MS = 60 * 60_000
const AMBIENT_PENDING_TTL_MS = 60 * 60_000
type AmbientNote = { kind: 'rain-start' | 'dusk-lamps'; scene: string; weatherDesc?: string; queuedAtMs: number }
interface InFlightBrief {
  externalSwitchSeq?: number
  locationBriefSeq?: number
  catalogUpdate?: { before: WorldCatalogBaseline; after: WorldCatalogBaseline }
}
interface InFlightAmbient {
  dayKey: string
  at: number
  line: string
}
interface TentativePetSet {
  at: number
  outfit: string
  scheme?: string
}
interface PendingStudyBookmark {
  note: string
  path?: string
  at: number
}
interface LateBedPoseWindow {
  sceneId: string
  spot: string
  minSetAt: number
  maxSetAt: number
}

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) { /* fallback spin */ }
  }
}

interface DesktopPosture {
  pose: 'sit' | 'sleep' | 'wake'
  at: number
}

interface PostureChannel {
  current?: DesktopPosture
  events: EventEmitter<{ posture: [DesktopPosture] }>
}

// Strictly read-only optional passive listener for Desktop Pet posture events; never patches, wraps, or alters Desktop Pet or host methods.
const postureKey = Symbol.for('cortico.desktop-pet.posture.v1')
const postureChannels = globalThis as typeof globalThis & {
  [postureKey]?: WeakMap<WorldHost['store'], PostureChannel>
}

function localHourInZone(nowMs: number, timezone: string, includeMinutes = false): number {
  const date = new Date(nowMs)
  const localHour = date.getHours() + (includeMinutes ? date.getMinutes() / 60 : 0)
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour12: false,
      hour: '2-digit',
      ...(includeMinutes ? { minute: '2-digit' } : {}),
    }).formatToParts(date)
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '12')
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
    return Number.isFinite(h) ? h % 24 + m / 60 : localHour
  } catch {
    return localHour
  }
}

function localDayKey(nowMs: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowMs))
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10)
  }
}

export class HouseWorld implements World {
  readonly id = 'house'
  private readonly cfg: HouseConfigSection
  private readonly dataDir: string
  private readonly botDir: string
  private readonly petAppearance = new PetAppearanceProbe()
  private readonly timezone: string
  private readonly botName: string
  private readonly sceneImporter: SceneImporter
  private readonly worldImporter: WorldImporter
  private host: WorldHost | null = null
  private server: HouseServer | null = null
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private desktopSyncTimer: ReturnType<typeof setInterval> | null = null
  private stopWatchingPosture?: () => void
  private desktopPosture: { pose: 'sit' | 'sleep'; at: number; scene: string; spot: string } | null = null
  private staggerTimers = new Set<ReturnType<typeof setTimeout>>()
  private state: PersistedHouseState
  private lastLifeMtime = -1
  private lifeSnapshot: LifeJsonSnapshot | null = null
  private lastStoreCursor = -1
  private readonly desktopPetWebDir: string
  private batchActive = false
  private batchBoundaryDirty = false
  private persistDirty = false
  private pendingLateBedWindow: LateBedPoseWindow | null = null
  private recentLogs: HouseLogEntry[] = []
  private weatherSnap: WeatherSnapshot | null = null
  private lastWeatherCity = ''
  private weatherFetching = false
  private lastWeatherAttemptMs = 0
  private weatherFailCount = 0
  private weatherRequestSeq = 0
  private readonly starterPacksDir: string
  private cachedRemoteCatalog: SceneCatalogItem[] = []
  private cachedRemoteWorldCatalog: SceneCatalogItem[] = []
  private readonly remoteCoverCache = new Map<string, RemoteCoverCacheEntry>()
  private readonly fetchImpl?: typeof fetch
  private pendingAmbient: AmbientNote | null = null
  private inFlightAmbient: InFlightAmbient | null = null
  private contextBriefQueued = false
  private needsLocationBrief = false
  private locationBriefSeq = 0
  private pendingExternalSwitch: 'scene' | 'world' | null = null
  private externalSwitchSeq = 0
  private inFlightBrief: InFlightBrief | null = null
  private tentativePetSet: TentativePetSet | null = null
  private pendingStudyBookmark: PendingStudyBookmark | null = null
  private lastBotConfigMtime = -1
  private lastObservedDesktopSkinKey: string | null = null
  private saySeq = 0
  private sayAt?: string
  private lastObservedHour: number | null = null
  private lookCapture: AbortController | null = null

  constructor(opts: HouseWorldOptions) {
    this.cfg = opts.cfg
    this.dataDir = opts.dataDir
    this.botDir = opts.botDir || opts.dataDir
    this.timezone = opts.timezone
    this.botName = opts.botName?.trim() || ''
    this.fetchImpl = opts.fetchImpl
    this.starterPacksDir = opts.starterPacksDir ? resolve(opts.starterPacksDir) : resolveDefaultStarterPacksDir()
    this.desktopPetWebDir = resolveDesktopPetWebDir({
      explicit: opts.desktopPetWebDir,
      repoRoot: opts.repoRoot,
      botDir: opts.botDir,
    })
    const world = this
    this.sceneImporter = new SceneImporter({
      get installDir() { return world.installScenesDir() },
      get trustedAdaptersFile() { return world.trustedAdaptersPath() },
      existingScenes: () => scanScenes(this.sceneScanOptions()).scenes,
    })
    this.worldImporter = new WorldImporter({
      get installDir() { return world.installWorldsDir() },
      get trustedWorldsFile() { return world.trustedWorldsFile },
      get houseDir() { return world.effectiveHouseDir() },
      existingWorlds: () => discoverWorldPackRecords(this.worldScanOptions()).records,
      invalidWorldIds: () => discoverWorldPackRecords(this.worldScanOptions()).invalidIds,
    })
    const now = Date.now()
    const defaultLook = resolveOutfitSelection(opts.cfg.defaultOutfit) ?? { outfit: 'coo' }
    const initial = this.defaultScene()
    const initialTheme = normalizeWorldMapThemeId(opts.cfg.defaultMapTheme, resolveAvailableWorldIds(this.worldScanOptions()))
    const initialWorldSpace = !initial ? this.activeWorldLivingSpace(initialTheme) : null
    const initialSpot = initial?.defaultSpot ?? initialWorldSpace?.defaultSpot ?? ''
    const initialRoom = (initial ?? initialWorldSpace)?.spots.find(s => s.id === initialSpot)?.room ?? ''
    this.state = {
      version: 2,
      scene: initial?.id ?? '',
      spot: initialSpot,
      room: initialRoom,
      activity: '',
      emoji: initial?.id === 'courtyard' ? SPOT_DETAILS[initial.defaultSpot]?.emoji ?? '🏡' : '',
      outfit: defaultLook.outfit,
      figureScheme: defaultLook.scheme,
      source: 'idle',
      sinceMs: now,
      activityThroughMs: 0,
      updatedAtMs: now,
    }
  }

  private effectiveHouseDir(): string {
    return this.cfg.houseDir?.trim() || resolveDefaultHouseDir()
  }

  private worldTitle(en = false): string {
    if (!this.botName) return en ? "Rain's World" : '雨的世界'
    if (en) return `${this.botName}'s World`
    return /[A-Za-z0-9]$/.test(this.botName) ? `${this.botName} 的世界` : `${this.botName}的世界`
  }

  /**
   * aware=true 时返回恒定的世界名变量以零抖动渲染 ENV_PROMPT.md（保护系统前缀缓存不失灵）；
   * aware=false 时返回 null（退回路线 A，0 Token）。
   */
  envPromptVars(): Record<string, string> | null {
    return this.cfg.aware ? { 'house.world': this.worldTitle(false) } : null
  }

  /** aware=true 时提供世界交互与只读查看工具。 */
  tools(): ToolDef[] {
    if (!this.cfg.aware) return []
    return [
      {
        ...HOUSE_GO_SPEC,
        handler: async (args) => this.executeHouseGo(args, Date.now()),
      },
      {
        ...HOUSE_LOOK_SPEC,
        interruptible: true,
        handler: async (args, ctx) => this.executeHouseLook(args, ctx.signal),
      },
    ]
  }

  outputTap(): OutputTap {
    return {
      externalizes: () => false,
      onEvent: (event) => {
        if (
          event.type !== 'response.output_item.done' ||
          event.item?.type !== 'function_call' ||
          event.item.status !== 'completed' ||
          typeof event.item.name !== 'string' ||
          typeof event.item.arguments !== 'string' ||
          event.item.arguments.length > 65536
        ) {
          return
        }
        let args: Record<string, unknown>
        try {
          const parsed = JSON.parse(event.item.arguments)
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
          args = parsed as Record<string, unknown>
        } catch {
          return
        }
        this.handleObservedToolCall(event.item.name, args)
      },
    }
  }

  onRunPhase(phase: RunPhase): void {
    this.syncFromDesktopHistory(false)
    this.batchActive = phase.state !== 'idle' && phase.state !== 'handoff'
    if (!this.batchActive) {
      const now = Date.now()
      this.reconcilePendingPetSet(now)
      this.commitPendingStudyBookmark(now)
    }
    if (this.batchActive || !this.state.selectedInBatch) return
    this.state.selectedInBatch = false
    this.batchBoundaryDirty = true
    const parsed = Date.parse(phase.enteredAt)
    const now = Number.isFinite(parsed) ? parsed : Date.now()
    this.reconcileActivity(now, true)
  }

  onHandoffEnded(): void {
    if (this.cfg.aware) {
      this.needsLocationBrief = true
      this.locationBriefSeq++
      this.queueContextBrief()
    }
  }

  private hasCatalogDiff(scenes?: readonly SceneManifest[]): boolean {
    const { meta, mappedScenes } = this.resolveWorldContext(scenes ?? scanScenes(this.sceneScanOptions()).scenes)
    const { sceneIds } = this.worldCatalogBaseline(meta.theme, mappedScenes)
    return sceneIds.length !== mappedScenes.length || mappedScenes.some(scene => !sceneIds.includes(scene.id))
  }

  private worldCatalogBaseline(theme: string, scenes: readonly SceneManifest[]): WorldCatalogBaseline {
    const previous = this.state.knownWorldCatalog
    if (previous?.theme === theme) return previous
    // Old saves tracked all installed packs. Start the scoped catalog quietly.
    const baseline = { theme, sceneIds: scenes.map(scene => scene.id) }
    this.state.knownWorldCatalog = baseline
    this.savePersisted()
    return baseline
  }

  private buildPendingContextBrief(): { text: string; brief: InFlightBrief } | null {
    const { scenes } = scanScenes(this.sceneScanOptions())
    const scene = this.activeScene(scenes)
    const { meta, placements, mappedScenes } = this.resolveWorldContext(scenes)
    const worldSpace = buildWorldLivingSpace(meta)
    const lines: string[] = []
    const brief: InFlightBrief = {}

    if (this.pendingExternalSwitch && (scene || (!this.state.scene && worldSpace))) {
      lines.push(buildExternalSwitchBrief({
        scene,
        worldSpace: !scene ? worldSpace : null,
        spot: this.state.spot,
        meta: scene ? (placements.get(scene.id)?.plot ? meta : null) : meta,
        worldChanged: this.pendingExternalSwitch === 'world',
      }))
      brief.externalSwitchSeq = this.externalSwitchSeq
      brief.locationBriefSeq = this.locationBriefSeq
    } else if ((this.pendingExternalSwitch || this.needsLocationBrief) && (scene || !this.state.scene)) {
      const dynamicFigures = this.getInstalledFigures()
      const outfitLabel = outfitShortName(this.state.outfit, dynamicFigures, this.state.figureScheme)
      lines.push(buildSessionLocationBrief({
        scene,
        worldSpace: !this.state.scene ? worldSpace : null,
        spot: this.state.spot,
        outfitLabel,
        weather: this.weatherSnap?.weather ?? 'clear',
        weatherDesc: this.weatherSnap?.desc,
        meta,
        placements,
      }))
      brief.locationBriefSeq = this.locationBriefSeq
      if (this.pendingExternalSwitch) brief.externalSwitchSeq = this.externalSwitchSeq
    }

    const before = this.worldCatalogBaseline(meta.theme, mappedScenes)
    const sceneIds = mappedScenes.map(scene => scene.id)
    const added = mappedScenes.filter(scene => !before.sceneIds.includes(scene.id))
    const removedIds = before.sceneIds.filter(id => !sceneIds.includes(id))
    if (added.length || removedIds.length) {
      lines.push(buildCatalogChangeBrief({ scenes: mappedScenes, added, removedIds, meta }))
      brief.catalogUpdate = { before, after: { theme: meta.theme, sceneIds } }
    }

    if (!lines.length) return null
    return { text: lines.join('\n'), brief }
  }

  /**
   * 通过官方标准 pushDeferred(piggyback) 排队 [house] 顺风车，确保官方 Coopanion / 独立 Cortico
   * 无需私有 onBeforeContextDelivery 钩子即可原生投递位置锚点、目录变动与外部切场事实（绝不单独唤醒）。
   */
  private queueContextBrief(scenes?: readonly SceneManifest[]): void {
    if (!this.cfg.aware || !this.host?.pushDeferred || this.contextBriefQueued) return
    if (!this.pendingExternalSwitch && !this.needsLocationBrief && !this.hasCatalogDiff(scenes)) return
    this.contextBriefQueued = true
    this.host.pushDeferred(
      {
        type: 'house.context',
        origin: 'internal',
        senderKey: this.id,
        render: () => this.renderDeferredContextBrief(),
      },
      { trigger: 'piggyback' },
    )
  }

  private renderDeferredContextBrief(): string | null {
    this.contextBriefQueued = false
    if (!this.cfg.aware || this.inFlightBrief) return null
    const built = this.buildPendingContextBrief()
    if (!built) return null
    this.inFlightBrief = built.brief
    return built.text
  }

  onBeforeContextDelivery(ctx: HouseDeliveryContext): readonly HouseDeliverySupplement[] | null {
    if (!this.cfg.aware || !ctx.events.length) return null
    // 若同批已通过标准 pushDeferred(piggyback) 生成了 house.context，直接跳过避免重复投递
    if (this.inFlightBrief || ctx.events.some(e => e.type === 'house.context' && e.source === this.id)) return null
    const firstCursor = ctx.events[0]?.cursor
    if (typeof firstCursor !== 'number') return null

    const built = this.buildPendingContextBrief()
    if (!built) return null
    this.inFlightBrief = built.brief
    return [{
      type: 'house.context',
      text: built.text,
      sourceCursors: [firstCursor],
    }]
  }

  onEventsSettled(events: readonly EventEnvelope[], outcome: 'delivered' | 'discarded' = 'delivered'): void {
    if (events.some((e) => e.type === 'house.ambient' && e.source === this.id)) {
      this.pendingAmbient = null
      const amb = this.inFlightAmbient
      this.inFlightAmbient = null
      if (outcome === 'delivered' && amb) {
        const usedToday = this.state.ambientDay === amb.dayKey ? (this.state.ambientCount ?? 0) : 0
        this.state.ambientDay = amb.dayKey
        this.state.ambientCount = usedToday + 1
        this.state.lastAmbientAtMs = amb.at
        this.savePersisted()
        this.pushLog('ambient', amb.line)
      }
    }
    if (events.some((e) => e.type === 'house.context' && e.source === this.id)) {
      const brief = this.inFlightBrief
      this.inFlightBrief = null
      if (outcome === 'delivered' && brief) {
        if (brief.externalSwitchSeq !== undefined && brief.externalSwitchSeq === this.externalSwitchSeq) {
          this.pendingExternalSwitch = null
        }
        if (brief.locationBriefSeq !== undefined && brief.locationBriefSeq === this.locationBriefSeq) {
          this.needsLocationBrief = false
        }
        const update = brief.catalogUpdate
        if (update && this.state.knownWorldCatalog === update.before && this.activeMapTheme() === update.after.theme) {
          this.state.knownWorldCatalog = update.after
          this.savePersisted()
        }
      } else if (outcome === 'discarded') {
        // 批次被取消/丢弃时重新排队顺风车，确保下一次真实投递补送
        this.queueContextBrief()
      }
    }
  }

  webUi(language?: Language): WorldWebUiDecl {
    const en = language === 'en'
    const srv = this.server
    const online = Boolean(srv && srv.port !== null)
    const activeUrl = srv ? srv.url : `http://127.0.0.1:${this.cfg.port}/`
    const roomLabel = this.locationLabel(language)
    const portHint = srv?.isFallback
      ? en ? `${activeUrl} (preferred port ${srv.preferred} is busy; switches back when available)`
        : `${activeUrl}（首选 ${srv.preferred} 被外部进程占用，释放后自动迁回）`
      : activeUrl

    const title = this.worldTitle(en)
    const desktopPetReady = isDesktopPetWebDir(this.desktopPetWebDir)
    return {
      label: title,
      lamps: [
        {
          label: en ? 'World gateway' : '雨的世界页面网关',
          state: online ? 'online' : 'offline',
          hint: portHint,
        },
      ],
      badges: [
        {
          label: en ? 'Mode' : '模式',
          value: this.cfg.aware ? (en ? 'Autonomous residence' : '自主居住')
            : (en ? 'View-only mode' : '纯观景模式'),
          tone: this.cfg.aware ? 'on' : 'plain',
        },
        {
          label: en ? 'Current location' : '此刻在',
          value: `${roomLabel} · ${this.state.activity}`,
          tone: online ? 'on' : 'plain',
        },
        {
          label: en ? 'Page connections' : '页面连接',
          value: srv ? srv.clientCount : 0,
          tone: srv && srv.clientCount > 0 ? 'on' : 'plain',
        },
        ...(!desktopPetReady
          ? [
              {
                label: en ? 'Desktop Pet' : '桌宠依赖',
                value: en ? 'Missing cortico-world-desktop-pet' : '未检测到桌宠插件',
                tone: 'plain' as const,
              },
            ]
          : []),
        ...(this.weatherSnap
          ? [
              {
                label: en ? 'Local weather' : '现实天气',
                value: this.weatherSnap.desc,
                tone: (this.weatherSnap.weather === 'rain' ? 'on' : 'plain') as 'on' | 'plain',
              },
            ]
          : []),
      ],
      links: [
        {
          label: en ? `Open ${title}` : `打开${title}`,
          href: activeUrl,
          inheritTheme: false,
        },
      ],
      promptDocs: [
        {
          key: 'worlds.house.env',
          title: en ? 'World & wardrobe guide' : `${title} · 房屋与衣橱说明`,
          description: en ? 'Scene interaction and house_go guide included in autonomous residence mode.'
            : '当前世界、场景交互与 house_go 的稳定说明（开启自主居住时随系统前缀提供）。',
          path: ENV_PROMPT_FILE,
          deploymentPath: join(this.botDir, 'prompts', 'worlds.house.env.md'),
          role: 'envPrompt',
          vars: [
            {
              name: 'house.world',
              description: en ? 'World title derived from the companion name.' : '由当前角色名称生成的世界标题。',
            },
          ],
        },
      ],
      storage: [
        {
          key: 'house-state',
          label: en ? 'World residence state' : '世界驻留状态',
          kind: 'disk',
          location: `data/${STATE_FILE}`,
          note: en ? 'Clearing returns the companion to the default scene and spot.' : '清除后回到默认场景的初始落点。',
          stat: () => {
            const p = join(this.dataDir, STATE_FILE)
            if (!existsSync(p)) return en ? 'In memory' : '未落盘（内存运行中）'
            return `${this.locationLabel(language)} · ${this.state.activity}`
          },
          clear: () => {
            this.desktopPosture = null
            this.tentativePetSet = null
            this.clearStaggerTimers()
            const persisted = this.resetSceneLocation(this.defaultScene())
            if (!persisted) {
              return en ? 'World residence reset in memory (disk write pending retry)' : '已在内存中重置世界驻留状态（磁盘写入受阻，将自动重试落盘）'
            }
            return en ? 'World residence reset' : '已重置世界驻留状态'
          },
        },
      ],
      config: houseConfigGroups(language),
      panels: [{
        id: 'view',
        getMethods: ['asset'],
        title: en ? '3D World' : '3D 世界',
        description: en ? 'View and interact with the 3D world directly inside the console, with fullscreen and first-person support.'
          : '直接在控制台内实时查看并与 3D 世界互动，支持一键全屏与第一人称。',
      }, {
        id: 'library',
        title: en ? 'Worlds & Houses' : '世界与房子',
        description: en ? 'Switch worlds or houses, import local .zip packs automatically, or browse the online showcase.'
          : '切换世界与房子、拖入本地 .zip 压缩包（自动识别类型），或从在线资源库一键下载。',
      }],
      invoke: (panel, method, args) => this.invokeWebUi(panel, method, args, language),
      stream: (panel, socket) => {
        if (panel === 'view' && this.server) this.server.connectView(socket)
        else socket.close('House view unavailable')
      },
    }
  }

  private async invokeViewPanel(method: string, args: unknown[], language?: Language) {
    const srv = this.server
    if (method === 'asset' || method === 'api') {
      if (!srv || args.length !== 1) throw new Error('House view unavailable')
      return method === 'asset' ? srv.invokeViewAsset(args[0]) : srv.invokeViewApi(args[0])
    }
    if (method === 'petAppearance') {
      if (args.length) throw new Error('未知的 3D 视图操作')
      return srv ? await this.petAppearance.get(this.botDir, { refresh: true }) : { connected: false } satisfies PetAppearance
    }
    if (method !== 'state' || args.length) throw new Error('未知的 3D 视图操作')
    return {
      gatewayUrl: srv?.url ?? null,
      liveState: srv?.currentStateSnapshot() ?? this.toLivePayload(),
      petAppearance: srv ? await this.petAppearance.get(this.botDir) : { connected: false } satisfies PetAppearance,
      online: Boolean(srv && srv.port !== null),
      title: this.worldTitle(language === 'en'),
      location: this.locationLabel(language),
    }
  }

  private async invokeWebUi(panel: string, method: string, args: unknown[], language?: Language): Promise<unknown> {
    if (panel === 'view') return this.invokeViewPanel(method, args, language)
    if (panel === 'library') return this.invokeLibraryPanel(method, args[0], language)
    if (panel === 'worlds') return this.invokeWorldPanel(method, args[0], language)
    if (panel !== 'scenes') throw new Error('未知的场景面板')
    const arg = args[0]
    switch (method) {
      case 'downloadCreatorKit':
      case 'creatorKit':
        return this.invokeCreatorKit(method, language)
      case 'state':
        return this.scenePanelState(language)
      case 'activate': {
        const moved = this.applyExternalStatePatch({ scene: sceneIdArg(arg) }, true)
        if (!moved.ok) throw new Error(moved.error)
        return this.scenePanelState(language)
      }
      case 'stageImport': {
        const input = importRecord(arg)
        if (input.kind === 'zip' && typeof input.base64 === 'string') {
          return this.sceneImporter.stageZip(decodeBase64Bytes(input.base64), language)
        }
        if (input.kind === 'files' && Array.isArray(input.files) && input.files.length <= IMPORT_MAX_ENTRIES) {
          let left = IMPORT_MAX_RAW_BYTES
          const files = input.files.map((value: unknown) => {
            const { path, base64 } = importRecord(value)
            if (typeof path !== 'string' || typeof base64 !== 'string') throw new Error('导入文件缺少路径或内容')
            const bytes = decodeBase64Bytes(base64, left)
            left -= bytes.byteLength
            return { path, bytes }
          })
          return this.sceneImporter.stageFiles(files, language)
        }
        throw new Error('请选择 ZIP 或最多包含 512 个文件的场景文件夹')
      }
      case 'stageStarterBundle': {
        const installedIds = new Set(scanScenes(this.sceneScanOptions()).scenes.map(scene => scene.id))
        const recommended = readBundledStarterCatalog(this.starterPacksDir, installedIds, language)
          .filter(pack => pack.group === 'meridian' && pack.recommended !== false)
        if (recommended.length !== 5 || recommended.some(pack => !pack.sha256)) {
          throw new Error('经纬四境精选包不完整或缺少 SHA-256 校验值')
        }
        const inputs = recommended.map(pack => ({ id: pack.id, bytes: readBundledStarterZip(this.starterPacksDir, pack) }))
        return { ...this.sceneImporter.stageMultipleZips(inputs, language), sha256Verified: true }
      }
      case 'commitImport': {
        const input = importRecord(arg)
        const installed = this.sceneImporter.install(importToken(input.token), {
          selectedIds: sceneIdsArg(input.selectedIds),
          replaceIds: input.replaceIds === undefined ? [] : sceneIdsArg(input.replaceIds),
          trustScriptIds: input.trustScriptIds === undefined ? [] : sceneIdsArg(input.trustScriptIds),
        })
        if (!this.state.scene && !this.activeWorldLivingSpace() && installed.length > 0) {
          const first = scanScenes(this.sceneScanOptions()).scenes.find(scene => scene.id === installed[0])
          if (first) this.resetSceneLocation(first)
        } else if (installed.includes(this.state.scene)) {
          const scene = scanScenes(this.sceneScanOptions()).scenes.find(s => s.id === this.state.scene)
          const spot = scene?.spots.find(s => s.id === this.state.spot)
          if (scene && !spot) this.resetSceneLocation(scene)
          else if (spot) {
            this.state.room = spot.room ?? ''
            this.state.updatedAtMs = Date.now()
            this.savePersisted()
            this.server?.publish(this.toLivePayload())
          }
        }
        this.queueContextBrief()
        this.server?.broadcastScenes()
        return { state: this.scenePanelState(language), installed }
      }
      case 'discardImport':
        this.sceneImporter.discard(importToken(arg))
        return
      case 'uninstall': {
        const id = sceneIdArg(arg)
        this.sceneImporter.uninstall(id)
        this.server?.broadcastScenes()
        const nextDefault = this.defaultScene()
        if (this.state.scene === id || (this.state.scene !== '' && !nextDefault)) this.resetSceneLocation(nextDefault)
        this.queueContextBrief()
        return this.scenePanelState(language)
      }
      case 'catalog':
        return this.sceneCatalogState(language)
      case 'stageCatalogPack': {
        const input = importRecord(arg)
        const id = sceneIdArg(input.id)
        const src = input.source === 'remote' ? 'remote' : 'bundled'
        const installedIds = new Set(scanScenes(this.sceneScanOptions()).scenes.map(s => s.id))
        if (src === 'bundled') {
          const bundled = readBundledStarterCatalog(this.starterPacksDir, installedIds, language)
          const item = bundled.find(p => p.id === id)
          if (!item) throw new Error(`找不到内置精选场景包「${id}」`)
          const bytes = readBundledStarterZip(this.starterPacksDir, item)
          return this.sceneImporter.stageZip(bytes, language)
        }
        let item = this.cachedRemoteCatalog.find(p => p.id === id)
        if (!item) {
          const refreshed = await this.sceneCatalogState(language, false)
          item = refreshed.remote.find(p => p.id === id)
        }
        if (!item) throw new Error(`在线目录中找不到场景包「${id}」`)
        const bytes = await downloadRemoteCatalogZip(item, this.fetchImpl ?? fetch)
        return this.sceneImporter.stageZip(bytes, language)
      }
      default:
        throw new Error('未知的场景操作')
    }
  }

  private enrichWorldReview(
    review: ReturnType<WorldImporter['stageZip']>,
    files: readonly { path: string; bytes: Uint8Array }[],
  ) {
    if (!review.packs.length) return review
    const spotCounts = new Map<string, number>()
    for (const file of files) {
      if (!/(?:^|\/)world\.json$/i.test(file.path.replaceAll('\\', '/'))) continue
      try {
        const manifest = mapEngine.validateWorldManifest(
          JSON.parse(new TextDecoder().decode(file.bytes).replace(/^\uFEFF/, '')),
        )
        if (manifest?.id) spotCounts.set(manifest.id, manifest.spots?.length ?? 0)
      } catch { /* Handled by WorldImporter validation. */ }
    }
    return {
      ...review,
      packs: review.packs.map(pack => {
        const spotCount = spotCounts.get(pack.id) ?? 0
        return { ...pack, spotCount, liveable: spotCount > 0 }
      }),
    }
  }

  private async invokeLibraryPanel(method: string, arg: unknown, language?: Language): Promise<unknown> {
    const detectKind = (paths: readonly string[]): CatalogPackKind => {
      const hasWorld = paths.some(p => /(?:^|\/)world\.json$/i.test(p.replaceAll('\\', '/')))
      const hasScene = paths.some(p => /(?:^|\/)scene\.json$/i.test(p.replaceAll('\\', '/')))
      if (hasWorld && hasScene) {
        throw new Error(language === 'en'
          ? 'Please package worlds and standalone houses in separate archives before importing.'
          : '请将世界包与独立房子包分开打包导入。')
      }
      if (hasWorld) return 'world'
      if (hasScene) return 'scene'
      throw new Error(language === 'en'
        ? 'No valid world or house manifest (world.json / scene.json) found in this package.'
        : '压缩包或文件夹里没有找到有效的世界或房子清单（world.json / scene.json）。')
    }
    switch (method) {
      case 'state':
        return this.libraryPanelState(language)
      case 'catalog':
        return this.packCatalogState(language)
      case 'switchWorld': {
        const result = this.applyWorldThemeChange(worldIdArg(arg), this.activeMapTheme(), language)
        if (!result.ok) throw new Error(result.error)
        return this.libraryPanelState(language)
      }
      case 'activateScene': {
        const moved = this.applyExternalStatePatch({ scene: sceneIdArg(arg) }, true)
        if (!moved.ok) throw new Error(moved.error)
        return this.libraryPanelState(language)
      }
      case 'uninstallWorld': {
        const id = worldIdArg(arg)
        const prevActive = this.state.activeMapTheme ?? this.activeMapTheme()
        const prevLoc = { scene: this.state.scene, spot: this.state.spot }
        this.worldImporter.uninstall(id)
        this.publishWorldCatalogChange(id === prevActive ? { id: prevActive, loc: prevLoc } : undefined)
        return this.libraryPanelState(language)
      }
      case 'uninstallScene': {
        const id = sceneIdArg(arg)
        this.sceneImporter.uninstall(id)
        this.server?.broadcastScenes()
        const nextDefault = this.defaultScene()
        if (this.state.scene === id || (this.state.scene !== '' && !nextDefault)) this.resetSceneLocation(nextDefault)
        this.queueContextBrief()
        return this.libraryPanelState(language)
      }
      case 'exportWorldZip':
        return this.worldImporter.exportZip(worldIdArg(arg))
      case 'trustWorldScripts': {
        const input = importRecord(arg)
        const id = worldIdArg(input.id)
        if (!Array.isArray(input.scriptFiles) || !input.scriptFiles.length || input.scriptFiles.some(v => typeof v !== 'string' || !v.trim())) {
          throw new Error('缺少待信任的效果文件清单')
        }
        this.worldImporter.trustInstalled(id, input.scriptFiles as string[])
        this.publishWorldCatalogChange()
        return this.libraryPanelState(language)
      }
      case 'stageAutoImport': {
        const input = importRecord(arg)
        if (input.kind === 'zip' && typeof input.base64 === 'string') {
          const bytes = decodeBase64Bytes(input.base64)
          const entries = filesFromZip(bytes)
          const kind = detectKind(entries.map(e => e.path))
          const review = kind === 'world'
            ? this.enrichWorldReview(this.worldImporter.stageZip(bytes, language), entries)
            : this.sceneImporter.stageZip(bytes, language)
          return { kind, review }
        }
        if (input.kind === 'files' && Array.isArray(input.files) && input.files.length <= IMPORT_MAX_ENTRIES) {
          let left = IMPORT_MAX_RAW_BYTES
          const files = input.files.map((value: unknown) => {
            const { path, base64 } = importRecord(value)
            if (typeof path !== 'string' || typeof base64 !== 'string') throw new Error('导入文件缺少路径或内容')
            if (base64.length > 4 * Math.ceil(IMPORT_MAX_FILE_BYTES / 3)) throw new Error('单个文件大小超过 16 MiB 上限')
            const bytes = decodeBase64Bytes(base64, left)
            left -= bytes.byteLength
            return { path, bytes }
          })
          const kind = detectKind(files.map(f => f.path))
          const review = kind === 'world'
            ? this.enrichWorldReview(this.worldImporter.stageFiles(files, language), files)
            : this.sceneImporter.stageFiles(files, language)
          return { kind, review }
        }
        throw new Error('请选择 .zip 压缩包或最多包含 512 个文件的文件夹')
      }
      case 'stageCatalogPack': {
        const input = importRecord(arg)
        const kind: CatalogPackKind = input.kind === 'world' ? 'world' : 'scene'
        if (kind === 'world') {
          const id = worldIdArg(input.id)
          let item = this.cachedRemoteWorldCatalog.find(p => p.id === id)
          if (!item) {
            const refreshed = await this.packCatalogState(language, false)
            item = refreshed.worlds.find(p => p.id === id)
          }
          if (!item) throw new Error(`在线资源库中找不到世界「${id}」`)
          const bytes = await downloadRemoteCatalogZip(item, this.fetchImpl ?? fetch)
          const staged = this.worldImporter.stageZip(bytes, language)
          const review = this.enrichWorldReview(staged, filesFromZip(bytes))
          return { kind: 'world' as const, review: { ...review, sha256Verified: Boolean(item.sha256) } }
        }
        const id = sceneIdArg(input.id)
        const src = input.source === 'remote' ? 'remote' : 'bundled'
        const installedIds = new Set(scanScenes(this.sceneScanOptions()).scenes.map(s => s.id))
        if (src === 'bundled') {
          const bundled = readBundledStarterCatalog(this.starterPacksDir, installedIds, language)
          const item = bundled.find(p => p.id === id)
          if (!item) throw new Error(`找不到内置精选房子「${id}」`)
          const bytes = readBundledStarterZip(this.starterPacksDir, item)
          return { kind: 'scene' as const, review: { ...this.sceneImporter.stageZip(bytes, language), sha256Verified: Boolean(item.sha256) } }
        }
        let item = this.cachedRemoteCatalog.find(p => p.id === id)
        if (!item) {
          const refreshed = await this.packCatalogState(language, false)
          item = refreshed.scenes.find(p => p.id === id)
        }
        if (!item) throw new Error(`在线资源库中找不到房子「${id}」`)
        const bytes = await downloadRemoteCatalogZip(item, this.fetchImpl ?? fetch)
        return { kind: 'scene' as const, review: { ...this.sceneImporter.stageZip(bytes, language), sha256Verified: Boolean(item.sha256) } }
      }
      case 'commitImport': {
        const input = importRecord(arg)
        const kind: CatalogPackKind = input.kind === 'world' ? 'world' : 'scene'
        if (kind === 'world') {
          const installed = this.worldImporter.install(importToken(input.token), {
            selectedIds: worldIdsArg(input.selectedIds),
            replaceIds: input.replaceIds === undefined ? [] : worldIdsArg(input.replaceIds),
            trustScriptIds: input.trustScriptIds === undefined ? [] : worldIdsArg(input.trustScriptIds),
          })
          this.publishWorldCatalogChange()
          return { kind, installed, state: this.libraryPanelState(language) }
        }
        const installed = this.sceneImporter.install(importToken(input.token), {
          selectedIds: sceneIdsArg(input.selectedIds),
          replaceIds: input.replaceIds === undefined ? [] : sceneIdsArg(input.replaceIds),
          trustScriptIds: input.trustScriptIds === undefined ? [] : sceneIdsArg(input.trustScriptIds),
        })
        if (!this.state.scene && !this.activeWorldLivingSpace() && installed.length > 0) {
          const first = scanScenes(this.sceneScanOptions()).scenes.find(scene => scene.id === installed[0])
          if (first) this.resetSceneLocation(first)
        } else if (installed.includes(this.state.scene)) {
          const scene = scanScenes(this.sceneScanOptions()).scenes.find(s => s.id === this.state.scene)
          const spot = scene?.spots.find(s => s.id === this.state.spot)
          if (scene && !spot) this.resetSceneLocation(scene)
          else if (spot) {
            this.state.room = spot.room ?? ''
            this.state.updatedAtMs = Date.now()
            this.savePersisted()
            this.server?.publish(this.toLivePayload())
          }
        }
        this.queueContextBrief()
        this.server?.broadcastScenes()
        return { kind, installed, state: this.libraryPanelState(language) }
      }
      case 'discardImport': {
        if (typeof arg === 'string') {
          const tok = importToken(arg)
          this.worldImporter.discard(tok)
          this.sceneImporter.discard(tok)
          return
        }
        const input = importRecord(arg)
        const tok = importToken(input.token)
        if (input.kind === 'world') this.worldImporter.discard(tok)
        else if (input.kind === 'scene') this.sceneImporter.discard(tok)
        else {
          this.worldImporter.discard(tok)
          this.sceneImporter.discard(tok)
        }
        return
      }
      default:
        throw new Error('未知的资源库操作')
    }
  }

  private libraryPanelState(language?: Language) {
    return {
      worlds: this.worldPanelState(language),
      scenes: this.scenePanelState(language),
    }
  }

  private invokeWorldPanel(method: string, arg: unknown, language?: Language): unknown {
    switch (method) {
      case 'downloadCreatorKit':
      case 'creatorKit':
        return this.invokeCreatorKit(method, language)
      case 'state':
        return this.worldPanelState(language)
      case 'switchWorld': {
        const result = this.applyWorldThemeChange(worldIdArg(arg), this.activeMapTheme(), language)
        if (!result.ok) throw new Error(result.error)
        return this.worldPanelState(language)
      }
      case 'stageImport': {
        const input = importRecord(arg)
        if (input.kind === 'zip' && typeof input.base64 === 'string') {
          return this.worldImporter.stageZip(decodeBase64Bytes(input.base64), language)
        }
        if (input.kind === 'files' && Array.isArray(input.files) && input.files.length <= IMPORT_MAX_ENTRIES) {
          let left = IMPORT_MAX_RAW_BYTES
          const files = input.files.map((value: unknown) => {
            const { path, base64 } = importRecord(value)
            if (typeof path !== 'string' || typeof base64 !== 'string') throw new Error('导入文件缺少路径或内容')
            if (base64.length > 4 * Math.ceil(IMPORT_MAX_FILE_BYTES / 3)) throw new Error('世界包单文件超过 16 MiB')
            const bytes = decodeBase64Bytes(base64, left)
            left -= bytes.byteLength
            return { path, bytes }
          })
          return this.worldImporter.stageFiles(files, language)
        }
        throw new Error('请选择 ZIP 或最多包含 512 个文件的世界文件夹')
      }
      case 'commitImport': {
        const input = importRecord(arg)
        const installed = this.worldImporter.install(importToken(input.token), {
          selectedIds: worldIdsArg(input.selectedIds),
          replaceIds: input.replaceIds === undefined ? [] : worldIdsArg(input.replaceIds),
          trustScriptIds: input.trustScriptIds === undefined ? [] : worldIdsArg(input.trustScriptIds),
        })
        this.publishWorldCatalogChange()
        return { state: this.worldPanelState(language), installed }
      }
      case 'discardImport':
        return this.worldImporter.discard(importToken(arg))
      case 'uninstall': {
        const id = worldIdArg(arg)
        const prevActive = this.state.activeMapTheme ?? this.activeMapTheme()
        const prevLoc = { scene: this.state.scene, spot: this.state.spot }
        this.worldImporter.uninstall(id)
        this.publishWorldCatalogChange(id === prevActive ? { id: prevActive, loc: prevLoc } : undefined)
        return this.worldPanelState(language)
      }
      case 'exportZip':
        return this.worldImporter.exportZip(worldIdArg(arg))
      case 'trustScripts': {
        const input = importRecord(arg)
        const id = worldIdArg(input.id)
        if (!Array.isArray(input.scriptFiles) || !input.scriptFiles.length || input.scriptFiles.some(v => typeof v !== 'string' || !v.trim())) {
          throw new Error('缺少待信任的脚本清单')
        }
        this.worldImporter.trustInstalled(id, input.scriptFiles as string[])
        this.publishWorldCatalogChange()
        return this.worldPanelState(language)
      }
      default:
        throw new Error('未知的世界面板操作')
    }
  }

  private publishWorldCatalogChange(forceFrom?: { id: string; loc: { scene: string; spot: string } }): void {
    const previous = forceFrom?.id ?? this.state.activeMapTheme
    const active = this.reconcileUnavailableActiveWorld(Date.now(), true, undefined, forceFrom)
    if (previous && previous !== active) {
      this.pendingExternalSwitch = 'world'
      this.externalSwitchSeq++
    }
    this.server?.broadcastWorlds()
    this.server?.publish(this.toLivePayload())
    this.queueContextBrief()
  }

  private invokeCreatorKit(method: 'downloadCreatorKit' | 'creatorKit', language?: Language) {
    if (method === 'downloadCreatorKit') {
      const { bytes, filename, files } = buildCreatorKitZip()
      return { base64: Buffer.from(bytes).toString('base64'), filename, files }
    }
    return { filename: CREATOR_KIT_FILENAME, prompts: creatorKitPrompts(language), docsUrl: this.creatorDocsUrl() }
  }

  private creatorDocsUrl() {
    return this.server ? this.server.url + 'docs/creating.html' : null
  }

  private worldPanelState(language?: Language) {
    const { records, invalidIds } = discoverWorldPackRecords(this.worldScanOptions())
    const worldIds = new Set(records.map(({ manifest }) => manifest.id))
    const builtinLower = new Set(
      records.filter(r => r.source === 'builtin' || r.source === 'house').map(r => r.manifest.id.toLowerCase()),
    )
    const problems = invalidIds.filter(id => !builtinLower.has(id.toLowerCase()))
    return {
      installDir: this.installWorldsDir(),
      creatorDocsUrl: this.creatorDocsUrl(),
      activeMapTheme: this.activeMapTheme(worldIds),
      defaultMapTheme: this.cfg.defaultMapTheme,
      effectiveDefaultMapTheme: normalizeWorldMapThemeId(this.cfg.defaultMapTheme, worldIds),
      gatewayUrl: this.server?.url ?? null,
      worlds: records.map(record => {
        const { manifest } = record
        const spotCount = manifest.spots?.length ?? 0
        return {
          id: manifest.id, name: sceneName(manifest.displayName ?? manifest.name, language) || manifest.id,
          about: manifest.about ? sceneName(manifest.about, language) : '',
          source: record.source, builtin: record.source === 'builtin' || PROTECTED_WORLD_IDS.has(manifest.id.toLowerCase()),
          pureData: record.pureData, exportable: canExportWorld(record), removable: this.worldImporter.canUninstall(record),
          hasScripts: record.hasScripts, trusted: record.trusted, scriptFiles: [...record.scriptFiles],
          modelFile: manifest.model.file, districtCount: Object.keys(manifest.districts).length,
          plotCount: manifest.plots.length, walkNodeCount: Object.keys(manifest.walkNodes).length,
          spotCount, liveable: spotCount > 0,
          thumb: worldThumbnail(record, WORLD_THUMB_MAX),
        }
      }),
      problems,
    }
  }

  private resolveCatalogSource(): { url: string; mirrors: readonly string[] } {
    const explicit = (this.cfg.packCatalogUrl ?? '').trim() || (this.cfg.sceneCatalogUrl ?? '').trim()
    if (explicit) return { url: explicit, mirrors: [] }
    return { url: DEFAULT_PACK_CATALOG_URL.trim(), mirrors: DEFAULT_PACK_CATALOG_MIRRORS }
  }

  private async packCatalogState(language?: Language, inlineCovers = true): Promise<PackCatalogResult> {
    const { scenes } = scanScenes(this.sceneScanOptions())
    const installedSceneIds = new Set(scenes.map(s => s.id))
    const { records } = discoverWorldPackRecords(this.worldScanOptions())
    const installedWorldIds = new Set(records.map(r => r.manifest.id))
    const bundled = readBundledStarterCatalog(this.starterPacksDir, installedSceneIds, language)
    const { url: remoteUrl, mirrors } = this.resolveCatalogSource()
    if (!remoteUrl) {
      this.cachedRemoteCatalog = []
      this.cachedRemoteWorldCatalog = []
      return { bundled, worlds: [], scenes: [], remote: [], remoteConfigured: false, remoteError: null }
    }
    const fetchImpl = this.fetchImpl ?? fetch
    const { worlds: rawWorlds, scenes: rawScenes, error } = await fetchRemotePackCatalog(
      remoteUrl,
      { scenes: installedSceneIds, worlds: installedWorldIds },
      language,
      fetchImpl,
      mirrors,
    )
    let worlds = rawWorlds
    let remoteScenes = rawScenes
    if (inlineCovers && (rawWorlds.length || rawScenes.length)) {
      const worldFallbackThumbs = new Map<string, string>()
      if (rawWorlds.length) {
        const wantedWorlds = new Set(rawWorlds.map(w => w.id))
        for (const record of records) {
          if (!wantedWorlds.has(record.manifest.id)) continue
          const thumb = worldThumbnail(record, WORLD_THUMB_MAX)
          if (thumb) worldFallbackThumbs.set(record.manifest.id, thumb)
        }
      }
      const sceneFallbackThumbs = new Map<string, string>()
      if (rawScenes.length) {
        const wantedScenes = new Set(rawScenes.map(s => s.id))
        for (const scene of scenes) {
          if (!wantedScenes.has(scene.id)) continue
          const thumb = sceneThumbnail(scene, THUMB_MAX)
          if (thumb && thumb.length < THUMB_MAX) sceneFallbackThumbs.set(scene.id, thumb)
        }
      }
      ;[worlds, remoteScenes] = await Promise.all([
        hydrateRemoteCatalogCovers(rawWorlds, {
          fetchImpl,
          cache: this.remoteCoverCache,
          fallbackThumbs: worldFallbackThumbs,
        }),
        hydrateRemoteCatalogCovers(rawScenes, {
          fetchImpl,
          cache: this.remoteCoverCache,
          fallbackThumbs: sceneFallbackThumbs,
        }),
      ])
    }
    this.cachedRemoteCatalog = remoteScenes
    this.cachedRemoteWorldCatalog = worlds
    return { bundled, worlds, scenes: remoteScenes, remote: remoteScenes, remoteConfigured: true, remoteError: error }
  }

  private async sceneCatalogState(language?: Language, inlineCovers = true): Promise<SceneCatalogResult> {
    const cat = await this.packCatalogState(language, inlineCovers)
    return {
      bundled: cat.bundled,
      remote: cat.remote,
      remoteConfigured: cat.remoteConfigured,
      remoteError: cat.remoteError,
    }
  }

  private scenePanelState(language?: Language) {
    const { scenes, problems } = scanScenes(this.sceneScanOptions())
    const { meta, placements } = this.resolveWorldContext(scenes)
    return {
      installDir: this.installScenesDir(),
      botName: this.botName,
      creatorDocsUrl: this.creatorDocsUrl(),
      activeScene: this.state.scene,
      activeSpot: this.state.spot,
      residentLabel: this.locationLabel(language, scenes),
      defaultScene: this.cfg.defaultScene,
      effectiveDefaultScene: selectDefaultScene(scenes, this.cfg.defaultScene),
      gatewayUrl: this.server?.url ?? null,
      mapTheme: meta.theme,
      mapName: sceneName(meta.name, language),
      scenes: scenes.map(scene => {
        const thumb = sceneThumbnail(scene, THUMB_MAX)
        const placement = placements.get(scene.id)
        return {
          id: scene.id, key: scene.id, name: sceneName(scene.name, language),
          spotCount: scene.spots.length, roomCount: scene.rooms?.length ?? 0, capabilities: scene.capabilities,
          source: scene.source, removable: scene.removable === true && this.sceneImporter.canUninstall(scene),
          mapPlot: placement?.plot ?? null,
          mapDistrict: placement?.districtName ?? null,
          hasScripts: Boolean(scene.scriptFiles?.length || scene.render?.adapter), trustedScript: scene.render?.trusted === true,
          thumbUrl: thumb && thumb.length < THUMB_MAX ? thumb : null,
        }
      }),
      problems,
    }
  }

  private resetSceneLocation(scene?: SceneManifest): boolean {
    const now = Date.now()
    const worldSpace = !scene ? this.activeWorldLivingSpace() : null
    this.pendingAmbient = null
    this.state.selectedInBatch = false
    this.pendingLateBedWindow = null
    this.pendingStudyBookmark = null
    this.needsLocationBrief = this.cfg.aware
    this.locationBriefSeq++
    this.setActivity(
      { spot: scene?.defaultSpot ?? worldSpace?.defaultSpot ?? '', activity: '', source: 'idle' },
      now, now, scene ?? null, worldSpace ?? undefined,
    )
    const persisted = this.savePersisted()
    this.server?.publish(this.toLivePayload(now))
    return persisted
  }

  private chatUserName(): string {
    try {
      const value = JSON.parse(readFileSync(join(this.botDir, 'config.json'), 'utf8'))?.worlds?.['desktop-pet']?.user
      if (typeof value === 'string' && value.trim()) return value.trim()
    } catch { /* Desktop Pet uses a generic label without a configured name. */ }
    return '你'
  }

  private sendVisitChat(host: WorldHost, { text, nearResident, via, images = [], ...place }: ChatSend): Promise<EventEnvelope> {
    const names = [place.worldName || place.worldId, place.sceneName || place.sceneId, place.spotName].filter(Boolean)
    const location = names.length ? '，地点：' + names.map(name => JSON.stringify(name)).join(' / ') : ''
    const proximity = nearResident === undefined ? '' : nearResident ? '，在伙伴交互范围内' : '，在伙伴交互范围外'
    const blobs: BlobInput[] = images.map((image, i) => ({
      bytes: image.bytes,
      mime: image.mime,
      ...(image.name ? { name: image.name } : {}),
      fallbackText: `（图片 ${i + 1}/${images.length}${image.name ? `：${image.name}` : ''}）`,
    }))
    const message = text || (blobs.length ? `（发送了 ${blobs.length} 张图片）` : '')
    const chatMeta = { ...(text ? { text } : {}), ...place }
    return host.pushEvent({
      source: 'house',
      type: HOUSE_CHAT,
      senderKey: 'house.visitor.chat',
      origin: 'external',
      ts: new Date().toISOString(),
      text: via === 'sandbox'
        ? '【对方从 3D 沙盘界面发来消息' + location + '】\n' + message
        : '【对方从第一人称 3D 游览界面发来消息' + location + proximity + '】\n' + message,
      meta: via === 'sandbox' ? { via: 'sandbox', ...chatMeta }
        : { via: 'visit', ...chatMeta, ...(nearResident === undefined ? {} : { nearResident }) },
      ...(blobs.length ? { blobs } : {}),
    }, { trigger: 'preempt' })
  }

  async start(host: WorldHost): Promise<void> {
    this.host = host
    const figuresDir = join(this.dataDir, 'figures')
    const dynamicFigures = this.getInstalledFigures()
    const initialDesktopSkin = this.readDesktopPetConfigSkin(dynamicFigures)
    if (initialDesktopSkin) {
      this.lastBotConfigMtime = Math.max(this.lastBotConfigMtime, initialDesktopSkin.mtimeMs)
      if (initialDesktopSkin.selection) {
        this.lastObservedDesktopSkinKey = `${initialDesktopSkin.selection.outfit}:${initialDesktopSkin.selection.scheme ?? ''}`
      }
    }
    const configuredDefaultLook = resolveOutfitSelection(this.cfg.defaultOutfit, dynamicFigures)
    const adoptedInitialDesktopSkin = !configuredDefaultLook && this.cfg.syncPetOutfit && Boolean(initialDesktopSkin?.selection)
    const defaultLook =
      configuredDefaultLook ??
      (adoptedInitialDesktopSkin ? initialDesktopSkin!.selection : null) ??
      resolveOutfitSelection('coo', dynamicFigures) ??
      (dynamicFigures[0] ? { outfit: dynamicFigures[0].outfitId, scheme: dynamicFigures[0].defaultScheme } : null)
    if (defaultLook) {
      this.state.outfit = defaultLook.outfit
      this.state.figureScheme = defaultLook.scheme
      if (adoptedInitialDesktopSkin && initialDesktopSkin && Number.isFinite(initialDesktopSkin.mtimeMs)) {
        this.state.outfitAtMs = initialDesktopSkin.mtimeMs
      }
    }
    recoverInterruptedWorldInstalls(this.installWorldsDir(), this.trustedWorldsFile)
    this.loadPersisted(dynamicFigures)
    if (this.cfg.aware) {
      this.needsLocationBrief = true
      this.locationBriefSeq++
      this.queueContextBrief()
    }

    const now = Date.now()
    this.lastObservedHour = localHourInZone(now, this.timezone)
    this.lastStoreCursor = host.store ? host.store.latestCursor() : -1
    this.syncFromDesktopHistory(true)
    this.reconcileActivity(now)

    this.server = new HouseServer({
      port: this.cfg.port,
      houseDir: this.effectiveHouseDir(),
      dataDir: this.dataDir,
      botDir: this.botDir,
      figuresDir,
      desktopPetWebDir: this.desktopPetWebDir,
      initialState: this.toLivePayload(now),
      sceneOptions: () => this.sceneScanOptions(),
      worldOptions: () => this.worldScanOptions(),
      onExternalStatePatch: (patch) => this.applyExternalStatePatch(patch),
      onWorldThemeChange: (theme, expectedTheme) => this.applyWorldThemeChange(theme, expectedTheme),
      onExternalDemo: () => ({ ok: false, status: 409, error: '实时世界运行中，不支持覆盖为演示模式' }),
      chatStore: host.store,
      chatUserName: () => this.chatUserName(),
      onChatSend: input => this.sendVisitChat(host, input),
      readChatBlob: handle => host.blob(handle),
    })
    await this.server.start()
    this.watchDesktopPosture(host.store)
    void this.maybeRefreshWeather(now, true)

    this.tickTimer = setInterval(() => {
      void this.tick()
    }, TICK_MS)
    this.tickTimer.unref?.()
    this.desktopSyncTimer = setInterval(() => {
      this.syncFromDesktopHistory(false)
      this.syncFromDesktopConfig(Date.now())
    }, DESKTOP_SYNC_MS)
    this.desktopSyncTimer.unref?.()
  }

  private clearStaggerTimers(): void {
    for (const tm of this.staggerTimers) clearTimeout(tm)
    this.staggerTimers.clear()
  }

  async stop(): Promise<void> {
    this.lookCapture?.abort()
    this.remoteCoverCache.clear()
    this.sceneImporter.dispose()
    this.worldImporter.dispose()
    this.stopWatchingPosture?.()
    this.stopWatchingPosture = undefined
    if (this.tickTimer) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    if (this.desktopSyncTimer) {
      clearInterval(this.desktopSyncTimer)
      this.desktopSyncTimer = null
    }
    this.clearStaggerTimers()
    if (!this.savePersisted()) {
      console.warn('[cortico-house] stop() failed to flush house.json to disk')
    }
    if (this.server) {
      await this.server.stop()
      this.server = null
    }
    this.host = null
    this.contextBriefQueued = false
    this.inFlightBrief = null
    this.pendingAmbient = null
    this.inFlightAmbient = null
    this.tentativePetSet = null
    this.pendingStudyBookmark = null
    this.pendingLateBedWindow = null
    this.desktopPosture = null
    this.batchActive = false
  }

  /** 供单测与内部定时调用的一次环境对账。 */
  async tick(now = Date.now()): Promise<void> {
    if (this.persistDirty) this.savePersisted()
    if (this.server) {
      this.server.setHouseDir(this.effectiveHouseDir())
      if (this.cfg.port !== this.server.preferred) {
        await this.server.updatePort(this.cfg.port)
      } else if (this.server.isFallback) {
        await this.server.tryReclaimPreferred()
      }
    }
    this.reconcilePendingPetSet(now)
    this.syncFromDesktopHistory(false)
    this.syncFromDesktopConfig(now)
    const { scenes } = scanScenes(this.sceneScanOptions())
    this.queueContextBrief(scenes)
    this.reconcileActivity(now, false, scenes)
    await this.maybeRefreshWeather(now, false, scenes)
    this.checkDuskTransition(now, scenes)
  }

  /** 供单测直接调用 house_go。 */
  executeHouseGoForTest(args: Record<string, unknown>, now = Date.now()): string {
    return this.executeHouseGo(args, now)
  }

  /** 供单测直接注入观察到的工具调用。 */
  observeToolCallForTest(name: string, args: Record<string, unknown>, now = Date.now()): void {
    this.handleObservedToolCall(name, args, now)
  }

  snapshotForTest(): { state: PersistedHouseState; url: string; port: number | null; logs: HouseLogEntry[] } {
    return {
      state: {
        ...this.state,
        ...(this.tentativePetSet ? { outfit: this.tentativePetSet.outfit, figureScheme: this.tentativePetSet.scheme } : {}),
      },
      url: this.server?.url ?? '',
      port: this.server?.port ?? null,
      logs: [...this.recentLogs],
    }
  }

  // ── 路线 B：house_go 执行与第一层当场感官回执 ─────────────────────────────

  private getInstalledFigures(): InstalledFigurePack[] {
    return scanSharedFigures({ figuresDir: join(this.dataDir, 'figures'), webDir: this.desktopPetWebDir }).figures
  }

  private installScenesDir(): string {
    const configured = this.cfg.scenesDir?.trim()
    return configured ? resolve(configured) : join(this.dataDir, 'scenes')
  }

  private installWorldsDir(): string {
    const configured = this.cfg.worldsDir?.trim()
    return configured ? resolve(configured) : join(this.dataDir, 'worlds')
  }

  private get trustedWorldsFile(): string {
    return join(this.installWorldsDir(), '.trusted-worlds.json')
  }

  private worldScanOptions(): WorldScanOptions {
    return {
      houseDir: this.effectiveHouseDir(),
      worldsDir: this.cfg.worldsDir,
      extraWorldDirs: this.cfg.worldsDir?.trim() ? [join(this.dataDir, 'worlds')] : [],
      installDir: this.installWorldsDir(),
      trustedWorldsFile: this.trustedWorldsFile,
    }
  }

  private trustedAdaptersPath(): string {
    return join(this.installScenesDir(), '.trusted-adapters.json')
  }

  private sceneScanOptions(): SceneScanOptions {
    const houseDir = this.effectiveHouseDir()
    const extra = [join(this.dataDir, 'scenes')]
    if (this.cfg.scenesDir?.trim()) {
      const builtinScenes = join(resolve(houseDir), 'scenes')
      if (!extra.includes(builtinScenes)) extra.push(builtinScenes)
    }
    return {
      scenesDir: this.cfg.scenesDir, houseDir, extraScenesDirs: extra,
      defaultScene: this.cfg.defaultScene, installDir: this.installScenesDir(), trustedAdaptersFile: this.trustedAdaptersPath(),
    }
  }

  private applyExternalStatePatch(patch: Record<string, unknown>, userInitiated = false): ExternalStatePatchResult {
    const now = Date.now()
    const { scenes } = scanScenes(this.sceneScanOptions())
    const sceneId = typeof patch.scene === 'string' ? patch.scene : this.state.scene
    const isWorldSpotMode = sceneId === ''
    const worldSpace = isWorldSpotMode ? this.activeWorldLivingSpace() : null
    const scene = isWorldSpotMode ? undefined : scenes.find(s => s.id === sceneId)
    const targetSpace = isWorldSpotMode ? worldSpace ?? undefined : scene
    const switched = typeof patch.scene === 'string' && sceneId !== this.state.scene
    const spot = typeof patch.spot === 'string' ? patch.spot : (switched ? targetSpace?.defaultSpot ?? '' : this.state.spot)
    const manifestSpot = targetSpace?.spots.find(s => s.id === spot)
    if ((patch.scene !== undefined && typeof patch.scene !== 'string') ||
        (!isWorldSpotMode && !scene) ||
        (typeof patch.spot === 'string' && !manifestSpot && !(isWorldSpotMode && !worldSpace && patch.spot === ''))) {
      return { ok: false, status: 400, error: '场景或点位无效' }
    }

    let selectedOutfit: OutfitSelection | null = null
    if (typeof patch.outfit === 'string' || typeof patch.figureScheme === 'string') {
      const outfit = typeof patch.outfit === 'string' ? patch.outfit : this.state.outfit
      const input = typeof patch.figureScheme === 'string' ? `${outfit}:${patch.figureScheme}` : outfit
      selectedOutfit = resolveOutfitSelection(input, this.getInstalledFigures())
      if (!selectedOutfit) {
        return { ok: false, status: 400, error: 'Invalid outfit or scheme' }
      }
    }

    let persistNeeded = false
    if (switched || typeof patch.spot === 'string' || typeof patch.activity === 'string' || patch.bedPose !== undefined) {
      const prevSceneId = this.state.scene
      const prevSpotId = this.state.spot
      const nextSpot = spot ?? this.state.spot
      const nextActivity = typeof patch.activity === 'string' ? patch.activity : (switched ? '' : this.state.activity)
      const nextBedPose: BedPose | undefined =
        patch.bedPose === 'sit' || patch.bedPose === 'lie' || patch.bedPose === 'sleep'
          ? patch.bedPose
          : (!switched && nextSpot === this.state.spot ? this.state.bedPose : undefined)
      this.setActivity(
        { spot: nextSpot, activity: nextActivity, bedPose: nextBedPose, source: 'tool' },
        now, now, scene ?? null, isWorldSpotMode ? worldSpace ?? undefined : undefined,
      )
      this.pendingLateBedWindow = null
      if (switched) {
        if (prevSceneId === '' && prevSpotId) {
          const prevTheme = this.activeMapTheme()
          const prevWorldSpace = this.activeWorldLivingSpace(prevTheme)
          if (prevWorldSpace?.spots.some(s => s.id === prevSpotId)) {
            this.state.worldLocations = { ...this.state.worldLocations, [prevTheme]: { scene: '', spot: prevSpotId } }
          }
        }
        this.state.selectedInBatch = false
        if (userInitiated) this.pushLog('user', scene ? sceneName(scene.name) : this.outdoorLabel())
        this.pendingExternalSwitch = 'scene'
        this.externalSwitchSeq++
        if (this.pendingAmbient?.scene !== this.state.scene) this.pendingAmbient = null
        this.queueContextBrief(scenes)
      }
      persistNeeded = true
    }

    if (selectedOutfit) {
      this.tentativePetSet = null
      this.applyOutfit(selectedOutfit, now)
      persistNeeded = true
    }

    if (patch.weather === 'rain' || patch.weather === 'clear') {
      this.weatherSnap = {
        weather: patch.weather,
        desc: typeof patch.weatherDesc === 'string' && patch.weatherDesc.trim()
          ? patch.weatherDesc.trim()
          : (patch.weather === 'rain' ? '雨' : '晴'),
        fetchedAtMs: now,
      }
    }

    if (typeof patch.studyNote === 'string') {
      this.state.studyNote = patch.studyNote
      this.state.studyNoteAtMs = now
      this.state.updatedAtMs = now
      persistNeeded = true
    }

    if (persistNeeded) this.savePersisted()

    const transientSay = typeof patch.say === 'string' && patch.say.trim() ? patch.say.trim() : undefined
    const transientAct = typeof patch.act === 'string' && patch.act.trim() ? patch.act.trim() : undefined
    if (transientSay || transientAct) {
      this.publishCue({ say: transientSay, act: transientAct }, now, scenes)
    } else {
      this.server?.publish(this.toLivePayload(now, scenes))
    }
    return { ok: true, state: this.toLivePayload(now, scenes) }
  }

  private reconcileUnavailableActiveWorld(
    now = Date.now(),
    persist = true,
    existingScenes?: readonly SceneManifest[],
    forceFrom?: { id: string; loc: { scene: string; spot: string } },
  ): WorldMapThemeId {
    const allowedIds = resolveAvailableWorldIds(this.worldScanOptions())
    const defaultFallback = normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds)
    const selected = this.state.activeMapTheme
    if (!forceFrom && (!selected || allowedIds.has(selected))) return selected ?? defaultFallback
    const scenes = existingScenes ?? scanScenes(this.sceneScanOptions()).scenes
    const sourceId = forceFrom?.id ?? selected ?? defaultFallback
    const sourceLoc = forceFrom?.loc ?? { scene: this.state.scene, spot: this.state.spot }
    const worldLocations = Object.assign(
      Object.create(null) as NonNullable<PersistedHouseState['worldLocations']>,
      this.state.worldLocations,
      { [sourceId]: sourceLoc },
    )
    const candidates = [...new Set([defaultFallback, 'rainshore-town', ...allowedIds])]
    let fallback = defaultFallback
    let fallbackScene: SceneManifest | undefined
    let fallbackWorldSpace: SceneManifest | null = null
    let savedFallback: { scene: string; spot: string } | undefined
    for (const candidate of candidates) {
      if (!allowedIds.has(candidate)) continue
      const { meta, mappedScenes } = this.resolveWorldContext(scenes, candidate)
      const worldSpace = buildWorldLivingSpace(meta)
      const saved = worldLocations[candidate]
      if (saved?.scene === '' && worldSpace && worldSpace.spots.some(sp => sp.id === saved.spot)) {
        fallback = candidate
        fallbackWorldSpace = worldSpace
        savedFallback = saved
        break
      }
      const restored = saved && mappedScenes.find(s => s.id === saved.scene && s.spots.some(sp => sp.id === saved.spot))
      const candidateScene = restored ?? mappedScenes.find(s => s.id === selectDefaultScene(mappedScenes, this.cfg.defaultScene))
      if (candidateScene) {
        fallback = candidate
        fallbackScene = candidateScene
        savedFallback = restored ? saved : undefined
        break
      }
      if (worldSpace) {
        fallback = candidate
        fallbackWorldSpace = worldSpace
        break
      }
    }
    this.state.activeMapTheme = fallback
    this.state.worldLocations = worldLocations
    if (fallbackScene) {
      const nextSpot = savedFallback ? savedFallback.spot : fallbackScene.defaultSpot
      this.setActivity({ spot: nextSpot, activity: '', source: 'tool', bedPose: supportsBedPose(fallbackScene, nextSpot) ? 'sit' : undefined }, now, now, fallbackScene)
    } else if (fallbackWorldSpace) {
      const nextSpot = savedFallback ? savedFallback.spot : fallbackWorldSpace.defaultSpot
      this.setActivity({ spot: nextSpot, activity: '', source: 'tool', bedPose: supportsBedPose(fallbackWorldSpace, nextSpot) ? 'sit' : undefined }, now, now, null, fallbackWorldSpace)
    }
    this.state.updatedAtMs = now
    this.persistDirty = true
    if (persist) this.savePersisted()
    return fallback
  }

  private activeMapTheme(allowedIds = resolveAvailableWorldIds(this.worldScanOptions())): WorldMapThemeId {
    const selected = this.state?.activeMapTheme
    return selected && allowedIds.has(selected) ? selected : normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds)
  }

  private activeWorldLivingSpace(theme = this.activeMapTheme()): SceneManifest | null {
    return buildWorldLivingSpace(resolveWorldFacts(theme, this.worldScanOptions(), this.dataDir, []).meta)
  }

  private resolveLivingSpace(scenes?: readonly SceneManifest[], theme = this.activeMapTheme()): {
    scene: SceneManifest | undefined
    worldSpace: SceneManifest | null
    space: SceneManifest | undefined
  } {
    const scene = this.activeScene(scenes)
    const worldSpace = !this.state.scene ? this.activeWorldLivingSpace(theme) : null
    return { scene, worldSpace, space: scene ?? worldSpace ?? undefined }
  }

  private applyWorldThemeChange(rawTheme: unknown, expectedTheme: unknown, language?: Language): ExternalStatePatchResult {
    const en = language === 'en'
    const now = Date.now()
    const { scenes } = scanScenes(this.sceneScanOptions())
    this.reconcileUnavailableActiveWorld(now, true, scenes)
    const allowedIds = resolveAvailableWorldIds(this.worldScanOptions())
    if (typeof rawTheme !== 'string' || !allowedIds.has(rawTheme)) {
      return { ok: false, status: 400, error: en ? 'Unknown world theme' : '未知的世界主题' }
    }
    const theme = rawTheme
    const previousTheme = this.activeMapTheme(allowedIds)
    const { meta, mappedScenes } = this.resolveWorldContext(scenes, theme)
    const worldSpace = buildWorldLivingSpace(meta)
    if (theme === previousTheme && (this.state.scene === '' || !worldSpace)) {
      return { ok: true, state: this.toLivePayload(now, scenes) }
    }
    if (expectedTheme !== previousTheme) {
      return {
        ok: false,
        status: 409,
        error: en
          ? 'The character moved to another world just now. Verify their current location before switching.'
          : '角色所在世界刚刚变更，请核对当前位置后再切换。',
      }
    }
    if (theme === previousTheme && worldSpace) {
      const last = this.state.worldLocations?.[theme]
      const spot = last && last.scene === '' && worldSpace.spots.some(s => s.id === last.spot)
        ? last.spot
        : worldSpace.defaultSpot
      const previous = this.state
      const wasDirty = this.persistDirty
      this.setActivity(
        { spot, activity: '', source: 'tool', bedPose: supportsBedPose(worldSpace, spot) ? 'sit' : undefined },
        now, now, null, worldSpace,
      )
      this.state.activeMapTheme = theme
      this.state.selectedInBatch = false
      this.state.sinceMs = now
      this.state.updatedAtMs = now
      if (!this.savePersisted()) {
        this.state = previous
        this.persistDirty = wasDirty
        return { ok: false, status: 503, error: '暂时无法保存上次位置，请稍后重试。' }
      }
      this.pendingLateBedWindow = null
      this.pendingAmbient = null
      this.pendingExternalSwitch = 'scene'
      this.externalSwitchSeq++
      const spotLabel = worldSpace.spots.find(s => s.id === spot)?.label
      this.pushLog('user', `回到${sceneName(meta.name)} · ${spotLabel ?? '户外广场'}`)
      const state = this.toLivePayload(now, scenes)
      this.server?.publish(state)
      this.queueContextBrief(scenes)
      return { ok: true, state }
    }
    const last = this.state.worldLocations?.[theme]
    const restoreWorldSpot = Boolean(last && last.scene === '' && worldSpace && worldSpace.spots.some(spot => spot.id === last.spot))
    const restored = !restoreWorldSpot && last
      ? mappedScenes.find(scene => scene.id === last.scene && scene.spots.some(spot => spot.id === last.spot))
      : undefined
    const entry = !restoreWorldSpot
      ? mappedScenes.find(scene => scene.id === selectDefaultScene(mappedScenes, this.cfg.defaultScene))
      : undefined
    const scene = restored ?? entry
    if (!scene && !worldSpace && scenes.length > 0) {
      return {
        ok: false,
        status: 409,
        error: en
          ? 'This world has no placed scenes yet. Place and save a scene there first.'
          : '这个世界还没有摆放场景。请先摆放并保存一个场景。',
      }
    }
    const spot = restoreWorldSpot && last ? last.spot : restored && last ? last.spot : scene?.defaultSpot ?? worldSpace?.defaultSpot ?? ''
    const bedSpace = scene ?? worldSpace ?? undefined

    const previous = this.state
    const wasDirty = this.persistDirty
    this.setActivity(
      { spot, activity: '', source: (scene || worldSpace) ? 'tool' : 'idle', bedPose: supportsBedPose(bedSpace, spot) ? 'sit' : undefined },
      now, now, scene ?? null, !scene ? worldSpace ?? undefined : undefined,
    )
    this.state.activeMapTheme = theme
    const previousLocationTheme = previous.activeMapTheme ?? previousTheme
    this.state.worldLocations = { ...previous.worldLocations, [previousLocationTheme]: { scene: previous.scene, spot: previous.spot } }
    this.state.selectedInBatch = false
    this.state.sinceMs = now
    this.state.updatedAtMs = now
    if (!this.savePersisted()) {
      this.state = previous
      this.persistDirty = wasDirty
      return { ok: false, status: 503, error: '暂时无法保存上次位置，请稍后重试。' }
    }

    this.pendingLateBedWindow = null
    this.pendingAmbient = null
    this.pendingExternalSwitch = 'world'
    this.externalSwitchSeq++
    const spotLabel = !scene && worldSpace ? worldSpace.spots.find(s => s.id === spot)?.label : undefined
    this.pushLog('user', `切换世界至${sceneName(meta.name)} · ${scene ? sceneName(scene.name) : spotLabel ?? '户外广场'}`)
    const state = this.toLivePayload(now, scenes)
    this.server?.publish(state)
    this.queueContextBrief(scenes)
    return { ok: true, state }
  }

  private defaultScene(): SceneManifest | undefined {
    const { scenes } = scanScenes(this.sceneScanOptions())
    return scenes.find(s => s.id === selectDefaultScene(scenes, this.cfg.defaultScene))
  }

  private activeScene(scenes: readonly SceneManifest[] = scanScenes(this.sceneScanOptions()).scenes): SceneManifest | undefined {
    return scenes.find(scene => scene.id === this.state.scene && scene.spots.some(spot => spot.id === this.state.spot))
  }

  private outdoorLabel(language?: Language): string {
    const { meta } = this.resolveWorldContext([])
    const worldSpace = buildWorldLivingSpace(meta)
    const worldSpot = worldSpace?.spots.find(s => s.id === this.state.spot)
    const spotLabel = worldSpot?.label ?? (language === 'en' ? 'Open Grounds' : '户外广场')
    return `${sceneName(meta.name, language)} · ${spotLabel}`
  }

  private locationLabel(language?: Language, scenes: readonly SceneManifest[] = scanScenes(this.sceneScanOptions()).scenes): string {
    if (!this.state.scene) return this.outdoorLabel(language)
    if (!scenes.length) return this.outdoorLabel(language)
    const scene = this.activeScene(scenes)
    if (!scene) return `${this.state.scene} · ${language === 'en' ? 'Scene unavailable' : '场景暂不可用'}`
    const room = scene.rooms?.find(room => room.id === this.state.room)
    return `${sceneName(scene.name, language)} · ${room ? sceneName(room.name, language)
      : sceneRoomName(scene, this.state.room) || this.state.spot}`
  }

  private publishCue(cue: { say?: string; act?: string }, now = Date.now(), scenes?: readonly SceneManifest[]): void {
    this.saySeq = Math.max(this.saySeq, this.server?.currentState().saySeq ?? 0) + 1
    this.sayAt = new Date(now).toISOString()
    this.server?.publish(this.toLivePayload(now, scenes), cue)
  }

  private resolveWorldContext(scenes: readonly SceneManifest[], theme = this.activeMapTheme()) {
    const facts = resolveWorldFacts(theme, this.worldScanOptions(), this.dataDir, scenes)
    const mappedScenes = scenes.filter(scene => {
      const placement = facts.placements.get(scene.id)
      return placement?.plot && !placement.hidden
    })
    return { ...facts, mappedScenes }
  }

  private async executeHouseLook(args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutcome> {
    const view = args.view ?? 'map'
    const zoom = args.zoom ?? 'near'
    if (view !== 'map' && view !== 'scene') throw new Error('view 须为 map 或 scene')
    if (zoom !== 'near' && zoom !== 'district' && zoom !== 'overview') throw new Error('zoom 须为 near、district 或 overview')

    const readLocation = () => {
      const now = Date.now()
      const { scenes } = scanScenes(this.sceneScanOptions())
      const theme = this.reconcileUnavailableActiveWorld(now, true, scenes)
      const live = this.toLivePayload(now, scenes)
      const { meta, placements } = this.resolveWorldContext(scenes, theme)
      const scene = this.activeScene(scenes)
      const worldSpace = !scene && !live.scene ? buildWorldLivingSpace(meta) : null
      const spot = scene?.spots.find(item => item.id === live.spot)
      const worldSpot = worldSpace?.spots.find(item => item.id === live.spot)
      const effectiveSpot = spot ?? worldSpot
      const placement = placements.get(this.state.scene)
      const plot = placement?.hidden ? undefined : placement?.plot
      const region = plot ? placement?.regionName : undefined
      const district = plot ? placement?.districtName : undefined
      const placeLabel = scene ? sceneName(scene.name) : (live.scene || (worldSpot ? '' : '户外广场'))
      const caption = [sceneName(meta.name), region, district && !region?.split(' · ').includes(district) ? district : undefined,
        placeLabel, effectiveSpot?.label ?? live.spot].filter(Boolean).join(' · ')
      return { live, theme, plot, scene, spot, worldSpot, caption, hour: localHourInZone(now, this.timezone, true) }
    }

    const { live, theme, plot, scene, spot, worldSpot, caption, hour } = readLocation()
    const location = `当前位置：${caption}。`
    if (live.scene && (!scene || !spot)) return { text: `${location} 场景或点位当前不可用。` }
    const useScene = Boolean(scene && (view === 'scene' || !plot))
    const captureZoom = !scene && view === 'scene' ? 'near' : zoom
    const note = !scene && worldSpot && view === 'scene' ? ' 当前处于自带住宅的世界内，以下为近景剖视视角。'
      : !scene && view === 'scene' ? ' 当前尚未安装室内场景，以下为大世界户外视角。'
      : scene && view === 'map' && !plot ? ' 当前场景尚未摆在这张世界地图上。' : ''
    const text = location + note
    if (this.host?.modelFacts?.accepts('image/jpeg') === false) return { text }
    if (!this.server) return { text: `${text} 世界页面服务尚未运行。` }
    if (signal?.aborted) return { text: `${text} 截图已取消。` }
    if (this.lookCapture) return { text: `${text} 另一张世界截图正在渲染。` }

    const capture = new AbortController()
    this.lookCapture = capture
    try {
      const bytes = await captureHouseLook(this.server.url, {
        theme, scene: live.scene ?? '', spot: live.spot ?? '', plot, view: useScene ? 'scene' : 'map', zoom: captureZoom, caption, hour,
        outfit: live.outfit, figureScheme: live.figureScheme, bedPose: live.bedPose, petPosture: live.petPosture, weather: live.weather ?? 'clear',
      }, signal ? AbortSignal.any([capture.signal, signal]) : capture.signal)
      const current = readLocation()
      if (current.theme !== theme || current.live.scene !== live.scene || current.live.spot !== live.spot || current.plot !== plot) {
        return { text: `当前位置：${current.caption}。 截图期间位置或地图摆放发生了变化。` }
      }
      const scale = { near: '附近', district: '片区', overview: '世界全图' }[captureZoom]
      const label = useScene ? '场景内部' : scale
      return {
        text: `${text} 画面：${label}。`,
        blobs: [{ bytes, mime: 'image/jpeg', name: 'house-look.jpg', fallbackText: `画面位置：${caption}（${label}）。` }],
      }
    } catch (error) {
      if (!capture.signal.aborted && !signal?.aborted) this.host?.log.debug(`[cortico-house] house_look: ${String(error)}`)
      if (error instanceof Error && error.message === BROWSER_MISSING_MESSAGE) {
        return { text: text + ' ' + error.message }
      }
      const current = readLocation()
      const message = capture.signal.aborted || signal?.aborted ? '截图已取消' : '世界画面暂时无法生成'
      return { text: `当前位置：${current.caption}。 ${message}。` }
    } finally {
      this.lookCapture = null
    }
  }

  private executeHouseGo(args: Record<string, unknown>, now: number): string {
    const rawScene = typeof args.scene === 'string' ? args.scene.trim() : ''
    const peek = args.peek === true
    const rawTo = typeof args.to === 'string' ? args.to.trim() : ''
    const rawOutfit = typeof args.outfit === 'string' ? args.outfit.trim() : ''
    const rawActivity = typeof args.activity === 'string' ? args.activity.trim() : ''
    const rawSay = typeof args.say === 'string' ? args.say.trim() : ''
    const rawAct = typeof args.act === 'string' ? args.act.trim() : ''
    const { scenes } = scanScenes(this.sceneScanOptions())
    this.reconcileUnavailableActiveWorld(now, true, scenes)
    const { meta, placements, journeyKinds, mappedScenes } = this.resolveWorldContext(scenes)
    const worldSpace = buildWorldLivingSpace(meta)
    const dynamicFigures = this.getInstalledFigures()
    const noPacks = '当前尚未安装独立房子，可以在控制台「世界与房子」中导入。'
    if (!scenes.length && this.state.scene) this.resetSceneLocation()
    if (!scenes.length && !worldSpace && (args.scene !== undefined || args.to !== undefined || peek)) return noPacks
    const catalogList = mappedScenes.map(s => `${sceneName(s.name)} (${s.id})`)
    if (worldSpace) catalogList.push(`${sceneName(meta.name)} (${meta.theme})`)
    const catalog = catalogList.join('、') || '无'

    let target: SceneManifest | undefined
    let targetIsWorld = false
    if (rawScene) {
      target = resolveSceneByQuery(scenes, rawScene)
      if (!target && worldSpace) {
        const q = rawScene.toLowerCase()
        const wNames = [meta.theme, sceneName(meta.name), sceneName(meta.name, 'zh'), sceneName(meta.name, 'en')]
          .filter(Boolean).map(n => n.toLowerCase())
        if (wNames.includes(q) || /^(?:world|outdoor|outdoors|世界|大世界|户外|室外|广场)$/i.test(rawScene)) {
          target = worldSpace
          targetIsWorld = true
        }
      }
    } else if (this.state.scene) {
      target = scenes.find(s => s.id === this.state.scene)
    } else if (worldSpace) {
      target = worldSpace
      targetIsWorld = true
    }

    if (args.scene !== undefined && (!rawScene || !target)) {
      throw new Error(`未识别场景「${rawScene}」。可用场景：${catalog}。`)
    }

    if (peek) {
      if (!target) {
        throw new Error(`当前场景「${this.state.scene}」暂不可用。可用场景：${catalog}。`)
      }
      return targetIsWorld
        ? formatScenePeek({ ...target, id: meta.theme }, null, new Map())
        : formatScenePeek(target, meta, placements)
    }

    const prevScene = this.activeScene(scenes)
    const switched = targetIsWorld ? Boolean(this.state.scene !== '') : Boolean(target && target.id !== this.state.scene)
    const current = switched ? undefined : this.state.spot
    const courtyardSpot = rawTo && !targetIsWorld && target?.id === 'courtyard' ? resolveHouseTarget(rawTo, current) : null
    const selectedSpot = rawTo && target
      ? (courtyardSpot && target.spots.some(s => s.id === courtyardSpot) ? courtyardSpot : resolveSceneTarget(target, rawTo, current))
      : switched ? target!.defaultSpot : null
    const spotList = target?.spots.map(s => `${s.label} (${s.id})`).join('、')
    if (args.to !== undefined && (!rawTo || !selectedSpot)) {
      throw new Error(target
        ? `${targetIsWorld ? '世界' : '场景'}「${sceneName(target.name)}」没有点位「${rawTo}」。可用点位：${spotList}。`
        : `当前场景「${this.state.scene}」暂不可用。可用场景：${catalog}。`)
    }
    const selectedOutfit = rawOutfit ? resolveOutfitSelection(rawOutfit, dynamicFigures) : null
    if (args.outfit !== undefined && !selectedOutfit) {
      throw new Error(`未识别衣橱里的装扮「${rawOutfit}」。当前可用：${formatWardrobeSummary(dynamicFigures)}。`)
    }

    const moved = switched || (selectedSpot !== null && selectedSpot !== this.state.spot)
    const transitPhrase = !targetIsWorld && switched && target && prevScene
      ? buildTransitPhrase(prevScene, target, scenes, meta, placements, journeyKinds(prevScene.id, target.id))
      : ''
    const actWord = rawAct ? normalizePetAction(rawAct) : null
    const targetSpot = selectedSpot ?? (targetIsWorld && !this.state.spot ? worldSpace!.defaultSpot : this.state.spot)
    const canBedPose = Boolean(target && targetSpot && supportsBedPose(target, targetSpot))
    const actBedPose: BedPose | undefined = canBedPose
      ? (actWord === 'sleep'
        ? 'sleep'
        : (actWord && (actWord === 'sit' || DESKTOP_WAKING_MOTIONS.has(actWord)) && this.state.bedPose === 'sleep' ? 'sit' : undefined))
      : undefined
    const bedPoseChanged = Boolean(actBedPose && actBedPose !== this.state.bedPose)
    if (selectedSpot || rawActivity || targetIsWorld || bedPoseChanged) {
      const spot = targetSpot
      const activity = rawActivity || (moved ? '' : this.state.activity)
      const mapped = target && rawActivity ? mapSceneActivity(target, rawActivity, spot) : {}
      const bedPose = rawActivity
        ? ((!mapped.spot || mapped.spot === spot ? mapped.bedPose : undefined) ?? actBedPose)
        : (actBedPose ?? (moved ? undefined : this.state.bedPose))
      if (selectedSpot || rawActivity || bedPoseChanged || (targetIsWorld && spot && spot !== this.state.spot)) {
        this.setActivity(
          { spot, activity, bedPose, source: selectedSpot ? 'self' : this.state.source },
          now, now, targetIsWorld ? null : target, targetIsWorld ? worldSpace ?? undefined : undefined,
        )
        if (selectedSpot) {
          this.state.selectedInBatch = this.batchActive
          this.pushLog('self', target?.spots.find(s => s.id === spot)?.label ?? spot)
        }
      }
    }
    if (!canBedPose && actWord) {
      if (actWord === 'sleep' || actWord === 'sit') {
        this.desktopPosture = { pose: actWord, at: this.nextPostureAt(now), scene: this.state.scene, spot: this.state.spot }
      } else if (DESKTOP_WAKING_MOTIONS.has(actWord)) {
        this.desktopPosture = null
      }
    }

    const outfitChanged = selectedOutfit ? this.applyOutfit(selectedOutfit, now) : false
    if (selectedOutfit) this.tentativePetSet = null
    if (selectedSpot || switched) this.pendingLateBedWindow = null
    const cleanSay = rawSay ? cleanPetSayScript(rawSay) : undefined
    const mappedAct = rawAct ? normalizePetAction(rawAct) ?? undefined : undefined
    if (cleanSay) this.pushLog('say', cleanSay.slice(0, 36))
    if (mappedAct) this.pushLog('act', mappedAct)
    if (moved && this.pendingAmbient?.scene !== this.state.scene) this.pendingAmbient = null
    this.needsLocationBrief = false
    this.pendingExternalSwitch = null
    this.inFlightBrief = null

    const scene = this.activeScene(scenes)
    const activeWorldSpace = !this.state.scene ? buildWorldLivingSpace(meta) : null
    const livingSpace = scene ?? activeWorldSpace
    const isLookAround = !rawScene && !rawTo && !rawOutfit && !rawActivity && !rawSay && !rawAct
    let persistNeeded = Boolean(selectedSpot || rawActivity || selectedOutfit || bedPoseChanged)
    if (isLookAround) {
      const nextIds = mappedScenes.map(s => s.id)
      const previous = this.state.knownWorldCatalog
      if (previous?.theme !== meta.theme || previous.sceneIds.length !== nextIds.length || previous.sceneIds.some((id, idx) => id !== nextIds[idx])) {
        this.state.knownWorldCatalog = { theme: meta.theme, sceneIds: nextIds }
        persistNeeded = true
      }
    }
    if (persistNeeded) this.savePersisted()
    if (cleanSay || mappedAct) this.publishCue({ say: cleanSay, act: mappedAct }, now)
    else if (selectedSpot || rawActivity || selectedOutfit) this.server?.publish(this.toLivePayload(now))

    const validNote = scene && supportsStudyNote(scene) && (now - (this.state.studyNoteAtMs ?? 0) <= STUDY_NOTE_TTL_MS)
      ? this.state.studyNote : undefined
    const outfitLabel = outfitShortName(this.state.outfit, dynamicFigures, this.state.figureScheme)
    const loc = scene ? placements.get(scene.id) : undefined
    const placeTag = loc?.regionName ? `${meta ? `${sceneName(meta.name)}·` : ''}${loc.regionName}·` : ''
    const status = scene ? `场景：${placeTag}${sceneName(scene.name)} (${scene.id})。`
      : activeWorldSpace ? `世界：${sceneName(meta.name)} (${meta.theme})。`
      : !this.state.scene ? this.outdoorLabel() + '。' + (!scenes.length ? noPacks : '') + '穿着：' + outfitLabel + '。'
      : `当前场景「${this.state.scene}」暂不可用，保留点位「${this.state.spot}」。穿着：${outfitLabel}。`
    const receiptSpot = scene ? this.state.spot : (activeWorldSpace && !activeWorldSpace.spots.some(s => s.id === this.state.spot) ? activeWorldSpace.defaultSpot : this.state.spot)
    const receipt = livingSpace ? buildSensoryReceipt({
      scene: livingSpace, spot: receiptSpot, moved, switched, transitPhrase, nowMs: now, timezone: this.timezone, hour: localHourInZone(now, this.timezone),
      weather: this.weatherSnap?.weather ?? 'clear', weatherDesc: this.weatherSnap?.desc,
      outfit: this.state.outfit, outfitLabel, outfitChanged, activity: this.state.activity,
      sleepingInBed: this.state.bedPose === 'sleep' && this.cfg.nightSleep, studyNote: validNote, said: cleanSay,
    }) : (cleanSay ? `3D 画面里冒出了短暂气泡：「${shortActivityText(cleanSay, 28)}」（仅 3D 场景可见，未进入对话记录）。` : '')
    if (isLookAround) {
      return status + receipt + '\n' + [
        mappedScenes.length ? formatWorldCatalog(mappedScenes, meta, placements) : '',
        livingSpace ? formatSceneLayout(livingSpace) : '',
        `衣橱现有：${formatWardrobeSummary(dynamicFigures)}。`,
      ].filter(Boolean).join('\n')
    }
    if (switched && livingSpace) {
      return `${status}${receipt}\n${formatSceneLayout(livingSpace)}`
    }
    return status + receipt
  }

  // ── 第二层反馈：变天落雨与入夜亮灯的静默 piggyback 微感 ────────────────────

  private checkDuskTransition(now: number, scenes?: readonly SceneManifest[]): void {
    const curHour = localHourInZone(now, this.timezone)
    const prevHour = this.lastObservedHour
    this.lastObservedHour = curHour
    const scene = this.activeScene(scenes)
    if (prevHour === null || !scene?.capabilities.lightsAmbient) return

    const dayKey = localDayKey(now, this.timezone)
    if (
      prevHour < 18 &&
      curHour >= 18 &&
      this.state.duskNotedDay !== dayKey &&
      !supportsBedPose(scene, this.state.spot)
    ) {
      this.state.duskNotedDay = dayKey
      this.savePersisted()
      this.queueAmbientNote('dusk-lamps', now, scenes)
    }
  }

  private queueAmbientNote(kind: 'rain-start' | 'dusk-lamps', now: number, scenes?: readonly SceneManifest[]): void {
    if (!this.cfg.aware || !this.cfg.ambientSense || this.cfg.ambientDailyCap <= 0) return
    if (this.pendingAmbient && now - this.pendingAmbient.queuedAtMs > AMBIENT_PENDING_TTL_MS) {
      this.pendingAmbient = null
    }
    const { space } = this.resolveLivingSpace(scenes)
    if (!space || !this.canDeliverAmbient(space, kind) || !this.host?.pushDeferred || this.pendingAmbient) return

    const dayKey = localDayKey(now, this.timezone)
    const usedToday = this.state.ambientDay === dayKey ? (this.state.ambientCount ?? 0) : 0
    if (usedToday >= this.cfg.ambientDailyCap) return
    if (
      typeof this.state.lastAmbientAtMs === 'number' &&
      now - this.state.lastAmbientAtMs < AMBIENT_COOLDOWN_MS
    ) {
      return
    }

    const note: AmbientNote = { kind, scene: space.id, weatherDesc: this.weatherSnap?.desc, queuedAtMs: now }
    this.pendingAmbient = note
    this.host.pushDeferred(
      {
        type: 'house.ambient',
        origin: 'internal',
        senderKey: this.id,
        render: () => this.renderDeferredAmbient(note),
      },
      { trigger: 'piggyback' },
    )
  }

  private canDeliverAmbient(scene: SceneManifest, kind: AmbientNote['kind']): boolean {
    return kind === 'rain-start' ? scene.capabilities.weather.includes('rain') : scene.capabilities.lightsAmbient
  }

  private renderDeferredAmbient(note: AmbientNote): string | null {
    if (this.pendingAmbient !== note) return null
    this.pendingAmbient = null
    const now = Date.now()
    if (now - note.queuedAtMs > AMBIENT_PENDING_TTL_MS) return null
    const { space } = this.resolveLivingSpace()
    const { kind, weatherDesc } = note
    if (!space || space.id !== note.scene || !this.canDeliverAmbient(space, kind)) return null
    if (!this.cfg.aware || !this.cfg.ambientSense || this.cfg.ambientDailyCap <= 0) return null

    const dayKey = localDayKey(now, this.timezone)
    const usedToday = this.state.ambientDay === dayKey ? (this.state.ambientCount ?? 0) : 0
    if (usedToday >= this.cfg.ambientDailyCap) return null

    // 送达那一刻现验：如果等她醒来时雨已经停了，或入夜微感拖到了第二天白天，直接取消不发过期信息
    if (kind === 'rain-start' && this.weatherSnap?.weather !== 'rain') {
      return null
    }
    if (kind === 'dusk-lamps') {
      const h = localHourInZone(now, this.timezone)
      if (h >= 6 && h < 17) return null
    }

    const line = buildAmbientTransitionLine(kind, this.state.spot, weatherDesc,
      space.id === 'courtyard' ? undefined : sceneName(space.name))
    this.inFlightAmbient = { dayKey, at: now, line }
    return line
  }

  // ── 路线 A 底座：旁路观察工具流、心气文件与天气 ───────────────────────────

  private handleObservedToolCall(name: string, args: Record<string, unknown>, now = Date.now()): void {
    if (name === 'house_go') return

    // 1. 桌宠说话（pet_say / live2d_pet_say / pet_ask）
    if (this.cfg.syncPetSpeech && (name === 'pet_say' || name === 'live2d_pet_say')) {
      const raw = typeof args.script === 'string' ? args.script : ''
      const clean = cleanPetSayScript(raw)
      const scriptPosture = extractScriptPosture(raw)
      if (scriptPosture) {
        this.applyDesktopPosture(
          { pose: scriptPosture, at: this.nextPostureAt(now) },
          { explicit: true, publish: !clean },
        )
      }
      if (clean) {
        this.pushLog('say', clean.slice(0, 36))
        this.publishCue({ say: clean }, now)
      }
      return
    }

    if (this.cfg.syncPetSpeech && name === 'pet_ask') {
      const q = typeof args.question === 'string' ? cleanPetSayScript(args.question) : ''
      if (q) {
        this.pushLog('say', q.slice(0, 36))
        this.publishCue({ say: q }, now)
      }
      return
    }

    // 2. 桌宠纯动作序列（pet_act）与桌面走动（pet_walk / pet_move）
    if (this.cfg.syncPetSpeech && (name === 'pet_walk' || name === 'pet_move')) {
      this.applyDesktopPosture({ pose: 'wake', at: this.nextPostureAt(now) })
      return
    }

    if (this.cfg.syncPetSpeech && name === 'pet_act') {
      const list = Array.isArray(args.actions) ? args.actions : []
      const mapped = list
        .filter((x): x is string => typeof x === 'string')
        .map((w) => normalizePetAction(w))
        .filter((w): w is string => Boolean(w))
      if (!mapped.length) return
      this.clearStaggerTimers()
      const posture = extractPostureFromActions(mapped)
      if (posture) {
        this.applyDesktopPosture(
          { pose: posture, at: this.nextPostureAt(now) },
          { explicit: true, publish: false },
        )
      }
      const [first, ...rest] = mapped
      this.pushLog('act', mapped.join(', '))
      this.publishCue({ act: first }, now)
      rest.forEach((word, idx) => {
        const tm = setTimeout(() => {
          this.staggerTimers.delete(tm)
          this.publishCue({ act: word })
        }, (idx + 1) * ACTION_STAGGER_MS)
        tm.unref?.()
        this.staggerTimers.add(tm)
      })
      return
    }

    // 3. 桌宠换装（pet_set）—— 若存在 botDir/config.json 则把暂态换装隔离在 this.state 之外，避免被其他写盘顺手持久化到 house.json
    if (this.cfg.syncPetOutfit && name === 'pet_set') {
      const fig = typeof args.figure === 'string' ? args.figure : undefined
      const scheme = typeof args.scheme === 'string' ? args.scheme : undefined
      const dynamicFigures = this.getInstalledFigures()
      const currentOutfit = this.tentativePetSet?.outfit ?? this.state.outfit
      const selected = resolveDesktopFigureSelection(fig ?? (scheme ? currentOutfit : undefined), scheme, dynamicFigures)
      if (selected) {
        const resolvedScheme = selected.scheme ?? (selected.outfit === currentOutfit ? (this.tentativePetSet?.scheme ?? this.state.figureScheme) : undefined)
        const hasBotConfig = existsSync(join(this.botDir, 'config.json'))
        if (hasBotConfig) {
          this.tentativePetSet = { at: now, outfit: selected.outfit, scheme: resolvedScheme }
          this.server?.publish(this.toLivePayload(now))
        } else {
          this.applyOutfit({ outfit: selected.outfit, scheme: resolvedScheme }, now)
          this.savePersisted()
          this.server?.publish(this.toLivePayload(now))
        }
      }
      return
    }

    // 文件活动只更新书签。位置读取已写入的 life.json。
    if (!this.cfg.syncLife || !supportsStudyNote(this.activeScene())) return
    const note = extractStudyBookmark(name, args)
    if (!note || note === this.state.studyNote) return
    const rawPath = typeof args.path === 'string' ? args.path.trim()
      : typeof args.file_path === 'string' ? args.file_path.trim()
      : typeof args.file === 'string' ? args.file.trim()
      : undefined
    if (this.batchActive) {
      this.pendingStudyBookmark = { note, path: rawPath, at: now }
      return
    }
    this.applyStudyBookmark({ note, path: rawPath, at: now })
  }

  private commitPendingStudyBookmark(now: number): void {
    const pending = this.pendingStudyBookmark
    if (!pending) return
    this.pendingStudyBookmark = null
    this.applyStudyBookmark({ ...pending, at: Math.max(pending.at, now) })
  }

  private applyStudyBookmark(item: PendingStudyBookmark): void {
    if (!this.cfg.syncLife || !supportsStudyNote(this.activeScene())) return
    if (item.path && !item.path.includes('..') && !/^[a-zA-Z]:|^[/\\]/.test(item.path)) {
      const wsDir = join(this.botDir, 'workspace')
      if (existsSync(wsDir) && !existsSync(join(wsDir, item.path))) {
        // 真实工作区存在但目标相对路径文件并不存在（例如失败的 read_file），不记入书签
        return
      }
    }
    if (item.note === this.state.studyNote) return
    this.state.studyNote = item.note
    this.state.studyNoteAtMs = item.at
    this.state.updatedAtMs = Math.max(item.at, this.state.updatedAtMs)
    this.savePersisted()
    this.pushLog('note', item.note)
    this.server?.publish(this.toLivePayload(item.at))
  }

  private readDesktopPetConfigSkin(dynamicFigures?: readonly InstalledFigurePack[]): { selection: OutfitSelection | null; mtimeMs: number } | null {
    const file = join(this.botDir, 'config.json')
    if (!existsSync(file)) return null
    try {
      const { mtimeMs } = statSync(file)
      const raw = JSON.parse(readFileSync(file, 'utf8')) as {
        worlds?: Record<string, { skin?: Record<string, unknown> }>
      }
      const skin = raw?.worlds?.['desktop-pet']?.skin
      if (!skin || typeof skin !== 'object' || Array.isArray(skin)) return { selection: null, mtimeMs }
      const figures = dynamicFigures ?? this.getInstalledFigures()
      const fig = typeof skin.figure === 'string' && skin.figure.trim() ? skin.figure.trim() : 'coo'
      const rawScheme = typeof skin.scheme === 'string' && skin.scheme.trim() ? skin.scheme.trim() : undefined
      const pack = findInstalledFigure(figures, fig)

      // 优先兼容官方桌宠多轴形象（如 Coo 5 轴 palette/head/side/glasses/neck 或 Whale 2 轴 scheme/outfit）：
      // 若存在显式单轴微调字段（非仅 scheme），优先按形象包 axes 顺序拼接，避免残留旧预设 scheme 遮蔽微调；
      // 仅含 scheme（如 Whale 组合预设 deepseek-maid）时先按 rawScheme 匹配，再回退按轴拼接。
      let selection: OutfitSelection | null = null
      if (pack && pack.axes.length > 1) {
        const hasAxisFields = pack.axes.some(a => typeof skin[a.id] === 'string' && (skin[a.id] as string).trim() !== '')
        const hasNonSchemeAxisFields = pack.axes.some(
          a => a.id !== 'scheme' && typeof skin[a.id] === 'string' && (skin[a.id] as string).trim() !== '',
        )
        const combineAxes = () => {
          const combined = pack.axes
            .map(a => {
              const val = typeof skin[a.id] === 'string' ? (skin[a.id] as string).trim().toLowerCase() : ''
              return val || a.options[0]?.id || ''
            })
            .filter(Boolean)
            .join('-')
          return combined ? resolveDesktopFigureSelection(fig, combined, figures) : null
        }
        if (hasNonSchemeAxisFields) {
          selection = combineAxes()
          if (!selection && rawScheme) selection = resolveDesktopFigureSelection(fig, rawScheme, figures)
        } else {
          if (rawScheme) selection = resolveDesktopFigureSelection(fig, rawScheme, figures)
          if (!selection && hasAxisFields) selection = combineAxes()
        }
      } else if (pack && pack.axes.length === 1) {
        const axisVal = typeof skin[pack.axes[0]!.id] === 'string' && (skin[pack.axes[0]!.id] as string).trim()
          ? (skin[pack.axes[0]!.id] as string).trim()
          : undefined
        selection = resolveDesktopFigureSelection(fig, rawScheme ?? axisVal, figures)
      }
      if (!selection) {
        selection = resolveDesktopFigureSelection(fig, rawScheme, figures)
          ?? resolveDesktopFigureSelection(fig, undefined, figures)
      }
      return { selection, mtimeMs }
    } catch {
      return null
    }
  }

  /**
   * 兼容未打本地补丁的官方桌宠：当用户在桌宠换装界面调整配色/多轴配饰时，
   * 官方 desktop-pet.figure 事件不含 dress.id，但桌宠会将最新 skin 落盘到 config.json。
   * 此处仅在 config.json mtime 前进且 worlds['desktop-pet'].skin 实际变化时同步，避免误覆盖独立换装。
   */
  private syncFromDesktopConfig(now: number): void {
    if (!this.cfg.syncPetOutfit || this.tentativePetSet || this.batchActive) return
    const file = join(this.botDir, 'config.json')
    if (!existsSync(file)) return
    let mtimeMs: number
    try {
      mtimeMs = statSync(file).mtimeMs
    } catch {
      return
    }
    if (mtimeMs <= this.lastBotConfigMtime) return
    const cfg = this.readDesktopPetConfigSkin()
    if (!cfg) return
    this.lastBotConfigMtime = Math.max(this.lastBotConfigMtime, cfg.mtimeMs)
    if (!cfg.selection) return
    const skinKey = `${cfg.selection.outfit}:${cfg.selection.scheme ?? ''}`
    const prevKey = this.lastObservedDesktopSkinKey
    this.lastObservedDesktopSkinKey = skinKey
    if (prevKey === null || skinKey === prevKey) return
    if (cfg.mtimeMs <= (this.state.outfitAtMs ?? 0)) return
    if (this.applyOutfit(cfg.selection, cfg.mtimeMs)) {
      this.savePersisted()
      this.server?.publish(this.toLivePayload(now))
    }
  }

  private reconcilePendingPetSet(now: number): void {
    const pending = this.tentativePetSet
    if (!pending) return
    const cfg = this.readDesktopPetConfigSkin()
    this.tentativePetSet = null
    if (!cfg || !cfg.selection) {
      // 无法核实桌宠已提交换装（配置暂不可读或无有效皮肤）：保守丢弃暂态，绝不落盘未确认换装
      this.server?.publish(this.toLivePayload(now))
      return
    }
    const matched = cfg.selection.outfit === pending.outfit &&
      (!pending.scheme || cfg.selection.scheme === pending.scheme)
    if (matched) {
      this.lastBotConfigMtime = Math.max(this.lastBotConfigMtime, cfg.mtimeMs)
      this.lastObservedDesktopSkinKey = `${cfg.selection.outfit}:${cfg.selection.scheme ?? ''}`
      const resolvedScheme = cfg.selection.scheme ?? pending.scheme
      this.applyOutfit({ outfit: cfg.selection.outfit, scheme: resolvedScheme }, pending.at)
      this.savePersisted()
      if (resolvedScheme !== pending.scheme) this.server?.publish(this.toLivePayload(now))
      return
    }
    // 桌宠侧未提交该 pet_set（可能被拒绝、参数无效或改写了另一套多轴皮肤）：
    // 不推进 lastBotConfigMtime 以免吞掉桌宠真实落盘皮肤，丢弃暂态并重推已确认状态（house.json 从未被污染）
    this.server?.publish(this.toLivePayload(now))
  }

  private async maybeRefreshWeather(now: number, isInitialBoot: boolean, scenes?: readonly SceneManifest[]): Promise<void> {
    if (!this.cfg.syncWeather) {
      if (this.weatherSnap) {
        this.weatherSnap = null
        this.server?.publish(this.toLivePayload(now, scenes))
      }
      return
    }
    const startingSpace = this.resolveLivingSpace(scenes).space
    if (!startingSpace?.capabilities.weather.includes('rain')) return
    const city = String(this.cfg.weatherCity ?? '').trim()
    const cityChanged = city !== this.lastWeatherCity
    if (cityChanged) {
      this.lastWeatherCity = city
      this.weatherFailCount = 0
      this.lastWeatherAttemptMs = 0
      this.weatherRequestSeq++
      if (this.weatherSnap) {
        const hadVisible = this.weatherSnap.weather === 'rain' || Boolean(this.weatherSnap.desc)
        this.weatherSnap = null
        if (hadVisible) this.server?.publish(this.toLivePayload(now, scenes))
      }
    }
    const expireStaleWeather = () => {
      if (this.weatherSnap && now - this.weatherSnap.fetchedAtMs >= WEATHER_STALE_MS) {
        const hadVisible = this.weatherSnap.weather === 'rain' || Boolean(this.weatherSnap.desc)
        this.weatherSnap = null
        if (hadVisible) this.server?.publish(this.toLivePayload(now, scenes))
      }
    }
    if (
      !cityChanged &&
      this.weatherSnap &&
      now - this.weatherSnap.fetchedAtMs < WEATHER_TTL_MS
    ) {
      return
    }
    if (!cityChanged && this.weatherFailCount > 0) {
      const backoff = WEATHER_BACKOFF_MS[Math.min(this.weatherFailCount - 1, WEATHER_BACKOFF_MS.length - 1)]!
      if (now - this.lastWeatherAttemptMs < backoff) {
        expireStaleWeather()
        return
      }
    }
    if (this.weatherFetching) return
    this.weatherFetching = true
    this.lastWeatherAttemptMs = now
    const reqSeq = ++this.weatherRequestSeq
    try {
      const snap = await fetchRealWeather(city, this.fetchImpl)
      if (reqSeq !== this.weatherRequestSeq) return
      if (!snap) {
        this.weatherFailCount++
        expireStaleWeather()
        return
      }
      this.weatherFailCount = 0
      const prevW = this.weatherSnap?.weather
      const prevDesc = this.weatherSnap?.desc
      this.weatherSnap = { ...snap, fetchedAtMs: now }
      this.lastWeatherCity = city
      if (this.resolveLivingSpace().space?.id !== startingSpace.id) return
      if (snap.weather !== prevW || snap.desc !== prevDesc) {
        this.pushLog('weather', snap.desc)
        this.server?.publish(this.toLivePayload(now))
      }
      // 晴转雨时（或刚开机发现下雨且她正待在露天露台/院子时）挂一条静默落雨微感
      const turnedToRain = prevW === 'clear' && snap.weather === 'rain'
      const caughtOutdoorsInRain =
        isInitialBoot &&
        snap.weather === 'rain' &&
        startingSpace.id === 'courtyard' && (this.state.room === 'terrace' || this.state.room === 'courtyard')
      if (turnedToRain || caughtOutdoorsInRain) {
        this.queueAmbientNote('rain-start', now)
      }
    } finally {
      this.weatherFetching = false
    }
  }

  private syncFromDesktopHistory(initial: boolean): void {
    if ((!this.cfg.syncPetOutfit && !this.cfg.syncPetSpeech) || !this.host?.store) return
    const store = this.host.store
    const latest = store.latestCursor()
    if (!initial && latest <= this.lastStoreCursor) return
    if (initial && !this.cfg.syncPetOutfit) {
      this.lastStoreCursor = latest
      return
    }

    const PAGE_SIZE = 256
    const MAX_PAGES = 16
    const dynamicFigures = this.cfg.syncPetOutfit ? this.getInstalledFigures() : []
    let accepted = false

    const tryApplyEvent = (ev: EventEnvelope): boolean => {
      if (!initial && this.cfg.syncPetSpeech && ev.type === 'desktop-pet.touch') {
        const at = Date.parse(ev.ts)
        const touch = ev.meta?.touch as { kind?: unknown; woke?: unknown } | undefined
        const kind = typeof touch?.kind === 'string' ? touch.kind : ''
        const wokeDesktop = touch?.woke === true || kind === 'throw' || kind === 'drop'
        if (Number.isFinite(at) && wokeDesktop) {
          this.applyDesktopPosture({ pose: 'wake', at })
        }
        return false
      }
      if (!this.cfg.syncPetOutfit || ev.type !== 'desktop-pet.figure') return false
      const at = Date.parse(ev.ts)
      if (!Number.isFinite(at) || at <= (this.state.outfitAtMs ?? 0)) return false
      const fig = ev.meta?.figure as { kind?: unknown; name?: { id?: unknown }; dress?: { id?: unknown } } | undefined
      if (!fig || fig.kind === 'failed' || typeof fig.name?.id !== 'string') return false
      const scheme = typeof fig.dress?.id === 'string' ? fig.dress.id : undefined
      let selected = resolveDesktopFigureSelection(fig.name.id, scheme, dynamicFigures)
      // 兼容官方原版桌宠：其 desktop-pet.figure 事件不附带 dress.id；若事件缺少具体配色/配饰，从已落盘的 config.json 补齐同形象的真实皮肤
      if (!scheme && selected) {
        const cfgSkin = this.readDesktopPetConfigSkin(dynamicFigures)
        if (cfgSkin?.selection && cfgSkin.selection.outfit === selected.outfit && cfgSkin.selection.scheme) {
          selected = cfgSkin.selection
          this.lastBotConfigMtime = Math.max(this.lastBotConfigMtime, cfgSkin.mtimeMs)
          this.lastObservedDesktopSkinKey = `${cfgSkin.selection.outfit}:${cfgSkin.selection.scheme}`
        }
      }
      if (!selected) return false
      this.tentativePetSet = null
      this.applyOutfit(selected, at)
      return true
    }

    if (initial) {
      // 启动回放：从 latest 往前按页翻查，命中最新一条合法换装事件即止，超过 256 条突发事件也不漏最旧换装
      let toCursor = latest
      for (let page = 0; page < MAX_PAGES && toCursor >= 0; page++) {
        const events: EventEnvelope[] = store.range({ source: 'desktop-pet', toCursor, limit: PAGE_SIZE })
        if (!events.length) break
        for (let i = events.length - 1; i >= 0; i--) {
          if (tryApplyEvent(events[i]!)) {
            accepted = true
            break
          }
        }
        if (accepted || events.length < PAGE_SIZE || events[0]!.cursor <= 0) break
        toCursor = events[0]!.cursor - 1
      }
      this.lastStoreCursor = latest
    } else {
      let fromCursor = this.lastStoreCursor + 1
      let lastProcessedCursor = this.lastStoreCursor
      for (let page = 0; page < MAX_PAGES; page++) {
        const events: EventEnvelope[] = store.range({ source: 'desktop-pet', fromCursor, toCursor: latest, limit: PAGE_SIZE })
        if (!events.length) {
          lastProcessedCursor = latest
          break
        }
        for (const ev of events) {
          if (ev.cursor > lastProcessedCursor) lastProcessedCursor = ev.cursor
          if (tryApplyEvent(ev)) accepted = true
        }
        const tailCursor = events[events.length - 1]!.cursor
        if (events.length < PAGE_SIZE || tailCursor >= latest) {
          lastProcessedCursor = latest
          break
        }
        fromCursor = tailCursor + 1
      }
      this.lastStoreCursor = lastProcessedCursor
    }

    if (accepted) {
      this.savePersisted()
      if (!initial) this.server?.publish(this.toLivePayload())
    }
  }

  private applyOutfit(selection: OutfitSelection, at: number): boolean {
    const scheme = selection.scheme ?? (selection.outfit === this.state.outfit ? this.state.figureScheme : undefined)
    const changed = selection.outfit !== this.state.outfit || scheme !== this.state.figureScheme
    this.state.outfitAtMs = at
    if (changed) {
      this.state.outfit = selection.outfit
      this.state.figureScheme = scheme
      this.state.updatedAtMs = Math.max(at, this.state.updatedAtMs)
      this.pushLog('outfit', scheme ? selection.outfit + ':' + scheme : selection.outfit)
    }
    return changed
  }

  private readLifeJson(): LifeJsonSnapshot | null {
    const file = join(this.dataDir, 'life.json')
    try {
      const { mtimeMs } = statSync(file)
      if (mtimeMs !== this.lastLifeMtime) {
        this.lifeSnapshot = JSON.parse(readFileSync(file, 'utf8')) as LifeJsonSnapshot | null
        this.lastLifeMtime = mtimeMs
      }
      return this.lifeSnapshot
    } catch {
      this.lifeSnapshot = null
      this.lastLifeMtime = -1
      return null
    }
  }

  private watchDesktopPosture(store: WorldHost['store']): void {
    const channels = postureChannels[postureKey] ??= new WeakMap()
    let channel = channels.get(store)
    if (!channel) {
      channel = { events: new EventEmitter() }
      channels.set(store, channel)
    }
    const events = channel.events
    const update = (posture: DesktopPosture) => this.applyDesktopPosture(posture)
    events.on('posture', update)
    this.stopWatchingPosture = () => { events.off('posture', update) }
    if (channel.current) update(channel.current)
  }

  private nextPostureAt(now: number): number {
    return Math.max(now, this.state.sinceMs + 1, (this.state.bedPoseAtMs ?? 0) + 1, (this.desktopPosture?.at ?? 0) + 1)
  }

  private applyDesktopPosture({ pose, at }: DesktopPosture, opts: { explicit?: boolean; publish?: boolean } = {}): void {
    if (!this.cfg.syncPetSpeech) return
    const livingSpace = this.resolveLivingSpace().space
    const onBed = supportsBedPose(livingSpace, this.state.spot)
    const floorAt = Math.max(this.state.sinceMs, this.state.bedPoseAtMs ?? 0, this.desktopPosture?.at ?? 0)
    if (at <= floorAt) return

    let changed = false
    let wokeFromSleep = false
    if (onBed) {
      const previous = this.state.bedPose ?? 'sit'
      const bedPose = pose === 'wake' ? (previous === 'sleep' ? 'sit' : previous) : pose
      this.state.bedPose = bedPose
      this.state.bedPoseAtMs = at
      if (bedPose !== previous) {
        this.state.updatedAtMs = Date.now()
        changed = true
        wokeFromSleep = pose === 'wake' && previous === 'sleep'
      }
      this.desktopPosture = null
      this.savePersisted()
    } else if (pose === 'wake') {
      if (this.desktopPosture) {
        wokeFromSleep = this.desktopPosture.pose === 'sleep'
        this.desktopPosture = null
        changed = true
      }
    } else if (opts.explicit) {
      const prevPose = this.desktopPosture?.pose
      this.desktopPosture = { pose, at, scene: this.state.scene, spot: this.state.spot }
      if (prevPose !== pose) changed = true
    }

    if (changed || pose === 'wake') {
      this.clearStaggerTimers()
    }
    if (changed && opts.publish !== false) {
      if (pose === 'wake' && wokeFromSleep) this.publishCue({ act: 'wake' })
      else this.server?.publish(this.toLivePayload())
    }
  }

  private reconcileActivity(now: number, keepSpot = false, preScannedScenes?: readonly SceneManifest[]): void {
    let changed = false
    let save = this.batchBoundaryDirty
    const scenes = preScannedScenes ?? scanScenes(this.sceneScanOptions()).scenes
    if (!scenes.length && this.state.scene) this.resetSceneLocation()
    let { scene, worldSpace, space: livingSpace } = this.resolveLivingSpace(scenes)
    let consumedSameBatchBed = false
    if (this.pendingLateBedWindow && (now > this.pendingLateBedWindow.maxSetAt + 30_000 ||
        this.pendingLateBedWindow.sceneId !== this.state.scene || this.pendingLateBedWindow.spot !== this.state.spot)) {
      this.pendingLateBedWindow = null
    }
    if (this.cfg.syncLife && !this.batchActive && livingSpace) {
      const life = this.readLifeJson()
      const setAt = life?.activitySetAt
      const activity = typeof life?.activity === 'string' ? life.activity.trim() : ''
      const notExpired = typeof life?.activityUntil !== 'number' || now < life.activityUntil
      const normalFresh = typeof setAt === 'number' && setAt > this.state.activityThroughMs && setAt <= now
      const lateBedFresh = !normalFresh && !keepSpot && this.pendingLateBedWindow !== null &&
        typeof setAt === 'number' &&
        setAt >= this.pendingLateBedWindow.minSetAt &&
        setAt <= this.pendingLateBedWindow.maxSetAt &&
        setAt <= now &&
        setAt > (this.state.bedPoseAtMs ?? this.state.sinceMs)

      if (activity && notExpired && (normalFresh || lateBedFresh)) {
        const mapped = mapCrossSceneActivity(scenes, livingSpace, activity, this.state.spot)
        const sameSpace = !mapped.scene || (scene && mapped.scene.id === scene.id)
        const effectiveKeepSpot = keepSpot || lateBedFresh
        const targetScene = (!effectiveKeepSpot && mapped.scene) ? mapped.scene : scene
        const targetSpace = targetScene ?? (!effectiveKeepSpot || !mapped.scene ? worldSpace : null) ?? livingSpace
        const switchedScene = Boolean(targetScene && targetScene.id !== scene?.id)
        const spot = targetSpace.spots.some(s => s.id === mapped.spot)
          ? mapped.spot!
          : (switchedScene ? targetSpace.defaultSpot : this.state.spot)
        const isCurrentBed = sameSpace && !switchedScene && spot === this.state.spot && supportsBedPose(targetSpace, spot)
        if (!effectiveKeepSpot || (isCurrentBed && mapped.bedPose && setAt >= (this.state.bedPoseAtMs ?? this.state.sinceMs))) {
          changed = this.setActivity({
            spot,
            bedPose: mapped.bedPose,
            source: effectiveKeepSpot || (!switchedScene && !mapped.spot) ? this.state.source : 'life',
            activity,
          }, setAt, now, targetScene ?? null, targetScene ? undefined : worldSpace ?? undefined)
          if (switchedScene) {
            scene = targetScene
            livingSpace = targetScene
            worldSpace = null
            this.pendingLateBedWindow = null
            if (this.pendingAmbient?.scene !== this.state.scene) this.pendingAmbient = null
          } else if (effectiveKeepSpot && isCurrentBed && mapped.bedPose) {
            consumedSameBatchBed = true
            this.pendingLateBedWindow = null
          }
          save = true
        }
      }
    }

    if (keepSpot) {
      this.state.activityThroughMs = Math.max(this.state.activityThroughMs, now)
      if (!consumedSameBatchBed && livingSpace && supportsBedPose(livingSpace, this.state.spot)) {
        // Life 插件 500ms 防抖写盘可能晚于批次结束：给同床睡姿留短窗口，绝不放行跨场景或换点位
        this.pendingLateBedWindow = {
          sceneId: scene?.id ?? '',
          spot: this.state.spot,
          minSetAt: this.state.sinceMs,
          maxSetAt: now + 1_500,
        }
      }
    }
    const room = livingSpace?.spots.find(s => s.id === this.state.spot)?.room ?? ''
    if (livingSpace && room !== this.state.room) {
      this.state.room = room
      changed = save = true
    }
    if (save) this.savePersisted()
    const payload = this.toLivePayload(now, scenes)
    const previous = this.server?.currentState()
    if (this.server && (changed || payload.bedPose !== previous?.bedPose || payload.petPosture !== previous?.petPosture ||
      payload.sceneUnavailable !== previous?.sceneUnavailable || payload.weather !== previous?.weather ||
      payload.defaultMapTheme !== previous?.defaultMapTheme || payload.activeMapTheme !== previous?.activeMapTheme)) {
      this.server.publish(payload)
    }
  }

  private setActivity(
    next: Pick<PersistedHouseState, 'spot' | 'activity' | 'source' | 'bedPose'>,
    evidenceAtMs: number,
    now = evidenceAtMs,
    scene: SceneManifest | null | undefined = this.activeScene(),
    worldSpace?: SceneManifest,
  ): boolean {
    const resolvedWorldSpace = scene === null
      ? worldSpace
      : (scene ? undefined : worldSpace ?? (!this.state.scene ? this.activeWorldLivingSpace() ?? undefined : undefined))
    const effectiveSpace = scene ?? resolvedWorldSpace
    const switched = scene === null ? Boolean(this.state.scene) : Boolean(scene && scene.id !== this.state.scene)
    const moved = switched || next.spot !== this.state.spot
    if (moved) {
      this.desktopPosture = null
      this.clearStaggerTimers()
    }
    const activity = shortActivityText(next.activity, 24)
    const priorPoseAt = this.state.bedPoseAtMs ?? this.state.sinceMs
    const atBed = supportsBedPose(effectiveSpace, next.spot)
    const hasPose = moved || (next.bedPose !== undefined && evidenceAtMs >= priorPoseAt)
    const bedPose = atBed ? (switched ? next.bedPose : (hasPose ? next.bedPose : this.state.bedPose) ?? 'sit') : undefined
    const bedPoseAtMs = atBed ? (hasPose ? evidenceAtMs : priorPoseAt) : undefined
    const changed = moved || activity !== this.state.activity || bedPose !== this.state.bedPose
    this.state = {
      ...this.state,
      ...next,
      scene: scene === null ? '' : scene?.id ?? this.state.scene,
      room: effectiveSpace ? effectiveSpace.spots.find(s => s.id === next.spot)?.room ?? '' : scene === null ? '' : this.state.room,
      ...(scene === null ? { studyNote: undefined, studyNoteAtMs: undefined } : {}),
      activity,
      bedPose,
      bedPoseAtMs,
      emoji: scene?.id === 'courtyard' ? SPOT_DETAILS[next.spot]?.emoji ?? '🏡' : '',
      activityThroughMs: Math.max(this.state.activityThroughMs, evidenceAtMs),
      sinceMs: moved ? now : this.state.sinceMs,
      updatedAtMs: changed ? now : this.state.updatedAtMs,
    }
    if (moved && next.source === 'life') {
      this.pushLog('move', `${effectiveSpace ? sceneRoomName(effectiveSpace, this.state.room) : this.state.room} · ${activity}`)
    }
    return changed
  }

  private toLivePayload(now = Date.now(), scenes?: readonly SceneManifest[]): HouseLivePayload {
    const catalog = scenes ?? scanScenes(this.sceneScanOptions()).scenes
    const activeTheme = this.reconcileUnavailableActiveWorld(now, true, catalog)
    const allowedIds = resolveAvailableWorldIds(this.worldScanOptions())
    const scene = this.activeScene(catalog)
    const sceneId = catalog.length ? this.state.scene : ''
    const worldSpace = !sceneId ? this.activeWorldLivingSpace(activeTheme) : null
    const worldSpot = worldSpace?.spots.find(s => s.id === this.state.spot)
    const livingSpace = scene ?? (worldSpot ? worldSpace : null)
    const outdoors = !sceneId && !worldSpot
    const bedPose = supportsBedPose(livingSpace ?? undefined, this.state.spot)
      ? this.state.bedPose === 'sleep' && !this.cfg.nightSleep ? 'lie' : this.state.bedPose : undefined
    const petPosture = !bedPose && !outdoors && this.cfg.syncPetSpeech && this.desktopPosture
      && this.desktopPosture.scene === this.state.scene
      && this.desktopPosture.spot === this.state.spot
      ? this.desktopPosture.pose
      : undefined
    const validNote =
      this.state.studyNote &&
      typeof this.state.studyNoteAtMs === 'number' &&
      now - this.state.studyNoteAtMs <= STUDY_NOTE_TTL_MS
        ? this.state.studyNote
        : undefined
    return {
      mode: 'live',
      ...(this.botName ? { botName: this.botName } : {}),
      visitorHelperUrl: visitorHelperUrl(this.cfg.visitorHelperUrl),
      defaultMapTheme: normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds),
      activeMapTheme: activeTheme,
      scene: sceneId,
      ...(!scene && sceneId ? { sceneUnavailable: true } : {}),
      room: livingSpace?.spots.find(s => s.id === this.state.spot)?.room ?? '',
      ...(this.sayAt ? { saySeq: this.saySeq, sayAt: this.sayAt } : {}),
      spot: outdoors ? '' : this.state.spot,
      activity: outdoors ? '' : this.state.activity,
      emoji: (bedPose === 'sleep' || petPosture === 'sleep') ? '💤' : outdoors ? '' : this.state.emoji,
      ...(bedPose ? { bedPose } : {}),
      ...(petPosture ? { petPosture } : {}),
      outfit: this.tentativePetSet?.outfit ?? this.state.outfit,
      ...((this.tentativePetSet ? this.tentativePetSet.scheme : this.state.figureScheme)
        ? { figureScheme: this.tentativePetSet ? this.tentativePetSet.scheme : this.state.figureScheme }
        : {}),
      ...(livingSpace?.capabilities.weather.includes('rain') ? { weather: this.weatherSnap?.weather ?? 'clear', weatherDesc: this.weatherSnap?.desc } : {}),
      ...(supportsStudyNote(scene) && validNote ? { studyNote: validNote } : {}),
      since: new Date(this.state.sinceMs).toISOString(),
      updatedAt: new Date(this.state.updatedAtMs || now).toISOString(),
    }
  }

  private pushLog(kind: HouseLogEntry['kind'], summary: string): void {
    this.recentLogs.push({ at: new Date().toISOString(), kind, summary })
    if (this.recentLogs.length > 40) {
      this.recentLogs = this.recentLogs.slice(-40)
    }
  }

  private loadPersisted(dynamicFigures?: readonly InstalledFigurePack[]): void {
    const p = join(this.dataDir, STATE_FILE)
    if (!existsSync(p)) return
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as Partial<PersistedHouseState>
      const sceneId = parsed.scene === undefined
        ? typeof parsed.spot === 'string' && Object.hasOwn(SPOT_ROOM, parsed.spot) ? 'courtyard' : null
        : typeof parsed.scene === 'string' && (parsed.scene === '' || PACK_ID_RE.test(parsed.scene)) ? parsed.scene : null
      if (sceneId !== null && typeof parsed.spot === 'string' && (sceneId === '' ? (parsed.spot === '' || /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(parsed.spot)) : parsed.spot.trim())) {
        const scenes = scanScenes(this.sceneScanOptions()).scenes
        const allowedIds = resolveAvailableWorldIds(this.worldScanOptions())
        const worldLocations: NonNullable<PersistedHouseState['worldLocations']> = Object.create(null)
        if (parsed.worldLocations && typeof parsed.worldLocations === 'object') {
          for (const [key, location] of Object.entries(parsed.worldLocations)) {
            if (WORLD_THEME_ID_RE.test(key) && location && typeof location.scene === 'string' && typeof location.spot === 'string' &&
                (location.scene === '' ? (location.spot === '' || /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(location.spot)) : PACK_ID_RE.test(location.scene) && location.spot.trim())) {
              worldLocations[key] = { scene: location.scene, spot: location.spot }
            }
          }
        }
        const rawActiveTheme = typeof parsed.activeMapTheme === 'string' && WORLD_THEME_ID_RE.test(parsed.activeMapTheme)
          ? parsed.activeMapTheme : undefined
        let effectiveTheme = rawActiveTheme && allowedIds.has(rawActiveTheme) ? rawActiveTheme : undefined
        let effectiveSceneId = sceneId
        let effectiveSpot = parsed.spot
        let movedForMissingTheme = false
        if (rawActiveTheme && !allowedIds.has(rawActiveTheme)) {
          worldLocations[rawActiveTheme] = { scene: sceneId, spot: parsed.spot }
          const fallback = normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds)
          const { meta: fbMeta, mappedScenes } = this.resolveWorldContext(scenes, fallback)
          const fbWorldSpace = buildWorldLivingSpace(fbMeta)
          const savedFallback = worldLocations[fallback]
          const fbRestoreWorld = Boolean(savedFallback?.scene === '' && fbWorldSpace?.spots.some(sp => sp.id === savedFallback.spot))
          const restored = !fbRestoreWorld && savedFallback
            ? mappedScenes.find(s => s.id === savedFallback.scene && s.spots.some(sp => sp.id === savedFallback.spot))
            : undefined
          const fallbackScene = !fbRestoreWorld ? (restored ?? mappedScenes.find(s => s.id === selectDefaultScene(mappedScenes, this.cfg.defaultScene))) : undefined
          effectiveTheme = fallback
          movedForMissingTheme = true
          if (fallbackScene) {
            effectiveSceneId = fallbackScene.id
            effectiveSpot = restored && savedFallback ? savedFallback.spot : fallbackScene.defaultSpot
          } else if (fbWorldSpace) {
            effectiveSceneId = ''
            effectiveSpot = fbRestoreWorld && savedFallback ? savedFallback.spot : fbWorldSpace.defaultSpot
          }
        }
        if (!scenes.length || !effectiveSceneId) {
          effectiveSceneId = ''
          const worldTheme = effectiveTheme ?? normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds)
          const worldSpace = this.activeWorldLivingSpace(worldTheme)
          effectiveSpot = worldSpace
            ? (worldSpace.spots.some(sp => sp.id === effectiveSpot) ? effectiveSpot : worldSpace.defaultSpot)
            : ''
        }
        const scene = effectiveSceneId ? scenes.find(s => s.id === effectiveSceneId) : undefined
        const worldSpace = !effectiveSceneId
          ? this.activeWorldLivingSpace(effectiveTheme ?? normalizeWorldMapThemeId(this.cfg.defaultMapTheme, allowedIds))
          : null
        const livingSpace = scene ?? worldSpace ?? undefined
        const spot = livingSpace?.spots.find(s => s.id === effectiveSpot)
        const validSources = new Set(['self', 'life', 'tool', 'sleep', 'idle'])
        const hasActivityTime = typeof parsed.activityThroughMs === 'number'
        const since = typeof parsed.sinceMs === 'number' ? parsed.sinceMs : Date.now()
        const through = hasActivityTime ? parsed.activityThroughMs! : (parsed.source === 'self' ? since : 0)
        const interruptedSelection = parsed.selectedInBatch === true
        const hasActivity = hasActivityTime || parsed.source === 'self' || parsed.source === 'life'
        const validPose = parsed.bedPose === 'sleep' || parsed.bedPose === 'lie' || parsed.bedPose === 'sit' ? parsed.bedPose : undefined
        const bedPose = livingSpace ? (supportsBedPose(livingSpace, effectiveSpot) ? validPose ?? 'sit' : undefined) : effectiveSceneId ? validPose : undefined
        const saved = typeof parsed.outfit === 'string' ? parsed.outfit : ''
        const selection = (typeof parsed.figureScheme === 'string'
          ? resolveOutfitSelection(saved + ':' + parsed.figureScheme, dynamicFigures) : null)
          ?? resolveOutfitSelection(saved, dynamicFigures)
        const catalog = parsed.knownWorldCatalog
        const hasWorldCatalog = catalog && allowedIds.has(catalog.theme) &&
          Array.isArray(catalog.sceneIds) && catalog.sceneIds.every(id => typeof id === 'string' && PACK_ID_RE.test(id))
        this.state = {
          version: 2,
          scene: effectiveSceneId,
          spot: effectiveSpot,
          room: spot?.room ?? '',
          activity: livingSpace && !movedForMissingTheme && hasActivity && typeof parsed.activity === 'string' ? parsed.activity : '',
          emoji: effectiveSceneId === 'courtyard' ? SPOT_DETAILS[effectiveSpot]?.emoji ?? '🏡' : '',
          outfit: selection?.outfit ?? this.state.outfit,
          figureScheme: selection ? selection.scheme : this.state.figureScheme,
          outfitAtMs: Number.isFinite(parsed.outfitAtMs) ? parsed.outfitAtMs : Number.isFinite(parsed.updatedAtMs) ? parsed.updatedAtMs : since,
          source: livingSpace && validSources.has(String(parsed.source))
            ? (parsed.source as PersistedHouseState['source'])
            : 'idle',
          sinceMs: since,
          activityThroughMs: interruptedSelection ? Math.max(through, Date.now()) : through,
          bedPose: movedForMissingTheme && livingSpace ? (supportsBedPose(livingSpace, effectiveSpot) ? 'sit' : undefined) : bedPose,
          ...(bedPose && !movedForMissingTheme ? {
            bedPoseAtMs: typeof parsed.bedPoseAtMs === 'number' && Number.isFinite(parsed.bedPoseAtMs)
              ? Math.max(parsed.bedPoseAtMs, since)
              : Math.max(through, since),
          } : {}),
          updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
          ...(effectiveSceneId && typeof parsed.studyNote === 'string' && parsed.studyNote ? { studyNote: parsed.studyNote } : {}),
          ...(effectiveSceneId && typeof parsed.studyNoteAtMs === 'number' ? { studyNoteAtMs: parsed.studyNoteAtMs } : {}),
          ...(typeof parsed.ambientDay === 'string' ? { ambientDay: parsed.ambientDay } : {}),
          ...(typeof parsed.ambientCount === 'number' ? { ambientCount: parsed.ambientCount } : {}),
          ...(typeof parsed.lastAmbientAtMs === 'number' ? { lastAmbientAtMs: parsed.lastAmbientAtMs } : {}),
          ...(typeof parsed.duskNotedDay === 'string' ? { duskNotedDay: parsed.duskNotedDay } : {}),
          knownSceneIds: Array.isArray(parsed.knownSceneIds) && parsed.knownSceneIds.every(x => typeof x === 'string' && PACK_ID_RE.test(x))
            ? parsed.knownSceneIds
            : effectiveSceneId ? [effectiveSceneId] : [],
          ...(hasWorldCatalog ? { knownWorldCatalog: catalog } : {}),
          ...(effectiveTheme ? { activeMapTheme: effectiveTheme } : {}),
          ...(Object.keys(worldLocations).length ? { worldLocations } : {}),
        }
        this.batchBoundaryDirty = interruptedSelection || parsed.version !== 2 || parsed.scene === undefined || movedForMissingTheme
      }
    } catch {
      // 状态损坏按新默认值起步，不阻塞挂载
    }
  }

  private savePersisted(): boolean {
    const dst = join(this.dataDir, STATE_FILE)
    const tmp = `${dst}.tmp-${process.pid}-${randomUUID()}`
    let wrote = false
    try {
      mkdirSync(this.dataDir, { recursive: true })
      writeFileSync(tmp, JSON.stringify(this.state, null, 2) + '\n', 'utf8')
      wrote = true
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          renameSync(tmp, dst)
          wrote = false
          this.batchBoundaryDirty = false
          this.persistDirty = false
          return true
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          if ((code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') && attempt < 2) {
            sleepSyncMs(15 * (attempt + 1))
            continue
          }
          throw err
        }
      }
      return false
    } catch {
      // 磁盘瞬时忙不抛错打断主循环，标记脏位在后续 tick 重试落盘
      this.persistDirty = true
      return false
    } finally {
      if (wrote) {
        try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
      }
    }
  }
}
