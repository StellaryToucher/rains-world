import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
const OPTION_RE = /^[a-z0-9]{1,24}$/
const PREFERRED_BUILT_INS = ['coo', 'whale']

export interface DesktopPetWebSearchOptions {
  explicit?: string
  repoRoot?: string
  botDir?: string
  extensionsDir?: string
  cwd?: string
  argv1?: string
  resourcesPath?: string
}

export function isDesktopPetWebDir(dir?: string | null): boolean {
  if (!dir) return false
  try {
    return existsSync(join(dir, 'kit', 'body.js'))
  } catch {
    return false
  }
}

function tryResolveDesktopPetFrom(anchor: string): string | null {
  try {
    const req = createRequire(anchor)
    // 桌宠包的 exports 暴露 "./web/*" 而不暴露 "./package.json"，直接解析导出子路径可兼容严格 ESM/pnpm 隔离
    const bodyJs = req.resolve('cortico-world-desktop-pet/web/kit/body.js')
    const webDir = dirname(dirname(bodyJs))
    return isDesktopPetWebDir(webDir) ? webDir : null
  } catch {
    return null
  }
}

function walkAncestors(startDir: string, maxDepth: number): string[] {
  const out: string[] = []
  let cur = resolve(startDir)
  for (let i = 0; i <= maxDepth; i++) {
    out.push(cur)
    const parent = dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return out
}

export function resolveDesktopPetWebDir(input?: string | DesktopPetWebSearchOptions): string {
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (trimmed) return trimmed
  }
  const opts: DesktopPetWebSearchOptions = typeof input === 'object' && input ? input : {}
  const explicit = opts.explicit?.trim()
    || process.env.HOUSE_DESKTOP_PET_WEB_DIR?.trim()
    || process.env.CORTICO_DESKTOP_PET_WEB_DIR?.trim()
  if (explicit) return explicit

  const extDir = opts.extensionsDir?.trim() || process.env.CORTICO_EXTENSIONS_DIR?.trim()
  const cwd = opts.cwd ? resolve(opts.cwd) : process.cwd()
  const argv1 = opts.argv1 ?? process.argv[1]
  const resourcesPath = opts.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const here = dirname(fileURLToPath(import.meta.url))

  // 1) 优先尝试通过已导出子路径解析（优先当前宿主/扩展目录，兼容标准 npm/pnpm 与工作区链接）
  const resolveAnchors = [
    ...(extDir ? [join(resolve(extDir), 'package.json')] : []),
    ...(opts.repoRoot ? [join(resolve(opts.repoRoot), 'package.json')] : []),
    join(cwd, 'package.json'),
    ...(argv1 ? [resolve(argv1)] : []),
    import.meta.url,
  ]
  for (const anchor of resolveAnchors) {
    const found = tryResolveDesktopPetFrom(anchor)
    if (found) return found
  }

  // 2) 直接探测多宿主常见目录（Coopanion 内置 resources/app/node_modules、独立 Cortico extensions/node_modules、本地开发仓）
  const candidates: string[] = []
  const addNodeModules = (base: string) => {
    candidates.push(join(base, 'node_modules', 'cortico-world-desktop-pet', 'web'))
    candidates.push(join(base, 'extensions', 'node_modules', 'cortico-world-desktop-pet', 'web'))
  }

  if (extDir) addNodeModules(resolve(extDir))
  if (opts.repoRoot) {
    // Coopanion 打包态：Cortico 位于 resources/app/build/cortico，向上两级即 resources/app/node_modules/
    for (const anc of walkAncestors(opts.repoRoot, 3)) addNodeModules(anc)
  }
  if (opts.botDir) {
    for (const anc of walkAncestors(opts.botDir, 2)) addNodeModules(anc)
  }
  if (resourcesPath) {
    addNodeModules(join(resolve(resourcesPath), 'app'))
    addNodeModules(join(resolve(resourcesPath), 'app.asar.unpacked'))
  }
  addNodeModules(cwd)
  candidates.push(join(cwd, 'packages', 'cortico-world-desktop-pet', 'web'))
  if (argv1) {
    for (const anc of walkAncestors(dirname(resolve(argv1)), 4)) addNodeModules(anc)
  }
  for (const anc of walkAncestors(here, 5)) addNodeModules(anc)
  // 本地开发同级仓（无硬编码盘符路径）

  const seen = new Set<string>()
  for (const dir of candidates) {
    const norm = resolve(dir)
    if (seen.has(norm)) continue
    seen.add(norm)
    if (isDesktopPetWebDir(norm)) return norm
  }
  return ''
}

