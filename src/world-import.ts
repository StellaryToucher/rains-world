import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve } from 'node:path'
import { sceneName as localizeWorldName } from './scene-registry.ts'
import {
  computePackScriptHashes, copyStagedPack, readTrustedAdapters, withWorldsInstallLock,
  WORLD_TRUST_ID_RE, writeTrustedAdaptersAtomic,
} from './scene-trust.ts'
import { mapEngine, packFiles, worldThumbnail, type WorldManifest, type WorldPackRecord } from './world-meta.ts'
import {
  filesFromZip, IMPORT_MAX_ENTRIES, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_RAW_BYTES,
  validateImportPath, validateImportPaths, zipFiles, type ImportFile,
} from './zip.ts'

export const PROTECTED_WORLD_IDS: ReadonlySet<string> = packFiles.PROTECTED_WORLD_IDS
export const WORLD_THUMB_MAX = 1024 * 1024
export const ALLOWED_WORLD_EXTENSIONS = new Set([
  '.json', '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ktx2', '.svg', '.md', '.txt',
  '.js', '.mjs',
])
const STAGING_TTL = 10 * 60_000
const MAX_STAGED = 8
const MAX_PACK_DEPTH = 3
const MAX_EXPANDED_BYTES = 128 * 1024 * 1024

export interface StagedWorldPack {
  id: string
  name: string
  districtCount: number
  plotCount: number
  walkNodeCount: number
  modelFile: string
  installed: string | null
  protectedCollision: boolean
  hasScripts: boolean
  scriptFiles: string[]
  thumb: string | null
}

export interface StagedWorldImport {
  token: string
  packs: StagedWorldPack[]
  problems: Array<{ dir: string; reason: string }>
}

export interface WorldImportCommitOptions {
  selectedIds: readonly string[]
  replaceIds?: readonly string[]
  trustScriptIds?: readonly string[]
}

export interface WorldExportResult {
  filename: string
  base64: string
  sizeBytes: number
  sha256: string
}

export interface WorldImporterOptions {
  installDir: string
  trustedWorldsFile?: string
  existingWorlds: () => readonly WorldPackRecord[]
  invalidWorldIds?: () => readonly string[]
  houseDir?: string
}

interface StagedScripts {
  adapter: string
  scriptFiles: string[]
  hashes: Record<string, string>
}

interface Staging {
  dir: string
  installDir: string
  root: string
  packs: Map<string, { dir: string; protectedCollision: boolean; priorFingerprint: string | null; scripts?: StagedScripts }>
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const reason = (err: unknown) => err instanceof Error ? err.message : String(err)
const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'
const protectedId = (id: string) => PROTECTED_WORLD_IDS.has(id.toLowerCase())

function validateVisiblePath(path: string): void {
  validateImportPath(path)
  if (path.includes('%') || path.split('/').some(part => part.startsWith('.'))) {
    throw new Error('世界包包含隐藏或不安全路径：' + path)
  }
}

function validateWorldFilePath(path: string): void {
  validateVisiblePath(path)
  if (packFiles.WORLD_FORBIDDEN_SCRIPT_RE.test(path)) throw new Error('世界包不允许包含此类脚本或 HTML：' + path)
  if (!ALLOWED_WORLD_EXTENSIONS.has(extname(path).toLowerCase())) throw new Error('世界包不支持此文件类型：' + path)
}

export function readWorldImportPackage(dir: string): WorldManifest {
  return inspectWorldImportPackage(dir).manifest
}

function inspectWorldImportPackage(dir: string) {
  const files = listWorldImportFiles(dir)
  const scriptFiles = files.map(({ path }) => path).filter(path => packFiles.WORLD_MODULE_SCRIPT_RE.test(path)).sort()
  const file = packFiles.resolveWorldPackFile(dir, 'world.json')
  if (!file) throw new Error('找不到包内 world.json')
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!isObject(raw)) throw new Error('world.json 必须是 JSON 对象')
  if (!packFiles.isValidWorldRenderField(raw.render)) throw new Error('render 只允许声明合法的 render.adapter')
  const manifest = mapEngine.validateWorldManifest(raw)
  if (!manifest) throw new Error('world.json 校验失败')
  validateImportPath(manifest.id)
  packFiles.verifyWorldRenderScripts(dir, manifest.render?.adapter, scriptFiles)

