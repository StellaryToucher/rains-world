import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { HOUSE_MIME_TYPES } from './figures.ts'
import { adapterSha256, adapterSha256Cached, readTrustedAdapters } from './scene-trust.ts'

type Vec3 = [number, number, number]
type LocalizedName = string | { zh?: string; en?: string }
export interface SceneSpot {
  id: string
  label: string
  position?: Vec3
  yaw?: number
  pose?: 'stand' | 'sit' | 'lie'
  seatHeight?: number
  room?: string
  floor?: number
  aliases?: string[]
  prop?: string
  action?: string
  interaction?: string | Record<string, unknown>
  sense?: string
}
export interface SceneSensory {
  day?: string
  dusk?: string
  night?: string
  rain?: string
}
export interface SceneWorldMap {
  zone?: string | Record<string, string>
  plot?: string | Record<string, string>
  shape?: string | Record<string, string>
  size?: string | Record<string, string>
  rotateDeg?: number | Record<string, number>
  yawDeg?: number | Record<string, number>
  yawOffset?: number | Record<string, number>
  scale?: number | Record<string, number>
  hideLargeGround?: boolean
  hideNames?: string[]
  exteriorModel?: string
  plinth?: string | Record<string, string>
  worldBackdrop?: boolean
  vessel?: {
    deckAnchor?: Vec3
    bowYawOffset?: number
  }
}
export interface SceneRoom {
  id: string
  name: LocalizedName
  floor?: number
  defaultSpot?: string
  aliases?: string[]
  position?: Vec3
}
export interface SceneModel {
  file: string
  scale?: number | Vec3
  position?: Vec3
  yaw?: number
  centerXZ?: boolean
  groundY?: number | null
  castShadow?: boolean
  receiveShadow?: boolean
}
export interface SceneEnvironment {
  dayNight?: boolean
  weather?: string[]
  ambientKinds?: string[]
  groundColor?: string
  skyColor?: string
  fogColor?: string
  fogNear?: number
  fogFar?: number
  toneMapping?: 'aces' | 'neutral' | 'agx' | 'none'
  exposure?: number
  ambientIntensity?: number
  sunIntensity?: number
}
export interface SceneLight {
  type: 'directional' | 'hemisphere' | 'point' | 'ambient'
  color?: string
  groundColor?: string
  intensity?: number
  position?: Vec3
  distance?: number
  decay?: number
}
export interface SceneManifest {
  schemaVersion: 1
  id: string
  name: LocalizedName
  defaultSpot: string
  camera: { position: Vec3; target: Vec3; fov: number; near?: number; far?: number }
  bounds: { min: Vec3; max: Vec3 }
  spots: SceneSpot[]
  rooms?: SceneRoom[]
  floors?: { id: string | number; name?: LocalizedName }[]
  capabilities: {
    views: boolean; walls: boolean; roof: boolean; floors: boolean; dayNight: boolean
    weather: string[]; bedPose: boolean; companionMirror: boolean; lightsAmbient: boolean
    studyNote?: boolean
  }
  about?: string
  sensory?: SceneSensory
  worldMap?: SceneWorldMap
  worldBackdrop?: boolean
  model?: SceneModel | string
  environment?: SceneEnvironment
  lights?: SceneLight[]
  render?: { adapter?: string; trusted?: boolean }
  cover?: string
  source?: 'builtin' | 'house' | 'configured' | 'installed'
  removable?: boolean
  scriptFiles?: string[]
  revision: number
  path: string
}
export type PublicScene = Omit<SceneManifest, 'path'> & {
  key: string; candidate?: boolean; builtin?: boolean; hasScripts: boolean
}

export const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
export function sceneName(name: LocalizedName, language?: string): string {
  return typeof name === 'string' ? name : (language === 'en' ? name.en || name.zh : name.zh || name.en) || ''
}

export function inside(root: string, file: string): boolean {
  const rel = relative(root, file)
  return Boolean(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel) &&
    rel.split(sep).every(part => !part.startsWith('.')))
}

function safeRelative(path: string): boolean {
  return path.split('/').every(part => part && !part.startsWith('.') && !/[\\:%\x00-\x1f\x7f]|[ .]$/.test(part))
}

export function resolvePackAsset(root: string, relPath: string): string | null {
  if (!safeRelative(relPath)) return null
  try {
    const dir = realpathSync(root)
    const file = realpathSync(join(dir, relPath))
    return inside(dir, file) && statSync(file).isFile() ? file : null
  } catch { return null }
}

