#!/usr/bin/env node
import { lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, posix, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import * as zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'

const MiB = 1024 * 1024
const usage = 'node tools/pack-check.mjs <pack-dir> [--type scene|world] [--pack <out.zip>] [--json] [--strict]'
const moduleFile = /\.m?js$/i
const dangerousFile = /\.(?:cjs|html?)$/i
const worldExtensions = new Set([
  '.json', '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ktx2', '.svg', '.md', '.txt', '.js', '.mjs',
])
const imageFile = /\.(?:png|jpe?g|webp|gif|avif)$/i
const modelFile = /\.(?:glb|gltf)$/i
const worldAssetPath = /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/i
const adapterPath = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.m?js$/
const entrySpot = /door|entry|entrance|porch|portico|门口|入口/i
const nodeId = /^[a-z0-9][a-z0-9._-]{0,63}$/i
const unsafeKey = /^(?:__proto__|constructor|prototype)$/
const walkSurface = /floor|ground|road|street|bridge|stair|step|slab|plaza|地面|路面|桥|阶/i
// Keep these in sync with web/js/visit/terrain-walk.js.
const EFFECT = /(?:ocean|seabed|underwater|skydome|skybox|(?:^|_)sky(?:_|$)|cloud|waterfall|watercascade|onsenwater|oasiswater|oasiscanal|(?:^|_)water(?:_|$)|^fx|holo|hover|pickvol|^fog|(?:lantern|window|ember|warm|warmcore|botanical)glow)/i
const DECORATION = /(?:foliage|bougainvillea|palmfrond|conservatoryglass|gearcaseglass|glasscurtain|glassarchwindow|windowglass|aegeansail|bazaar(?:crimson|saffron)|banner|lampwarm|cablecar|(?:^|[_. -])(?:leaf|leaves|vine|vines|canopy|glass|awning|flag|cloth|sail|lamp|lantern|rope|cable|chain|bench)\d*(?:$|[_. -]))/i
const nonSolid = name => EFFECT.test(name) || DECORATION.test(name)
const addons = new Set([
  'controls/OrbitControls.js', 'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js',
  'environments/RoomEnvironment.js', 'geometries/RoundedBoxGeometry.js',
  'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'libs/meshopt_decoder.module.js',
].map(name => 'three/addons/' + name))
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const string = value => typeof value === 'string' && value.trim().length > 0
const finite = Number.isFinite
const tuple = (value, size) => Array.isArray(value) && value.length === size && value.every(finite)
const vec3 = value => tuple(value, 3)
const optional = (value, check) => value === undefined || check(value)
const name = value => string(value) || (object(value) && (string(value.zh) || string(value.en))
  && optional(value.zh, string) && optional(value.en, string))
const shortText = value => string(value) && value.trim().length <= 240
const identifier = value => typeof value === 'string' && nodeId.test(value)
const key = value => string(value) && value === value.trim() && !unsafeKey.test(value)
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const bool = value => typeof value === 'boolean'
const strings = value => Array.isArray(value) && value.every(string)
const range = (value, min, max) => finite(value) && value >= min && value <= max
const formatError = err => err instanceof Error ? err.message : String(err)
const json = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))

function safePath(path) {
  return typeof path === 'string' && path.length > 0 && Buffer.byteLength(path) <= 0xffff
    && !/[\\:%<>|?*"#\x00-\x1f\x7f-\x9f]/.test(path)
    && path.split('/').every(part => part && !part.startsWith('.') && !/[ .]$/.test(part)
      && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part))
}

function scanFiles(root, output, error) {
  const files = new Map()
  const paths = new Set()
  let count = 0
  let total = 0
  if (!lstatSync(root).isDirectory()) throw new Error('Pack root must be a directory, without a symbolic link.')
  function visit(dir, prefix) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))) {
      const path = prefix + entry.name
      const folded = path.toLowerCase()
      const file = join(dir, entry.name)
      const stat = lstatSync(file)
      if (stat.isFile() && output === file) continue
      if (!safePath(path)) error('path', 'Hidden or unsafe path: ' + path)
      else if (paths.has(folded)) error('path', 'Case-insensitive file or folder collision: ' + path)
      else if (stat.isSymbolicLink()) error('symlink', 'Symbolic link: ' + path)
      else if (stat.isDirectory()) {
        paths.add(folded)
        visit(file, path + '/')
      } else if (stat.isFile()) {
        paths.add(folded)
        count++
        total += stat.size
        if (dangerousFile.test(path)) error('file-type', 'Forbidden file type: ' + path)
        if (stat.size > 16 * MiB) error('file-size', path + ' exceeds 16 MiB.')
        else if (count <= 512 && total <= 128 * MiB) files.set(path, { file, size: stat.size })
      } else error('file-type', 'Unsupported filesystem entry: ' + path)
    }
  }
  visit(root, '')
  if (count > 512) error('file-count', 'Pack exceeds 512 files.')
  if (total > 128 * MiB) error('pack-size', 'Pack exceeds 128 MiB unpacked.')
  return files
}