  if (raw.model !== undefined && !isObject(raw.model)) throw new Error('model 必须是 JSON 对象')
  if (isObject(raw.model) && Object.hasOwn(raw.model, 'file') && !manifest.model.file) {
    throw new Error('model.file 必须是合法的包内 .glb 或 .gltf 路径')
  }
  const assets = packFiles.verifyWorldModelAssets(dir, manifest.model.file)
  if (!assets.ok) throw new Error(assets.reason)
  if (Object.hasOwn(raw, 'cover')) {
    const cover = manifest.cover && packFiles.resolveWorldPackFile(dir, manifest.cover)
    if (!cover || statSync(cover).size >= WORLD_THUMB_MAX) throw new Error('cover 必须是包内小于 1 MiB 的图片')
  }
  return { manifest, scriptFiles, files }
}

type WorldFileEntry = { path: string; file: string }

// Also used after copying a staged package, so changed files are checked before renaming.
export function listWorldImportFiles(dir: string): WorldFileEntry[] {
  if (!lstatSync(dir).isDirectory()) throw new Error('世界包根目录必须是非符号链接的目录')
  const root = realpathSync(dir)
  const files: WorldFileEntry[] = []
  let total = 0
  function visit(path: string, prefix: string) {
    for (const name of readdirSync(path).sort()) {
      const rel = prefix + name
      validateVisiblePath(rel)
      const target = join(path, name)
      const stat = lstatSync(target)
      if (stat.isSymbolicLink()) throw new Error('世界包不允许包含符号链接：' + rel)
      if (stat.isDirectory()) {
        visit(target, rel + '/')
        continue
      }
      validateWorldFilePath(rel)
      if (name.toLowerCase() === 'world.json' && rel !== 'world.json') {
        throw new Error('世界包只能在根目录包含一个 world.json：' + rel)
      }
      const file = packFiles.resolveWorldPackFile(root, rel)
      if (!file) throw new Error('世界包文件无效或越界：' + rel)
      if (stat.size > IMPORT_MAX_FILE_BYTES) throw new Error('世界包单文件超过 16 MiB：' + rel)
      total += stat.size
      if (total > MAX_EXPANDED_BYTES) throw new Error('世界包展开总量超过 128 MiB')
      if (files.length >= IMPORT_MAX_ENTRIES) throw new Error('世界包文件数超过 512 项')
      files.push({ path: rel, file })
    }
  }
  visit(root, '')
  // Check directory casing too, for repeatable imports on both Windows and Linux.
  validateImportPaths(files)
  return files
}

function candidateWorldDirs(files: readonly ImportFile[]): string[] {
  const candidates: string[] = []
  for (const { path } of files) {
    if (posix.basename(path).toLowerCase() !== 'world.json') continue
    if (posix.basename(path) !== 'world.json') throw new Error('世界清单文件名必须为 world.json：' + path)
    const dir = posix.dirname(path)
    if (dir !== '.' && dir.split('/').length > MAX_PACK_DEPTH) throw new Error('world.json 位于前三层目录之外：' + path)
    candidates.push(dir)
  }
  for (const dir of candidates) {
    if (candidates.some(other => other !== dir && (other === '.' || dir.startsWith(other + '/')))) {
      throw new Error('世界包不能嵌套另一个 world.json：' + dir)
    }
  }
  return candidates
}

function canonicalInstallDir(path: string): string {
  try {
    return realpathSync(path)
  } catch (err) {
    if (!missing(err) || dirname(path) === path) throw err
    return join(canonicalInstallDir(dirname(path)), basename(path))
  }
}

function occupied(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (err) {
    if (!missing(err)) throw err
    return false
  }
}

function managedTarget(record: WorldPackRecord, root: string): string {
  const target = join(root, record.manifest.id)
  if (record.source !== 'installed' || record.root !== root || record.dir !== target ||
      !lstatSync(target).isDirectory() || realpathSync(target) !== target) {
    throw new Error('世界不在可管理的导入目录内：' + record.manifest.id)
  }
  return target
}