const COVER_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
}
const COVER_FALLBACKS = ['cover', 'preview'].flatMap(stem =>
  ['.png', '.jpg', '.jpeg', '.webp'].map(ext => stem + ext))
const INERT_ASSET_TYPES = new Set(['.json', ...Object.keys(COVER_TYPES), '.svg', '.glb', '.gltf', '.bin', '.ktx2'])
const SCRIPT_FILE_RE = /\.(?:[mc]?js|html?)$/i
const packFingerprints = new WeakMap<SceneManifest, Map<string, string>>()

export function sceneThumbnail(scene: SceneManifest, maxBytes: number): string | null {
  if (!scene.cover || !scene.path) return null
  const target = resolvePackAsset(scene.path, scene.cover)
  if (!target) return null
  try {
    const mime = COVER_TYPES[extname(target).toLowerCase()]
    if (!mime || statSync(target).size >= maxBytes) return null
    const bytes = readFileSync(target)
    return bytes.length > 0 && bytes.length < maxBytes ? `data:${mime};base64,${bytes.toString('base64')}` : null
  } catch { return null }
}

export function sceneScriptFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && SCRIPT_FILE_RE.test(entry.name))
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()
}

export function registerSceneFingerprints(scene: SceneManifest, fingerprints: Map<string, string>): void {
  packFingerprints.set(scene, fingerprints)
}

function sceneDirectory(scenesDir: string, sceneId: string): string | null {
  if (!PACK_ID_RE.test(sceneId)) return null
  try {
    const root = realpathSync(scenesDir)
    const dir = realpathSync(join(root, sceneId))
    return inside(root, dir) && statSync(dir).isDirectory() ? dir : null
  } catch { return null }
}

export function resolveSceneAssetPath(scenesDir: string, sceneId: string, relPath: string): string | null {
  const dir = sceneDirectory(scenesDir, sceneId)
  return dir ? resolvePackAsset(dir, relPath) : null
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const string = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const vector = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every(number)
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(string)
const name = (value: unknown) => string(value) || (object(value) && (string(value.zh) || string(value.en)) &&
  (value.zh === undefined || string(value.zh)) && (value.en === undefined || string(value.en)))
const nodeId = (value: unknown) => string(value) && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value)
const optional = (value: unknown, check: (value: unknown) => unknown) => value === undefined || check(value)
const boolean = (value: unknown) => typeof value === 'boolean'
const color = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const range = (min: number, max: number) => (value: unknown): value is number => number(value) && value >= min && value <= max
const modelExtension = (file: string) => /^(?:\.glb|\.gltf)$/i.test(extname(file))

function modelAsset(root: string, value: unknown): string | undefined {
  const model = typeof value === 'string' ? { file: value } : value
  const scale = (v: unknown) => number(v) && v > 0 && v <= 1000
  if (!object(model) || !string(model.file) || !modelExtension(model.file) ||
      !optional(model.scale, v => scale(v) || (vector(v) && v.every(scale))) ||
      !optional(model.position, vector) || !optional(model.yaw, number) ||
      !optional(model.centerXZ, boolean) || !optional(model.groundY, v => v === null || number(v)) ||
      !optional(model.castShadow, boolean) || !optional(model.receiveShadow, boolean)) {
    throw new Error('model 必须是 .glb/.gltf 路径或有效的模型选项')
  }
  const asset = resolvePackAsset(root, model.file)
  if (!asset || !modelExtension(asset)) throw new Error('model.file 必须指向场景内有效的 .glb/.gltf 文件')
  return asset
}

function validEnvironment(env: unknown): boolean {
  if (!object(env)) return false
  return Boolean(optional(env.dayNight, boolean) && optional(env.weather, strings) &&
    optional(env.ambientKinds, strings) && optional(env.groundColor, color) &&
    optional(env.skyColor, color) && optional(env.fogColor, color) &&
    optional(env.fogNear, range(0, 10_000)) &&
    optional(env.fogFar, v => range(0, 10_000)(v) && v > (number(env.fogNear) ? env.fogNear : 0)) &&
    optional(env.toneMapping, v => v === 'aces' || v === 'neutral' || v === 'agx' || v === 'none') &&
    optional(env.exposure, v => number(v) && v > 0 && v <= 10) &&
    optional(env.ambientIntensity, range(0, 20)) && optional(env.sunIntensity, range(0, 20)))
}

