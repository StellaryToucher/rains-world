import { Buffer } from 'node:buffer'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export interface ImportFile { path: string; bytes: Uint8Array }

export const IMPORT_MAX_RAW_BYTES = 40 * 1024 * 1024
export const IMPORT_MAX_FILE_BYTES = 16 * 1024 * 1024
export const IMPORT_MAX_ENTRIES = 512
const MAX_EXPANDED_BYTES = 128 * 1024 * 1024
const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

// The original ZIP filename encoding when the UTF-8 flag is clear.
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒ' +
  'áíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐' +
  '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀' +
  'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'

export function validateImportPath(path: string): void {
  if (!path || /[\\:<>|?*"\x00-\x1f\x7f-\x9f]/.test(path) || path.split('/').some(part =>
    !part || /[ .]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part))) {
    throw new Error('导入文件包含不安全的路径')
  }
}

function readName(bytes: Buffer, flags: number): string {
  if ((flags & 0x800) === 0) return Array.from(bytes, byte =>
    byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128]).join('')
  const name = bytes.toString('utf8')
  if (!Buffer.from(name, 'utf8').equals(bytes)) throw new Error('ZIP 路径的 UTF-8 编码无效')
  return name
}

function checkExtraFields(data: Buffer, start: number, end: number): void {
  while (start < end) {
    if (start + 4 > end) throw new Error('ZIP 扩展字段损坏')
    if (data.readUInt16LE(start) === 1) throw new Error('不支持 Zip64 压缩包')
    start += 4 + data.readUInt16LE(start + 2)
  }
  if (start !== end) throw new Error('ZIP 扩展字段损坏')
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  return crc
})

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]!) & 0xff]!
  return (crc ^ 0xffffffff) >>> 0
}

export function validateImportPaths(
  files: readonly Pick<ImportFile, 'path'>[],
  explicitDirs: readonly string[] = [],
): void {
  const paths = new Map<string, string>()
  for (const { path } of files) {
    validateImportPath(path)
    const key = path.toLowerCase()
    if (paths.has(key)) throw new Error('导入文件包含重复路径')
    paths.set(key, path)
  }
  const dirs = new Map<string, string>()
  const checkDir = (dir: string) => {
    const key = dir.toLowerCase()
    if (paths.has(key)) throw new Error('导入文件与目录同名')
    const prior = dirs.get(key)
    if (prior && prior !== dir) throw new Error('导入目录存在大小写冲突')
    dirs.set(key, dir)
  }
  for (const dirPath of explicitDirs) {
    validateImportPath(dirPath)
    const parts = dirPath.split('/')
    while (parts.length >= 1) {
      checkDir(parts.join('/'))
      parts.pop()
    }
  }
  for (const path of paths.values()) {
    const parts = path.split('/')
    while (parts.length > 1) {
      parts.pop()
      checkDir(parts.join('/'))
    }
  }
}

export function zipFiles(files: readonly ImportFile[], opts?: { compress?: boolean }): Buffer {
  if (files.length > IMPORT_MAX_ENTRIES) throw new Error('ZIP 条目超过 512 项')
  validateImportPaths(files)
  let expanded = 0
  for (const { bytes } of files) {
    if (bytes.byteLength > IMPORT_MAX_FILE_BYTES) throw new Error('ZIP 单个文件超过 16 MiB')
    expanded += bytes.byteLength
    if (expanded > MAX_EXPANDED_BYTES) throw new Error('ZIP 展开总量超过 128 MiB')
  }

  const locals: Buffer[] = [], central: Buffer[] = []
  let offset = 0, centralSize = 0
  for (const { path, bytes } of files) {
    const name = Buffer.from(path, 'utf8')
    if (name.length > 0xffff || name.toString('utf8') !== path) throw new Error('ZIP 文件路径过长或 UTF-8 编码无效')
    const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const deflated = opts?.compress !== false ? deflateRawSync(raw) : raw
    const compress = deflated.length < raw.length
    const payload = compress ? deflated : raw
    const method = compress ? 8 : 0
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(CENTRAL, 0)
    entry.writeUInt16LE(20, 4)
    local.copy(entry, 6, 4, 30)
    entry.writeUInt32LE(offset, 42)
    offset += local.length + name.length + payload.length
    centralSize += entry.length + name.length
    if (offset + centralSize + 22 > IMPORT_MAX_RAW_BYTES) throw new Error('ZIP 大小超过 40 MiB')
    locals.push(local, name, payload)
    central.push(entry, name)
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(EOCD, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...central, end], offset + centralSize + end.length)
}

function descriptorEnd(data: Buffer, start: number, limit: number, crc: number, compressed: number, size: number): number {
  const matches = (offset: number) => offset + 12 <= limit && data.readUInt32LE(offset) === crc &&
    data.readUInt32LE(offset + 4) === compressed && data.readUInt32LE(offset + 8) === size
  if (start + 16 <= limit && data.readUInt32LE(start) === 0x08074b50 && matches(start + 4)) return start + 16
  if (matches(start)) return start + 12
  throw new Error('ZIP 数据描述符无效')
}