function isInsideOrSame(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function assertInstallRootOutsideHouse(root: string, houseDir?: string): void {
  const trimmed = houseDir?.trim()
  if (!trimmed) return
  const resolvedHouse = resolve(trimmed)
  const canonicalHouse = canonicalInstallDir(resolvedHouse)
  const canonicalWorldMap = canonicalInstallDir(join(resolvedHouse, 'js', 'world-map'))
  if (isInsideOrSame(root, canonicalHouse) || isInsideOrSame(root, canonicalWorldMap)) {
    throw new Error('世界包导入目录不能位于 3D 前端目录内')
  }
}

export function computeWorldPackFingerprint(dir: string): string {
  if (!lstatSync(dir).isDirectory()) throw new Error('世界包根目录必须是非符号链接的目录')
  const root = realpathSync(dir)
  const hash = createHash('sha256')
  const visit = (path: string, prefix: string) => {
    for (const name of readdirSync(path).sort()) {
      const rel = prefix + name
      const target = join(path, name)
      const stat = lstatSync(target)
      if (stat.isSymbolicLink()) throw new Error('世界包不允许包含符号链接：' + rel)
      if (stat.isDirectory()) {
        visit(target, rel + '/')
        continue
      }
      if (!stat.isFile()) continue
      hash.update(`${rel}\0${stat.size}\0`)
      hash.update(readFileSync(target))
      hash.update('\0')
    }
  }
  visit(root, '')
  return hash.digest('hex')
}

const TX_PREFIX = '.world-tx-'
const TX_SUFFIX = '.json'

interface WorldTxJournal {
  version: 1
  scratch: string
  status: 'swapping' | 'committed'
  items: Array<{ id: string; hadPrior: boolean }>
  trustBackup?: 'file' | 'absent'
}

function parseWorldTxJournal(raw: unknown): WorldTxJournal | null {
  if (!isObject(raw) || raw.version !== 1) return null
  if (raw.status !== 'swapping' && raw.status !== 'committed') return null
  if (typeof raw.scratch !== 'string' || !/^\.world-install-[A-Za-z0-9_-]+$/.test(raw.scratch)) return null
  if (!Array.isArray(raw.items)) return null
  const items: Array<{ id: string; hadPrior: boolean }> = []
  for (const item of raw.items) {
    if (!isObject(item) || typeof item.id !== 'string' || !mapEngine.WORLD_THEME_ID_RE.test(item.id)
      || typeof item.hadPrior !== 'boolean') {
      return null
    }
    items.push({ id: item.id, hadPrior: item.hadPrior })
  }
  const { trustBackup } = raw
  if (trustBackup !== undefined && trustBackup !== 'file' && trustBackup !== 'absent') return null
  return { version: 1, scratch: raw.scratch, status: raw.status, items, trustBackup }
}

function writeJournalAtomic(txFile: string, scratchDir: string, journal: WorldTxJournal): void {
  const tmpFile = join(scratchDir, 'tx.json.tmp')
  writeFileSync(tmpFile, JSON.stringify(journal))
  renameSync(tmpFile, txFile)
}

function safeTargetPath(root: string, id: string): string {
  if (!mapEngine.WORLD_THEME_ID_RE.test(id)) throw new Error('事务日志包含无效世界 ID：' + id)
  const target = join(root, id)
  if (occupied(target) && lstatSync(target).isSymbolicLink()) {
    throw new Error('世界目录异常（包含符号链接）：' + id)
  }
  return target
}

function restoreWorldTrust(trustFile: string, scratch: string, backup: WorldTxJournal['trustBackup']): void {
  if (backup === 'absent') rmSync(trustFile, { force: true })
  if (backup === 'file') {
    const snapshot = join(scratch, 'trust-before.json')
    if (!lstatSync(snapshot).isFile()) throw new Error('世界包信任备份无效')
    writeTrustedAdaptersAtomic(trustFile, readTrustedAdapters(snapshot, WORLD_TRUST_ID_RE))
  }
}

function recoverSingleTx(root: string, txFile: string, journal: WorldTxJournal, trustFile: string): void {
  const scratchDir = join(root, journal.scratch)
  if (occupied(scratchDir) && !lstatSync(scratchDir).isDirectory()) throw new Error('世界包事务目录无效')
  if (journal.status === 'committed') {
    rmSync(scratchDir, { recursive: true, force: true })
    rmSync(txFile, { force: true })
    return
  }
  const freshRoot = join(scratchDir, 'new')
  const oldRoot = join(scratchDir, 'old')
  for (const { id, hadPrior } of [...journal.items].reverse()) {
    const target = safeTargetPath(root, id)
    const freshCopy = join(freshRoot, id)
    const oldCopy = join(oldRoot, id)
    if (hadPrior) {
      if (occupied(oldCopy)) {
        if (occupied(target)) {
          if (occupied(freshCopy)) throw new Error('事务恢复冲突：' + id)
          renameSync(target, freshCopy)
        }
        renameSync(oldCopy, target)
      }
    } else if (occupied(target) && occupied(freshRoot) && !occupied(freshCopy)) {
      renameSync(target, freshCopy)
    }
  }
  restoreWorldTrust(trustFile, scratchDir, journal.trustBackup)
  rmSync(txFile, { force: true })
  rmSync(scratchDir, { recursive: true, force: true })
}

function recoverInterruptedWorldInstallsLocked(root: string, trustFile: string): void {
  const entries = readdirSync(root).sort()
  const activeScratches = new Set<string>()
  for (const name of entries) {
    if (!name.startsWith(TX_PREFIX) || !name.endsWith(TX_SUFFIX)) continue
    const txFile = join(root, name)
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(txFile)
    } catch (err) {
      if (missing(err)) continue
      throw err
    }
    if (stat.isSymbolicLink() || !stat.isFile()) continue
    let parsed: WorldTxJournal | null = null
    try {
      parsed = parseWorldTxJournal(JSON.parse(readFileSync(txFile, 'utf8')))
    } catch {
      parsed = null
    }
    if (!parsed) continue
    try {
      recoverSingleTx(root, txFile, parsed, trustFile)
    } catch (err) {
      activeScratches.add(parsed.scratch)
      throw err
    }
  }
  for (const name of readdirSync(root)) {
    if (name.startsWith('.world-remove-') || (name.startsWith('.world-install-') && !activeScratches.has(name))) {
      const target = join(root, name)
      const stat = lstatSync(target)
      if (!stat.isSymbolicLink()) rmSync(target, { recursive: true, force: true })
    }
  }
}

