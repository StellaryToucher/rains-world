import { createHash, randomUUID } from 'node:crypto'
import { closeSync, cpSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export interface TrustedAdapterEntry {
  adapter: string
  sha256: string
  files?: Record<string, string>
}

export type TrustedAdapters = Record<string, TrustedAdapterEntry>

const SHA256_RE = /^[0-9a-f]{64}$/i
const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
export const WORLD_TRUST_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i
const SAFE_REL_RE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\x00-\x1f\\:]+$/

const fileHashCache = new Map<string, { stamp: string; sha256: string }>()

export function readTrustedAdapters(file?: string, idRe = PACK_ID_RE): TrustedAdapters {
  const map: TrustedAdapters = Object.create(null)
  if (!file) return map
  try {
    if (!lstatSync(file).isFile()) return map
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return map
    for (const [id, entry] of Object.entries(value)) {
      if (!idRe.test(id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      if (typeof rec.adapter !== 'string' || !SAFE_REL_RE.test(rec.adapter)
        || typeof rec.sha256 !== 'string' || !SHA256_RE.test(rec.sha256)) continue
      let files: Record<string, string> | undefined
      if (rec.files !== undefined) {
        if (!rec.files || typeof rec.files !== 'object' || Array.isArray(rec.files)) continue
        const parsed: Record<string, string> = Object.create(null)
        let valid = true
        for (const [rel, hex] of Object.entries(rec.files as Record<string, unknown>)) {
          if (!SAFE_REL_RE.test(rel) || typeof hex !== 'string' || !SHA256_RE.test(hex)) {
            valid = false
            break
          }
          parsed[rel] = hex.toLowerCase()
        }
        if (!valid) continue
        files = parsed
      }
      map[id] = {
        adapter: rec.adapter,
        sha256: rec.sha256.toLowerCase(),
        ...(files ? { files } : {}),
      }
    }
  } catch { /* Missing or unreadable trust data grants no permissions. */ }
  return map
}

export function writeTrustedAdaptersAtomic(file: string, map: TrustedAdapters): void {
  const temp = join(dirname(file), `.${basename(file)}-${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, JSON.stringify(map, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function adapterSha256(source: string | Uint8Array): string {
  return createHash('sha256').update(typeof source === 'string' ? readFileSync(source) : source).digest('hex')
}

export function adapterSha256Cached(file: string): string {
  const st = lstatSync(file, { bigint: true })
  if (!st.isFile()) throw new Error('脚本必须是非符号链接的普通文件')
  const stamp = `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
  const hit = fileHashCache.get(file)
  if (hit?.stamp === stamp) return hit.sha256
  const sha256 = adapterSha256(file)
  if (fileHashCache.size > 1024) fileHashCache.clear()
  fileHashCache.set(file, { stamp, sha256 })
  return sha256
}

export function computePackScriptHashes(dir: string, scriptFiles: readonly string[]): Record<string, string> {
  const hashes: Record<string, string> = Object.create(null)
  for (const rel of scriptFiles) {
    hashes[rel] = adapterSha256(join(dir, rel))
  }
  return hashes
}

const LOCK_STALE_MS = 30_000
const LOCK_MAX_ATTEMPTS = 24

function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) { /* fallback */ }
  }
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== 'ESRCH'
  }
}

/** 串行化多个进程对同一安装目录的写入。 */
export function withDirectoryLock<T>(dir: string, lockName: string, busyMessage: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true })
  const lockPath = join(dir, lockName)
  const owner = `${process.pid}:${randomUUID()}\n`
  let acquired = false
  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx', 0o600)
      try {
        writeFileSync(fd, owner, 'utf8')
      } finally {
        closeSync(fd)
      }
      acquired = true
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'EEXIST') throw err
      try {
        const st = statSync(lockPath)
        const age = Date.now() - st.mtimeMs
        const holder = readFileSync(lockPath, 'utf8').trim()
        const pid = Number(holder.split(':', 1)[0])
        if (age > LOCK_STALE_MS * 5 || (age > LOCK_STALE_MS && !pidAlive(pid))) {
          const retired = `${lockPath}.stale-${randomUUID()}`
          renameSync(lockPath, retired)
          rmSync(retired, { force: true })
          continue
        }
      } catch { /* disappeared or rotated between stat and rename */ }
      if (attempt < LOCK_MAX_ATTEMPTS - 1) sleepSync(25)
    }
  }
  if (!acquired) {
    throw Object.assign(new Error(busyMessage), { status: 409 })
  }
  try {
    return fn()
  } finally {
    try {
      if (readFileSync(lockPath, 'utf8') === owner) rmSync(lockPath, { force: true })
    } catch { /* ignore */ }
  }
}

export function withScenesInstallLock<T>(installRoot: string, fn: () => T): T {
  return withDirectoryLock(installRoot, '.scenes-install.lock', '场景目录正被另一进程写入，请稍后重试', fn)
}

export function withWorldsInstallLock<T>(installRoot: string, fn: () => T): T {
  return withDirectoryLock(installRoot, '.worlds-install.lock', '世界目录正被另一进程写入，请稍后重试', fn)
}

export function copyStagedPack(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true, force: false, errorOnExist: true,
    filter(path) {
      const stat = lstatSync(path)
      if (!stat.isDirectory() && !stat.isFile()) throw new Error('场景包和世界包只允许文件与目录')
      return true
    },
  })
}
