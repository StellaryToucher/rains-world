import { expandWorldWalkSegment } from '../world-map/map-engine.js';


const ROAD_RADIUS = 0.58;
const STEP_HEIGHT = 0.30;
export const DOOR_REACH = 0.95;

function footEdge(edge) {
  return Array.isArray(edge) || ['walk', 'bridge', 'stair', 'stairs'].includes(edge.kind);
}

export function defaultVisitWorld(worlds) {
  return worlds.find(world => world.id === 'rainshore-town') ?? worlds[0];
}

export function hasWalkRoutes(world) {
  return Boolean(world?.walkEdges.some(edge => {
    if (!footEdge(edge)) return false;
    const [from, to] = Array.isArray(edge) ? edge : [edge.from, edge.to];
    const a = world.walkNodes[from], b = world.walkNodes[to];
    return a.x !== b.x || a.z !== b.z;
  }));
}

export function createRoadWalk(world) {
  const segments = [];
  for (const edge of world.walkEdges) {
    if (!footEdge(edge)) continue;
    const [from, to] = Array.isArray(edge) ? edge : [edge.from, edge.to];
    const end = world.walkNodes[to];
    const points = [...expandWorldWalkSegment(world, world.walkNodes[from], end, edge.arch), end];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared > 1e-8) segments.push({ a, b, dx, dz, lengthSquared });
    }
  }
  if (!segments.length) throw new Error('这个世界还没有可供游览的步行路段。');

  function project({ a, b, dx, dz, lengthSquared }, x, z) {
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
    const px = a.x + t * dx, pz = a.z + t * dz;
    return { x: px, y: a.y + t * (b.y - a.y), z: pz, t, d2: (x - px) ** 2 + (z - pz) ** 2 };
  }

  function groundAt(x, z, lastY) {
    let height = null, best = Infinity;
    for (const s of segments) {
      const { a, b } = s;
      if (x < Math.min(a.x, b.x) - ROAD_RADIUS || x > Math.max(a.x, b.x) + ROAD_RADIUS
        || z < Math.min(a.z, b.z) - ROAD_RADIUS || z > Math.max(a.z, b.z) + ROAD_RADIUS) continue;
      const p = project(s, x, z);
      const rise = Math.abs(p.y - lastY);
      const score = p.d2 + rise * rise;
      if (rise <= STEP_HEIGHT && p.d2 <= ROAD_RADIUS ** 2 && score < best) {
        height = p.y;
        best = score;
      }
    }
    return height;
  }

  function closest([x, y, z], { ignoreHeight = false } = {}) {
    let best = Infinity, result = null;
    for (const s of segments) {
      const p = project(s, x, z);
      const score = p.d2 + (ignoreHeight ? 0 : (p.y - y) ** 2);
      if (score >= best) continue;
      const sign = p.t > 0.7 ? -1 : 1;
      best = score;
      result = {
        position: [p.x, p.y, p.z],
        yaw: Math.atan2(-s.dx * sign, -s.dz * sign),
        distance: Math.sqrt(p.d2),
      };
    }
    return result;
  }

  return { groundAt, closest };
}