export function recoverInterruptedWorldInstalls(installDir: string, trustedWorldsFile?: string): void {
  const resolved = resolve(installDir)
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = lstatSync(resolved)
  } catch (err) {
    if (missing(err)) return
    throw err
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return
  const root = realpathSync(resolved)
  withWorldsInstallLock(root, () => {
    recoverInterruptedWorldInstallsLocked(root, trustedWorldsFile ?? join(root, '.trusted-worlds.json'))
  })
}

function removeTemp(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 20 }) }
  catch (err) { console.warn('[world-map] 清理临时目录失败：' + dir, err) }
}

export function canExportWorld(record: WorldPackRecord): boolean {
  return !protectedId(record.manifest.id) && (record.source === 'installed' || (record.source === 'house' && record.pureData))
}

export class WorldImporter {
  private readonly staged = new Map<string, Staging>()
  private readonly options: WorldImporterOptions

  constructor(options: WorldImporterOptions) {
    this.options = options
  }

  stageZip(bytes: Uint8Array, language?: string): StagedWorldImport {
    return this.stage(filesFromZip(bytes, validateVisiblePath), MAX_EXPANDED_BYTES, language)
  }

  stageFiles(files: readonly ImportFile[], language?: string): StagedWorldImport {
    return this.stage(files, IMPORT_MAX_RAW_BYTES, language)
  }

