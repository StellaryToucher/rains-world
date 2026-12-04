import { Buffer } from 'node:buffer'
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { inside, PACK_ID_RE, readScenePackage, resolvePackAsset, sceneName, sceneScriptFiles, sceneThumbnail, type SceneManifest } from './scene-registry.ts'
import { adapterSha256, computePackScriptHashes, copyStagedPack, readTrustedAdapters, withScenesInstallLock, writeTrustedAdaptersAtomic } from './scene-trust.ts'
import { filesFromZip, IMPORT_MAX_ENTRIES, IMPORT_MAX_RAW_BYTES, validateImportPath, type ImportFile } from './zip.ts'

export { readTrustedAdapters, writeTrustedAdaptersAtomic } from './scene-trust.ts'
export { IMPORT_MAX_RAW_BYTES, type ImportFile } from './zip.ts'
export const THUMB_MAX = 1024 * 1024
const SCENE_DEPTH = 3
const STAGING_TTL = 10 * 60_000

export interface StagedScenePack {
  id: string
  name: string
  spotCount: number
  roomCount: number
  installed: string | null
  protectedCollision: boolean
  hasScripts: boolean
  scriptFiles: string[]
  thumb: string | null
}

export interface StagedSceneImport {
  token: string
  packs: StagedScenePack[]
  problems: Array<{ dir: string; reason: string }>
}

interface StagedPack {
  manifest: SceneManifest
  scriptFiles: string[]
  protectedCollision: boolean
}

interface Staging {
  dir: string
  installDir: string
  trustedAdaptersFile: string
  packs: Map<string, StagedPack>
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
}

interface InstallOptions {
  selectedIds: string[]
  replaceIds?: string[]
  trustScriptIds?: string[]
}

interface SceneImporterOptions {
  installDir: string
  trustedAdaptersFile: string
  existingScenes: () => readonly SceneManifest[]
}

export function decodeBase64Bytes(base64: string, maxBytes = IMPORT_MAX_RAW_BYTES): Uint8Array {
  if (typeof base64 !== 'string') throw new Error('导入文件缺少 Base64 内容')
  if (base64.length > 4 * Math.ceil(maxBytes / 3)) throw new Error('导入文件总大小超过 40 MiB')
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  const end = base64.length - padding
  if (base64.length % 4 || (padding && end < 2) || /[^A-Za-z0-9+/]/.test(base64.slice(0, end))) {
    throw new Error('导入文件的 Base64 内容无效')
  }
  if (base64.length / 4 * 3 - padding > maxBytes) throw new Error('导入文件总大小超过 40 MiB')
  return Buffer.from(base64, 'base64')
}

function stagingDirs(dir: string, depth = 0): string[] {
  const entries = readdirSync(dir, { withFileTypes: true })
  if (entries.some(entry => entry.name === 'scene.json' && entry.isFile())) return [dir]
  if (depth >= SCENE_DEPTH) return []
  return entries.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => stagingDirs(join(dir, entry.name), depth + 1))
}

function protectedScene(existing?: SceneManifest): boolean {
  return Boolean(existing && (!existing.removable ||
    existing.source === 'builtin' || existing.source === 'house'))
}