export function filesFromZip(bytes: Uint8Array, validateDirectory?: (path: string) => void): ImportFile[] {
  if (bytes.byteLength > IMPORT_MAX_RAW_BYTES) throw new Error('ZIP 大小超过 40 MiB')
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = data.length - 22
  const first = Math.max(0, data.length - 65557)
  while (end >= first && (data.readUInt32LE(end) !== EOCD ||
    end + 22 + data.readUInt16LE(end + 20) !== data.length)) end--
  if (end < first) throw new Error('找不到有效的 ZIP 目录末尾')
  const count = data.readUInt16LE(end + 10)
  const centralSize = data.readUInt32LE(end + 12)
  const centralStart = data.readUInt32LE(end + 16)
  if (count === 0xffff || centralSize === 0xffffffff || centralStart === 0xffffffff ||
      (end >= 20 && data.readUInt32LE(end - 20) === 0x07064b50)) throw new Error('不支持 Zip64 压缩包')
  if (data.readUInt32LE(end + 4) !== 0 || data.readUInt16LE(end + 8) !== count) throw new Error('不支持分卷 ZIP')
  if (count > IMPORT_MAX_ENTRIES) throw new Error('ZIP 条目超过 512 项')
  if (centralStart + centralSize !== end) throw new Error('ZIP 中央目录的范围无效')

  const files: ImportFile[] = []
  const explicitDirs: string[] = []
  const seen = new Set<string>()
  const localRanges: Array<{ start: number; end: number }> = []
  let expanded = 0
  let cursor = centralStart
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || data.readUInt32LE(cursor) !== CENTRAL) throw new Error('ZIP 中央目录条目损坏')
    const flags = data.readUInt16LE(cursor + 8)
    const method = data.readUInt16LE(cursor + 10)
    const crc = data.readUInt32LE(cursor + 16)
    const compressed = data.readUInt32LE(cursor + 20)
    const size = data.readUInt32LE(cursor + 24)
    const nameEnd = cursor + 46 + data.readUInt16LE(cursor + 28)
    const extraEnd = nameEnd + data.readUInt16LE(cursor + 30)
    const next = extraEnd + data.readUInt16LE(cursor + 32)
    const offset = data.readUInt32LE(cursor + 42)
    if (next > end) throw new Error('ZIP 中央目录条目越界')
    if ([compressed, size, offset].includes(0xffffffff)) throw new Error('不支持 Zip64 压缩包')
    if (data.readUInt16LE(cursor + 34) !== 0) throw new Error('不支持分卷 ZIP')
    if (flags & 0x2041) throw new Error('不支持加密 ZIP 条目')
    if (method !== 0 && method !== 8) throw new Error(`不支持 ZIP 压缩方法 ${method}`)
    if (((data.readUInt32LE(cursor + 38) >>> 16) & 0o170000) === 0o120000) {
      throw new Error('ZIP 不允许包含符号链接')
    }
    checkExtraFields(data, nameEnd, extraEnd)
    const rawName = data.subarray(cursor + 46, nameEnd)
    const name = readName(rawName, flags)
    const directory = name.endsWith('/')
    const path = directory ? name.slice(0, -1) : name
    validateImportPath(path)
    const key = path.toLowerCase()
    if (seen.has(key)) throw new Error('ZIP 包含重复路径')
    seen.add(key)
    cursor = next

    if (size > IMPORT_MAX_FILE_BYTES) throw new Error('ZIP 单个解压文件超过 16 MiB')
    if (expanded + size > MAX_EXPANDED_BYTES) throw new Error('ZIP 解压总量超过 128 MiB')
    if (offset + 30 > centralStart || data.readUInt32LE(offset) !== LOCAL ||
        data.readUInt16LE(offset + 6) !== flags || data.readUInt16LE(offset + 8) !== method) {
      throw new Error('ZIP 本地文件头无效')
    }
    const localCompressed = data.readUInt32LE(offset + 18)
    const localSize = data.readUInt32LE(offset + 22)
    const descriptor = (flags & 8) !== 0
    if ([localCompressed, localSize].includes(0xffffffff)) throw new Error('不支持 Zip64 压缩包')
    if (!descriptor && (localCompressed !== compressed || localSize !== size || data.readUInt32LE(offset + 14) !== crc)) {
      throw new Error('ZIP 本地文件头与中央目录不一致')
    }
    const localNameEnd = offset + 30 + data.readUInt16LE(offset + 26)
    const start = localNameEnd + data.readUInt16LE(offset + 28)
    const stop = start + compressed
    if (stop > centralStart || !data.subarray(offset + 30, localNameEnd).equals(rawName)) {
      throw new Error('ZIP 文件内容越界或路径不一致')
    }
    checkExtraFields(data, localNameEnd, start)
    const recordEnd = descriptor ? descriptorEnd(data, stop, centralStart, crc, compressed, size) : stop
    if (localRanges.some(range => range.start < recordEnd && offset < range.end)) throw new Error('ZIP 条目互相重叠')
    localRanges.push({ start: offset, end: recordEnd })
    const payload = data.subarray(start, stop)
    let unpacked: Buffer
    if (method === 0) {
      unpacked = payload
    } else {
      try {
        // The declared size was checked against both budgets. A forged size
        // cannot cause zlib to allocate more than this entry's checked limit.
        const res = inflateRawSync(payload, {
          info: true,
          maxOutputLength: Math.max(1, size),
        }) as unknown as { buffer: Buffer; engine?: { bytesWritten?: number } }
        if ((res.engine?.bytesWritten ?? payload.length) !== payload.length) {
          throw new Error('trailing bytes')
        }
        unpacked = res.buffer
      } catch {
        throw new Error(`ZIP 文件「${path}」解压失败或超出声明大小`)
      }
    }
    if (unpacked.length !== size || crc32(unpacked) !== crc || (directory && size !== 0)) {
      throw new Error(`ZIP 文件「${path}」大小或校验值不符`)
    }
    expanded += unpacked.length
    if (directory) {
      validateDirectory?.(path)
      explicitDirs.push(path)
    } else files.push({ path, bytes: unpacked })
  }
  if (cursor !== end) throw new Error('ZIP 中央目录条目数量不符')
  validateImportPaths(files, explicitDirs)
  return files
}