  private stage(files: readonly ImportFile[], maxBytes: number, language?: string): StagedWorldImport {
    if (!Array.isArray(files) || files.length > IMPORT_MAX_ENTRIES) throw new Error('导入文件不得超过 512 项')
    let total = 0
    for (const file of files) {
      if (!file || typeof file.path !== 'string' || !(file.bytes instanceof Uint8Array)) throw new Error('导入文件缺少路径或内容')
      validateWorldFilePath(file.path)
      if (file.bytes.byteLength > IMPORT_MAX_FILE_BYTES) throw new Error('世界包单文件超过 16 MiB')
      total += file.bytes.byteLength
      if (total > maxBytes) throw new Error('导入文件总大小超过 ' + maxBytes / (1024 * 1024) + ' MiB')
    }
    validateImportPaths(files)
    const candidates = candidateWorldDirs(files)
    for (const { path } of files) {
      if (packFiles.WORLD_MODULE_SCRIPT_RE.test(path) && !candidates.some(dir => dir === '.' || path.startsWith(dir + '/'))) {
        throw new Error('世界包脚本必须位于声明 render.adapter 的包内：' + path)
      }
    }
    if (!candidates.length) throw new Error('目录的前三层内找不到 world.json')

    const installDir = resolve(this.options.installDir)
    const root = canonicalInstallDir(installDir)
    assertInstallRootOutsideHouse(root, this.options.houseDir)
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cortico-world-import-')))
    try {
      for (const file of files) {
        const target = join(dir, file.path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, file.bytes, { flag: 'wx' })
      }
      const existing = this.existingById()
      const invalid = this.invalidIds()
      const packs: StagedWorldPack[] = []
      const problems: StagedWorldImport['problems'] = []
      const entries: Staging['packs'] = new Map()
      const seen = new Set<string>()
      for (const candidate of candidates) {
        try {
          const path = join(dir, candidate)
          const { manifest, scriptFiles } = inspectWorldImportPackage(path)
          const id = manifest.id
          const key = id.toLowerCase()
          if (seen.has(key)) throw new Error('导入文件内存在重复世界 ID：' + id)
          seen.add(key)
          const prior = existing.get(key)
          const protectedCollision = protectedId(id) || invalid.has(key) || Boolean(prior &&
            (prior.source !== 'installed' || prior.manifest.id !== id || this.outsideInstallRoot(prior, root)))
          const priorFingerprint = prior && !protectedCollision ? computeWorldPackFingerprint(prior.dir) : null
          const adapter = manifest.render?.adapter
          const scripts = adapter ? { adapter, scriptFiles, hashes: computePackScriptHashes(path, scriptFiles) } : undefined
          entries.set(id, { dir: path, protectedCollision, priorFingerprint, scripts })
          packs.push({
            id, name: localizeWorldName(manifest.name, language) || id,
            districtCount: Object.keys(manifest.districts).length, plotCount: manifest.plots.length,
            walkNodeCount: Object.keys(manifest.walkNodes).length, modelFile: manifest.model.file,
            installed: prior ? localizeWorldName(prior.manifest.name, language) || prior.manifest.id : null,
            protectedCollision, hasScripts: Boolean(scripts), scriptFiles: [...scriptFiles],
            thumb: worldThumbnail({ manifest, dir: path }, WORLD_THUMB_MAX),
          })
        } catch (err) {
          problems.push({ dir: candidate, reason: reason(err) })
        }
      }
      const token = randomUUID()
      if (this.staged.size >= MAX_STAGED) this.discard(this.staged.keys().next().value!)
      const timer = setTimeout(() => this.discard(token), STAGING_TTL)
      timer.unref()
      this.staged.set(token, { dir, installDir, root, packs: entries, timer, expiresAt: Date.now() + STAGING_TTL })
      return { token, packs, problems }
    } catch (err) {
      removeTemp(dir)
      throw err
    }
  }

