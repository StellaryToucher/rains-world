import { createHash } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { filesFromZip } from '../src/zip.ts'
import { validateWorldManifest } from '../web/js/world-map/map-engine.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const web = join(root, 'web')
const starterDir = join(root, 'starter-packs')
const catalogFile = join(starterDir, 'catalog.json')
const DEFAULT_BUNDLED_WORLD = 'rainshore-town'
const runtimeFiles = [
  'index.html', 'style.css', 'world-figure-frame.html', 'world-figure-frame.js',
  'js/main.js', 'js/visit/index.html', 'vendor/three/three.module.js',
]

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function validateWeb(dir) {
  for (const file of runtimeFiles) {
    if (!statSync(join(dir, file)).isFile()) throw new Error('Missing web runtime file: ' + file)
  }
  const maps = join(dir, 'js', 'world-map')
  const bundled = validateWorldManifest(readJson(join(maps, DEFAULT_BUNDLED_WORLD, 'world.json')))
  if (bundled?.id !== DEFAULT_BUNDLED_WORLD) throw new Error('Invalid bundled default world: ' + DEFAULT_BUNDLED_WORLD)
  if (bundled.render?.adapter && !statSync(join(maps, DEFAULT_BUNDLED_WORLD, bundled.render.adapter)).isFile()) {
    throw new Error('Missing bundled world adapter: ' + bundled.render.adapter)
  }
  for (const entry of readdirSync(maps, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== DEFAULT_BUNDLED_WORLD && existsSync(join(maps, entry.name, 'world.json'))) {
      throw new Error('Unexpected bundled world: ' + entry.name)
    }
  }
  const scenes = join(dir, 'scenes')
  if (existsSync(scenes) && readdirSync(scenes).length) throw new Error('Bundled scenes belong in starter-packs/')
}

function inspectStarterZip(file, previous) {
  const bytes = readFileSync(join(starterDir, file))
  const files = filesFromZip(bytes)
  const manifests = files.filter(entry => /(?:^|\/)scene\.json$/.test(entry.path))
  if (manifests.length !== 1) throw new Error(file + ' must contain one scene.json')
  const manifestFile = manifests[0]
  const scene = JSON.parse(Buffer.from(manifestFile.bytes).toString('utf8').replace(/^\uFEFF/, ''))
  const id = file.slice(0, -4)
  if (scene.id !== id || !Array.isArray(scene.spots)) throw new Error(file + ' does not match its scene manifest')
  const prefix = manifestFile.path.slice(0, -'scene.json'.length)
  const coverNames = scene.cover ? [scene.cover] : ['cover.png', 'cover.webp', 'cover.jpg', 'cover.jpeg']
  const image = coverNames.map(name => files.find(entry => entry.path === prefix + name)).find(entry => entry?.bytes.length)
  if (!image) throw new Error(file + ' is missing a cover image')
  const cover = 'covers/' + id + extname(image.path).toLowerCase()
  return {
    image,
    item: {
      ...previous,
      id,
      name: previous?.name ?? scene.name,
      summary: previous?.summary ?? scene.about ?? '',
      version: scene.version ?? previous?.version ?? '1.0.0',
      file,
      cover,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      spotCount: scene.spots.length,
      roomCount: scene.rooms?.length ?? 0,
      hasScripts: Boolean(scene.render?.adapter) || files.some(entry => /\.(?:[mc]?js|html?)$/i.test(entry.path)),
    },
  }
}

const external = process.env.HOUSE_WEB_SOURCE_DIR?.trim()
if (external && realpathSync(resolve(external)) !== realpathSync(web)) {
  const source = resolve(external)
  validateWeb(source)
  for (const path of [...runtimeFiles.slice(0, 4), 'js', 'assets', 'vendor']) {
    if (!existsSync(join(source, path))) continue
    cpSync(join(source, path), join(web, path), {
      recursive: true,
      filter(candidate) { return !lstatSync(candidate).isSymbolicLink() },
    })
  }
}
validateWeb(web)

mkdirSync(starterDir, { recursive: true })
const previous = existsSync(catalogFile) ? readJson(catalogFile) : { schemaVersion: 1, packs: [] }
const zipNames = readdirSync(starterDir).filter(name => /^[a-z0-9][a-z0-9-]{0,31}\.zip$/.test(name)).sort()
const knownIds = new Map((previous.packs ?? []).map((pack, index) => [pack.id, index]))
const verified = zipNames.map(file => {
  const id = file.slice(0, -4)
  return inspectStarterZip(file, (previous.packs ?? []).find(pack => pack.id === id))
}).sort((a, b) => (knownIds.get(a.item.id) ?? Infinity) - (knownIds.get(b.item.id) ?? Infinity))
const packs = verified.map(entry => entry.item)
if (verified.length) {
  mkdirSync(join(starterDir, 'covers'), { recursive: true })
  for (const { item, image } of verified) {
    const path = join(starterDir, item.cover)
    if (!existsSync(path) || !readFileSync(path).equals(image.bytes)) writeFileSync(path, image.bytes)
  }
}
if (JSON.stringify(previous.packs ?? []) !== JSON.stringify(packs)) {
  const next = { ...previous, schemaVersion: 1, generatedAt: new Date().toISOString(), packs }
  writeFileSync(catalogFile, JSON.stringify(next, null, 2) + '\n')
}
const layout = join(web, 'js', 'world-map', 'world-layout.json')
writeFileSync(layout, JSON.stringify({ version: 2, updatedAt: '', themes: {} }, null, 2) + '\n')
console.log('[sync-web] Validated web/ (default world: ' + DEFAULT_BUNDLED_WORLD + '), reset bundled layout, verified ' + packs.length + ' starter ZIPs.')
