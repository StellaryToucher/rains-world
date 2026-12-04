/**
 * 世界与房子展柜（支持内置精选与可选远程 catalog.json 在线展柜）读取与安全下载。
 *
 * - 首发版默认连接本项目 GitHub 公开世界货架清单（附带 jsDelivr 公开加速镜像回退），
 *   仅在用户打开「世界与房子」页或手动刷新时按需拉取，不在后台定时联网；
 * - 填入在线 catalog.json 地址后，同时支持「世界」与「房子」两类资源的封面预览、
 *   主地址 + 备用镜像自动回退、40 MiB 上限与 SHA-256 完整性校验；
 * - 所有安装最终统一进入预览确认抽屉（含专属动效脚本必经显式信任）。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Language } from 'cortico/core/language.ts'
import { IMPORT_MAX_RAW_BYTES } from './zip.ts'
import { inside, PACK_ID_RE } from './scene-registry.ts'

/**
 * 官方在线资源库清单主地址与只读镜像回退地址。
 * 仅在用户打开「世界与房子」页或手动点击刷新时按需拉取；
 * 用户在配置里自定义 packCatalogUrl / sceneCatalogUrl 时将优先使用自定义地址。
 */
export const DEFAULT_PACK_CATALOG_URL =
  'https://raw.githubusercontent.com/StellaryToucher/rains-world/main/catalog/catalog.json'

export const DEFAULT_PACK_CATALOG_MIRRORS: readonly string[] = [
  'https://cdn.jsdelivr.net/gh/StellaryToucher/rains-world@main/catalog/catalog.json',
  'https://fastly.jsdelivr.net/gh/StellaryToucher/rains-world@main/catalog/catalog.json',
]

export type CatalogPackKind = 'scene' | 'world'

export interface SceneCatalogItem {
  id: string
  kind?: CatalogPackKind
  name: string
  summary: string
  sizeBytes: number
  version?: string
  group?: string
  recommended?: boolean
  hasScripts: boolean
  spotCount?: number
  roomCount?: number
  plotCount?: number
  districtCount?: number
  liveable?: boolean
  thumbUrl: string | null
  source: 'bundled' | 'remote'
  installed: boolean
  sha256?: string
  downloadUrls?: string[]
  bundledFile?: string
}

export interface SceneCatalogResult {
  bundled: SceneCatalogItem[]
  remote: SceneCatalogItem[]
  remoteConfigured: boolean
  remoteError: string | null
}

export interface PackCatalogResult extends SceneCatalogResult {
  worlds: SceneCatalogItem[]
  scenes: SceneCatalogItem[]
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

const FETCH_CATALOG_TIMEOUT_MS = 8_000
const FETCH_PACK_TIMEOUT_MS = 45_000
const MAX_CATALOG_BYTES = 512 * 1024
const SHA256_RE = /^[a-f0-9]{64}$/i
const CATALOG_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

function pickLocalized(raw: unknown, language?: Language): string {
  if (nonEmpty(raw)) return raw.trim()
  if (isObj(raw)) {
    const en = language === 'en'
    const first = en ? raw.en : raw.zh
    const second = en ? raw.zh : raw.en
    if (nonEmpty(first)) return first.trim()
    if (nonEmpty(second)) return second.trim()
  }
  return ''
}

export function resolveDefaultStarterPacksDir(): string {
  return resolve(fileURLToPath(new URL('../starter-packs', import.meta.url)))
}

export function isAllowedCatalogUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:') return true
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true
    return false
  } catch {
    return false
  }
}

function resolveRemoteUrl(raw: string, base: string): string | null {
  try {
    const resolved = new URL(raw, base).toString()
    return isAllowedCatalogUrl(resolved) ? resolved : null
  } catch {
    return null
  }
}

