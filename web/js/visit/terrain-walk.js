import * as THREE from 'three';

const EFFECT = /(?:ocean|seabed|underwater|skydome|skybox|(?:^|_)sky(?:_|$)|cloud|waterfall|watercascade|onsenwater|oasiswater|oasiscanal|(?:^|_)water(?:_|$)|^fx|holo|hover|pickvol|^fog|(?:lantern|window|ember|warm|warmcore|botanical)glow)/i;
const DECORATION = /(?:foliage|bougainvillea|palmfrond|conservatoryglass|gearcaseglass|glasscurtain|glassarchwindow|windowglass|aegeansail|bazaar(?:crimson|saffron)|banner|lampwarm|cablecar|(?:^|[_. -])(?:leaf|leaves|vine|vines|canopy|glass|awning|flag|cloth|sail|lamp|lantern|rope|cable|chain|bench)\d*(?:$|[_. -]))/i;
const CELL = 6;
const EPSILON = 1e-6;
const GROUND = 0, CEILING = 1, WALL = 2;
const TRIANGLES_PER_LEAF = 16;
export const HEAD_HEIGHT = 1.74;
export const STEP_HEIGHT = 0.48;
const RADIUS = 0.19;
const DIAGONAL = Math.SQRT1_2 * RADIUS;
const FOOT_RING = [
  [RADIUS, 0], [-RADIUS, 0], [0, RADIUS], [0, -RADIUS],
  [DIAGONAL, DIAGONAL], [DIAGONAL, -DIAGONAL], [-DIAGONAL, DIAGONAL], [-DIAGONAL, -DIAGONAL],
];
const HEAD_OFFSETS = [[0.08, 0], [-0.08, 0], [0, 0.08], [0, -0.08]];
const TOE_HEIGHT = 0.06;
const WALL_TOP = HEAD_HEIGHT - 0.02;
const WALL_HEIGHTS = [0.55, 0.95, 1.35, 1.57, WALL_TOP, TOE_HEIGHT, 0.31];
const SHOULDERS = [0, -0.17, 0.17].map(offset => ({
  offset, reach: Math.sqrt(RADIUS * RADIUS - offset * offset),
}));
const cell = value => Math.floor(value / CELL);

function solid(material) {
  return material && material.visible && material.colorWrite && material.opacity > 0.1;
}

function rangesFor(geometry, materials) {
  const { index, drawRange, attributes: { position } } = geometry;
  const end = Math.min(drawRange.start + drawRange.count, index?.count ?? position.count);
  const groups = Array.isArray(materials) ? geometry.groups : [
    { start: 0, count: end, materialIndex: 0 },
  ];
  const materialsByGroup = Array.isArray(materials) ? materials : [materials];
  const ranges = [];
  for (const group of groups) {
    const material = materialsByGroup[group.materialIndex];
    if (!solid(material) || material.isShaderMaterial || EFFECT.test(material.name) || DECORATION.test(material.name)
      || material.alphaTest > 0 || (material.transparent
        && (material.userData.baseOpacity ?? material.userData.baseOp ?? material.opacity) < 0.7)) continue;
    const start = Math.max(drawRange.start, group.start);
    const stop = Math.min(end, group.start + group.count) - 2;
    if (start < stop) ranges.push({ start, stop, material });
  }
  return ranges;
}

function indexTrianglesInRange(position, index, start, stop) {
  const count = Math.ceil((stop - start) / 3);
  const order = new Uint32Array(count);
  const bounds = new Float64Array(count * 6);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let triangle = 0; triangle < count; triangle++) {
    const i = start + triangle * 3, offset = triangle * 6;
    order[triangle] = triangle;
    a.fromBufferAttribute(position, index ? index.getX(i) : i);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
    bounds[offset] = Math.min(a.x, b.x, c.x);
    bounds[offset + 1] = Math.min(a.y, b.y, c.y);
    bounds[offset + 2] = Math.min(a.z, b.z, c.z);
    bounds[offset + 3] = Math.max(a.x, b.x, c.x);
    bounds[offset + 4] = Math.max(a.y, b.y, c.y);
    bounds[offset + 5] = Math.max(a.z, b.z, c.z);
  }

  function build(from, to) {
    const box = new THREE.Box3();
    for (let i = from; i < to; i++) {
      const offset = order[i] * 6;
      box.min.min(a.fromArray(bounds, offset));
      box.max.max(a.fromArray(bounds, offset + 3));
    }
    if (to - from <= TRIANGLES_PER_LEAF) return { box: box.expandByScalar(EPSILON), from, to };
    const { x, y, z } = box.getSize(a);
    const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    const split = box.min.getComponent(axis) + box.max.getComponent(axis);
    let left = from, right = to - 1;
    while (left <= right) {
      const offset = order[left] * 6 + axis;
      if (bounds[offset] + bounds[offset + 3] < split) {
        left++;
      } else {
        const swap = order[left];
        order[left] = order[right];
        order[right--] = swap;
      }
    }
    // Bound tree depth when long triangles cluster on one side of the split.
    if (left - from < (to - from) / 8 || to - left < (to - from) / 8) left = (from + to) >> 1;
    return { box: box.expandByScalar(EPSILON), left: build(from, left), right: build(left, to) };
  }
  return { root: build(0, count), order };
}