  install(token: string, { selectedIds, replaceIds = [], trustScriptIds = [] }: WorldImportCommitOptions): string[] {
    const staging = this.staged.get(token)
    if (!staging || staging.expiresAt <= Date.now()) {
      this.discard(token)
      throw new Error('世界包预览已过期，请重新选择文件')
    }
    const installDir = resolve(this.options.installDir)
    const canonicalTarget = canonicalInstallDir(installDir)
    assertInstallRootOutsideHouse(canonicalTarget, this.options.houseDir)
    if (staging.installDir !== installDir || staging.root !== canonicalTarget) {
      this.discard(token)
      throw new Error('世界包导入目录已更改，请重新选择文件')
    }
    if (!selectedIds.length) throw new Error('请至少选择一个世界')
    const trustSet = new Set(trustScriptIds)
    const ids = [...new Set(selectedIds)]
    const picked = ids.map(id => {
      const pack = staging.packs.get(id)
      if (!pack) throw new Error('预览中没有世界：' + id)
      if (pack.protectedCollision || protectedId(id)) throw new Error('受保护的世界不可覆盖：' + id)
      if (pack.scripts && !trustSet.has(id)) {
        throw new Error(
          `世界「${id}」包含 3D 渲染脚本（${pack.scripts.scriptFiles.join('、')}），请先勾选信任脚本后再导入；如页面未显示勾选项，请刷新或重启控制台后重试`,
        )
      }
      return { id, ...pack }
    })

    mkdirSync(installDir, { recursive: true })
    const root = realpathSync(installDir)
    assertInstallRootOutsideHouse(root, this.options.houseDir)
    if (root !== staging.root) throw new Error('世界包导入目录已更改，请重新选择文件')
    const trustFile = this.options.trustedWorldsFile ?? join(root, '.trusted-worlds.json')
    withWorldsInstallLock(root, () => {
      recoverInterruptedWorldInstallsLocked(root, trustFile)
      const existing = this.existingById()
      const invalid = this.invalidIds()
      if ([...existing.values()].some(record => record.root === root && record.source !== 'installed')) {
        throw new Error('世界包导入目录与内置世界目录重合')
      }
      const planned = picked.map(({ id, dir, priorFingerprint, scripts }) => {
        const target = join(root, id)
        const prior = existing.get(id.toLowerCase())
        if (invalid.has(id.toLowerCase()) || (prior &&
            (prior.manifest.id !== id || prior.source !== 'installed' || this.outsideInstallRoot(prior, root)))) {
          throw new Error('受保护的世界不可覆盖：' + id)
        }
        if (prior) {
          if (priorFingerprint === null) {
            throw new Error(replaceIds.includes(id)
              ? '世界在预览后已发生变化，请重新导入并确认：' + id
              : '世界已存在，请先确认覆盖：' + id)
          }
          if (computeWorldPackFingerprint(prior.dir) !== priorFingerprint) {
            throw new Error('世界在预览后已发生变化，请重新导入并确认：' + id)
          }
          if (!replaceIds.includes(id)) throw new Error('世界已存在，请先确认覆盖：' + id)
        }
        if (prior) managedTarget(prior, root)
        else if (occupied(target)) throw new Error('世界包导入位置已被占用：' + id)
        return { id, dir, target, prior, scripts, movedOld: false, installed: false }
      })
      const scratch = mkdtempSync(join(root, '.world-install-'))
      const fresh = join(scratch, 'new'), old = join(scratch, 'old')
      const txFile = join(root, TX_PREFIX + randomUUID() + TX_SUFFIX)
      const journal: WorldTxJournal = {
        version: 1,
        scratch: basename(scratch),
        status: 'swapping',
        items: planned.map(item => ({ id: item.id, hadPrior: Boolean(item.prior) })),
      }
      let rollbackFailed = false
      let trustWritten = false
      try {
        mkdirSync(fresh)
        mkdirSync(old)
        for (const item of planned) {
          const copy = join(fresh, item.id)
          copyStagedPack(item.dir, copy)
          const { manifest, scriptFiles } = inspectWorldImportPackage(copy)
          if (manifest.id !== item.id) throw new Error('世界包预览后的 ID 已更改：' + item.id)
          if ((manifest.render?.adapter || undefined) !== item.scripts?.adapter
            || JSON.stringify(scriptFiles) !== JSON.stringify(item.scripts?.scriptFiles ?? [])) {
            throw new Error('世界包预览后的 render.adapter 或脚本清单已更改：' + item.id)
          }
        }
        const trusted = readTrustedAdapters(trustFile, WORLD_TRUST_ID_RE)
        if (planned.some(item => (item.scripts && trustSet.has(item.id)) || Object.hasOwn(trusted, item.id))) {
          journal.trustBackup = occupied(trustFile) ? 'file' : 'absent'
          if (journal.trustBackup === 'file') {
            if (!lstatSync(trustFile).isFile()) throw new Error('世界包信任文件必须是非符号链接的普通文件')
            writeTrustedAdaptersAtomic(join(scratch, 'trust-before.json'), trusted)
          }
        }
        writeJournalAtomic(txFile, scratch, journal)
        for (const item of planned) {
          if (item.prior) {
            managedTarget(item.prior, root)
            renameSync(item.target, join(old, item.id))
            item.movedOld = true
          } else if (occupied(item.target)) throw new Error('世界包导入位置已被占用：' + item.id)
          renameSync(join(fresh, item.id), item.target)
          item.installed = true
        }
        if (journal.trustBackup) {
          for (const { id, target, scripts } of planned) {
            if (scripts && trustSet.has(id)) {
              const { adapter, scriptFiles, hashes } = scripts
              const files = computePackScriptHashes(target, scriptFiles)
              if (scriptFiles.some(rel => files[rel] !== hashes[rel])) throw new Error('世界包预览后的脚本内容已更改：' + id)
              trusted[id] = { adapter, sha256: files[adapter]!, files }
            } else {
              delete trusted[id]
            }
          }
          writeTrustedAdaptersAtomic(trustFile, trusted)
          trustWritten = true
        }
        writeJournalAtomic(txFile, scratch, { ...journal, status: 'committed' })
      } catch (err) {
        const errors: unknown[] = []
        for (const item of planned.reverse()) {
          try {
            if (item.installed) renameSync(item.target, join(fresh, item.id))
            if (item.movedOld) renameSync(join(old, item.id), item.target)
          } catch (rollbackError) {
            errors.push(rollbackError)
          }
        }
        if (trustWritten) {
          try { restoreWorldTrust(trustFile, scratch, journal.trustBackup) }
          catch (rollbackError) { errors.push(rollbackError) }
        }
        if (errors.length) {
          rollbackFailed = true
          throw new AggregateError([err, ...errors], '世界包安装回滚失败，原包保留于：' + scratch)
        }
        rmSync(txFile, { force: true })
        throw err
      } finally {
        if (!rollbackFailed) {
          rmSync(txFile, { force: true })
          removeTemp(scratch)
        }
      }
    })
    this.discard(token)
    return ids
  }