function validLights(lights: unknown): boolean {
  return Array.isArray(lights) && lights.length <= 16 && lights.every(light => object(light) &&
    (light.type === 'directional' || light.type === 'hemisphere' || light.type === 'point' || light.type === 'ambient') &&
    optional(light.color, color) && optional(light.groundColor, color) &&
    optional(light.intensity, range(0, 20)) &&
    optional(light.position, v => vector(v) && v.every(range(-10_000, 10_000))) &&
    optional(light.distance, range(0, 10_000)) && optional(light.decay, range(0, 4)))
}
function entries(value: unknown, check: (entry: Record<string, unknown>) => boolean): boolean {
  if (!Array.isArray(value)) return false
  const ids = new Set()
  return value.every(entry => {
    if (!object(entry) || !nodeId(entry.id) || ids.has(entry.id) || !check(entry)) return false
    ids.add(entry.id)
    return true
  })
}

type AdapterTrust = (adapter: string, file: string, declaredTrusted: boolean, scriptFiles: readonly string[]) => boolean | Map<string, string>

const shortText = (value: unknown) => string(value) && value.trim().length <= 240

function parseThemeString(raw: unknown): string | Record<string, string> | undefined {
  if (string(raw)) return raw.trim()
  if (object(raw)) {
    const map: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (string(k) && string(v)) map[k.trim()] = v.trim()
    }
    if (Object.keys(map).length) return map
  }
  return undefined
}

function parseThemeNumber(raw: unknown): number | Record<string, number> | undefined {
  if (number(raw)) return raw
  if (object(raw)) {
    const map: Record<string, number> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (string(k) && number(v)) map[k.trim()] = v
    }
    if (Object.keys(map).length) return map
  }
  return undefined
}

function parseSensory(raw: unknown): SceneSensory | undefined {
  if (raw === undefined) return undefined
  if (!object(raw)) throw new Error('sensory 字段无效')
  const out: SceneSensory = {}
  for (const key of ['day', 'dusk', 'night', 'rain'] as const) {
    const val = raw[key]
    if (val === undefined) continue
    if (!shortText(val)) throw new Error(`sensory.${key} 必须为不超过 240 字的非空字符串`)
    out[key] = (val as string).trim()
  }
  return Object.keys(out).length ? out : undefined
}

function parseWorldMap(raw: unknown, packRoot: string): SceneWorldMap | undefined {
  if (raw === undefined) return undefined
  if (!object(raw)) throw new Error('worldMap 字段无效')
  const out: SceneWorldMap = {}
  const zone = parseThemeString(raw.zone)
  if (zone !== undefined) out.zone = zone
  const plot = parseThemeString(raw.plot)
  if (plot !== undefined) out.plot = plot
  const shape = parseThemeString(raw.shape)
  if (shape !== undefined) out.shape = shape
  const size = parseThemeString(raw.size)
  if (size !== undefined) out.size = size
  const rotateDeg = parseThemeNumber(raw.rotateDeg)
  if (rotateDeg !== undefined) out.rotateDeg = rotateDeg
  const yawDeg = parseThemeNumber(raw.yawDeg)
  if (yawDeg !== undefined) out.yawDeg = yawDeg
  const yawOffset = parseThemeNumber(raw.yawOffset)
  if (yawOffset !== undefined) out.yawOffset = yawOffset
  const scale = parseThemeNumber(raw.scale)
  if (scale !== undefined) out.scale = scale
  if (typeof raw.hideLargeGround === 'boolean') out.hideLargeGround = raw.hideLargeGround
  if (Array.isArray(raw.hideNames)) {
    const names = raw.hideNames.filter((s): s is string => string(s)).map(s => s.trim())
    if (names.length) out.hideNames = names
  }
  if (raw.exteriorModel !== undefined) {
    const rel = string(raw.exteriorModel) ? raw.exteriorModel.trim() : ''
    const resolvedExt = rel && modelExtension(rel) ? resolvePackAsset(packRoot, rel) : null
    if (!resolvedExt || !modelExtension(resolvedExt)) {
      throw new Error('worldMap.exteriorModel 必须指向场景包内的有效 .glb/.gltf 模型')
    }
    out.exteriorModel = rel
  }
  const plinth = parseThemeString(raw.plinth)
  if (plinth !== undefined) out.plinth = plinth
  if (typeof raw.worldBackdrop === 'boolean') out.worldBackdrop = raw.worldBackdrop
  if (object(raw.vessel)) {
    const vessel: NonNullable<SceneWorldMap['vessel']> = {}
    if (vector(raw.vessel.deckAnchor)) vessel.deckAnchor = raw.vessel.deckAnchor
    if (number(raw.vessel.bowYawOffset)) vessel.bowYawOffset = raw.vessel.bowYawOffset
    if (Object.keys(vessel).length) out.vessel = vessel
  }
  return Object.keys(out).length ? out : undefined
}