export interface InstalledFigureAxis {
  id: string
  name: string
  options: Array<{ id: string; name: string; thumb?: string }>
}
export interface InstalledFigurePreset {
  id: string
  name: string
  pick: Record<string, string>
}
export interface InstalledFigurePack {
  id: string
  outfitId: string
  version: string
  name: string
  nameEn: string
  desc: string
  baseUrl: string
  entry: string
  export: string
  model?: string
  thumb?: string
  axes: InstalledFigureAxis[]
  presets: InstalledFigurePreset[]
  defaultScheme?: string
  revision: number
  builtin: boolean
  vocab: Array<{ id: string; kind: string; names: Record<string, string[]> }>
  can: { walk: boolean }
  needs: string[]
  voice: { pitch: number }
  effects: { reach: number }
  bubble?: Record<string, unknown>
  aliases: Record<string, string>
}
export interface OutfitSelection {
  outfit: string
  scheme?: string
}

const aliases: Record<string, Record<string, string>> = {
  pinkdevil: { devil_l2d: 'pinkdevil', 'pink devil': 'pinkdevil', 原版银发: 'pinkdevil' },
  'moon-sprite': { 月牙魅魔: '', 月牙泳装: '', 魅魔: '' },
  whale: { whale_pet: 'deepseek-maid', 大肥鱼: 'deepseek-maid' },
  coo: { coo_pet: 'mint-cat-none-none-bell', 团子: 'mint-cat-none-none-bell' },
  'moon-sprite-refined': {},
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const string = (v: unknown): string => typeof v === 'string' ? v.trim() : ''
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const bounded = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback

function localized(raw: unknown, fallback: string) {
  const names = record(raw)
  const first = string(raw) || Object.values(names).map(string).find(Boolean) || fallback
  return { zh: string(names.zh) || string(names.en) || first, en: string(names.en) || string(names.zh) || first }
}

function relativeAsset(value: unknown): string | null {
  if (typeof value !== 'string' || /[\\:\u0000-\u001f]/.test(value)) return null
  return value.split('/').every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part)) ? value : null
}

function resolveChild(root: string, child: string, directory = false): string | null {
  if (!relativeAsset(child)) return null
  try {
    const physicalRoot = realpathSync(root)
    const target = realpathSync(join(physicalRoot, child))
    const rel = relative(physicalRoot, target)
    if (!rel || isAbsolute(rel) || !relativeAsset(rel.split(sep).join('/'))) return null
    const st = statSync(target)
    return (directory ? st.isDirectory() : st.isFile()) ? target : null
  } catch {
    return null
  }
}

export function safeRelAsset(packRoot: string, raw: unknown): string | null {
  const rel = relativeAsset(raw)
  return rel && resolveChild(packRoot, rel) ? rel : null
}

function resolveMount(parent: string, name: string): string | null {
  const mount = resolveChild(parent, name, true)
  return mount && relative(realpathSync(parent), mount) === name ? mount : null
}

export function resolvePackAssetPath(figuresDir: string, id: string, rel: string): string | null {
  const root = PACK_ID_RE.test(id) && resolveMount(figuresDir, id)
  return root ? resolveChild(root, rel) : null
}

