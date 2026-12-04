import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const maxAvatarBytes = 2 * 1024 * 1024

export function resolveBotAvatarFile(botDir?: string): { path: string; rev: string } | null {
  if (!botDir?.trim()) return null
  const path = join(botDir, 'avatar.png')
  try {
    const st = statSync(path)
    if (!st.isFile() || st.size < pngSignature.length || st.size > maxAvatarBytes) return null
    const fd = openSync(path, 'r')
    try {
      const header = Buffer.alloc(pngSignature.length)
      if (readSync(fd, header, 0, header.length, 0) !== header.length || !header.equals(pngSignature)) return null
      return { path, rev: `${Math.trunc(st.mtimeMs)}-${st.size}` }
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}