function checkScene(scene, error, warn) {
  if (!name(scene.name)) error('name', 'Scene name must be a non-empty string or a localized {zh, en} object.')
  const bounds = scene.bounds
  const validBounds = vec3(bounds?.min) && vec3(bounds?.max) && bounds.min.every((v, i) => v < bounds.max[i])
  if (!validBounds) error('bounds', 'bounds.min and bounds.max must enclose a positive 3D volume.')
  const camera = scene.camera
  if (!vec3(camera?.position) || !vec3(camera?.target) || !finite(camera.fov) || camera.fov <= 0 || camera.fov >= 180
    || !optional(camera.near, v => finite(v) && v > 0)
    || !optional(camera.far, v => finite(v) && v > (camera.near ?? 0.1))) {
    error('camera', 'camera needs finite position and target vectors, 0 < fov < 180, and valid optional clip distances.')
  }

  const spots = new Map()
  const spotList = Array.isArray(scene.spots) ? scene.spots : []
  if (!spotList.length) error('spots', 'spots must be a non-empty array.')
  for (const spot of spotList) {
    if (!object(spot) || !identifier(spot.id) || spots.has(spot.id)) {
      error('spot', 'Each spot needs a valid, unique id.')
      continue
    }
    spots.set(spot.id, spot)
    if (!string(spot.label) || !vec3(spot.position) || !optional(spot.floor, finite) || !optional(spot.yaw, finite)
      || !optional(spot.pose, v => ['stand', 'sit', 'lie'].includes(v))
      || !optional(spot.seatHeight, v => finite(v) && v >= 0)
      || !optional(spot.room, identifier) || !optional(spot.aliases, strings)
      || !optional(spot.prop, string) || !optional(spot.action, string)
      || !optional(spot.interaction, v => string(v) || object(v))) {
      error('spot', spot.id + ' needs a label, finite [x, y, z], and valid optional spot fields.')
    }
    if (!optional(spot.sense, shortText)) error('text-length', spot.id + '.sense must be 1–240 characters.')
    if (validBounds && vec3(spot.position) && spot.position.some((v, i) => v < bounds.min[i] - 0.5 || v > bounds.max[i] + 0.5)) {
      warn('spot-bounds', spot.id + ' falls outside bounds with a 0.5 m margin.')
    }
  }
  if (!spots.has(scene.defaultSpot)) error('default-spot', 'defaultSpot must reference a spot id.')
  const firstFloor = [...spots.values()].filter(spot => (spot.floor ?? 1) === 1 && vec3(spot.position))
  if (!firstFloor.some(spot => entrySpot.test(spot.id))) {
    warn('entry-spot', 'Add an open first-floor entrance spot with an id containing door, entry, or another entrance keyword.')
  }
  if (!firstFloor.some(spot => !spot.pose || spot.pose === 'stand')) {
    warn('stand-spot', 'Add a first-floor stand spot for the first-person fallback.')
  }

  const rooms = new Set()
  if (scene.rooms !== undefined && !Array.isArray(scene.rooms)) error('rooms', 'rooms must be an array.')
  for (const room of Array.isArray(scene.rooms) ? scene.rooms : []) {
    if (!object(room) || !identifier(room.id) || rooms.has(room.id) || !name(room.name)
      || !optional(room.position, vec3) || !optional(room.floor, finite) || !optional(room.aliases, strings)
      || !optional(room.defaultSpot, id => spots.get(id)?.room === room.id)) {
      error('room', 'Each room needs a unique id and name. Its defaultSpot must belong to that room.')
    }
    rooms.add(room?.id)
  }
  if (!optional(scene.about, shortText)) error('text-length', 'about must be 1–240 characters.')
  if (!optional(scene.sensory, v => object(v) && ['day', 'dusk', 'night', 'rain'].every(k => optional(v[k], shortText)))) {
    error('text-length', 'sensory.day, dusk, night and rain must be 1–240 characters when provided.')
  }
  if (!optional(scene.worldMap, object)) error('world-map', 'worldMap must be an object.')
  if (typeof scene.worldMap?.plot === 'string') {
    warn('plot-binding', 'Bind worldMap.plot with { "<world-id>": "<plot-id>" } for isolation across worlds.')
  }
  if (!optional(scene.capabilities, object) || !optional(scene.worldBackdrop, bool)) {
    error('scene-options', 'capabilities must be an object and worldBackdrop must be a boolean.')
  }
  if (!optional(scene.floors, floors => Array.isArray(floors)
    && floors.every(f => object(f) && (identifier(f.id) || finite(f.id)) && optional(f.name, name))
    && new Set(floors.map(f => f.id)).size === floors.length)) error('floors', 'floors contains an invalid or duplicate id.')
  const env = scene.environment
  if (env !== undefined && (!object(env) || !optional(env.dayNight, bool)
    || !['weather', 'ambientKinds'].every(k => optional(env[k], strings))
    || !['groundColor', 'skyColor', 'fogColor'].every(k => optional(env[k], color))
    || !optional(env.fogNear, v => range(v, 0, 10000))
    || !optional(env.fogFar, v => range(v, 0, 10000) && v > (env.fogNear ?? 0))
    || !optional(env.toneMapping, v => ['aces', 'neutral', 'agx', 'none'].includes(v))
    || !optional(env.exposure, v => finite(v) && v > 0 && v <= 10)
    || !['ambientIntensity', 'sunIntensity'].every(k => optional(env[k], v => range(v, 0, 20))))) {
    error('environment', 'environment contains invalid options. See the Scene Pack SDK.')
  }
  if (!optional(scene.lights, v => Array.isArray(v) && v.length <= 16 && v.every(light => object(light)
    && ['directional', 'hemisphere', 'point', 'ambient'].includes(light.type)
    && optional(light.color, color) && optional(light.groundColor, color)
    && optional(light.position, p => vec3(p) && p.every(n => range(n, -10000, 10000)))
    && optional(light.intensity, n => range(n, 0, 20)) && optional(light.distance, n => range(n, 0, 10000))
    && optional(light.decay, n => range(n, 0, 4))))) error('lights', 'lights contains invalid options or more than 16 lights.')
}