function occupied(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

function removableAt(scene: SceneManifest, root: string): string {
  const actual = realpathSync(scene.path)
  if (!inside(root, actual) || actual !== join(root, scene.id) ||
      !lstatSync(join(root, scene.id)).isDirectory()) {
    throw new Error(`场景「${scene.id}」不在可管理的导入目录内`)
  }
  return actual
}

export class SceneImporter {
  private readonly staged = new Map<string, Staging>()

  constructor(private readonly options: SceneImporterOptions) {}

  stageZip(bytes: Uint8Array, language?: string): StagedSceneImport {
    return this.stage(filesFromZip(bytes), language)
  }

  stageMultipleZips(items: readonly { id: string; bytes: Uint8Array }[], language?: string): StagedSceneImport {
    const files: ImportFile[] = []
    for (const [index, item] of items.entries()) {
      const prefix = String(index).padStart(4, '0') + '-' + item.id
      files.push(...filesFromZip(item.bytes).map(file => ({ ...file, path: prefix + '/' + file.path })))
    }
    const preview = this.stageFiles(files, language)
    if (preview.problems.length || preview.packs.length !== items.length ||
        preview.packs.some((pack, index) => pack.id !== items[index]?.id)) {
      this.discard(preview.token)
      throw new Error('精选场景包中的场景与目录不匹配')
    }
    return preview
  }

  stageFiles(files: ImportFile[], language?: string): StagedSceneImport {
    if (!Array.isArray(files) || files.length > IMPORT_MAX_ENTRIES) throw new Error('导入文件不得超过 512 项')
    let total = 0
    for (const file of files) {
      if (!file || typeof file.path !== 'string' || !(file.bytes instanceof Uint8Array)) {
        throw new Error('导入文件缺少路径或内容')
      }
      total += file.bytes.byteLength
      if (total > IMPORT_MAX_RAW_BYTES) throw new Error('导入文件总大小超过 40 MiB')
    }
    return this.stage(files, language)
  }

  private stage(files: ImportFile[], language?: string): StagedSceneImport {
    const seen = new Set<string>()
    for (const { path } of files) {
      validateImportPath(path)
      const key = path.toLowerCase()
      if (seen.has(key)) throw new Error('导入文件包含重复路径')
      seen.add(key)
    }
    for (const path of seen) {
      const parts = path.split('/')
      while (parts.length > 1) {
        parts.pop()
        if (seen.has(parts.join('/'))) throw new Error('导入文件与目录同名')
      }
    }

    const dir = mkdtempSync(join(tmpdir(), 'cortico-house-import-'))
    try {
      for (const file of files) {
        const target = join(dir, file.path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, file.bytes, { flag: 'wx' })
      }
      const existing = new Map(this.options.existingScenes().map(scene => [scene.id, scene]))
      const packs: StagedScenePack[] = []
      const problems: StagedSceneImport['problems'] = []
      const entries = new Map<string, StagedPack>()
      const dirs = stagingDirs(dir)
      if (!dirs.length) problems.push({ dir: '.', reason: '目录的前三层内找不到 scene.json' })
      for (const candidate of dirs) {
        try {
          const manifest = readScenePackage(candidate, undefined, true)
          validateImportPath(manifest.id)
          if (entries.has(manifest.id)) throw new Error(`导入文件内存在重复场景 ID「${manifest.id}」`)
          const prior = existing.get(manifest.id)
          const scriptFiles = manifest.scriptFiles ?? []
          const protectedCollision = protectedScene(prior) || this.outsideInstallRoot(prior)
          entries.set(manifest.id, { manifest, scriptFiles, protectedCollision })
          packs.push({
            id: manifest.id, name: sceneName(manifest.name, language), spotCount: manifest.spots.length,
            roomCount: manifest.rooms?.length ?? 0, installed: prior ? sceneName(prior.name, language) || prior.id : null,
            protectedCollision,
            hasScripts: scriptFiles.length > 0 || Boolean(manifest.render?.adapter),
            scriptFiles, thumb: sceneThumbnail(manifest, THUMB_MAX),
          })
        } catch (err) {
          problems.push({ dir: relative(dir, candidate).split(sep).join('/') || '.',
            reason: err instanceof Error ? err.message : String(err) })
        }
      }
      const token = randomUUID()
      const timer = setTimeout(() => this.discard(token), STAGING_TTL)
      timer.unref()
      this.staged.set(token, { dir, packs: entries, timer, expiresAt: Date.now() + STAGING_TTL,
        installDir: resolve(this.options.installDir), trustedAdaptersFile: resolve(this.options.trustedAdaptersFile) })
      return { token, packs, problems }
    } catch (err) {
      this.removeTemp(dir)
      throw err
    }
  }

  install(token: string, { selectedIds, replaceIds = [], trustScriptIds = [] }: InstallOptions): string[] {
    const staging = this.staged.get(token)
    if (!staging || staging.expiresAt <= Date.now()) {
      this.discard(token)
      throw new Error('导入预览已过期，请重新选择文件')
    }
    const installDir = resolve(this.options.installDir)
    const trustFile = resolve(this.options.trustedAdaptersFile)
    if (staging.installDir !== installDir || staging.trustedAdaptersFile !== trustFile) {
      this.discard(token)
      throw new Error('导入目录已更改，请重新选择文件')
    }
    if (!selectedIds.length) throw new Error('请至少选择一个场景')
    const existing = new Map(this.options.existingScenes().map(scene => [scene.id, scene]))
    const picked = [...new Set(selectedIds)].map(id => {
      const pack = staging.packs.get(id)
      if (!pack) throw new Error(`预览中没有场景「${id}」`)
      const prior = existing.get(id)
      const name = sceneName(pack.manifest.name)
      if (pack.protectedCollision || protectedScene(prior) || this.outsideInstallRoot(prior)) {
        throw new Error(`受保护的场景「${id}」不可覆盖`)
      }
      if (prior && !replaceIds.includes(id)) throw new Error(`场景「${name}」已存在，请先确认覆盖`)
      if ((pack.scriptFiles.length || pack.manifest.render?.adapter) && !trustScriptIds.includes(id)) {
        throw new Error(`场景「${name}」包含脚本文件（${pack.scriptFiles.join('、') || pack.manifest.render?.adapter}），请先勾选信任脚本后再导入`)
      }
      return { id, pack, prior }
    })

    mkdirSync(installDir, { recursive: true })
    const root = realpathSync(installDir)
    withScenesInstallLock(root, () => {
      const planned = picked.map(({ id, pack, prior }) => {
        const target = join(root, id)
        if (prior) removableAt(prior, root)
        else if (occupied(target)) throw new Error(`导入位置已被占用：${id}`)
        return { id, pack, target, hadPrior: Boolean(prior), scratch: '', fresh: '', old: '', installed: false }
      })
      const trust = readTrustedAdapters(trustFile)
      let trustChanged = false
      try {
        for (const item of planned) {
          item.scratch = mkdtempSync(join(root, '.house-new-'))
          item.fresh = join(item.scratch, 'pack')
          copyStagedPack(item.pack.manifest.path, item.fresh)
          const adapter = item.pack.manifest.render?.adapter
          if (adapter && trustScriptIds.includes(item.id)) {
            const file = resolvePackAsset(item.fresh, adapter)
            if (!file) throw new Error(`场景「${item.id}」的渲染脚本无效`)
            const json = join(item.fresh, 'scene.json')
            const manifest = JSON.parse(readFileSync(json, 'utf8'))
            manifest.render = { ...manifest.render, trusted: true }
            writeFileSync(json, JSON.stringify(manifest, null, 2) + '\n')
            const scripts = sceneScriptFiles(item.fresh)
            trust[item.id] = {
              adapter,
              sha256: adapterSha256(file),
              files: computePackScriptHashes(item.fresh, scripts),
            }
            trustChanged = true
          } else if (Object.hasOwn(trust, item.id)) {
            delete trust[item.id]
            trustChanged = true
          }
        }
        for (const item of planned) {
          if (item.hadPrior) {
            const old = join(root, `.house-old-${randomUUID()}`)
            renameSync(item.target, old)
            item.old = old
          }
          renameSync(item.fresh, item.target)
          item.installed = true
        }
        if (trustChanged) writeTrustedAdaptersAtomic(trustFile, trust)
      } catch (err) {
        for (const item of planned.reverse()) {
          if (item.installed) renameSync(item.target, item.fresh)
          if (item.old) renameSync(item.old, item.target)
        }
        throw err
      } finally {
        for (const { scratch } of planned) if (scratch) this.removeTemp(scratch)
      }
      for (const { old } of planned) if (old) this.removeTemp(old)
    })
    this.discard(token)
    return picked.map(item => item.id)
  }

  uninstall(sceneId: string): void {
    if (!PACK_ID_RE.test(sceneId)) throw new Error('场景 ID 无效')
    const scene = this.options.existingScenes().find(candidate => candidate.id === sceneId)
    if (!scene) throw new Error(`场景「${sceneId}」不存在`)
    if (protectedScene(scene)) throw new Error(`受保护的场景「${sceneId}」不可卸载`)
    const root = realpathSync(this.options.installDir)
    withScenesInstallLock(root, () => {
      const target = removableAt(scene, root)
      const removed = join(root, `.house-remove-${randomUUID()}`)
      const trustFile = this.options.trustedAdaptersFile
      const trust = readTrustedAdapters(trustFile)
      renameSync(target, removed)
      try {
        if (Object.hasOwn(trust, sceneId)) {
          delete trust[sceneId]
          writeTrustedAdaptersAtomic(trustFile, trust)
        }
      } catch (err) {
        renameSync(removed, target)
        throw err
      }
      this.removeTemp(removed)
    })
  }

  discard(token: string): void {
    const staging = this.staged.get(token)
    if (!staging) return
    this.staged.delete(token)
    clearTimeout(staging.timer)
    this.removeTemp(staging.dir)
  }

  dispose(): void {
    for (const token of this.staged.keys()) this.discard(token)
  }

  canUninstall(scene: SceneManifest): boolean {
    return !protectedScene(scene) && !this.outsideInstallRoot(scene)
  }

  private outsideInstallRoot(scene?: SceneManifest): boolean {
    if (!scene?.removable) return false
    try {
      removableAt(scene, realpathSync(this.options.installDir))
      return false
    } catch { return true }
  }

  private removeTemp(dir: string): void {
    // A transient Windows file lock should not change an already committed result.
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 20 }) } catch { /* best effort */ }
  }
}