export function createTerrainWalk(root, waterY = -Infinity, { indexTriangles = false } = {}) {
  const cells = new Map(), wide = [], nearby = [];
  const collisionIndices = new WeakMap();
  const instanceTransform = new THREE.Matrix4();
  let sweep = 0;

  function addCollider(source, ranges, transform) {
    const { geometry } = source;
    const box = geometry.boundingBox.clone().applyMatrix4(transform).expandByScalar(EPSILON);
    if (box.isEmpty() || box.max.y <= waterY + 0.015 || transform.determinant() === 0) return;
    const inverse = new THREE.Matrix4().copy(transform).invert();
    const record = {
      source, box, ranges, inverse, inverseLinear: new THREE.Matrix3().setFromMatrix4(inverse),
      normalMatrix: new THREE.Matrix3().getNormalMatrix(transform), sweep: 0,
    };
    const x0 = cell(box.min.x), x1 = cell(box.max.x), z0 = cell(box.min.z), z1 = cell(box.max.z);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 180) {
      wide.push(record);
      return;
    }
    for (let x = x0; x <= x1; x++) {
      let row = cells.get(x);
      if (!row) cells.set(x, row = new Map());
      for (let z = z0; z <= z1; z++) {
        let column = row.get(z);
        if (!column) row.set(z, column = []);
        column.push(record);
      }
    }
  }

  const excluded = new WeakSet();
  root.updateWorldMatrix(true, true);
  root.traverseVisible(mesh => {
    if (mesh.userData.visitorNonSolid || excluded.has(mesh.parent)) {
      excluded.add(mesh);
      return;
    }
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.userData.isPickVolume || mesh.parent?.userData.isPlaceholder
      || !mesh.geometry.attributes.position || EFFECT.test(mesh.name) || DECORATION.test(mesh.name)) return;
    const { geometry } = mesh;
    const ranges = rangesFor(geometry, mesh.material);
    if (!ranges.length) return;
    geometry.boundingBox ?? geometry.computeBoundingBox();
    if (indexTriangles && !mesh.morphTargetInfluences) {
      let cached = collisionIndices.get(geometry);
      if (!cached) collisionIndices.set(geometry, cached = new Map());
      const { index, attributes: { position } } = geometry;
      for (const range of ranges) {
        if (range.stop - range.start < 3 * TRIANGLES_PER_LEAF) continue;
        const key = range.start + ',' + range.stop;
        if (!cached.has(key)) cached.set(key, indexTrianglesInRange(position, index, range.start, range.stop));
        range.tree = cached.get(key);
        range.attributesVersion = [position.version ?? position.data?.version, index?.version];
      }
    }
    if (!mesh.isInstancedMesh) {
      addCollider(mesh, ranges, mesh.matrixWorld);
      return;
    }
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instanceTransform);
      addCollider(mesh, ranges, instanceTransform.premultiply(mesh.matrixWorld));
    }
  });

  function isVisible(source) {
    for (let obj = source; obj; obj = obj.parent) {
      if (!obj.visible) return false;
      if (obj === root) return true;
    }
    return false;
  }

  const ray = new THREE.Ray(), localRay = new THREE.Ray();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const intersection = new THREE.Vector3(), normal = new THREE.Vector3(), edge = new THREE.Vector3();
  let kind, limit, distance, normalX, normalZ, localScale;

  function testTriangle(i, index, source, normalMatrix, side) {
    source.getVertexPosition(index ? index.getX(i) : i, a);
    source.getVertexPosition(index ? index.getX(i + 1) : i + 1, b);
    source.getVertexPosition(index ? index.getX(i + 2) : i + 2, c);
    const hit = side === THREE.BackSide
      ? localRay.intersectTriangle(c, b, a, true, intersection)
      : localRay.intersectTriangle(a, b, c, side !== THREE.DoubleSide, intersection);
    if (!hit) return;
    const depth = edge.subVectors(intersection, localRay.origin).dot(localRay.direction) / localScale;
    if (depth > limit + EPSILON || depth >= distance) return;
    normal.subVectors(b, a).cross(edge.subVectors(c, a)).applyNormalMatrix(normalMatrix);
    // Keep floor and underside winding. For wall contacts, point out of the
    // side the cast approached so either side of a double-sided wall can slide.
    if (side === THREE.BackSide) normal.negate();
    if (kind === WALL && side === THREE.DoubleSide && normal.dot(ray.direction) > 0) normal.negate();
    if (kind === GROUND && normal.y <= 0.52) return;
    if (kind === CEILING && normal.y >= -0.35) return;
    if (kind === WALL && (Math.abs(normal.y) > 0.52 || normal.dot(ray.direction) >= -0.24)) return;
    distance = depth;
    normalX = normal.x;
    normalZ = normal.z;
  }

  function traceTree(node, order, start, index, source, normalMatrix, side) {
    if (!node.box.containsPoint(localRay.origin)
      && (!localRay.intersectBox(node.box, intersection)
      || intersection.distanceToSquared(localRay.origin) > ((Math.min(limit, distance) + EPSILON) * localScale) ** 2)) return;
    if (node.from !== undefined) {
      for (let i = node.from; i < node.to; i++) {
        testTriangle(start + order[i] * 3, index, source, normalMatrix, side);
      }
    } else {
      traceTree(node.left, order, start, index, source, normalMatrix, side);
      traceTree(node.right, order, start, index, source, normalMatrix, side);
    }
  }

  function traceCollider({ source, inverse, inverseLinear, normalMatrix, ranges }) {
    const { index, attributes: { position } } = source.geometry;
    localRay.origin.copy(ray.origin).applyMatrix4(inverse);
    localRay.direction.copy(ray.direction).applyMatrix3(inverseLinear);
    localScale = localRay.direction.length();
    localRay.direction.divideScalar(localScale);
    for (const { start, stop, material, tree, attributesVersion } of ranges) {
      if (!solid(material)) continue;
      const { side } = material;
      if (tree && (position.version ?? position.data?.version) === attributesVersion[0] && index?.version === attributesVersion[1]) {
        traceTree(tree.root, tree.order, start, index, source, normalMatrix, side);
      } else {
        for (let i = start; i < stop; i += 3) testTriangle(i, index, source, normalMatrix, side);
      }
    }
  }

  function verticalAt(x, z, from, to, mode) {
    const top = Math.max(from, to), bottom = Math.min(from, to);
    if (top < bottom + EPSILON) return null;
    ray.origin.set(x, from, z);
    ray.direction.set(0, from > to ? -1 : 1, 0);
    kind = mode;
    limit = top - bottom;
    distance = Infinity;
    const local = cells.get(cell(x))?.get(cell(z));
    for (let pass = local ? 0 : 1; pass < 2; pass++) {
      for (const record of pass ? wide : local) {
        const { box, source } = record;
        if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z
          || box.min.y > top || box.max.y < bottom || !isVisible(source)) continue;
        traceCollider(record);
      }
    }
    return distance === Infinity ? null : from + distance * ray.direction.y;
  }

  function groundAt(x, z, y, stepUp = STEP_HEIGHT, stepDown = 0.65, useFootRing = true) {
    const top = y + stepUp, bottom = Math.max(y - stepDown, waterY + 0.02);
    if (top <= bottom) return null;
    const center = verticalAt(x, z, top, bottom, GROUND);
    if (center !== null || !useFootRing) return center;
    let edge = null;
    for (const [dx, dz] of FOOT_RING) {
      const height = verticalAt(x + dx, z + dz, top, bottom, GROUND);
      if (height !== null && (edge === null || height > edge)) edge = height;
    }
    return edge;
  }

  function walkGroundAt(x, z, y, snapDown = 0.65) {
    const nearDrop = Math.min(snapDown, STEP_HEIGHT);
    return groundAt(x, z, y, STEP_HEIGHT, nearDrop, false)
      ?? groundAt(x, z, y, 0.035, nearDrop)
      ?? (snapDown > nearDrop ? groundAt(x, z, y, STEP_HEIGHT, snapDown) : null);
  }

  function gather(records, minX, maxX, minZ, maxZ, low, high) {
    if (!records) return;
    for (const record of records) {
      if (record.sweep === sweep) continue;
      record.sweep = sweep;
      const { box, source } = record;
      if (box.max.y >= low && box.min.y <= high && box.max.x >= minX && box.min.x <= maxX
        && box.max.z >= minZ && box.min.z <= maxZ && isVisible(source)) nearby.push(record);
    }
  }

  const contact = { distance: 0, normalX: 0, normalZ: 0 };
  function sweepWall(x, z, nextX, nextZ, y, nextY = y, airborne = false) {
    const dx = nextX - x, dz = nextZ - z;
    const length = Math.hypot(dx, dz);
    if (length < EPSILON) return null;
    const forwardX = dx / length, forwardZ = dz / length;
    const minX = Math.min(x, nextX) - RADIUS, maxX = Math.max(x, nextX) + RADIUS;
    const minZ = Math.min(z, nextZ) - RADIUS, maxZ = Math.max(z, nextZ) + RADIUS;
    const feet = Math.max(y, nextY);
    const low = feet + TOE_HEIGHT, high = feet + WALL_TOP;
    sweep++;
    nearby.length = 0;
    gather(wide, minX, maxX, minZ, maxZ, low, high);
    for (let i = cell(minX); i <= cell(maxX); i++) {
      const row = cells.get(i);
      if (!row) continue;
      for (let j = cell(minZ); j <= cell(maxZ); j++) gather(row.get(j), minX, maxX, minZ, maxZ, low, high);
    }
    if (!nearby.length) return null;
    ray.direction.set(forwardX, 0, forwardZ);
    kind = WALL;
    let closest = Infinity;
    for (const height of WALL_HEIGHTS) {
      const checkY = feet + height;
      // A short toe sweep lets the center approach a riser far enough to find its tread.
      const toe = !airborne && height < STEP_HEIGHT ? 0 : 1;
      for (const { offset, reach } of SHOULDERS) {
        const startX = x - forwardZ * offset, startZ = z + forwardX * offset;
        ray.origin.set(startX, checkY, startZ);
        const lead = reach * toe;
        limit = Math.min(length, closest) + lead;
        const endX = startX + forwardX * limit, endZ = startZ + forwardZ * limit;
        distance = Infinity;
        for (const record of nearby) {
          const { box } = record;
          if (checkY < box.min.y || checkY > box.max.y
            || Math.max(startX, endX) < box.min.x || Math.min(startX, endX) > box.max.x
            || Math.max(startZ, endZ) < box.min.z || Math.min(startZ, endZ) > box.max.z) continue;
          traceCollider(record);
        }
        const clearance = Math.max(0, distance - lead);
        if (clearance >= closest) continue;
        closest = clearance;
        const horizontal = Math.hypot(normalX, normalZ);
        contact.distance = clearance;
        contact.normalX = normalX / horizontal;
        contact.normalZ = normalZ / horizontal;
        if (closest === 0) return contact;
      }
    }
    return closest === Infinity ? null : contact;
  }

  function ceilingAt(x, z, from, to, ringFrom = from) {
    if (to <= from) return null;
    let lowest = verticalAt(x, z, from, to, CEILING);
    for (const [dx, dz] of HEAD_OFFSETS) {
      const height = verticalAt(x + dx, z + dz, ringFrom, lowest ?? to, CEILING);
      if (height !== null) lowest = height;
    }
    return lowest;
  }

  function hasHeadroom(x, z, y) {
    // Neighboring stair treads can sit above the feet inside the ring.
    return ceilingAt(x, z, y + 0.06, y + HEAD_HEIGHT, y + STEP_HEIGHT + 0.02) === null;
  }

  function sweptLanding(x, z, prevY, nextY) {
    if (nextY > prevY) return null;
    const top = prevY + EPSILON, bottom = Math.max(nextY - EPSILON, waterY + 0.02);
    if (bottom >= top) return null;
    let highest = verticalAt(x, z, top, bottom, GROUND);
    for (const [dx, dz] of FOOT_RING) {
      const height = verticalAt(x + dx, z + dz, top, highest ?? bottom, GROUND);
      if (height !== null && (highest === null || height > highest)) highest = height;
    }
    return highest;
  }

  return {
    groundAt, walkGroundAt, sweepWall, ceilingAt, hasHeadroom, sweptLanding,
    hitsWall: (x, z, nextX, nextZ, y, nextY, airborne) => sweepWall(x, z, nextX, nextZ, y, nextY, airborne) !== null,
    hitsCeiling: (x, z, from, to) => ceilingAt(x, z, from, to) !== null,
    landAt: (x, z, y) => groundAt(x, z, y, 0.025, 150),
    recoveryY: waterY + 0.02,
  };
}