export function readScenePackage(dir: string, expectedId?: string, allowTrustedAdapter: boolean | AdapterTrust = false): SceneManifest {
  const path = realpathSync(dir)
  const file = resolvePackAsset(path, 'scene.json')
  if (!file) throw new Error('缺少有效的 scene.json')
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!object(manifest) || manifest.schemaVersion !== 1 || !string(manifest.id) || !PACK_ID_RE.test(manifest.id) ||
      (expectedId !== undefined && manifest.id !== expectedId) || !name(manifest.name)) {
    throw new Error('scene.json 的 schemaVersion、id 或 name 无效')
  }
  const { camera, bounds, spots, rooms, floors, model, environment, lights, render, cover, about, sensory, worldMap, worldBackdrop } = manifest
  if (manifest.capabilities !== undefined && !object(manifest.capabilities)) throw new Error('capabilities 字段无效')
  if (about !== undefined && !shortText(about)) throw new Error('about 必须为不超过 240 字的非空字符串')
  if (worldBackdrop !== undefined && typeof worldBackdrop !== 'boolean') throw new Error('worldBackdrop 必须为布尔值')
  const parsedSensory = parseSensory(sensory)
  const parsedWorldMap = parseWorldMap(worldMap, path)
  if (!object(camera) || !vector(camera.position) || !vector(camera.target) || !number(camera.fov) ||
      camera.fov <= 0 || camera.fov >= 180 || !optional(camera.near, v => number(v) && v > 0) ||
      !optional(camera.far, v => number(v) && v > (number(camera.near) ? camera.near : 0.1))) {
    throw new Error('camera 的坐标、视角或裁剪距离无效')
  }
  if (!object(bounds) || !vector(bounds.min) || !vector(bounds.max) ||
      bounds.min.some((v, i) => v > (bounds.max as Vec3)[i]!)) throw new Error('bounds 的三维坐标无效')
  if (!entries(spots, s => Boolean(string(s.label) && optional(s.position, vector) &&
      optional(s.yaw, number) && optional(s.pose, v => v === 'stand' || v === 'sit' || v === 'lie') &&
      optional(s.seatHeight, v => number(v) && v >= 0) && optional(s.room, nodeId) &&
      optional(s.floor, number) && optional(s.aliases, strings) && optional(s.prop, string) &&
      optional(s.action, string) && optional(s.interaction, v => string(v) || object(v)) &&
      optional(s.sense, shortText)))) {
    throw new Error('spots 的类型、坐标或点位 ID 无效（ID 必须唯一）')
  }
  const spotList = spots as SceneSpot[]
  if (!spotList.some(spot => spot.id === manifest.defaultSpot)) throw new Error('defaultSpot 不在 spots 中')
  if (rooms !== undefined && !entries(rooms, r => Boolean(name(r.name) && optional(r.floor, number) &&
    optional(r.position, vector) && optional(r.aliases, strings) &&
    optional(r.defaultSpot, id => spotList.some(s => s.id === id && s.room === r.id))))) throw new Error('rooms 字段或房间 ID 无效')
  if (floors !== undefined && (!Array.isArray(floors) || floors.some(f => !object(f) ||
      !(nodeId(f.id) || number(f.id)) || !optional(f.name, name)) || new Set(floors.map(f => f.id)).size !== floors.length)) {
    throw new Error('floors 字段无效')
  }
  const modelFile = model === undefined ? undefined : modelAsset(path, model)
  if (environment !== undefined && !validEnvironment(environment)) throw new Error('environment 字段无效')
  if (lights !== undefined && !validLights(lights)) throw new Error('lights 字段无效')
  if (render !== undefined && (!object(render) || !optional(render.trusted, v => typeof v === 'boolean') ||
    !optional(render.adapter, v => string(v) && /\.m?js$/i.test(v) && resolvePackAsset(path, v)))) {
    throw new Error('render.adapter 必须指向场景内有效的相对 JavaScript 路径')
  }
  const input = manifest as unknown as SceneManifest
  const adapter = input.render?.adapter
  const adapterFile = adapter && resolvePackAsset(path, adapter)
  const scriptFiles = sceneScriptFiles(path)
  const trustResult = adapter && adapterFile
    ? (typeof allowTrustedAdapter === 'function'
      ? allowTrustedAdapter(adapter, adapterFile, input.render?.trusted === true, scriptFiles)
      : (allowTrustedAdapter && input.render?.trusted === true))
    : false
  const trusted = Boolean(trustResult)
  const validCover = (candidate: unknown): candidate is string => {
    if (!string(candidate) || !COVER_TYPES[extname(candidate).toLowerCase()]) return false
    const asset = resolvePackAsset(path, candidate)
    return Boolean(asset && COVER_TYPES[extname(asset).toLowerCase()])
  }
  if (cover !== undefined && !validCover(cover)) throw new Error('cover 必须指向场景内有效的图片')
  const coverPath = typeof cover === 'string' ? cover : COVER_FALLBACKS.find(validCover)
  const declared = input.capabilities ?? {} as Partial<SceneManifest['capabilities']>
  const weather = input.environment?.weather ?? (trusted && strings(declared.weather) ? declared.weather : [])
  const capabilities = {
    views: trusted && declared.views === true,
    walls: trusted && declared.walls === true,
    roof: trusted && declared.roof === true,
    floors: trusted && declared.floors === true,
    dayNight: input.environment?.dayNight !== false && declared.dayNight !== false,
    weather,
    bedPose: declared.bedPose === true,
    companionMirror: declared.companionMirror !== false,
    lightsAmbient: declared.lightsAmbient === true || input.environment?.ambientKinds?.includes('lights') === true,
    ...(typeof declared.studyNote === 'boolean' ? { studyNote: declared.studyNote } : {}),
  }
  const result: SceneManifest = {
    schemaVersion: 1, id: input.id, name: input.name, defaultSpot: input.defaultSpot, camera: input.camera,
    bounds: input.bounds, spots: spotList, rooms: input.rooms, floors: input.floors,
    capabilities, model: input.model, environment: input.environment, lights: input.lights,
    ...(typeof about === 'string' ? { about: about.trim() } : {}),
    ...(parsedSensory ? { sensory: parsedSensory } : {}),
    ...(parsedWorldMap ? { worldMap: parsedWorldMap } : {}),
    ...(typeof worldBackdrop === 'boolean' ? { worldBackdrop } : {}),
    ...(coverPath ? { cover: coverPath } : {}),
    render: trusted ? { adapter, trusted: true } : allowTrustedAdapter === true && adapter ? { adapter } : undefined,
    revision: Math.max(statSync(file).mtimeMs, modelFile ? statSync(modelFile).mtimeMs : 0,
      trusted && adapterFile ? statSync(adapterFile).mtimeMs : 0), path,
    scriptFiles,
  }
  if (trustResult instanceof Map) packFingerprints.set(result, trustResult)
  return result
}