function hasValidBuiltInPack(webDir: string, id: string): boolean {
  if (!webDir || id === 'kit' || !PACK_ID_RE.test(id)) return false
  try {
    readPack(webDir, id, true)
    return true
  } catch {
    return false
  }
}

export function discoverBuiltInIds(webDir?: string): string[] {
  if (!webDir || !existsSync(webDir)) return []
  let entries
  try {
    entries = readdirSync(webDir, { withFileTypes: true })
  } catch {
    return []
  }
  const found: string[] = []
  for (const d of entries) {
    if (d.name.startsWith('.') || d.name === 'kit' || !PACK_ID_RE.test(d.name)) continue
    if (!d.isDirectory() && !d.isSymbolicLink()) continue
    if (hasValidBuiltInPack(webDir, d.name)) found.push(d.name)
  }
  found.sort((a, b) => {
    const ai = PREFERRED_BUILT_INS.indexOf(a)
    const bi = PREFERRED_BUILT_INS.indexOf(b)
    if (ai >= 0 && bi >= 0) return ai - bi
    if (ai >= 0) return -1
    if (bi >= 0) return 1
    return a.localeCompare(b)
  })
  return found
}

function isBuiltInWebSubtree(webDir: string | undefined, id: string): boolean {
  if (!webDir || id === 'kit' || !PACK_ID_RE.test(id)) return false
  if (PREFERRED_BUILT_INS.includes(id)) return Boolean(resolveMount(webDir, id))
  return hasValidBuiltInPack(webDir, id)
}

export function resolveSharedWebPath(webDir: string, subtree: string, rel: string): string | null {
  const allowed = subtree === 'kit' || isBuiltInWebSubtree(webDir, subtree)
  const root = allowed && resolveMount(webDir, subtree)
  return root ? resolveChild(root, rel) : null
}

const rasterExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'])

export function resolveFigureThumbAsset(mounts: { webDir?: string; figuresDir?: string }, pathname: string): string | null {
  const match = /^\/(figures|web)\/([^/]+)\/(.+)$/.exec(pathname)
  if (!match) return null
  const [, scope, id, rel] = match
  const extension = extname(rel).toLowerCase()
  if (!rasterExtensions.has(extension)) return null
  const target = scope === 'web' || isBuiltInWebSubtree(mounts.webDir, id)
    ? mounts.webDir && resolveSharedWebPath(mounts.webDir, id, rel)
    : mounts.figuresDir && resolvePackAssetPath(mounts.figuresDir, id, rel)
  return target && rasterExtensions.has(extname(target).toLowerCase()) ? target : null
}

function parseAxes(packRoot: string, raw: unknown): InstalledFigureAxis[] {
  const seen = new Set<string>()
  return list(raw).map((value) => {
    const axis = record(value)
    const id = string(axis.id)
    if (!PACK_ID_RE.test(id) || seen.has(id) || !list(axis.options).length) throw new Error('Invalid axis: ' + id)
    seen.add(id)
    const optionIds = new Set<string>()
    const options = list(axis.options).map((value) => {
      const option = record(value)
      const id = string(option.id)
      if (!OPTION_RE.test(id) || optionIds.has(id)) throw new Error('Invalid option: ' + id)
      optionIds.add(id)
      const thumb = safeRelAsset(packRoot, option.thumb)
      return { id, name: localized(option.name, id).zh, ...(thumb ? { thumb } : {}) }
    })
    return { id, name: localized(axis.name, id).zh, options }
  })
}

function parsePresets(raw: unknown, axes: InstalledFigureAxis[]): InstalledFigurePreset[] {
  const seen = new Set<string>()
  return list(raw).map((value) => {
    const preset = record(value)
    const id = string(preset.id)
    const pick = record(preset.pick)
    if (!PACK_ID_RE.test(id) || seen.has(id) || axes.some((a) => !a.options.some((o) => o.id === pick[a.id]))) {
      throw new Error('Invalid preset: ' + id)
    }
    seen.add(id)
    return { id, name: localized(preset.name, id).zh, pick: Object.fromEntries(axes.map((a) => [a.id, string(pick[a.id])])) }
  })
}