function checkWorld(world, error, warn) {
  const districts = object(world.districts) ? world.districts : {}
  if (!Object.keys(districts).length || Object.entries(districts).some(([id, d]) => !key(id) || !object(d) || !string(d.name))) {
    error('districts', 'districts must define at least one district with a valid key and name.')
  }
  const spots = new Map()
  if (world.spots !== undefined && !Array.isArray(world.spots)) error('spots', 'spots must be an array.')
  const rawSpots = Array.isArray(world.spots) ? world.spots : []
  if (rawSpots.length > 128) error('spots', 'spots supports at most 128 entries.')
  for (const spot of rawSpots) {
    if (!object(spot) || !identifier(spot.id) || unsafeKey.test(spot.id) || spots.has(spot.id)) {
      error('spot', 'Each spot needs a valid, unique id.')
      continue
    }
    spots.set(spot.id.trim(), spot)
    if (!string(spot.label) || spot.label.trim().length > 80
      || !vec3(spot.position)
      || !range(spot.position[0], -10000, 10000) || !range(spot.position[1], -1000, 1000) || !range(spot.position[2], -10000, 10000)
      || !optional(spot.yaw, v => range(v, -10000, 10000))
      || !optional(spot.pose, v => ['stand', 'sit', 'lie'].includes(v))
      || !optional(spot.seatHeight, v => finite(v) && v > 0 && v <= 4)
      || !optional(spot.room, v => string(v) && v.trim().length <= 64)
      || !optional(spot.floor, v => finite(v) && v > 0 && v <= 100)
      || !optional(spot.aliases, v => Array.isArray(v) && v.length <= 16 && v.every(a => string(a) && a.trim().length <= 40))) {
      error('spot', spot.id + ' needs a label (<=80), finite [x, y, z], and valid optional spot fields.')
    }
    if (!optional(spot.sense, shortText)) error('text-length', spot.id + '.sense must be 1–240 characters.')
  }
  if (world.defaultSpot !== undefined && (!string(world.defaultSpot) || !spots.has(world.defaultSpot.trim()))) {
    error('default-spot', 'defaultSpot must reference a spot id in spots.')
  }
  if (!optional(world.sensory, v => object(v) && ['day', 'dusk', 'night', 'rain'].every(k => optional(v[k], shortText)))) {
    error('text-length', 'sensory.day, dusk, night and rain must be 1–240 characters when provided.')
  }
  const nodes = object(world.walkNodes) ? world.walkNodes : {}
  const nodeEntries = Object.entries(nodes)
  const validNode = n => object(n) && range(n.x, -10000, 10000) && range(n.z, -10000, 10000) && range(n.y, -1000, 1000)
  if (!nodeEntries.length || nodeEntries.length > 1024 || nodeEntries.some(([id, n]) => !key(id) || !validNode(n))) {
    error('walk-nodes', 'walkNodes must have 1–1024 entries with valid ids and finite {x, y, z} within world limits.')
  }
  if (world.plots !== undefined && !Array.isArray(world.plots)) error('plots', 'plots must be an array.')
  const plots = Array.isArray(world.plots) ? world.plots : []
  if ((!plots.length && !spots.size) || plots.length > 512) {
    error('plots', 'plots must contain 1–512 entries unless spots defines at least 1 living spot.')
  }
  const plotIds = new Set()
  for (const plot of plots) {
    if (!object(plot) || !key(plot.id) || plot.id.length > 64 || plotIds.has(plot.id)
      || !string(plot.zone) || !Object.hasOwn(districts, plot.zone)
      || !range(plot.x, -10000, 10000) || !range(plot.z, -10000, 10000)
      || !range(plot.padY, -1000, 1000) || !finite(plot.padR) || plot.padR <= 0 || plot.padR > 1000) {
      error('plot', 'Invalid or duplicate plot: ' + (plot?.id ?? '(no id)'))
      continue
    }
    plotIds.add(plot.id)
    if (!string(plot.roadNode) || !Object.hasOwn(nodes, plot.roadNode) || !validNode(nodes[plot.roadNode])) {
      error('road-node', plot.id + '.roadNode must reference a valid walkNode.')
      continue
    }
    const { x, z } = nodes[plot.roadNode]
    const distance = Math.hypot(x - plot.x, z - plot.z)
    if (distance > 20 || distance < plot.padR * 0.25) {
      warn('road-node-distance', plot.id + '.roadNode should sit on the street outside the plot (' + distance.toFixed(2) + ' m from center).')
    }
  }

  const edges = Array.isArray(world.walkEdges) ? world.walkEdges : []
  if (!Array.isArray(world.walkEdges) || edges.length > 2048) error('walk-edges', 'walkEdges must be an array of up to 2048 edges.')
  const neighbors = new Map(nodeEntries.map(([id]) => [id, []]))
  let footRoute = false
  for (const edge of edges) {
    const pair = Array.isArray(edge)
    const from = pair ? edge[0] : edge?.from
    const to = pair ? edge[1] : edge?.to
    if (!(pair ? edge.length === 2 : object(edge)) || !neighbors.has(from) || !neighbors.has(to)) {
      error('walk-edge', 'walkEdges contains an invalid edge or unknown endpoint.')
      continue
    }
    if (!pair && !['walk', 'bridge', 'stair', 'stairs'].includes(string(edge.kind) ? edge.kind.trim() : 'walk')) continue
    const a = nodes[from], b = nodes[to]
    if (!validNode(a) || !validNode(b) || (a.x === b.x && a.z === b.z)) continue
    footRoute = true
    neighbors.get(from).push(to)
    neighbors.get(to).push(from)
  }
  if (!footRoute) error('foot-route', 'First-person visit needs at least one foot edge with non-zero horizontal length.')
  else {
    const seen = new Set()
    let components = 0
    for (const id of neighbors.keys()) {
      if (seen.has(id)) continue
      components++
      const queue = [id]
      seen.add(id)
      for (let i = 0; i < queue.length; i++) {
        for (const next of neighbors.get(queue[i])) {
          if (seen.has(next)) continue
          seen.add(next)
          queue.push(next)
        }
      }
    }
    if (components > 1) warn('walk-components', 'The walking graph has ' + components + ' disconnected components.')
  }
  const spawn = world.ground?.safeCharPos
  if (!vec3(spawn) || !range(spawn[0], -10000, 10000) || !range(spawn[1], -1000, 1000) || !range(spawn[2], -10000, 10000)
    || (finite(world.ground.waterY) && spawn[1] < world.ground.waterY)) {
    warn('safe-spawn', 'Set ground.safeCharPos on unobstructed terrain above the water.')
  }
}

function modelContainer(bytes, path) {
  if (!/\.glb$/i.test(path)) return { model: json(bytes), binLength: null }
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2
      || bytes.readUInt32LE(8) !== bytes.length) throw new Error('Invalid GLB v2 header or file length.')
  let model
  let binLength = null
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw new Error('Truncated GLB chunk header.')
    const length = bytes.readUInt32LE(offset)
    const type = bytes.readUInt32LE(offset + 4)
    const end = offset + 8 + length
    if (length % 4 || end > bytes.length) throw new Error('Misaligned or truncated GLB chunk.')
    if (offset === 12 && type !== 0x4e4f534a) throw new Error('GLB must start with a JSON chunk.')
    if (type === 0x4e4f534a) {
      if (offset !== 12) throw new Error('GLB has duplicate JSON chunks.')
      model = json(bytes.subarray(offset + 8, end))
    } else if (type === 0x004e4942) {
      if (binLength !== null || offset !== 20 + bytes.readUInt32LE(12)) throw new Error('Misplaced or duplicate GLB BIN chunk.')
      binLength = length
    }
    offset = end
  }
  return { model, binLength }
}