  canUninstall(record: WorldPackRecord): boolean {
    return !protectedId(record.manifest.id) && record.source === 'installed' && !this.outsideInstallRoot(record)
  }

  uninstall(worldId: string): void {
    this.validateId(worldId)
    const root = realpathSync(this.options.installDir)
    const trustFile = this.options.trustedWorldsFile ?? join(root, '.trusted-worlds.json')
    withWorldsInstallLock(root, () => {
      recoverInterruptedWorldInstallsLocked(root, trustFile)
      const record = this.options.existingWorlds().find(world => world.manifest.id === worldId)
      if (!record) throw new Error('找不到世界：' + worldId)
      if (!this.canUninstall(record)) throw new Error('受保护的世界不可卸载：' + worldId)
      const target = managedTarget(record, root)
      const removed = join(root, '.world-remove-' + randomUUID())
      const trusted = readTrustedAdapters(trustFile, WORLD_TRUST_ID_RE)
      const entry = trusted[worldId]
      if (entry) {
        delete trusted[worldId]
        writeTrustedAdaptersAtomic(trustFile, trusted)
      }
      try {
        renameSync(target, removed)
      } catch (err) {
        if (entry) {
          trusted[worldId] = entry
          try { writeTrustedAdaptersAtomic(trustFile, trusted) }
          catch (rollbackError) { throw new AggregateError([err, rollbackError], '世界包卸载信任回滚失败：' + worldId) }
        }
        throw err
      }
      removeTemp(removed)
    })
  }