const outfitId = (id: string) => id === 'moon-sprite' ? 'moon_sprite' : id
const lookAliases = (id: string) => Object.hasOwn(aliases, id) ? aliases[id]! : {}

function readPack(root: string, id: string, builtin: boolean): InstalledFigurePack {
  const packRoot = PACK_ID_RE.test(id) && resolveMount(root, id)
  const manifestPath = packRoot && resolveChild(packRoot, 'figure.json')
  if (!manifestPath || !packRoot) throw new Error('Missing or out-of-root figure.json')
  const revision = statSync(manifestPath).mtimeMs
  const obj = record(JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')))
  if (obj.manifest !== 2 || obj.api !== 2 || obj.id !== id || obj.backend) throw new Error('Expected matching manifest: 2, api: 2')
  const entry = safeRelAsset(packRoot, obj.entry)
  const model = safeRelAsset(packRoot, obj.model)
  const exportName = string(obj.export)
  if (!entry || !/\.(js|mjs)$/i.test(entry) || !exportName) throw new Error('Invalid entry or export')
  if (obj.model != null && (!model || !/\.json$/i.test(model))) throw new Error('Invalid model path')
  const thumb = safeRelAsset(packRoot, obj.thumb)
  const names = localized(obj.name, id)
  const axes = parseAxes(packRoot, obj.axes)
  const presets = parsePresets(obj.presets, axes)
  const defaultScheme = presets[0]?.id ?? (axes.map((a) => a.options[0]!.id).join('-') || undefined)
  const baseUrl = (builtin ? '/web/' : '/figures/') + id + '/'
  const vocab = list(obj.vocab).flatMap((value) => {
    const word = record(value)
    const id = string(word.id)
    const names = Object.fromEntries(Object.entries(record(word.names)).map(([lang, values]) => [lang, list(values).map(string).filter(Boolean)]))
    return id ? [{ ...word, id, kind: string(word.kind), names }] : []
  })
  return {
    id, outfitId: outfitId(id), version: string(obj.version) || '0.0.0',
    name: names.zh, nameEn: names.en, desc: localized(obj.about, '').zh,
    baseUrl, entry, export: exportName, revision, builtin, axes, presets, defaultScheme, vocab,
    ...(model ? { model } : {}), ...(thumb ? { thumb: baseUrl + thumb } : {}),
    can: { walk: record(obj.can).walk !== false },
    needs: list(obj.needs).filter((need): need is string => need === 'windows'),
    voice: { pitch: bounded(record(obj.voice).pitch, 0.5, 2, 1) },
    effects: { reach: bounded(record(obj.effects).reach, 0, 2, 0) },
    ...(obj.bubble ? { bubble: record(obj.bubble) } : {}),
    aliases: lookAliases(id),
  }
}

interface Catalog {
  figures: InstalledFigurePack[]
  problems: Array<{ id: string; reason: string }>
  desktopPetAvailable?: boolean
}

function scan(root: string, ids: readonly string[], blocked: readonly string[], builtin: boolean): Catalog {
  const result: Catalog = { figures: [], problems: [] }
  if (!root || !existsSync(root)) return result
  for (const id of ids) {
    if (builtin && !existsSync(join(root, id))) {
      // 例如 Coopanion Steam 版将 whale 拆至创意工坊，缺失可选内置形象时不视作错误
      continue
    }
    try {
      if (blocked.includes(id)) throw new Error('Installed directory shadows a built-in')
      result.figures.push(readPack(root, id, builtin))
    } catch (err) {
      result.problems.push({ id, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return result
}

function installedIds(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink()))
    .map((d) => d.name).sort()
}

export function scanInstalledFigures(figuresDir: string): InstalledFigurePack[] {
  try { return scan(figuresDir, installedIds(figuresDir), [], false).figures } catch { return [] }
}
export function scanBuiltInFigures(webDir: string): InstalledFigurePack[] {
  return scan(webDir, discoverBuiltInIds(webDir), [], true).figures
}
export function scanSharedFigures({ figuresDir, webDir }: { figuresDir?: string; webDir: string }): Catalog {
  const desktopPetAvailable = isDesktopPetWebDir(webDir)
  const builtIns = discoverBuiltInIds(webDir)
  const catalog = scan(webDir, builtIns, [], true)
  catalog.desktopPetAvailable = desktopPetAvailable
  if (!figuresDir) return catalog
  try {
    const installed = scan(figuresDir, installedIds(figuresDir), builtIns, false)
    catalog.figures.push(...installed.figures)
    catalog.problems.push(...installed.problems)
  } catch {
    catalog.problems.push({ id: 'figures', reason: 'Cannot read installed figure directory' })
  }
  return catalog
}

export function findInstalledFigure(figures: readonly InstalledFigurePack[] | undefined, query: string): InstalledFigurePack | null {
  const q = query.trim().toLowerCase()
  return figures?.find((f) => f.id === q.replaceAll('_', '-') || f.outfitId === q || f.name.toLowerCase() === q || f.nameEn.toLowerCase() === q) ?? null
}

export function resolveFigureSelection(raw?: string, figures?: readonly InstalledFigurePack[]): OutfitSelection | null {
  if (!raw?.trim()) return null
  const colon = raw.indexOf(':')
  const base = (colon < 0 ? raw : raw.slice(0, colon)).trim().toLowerCase()
  // 与前端 character-registry.js 对齐：优先匹配精确已装形象包 ID/名称，再回退旧别名表
  const directPack = findInstalledFigure(figures, base)
  const alias = directPack ? undefined : Object.entries(aliases).find(([, looks]) => Object.hasOwn(looks, base))
  const pack = directPack ?? (alias ? findInstalledFigure(figures, alias[0]) : null)
  const knownId = directPack?.id ?? alias?.[0] ?? base.replaceAll('_', '-')
  const id = pack?.id ?? (Object.hasOwn(aliases, knownId) ? knownId : null)
  if (!id) return null
  let scheme = colon < 0 ? alias?.[1][base] : raw.slice(colon + 1).trim().toLowerCase()
  if (colon >= 0) {
    if (!scheme) return null
    const parts = scheme.split('-')
    const valid = pack
      ? pack.presets.some((p) => p.id === scheme) ||
        (parts.length === pack.axes.length && pack.axes.every((a, i) => a.options.some((o) => o.id === parts[i])))
      : Object.values(lookAliases(id)).includes(scheme)
    if (!valid) return null
  }
  scheme ||= pack?.defaultScheme
  return { outfit: outfitId(id), ...(scheme ? { scheme } : {}) }
}

export const HOUSE_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.ktx2': 'image/ktx2',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.wasm': 'application/wasm',
}

export function houseCors(req: IncomingMessage, sandbox = false): Record<string, string> {
  const origin = req.headers.origin ?? ''
  const allowed = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || (sandbox && origin === 'null')
  return {
    Vary: 'Origin', 'X-Content-Type-Options': 'nosniff',
    ...(allowed ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': sandbox ? 'GET, OPTIONS' : 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    } : {}),
  }
}

interface FigureMounts {
  houseDir: string
  figuresDir?: string
  webDir: string
  listFigures?: () => InstalledFigurePack[]
}

export function figureCatalog(opts: FigureMounts) {
  return opts.listFigures
    ? { figures: opts.listFigures(), desktopPetAvailable: isDesktopPetWebDir(opts.webDir) }
    : scanSharedFigures(opts)
}

/** Both servers expose their local catalog even when state comes from another port. */
export async function serveFigureRequest(req: IncomingMessage, res: ServerResponse, opts: FigureMounts): Promise<boolean> {
  // Read the raw request path before URL parsing can remove dot segments.
  let pathname: string
  try {
    pathname = decodeURIComponent((req.url ?? '/').split('?', 1)[0]!)
  } catch {
    res.writeHead(400, houseCors(req, true)).end()
    return true
  }
  const isFrame = pathname === '/world-figure-frame'
  const isScript = pathname === '/world-figure-frame.js'
  const isApi = pathname === '/api/figures'
  const match = /^\/(figures|web)\/([^/]+)\/(.+)$/.exec(pathname)
  if (!isApi && !isFrame && !isScript && !/^\/(figures|web)(?:[\\/]|$)|^\/world-figure-frame\.html$/i.test(pathname)) return false
  const headers = houseCors(req, !isApi)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers).end()
    return true
  }
  if (req.method !== 'GET') {
    res.writeHead(405, headers).end()
    return true
  }
  if (isApi) {
    const catalog = figureCatalog(opts)
    res.writeHead(200, { ...headers, 'Content-Type': HOUSE_MIME_TYPES['.json']!, 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(catalog))
    return true
  }
  let file: string | null = null
  if (isFrame || isScript) {
    file = resolveChild(opts.houseDir, isFrame ? 'world-figure-frame.html' : 'world-figure-frame.js')
  } else if (match) {
    const scope = match[1]!, id = match[2]!, rel = match[3]!
    if (scope === 'web' || isBuiltInWebSubtree(opts.webDir, id)) file = resolveSharedWebPath(opts.webDir, id, rel)
    else if (opts.figuresDir) file = resolvePackAssetPath(opts.figuresDir, id, rel)
  }
  if (!file) {
    res.writeHead(404, headers).end()
    return true
  }
  const bytes = await readFile(file)
  const fileExt = extname(file).toLowerCase()
  if (isFrame) {
    const host = req.headers.host?.startsWith('localhost:') ? 'localhost' : '127.0.0.1'
    const self = 'http://' + host + ':' + req.socket.localPort
    const id = new URLSearchParams((req.url ?? '').split('?')[1]).get('pack')
    const own = id && PACK_ID_RE.test(id)
      ? self + (isBuiltInWebSubtree(opts.webDir, id) ? '/web/' : '/figures/') + id + '/'
      : "'none'"
    const scriptAllow = own === "'none'"
      ? `${self}/world-figure-frame.js ${self}/web/kit/`
      : `${self}/world-figure-frame.js ${self}/web/kit/ ${own}`
    headers['Content-Security-Policy'] = "sandbox allow-scripts; default-src 'none'; script-src " + scriptAllow
      + '; img-src ' + self + " data: blob:; style-src 'unsafe-inline'; connect-src " + own
      + '; frame-ancestors ' + self + ' http://127.0.0.1:* http://localhost:*'
  } else if (fileExt === '.html' || fileExt === '.htm' || fileExt === '.svg') {
    // 防止直接作为页面打开包内主动文档时继承宿主来源权限
    headers['Content-Security-Policy'] = "sandbox; default-src 'none'"
  }
  res.writeHead(200, {
    ...headers, 'Content-Type': HOUSE_MIME_TYPES[fileExt] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  })
  res.end(bytes)
  return true
}

export function resolveHousePagePath(root: string, rawUrl: string): string | null {
  let pathname: string
  try {
    pathname = decodeURIComponent(rawUrl.split('?', 1)[0]!)
  } catch {
    return null
  }
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1)
  if (!/^(index\.html|style\.css|favicon\.ico|docs\/creating\.html|(?:js|vendor|assets)\/.+)$/.test(rel)) return null
  const subtree = rel.split('/')[0]!
  if (subtree === rel) return resolveChild(root, rel)
  const dir = resolveMount(root, subtree)
  return dir ? resolveChild(dir, rel.slice(subtree.length + 1)) : null
}