function checkModelResources(model, binLength, path, files, type, scripted) {
  const basis = 'KHR_texture_basisu'
  const requiredBasis = model.extensionsRequired?.includes(basis)
  if ((!scripted && (requiredBasis || model.extensionsUsed?.includes(basis)
    || model.textures?.some(texture => texture?.extensions?.[basis])))
    || (type === 'world' && requiredBasis)) {
    throw new Error('KTX2 is unsupported for this model. Use PNG, JPEG or WebP.')
  }
  for (const group of ['buffers', 'images']) {
    const entries = model[group] ?? []
    if (!Array.isArray(entries)) throw new Error('Invalid glTF ' + group + ' array.')
    for (const [index, entry] of entries.entries()) {
      if (!object(entry)) throw new Error('Invalid glTF ' + group + ' entry.')
      const buffer = group === 'buffers'
      if (buffer && (!Number.isInteger(entry.byteLength) || entry.byteLength <= 0)) throw new Error('Invalid glTF buffer byteLength.')
      const { uri } = entry
      if (uri === undefined) {
        if (buffer ? index !== 0 || binLength === null || entry.byteLength > binLength || binLength - entry.byteLength > 3
          : !Number.isInteger(entry.bufferView) || !model.bufferViews?.[entry.bufferView]) {
          throw new Error('Missing embedded glTF ' + (buffer ? 'buffer' : 'image') + ' data.')
        }
        continue
      }
      if (typeof uri === 'string' && /^data:/i.test(uri)) {
        if ((!scripted && /^data:image\/ktx2[;,]/i.test(uri)) || !uri.includes(',')) throw new Error('Unsupported glTF data URI.')
        continue
      }
      if (!string(uri) || uri.trim() !== uri || /%2f|%5c|[\\:?#\x00-\x1f\x7f-\x9f]/i.test(uri)) {
        throw new Error('glTF URI must point to a local pack asset: ' + String(uri))
      }
      const decoded = decodeURIComponent(uri).replace(/^\.\//, '')
      if (!safePath(decoded) || (type === 'world' && decoded.includes('..'))) throw new Error('Unsafe glTF URI: ' + uri)
      const ext = extname(decoded).toLowerCase()
      if (buffer ? ext !== '.bin' : !imageFile.test(decoded) && !['.svg', ...(scripted && type === 'scene' ? ['.ktx2'] : [])].includes(ext)) {
        throw new Error('Unsupported glTF resource extension: ' + uri)
      }
      const asset = files.get(posix.join(posix.dirname(path), decoded))
      if (!asset || (buffer && asset.size < entry.byteLength)) throw new Error('Missing or truncated glTF resource: ' + uri)
    }
  }
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
function composeNode(node) {
  if (node.matrix !== undefined) {
    if (!tuple(node.matrix, 16)) throw new Error('Invalid glTF node matrix.')
    return node.matrix
  }
  const translation = node.translation ?? [0, 0, 0]
  const scale = node.scale ?? [1, 1, 1]
  const rotation = node.rotation ?? [0, 0, 0, 1]
  if (!vec3(translation) || !vec3(scale) || !tuple(rotation, 4)) throw new Error('Invalid glTF node transform.')
  const [x, y, z, w] = rotation
  const [sx, sy, sz] = scale
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx, 0,
    2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy, 0,
    2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    ...translation, 1,
  ]
}

function multiply(a, b) {
  return a.map((_, i) => {
    const row = i % 4
    const column = i - row
    return a[row] * b[column] + a[row + 4] * b[column + 1]
      + a[row + 8] * b[column + 2] + a[row + 12] * b[column + 3]
  })
}

function geometryAudit(model, options, path, type, warn) {
  const nodes = model.nodes ?? []
  const meshes = model.meshes ?? []
  const materials = model.materials ?? []
  const accessors = model.accessors ?? []
  if (![nodes, meshes, materials, accessors].every(Array.isArray)) throw new Error('Invalid glTF geometry arrays.')
  const scene = model.scenes?.[model.scene ?? 0]
  if (model.scenes !== undefined && (!Array.isArray(model.scenes) || !object(scene))) throw new Error('Invalid glTF default scene.')
  const children = new Set()
  for (const node of nodes) {
    if (!object(node) || !optional(node.children, Array.isArray)) throw new Error('Invalid glTF node.')
    for (const id of node.children ?? []) {
      if (!Number.isInteger(id) || !nodes[id] || children.has(id)) throw new Error('Invalid glTF node hierarchy.')
      children.add(id)
    }
  }
  const roots = scene?.nodes ?? nodes.map((_, i) => i).filter(i => !children.has(i))
  if (!Array.isArray(roots) || (nodes.length && !roots.length && !scene)) throw new Error('Invalid glTF root nodes.')
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const scale = options.scale ?? 1
  const angle = options.yaw ?? 0
  const world = composeNode({
    scale: Array.isArray(scale) ? scale : [scale, scale, scale],
    rotation: [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)], translation: options.position,
  })
  const pending = roots.map(id => [id, world])
  const visited = new Set()
  const flagged = new Set()
  let primitiveCount = 0
  while (pending.length) {
    const [id, parent] = pending.pop()
    const node = nodes[id]
    if (!Number.isInteger(id) || !node || visited.has(id)) throw new Error('Invalid or cyclic glTF node hierarchy.')
    visited.add(id)
    const matrix = multiply(parent, composeNode(node))
    for (const child of node.children ?? []) pending.push([child, matrix])
    if (node.mesh === undefined) continue
    const mesh = meshes[node.mesh]
    if (!Array.isArray(mesh?.primitives) || !mesh.primitives.length) throw new Error('Invalid glTF mesh primitives.')
    for (const primitive of mesh.primitives) {
      primitiveCount++
      const accessor = accessors[primitive?.attributes?.POSITION]
      if (!vec3(accessor?.min) || !vec3(accessor?.max) || accessor.min.some((v, i) => v > accessor.max[i])) {
        throw new Error('glTF POSITION accessors require finite min/max bounds.')
      }
      for (const x of [accessor.min[0], accessor.max[0]]) {
        for (const y of [accessor.min[1], accessor.max[1]]) {
          for (const z of [accessor.min[2], accessor.max[2]]) {
            for (let row = 0; row < 3; row++) {
              const v = matrix[row] * x + matrix[row + 4] * y + matrix[row + 8] * z + matrix[row + 12]
              min[row] = Math.min(min[row], v)
              max[row] = Math.max(max[row], v)
            }
          }
        }
      }
      const material = materials[primitive.material]
      const names = [node.name, mesh.name, material?.name].filter(string)
      const translucent = material?.alphaMode === 'MASK' || (material?.alphaMode === 'BLEND'
        && material?.pbrMetallicRoughness?.baseColorFactor?.[3] < 0.7)
      const label = names.join(' / ')
      if (names.some(n => walkSurface.test(n)) && (names.some(nonSolid) || translucent) && !flagged.has(label)) {
        flagged.add(label)
        warn('non-solid-surface', path + ': walkable-looking surface may be non-solid: ' + label)
      }
    }
  }
  if (!min.every(finite) || !max.every(finite)) {
    warn('model-bounds', path + ': no finite mesh bounds in the default scene.')
    return
  }
  if (primitiveCount > 1500) {
    warn('model-draw-calls', path + ': ' + primitiveCount + ' mesh primitives found. Consider merging static meshes by material for smoother frame rates.')
  }
  if (materials.length > 250) {
    warn('model-materials', path + ': ' + materials.length + ' materials found (each distinct material adds draw/state overhead on integrated GPUs; sharing materials and merging static meshes can reduce load if frame rate is tight).')
  }
  const span = Math.max(max[0] - min[0], max[2] - min[2])
  if (span < 1 || span > 400) warn('model-scale', path + ': horizontal span ' + span.toFixed(2) + ' m. Check the model units.')
  if (type === 'scene' && options.groundY == null && Math.abs(min[1]) > 0.25) {
    warn('model-ground', path + ': model minimum Y is ' + min[1].toFixed(2) + ' m. Check alignment or set model.groundY.')
  }
}

function checkAssets(manifest, type, files, scripted, error, warn) {
  const declaredCover = manifest.cover
  const localPath = path => type === 'world' && typeof path === 'string' ? path.replace(/^\.\//, '') : path
  const coverStems = type === 'world' ? ['cover'] : ['cover', 'preview']
  const coverPath = declaredCover === undefined
    ? coverStems.flatMap(stem => ['.png', '.webp', '.jpg', '.jpeg'].map(ext => stem + ext)).find(path => files.has(path))
    : localPath(declaredCover)
  if (coverPath !== undefined && (!safePath(coverPath) || (type === 'world' && (!worldAssetPath.test(coverPath) || coverPath.includes('..')))
    || !imageFile.test(coverPath) || !files.get(coverPath)?.size || files.get(coverPath).size >= MiB)) {
    error('cover', 'cover must be a local image with size greater than zero and below 1 MiB.')
  }
  function inspect(path, options, field) {
    const local = localPath(path)
    if (!safePath(local) || !modelFile.test(local) || !files.has(local)
      || (type === 'world' && (!worldAssetPath.test(local) || local.includes('..')))) {
      error('model-file', field + ' must point to an existing .glb or .gltf in the pack.')
      return
    }
    try {
      const { model, binLength } = modelContainer(readFileSync(files.get(local).file), local)
      if (!object(model) || model.asset?.version !== '2.0') throw new Error('Expected a glTF 2.0 asset.')
      checkModelResources(model, binLength, local, files, type, scripted)
      geometryAudit(model, options, local, type, warn)
    } catch (err) {
      error('model', local + ': ' + formatError(err))
    }
  }
  if (manifest.model !== undefined) {
    const model = type === 'scene' && typeof manifest.model === 'string' ? { file: manifest.model } : manifest.model
    const validScale = v => finite(v) && v > 0 && v <= 1000
    if (!object(model) || !optional(model.scale, v => validScale(v) || (vec3(v) && v.every(validScale)))
      || !optional(model.position, vec3) || !optional(model.yaw, finite)
      || !optional(model.centerXZ, bool) || !optional(model.groundY, v => v === null || finite(v))
      || !optional(model.castShadow, bool) || !optional(model.receiveShadow, bool)) {
      error('model-options', 'model contains invalid transformation or shadow options.')
    } else if (type === 'scene' || (model.file !== undefined && model.file !== '')) inspect(model.file, model, 'model.file')
  }
  if (type === 'scene' && manifest.worldMap?.exteriorModel !== undefined) {
    inspect(manifest.worldMap.exteriorModel, {}, 'worldMap.exteriorModel')
  }
}

function jsString(raw) {
  return raw.replace(/\\(?:u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(\r\n|[\s\S]))/gi,
    (_, codePoint, codeUnit, byte, escape) => {
      if (codePoint || codeUnit || byte) return String.fromCodePoint(parseInt(codePoint ?? codeUnit ?? byte, 16))
      const controls = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }
      return Object.hasOwn(controls, escape) ? controls[escape] : /^[\r\n\u2028\u2029]/.test(escape) ? '' : escape
    })
}

// Node checks the ESM grammar. This scanner only locates literals, import/export
// declarations and CSP-sensitive calls without interpreting pack code.
function scriptTokens(source) {
  const tokens = []
  const atom = /(?:\s+|#![^\r\n]*|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')|([$\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*|[0-9]+)|([^\s])/uy
  const regex = /\/(?:\[(?:[^\\\]\r\n]|\\.)*\]|\\.|[^/\\[\r\n])+\/[a-z]*/iy
  const afterExpression = /^(?:return|throw|case|yield|await|typeof|void|delete|in|of|else|do)$/
  const template = String.fromCharCode(96)
  let position = 0
  function emit(kind, value) { tokens.push({ kind, value }) }
  function scan(interpolation) {
    let braces = 0
    while (position < source.length) {
      atom.lastIndex = position
      const match = atom.exec(source)
      if (!match) { position++; continue }
      const start = position
      position = atom.lastIndex
      const [, literal, word, punct] = match
      if (literal) emit('str', jsString(literal.slice(1, -1)))
      else if (word) emit('word', word)
      else if (punct === template) {
        // Keep interpolation tokens for CSP checks, but treat the template as a
        // non-literal import argument even when it has no interpolation.
        const index = tokens.length
        emit('template', '')
        const textStart = position
        let chunk = ''
        let dynamic = false
        while (position < source.length) {
          const char = source[position++]
          if (char === '\\') { chunk += char + (source[position++] ?? ''); continue }
          if (char === template) break
          if (char === '$' && source[position] === '{') {
            dynamic = true
            position++
            emit('punct', '{')
            scan(true)
            emit('punct', '}')
          } else if (!dynamic) chunk += char
        }
        if (position > textStart) tokens[index].value = jsString(chunk)
        if (dynamic) emit('template', '')
      } else if (punct === '/') {
        const prior = tokens.at(-1)
        const mayStart = !prior || (prior.kind === 'word' ? afterExpression.test(prior.value)
          : prior.kind === 'punct' && /^[=(:,;\[!&|?{}+*%^~<>-]$/.test(prior.value))
        regex.lastIndex = start
        const match = mayStart && regex.exec(source)
        if (match) { position = regex.lastIndex; emit('regex', '') }
        else emit('punct', punct)
      } else if (punct) {
        if (punct === '{') braces++
        if (punct === '}') {
          if (!braces && interpolation) return
          braces--
        }
        emit('punct', punct)
      }
    }
  }
  scan(false)
  return tokens
}

function auditLifecycleMethods(tokens, path, error, warn) {
  const is = (i, value) => tokens[i]?.kind !== 'str' && tokens[i]?.kind !== 'template' && tokens[i]?.value === value
  const word = i => tokens[i]?.kind === 'word' ? tokens[i].value : null
  const property = i => is(i - 1, '.') && !is(i - 2, '.')
  const matchParens = openIndex => {
    if (!is(openIndex, '(')) return null
    let depth = 0
    for (let j = openIndex; j < tokens.length; j++) {
      if (is(j, '(')) depth++
      else if (is(j, ')') && --depth === 0) return { closeIndex: j, params: tokens.slice(openIndex + 1, j) }
    }
    return null
  }
  const findOpenParen = closeIndex => {
    let depth = 0
    for (let j = closeIndex; j >= 0; j--) {
      if (is(j, ')')) depth++
      else if (is(j, '(') && --depth === 0) return j
    }
    return -1
  }
  const firstBareParam = paramTokens => {
    if (!paramTokens.length || paramTokens[0]?.kind !== 'word') return null
    if (paramTokens.length === 1 || [',', '='].includes(paramTokens[1]?.value)) return paramTokens[0].value
    return null
  }
  for (let i = 0; i < tokens.length; i++) {
    const name = word(i)
    if ((name !== 'advance' && name !== 'update') || property(i)) continue
    let paramTokens = null, bodyStart = -1, hasBraces = false
    if (is(i + 1, '(')) {
      const prev = tokens[i - 1]
      const validShorthand = i === 0 || (prev?.kind !== 'str' && ['{', ',', ';', '}'].includes(prev?.value))
        || ['async', 'static'].includes(word(i - 1))
        || (is(i - 1, '*') && (i === 1 || ['{', ',', ';', '}', 'async', 'static'].includes(tokens[i - 2]?.value)))
      if (validShorthand) {
        const parsed = matchParens(i + 1)
        if (parsed && is(parsed.closeIndex + 1, '{')) {
          paramTokens = parsed.params
          bodyStart = parsed.closeIndex + 1
          hasBraces = true
        }
      }
    } else if (is(i + 1, ':') && i > 0 && (is(i - 1, '{') || is(i - 1, ',') || is(i - 1, ';'))) {
      let p = i + 2
      if (word(p) === 'async') p++
      if (word(p) === 'function') {
        p++
        if (is(p, '*')) p++
        if (tokens[p]?.kind === 'word') p++
        const parsed = matchParens(p)
        if (parsed && is(parsed.closeIndex + 1, '{')) {
          paramTokens = parsed.params
          bodyStart = parsed.closeIndex + 1
          hasBraces = true
        }
      } else if (is(p, '(')) {
        const parsed = matchParens(p)
        if (parsed && is(parsed.closeIndex + 1, '=') && is(parsed.closeIndex + 2, '>')) {
          paramTokens = parsed.params
          bodyStart = parsed.closeIndex + 3
          hasBraces = is(bodyStart, '{')
        }
      } else if (tokens[p]?.kind === 'word' && is(p + 1, '=') && is(p + 2, '>')) {
        paramTokens = [tokens[p]]
        bodyStart = p + 3
        hasBraces = is(bodyStart, '{')
      }
    }
    if (!paramTokens || bodyStart < 0 || bodyStart >= tokens.length) continue
    let bodyEnd = bodyStart
    let hasOwnReturn = !hasBraces
    if (hasBraces) {
      const scopeStack = ['outer']
      for (let j = bodyStart + 1; j < tokens.length; j++) {
        if (is(j, '{') && !is(j - 1, '.')) {
          if (is(j - 2, '=') && is(j - 1, '>')) scopeStack.push('fn')
          else if (is(j - 1, ')')) {
            const openIdx = findOpenParen(j - 1)
            const beforeOpen = openIdx > 0 && is(openIdx - 1, '*') ? openIdx - 2 : openIdx - 1
            const kw = word(beforeOpen)
            const controlBlock = ['if', 'while', 'for', 'with', 'switch', 'catch'].includes(kw)
              || (kw === 'await' && word(beforeOpen - 1) === 'for')
            scopeStack.push(controlBlock ? 'block' : 'fn')
          } else if (word(j - 1) === 'class' || word(j - 2) === 'class') scopeStack.push('fn')
          else scopeStack.push('block')
        } else if (is(j, '}')) {
          scopeStack.pop()
          if (!scopeStack.length) { bodyEnd = j; break }
        } else if (word(j) === 'return' && !property(j) && !scopeStack.includes('fn')) {
          hasOwnReturn = true
        }
      }
    } else {
      let dParen = 0, dBracket = 0, dBrace = 0
      for (let j = bodyStart; j < tokens.length; j++) {
        if (!dParen && !dBracket && !dBrace && (is(j, ',') || is(j, '}') || is(j, ';'))) { bodyEnd = j; break }
        if (is(j, '(')) dParen++
        else if (is(j, ')')) dParen--
        else if (is(j, '[')) dBracket++
        else if (is(j, ']')) dBracket--
        else if (is(j, '{')) dBrace++
        else if (is(j, '}')) dBrace--
        bodyEnd = j
      }
    }
    if (name === 'advance' && hasBraces && !hasOwnReturn) {
      error('script-advance-return', path + ': advance(frame) must return { lighting, placement } (e.g. return map.advance(frame)); omitting return causes a blank screen. Override update(frame) instead for animations.')
    }
    const bareParam = firstBareParam(paramTokens)
    if (bareParam && /^(?:dt|delta|deltaTime)$/i.test(bareParam)) {
      let readsDtProp = false
      for (let k = bodyStart; k <= bodyEnd; k++) {
        if (word(k) === bareParam && (
          (is(k + 1, '.') && word(k + 2) === 'dt')
          || (is(k + 1, '?') && is(k + 2, '.') && word(k + 3) === 'dt')
          || (is(k + 1, '[') && tokens[k + 2]?.kind === 'str' && tokens[k + 2]?.value === 'dt')
        )) {
          readsDtProp = true
          break
        }
      }
      if (!readsDtProp) {
        warn('script-frame-arg', path + ': ' + name + '(frame) receives an object { dt, ... }, not a bare number. Read frame.dt instead.')
      }
    }
  }
}

function auditPerformanceAndLighting(tokens, path, type, warn) {
  const is = (i, value) => tokens[i]?.kind !== 'str' && tokens[i]?.kind !== 'template' && tokens[i]?.value === value
  const word = i => tokens[i]?.kind === 'word' ? tokens[i].value : null
  const property = i => is(i - 1, '.') && !is(i - 2, '.')
  const isNewClass = (i, name) => word(i) === 'new' && !property(i) && (
    (word(i + 1) === name && is(i + 2, '('))
    || (word(i + 1) !== null && is(i + 2, '.') && word(i + 3) === name && is(i + 4, '('))
  )

  const matchBrace = openIndex => {
    let depth = 0
    for (let j = openIndex; j < tokens.length; j++) {
      if (is(j, '{')) depth++
      else if (is(j, '}') && --depth === 0) return j
    }
    return -1
  }

  const enclosingScopes = (idx, maxScopes = 2) => {
    const scopes = []
    let depth = 0
    for (let j = idx - 1; j >= 0 && scopes.length < maxScopes; j--) {
      if (is(j, '}')) depth++
      else if (is(j, '{')) {
        if (depth > 0) depth--
        else {
          const end = matchBrace(j)
          if (end > idx) scopes.push([j, end])
        }
      }
    }
    return scopes
  }

  const maxStructArraySize = (start, end) => {
    let best = 0
    for (let p = start; p <= end; p++) {
      if (!is(p, '[')) continue
      const prev = tokens[p - 1]
      if (prev && (prev.kind === 'word' || is(p - 1, ']') || is(p - 1, ')'))) continue
      let arrDepth = 0, parenDepth = 0, braceDepth = 0
      let structItems = 0
      let atElemStart = true
      for (let q = p; q <= end; q++) {
        if (is(q, '[')) {
          if (arrDepth === 1 && parenDepth === 0 && braceDepth === 0 && atElemStart) {
            structItems++
            atElemStart = false
          }
          arrDepth++
        } else if (is(q, ']')) {
          arrDepth--
          if (arrDepth === 0) break
          atElemStart = false
        } else if (is(q, '{')) {
          if (arrDepth === 1 && parenDepth === 0 && braceDepth === 0 && atElemStart) {
            structItems++
            atElemStart = false
          }
          braceDepth++
        } else if (is(q, '}')) {
          braceDepth--
          atElemStart = false
        } else if (is(q, '(')) {
          parenDepth++
          atElemStart = false
        } else if (is(q, ')')) {
          parenDepth--
          atElemStart = false
        } else if (arrDepth === 1 && parenDepth === 0 && braceDepth === 0 && is(q, ',')) {
          atElemStart = true
        } else if (arrDepth === 1 && parenDepth === 0 && braceDepth === 0) {
          atElemStart = false
        }
      }
      if (structItems > best) best = structItems
    }
    return best
  }

  let hasReflector = false
  let hasOnBeforeRender = false
  let directPointLights = 0
  let maxArrayLightCount = 0
  let callsMountDeclarative = false
  let addsGlobalLight = false
  let overridesLighting = false

  for (let i = 0; i < tokens.length; i++) {
    if (isNewClass(i, 'Reflector')) hasReflector = true
    if (word(i) === 'onBeforeRender') hasOnBeforeRender = true
    if (isNewClass(i, 'PointLight')) {
      directPointLights++
      for (const [scopeStart, scopeEnd] of enclosingScopes(i, 2)) {
        const count = maxStructArraySize(scopeStart + 1, scopeEnd - 1)
        if (count > maxArrayLightCount) maxArrayLightCount = count
      }
    }
    if (type === 'world') {
      if (word(i) === 'mountDeclarativeWorldMap' && !property(i) && is(i + 1, '(')) callsMountDeclarative = true
      if (isNewClass(i, 'HemisphereLight') || isNewClass(i, 'AmbientLight') || isNewClass(i, 'DirectionalLight')) {
        addsGlobalLight = true
      }
      if (word(i) === 'lighting' && (
        is(i + 1, ':')
        || is(i + 1, '=')
        || ((is(i - 1, '{') || is(i - 1, ',')) && (is(i + 1, ',') || is(i + 1, '}')))
      )) {
        overridesLighting = true
      }
    }
  }

  if (hasReflector && !hasOnBeforeRender) {
    warn('script-reflector-unthrottled', path + ': planar Reflector adds a full extra scene render pass every frame without onBeforeRender control. If the scene is heavy, you can cache stationary frames or throttle mirror.onBeforeRender; ignore if real-time full-rate reflection runs smoothly for your scene.')
  }
  const pointLightCount = Math.max(directPointLights, maxArrayLightCount)
  if (pointLightCount >= 6) {
    warn('script-point-lights', path + ': ~' + pointLightCount + ' dynamic PointLights detected (each adds per-fragment shading cost). If frame rate is tight, emissive materials or baked lighting can offload decorative lights; ignore if intentional and smooth.')
  }
  if (type === 'world' && callsMountDeclarative && addsGlobalLight && !overridesLighting) {
    warn('script-double-lighting', path + ': mountDeclarativeWorldMap already mounts host sun/hemisphere/bounce lights, while this script also adds HemisphereLight/AmbientLight/DirectionalLight without overriding lighting. Both sets will stack; pass { ...params, lighting } (or zero host sunI/hemiI/bounceI) if you want full control over global lighting, or ignore if stacking is intentional.')
  }
}

function auditScript(source, path, type, files, error, warn) {
  const exports = new Set()
  const reExports = []
  const tokens = scriptTokens(source)
  const is = (i, value) => tokens[i]?.kind !== 'str' && tokens[i]?.kind !== 'template' && tokens[i]?.value === value
  const word = i => tokens[i]?.kind === 'word' ? tokens[i].value : null
  const external = /^https?:\/\//i
  const property = i => is(i - 1, '.') && !is(i - 2, '.')
  const fail = (code, message) => error(code, path + ': ' + message)
  function auditImport(specifier) {
    if (specifier === 'three' || addons.has(specifier) || (type === 'world' && specifier === 'world-sdk')
      || (type === 'scene' && ['scene-sdk', '/js/scenes/generic-scene-adapter.js'].includes(specifier))) return null
    if (/^\.\.?\//.test(specifier) && !/[\\:%?#\x00-\x20]/.test(specifier)
      && !specifier.split('/').some(part => part.startsWith('.') && part !== '.' && part !== '..')) {
      const target = posix.normalize(posix.join(posix.dirname(path), specifier))
      if (safePath(target) && moduleFile.test(target) && files.has(target)) return target
      fail('script-import', 'Relative module is missing or outside the pack: ' + specifier)
      return null
    }
    fail('script-import', 'Import is outside the Coopanion module allowlist: ' + specifier)
    return null
  }
  let depth = 0
  for (let i = 0; i < tokens.length; i++) {
    if (is(i, '{')) depth++
    if (is(i, '}')) depth--
    const value = word(i)
    if (!value) continue
    if ((value === 'eval' && (is(i + 1, '(') || (is(i + 1, '?') && is(i + 2, '.'))))
      || (value === 'new' && is(i + 1, 'Function'))
      || (value === 'WebAssembly' && ((is(i + 1, '.') && is(i + 2, 'instantiate'))
        || (is(i + 1, '[') && tokens[i + 2]?.value === 'instantiate')))
      || (value === 'createObjectURL' && is(i + 1, '('))
      || (is(i - 1, 'new') && ['Worker', 'SharedWorker'].includes(value) && is(i + 1, '(')
        && /^blob:/i.test(tokens[i + 2]?.value ?? ''))) {
      fail('script-csp', 'Forbidden CSP operation: ' + (value === 'new' ? 'new Function' : value))
    }
    if (value === 'fetch' && is(i + 1, '(')) {
      const first = is(i + 2, 'new') && is(i + 3, 'URL') && is(i + 4, '(') ? i + 5 : i + 2
      if (external.test(tokens[first]?.value ?? '')) fail('script-csp', 'External fetch URLs are not supported.')
    }
    if (value === 'import' && !property(i)) {
      if (is(i + 1, '(')) {
        // Object and class methods named "import" are not import expressions.
        let end = i + 2, parens = 1
        for (; end < tokens.length && parens > 0; end++) {
          if (is(end, '(')) parens++
          if (is(end, ')')) parens--
        }
        if (is(end, '{') && (is(i - 1, '{') || is(i - 1, ',') || is(i - 1, ';'))
          && tokens[i + 2]?.kind !== 'str') continue
        if (tokens[i + 2]?.kind !== 'str' || (!is(i + 3, ')') && !is(i + 3, ','))) {
          fail('script-csp', 'Dynamic import() must use a literal string.')
        } else auditImport(tokens[i + 2].value)
      } else if (!depth && !is(i + 1, '.')) {
        let j = i + 1
        while (j < tokens.length && tokens[j].kind !== 'str' && !is(j, ';')) j++
        if (tokens[j]?.kind === 'str') auditImport(tokens[j].value)
      }
    }
    if (value !== 'export' || depth || property(i)) continue
    const next = word(i + 1)
    if (next === 'default') exports.add(next)
    else if (next === 'async' || next === 'function' || next === 'class') {
      let j = i + (next === 'async' ? 3 : 2)
      if (is(j, '*')) j++
      if (word(j)) exports.add(word(j))
    } else if (['const', 'let', 'var'].includes(next)) {
      let nested = 0
      for (let j = i + 2; j < tokens.length; j++) {
        if (!nested && (is(j, ';') || is(j, 'export') || is(j, 'import'))) break
        if (!nested && (j === i + 2 || is(j - 1, ',')) && word(j)) exports.add(word(j))
        if (['{', '(', '['].some(mark => is(j, mark))) nested++
        if (['}', ')', ']'].some(mark => is(j, mark))) nested--
      }
    } else if (is(i + 1, '{')) {
      let j = i + 2
      while (j < tokens.length && !is(j, '}')) {
        const exported = is(j + 1, 'as') ? tokens[j + 2] : tokens[j]
        if (exported) exports.add(exported.value)
        while (j < tokens.length && !is(j, ',') && !is(j, '}')) j++
        if (is(j, ',')) j++
      }
      if (is(j + 1, 'from') && tokens[j + 2]?.kind === 'str') auditImport(tokens[j + 2].value)
    } else if (is(i + 1, '*')) {
      let j = i + 2
      if (is(j, 'as')) {
        exports.add(tokens[j + 1]?.value)
        j += 2
      }
      if (is(j, 'from') && tokens[j + 1]?.kind === 'str') {
        const target = auditImport(tokens[j + 1].value)
        if (target && j === i + 2) reExports.push(target)
      }
    }
  }
  auditLifecycleMethods(tokens, path, error, warn)
  auditPerformanceAndLighting(tokens, path, type, warn)
  return { exports, reExports }
}

function checkScripts(manifest, files, type, error, warn) {
  const render = manifest.render
  const adapter = render?.adapter
  if (render !== undefined && (!object(render) || Object.keys(render).some(key => key !== 'adapter'))) {
    error('render', 'render may only declare adapter. render.trusted is reserved for the installer.')
  }
  const scripts = [...files.keys()].filter(path => moduleFile.test(path))
  const validAdapter = safePath(adapter) && adapterPath.test(adapter) && files.has(adapter)
  if ((scripts.length || (adapter !== undefined && (type === 'scene' || adapter !== ''))) && !validAdapter) {
    error('script-entry', 'render.adapter must reference an existing pack .js or .mjs entry when scripts are present.')
  }
  const results = new Map()
  for (const path of scripts) {
    const file = files.get(path).file
    const source = readFileSync(file, 'utf8')
    const env = { ...process.env, NODE_OPTIONS: '' }
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', env })
    const moduleCheck = check.status === 0 && /\.js$/i.test(path)
      ? spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8', env }) : check
    if (moduleCheck.status !== 0) {
      const reason = moduleCheck.stderr?.match(/SyntaxError: [^\r\n]+/)?.[0] ?? moduleCheck.error?.message
      error('script-syntax', path + ': ' + (reason ?? 'Node could not check JavaScript syntax.'))
      continue
    }
    results.set(path, auditScript(source, path, type, files, error, warn))
  }
  if (!validAdapter || !results.has(adapter)) return Boolean(validAdapter)
  const entryNames = type === 'scene' ? ['mount'] : ['mountWorldMap', 'default']
  const pending = [[adapter, true]]
  const seen = new Set()
  while (pending.length) {
    const [path, entry] = pending.pop()
    if (seen.has(path)) continue
    seen.add(path)
    const result = results.get(path)
    if (!result) continue
    if (entryNames.some(name => (entry || name !== 'default') && result.exports.has(name))) return true
    for (const target of result.reExports) pending.push([target, false])
  }
  error('script-export', adapter + ' must export ' + entryNames.join(' or ') + '.')
  return true
}

// Node >=22.2 provides zlib.crc32. Keep the kit usable on Node 22.0/22.1 too.
function fallbackCrc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function packZip(files, id, output) {
  const fullPath = resolve(output)
  const locals = [], central = []
  let offset = 0, centralBytes = 0
  for (const [file, entry] of files) {
    const path = Buffer.from(id + '/' + file)
    if (path.length > 0xffff) throw new Error('ZIP path is too long: ' + file)
    const raw = readFileSync(entry.file)
    if (raw.length !== entry.size) throw new Error('File size changed during validation: ' + file)
    const payload = zlib.deflateRawSync(raw)
    const crc = (zlib.crc32 ?? fallbackCrc32)(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(path.length, 26)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50, 0)
    directory.writeUInt16LE(20, 4)
    local.copy(directory, 6, 4)
    directory.writeUInt32LE(offset, 42)
    offset += local.length + path.length + payload.length
    centralBytes += directory.length + path.length
    if (offset + centralBytes + 22 > 40 * MiB) throw new Error('ZIP exceeds 40 MiB.')
    locals.push(local, path, payload)
    central.push(directory, path)
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(centralBytes, 12)
  end.writeUInt32LE(offset, 16)
  const bytes = Buffer.concat([...locals, ...central, end])
  const temp = join(dirname(fullPath), '.' + basename(fullPath) + '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(temp, bytes, { flag: 'wx' })
    renameSync(temp, fullPath)
  } finally {
    rmSync(temp, { force: true })
  }
  return { path: fullPath, bytes: bytes.length, files: files.size, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function cli(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') options.json = true
    else if (arg === '--strict') options.strict = true
    else if (arg === '--type' || arg === '--pack') {
      const value = argv[++i]
      const flag = arg.slice(2)
      if (!value || value.startsWith('--') || options[flag]) throw new Error('Expected one value for ' + arg + '.')
      options[flag] = value
    } else if (arg.startsWith('-') || options.root) throw new Error('Unexpected argument: ' + arg)
    else options.root = resolve(arg)
  }
  if (!options.root || (options.type && !['scene', 'world'].includes(options.type))) throw new Error(usage)
  return options
}

function run(argv) {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) { console.log(usage); return }
  const report = { valid: false, type: null, id: null, errors: [], warnings: [] }
  const error = (code, message) => report.errors.push({ code, message })
  const warn = (code, message) => report.warnings.push({ code, message })
  let options
  try {
    options = cli(argv)
    const priorZip = /\.zip$/i.test(options.pack ?? '') ? resolve(options.pack) : null
    const files = scanFiles(options.root, priorZip, error)
    const scene = files.has('scene.json'), world = files.has('world.json')
    if (scene && world) throw new Error('A pack directory must contain only one root manifest. Separate scene.json and world.json into different packs.')
    const type = options.type ?? (scene ? 'scene' : world ? 'world' : null)
    if (!type || !files.has(type + '.json')) throw new Error('Pack root needs ' + (type ? type + '.json' : 'scene.json or world.json') + '.')
    report.type = type
    const manifest = json(readFileSync(files.get(type + '.json').file))
    if (!object(manifest)) throw new Error('Manifest must be a JSON object.')
    report.id = typeof manifest.id === 'string' ? manifest.id : null
    if (manifest.schemaVersion !== 1) error('schema-version', 'schemaVersion must equal 1.')
    const idPattern = type === 'scene' ? /^[a-z0-9][a-z0-9-]{0,31}$/ : /^[a-z0-9][a-z0-9_-]{0,31}$/i
    if (!safePath(report.id) || !idPattern.test(report.id) || (type === 'world'
      && (report.id.toLowerCase() === 'meridian' || unsafeKey.test(report.id)))) error('id', 'Invalid or reserved pack id.')
    for (const path of files.keys()) {
      if (options.pack && files.get(path).file === resolve(options.pack)) error('zip', 'ZIP output would overwrite a pack source file.')
      if (type === 'world' && !worldExtensions.has(extname(path).toLowerCase())) {
        error('file-type', 'Unsupported World Pack file type: ' + path)
      }
      if (path !== type + '.json' && /(?:^|\/)(?:scene|world)\.json$/i.test(path)) {
        error('nested-manifest', 'Unexpected nested or differently cased manifest: ' + path)
      }
    }
    if (type === 'scene') checkScene(manifest, error, warn)
    else checkWorld(manifest, error, warn)
    const scripted = checkScripts(manifest, files, type, error, warn)
    checkAssets(manifest, type, files, scripted, error, warn)
    if (options.strict && report.warnings.length) error('strict', 'Resolve all warnings to pass --strict.')
    if (options.pack && !report.errors.length) {
      try { report.zip = packZip(files, manifest.id, options.pack) }
      catch (err) { error('zip', formatError(err)) }
    }
  } catch (err) {
    error(options ? 'pack' : 'usage', formatError(err))
  }
  report.valid = report.errors.length === 0
  if (options?.json || argv.includes('--json')) console.log(JSON.stringify(report, null, 2))
  else {
    for (const item of report.errors) console.error('ERROR [' + item.code + '] ' + item.message)
    for (const item of report.warnings) console.warn('WARN  [' + item.code + '] ' + item.message)
    console.log((report.id ?? 'Pack') + ' · ' + report.errors.length + ' errors, ' + report.warnings.length + ' warnings')
    if (report.zip) {
      const { path, bytes, files, sha256 } = report.zip
      console.log(path + ' · ' + bytes + ' bytes · ' + files + ' files\nSHA-256 ' + sha256)
    }
  }
  if (!report.valid) process.exitCode = 1
}

run(process.argv.slice(2))
