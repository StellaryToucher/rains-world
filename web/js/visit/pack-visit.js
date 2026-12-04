import { createTerrainWalk } from './terrain-walk.js';
import { advanceVisitorWalk } from './physics.js';

const ENTRY_SPOT = /door|entry|entrance|porch|portico|门口|入口/i;
const DIRECTIONS = Array.from({ length: 8 }, (_, index) => {
  const angle = index * Math.PI / 4;
  return [Math.cos(angle), Math.sin(angle)];
});
const ENTRY_OFFSETS = [[0, 0], ...[0.45, 0.9, 1.4].flatMap(radius =>
  DIRECTIONS.map(([dx, dz]) => [dx * radius, dz * radius]))];

function entryCandidates(scene) {
  const valid = scene.spots.filter(spot => Array.isArray(spot.position));
  const doors = valid.filter(spot => (spot.floor ?? 1) === 1 && ENTRY_SPOT.test(spot.id));
  const standing = valid.filter(spot => (spot.floor ?? 1) === 1 && (!spot.pose || spot.pose === 'stand'));
  return [...new Set([...doors, ...standing, valid.find(spot => spot.id === scene.defaultSpot), ...valid].filter(Boolean))];
}

function findSpot(terrain, adapter, spot) {
  const anchor = adapter.getSpotAnchor?.(spot.id);
  const [anchorX, height, anchorZ] = anchor?.position ?? spot.position;
  for (const [dx, dz] of ENTRY_OFFSETS) {
    const x = anchorX + dx, z = anchorZ + dz;
    const y = terrain.groundAt(x, z, height, 0.65, 1.1, false);
    if (y === null || !terrain.hasHeadroom(x, z, y)) continue;
    const canMove = DIRECTIONS.some(([walkX, walkZ]) => {
      const visitor = { x, y, z, velocityY: null };
      return !advanceVisitorWalk(visitor, terrain, walkX * 0.32, walkZ * 0.32, 0.2)
        && visitor.velocityY === null && Math.hypot(visitor.x - x, visitor.z - z) >= 0.24;
    });
    if (canMove) {
      return { position: [x, y, z], yaw: (anchor?.yaw ?? spot.yaw ?? 0) + Math.PI };
    }
  }
  return null;
}

export async function loadPackVisit(registry, scene, settings) {
  const { mount } = await registry.load(scene);
  let loadError;
  const adapter = mount({ ...settings, onLoadError: error => {
    loadError = error;
    settings.onLoadError?.(error);
  } });
  try {
    await adapter.ready;
    // Some adapters place their upper floors and walls during their first update.
    const dt = 1;
    const motion = adapter.advance({ dt, frame: 1, introTime: 99, introActive: false, build: 1 });
    adapter.update({ dt, night: 0, camDir: { x: 0, z: 1 }, followMode: false, hovered: null, selected: null, motion });
    const spots = entryCandidates(scene);
    if (!spots.length) throw new Error('场景包缺少入口点位。');
    const deadline = performance.now() + 20000;
    // Some adapters attach their model asynchronously without exposing a ready promise.
    while (true) {
      if (loadError) throw loadError;
      const terrain = createTerrainWalk(adapter.group, -Infinity, { indexTriangles: true });
      const locateSpot = spot => findSpot(terrain, adapter, spot);
      for (const spot of spots) {
        const entry = locateSpot(spot);
        if (entry) return { adapter, terrain, point: entry.position, locateSpot };
      }
      if (adapter.ready || performance.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    throw new Error('场景中找不到可以站立并开始行走的入口。');
  } catch (error) {
    adapter.dispose();
    throw error;
  }
}