export interface SceneScanOptions {
  scenesDir?: string
  houseDir?: string
  allowTrustedAdapters?: boolean
  defaultScene?: string
  extraScenesDirs?: string[]
  installDir?: string
  trustedAdaptersFile?: string
}
function verifyTrustForScene(
  folder: string,
  sceneId: string,
  allowTrustedAdapters: boolean | undefined,
  trustedAdapters: ReturnType<typeof readTrustedAdapters> | undefined,
): AdapterTrust {
  return (adapter, file, declared, scriptFiles) => {
    if (allowTrustedAdapters === true) return true
    if (!declared || allowTrustedAdapters === false) return false
    const allowed = trustedAdapters?.[sceneId]
    if (!allowed || allowed.adapter !== adapter || allowed.sha256 !== adapterSha256Cached(file)) return false
    const verified = new Map<string, string>()
    if (allowed.files) {
      const expectedKeys = Object.keys(allowed.files).sort()
      const actualKeys = [...scriptFiles].sort()
      if (expectedKeys.length !== actualKeys.length || expectedKeys.some((k, i) => k !== actualKeys[i])) return false
      for (const rel of actualKeys) {
        const scriptPath = resolvePackAsset(folder, rel)
        if (!scriptPath) return false
        const expected = allowed.files[rel]
        if (!expected || adapterSha256Cached(scriptPath) !== expected) return false
        verified.set(scriptPath, expected)
      }
      return verified
    }
    // 兼容仅含单入口脚本的旧信任记录；多脚本包必须提供全量脚本清单 files
    if (scriptFiles.length > 1 || (scriptFiles.length === 1 && scriptFiles[0] !== adapter)) return false
    verified.set(file, allowed.sha256)
    return verified
  }
}

