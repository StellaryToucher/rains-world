/**
 * 一键生成可托管到 GitHub Releases / Pages / 对象存储 / Gitee 的在线「场景包展柜」发布目录。
 *
 * 用法示例：
 *   node scripts/build-scene-catalog.mjs --out ./scene-store --base-url https://example.com/house-packs/
 *   node scripts/build-scene-catalog.mjs --out ./scene-store --base-url https://github.com/you/repo/releases/download/v1/ --mirror https://mirror.example.com/v1/
 *
 * 输出：
 *   <out>/catalog.json   —— 填入插件设置「在线场景展柜清单地址」即可在控制台看图一键下载
 *   <out>/covers/*.png   —— 自动从各场景包提取的封面图
 *   <out>/*.zip          —— 各场景包成品压缩包（含 SHA-256 防篡改校验）
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

function parseArgs(argv) {
  const opts = {
    src: resolve(fileURLToPath(new URL('../starter-packs/', import.meta.url))),
    out: resolve(fileURLToPath(new URL('../.tmp-scene-catalog/', import.meta.url))),
    baseUrl: './',
    mirrors: [],
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--src' && argv[i + 1]) opts.src = resolve(argv[++i])
    else if (a === '--out' && argv[i + 1]) opts.out = resolve(argv[++i])
    else if (a === '--base-url' && argv[i + 1]) opts.baseUrl = argv[++i]
    else if (a === '--mirror' && argv[i + 1]) opts.mirrors.push(argv[++i])
  }
  return opts
}

function joinUrl(base, rel) {
  const b = base.endsWith('/') ? base : `${base}/`
  return `${b}${rel.replace(/^\/+/, '')}`
}

function extractZipEntries(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('无效 ZIP 文件')
  const count = buf.readUInt16LE(eocd + 10)
  let pos = buf.readUInt32LE(eocd + 16)
  const out = new Map()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('ZIP 目录损坏')
    const method = buf.readUInt16LE(pos + 10)
    const compSize = buf.readUInt32LE(pos + 20)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const lfhOff = buf.readUInt32LE(pos + 42)
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8').replaceAll('\\', '/')
    pos += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    const lNameLen = buf.readUInt16LE(lfhOff + 26)
    const lExtraLen = buf.readUInt16LE(lfhOff + 28)
    const dataStart = lfhOff + 30 + lNameLen + lExtraLen
    const slice = buf.subarray(dataStart, dataStart + compSize)
    const raw = method === 0 ? slice : method === 8 ? inflateRawSync(slice) : null
    if (raw) out.set(name, raw)
  }
  return out
}

const opts = parseArgs(process.argv.slice(2))
if (!existsSync(opts.src)) {
  console.error(`[build-scene-catalog] 找不到成品包目录：${opts.src}`)
  process.exit(1)
}
mkdirSync(join(opts.out, 'covers'), { recursive: true })

const zipFiles = readdirSync(opts.src).filter(f => f.toLowerCase().endsWith('.zip')).sort()
const packs = []

for (const file of zipFiles) {
  const full = join(opts.src, file)
  const bytes = readFileSync(full)
  const entries = extractZipEntries(bytes)
  let sceneJsonPath = null
  for (const k of entries.keys()) {
    if (k === 'scene.json' || k.endsWith('/scene.json')) {
      if (!sceneJsonPath || k.length < sceneJsonPath.length) sceneJsonPath = k
    }
  }
  if (!sceneJsonPath) continue
  const prefix = sceneJsonPath.slice(0, sceneJsonPath.length - 'scene.json'.length)
  const manifest = JSON.parse(entries.get(sceneJsonPath).toString('utf8').replace(/^\uFEFF/, ''))
  const id = String(manifest.id || file.replace(/\.zip$/i, '')).trim()

  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const zipRel = `${id}.zip`
  writeFileSync(join(opts.out, zipRel), bytes)

  let coverRel = ''
  for (const candidate of ['cover.png', 'cover.webp', 'cover.jpg', 'cover.jpeg']) {
    const hit = entries.get(prefix + candidate)
    if (hit && hit.byteLength > 0) {
      coverRel = `covers/${id}${extname(candidate).toLowerCase()}`
      writeFileSync(join(opts.out, coverRel), hit)
      break
    }
  }

  const hasScripts = Boolean(manifest.render?.adapter) || Array.from(entries.keys()).some(k => /\.(mjs|cjs|js|html?)$/i.test(k))
  const summary = typeof manifest.about === 'string'
    ? manifest.about.trim()
    : manifest.about && typeof manifest.about === 'object'
      ? manifest.about
      : ''

  packs.push({
    id,
    name: manifest.name ?? id,
    summary,
    version: typeof manifest.version === 'string' ? manifest.version : '1.0.0',
    sizeBytes: bytes.byteLength,
    sha256,
    spotCount: Array.isArray(manifest.spots) ? manifest.spots.length : 0,
    roomCount: Array.isArray(manifest.rooms) ? manifest.rooms.length : 0,
    hasScripts,
    cover: coverRel ? joinUrl(opts.baseUrl, coverRel) : undefined,
    url: joinUrl(opts.baseUrl, zipRel),
    ...(opts.mirrors.length ? { mirrors: opts.mirrors.map(m => joinUrl(m, zipRel)) } : {}),
  })
}

const outCatalog = join(opts.out, 'catalog.json')
writeFileSync(
  outCatalog,
  JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), packs }, null, 2) + '\n',
  'utf8',
)
console.log(`[build-scene-catalog] 已生成 ${packs.length} 个场景包的在线展柜清单：${outCatalog}`)
