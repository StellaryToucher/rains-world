import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOUSE_MIME_TYPES, resolveFigureThumbAsset, resolveHousePagePath } from './figures.ts'
import { resolveBotAvatarFile } from './bot-avatar.ts'
import { resolveServedSceneAsset, type SceneScanOptions } from './scene-registry.ts'
import { isContainedWorldAsset, isPathInExtraWorldRoots, resolveServedWorldAsset, type WorldScanOptions } from './world-meta.ts'
import { buildCreatorKitZip, creatorDocAsset } from './creator-kit.ts'
// @ts-expect-error Vendored browser/Node shared URL implementation.
import { viewAssetUrl } from '../web/js/core/view-asset-url.js'
// @ts-expect-error Vendored es-module-lexer 1.7.0 (server only).
import { init, parse } from './vendor/es-module-lexer.mjs'

const bundledWeb = fileURLToPath(new URL('../web/', import.meta.url))
const SCRIPT = 'text/javascript; charset=utf-8'
const inert = new Set([
  '.json', '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ico',
  '.svg', '.ktx2', '.hdr', '.ogg', '.mp3', '.wav', '.woff', '.woff2',
])
const addons = new Set([
  'controls/OrbitControls.js', 'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js',
  'environments/RoomEnvironment.js', 'geometries/RoundedBoxGeometry.js',
  'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'libs/meshopt_decoder.module.js',
])
const extensions: Record<string, string> = {
  '.hdr': 'image/vnd.radiance', '.woff': 'font/woff', '.woff2': 'font/woff2',
}
const origin = 'http://house.invalid'
const binary = (mime: string, bytes: string | Uint8Array) => ({ $binary: { mime, base64: Buffer.from(bytes).toString('base64') } })
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const missing = () => { throw new Error('House view asset not found') }

interface ViewAssetsOptions {
  houseDir: string
  dataDir?: string
  botDir?: string
  sceneOptions(): SceneScanOptions
  worldOptions(): WorldScanOptions
  figureMounts?(): { webDir?: string; figuresDir?: string }
  chatBlob(ref: string | null): { bytes: Uint8Array; mime: string } | null
}

