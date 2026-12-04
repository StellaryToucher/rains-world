// Smooth architectural cutaway controller for Rainshore Town (host UI + V hotkey)
// Supports independent view ('stack' | 'f1'), walls ('full' | 'cutaway' | 'low'),
// and roof ('full' | 'semi' | 'open') with damped horizontal wall clipping and roof fading.

import * as THREE from 'three';
import { CUTAWAY_LABELS, CUTAWAY_MODES } from './config.mjs';

const MODE_PRESETS = Object.freeze({
  exterior: { view: 'stack', walls: 'full', roof: 'full' },
  'auto-cutaway': { view: 'stack', walls: 'cutaway', roof: 'semi' },
  'floor1-open': { view: 'f1', walls: 'cutaway', roof: 'open' },
  'roof-off': { view: 'stack', walls: 'full', roof: 'open' },
});

const CYCLE_ORDER = Object.freeze(['exterior', 'auto-cutaway', 'floor1-open', 'roof-off']);

function applyMaterialAlpha(rec, alpha) {
  const op = rec.baseOpacity * alpha;
  const mat = rec.mat;
  const wantTransparent = rec.baseTransparent || op < 0.995;
  if (mat.transparent !== wantTransparent) {
    mat.transparent = wantTransparent;
    mat.needsUpdate = true;
  }
  mat.opacity = op;
  mat.depthWrite = rec.baseDepthWrite && op > 0.85;
  for (const mRec of rec.meshes) {
    mRec.mesh.castShadow = mRec.baseCastShadow && op > 0.5;
  }
}