function localCoverDataUrl(starterDir: string, coverRel: string): string | null {
  if (!nonEmpty(coverRel)) return null
  const ext = extname(coverRel).toLowerCase()
  const mime = MIME_BY_EXT[ext]
  if (!mime) return null
  const target = resolve(starterDir, coverRel)
  if (!inside(starterDir, target) || !existsSync(target)) return null
  try {
    const bytes = readFileSync(target)
    if (bytes.byteLength === 0 || bytes.byteLength > 1024 * 1024) return null
    return `data:${mime};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

export function readBundledStarterCatalog(
  starterDir: string,
  installedIds: ReadonlySet<string>,
  language?: Language,
): SceneCatalogItem[] {
  if (!nonEmpty(starterDir)) return []
  const dir = resolve(starterDir)
  const manifestPath = join(dir, 'catalog.json')
  if (!existsSync(manifestPath)) return []
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return []
  }
  if (!isObj(raw) || !Array.isArray(raw.packs)) return []

  const items: SceneCatalogItem[] = []
  const seen = new Set<string>()
  for (const entry of raw.packs) {
    if (!isObj(entry) || !nonEmpty(entry.id) || !PACK_ID_RE.test(entry.id.trim())) continue
    const id = entry.id.trim()
    if (seen.has(id)) continue
    const file = nonEmpty(entry.file) ? entry.file.trim() : `${id}.zip`
    const zipTarget = resolve(dir, file)
    if (!inside(dir, zipTarget) || !existsSync(zipTarget)) continue
    seen.add(id)
    const name = pickLocalized(entry.name, language) || id
    const summary = pickLocalized(entry.summary, language)
    const sizeBytes = Number.isFinite(Number(entry.sizeBytes)) ? Math.max(0, Math.round(Number(entry.sizeBytes))) : 0
    const sha256 = nonEmpty(entry.sha256) && SHA256_RE.test(entry.sha256.trim()) ? entry.sha256.trim().toLowerCase() : undefined
    const thumbUrl = nonEmpty(entry.cover) ? localCoverDataUrl(dir, entry.cover.trim()) : null
    items.push({
      id,
      kind: 'scene',
      name,
      summary,
      sizeBytes,
      ...(nonEmpty(entry.version) ? { version: entry.version.trim() } : {}),
      hasScripts: Boolean(entry.hasScripts),
      ...(Number.isFinite(Number(entry.spotCount)) ? { spotCount: Number(entry.spotCount) } : {}),
      ...(Number.isFinite(Number(entry.roomCount)) ? { roomCount: Number(entry.roomCount) } : {}),
      thumbUrl,
      source: 'bundled',
      ...(nonEmpty(entry.group) ? { group: entry.group.trim() } : {}),
      ...(typeof entry.recommended === 'boolean' ? { recommended: entry.recommended } : {}),
      installed: installedIds.has(id),
      ...(sha256 ? { sha256 } : {}),
      bundledFile: file,
    })
  }
  return items
}

export function readBundledStarterZip(starterDir: string, item: SceneCatalogItem): Uint8Array {
  if (item.source !== 'bundled' || !item.bundledFile) {
    throw new Error('所选资源包不是有效的内置精选包')
  }
  const dir = resolve(starterDir)
  const target = resolve(dir, item.bundledFile)
  if (!inside(dir, target) || !existsSync(target)) {
    throw new Error(`找不到内置资源包文件：${item.id}`)
  }
  const bytes = readFileSync(target)
  if (bytes.byteLength > IMPORT_MAX_RAW_BYTES) {
    throw new Error('资源包大小超过 40 MiB 上限')
  }
  if (item.sha256) {
    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== item.sha256) {
      throw new Error(`内置资源包「${item.id}」校验失败，文件可能已损坏`)
    }
  }
  return bytes
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Uint8Array> {
  const lenHeader = Number(res.headers.get('content-length') ?? 0)
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new Error(`文件大小超过限制（上限 ${Math.round(maxBytes / (1024 * 1024))} MiB）`)
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > maxBytes) throw new Error('下载内容超过大小限制')
    return buf
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error(`下载内容超过大小限制（上限 ${Math.round(maxBytes / (1024 * 1024))} MiB）`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

function parseRemoteEntry(
  entry: unknown,
  defaultKind: CatalogPackKind,
  baseUrl: string,
  installedIds: ReadonlySet<string>,
  seen: Set<string>,
  language?: Language,
): SceneCatalogItem | null {
  if (!isObj(entry) || !nonEmpty(entry.id)) return null
  const kind: CatalogPackKind = entry.kind === 'world' ? 'world' : entry.kind === 'scene' ? 'scene' : defaultKind
  const id = entry.id.trim()
  const idRe = kind === 'world' ? CATALOG_ID_RE : PACK_ID_RE
  if (!idRe.test(id)) return null
  const dedupKey = `${kind}:${id.toLowerCase()}`
  if (seen.has(dedupKey)) return null
  const urls: string[] = []
  if (nonEmpty(entry.url)) {
    const u = resolveRemoteUrl(entry.url.trim(), baseUrl)
    if (u) urls.push(u)
  }
  if (Array.isArray(entry.mirrors)) {
    for (const m of entry.mirrors) {
      if (!nonEmpty(m)) continue
      const u = resolveRemoteUrl(m.trim(), baseUrl)
      if (u && !urls.includes(u)) urls.push(u)
    }
  }
  if (!urls.length) return null
  seen.add(dedupKey)
  const thumbRaw = nonEmpty(entry.cover) ? entry.cover.trim() : nonEmpty(entry.thumbUrl) ? entry.thumbUrl.trim() : ''
  const thumbUrl = thumbRaw ? resolveRemoteUrl(thumbRaw, baseUrl) : null
  const sha256 = nonEmpty(entry.sha256) && SHA256_RE.test(entry.sha256.trim()) ? entry.sha256.trim().toLowerCase() : undefined
  const spotCount = Number.isFinite(Number(entry.spotCount)) ? Math.max(0, Math.round(Number(entry.spotCount))) : undefined
  const roomCount = Number.isFinite(Number(entry.roomCount)) ? Math.max(0, Math.round(Number(entry.roomCount))) : undefined
  const plotCount = Number.isFinite(Number(entry.plotCount)) ? Math.max(0, Math.round(Number(entry.plotCount))) : undefined
  const districtCount = Number.isFinite(Number(entry.districtCount)) ? Math.max(0, Math.round(Number(entry.districtCount))) : undefined
  const liveable = typeof entry.liveable === 'boolean' ? entry.liveable : (kind === 'world' && Boolean(spotCount && spotCount > 0))
  return {
    id,
    kind,
    name: pickLocalized(entry.name, language) || id,
    summary: pickLocalized(entry.summary, language),
    sizeBytes: Number.isFinite(Number(entry.sizeBytes)) ? Math.max(0, Math.round(Number(entry.sizeBytes))) : 0,
    ...(nonEmpty(entry.version) ? { version: entry.version.trim() } : {}),
    hasScripts: Boolean(entry.hasScripts),
    ...(spotCount !== undefined ? { spotCount } : {}),
    ...(roomCount !== undefined ? { roomCount } : {}),
    ...(plotCount !== undefined ? { plotCount } : {}),
    ...(districtCount !== undefined ? { districtCount } : {}),
    ...(kind === 'world' ? { liveable } : {}),
    thumbUrl,
    source: 'remote',
    installed: installedIds.has(id),
    ...(sha256 ? { sha256 } : {}),
    downloadUrls: urls,
  }
}

export async function fetchRemotePackCatalog(
  catalogUrl: string,
  installed: { scenes: ReadonlySet<string>; worlds: ReadonlySet<string> },
  language?: Language,
  fetchImpl: typeof fetch = fetch,
  fallbackUrls: readonly string[] = [],
): Promise<{ worlds: SceneCatalogItem[]; scenes: SceneCatalogItem[]; error: string | null }> {
  const trimmed = catalogUrl.trim()
  if (!trimmed) return { worlds: [], scenes: [], error: null }
  const en = language === 'en'
  if (!isAllowedCatalogUrl(trimmed)) {
    return {
      worlds: [],
      scenes: [],
      error: en ? 'Online catalog URL must use https:// (or localhost for testing).' : '在线资源库地址仅支持 https://（本机调试支持 localhost）。',
    }
  }
  const candidateUrls: string[] = [trimmed]
  for (const extra of fallbackUrls) {
    const u = String(extra ?? '').trim()
    if (u && isAllowedCatalogUrl(u) && !candidateUrls.includes(u)) candidateUrls.push(u)
  }

  let lastError: string | null = null
  for (const targetUrl of candidateUrls) {
    try {
      const res = await fetchImpl(targetUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_CATALOG_TIMEOUT_MS),
      })
      if (!res.ok) {
        lastError = en
          ? `Could not load online showcase (HTTP ${res.status}). Local .zip import still works.`
          : `暂无法连接在线资源库（HTTP ${res.status}），仍可直接拖入本地 .zip 压缩包安装。`
        continue
      }
      const rawBytes = await readResponseWithLimit(res, MAX_CATALOG_BYTES)
      const raw = JSON.parse(Buffer.from(rawBytes).toString('utf8').replace(/^\uFEFF/, '')) as unknown
      if (!isObj(raw) || (!Array.isArray(raw.packs) && !Array.isArray(raw.worlds) && !Array.isArray(raw.scenes))) {
        lastError = en ? 'Online catalog format is invalid.' : '在线资源库清单格式无效（缺少 worlds / scenes / packs 列表）。'
        continue
      }
      const worlds: SceneCatalogItem[] = []
      const scenes: SceneCatalogItem[] = []
      const seen = new Set<string>()

      if (Array.isArray(raw.worlds)) {
        for (const entry of raw.worlds) {
          const item = parseRemoteEntry(entry, 'world', targetUrl, installed.worlds, seen, language)
          if (item) worlds.push(item)
        }
      }
      if (Array.isArray(raw.scenes)) {
        for (const entry of raw.scenes) {
          const item = parseRemoteEntry(entry, 'scene', targetUrl, installed.scenes, seen, language)
          if (item) scenes.push(item)
        }
      }
      if (Array.isArray(raw.packs)) {
        for (const entry of raw.packs) {
          const isWorld = isObj(entry) && entry.kind === 'world'
          const item = parseRemoteEntry(entry, isWorld ? 'world' : 'scene', targetUrl, isWorld ? installed.worlds : installed.scenes, seen, language)
          if (!item) continue
          if (item.kind === 'world') worlds.push(item)
          else scenes.push(item)
        }
      }
      return { worlds, scenes, error: null }
    } catch (err) {
      lastError = en
        ? `Online showcase unavailable (${err instanceof Error ? err.message : 'network error'}). Local .zip import still works.`
        : '暂无法连接在线资源库，仍可直接拖入本地 .zip 压缩包安装。'
    }
  }
  return {
    worlds: [],
    scenes: [],
    error: lastError ?? (en ? 'Online showcase unavailable. Local .zip import still works.' : '暂无法连接在线资源库，仍可直接拖入本地 .zip 压缩包安装。'),
  }
}

export async function fetchRemoteSceneCatalog(
  catalogUrl: string,
  installedIds: ReadonlySet<string>,
  language?: Language,
  fetchImpl: typeof fetch = fetch,
): Promise<{ items: SceneCatalogItem[]; error: string | null }> {
  const { scenes, error } = await fetchRemotePackCatalog(
    catalogUrl,
    { scenes: installedIds, worlds: new Set<string>() },
    language,
    fetchImpl,
  )
  return { items: scenes, error }
}

export async function downloadRemoteCatalogZip(
  item: SceneCatalogItem,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const urls = (item.downloadUrls ?? []).filter(isAllowedCatalogUrl)
  if (!urls.length) throw new Error(`「${item.name || item.id}」缺少有效的下载地址`)

  let lastErr: Error | null = null
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_PACK_TIMEOUT_MS) })
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`)
        continue
      }
      const bytes = await readResponseWithLimit(res, IMPORT_MAX_RAW_BYTES)
      if (item.sha256) {
        const actual = createHash('sha256').update(bytes).digest('hex')
        if (actual !== item.sha256) {
          throw new Error(`「${item.name || item.id}」完整性校验未通过，已中止安装`)
        }
      }
      return bytes
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
      if (lastErr.message.includes('完整性校验') || lastErr.message.includes('哈希校验') || lastErr.message.includes('大小限制')) throw lastErr
    }
  }
  throw new Error(`下载「${item.name || item.id}」失败：${lastErr?.message ?? '网络不可用'}`)
}