export function scanScenes({
  scenesDir, houseDir, allowTrustedAdapters, extraScenesDirs = [], installDir, trustedAdaptersFile,
}: SceneScanOptions): { scenes: SceneManifest[]; problems: string[] } {
  const explicit = scenesDir?.trim()
  const shell = join(resolve(houseDir || '.'), 'scenes')
  const primary = explicit ? resolve(explicit) : shell
  const realRoot = (dir: string) => {
    try { return realpathSync(dir) } catch { return resolve(dir) }
  }
  const shellRoot = realRoot(shell)
  const installRoot = installDir ? realRoot(installDir) : undefined
  const trustedAdapters = allowTrustedAdapters !== false ? readTrustedAdapters(trustedAdaptersFile) : undefined
  const scenes: SceneManifest[] = []
  const problems: string[] = []
  const roots = new Set<string>()
  const ids = new Set<string>()
  for (const [index, dir] of [primary, ...(installDir ? [installDir] : []), ...extraScenesDirs].entries()) {
    try {
      const root = realpathSync(dir)
      if (roots.has(root)) continue
      roots.add(root)
      const managedRoot = root === installRoot || index > 0
      const before = scenes.length
      const entries = readdirSync(root, { withFileTypes: true })
        .filter(entry => PACK_ID_RE.test(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()))
        .sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        try {
          const folder = sceneDirectory(root, entry.name)
          if (!folder) throw new Error('场景目录越出 scenesDir 或无法读取')
          if (ids.has(entry.name)) {
            problems.push(`场景 ID 重复：${entry.name}（${folder}），保留优先目录中的场景`)
            continue
          }
          const inShell = root !== installRoot && (root === shellRoot || inside(shellRoot, folder))
          const scene = readScenePackage(
            folder,
            entry.name,
            verifyTrustForScene(folder, entry.name, allowTrustedAdapters, trustedAdapters),
          )
          scene.source = inShell ? 'house' : managedRoot ? 'installed' : 'configured'
          scene.removable = managedRoot && !inShell && entry.isDirectory()
          scenes.push(scene)
          ids.add(scene.id)
        } catch (err) { problems.push(`${entry.name}：${errorMessage(err)}`) }
      }
      if (index === 0 && explicit && !managedRoot && scenes.length === before) problems.push(`scenesDir 没有有效场景：${dir}`)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' &&
          (index > 0 || !explicit || realRoot(dir) === installRoot)) continue
      problems.push(`scenesDir 无法读取：${dir}（${errorMessage(err)}）`)
    }
  }
  return { scenes, problems }
}

