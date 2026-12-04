import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const templates = new URL('../creator-kit/templates/', import.meta.url)
const faces = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
]

function cube() {
  const positions = [], normals = [], indices = []
  for (const [n, u, v] of faces) {
    const offset = positions.length / 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(...n.map((value, i) => (value + a * u[i] + b * v[i]) / 2))
      normals.push(...n)
    }
    indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3)
  }
  const bin = Buffer.alloc((positions.length + normals.length) * 4 + indices.length * 2)
  positions.forEach((v, i) => bin.writeFloatLE(v, i * 4))
  normals.forEach((v, i) => bin.writeFloatLE(v, (positions.length + i) * 4))
  indices.forEach((v, i) => bin.writeUInt16LE(v, (positions.length + normals.length) * 4 + i * 2))
  const bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: positions.length * 4, target: 34962 },
    { buffer: 0, byteOffset: positions.length * 4, byteLength: normals.length * 4, target: 34962 },
    { buffer: 0, byteOffset: (positions.length + normals.length) * 4, byteLength: indices.length * 2, target: 34963 },
  ]
  const accessors = [
    { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
    { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR', min: [0], max: [23] },
  ]
  return { bin, bufferViews, accessors }
}

function linearColor(hex) {
  return hex.match(/../g).map(channel => {
    const s = parseInt(channel, 16) / 255
    return Math.round((s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * 10000) / 10000
  })
}

function makeGlb(title, palette, layout) {
  const { bin, bufferViews, accessors } = cube()
  const materials = Object.entries(palette).map(([name, [hex, alpha = 1, glow]]) => ({
    name,
    pbrMetallicRoughness: { baseColorFactor: [...linearColor(hex), alpha], metallicFactor: 0, roughnessFactor: 0.88 },
    ...(alpha < 1 ? { alphaMode: 'BLEND', doubleSided: true } : {}),
    ...(glow ? { emissiveFactor: linearColor(glow) } : {}),
  }))
  const paletteIndex = new Map(materials.map(({ name }, i) => [name, i]))
  const meshes = materials.map(({ name }, material) => ({
    name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material }],
  }))
  const nodes = []
  const precision = value => Math.round(value * 10000) / 10000
  layout((name, material, min, max) => nodes.push({
    name,
    mesh: paletteIndex.get(material),
    translation: min.map((v, i) => precision((v + max[i]) / 2)),
    scale: min.map((v, i) => precision(max[i] - v)),
  }))
  const asset = {
    asset: { version: '2.0', generator: "Rain's World Creator Kit" },
    scene: 0, scenes: [{ name: title, nodes: nodes.map((_, i) => i) }],
    nodes, meshes, materials, accessors, bufferViews, buffers: [{ byteLength: bin.length }],
  }
  const raw = Buffer.from(JSON.stringify(asset))
  const data = Buffer.alloc(Math.ceil(raw.length / 4) * 4, 0x20)
  raw.copy(data)
  const header = Buffer.alloc(20)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + data.length + bin.length, 8)
  header.writeUInt32LE(data.length, 12)
  header.writeUInt32LE(0x4e4f534a, 16)
  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(bin.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, data, binHeader, bin])
}