  trustInstalled(worldId: string, expectedScriptFiles: readonly string[]): void {
    this.validateId(worldId)
    if (!Array.isArray(expectedScriptFiles) || !expectedScriptFiles.length
      || expectedScriptFiles.some(path => typeof path !== 'string' || !path.trim())) {
      throw new Error('缺少待信任的脚本清单')
    }
    const rawRoot = resolve(this.options.installDir)
    if (!occupied(rawRoot)) throw new Error('找不到世界：' + worldId)
    const root = realpathSync(rawRoot)
    assertInstallRootOutsideHouse(root, this.options.houseDir)
    const trustFile = this.options.trustedWorldsFile ?? join(root, '.trusted-worlds.json')
    withWorldsInstallLock(root, () => {
      recoverInterruptedWorldInstallsLocked(root, trustFile)
      const record = this.options.existingWorlds().find(world => world.manifest.id === worldId)
      if (!record) throw new Error('找不到世界：' + worldId)
      if (record.source !== 'installed' || protectedId(record.manifest.id) || this.outsideInstallRoot(record, root)) {
        throw new Error('受保护或非受管世界不支持此操作：' + worldId)
      }
      const target = managedTarget(record, root)
      const { manifest, scriptFiles } = inspectWorldImportPackage(target)
      if (manifest.id !== worldId) throw new Error('世界清单 ID 已更改：' + worldId)
      const adapter = manifest.render?.adapter
      if (!adapter || !scriptFiles.length) throw new Error('该世界不包含自定义渲染脚本：' + worldId)
      const expected = [...new Set(expectedScriptFiles)].sort()
      if (expected.length !== scriptFiles.length || expected.some((rel, i) => rel !== scriptFiles[i])) {
        throw new Error('世界脚本清单已发生变化，请刷新后再确认信任：' + worldId)
      }
      const files = computePackScriptHashes(target, scriptFiles)
      if (occupied(trustFile) && !lstatSync(trustFile).isFile()) {
        throw new Error('世界包信任文件必须是非符号链接的普通文件')
      }
      const trusted = readTrustedAdapters(trustFile, WORLD_TRUST_ID_RE)
      trusted[worldId] = { adapter, sha256: files[adapter]!, files }
      writeTrustedAdaptersAtomic(trustFile, trusted)
    })
  }

  exportZip(worldId: string): WorldExportResult {
    this.validateId(worldId)
    const record = this.options.existingWorlds().find(world => world.manifest.id === worldId)
    if (!record) throw new Error('找不到世界：' + worldId)
    if (!canExportWorld(record)) throw new Error('仅可导出自定义纯数据世界包')
    const pack = inspectWorldImportPackage(record.dir)
    if (pack.manifest.id !== worldId) throw new Error('导出期间世界清单已更改：' + worldId)
    const files = pack.files.map(({ path, file }) => ({
      path: worldId + '/' + path, bytes: readFileSync(file),
    }))
    const buf = zipFiles(files)
    return {
      filename: worldId + '.zip', base64: buf.toString('base64'), sizeBytes: buf.byteLength,
      sha256: createHash('sha256').update(buf).digest('hex'),
    }
  }

  discard(token: string): void {
    const staging = this.staged.get(token)
    if (!staging) return
    this.staged.delete(token)
    clearTimeout(staging.timer)
    removeTemp(staging.dir)
  }

  dispose(): void {
    for (const token of this.staged.keys()) this.discard(token)
  }

  private validateId(id: string): void {
    if (typeof id !== 'string' || !mapEngine.WORLD_THEME_ID_RE.test(id)) throw new Error('世界 ID 无效')
    validateImportPath(id)
  }

  private existingById(): Map<string, WorldPackRecord> {
    return new Map(this.options.existingWorlds().map(record => [record.manifest.id.toLowerCase(), record]))
  }

  private invalidIds(): Set<string> {
    return new Set(this.options.invalidWorldIds?.().map(id => id.toLowerCase()))
  }

  private outsideInstallRoot(record: WorldPackRecord, root?: string): boolean {
    try {
      managedTarget(record, root ?? realpathSync(this.options.installDir))
      return false
    } catch { return true }
  }
}