export function createCutawayController({
  camera,
  homeShell,
  commercialShells = [],
  glow = null,
  onChange = () => {},
}) {
  const state = { view: 'stack', walls: 'full', roof: 'full' };
  const allShells = [
    ...(homeShell ? [{ id: 'home', ...homeShell }] : []),
    ...commercialShells,
  ];

  // Track original materials on every cloned mesh so dispose() restores them losslessly.
  const meshBackups = [];
  const ownedClones = [];
  const wallOwnedMeshes = new WeakSet();

  function cloneGroupMaterials(roots, skipOwned = false) {
    const map = new Map();
    const records = [];
    const list = Array.isArray(roots) ? roots : [roots];
    for (const root of list) {
      if (!root) continue;
      root.traverse(obj => {
        if (!obj.isMesh || !obj.material) return;
        if (skipOwned && wallOwnedMeshes.has(obj)) return;
        const orig = obj.material;
        const isArr = Array.isArray(orig);
        const origArr = isArr ? orig : [orig];
        const nextArr = origArr.map(m => {
          if (!m) return m;
          let rec = map.get(m);
          if (!rec) {
            const clone = m.clone();
            glow?.mirror?.(m, clone);
            ownedClones.push(clone);
            rec = {
              mat: clone,
              baseOpacity: m.opacity ?? 1,
              baseTransparent: Boolean(m.transparent),
              baseDepthWrite: m.depthWrite !== false,
              meshes: [],
              clipped: false,
            };
            map.set(m, rec);
            records.push(rec);
          }
          rec.meshes.push({ mesh: obj, baseCastShadow: Boolean(obj.castShadow) });
          return rec.mat;
        });
        meshBackups.push({ mesh: obj, origMaterial: orig, origCastShadow: Boolean(obj.castShadow) });
        obj.material = isArr ? nextArr : nextArr[0];
        if (!skipOwned) wallOwnedMeshes.add(obj);
      });
    }
    return records;
  }

  const boxTmp = new THREE.Box3();
  const shellBox = new THREE.Box3();
  const shells = allShells.map(shell => {
    shellBox.makeEmpty();
    const walls = (shell.walls || []).map(w => {
      w.object.updateWorldMatrix(true, true);
      boxTmp.setFromObject(w.object);
      if (!boxTmp.isEmpty()) shellBox.union(boxTmp);
      const baseY = boxTmp.isEmpty() ? 0 : boxTmp.min.y;
      const topY = boxTmp.isEmpty() ? 3.2 : boxTmp.max.y;
      const waistH = (w.floor ?? 1) === 1 ? 0.92 : 0.68;
      const lowY = Math.min(topY - 0.12, baseY + waistH);
      const mats = cloneGroupMaterials(w.object, false);
      const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), topY + 0.25);
      return {
        ...w,
        baseY,
        topY,
        lowY,
        mats,
        plane,
        planeArr: [plane],
        cur: 1.0,
        cut: false,
      };
    });

    const roofs = (shell.roof || []).filter(Boolean).map(obj => {
      obj.updateWorldMatrix(true, true);
      boxTmp.setFromObject(obj);
      if (!boxTmp.isEmpty()) shellBox.union(boxTmp);
      return {
        obj,
        baseY: obj.position.y,
        mats: cloneGroupMaterials(obj, false),
      };
    });

    const floor2Objs = (shell.floor2 || []).filter(Boolean).map(obj => ({
      obj,
      baseY: obj.position.y,
    }));
    const floor2ExtraMats = cloneGroupMaterials(floor2Objs.map(item => item.obj), true);
    const floor2Mats = [
      ...floor2ExtraMats,
      ...walls.filter(w => (w.floor ?? 1) >= 2).flatMap(w => w.mats),
    ];

    const bounds = shell.bounds && Number.isFinite(shell.bounds.minX) && Number.isFinite(shell.bounds.maxX)
      && Number.isFinite(shell.bounds.minZ) && Number.isFinite(shell.bounds.maxZ)
      ? { minX: shell.bounds.minX, maxX: shell.bounds.maxX, minZ: shell.bounds.minZ, maxZ: shell.bounds.maxZ }
      : (!shellBox.isEmpty()
        ? { minX: shellBox.min.x, maxX: shellBox.max.x, minZ: shellBox.min.z, maxZ: shellBox.max.z }
        : null);

    return {
      id: shell.id,
      bounds,
      hasFloor2: floor2Objs.length > 0 || walls.some(w => (w.floor ?? 1) >= 2),
      walls,
      roofs,
      floor2Objs,
      floor2Mats,
      roofAlpha: 1.0,
      roofLift: 0.0,
      f2Alpha: 1.0,
      f2Lift: 0.0,
      open: false,
    };
  });

  // null = manual global mode (all shells follow `state`); Array = per-building targeted mode
  let focusTargets = null;
  let lastLiveChar = null;
  let lastOpenSig = shells.map(() => '0').join('');
  let disposed = false;

  const SHELL_MARGIN = 0.25;
  function pointInBounds(bounds, x, z, margin = SHELL_MARGIN) {
    return Boolean(bounds)
      && x >= bounds.minX - margin && x <= bounds.maxX + margin
      && z >= bounds.minZ - margin && z <= bounds.maxZ + margin;
  }

  function resolveShellState(sh, liveChar = lastLiveChar) {
    if (focusTargets === null) return state;
    let chosen = null;
    let residentOnUpper = false;
    for (const target of focusTargets) {
      if (!target || (target.indoor === false && !target.keepUpperFloor)) continue;
      const pos = target.position;
      const matchId = target.shellId && target.shellId === sh.id;
      const matchPos = Array.isArray(pos) && pos.length >= 3 && pointInBounds(sh.bounds, pos[0], pos[2]);
      if (!matchId && !matchPos) continue;
      if (target.role === 'resident' && ((target.floor ?? 1) >= 2 || target.keepUpperFloor || (Array.isArray(pos) && pos[1] >= 2.05))) {
        residentOnUpper = true;
      }
      if (!chosen || target.role === 'inspect') chosen = target;
    }

    // While walking through buildings, follow the companion's live position and never hide floor 2 while she is upstairs.
    const pos = liveChar?.charPos;
    const hasPos = Array.isArray(pos) && pos.length >= 3 && Number.isFinite(pos[0]) && Number.isFinite(pos[1]) && Number.isFinite(pos[2]);
    const charInside = hasPos && pointInBounds(sh.bounds, pos[0], pos[2], 0.35);
    const charOnUpper = hasPos && pos[1] >= 2.05;
    const charClimbingUpper = hasPos && pos[1] >= 1.85;

    if (liveChar?.charMoving && hasPos) {
      if (charInside) {
        if (chosen?.role === 'inspect' && chosen.indoor === false && chosen.keepUpperFloor) {
          return { view: 'stack', walls: 'full', roof: 'full' };
        }
        const wantView = (charOnUpper || charClimbingUpper || !sh.hasFloor2) ? 'stack' : 'f1';
        return { view: wantView, walls: 'cutaway', roof: 'open' };
      }
      if (chosen?.role === 'inspect') {
        if (chosen.indoor === false && chosen.keepUpperFloor) {
          return { view: 'stack', walls: 'full', roof: 'full' };
        }
        const wantView = chosen.view ? (chosen.view === 'f1' && sh.hasFloor2 ? 'f1' : 'stack') : ((chosen.floor ?? 1) === 1 && sh.hasFloor2 ? 'f1' : 'stack');
        return {
          view: wantView,
          walls: chosen.walls === 'low' || chosen.walls === 'full' ? chosen.walls : 'cutaway',
          roof: chosen.roof === 'semi' || chosen.roof === 'full' ? chosen.roof : 'open',
        };
      }
      if (chosen && pointInBounds(sh.bounds, pos[0], pos[2], 2.2)) {
        if (chosen.indoor === false && chosen.keepUpperFloor) {
          return { view: 'stack', walls: 'full', roof: 'full' };
        }
        const wantView = (charOnUpper || charClimbingUpper || !sh.hasFloor2) ? 'stack' : 'f1';
        return {
          view: wantView,
          walls: chosen.walls === 'low' || chosen.walls === 'full' ? chosen.walls : 'cutaway',
          roof: chosen.roof === 'semi' || chosen.roof === 'full' ? chosen.roof : 'open',
        };
      }
      return { view: 'stack', walls: 'full', roof: 'full' };
    }

    if (!chosen) return { view: 'stack', walls: 'full', roof: 'full' };
    if (chosen.indoor === false && chosen.keepUpperFloor) {
      return { view: 'stack', walls: 'full', roof: 'full' };
    }
    let wantView = chosen.view
      ? (chosen.view === 'f1' && sh.hasFloor2 ? 'f1' : 'stack')
      : ((chosen.floor ?? 1) === 1 && sh.hasFloor2 ? 'f1' : 'stack');
    if (charInside && charOnUpper) wantView = 'stack';
    else if (!hasPos && residentOnUpper) wantView = 'stack';
    const wantWalls = chosen.walls === 'low' || chosen.walls === 'full' ? chosen.walls : 'cutaway';
    const wantRoof = chosen.roof === 'semi' || chosen.roof === 'full' ? chosen.roof : 'open';
    return { view: wantView, walls: wantWalls, roof: wantRoof };
  }

  function isShellCurrentlyOpen(sh) {
    return Boolean(sh) && (sh.roofAlpha < 0.96 || sh.f2Alpha < 0.96 || sh.walls.some(w => w.cur < 0.96));
  }

  function deriveMode() {
    if (focusTargets !== null) return 'auto-cutaway';
    if (state.view === 'f1') return 'floor1-open';
    if (state.walls === 'cutaway' || state.walls === 'low') return 'auto-cutaway';
    if (state.roof !== 'full') return 'roof-off';
    return 'exterior';
  }

  function isHomeOpen() {
    const home = shells.find(sh => sh.id === 'home');
    if (home) {
      if (focusTargets !== null) {
        const s = resolveShellState(home);
        return s.roof !== 'full' || s.view === 'f1' || s.walls !== 'full' || isShellCurrentlyOpen(home);
      }
      return state.roof !== 'full' || state.view === 'f1' || state.walls !== 'full';
    }
    return isAnyOpen();
  }

  function isAnyOpen() {
    if (focusTargets === null) return state.roof !== 'full' || state.view === 'f1' || state.walls !== 'full';
    return shells.some(sh => {
      const s = resolveShellState(sh);
      return s.roof !== 'full' || s.view === 'f1' || s.walls !== 'full' || isShellCurrentlyOpen(sh);
    });
  }

  function isShellAtPositionOpen(x, z) {
    for (const sh of shells) {
      if (pointInBounds(sh.bounds, x, z, 0.35)) {
        const s = resolveShellState(sh);
        return s.roof !== 'full' || s.view === 'f1' || s.walls !== 'full' || isShellCurrentlyOpen(sh);
      }
    }
    return false;
  }

  function resolveCamDir(camDir) {
    if (camDir && Number.isFinite(camDir.x) && Number.isFinite(camDir.z)) {
      const len = Math.hypot(camDir.x, camDir.z);
      if (len > 1e-4) return { x: camDir.x / len, z: camDir.z / len };
    }
    if (camera) {
      const len = Math.hypot(camera.position.x, camera.position.z);
      if (len > 1e-4) return { x: camera.position.x / len, z: camera.position.z / len };
    }
    return { x: 0.707, z: 0.707 };
  }

  function stepAnimation(dt, camDir, instant = false) {
    if (disposed) return;
    const k = instant ? 1 : (1 - Math.exp(-Math.max(0.001, dt) * 8.5));
    const kr = instant ? 1 : (1 - Math.exp(-Math.max(0.001, dt) * 7.5));
    const dir = resolveCamDir(camDir);
    let openSig = '';

    for (const sh of shells) {
      const shState = resolveShellState(sh);
      const showF2 = !sh.hasFloor2 || shState.view !== 'f1';

      const rTarget = !showF2 ? 0.0 : (shState.roof === 'full' ? 1.0 : shState.roof === 'semi' ? 0.18 : 0.0);
      const rLiftTarget = (!showF2 || shState.roof === 'open') ? 0.95 : 0.0;
      const f2Target = showF2 ? 1.0 : 0.0;
      const f2LiftTarget = showF2 ? 0.0 : 0.55;

      sh.roofAlpha += (rTarget - sh.roofAlpha) * kr;
      sh.roofLift += (rLiftTarget - sh.roofLift) * kr;
      sh.f2Alpha += (f2Target - sh.f2Alpha) * kr;
      sh.f2Lift += (f2LiftTarget - sh.f2Lift) * kr;
      if (Math.abs(sh.roofAlpha - rTarget) < 0.002) sh.roofAlpha = rTarget;
      if (Math.abs(sh.roofLift - rLiftTarget) < 0.002) sh.roofLift = rLiftTarget;
      if (Math.abs(sh.f2Alpha - f2Target) < 0.002) sh.f2Alpha = f2Target;
      if (Math.abs(sh.f2Lift - f2LiftTarget) < 0.002) sh.f2Lift = f2LiftTarget;

      const roofVis = sh.roofAlpha > 0.02;
      for (const r of sh.roofs) {
        r.obj.visible = roofVis;
        r.obj.position.y = r.baseY + sh.roofLift;
        if (roofVis) {
          for (const rec of r.mats) applyMaterialAlpha(rec, sh.roofAlpha);
        }
      }

      const f2Vis = sh.f2Alpha > 0.02;
      for (const f2 of sh.floor2Objs) {
        f2.obj.visible = f2Vis;
        f2.obj.position.y = f2.baseY + sh.f2Lift;
      }
      if (f2Vis) {
        for (const rec of sh.floor2Mats) applyMaterialAlpha(rec, sh.f2Alpha);
      }

      for (const w of sh.walls) {
        const isF2 = (w.floor ?? 1) >= 2;
        if (isF2 && !f2Vis) {
          w.object.visible = false;
          continue;
        }
        w.object.visible = true;

        let target = 1.0;
        if (shState.walls === 'low') {
          target = 0.0;
          w.cut = true;
        } else if (shState.walls === 'cutaway' && w.outer && w.outward) {
          const dot = dir.x * w.outward[0] + dir.z * w.outward[1];
          const threshold = w.cut ? 0.14 : 0.24;
          w.cut = dot > threshold;
          target = w.cut ? 0.0 : 1.0;
        } else {
          w.cut = false;
        }

        w.cur += (target - w.cur) * k;
        if (Math.abs(w.cur - target) < 0.002) w.cur = target;

        const wantClip = w.cur < 0.995;
        if (wantClip) {
          const span = Math.max(0.25, w.topY - w.lowY + 0.18);
          w.plane.constant = w.lowY + w.cur * span;
        }
        for (const rec of w.mats) {
          if (wantClip) {
            if (!rec.clipped) {
              rec.mat.clippingPlanes = w.planeArr;
              rec.clipped = true;
            }
          } else if (rec.clipped) {
            rec.mat.clippingPlanes = null;
            rec.clipped = false;
          }
        }
      }

      sh.open = isShellCurrentlyOpen(sh);
      openSig += sh.open ? '1' : '0';
    }

    if (openSig !== lastOpenSig) {
      lastOpenSig = openSig;
      onChange(deriveMode());
    }
  }

  function applyStatePatch(patch, instant = false) {
    let changed = focusTargets !== null;
    focusTargets = null;
    for (const key of ['view', 'walls', 'roof']) {
      if (patch[key] && patch[key] !== state[key]) {
        state[key] = patch[key];
        changed = true;
      }
    }
    if (changed || instant) {
      stepAnimation(0.016, null, instant);
      onChange(deriveMode());
    }
    return { ...state };
  }

  function setFocusTargets(targets, instant = false) {
    focusTargets = Array.isArray(targets) ? targets : null;
    stepAnimation(0.016, null, instant);
    onChange(deriveMode());
    return { ...state };
  }

  function setView(v) {
    return applyStatePatch({ view: v === 'f1' ? 'f1' : 'stack' });
  }

  function setWalls(v) {
    const next = v === 'cutaway' || v === 'low' ? v : 'full';
    return applyStatePatch({ walls: next });
  }

  function setRoof(v) {
    const next = v === 'open' || v === 'semi' ? v : 'full';
    return applyStatePatch({ roof: next });
  }

  function setMode(nextMode) {
    const preset = MODE_PRESETS[nextMode];
    if (!preset) return deriveMode();
    applyStatePatch(preset);
    return deriveMode();
  }

  function cycle() {
    const curMode = deriveMode();
    const idx = (CYCLE_ORDER.indexOf(curMode) + 1) % CYCLE_ORDER.length;
    return applyStatePatch(MODE_PRESETS[CYCLE_ORDER[idx]]);
  }

  function snap(camDir = null) {
    stepAnimation(0.016, camDir, true);
  }

  function update(dt = 0.016, camDir = null, liveChar = null) {
    if (liveChar) lastLiveChar = liveChar;
    stepAnimation(dt, camDir, false);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const sh of shells) {
      for (const r of sh.roofs) {
        r.obj.visible = true;
        r.obj.position.y = r.baseY;
      }
      for (const f2 of sh.floor2Objs) {
        f2.obj.visible = true;
        f2.obj.position.y = f2.baseY;
      }
      for (const w of sh.walls) {
        w.object.visible = true;
      }
    }
    for (const b of meshBackups) {
      b.mesh.material = b.origMaterial;
      b.mesh.castShadow = b.origCastShadow;
    }
    for (const m of ownedClones) m.dispose();
    meshBackups.length = 0;
    ownedClones.length = 0;
  }

  stepAnimation(0.016, null, true);

  return {
    getState: () => ({ ...state }),
    getMode: deriveMode,
    getLabel: () => CUTAWAY_LABELS[deriveMode()] || '完整外观',
    isHomeOpen,
    isAnyOpen,
    isShellAtPositionOpen,
    getShellStates: () => Object.fromEntries(shells.map(sh => [sh.id, {
      ...resolveShellState(sh),
      roofAlpha: sh.roofAlpha,
      f2Alpha: sh.f2Alpha,
      open: sh.open,
    }])),
    setFocusTargets,
    setView,
    setWalls,
    setRoof,
    setMode,
    cycle,
    snap,
    update,
    dispose,
  };
}