const study = makeGlb('Cozy Study', {
  limestone: ['b5a388'], oak_floor: ['b3885c'], plaster: ['e5cca3'],
  walnut: ['73462f'], cedar: ['a16946'], roof_tile: ['53746a'],
  windowglass: ['8bc5bb', 0.35], rug_wool: ['a95039'], rug_border: ['dbb066'],
  olive_book: ['65744e'], rust_book: ['ad522c'], blue_book: ['527e83'], paper: ['eee0c4'],
}, box => {
  box('base_plinth', 'limestone', [-3.39, -0.08, -2.75], [3.39, -0.03, 2.7])
  box('indoor_floor', 'oak_floor', [-3.28, -0.045, -2.68], [3.28, 0, 2.06])
  box('entry_terrace_slab', 'limestone', [-3.28, -0.045, 2.06], [3.28, 0, 2.7])
  box('back_wall', 'plaster', [-3.12, 0, -2.64], [3.12, 3, -2.48])
  box('entry_wall_left', 'plaster', [-3.12, 0, 1.9], [-0.8, 3, 2.06])
  box('entry_wall_right', 'plaster', [0.8, 0, 1.9], [3.12, 3, 2.06])
  box('entry_lintel', 'walnut', [-0.8, 2.4, 1.9], [0.8, 3, 2.06])
  for (const [side, x, x2] of [['west', -3.28, -3.12], ['east', 3.12, 3.28]]) {
    box(side + '_wall_back', 'plaster', [x, 0, -2.64], [x2, 3, -1.58])
    box(side + '_wall_front', 'plaster', [x, 0, 0.14], [x2, 3, 2.06])
    box(side + '_window_sill', 'cedar', [x, 0, -1.58], [x2, 0.98, 0.14])
    box(side + '_window_header', 'plaster', [x, 2.35, -1.58], [x2, 3, 0.14])
    box(side + '_windowglass', 'windowglass', [x + 0.07, 0.98, -1.58], [x + 0.085, 2.35, 0.14])
    box(side + '_window_mullion', 'walnut', [x + 0.035, 0.98, -0.77], [x + 0.13, 2.35, -0.70])
  }
  box('roof_cap', 'roof_tile', [-3.48, 3, -2.84], [3.48, 3.2, 2.29])
  for (const z of [-1.91, -0.29, 1.28]) {
    box('ceiling_beam_' + z, 'walnut', [-3.12, 2.76, z], [3.12, 2.98, z + 0.16])
  }
  box('warm_rug', 'rug_wool', [-0.71, 0, -1.39], [1.17, 0.025, 0.65])
  for (const x of [-0.79, 1.17]) {
    box('rug_inlay_' + x, 'rug_border', [x, 0, -1.39], [x + 0.08, 0.025, 0.65])
  }
  box('desk_top', 'cedar', [-2.15, 0.74, -1.48], [-0.58, 0.83, -0.82])
  for (const x of [-2.1, -0.72]) for (const z of [-1.43, -0.95]) {
    box('desk_leg_' + x + '_' + z, 'walnut', [x, 0, z], [x + 0.09, 0.74, z + 0.09])
  }
  box('chair_seat', 'cedar', [-1.37, 0.39, -0.62], [-0.86, 0.45, -0.18])
  box('chair_back', 'walnut', [-1.37, 0.45, -0.24], [-0.86, 0.96, -0.18])
  for (const x of [-1.34, -0.94]) for (const z of [-0.59, -0.27]) {
    box('chair_leg_' + x + '_' + z, 'walnut', [x, 0, z], [x + 0.06, 0.39, z + 0.06])
  }
  box('reading_settee_base', 'walnut', [1.34, 0, -1.38], [2.66, 0.35, -0.25])
  box('reading_settee_cushion', 'olive_book', [1.34, 0.35, -1.38], [2.66, 0.44, -0.25])
  box('reading_settee_back', 'cedar', [2.53, 0.44, -1.38], [2.66, 0.92, -0.25])
  box('desk_open_book', 'paper', [-1.46, 0.83, -1.14], [-1.08, 0.86, -0.9])
  for (const x of [1.07, 2.43]) {
    box('bookcase_side_' + x, 'walnut', [x, 0, -2.46], [x + 0.09, 2.23, -2.10])
  }
  for (const y of [0.05, 0.57, 1.09, 1.61, 2.15]) {
    box('bookcase_shelf_' + y, 'cedar', [1.16, y, -2.46], [2.43, y + 0.08, -2.10])
    if (y < 2) for (const [i, mat] of ['olive_book', 'rust_book', 'blue_book', 'paper'].entries()) {
      const x = 1.23 + i * 0.23 + (y % 0.17)
      box('book_' + y + '_' + i, mat, [x, y + 0.08, -2.38], [x + 0.13 + i * 0.012, y + 0.33 + (i % 2) * 0.1, -2.16])
    }
  }
})

const street = makeGlb('Lantern Lane', {
  clay: ['8c6d53'], stone_road: ['b3a290'], sidewalk_slab: ['c6b398'],
  plaza_slab: ['aeb1a2'], plot_slab: ['a68b70'], cobble_edge: ['938477'],
  lantern_iron: ['4a5148'], lantern_copper: ['9e653f'],
  lantern_glass: ['fbc17c', 1, 'f9a84d'],
}, box => {
  box('island_earth_slab', 'clay', [-16, -0.4, -10], [16, -0.03, 12])
  box('street_road', 'stone_road', [-13.5, -0.08, 3.9], [13.5, 0, 8.5])
  box('north_sidewalk_slab', 'sidewalk_slab', [-13.5, -0.08, 2], [13.5, 0, 3.9])
  box('south_sidewalk_slab', 'sidewalk_slab', [-13.5, -0.08, 8.5], [13.5, 0, 9.65])
  box('welcome_plaza', 'plaza_slab', [-2.8, -0.08, -3.5], [2.8, 0, 2])
  for (const [id, x] of [['P01', -7], ['P02', 7]]) {
    box('building_pad_' + id, 'plot_slab', [x - 4, -0.08, -6], [x + 4, 0, 2])
    for (const [index, z] of [-5.8, -3.3, -0.8, 1.7].entries()) {
      box(id + '_edge_w_' + index, 'cobble_edge', [x - 4, 0.001, z], [x - 3.82, 0.036, z + 0.16])
      box(id + '_edge_e_' + index, 'cobble_edge', [x + 3.82, 0.001, z], [x + 4, 0.036, z + 0.16])
    }
  }
  for (const [i, [x, z]] of [[-10.9, 3.25], [-3.05, 3.25], [3.05, 3.25], [10.9, 3.25]].entries()) {
    box('lantern_post_' + (i + 1), 'lantern_iron', [x - 0.06, 0, z - 0.06], [x + 0.06, 2.25, z + 0.06])
    box('lantern_foot_' + (i + 1), 'lantern_iron', [x - 0.16, 0, z - 0.16], [x + 0.16, 0.14, z + 0.16])
    box('lantern_glow_' + (i + 1), 'lantern_glass', [x - 0.16, 2.25, z - 0.16], [x + 0.16, 2.57, z + 0.16])
    box('lantern_cap_' + (i + 1), 'lantern_copper', [x - 0.23, 2.57, z - 0.23], [x + 0.23, 2.65, z + 0.23])
  }
})

writeFileSync(fileURLToPath(new URL('minimal-scene/room.glb', templates)), study)
writeFileSync(fileURLToPath(new URL('minimal-world/street.glb', templates)), street)
