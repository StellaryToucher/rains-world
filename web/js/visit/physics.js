import { HEAD_HEIGHT } from './terrain-walk.js';

const GRAVITY = 11;
const JUMP_SPEED = 4.35;
const SNAP_DOWN = 0.20;
const MAX_FALL = 5.5;
const VOID_Y = -4;
const MAX_STEP_DISTANCE = 0.16;
const MAX_STEP_TIME = 1 / 40;
const CONTACT_GAP = 0.0005;
const EPSILON = 1e-6;
const BLOCKED_RECHECK = 0.15;
const blockedMoves = new WeakMap();

export function startVisitorJump(state, terrain) {
  if (state.velocityY !== null) return false;
  const ground = terrain.groundAt(state.x, state.z, state.y, 0.06, 0.06);
  if (ground === null) return false;
  state.y = ground;
  state.launchY = ground;
  state.velocityY = JUMP_SPEED;
  blockedMoves.delete(state);
  return true;
}

function startFalling(state) {
  state.launchY = state.y;
  state.velocityY = 0;
}

function settleHorizontal(state, terrain, x, z, support, hasHeadroom) {
  const y = support ?? state.y;
  if (!hasHeadroom && (state.y !== y || (state.hasHeadroom ?? terrain.hasHeadroom(state.x, state.z, state.y)))) return false;
  state.x = x;
  state.y = y;
  state.z = z;
  state.hasHeadroom = hasHeadroom;
  if (state.velocityY === null && support === null) startFalling(state);
  return true;
}

function moveHorizontally(state, terrain, dx, dz) {
  for (let pass = 0; pass < 3; pass++) {
    const length = Math.hypot(dx, dz);
    if (length < EPSILON) return;
    const { x, y, z, velocityY } = state;
    const airborne = velocityY !== null;
    const nextX = x + dx, nextZ = z + dz;
    let support = airborne ? null : terrain.walkGroundAt(nextX, nextZ, y, SNAP_DOWN);
    const rising = support !== null && support > y + EPSILON;
    if (rising && (terrain.ceilingAt(x, z, y + HEAD_HEIGHT, support + HEAD_HEIGHT) !== null
      || !terrain.hasHeadroom(nextX, nextZ, support))) {
      support = null;
    }
    const wall = terrain.sweepWall(x, z, nextX, nextZ, y, support ?? y, airborne);
    if (!wall) {
      // A blocked step can leave an open mesh at the destination with no riser.
      if (rising && support === null) return;
      settleHorizontal(state, terrain, nextX, nextZ, support, rising || terrain.hasHeadroom(nextX, nextZ, support ?? y));
      return;
    }
    const { distance, normalX, normalZ } = wall;
    const fraction = Math.max(0, distance - CONTACT_GAP) / length;
    if (fraction > EPSILON) {
      const partialX = x + dx * fraction, partialZ = z + dz * fraction;
      const partialSupport = airborne ? null : terrain.walkGroundAt(partialX, partialZ, y, SNAP_DOWN);
      const partialY = partialSupport ?? y;
      if ((partialY <= y || terrain.ceilingAt(x, z, y + HEAD_HEIGHT, partialY + HEAD_HEIGHT) === null)
        && settleHorizontal(state, terrain, partialX, partialZ, partialSupport, terrain.hasHeadroom(partialX, partialZ, partialY))) {
        dx *= 1 - fraction;
        dz *= 1 - fraction;
      }
    }
    const inward = dx * normalX + dz * normalZ;
    if (inward >= -EPSILON) return;
    dx -= inward * normalX;
    dz -= inward * normalZ;
  }
}

function advanceVertical(state, terrain, dt) {
  let velocity = state.velocityY;
  if (velocity === null || dt <= 0) return false;
  state.launchY ??= state.y;
  if (velocity > 0) {
    const ascent = Math.min(dt, velocity / GRAVITY);
    const rise = (velocity - GRAVITY * ascent / 2) * ascent;
    const ceiling = terrain.ceilingAt(state.x, state.z, state.y + HEAD_HEIGHT, state.y + HEAD_HEIGHT + rise);
    if (ceiling !== null) {
      state.y = Math.max(state.y, ceiling - HEAD_HEIGHT - CONTACT_GAP);
      state.velocityY = 0;
      state.hasHeadroom = undefined;
      return false;
    }
    state.y += rise;
    state.hasHeadroom = undefined;
    velocity -= GRAVITY * ascent;
    state.velocityY = velocity;
    dt -= ascent;
    if (dt <= 0) return false;
  }
  const nextY = state.y + (velocity - GRAVITY * dt / 2) * dt;
  const ground = terrain.sweptLanding(state.x, state.z, state.y, nextY);
  if (ground !== null) {
    state.y = ground;
    state.velocityY = null;
    state.launchY = null;
    state.hasHeadroom = undefined;
    return false;
  }
  const recoveryY = Math.max(terrain.recoveryY, VOID_Y, state.launchY - MAX_FALL);
  state.y = nextY;
  state.velocityY = velocity - GRAVITY * dt;
  state.hasHeadroom = undefined;
  return nextY < recoveryY;
}

// dx and dz are the requested displacement for dt seconds; a null velocity means
// grounded. A true return tells the caller to restore a validated recovery point.
export function advanceVisitorWalk(state, terrain, dx, dz, dt) {
  const blocked = blockedMoves.get(state);
  if (state.velocityY === null && !dx && !dz) {
    if (blocked) blocked.remaining = 0;
    return false;
  }
  if (state.velocityY === null && state.hasHeadroom !== undefined && blocked?.remaining > 0
    && blocked.sweep === terrain.sweepWall && blocked.dx === dx && blocked.dz === dz
    && blocked.x === state.x && blocked.y === state.y && blocked.z === state.z) {
    blocked.remaining -= dt;
    return false;
  }
  if (blocked) blocked.remaining = 0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_STEP_DISTANCE), Math.ceil(dt / MAX_STEP_TIME));
  for (let step = 0; step < steps; step++) {
    const { x, y, z, velocityY } = state;
    moveHorizontally(state, terrain, dx / steps, dz / steps);
    if (advanceVertical(state, terrain, dt / steps)) return true;
    // Identical substeps from an unchanged pose have the same contact.
    if (velocityY === null && state.velocityY === null && state.x === x && state.y === y && state.z === z) {
      if (step === 0 && dt > 0) {
        const retry = blocked ?? {};
        retry.sweep = terrain.sweepWall;
        retry.x = x;
        retry.y = y;
        retry.z = z;
        retry.dx = dx;
        retry.dz = dz;
        retry.remaining = BLOCKED_RECHECK;
        state.hasHeadroom ??= terrain.hasHeadroom(x, z, y);
        if (!blocked) blockedMoves.set(state, retry);
      }
      return false;
    }
  }
  return false;
}