function safePath(raw: string) {
  if (!raw || raw.length > 4096 || /[\x00-\x20\\#]/.test(raw)) return missing()
  const [path] = raw.split('?', 1)
  let decoded: string
  try { decoded = decodeURIComponent(path!) } catch { return missing() }
  if (/[\x00-\x1f\\:]|(?:^|\/)\.{1,2}(?:\/|$)|\/\//.test(decoded)
    || /%2f|%5c/i.test(path!) || decoded.split('/').some(segment => segment.startsWith('.'))) return missing()
  return raw.startsWith('/') ? raw : '/' + raw
}

const svgElements = /^(?:svg|g|defs|symbol|use|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|title|desc|linearGradient|radialGradient|stop|clipPath|mask|pattern)$/
const svgAttributes = /^(?:id|class|xmlns(?::xlink)?|(?:xlink:)?href|version|viewBox|preserveAspectRatio|[xy](?:[12])?|d|points|r[xy]?|[cf][xy]|fr|width|height|dx|dy|rotate|transform|gradient(?:Units|Transform)|spreadMethod|offset|stop-(?:color|opacity)|clip(?:PathUnits|-path|-rule)|mask(?:Units|ContentUnits)?|pattern(?:Units|ContentUnits|Transform)|fill(?:-rule|-opacity)?|stroke(?:-width|-opacity|-linecap|-linejoin|-miterlimit|-dasharray|-dashoffset)?|opacity|color|font-(?:family|size|weight|style)|text-anchor|dominant-baseline|vector-effect|display|visibility|shape-rendering)$/

// The host's $file return type has no per-response CSP. Serve only static
// SVG markup, so even navigating directly to a pack image is inert.
function isInertSvg(bytes: Buffer) {
  if (bytes.length > 1024 * 1024) return false
  let xml: string
  try { xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return false }
  xml = xml.trim().replace(/^<\?xml version=["']1\.0["'](?: encoding=["']UTF-8["'])?\s*\?>\s*/i, '')
  const token = /<!--[^]*?-->|<(\/?)([a-zA-Z][\w.-]*)([^<>]*?)>|[^<&]+/gy
  const attribute = /\s+([a-zA-Z][\w:.-]*)\s*=\s*(?:"([^"<&]*)"|'([^'<&]*)')/gy
  const stack: string[] = []
  let offset = 0, opened = false
  while (offset < xml.length) {
    token.lastIndex = offset
    const part = token.exec(xml)
    if (!part) return false
    offset = token.lastIndex
    const [, closing, tag, body] = part
    if (!tag) {
      if (!stack.length && !part[0].startsWith('<!--') && part[0].trim()) return false
      continue
    }
    if (!svgElements.test(tag)) return false
    if (closing) {
      if (body!.trim() || stack.pop() !== tag) return false
      continue
    }
    if (!stack.length) {
      if (opened || tag !== 'svg') return false
      opened = true
    }
    const attrs = body!.trimEnd()
    const selfClosing = attrs.endsWith('/')
    const list = selfClosing ? attrs.slice(0, -1).trimEnd() : attrs
    attribute.lastIndex = 0
    for (let cursor = 0; cursor < list.length; cursor = attribute.lastIndex) {
      const match = attribute.exec(list)
      if (!match || !svgAttributes.test(match[1]!)) return false
      const [, key, double, single] = match
      const value = (double ?? single ?? '').trim()
      if (key === 'xmlns' && value !== 'http://www.w3.org/2000/svg') return false
      if (key === 'xmlns:xlink' && value !== 'http://www.w3.org/1999/xlink') return false
      if (key?.endsWith('href') && !/^#[\w.:-]+$/.test(value)) return false
      if (/[()\\]/.test(value) && !/^(?:url\(#[\w.:-]+\)|(?:[a-z]+\([\d.eE, +%-]+\)\s*)+)$/i.test(value)) return false
    }
    if (!selfClosing) stack.push(tag)
  }
  return opened && stack.length === 0
}

function moduleSpecifier(name: string, importer: URL) {
  if (name === 'scene-sdk') return viewAssetUrl('__shim__/generic-scene-adapter')
  if (name === 'three' || name === 'world-sdk' || name.startsWith('three/addons/')) {
    return viewAssetUrl('__shim__/' + name)
  }
  if (!/^(?:\.{1,2}\/|\/(?!\/))/.test(name) || /[\\\x00-\x1f]|%2f|%5c/i.test(name)) return missing()
  const url = new URL(name, importer)
  if (url.origin !== origin) return missing()
  if (url.pathname === '/js/scenes/generic-scene-adapter.js') return viewAssetUrl('__shim__/generic-scene-adapter')
  const pack = /^\/(?:scenes|worlds)\/[^/]+\//.exec(importer.pathname)?.[0]
  if (pack && !url.pathname.startsWith(pack)) return missing()
  if (url.pathname === '/vendor/three/three.module.js') return viewAssetUrl('__shim__/three')
  if (url.pathname === '/js/core/runtime-env.js') return viewAssetUrl('__shim__/runtime-env')
  if (url.pathname === '/js/world-map/world-manifests.js') return viewAssetUrl('__shim__/world-manifests')
  if (!url.search) url.search = importer.search
  return viewAssetUrl(safePath(url.pathname + url.search))
}

interface ImportRecord { n?: string; s: number; e: number; d: number }

async function rewriteModule(source: string, path: string) {
  await init
  const importer = new URL(path, origin)
  const [imports] = parse(source, path) as [ImportRecord[]]
  const edits = []
  for (const item of imports) {
    if (item.d === -2) {
      // The asset endpoint encodes the logical path in a query. Relative GLB/texture
      // references must still resolve against the package's actual directory.
      edits.push({ s: item.s, e: item.e, value: '(Object.assign({},import.meta,{url:new URL(' + JSON.stringify(path) + ',location.origin).href}))' })
      continue
    }
    if (!item.n) throw new Error('Pack module imports must use literal specifiers')
    const url = moduleSpecifier(item.n, importer)
    edits.push({ s: item.s, e: item.e, value: item.d >= 0 ? JSON.stringify(url) : url })
  }
  for (const { s, e, value } of edits.sort((a, b) => b.s - a.s)) {
    source = source.slice(0, s) + value + source.slice(e)
  }
  if (/^\/(?:scenes|worlds)\//.test(path)) {
    // Trusted adapters often use fetch(new URL(..., import.meta.url)) for data blobs.
    source = 'import { assetFetch as fetch } from ' + JSON.stringify(viewAssetUrl('__shim__/asset-fetch')) + ';\n' + source
  }
  return source
}

async function shim(name: string) {
  if (name === 'asset-fetch') return 'export const assetFetch = globalThis.__rainsWorldRuntime.assetFetch;'
  let file: string, binding: string
  if (name === 'three') {
    file = 'vendor/three/three.module.js'
    binding = 'THREE'
  } else if (name === 'world-sdk') {
    file = 'js/world-map/world-sdk.js'
    binding = 'worldSdk'
  } else if (name === 'generic-scene-adapter') {
    file = 'js/scenes/generic-scene-adapter.js'
    binding = 'genericSceneAdapter'
  } else if (name === 'runtime-env' || name === 'world-manifests') {
    file = name === 'runtime-env' ? 'js/core/runtime-env.js' : 'js/world-map/world-manifests.js'
    binding = name === 'runtime-env' ? 'runtimeEnv' : 'worldManifests'
  } else if (name.startsWith('three/addons/') && addons.has(name.slice('three/addons/'.length))) {
    file = 'vendor/' + name
    binding = 'addons[' + JSON.stringify(name) + ']'
  } else return missing()
  await init
  const [, exports] = parse(readFileSync(join(bundledWeb, file), 'utf8'), file) as [unknown, { n: string }[]]
  const ref = 'globalThis.__rainsWorldRuntime.' + binding
  const names = exports.map(item => item.n).filter(name => name !== 'default')
  return 'export const { ' + names.join(', ') + ' } = ' + ref + ';\n'
    + (name === 'three' ? 'export default ' + ref + ';\n' : '')
}

function workerSource() {
  const base = join(bundledWeb, 'vendor/three/addons')
  const decoder = readFileSync(join(base, 'libs/draco/gltf/draco_decoder.js'), 'utf8')
  const geometry = readFileSync(join(base, 'loaders/draco-geometry.js'), 'utf8').split('\nexport {')[0]
  return [decoder, geometry, readFileSync(join(bundledWeb, 'js/core/draco-worker.js'), 'utf8')].join('\n')
}

function scopedStylesheet(file: string, path: string, options: ViewAssetsOptions, visited = new Set<string>()): string {
  if (visited.has(file)) throw new Error('Circular House stylesheet import')
  visited.add(file)
  const base = new URL(path, origin)
  const prefix = path.startsWith('/js/visit/') ? '.rw-stage-root.visit-page' : '.rw-stage-root'
  let css = readFileSync(file, 'utf8')
  css = css.replace(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1\s*\)?\s*;/g, (_, _quote, value: string) => {
    const url = new URL(value, base)
    if (url.origin !== origin) return missing()
    const target = resolveHousePagePath(options.houseDir, safePath(url.pathname))
    if (!target || extname(target) !== '.css') return missing()
    return scopedStylesheet(target, url.pathname, options, new Set(visited))
  })
  css = css.replace(/([^{}]+)\{/g, (block, selectors: string) => {
    if (selectors.trimStart().startsWith('@')) return block
    return selectors.replace(/(?<![-\w.#])(?::root\b|html\b|body\b)(?![-\w])/g, prefix)
      .replace(/\.rw-stage-root(?:\.visit-page)?\s+\.rw-stage-root(?:\.visit-page)?/g, prefix) + '{'
  })
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (token, _quote, value: string) => {
    if (/^(?:data:|#)/.test(value)) return token
    const url = new URL(value, base)
    if (url.origin !== origin) return missing()
    if (url.pathname.startsWith('/api/webui/')) return token
    return 'url(' + JSON.stringify(viewAssetUrl(safePath(url.pathname + url.search))) + ')'
  }).replace(/\bposition\s*:\s*fixed\b/g, 'position:absolute')
    .replace(/@media(?=\s*\(max-width:)/g, '@container')
    .replace(/(\d*\.?\d+)(?:[dsl])?vh\b/g, '$1cqh').replace(/(\d*\.?\d+)(?:[dsl])?vw\b/g, '$1cqw')
}

export class ViewAssets {
  private readonly fileDigests = new Map<string, { stamp: string; hash: Promise<string> }>()
  private readonly shims = new Map<string, Promise<string>>()
  private draco?: ReturnType<typeof binary>

  private async file(path: string, mime: string) {
    const metadata = await stat(path)
    if (!metadata.isFile()) return missing()
    const stamp = metadata.mtimeMs + ':' + metadata.size
    let entry = this.fileDigests.get(path)
    if (entry?.stamp !== stamp) {
      const hash = (async () => {
        const digest = createHash('sha256')
        for await (const chunk of createReadStream(path)) digest.update(chunk)
        return digest.digest('hex')
      })()
      entry = { stamp, hash }
      if (this.fileDigests.size >= 1024) this.fileDigests.clear()
      this.fileDigests.set(path, entry)
      void hash.catch(() => { if (this.fileDigests.get(path)?.hash === hash) this.fileDigests.delete(path) })
    }
    return { $file: { mime, path, bytes: metadata.size, sha256: await entry.hash } }
  }

  private protectedSvg(path: string) {
    const bytes = readFileSync(path)
    if (!isInertSvg(bytes)) return missing()
    return { $file: { mime: 'image/svg+xml; charset=utf-8', path, bytes: bytes.length, sha256: sha256(bytes) } }
  }

  private async chatFile(options: ViewAssetsOptions, ref: string | null) {
    const blob = options.chatBlob(ref)
    if (!blob) return missing()
    // Cortico gives extensions blob bytes. Materialize a content-addressed file
    // for streaming, without exposing the store path or accepting a user path.
    if (!options.dataDir) return binary(blob.mime, blob.bytes)
    const dir = resolve(options.dataDir, 'view-chat-cache')
    const hash = sha256(blob.bytes)
    const path = join(dir, hash)
    try {
      if ((await stat(path)).size === blob.bytes.byteLength) return { $file: { mime: blob.mime, path, bytes: blob.bytes.byteLength, sha256: hash } }
    } catch { /* The first request writes the file. */ }
    await mkdir(dir, { recursive: true })
    const pending = join(dir, randomUUID() + '.tmp')
    try {
      await writeFile(pending, blob.bytes, { flag: 'wx', mode: 0o600 })
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await rename(pending, path)
          break
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'EEXIST') {
            try {
              if ((await stat(path)).size === blob.bytes.byteLength) break
            } catch { /* Target not materialized yet; retry rename. */ }
            if (attempt < 2) {
              await new Promise(resolve => setTimeout(resolve, 15 * (attempt + 1)))
              continue
            }
          }
          throw err
        }
      }
    } finally {
      await rm(pending, { force: true }).catch(() => {})
    }
    return { $file: { mime: blob.mime, path, bytes: blob.bytes.byteLength, sha256: hash } }
  }

  async get(raw: unknown, options: ViewAssetsOptions) {
    if (typeof raw !== 'string') return missing()
    // Keep virtual namespaces distinct from the standalone desktop-pet /web route.
    const path = safePath(raw.startsWith('web/') ? raw.slice(4) : raw)
    const url = new URL(path, origin)
    const pathname = url.pathname
    if (pathname === '/api/chat/blob') return this.chatFile(options, url.searchParams.get('ref'))
    if (pathname === '/api/avatar') {
      const avatar = resolveBotAvatarFile(options.botDir)
      return avatar ? this.file(avatar.path, 'image/png') : missing()
    }
    if (pathname === '/__draco_worker__') return this.draco ??= binary(SCRIPT, workerSource())
    if (pathname.startsWith('/__shim__/')) {
      const name = pathname.slice('/__shim__/'.length)
      const pending = this.shims.get(name) ?? shim(name)
      const source = await pending
      this.shims.set(name, pending)
      return binary(SCRIPT, source)
    }

    const style = pathname === '/styles/house.css' ? '/style.css'
      : pathname === '/styles/visit.css' ? '/js/visit/visit.css' : null
    if (style) {
      const target = resolveHousePagePath(options.houseDir, style)
      if (!target) return missing()
      return binary('text/css; charset=utf-8', scopedStylesheet(target, style, options))
    }
    const doc = creatorDocAsset(pathname)
    if (doc) return this.file(doc, 'text/plain; charset=utf-8')
    if (pathname === '/docs/creator-kit.zip') return binary('application/zip', buildCreatorKitZip().bytes)
    const decodedPath = decodeURIComponent(pathname)
    const extension = extname(decodedPath).toLowerCase()
    if (/^\/(?:web|figures)\//i.test(decodedPath)) {
      const target = resolveFigureThumbAsset(options.figureMounts?.() ?? {}, decodedPath)
      return target ? this.file(target, HOUSE_MIME_TYPES[extension]!) : missing()
    }
    const script = extension === '.js' || extension === '.mjs'
    const pack = /^\/(?:scenes|worlds)\//.test(pathname)
    const creatorDoc = pathname === '/docs/creating.html'
    if (!script && !inert.has(extension) && !creatorDoc) return missing()
    if (pack) {
      const asset = pathname.startsWith('/worlds/')
        ? resolveServedWorldAsset(pathname, options.worldOptions())
        : resolveServedSceneAsset(pathname, options.sceneOptions())
      if (!asset) return missing()
      if (script) {
        if (!asset.bytes || ('verified' in asset && !asset.verified)) return missing()
        return binary(SCRIPT, await rewriteModule(asset.bytes.toString('utf8'), path))
      }
      if (extension === '.svg') return this.protectedSvg(asset.target)
      return this.file(asset.target, HOUSE_MIME_TYPES[extension] ?? extensions[extension] ?? 'application/octet-stream')
    }
    const root = script || creatorDoc ? bundledWeb : options.houseDir
    const target = resolveHousePagePath(root, pathname)
    if (!target || !isContainedWorldAsset(root, pathname, target)
      || isPathInExtraWorldRoots(options.worldOptions(), target)) return missing()
    if (script) {
      if (!pathname.startsWith('/js/')) return missing()
      return binary(SCRIPT, await rewriteModule(readFileSync(target, 'utf8'), path))
    }
    if (extension === '.svg') return this.protectedSvg(target)
    if (creatorDoc) {
      const page = readFileSync(target, 'utf8').replace(/href="\.\/((?:AGENT-GUIDE|FIRST-PERSON-GUIDE|SCENE-PACK-SDK|WORLD-PACK-SDK)\.md|creator-kit\.zip)"/g,
        (_, name: string) => 'href="' + viewAssetUrl('/docs/' + name) + '"')
        .replace('href="../"', 'href="/coopanion/#/worlds"')
      return binary('text/html; charset=utf-8', page)
    }
    return this.file(target, HOUSE_MIME_TYPES[extension] ?? extensions[extension] ?? 'application/octet-stream')
  }
}