/** 按场景 ID 做 O(1) 单包解析，避免每次资产 HTTP 请求全盘扫描所有场景包。 */
export function findSceneById(options: SceneScanOptions, sceneId: string): SceneManifest | undefined {
  if (!PACK_ID_RE.test(sceneId)) return undefined
  const { scenesDir, houseDir, allowTrustedAdapters, extraScenesDirs = [], installDir, trustedAdaptersFile } = options
  const explicit = scenesDir?.trim()
  const shell = join(resolve(houseDir || '.'), 'scenes')
  const primary = explicit ? resolve(explicit) : shell
  const realRoot = (dir: string) => {
    try { return realpathSync(dir) } catch { return resolve(dir) }
  }
  const shellRoot = realRoot(shell)
  const installRoot = installDir ? realRoot(installDir) : undefined
  const trustedAdapters = allowTrustedAdapters !== false ? readTrustedAdapters(trustedAdaptersFile) : undefined
  const seenRoots = new Set<string>()
  const searchDirs = [primary, ...(installDir ? [installDir] : []), ...extraScenesDirs]
  for (const [index, dir] of searchDirs.entries()) {
    let root: string
    try { root = realpathSync(dir) } catch { continue }
    if (seenRoots.has(root)) continue
    seenRoots.add(root)
    const folder = sceneDirectory(root, sceneId)
    if (!folder) continue
    try {
      const inShell = root !== installRoot && (root === shellRoot || inside(shellRoot, folder))
      const managedRoot = root === installRoot || index > 0
      const scene = readScenePackage(
        folder,
        sceneId,
        verifyTrustForScene(folder, sceneId, allowTrustedAdapters, trustedAdapters),
      )
      scene.source = inShell ? 'house' : managedRoot ? 'installed' : 'configured'
      scene.removable = managedRoot && !inShell && lstatSync(join(root, sceneId)).isDirectory()
      return scene
    } catch {
      // 与 scanScenes() 保持一致：高优先级目录中的损坏包跳过后继续尝试低优先级目录
      continue
    }
  }
  return undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function selectDefaultScene(scenes: readonly SceneManifest[], configured = ''): string {
  return scenes.find(s => s.id === configured)?.id ?? scenes[0]?.id ?? ''
}

export function publicScene(scene: SceneManifest, key = scene.id, candidate = false): PublicScene {
  const { path, ...manifest } = scene
  return { ...manifest, key, hasScripts: Boolean(manifest.scriptFiles?.length || manifest.render?.adapter),
    ...(candidate ? { candidate } : {}), ...(!path ? { builtin: true } : {}) }
}

export function sceneCatalog(options: SceneScanOptions, candidates?: () => ReadonlyMap<string, SceneManifest>) {
  const { scenes, problems } = scanScenes(options)
  const extra = [...(candidates?.() ?? [])].map(([key, scene]) => publicScene(scene, key, true))
  return { scenes: [...scenes.map(s => publicScene(s)), ...extra],
      defaultScene: selectDefaultScene(scenes, options.defaultScene), problems }
}

export function resolveServedSceneAsset(url: string, options: SceneScanOptions, candidates?: () => ReadonlyMap<string, SceneManifest>,
  findCandidate?: (key: string) => SceneManifest | undefined) {
  const match = /^\/scenes\/([a-z0-9-]+)\/(.+)$/.exec(url)
  const candidate = match && (findCandidate ? findCandidate(match[1]!) : candidates?.().get(match[1]!))
  const scene = candidate || (match && findSceneById(options, match[1]!))
  let target: string | null = null
  try { if (scene?.path && match) target = resolvePackAsset(scene.path, decodeURIComponent(match[2]!)) } catch { /* malformed URL */ }
  const extension = target ? extname(target).toLowerCase() : ''
  const inert = INERT_ASSET_TYPES.has(extension)
  if (!target || !scene || (scene.render?.trusted !== true && !inert)) {
    return null
  }
  // Do not yield between checking trust and reading a potentially executable asset.
  const bytes = inert ? undefined : readFileSync(target)
  const fingerprints = packFingerprints.get(scene)
  if (bytes && SCRIPT_FILE_RE.test(target) && fingerprints) {
    const expected = fingerprints.get(target)
    if (!expected || adapterSha256(bytes) !== expected) {
      return null
    }
  }
  return { target, extension, bytes, trusted: scene.render?.trusted === true, verified: Boolean(fingerprints) }
}

export async function serveSceneRequest(
  req: IncomingMessage, res: ServerResponse, options: SceneScanOptions,
  cors: Record<string, string>, candidates?: () => ReadonlyMap<string, SceneManifest>,
  findCandidate?: (key: string) => SceneManifest | undefined,
): Promise<boolean> {
  const url = (req.url ?? '/').split('?', 1)[0]!
  if (req.method !== 'GET') return false
  if (url === '/api/scenes') {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(sceneCatalog(options, candidates)))
    return true
  }
  if (!/^\/scenes(?:[/%\\]|$)/i.test(url)) return false
  const asset = resolveServedSceneAsset(url, options, candidates, findCandidate)
  if (!asset) {
    res.writeHead(404, cors).end()
    return true
  }
  const { target, extension } = asset
  const bytes = asset.bytes ?? await readFile(target)
  const extraCsp = (!asset.trusted || extension === '.svg')
    ? { 'Content-Security-Policy': "sandbox; default-src 'none'" }
    : {}
  res.writeHead(200, { ...cors, 'Content-Type': HOUSE_MIME_TYPES[extension === '.htm' ? '.html' : extension] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...extraCsp })
  res.end(bytes)
  return true
}
