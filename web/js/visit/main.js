import { getRuntimeEnv } from '../core/runtime-env.js';
import * as THREE from 'three';
import { createHost } from '../core/host.js';
import { createCharacterRegistry } from '../core/character-registry.js';
import { createSceneRegistry, sceneName } from '../core/scene-registry.js';
import { mountWorldMapByTheme, resolveSceneWorldContext } from '../world-map/index.js';
import { hydrateSharedWorldLayout, WORLD_LAYOUT_STORAGE_KEY } from '../world-map/layout-overrides.js';
import { getAllWorldManifests, localizeWorldLabel, preloadWorldManifests, refreshWorldManifests } from '../world-map/world-manifests.js';
import { DOOR_REACH, createRoadWalk, defaultVisitWorld, hasWalkRoutes } from './route.js';
import { observeResident } from './resident.js';
import { bindDesktopPet } from './listening.js';
import { createTerrainWalk } from './terrain-walk.js';
import { advanceVisitorWalk, startVisitorJump } from './physics.js';
import { loadPackVisit } from './pack-visit.js';
import { createVisitChat } from './chat.js';
import { bindFullscreenButton } from '../ui/fullscreen.js';

export async function mountVisit(env = getRuntimeEnv()) {
  const $ = id => env.domRoot.getElementById(id);
  const canvas = $('scene'), start = $('visitStart'), menu = $('visitControls');
  if (env.embedded) canvas.tabIndex = -1;
  const exitRoom = $('visitExitRoom');
  const unstuck = $('visitUnstuck'), recoveryHint = $('visitRecovery');
  const indoorTeleport = $('visitIndoorTeleport'), indoorDestination = $('visitIndoorDestination');
  const message = $('visitMessage'), hint = $('visitHint'), marker = $('visitDoor');
  const residentPin = $('visitResidentPin'), residentJump = $('visitFindResident');
  const chatBubble = $('visitChatBubble');
  const fade = $('visitFade'), crosshair = $('visitCrosshair'), place = $('visitPlace');
  bindFullscreenButton($('visitFullscreenBtn'));
  const held = new Set();
  const walkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyC']);
  const projected = new THREE.Vector3();
  const query = env.getSearchParams();
  const isPreview = query.get('preview') === '1';
  const backLink = $('visitBackLink') || menu.querySelector('a[href]');
  let world;
  function buildBackParams() {
    const p = new URLSearchParams();
    if (isPreview) p.set('preview', '1');
    const mapId = world?.id || (query.get('world') || '').trim();
    if (mapId) p.set('map', mapId);
    if (env.embedded) p.set('nointro', '');
    return p;
  }
  function syncBackLink() {
    if (!backLink) return;
    const qs = buildBackParams().toString();
    backLink.href = qs ? '../../?' + qs : '../../';
  }
  syncBackLink();
  if (env.embedded && backLink) {
    backLink.addEventListener('click', event => {
      event.preventDefault();
      env.navigateMode('sandbox', buildBackParams());
    });
  }
  const VALID_TIMES = new Set(['auto', 'day', 'dusk', 'night']);
  const urlTime = query.get('time');
  const urlWeather = query.get('weather');
  const urlHourRaw = query.get('hour');
  const parsedHour = urlHourRaw !== null && urlHourRaw !== '' ? Number(urlHourRaw) : NaN;
  const pinnedHour = Number.isFinite(parsedHour) && parsedHour >= 0 && parsedHour <= 24 ? parsedHour : null;
  const urlPinnedWeather = urlWeather === 'clear' || urlWeather === 'rain';
  const renderOptions = {
    noIntro: true,
    embed: true,
    time: VALID_TIMES.has(urlTime) ? urlTime : 'auto',
    weather: urlPinnedWeather ? urlWeather : 'clear',
  };
  const noop = () => {};
  const character = createCharacterRegistry(
    { outfit: '', preview: isPreview },
    {
      avaEl: null,
      companion: {},
      onSpeech: noop,
      onSpeechEnd: noop,
      onLog: noop,
      onOutfitChange: noop,
      onCatalogChange: noop,
      onPreviewPatch: noop,
      onDesktopPetMissing: noop,
    },
  );
  const sceneCallbacks = {
    onPose: (pose, opts) => character.setPose(pose, opts),
    onArrive: noop,
    onWalk: noop,
    onSettingChange: noop,
  };
  const eyes = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, velocityY: null, launchY: null };
  const speedSetting = $('visitSprintSpeed');
  const speedValue = $('visitSprintValue');
  const SPEED_KEY = 'rain-world-visitor-sprint-speed';
  try {
    const saved = Number(localStorage.getItem(SPEED_KEY));
    if (saved >= Number(speedSetting.min) && saved <= Number(speedSetting.max)) speedSetting.value = saved;
  } catch { /* private browsing */ }
  const renderSpeed = () => { speedValue.textContent = speedSetting.value + ' 米/秒'; };
  renderSpeed();
  speedSetting.addEventListener('input', renderSpeed);
  speedSetting.addEventListener('change', () => {
    try { localStorage.setItem(SPEED_KEY, speedSetting.value); } catch { /* private browsing */ }
  });
  const locked = () => env.domRoot.pointerLockElement === canvas;
  const worldName = w => localizeWorldLabel(w.name || w.displayName, 'zh', w.id);
  const distanceTo = p => Math.hypot(p[0] - eyes.x, p[1] - eyes.y, p[2] - eyes.z);
  const isNearResident = (p, reach = CHAT_REACH) => Boolean(p)
    && Math.abs(p[1] - eyes.y) < 1.8
    && distanceTo(p) <= reach;

  let host, roads, map, mounted, scenesRef, streetInitialStop;
  let street, active, resident, residentAnchor, indoorResidentAnchor, terrain;
  let owner = '伙伴', helperCleanup;
  let requestedResidentJump = query.get('find') === 'resident';
  let requestedScene = (query.get('scene') || '').trim();
  if (requestedScene) requestedResidentJump = false;
  let switching = '', notice = '';
  let flying = false, flightBounds;
  let lastSafeFeet, checkedFeet, recoveryTimer, failedRecovery;
  let lastSseWeather = '';
  let lastVisitCue = '';
  let syncedIndoorKey = '', syncedIndoorSpot = '', syncedIndoorBedPose = '', syncedIndoorPetPosture = '';
  let destinationChoices = [];
  let refreshInFlight = null;
  let missingSceneChecked = '';
  let menuOpen = true;
  let wasLocked = false;
  let unlockedAt = 0;
  let dialogClosedAt = 0;
  let dragLook = null;
  let silentLockAttempt = false;
  const EYE_HEIGHT = 1.58;
  const CHAT_REACH = 3.8;
  const BUBBLE_REACH = 12;
  const BUBBLE_MAX_DY = 2.6;
  let chatBubbleUntil = 0;
  const visitChat = createVisitChat({
    preview: isPreview,
    getPlace: chatPlace,
    onToggle: open => {
      held.clear();
      dragLook = null;
      if (open && locked()) document.exitPointerLock();
      syncLock();
      if (!open && !locked()) {
        if (menuOpen) start.focus({ preventScroll: true });
        else if (env.embedded) canvas.focus({ preventScroll: true });
        else if ($('visitChat')?.contains(env.activeElement) && env.activeElement instanceof HTMLElement) {
          env.activeElement.blur();
        }
      }
    },
    onSay: (beats, timestamp) => {
      const at = Date.parse(timestamp);
      const anchor = nearbyResidentAnchor();
      if (!anchor || distanceTo(anchor) > BUBBLE_REACH || Math.abs(anchor[1] - eyes.y) >= BUBBLE_MAX_DY
        || (Number.isFinite(at) && Date.now() - at > 30000)) return;
      chatBubble.textContent = beats.map(beat => beat.text).join('\n');
      chatBubbleUntil = performance.now() + 6500;
    },
  });

  const canWalk = () => !menuOpen && !visitChat.isOpen() && !$('visitPetDialog').open;

  async function tryLockPointer({ silent = false } = {}) {
    if (switching || locked() || typeof canvas.requestPointerLock !== 'function') return false;
    silentLockAttempt = silent;
    try {
      await canvas.requestPointerLock();
      return true;
    } catch {
      if (!silent && menuOpen) message.textContent = '暂时无法捕获鼠标，请重试。';
      return false;
    } finally {
      env.timeout(() => { silentLockAttempt = false; }, 100);
    }
  }

  async function resumeWalk() {
    if (switching || start.disabled || visitChat.isOpen() || $('visitPetDialog').open) return;
    if (menu.contains(env.activeElement) && env.activeElement instanceof HTMLElement) {
      env.activeElement.blur();
    }
    menuOpen = false;
    if (env.embedded) canvas.focus({ preventScroll: true });
    start.textContent = '继续行走 (Esc)';
    message.textContent = '';
    syncLock();
    await tryLockPointer({ silent: true });
  }

  function openMenu() {
    menuOpen = true;
    dragLook = null;
    held.clear();
    syncLock();
    if (!visitChat.isOpen() && !$('visitPetDialog').open) start.focus({ preventScroll: true });
  }

  function syncLock() {
    const captured = locked();
    if (captured) {
      menuOpen = false;
      dragLook = null;
      start.textContent = '继续行走 (Esc)';
      message.textContent = '';
    }
    const chatting = visitChat.isOpen();
    const activeWalk = captured || canWalk();
    if (!activeWalk) {
      held.clear();
      dragLook = null;
    }
    menu.hidden = !menuOpen || captured || chatting;
    crosshair.hidden = !captured || chatting;
    hint.hidden = !activeWalk;
    marker.hidden = residentPin.hidden = true;
  }

  start.addEventListener('click', () => { void resumeWalk(); });
  menu.addEventListener('click', event => {
    if (event.target === menu) void resumeWalk();
  });
  env.listen(document, 'pointerlockchange', () => {
    const captured = locked();
    if (wasLocked && !captured) {
      unlockedAt = performance.now();
      if (!visitChat.isOpen() && !$('visitPetDialog').open) menuOpen = true;
    }
    wasLocked = captured;
    syncLock();
    if (menuOpen && !captured && !visitChat.isOpen() && !$('visitPetDialog').open) {
      start.focus({ preventScroll: true });
    }
  });
  env.listen(document, 'pointerlockerror', () => {
    if (!silentLockAttempt && menuOpen) message.textContent = '暂时无法捕获鼠标，请重试。';
  });
  $('visitPetDialog').addEventListener('close', () => {
    dialogClosedAt = performance.now();
    syncLock();
    if (!menuOpen && !visitChat.isOpen() && !locked() && env.embedded) {
      canvas.focus({ preventScroll: true });
    }
  });
  canvas.addEventListener('pointerdown', event => {
    if (env.embedded && canWalk() && !locked()) canvas.focus({ preventScroll: true });
    if (event.button !== 0 || !canWalk() || locked() || switching) return;
    dragLook = { id: event.pointerId, x: event.clientX, y: event.clientY };
    void tryLockPointer({ silent: true });
  });
  env.listen(window, 'pointermove', event => {
    if (!dragLook || event.pointerId !== dragLook.id || !canWalk() || locked() || switching) return;
    eyes.yaw -= (event.clientX - dragLook.x) * 0.0042;
    eyes.pitch = THREE.MathUtils.clamp(eyes.pitch - (event.clientY - dragLook.y) * 0.0042, -1.45, 1.45);
    dragLook.x = event.clientX;
    dragLook.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel']) {
    env.listen(window, type, event => {
      if (dragLook && event.pointerId === dragLook.id) dragLook = null;
    });
  }
  env.listen(window, 'blur', () => {
    held.clear();
    dragLook = null;
    if (locked()) document.exitPointerLock();
  });
  env.listen(document, 'mousemove', event => {
    if (!locked() || switching || visitChat.isOpen()) return;
    eyes.yaw -= event.movementX * 0.0022;
    eyes.pitch = THREE.MathUtils.clamp(eyes.pitch - event.movementY * 0.0022, -1.45, 1.45);
  });
  env.listen(window, 'keydown', event => {
    if (env.embedded && !locked() && !env.activeElement && !env.isFullscreen?.()) return;
    if (event.key === 'Escape' && !event.isComposing && !event.repeat) {
      if (event.keyCode === 229) return;
      if ($('visitPetDialog').open) {
        event.preventDefault();
        $('visitPetDialog').close();
        return;
      }
      if (!visitChat.isOpen()) {
        if ((!locked() && performance.now() - unlockedAt < 120) || performance.now() - dialogClosedAt < 120) return;
        if (start.disabled || switching) return;
        event.preventDefault();
        if (locked()) {
          wasLocked = true;
          held.clear();
          dragLook = null;
          document.exitPointerLock?.();
          if (!locked() && !menuOpen) openMenu();
        } else if (menuOpen) {
          void resumeWalk();
        } else {
          openMenu();
        }
        return;
      }
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229
      || event.composedPath()[0]?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (event.code === 'KeyT' && !event.repeat && !$('visitPetDialog').open) {
      if (visitChat.isOpen()) return;
      event.preventDefault();
      visitChat.open();
      return;
    }
    if (!canWalk()) return;
    if (event.code === 'Space' && !flying) {
      event.preventDefault();
      if (!switching && !event.repeat && active?.sweepWall && !failedRecovery) startVisitorJump(eyes, active);
    } else if (walkKeys.has(event.code)) {
      event.preventDefault();
      if (!switching) held.add(event.code);
    } else if (event.code === 'KeyF' && active === street && !switching && !event.repeat) {
      event.preventDefault();
      toggleFlight();
    } else if (event.code === 'KeyR' && !flying && !switching && !event.repeat) {
      event.preventDefault();
      recoverFeet();
    } else if (event.code === 'KeyE' && !flying && eyes.velocityY === null && !switching && !event.repeat) {
      const action = nearestAction();
      if (action && distanceTo(action.point) <= (action.reach ?? DOOR_REACH)) {
        event.preventDefault();
        void performAction(action);
      }
    }
  });
  env.listen(window, 'keyup', event => held.delete(event.code));
  exitRoom.addEventListener('click', () => {
    if (active?.exit) void performAction(active.exit);
  });
  unstuck.addEventListener('click', () => {
    if (switching || !active?.landAt) return;
    flying = false;
    place.textContent = active.title;
    recoverFeet();
  });
  indoorTeleport.addEventListener('submit', event => {
    event.preventDefault();
    if (switching) return;
    const space = active;
    const spot = space?.spots?.find(item => item.id === indoorDestination.value);
    if (!spot) return;
    const stop = space.locateSpot(spot);
    if (!stop) {
      message.textContent = '这个点位附近暂无可走的落点。';
      return;
    }
    void transfer('传送', () => changeSpace(stop.space ?? space, stop.position, stop.yaw),
      '已到达「' + (sceneName(spot.label) || spot.id) + '」');
  });
  $('visitTeleport').addEventListener('submit', event => {
    event.preventDefault();
    const select = $('visitDestination');
    const stop = destinationChoices[Number(select.value)];
    if (stop) void transfer('传送', () => changeSpace(street, stop.position, stop.yaw), '已到达「' + stop.name + '」');
  });

  function performAction(action) {
    if (action.kind === 'chat') return action.enter();
    return transfer(action.label, action.enter ?? (() => changeSpace(action.target, action.arrival, action.yaw)));
  }

  function nearbyResidentAnchor() {
    return active === street ? residentAnchor : indoorResidentAnchor;
  }

  function chatPlace() {
    const anchor = nearbyResidentAnchor();
    const spotSource = active === street ? world?.spots : active?.spots;
    const spot = spotSource?.map(item => ({
      spot: item,
      distance: distanceTo(active === street ? item.position : (active.adapter.getSpotAnchor?.(item.id)?.position ?? item.position)),
    })).filter(({ distance }) => distance < 2.6).sort((a, b) => a.distance - b.distance)[0]?.spot;
    return {
      ...(anchor ? { nearResident: isNearResident(anchor) } : {}),
      worldId: world?.id, worldName: world ? worldName(world) : undefined,
      sceneId: active?.sceneId, sceneName: active?.sceneName ?? (world ? '室外' : undefined),
      spotName: spot ? sceneName(spot.label) || spot.id : undefined,
    };
  }

  function nearestAction() {
    const anchor = nearbyResidentAnchor();
    const chatDistance = isNearResident(anchor) ? distanceTo(anchor) : Infinity;
    let nearest, reachable, nearestDistance = Infinity, reachableDistance = Infinity;
    for (const action of active.actions) {
      const distance = distanceTo(action.point);
      if (distance < nearestDistance) { nearest = action; nearestDistance = distance; }
      if (distance < reachableDistance && distance <= (action.reach ?? DOOR_REACH)) {
        reachable = action;
        reachableDistance = distance;
      }
    }
    if (chatDistance <= CHAT_REACH && chatDistance < reachableDistance) {
      return { point: anchor, reach: CHAT_REACH, kind: 'chat', label: '和' + owner + '说话', enter: visitChat.open };
    }
    return reachable ?? nearest;
  }

  function move(dt, acceptInput) {
    const forward = acceptInput ? Number(held.has('KeyW')) - Number(held.has('KeyS')) : 0;
    const right = acceptInput ? Number(held.has('KeyD')) - Number(held.has('KeyA')) : 0;
    const up = flying && acceptInput ? Number(held.has('Space')) - Number(held.has('KeyC')) : 0;
    const direction = Math.hypot(forward, right, up);
    if ((!active?.sweepWall || failedRecovery === active) && !flying) return;
    if (!direction) {
      if (!flying) advanceWalk(dt, 0, 0);
      return;
    }
    const sprint = held.has('ShiftLeft') || held.has('ShiftRight');
    const speed = flying ? (sprint ? 18 : 8) : (sprint ? speedSetting.valueAsNumber : 1.7);
    const distance = speed * dt / direction;
    const sin = Math.sin(eyes.yaw), cos = Math.cos(eyes.yaw);
    const dx = (right * cos - forward * sin) * distance;
    const dz = (-right * sin - forward * cos) * distance;
    if (flying) {
      const { x0, x1, y0, y1, z0, z1 } = flightBounds;
      eyes.x = THREE.MathUtils.clamp(eyes.x + dx, x0, x1);
      eyes.y = THREE.MathUtils.clamp(eyes.y + up * distance, y0, y1);
      eyes.z = THREE.MathUtils.clamp(eyes.z + dz, z0, z1);
      return;
    }
    advanceWalk(dt, dx, dz);
  }

  function advanceWalk(dt, dx, dz) {
    if (advanceVisitorWalk(eyes, active, dx, dz, dt)) {
      if (!recoverFeet()) failedRecovery = active;
      return;
    }
    checkFeet();
  }

  function safeStop(point, yaw, stepUp = 0.07, stepDown = 0.12) {
    const [x, y, z] = point;
    const support = active.groundAt(x, z, y, stepUp, stepDown, false);
    if (support === null || support <= active.recoveryY || !active.hasHeadroom(x, z, support)) return null;
    return { space: active, point: [x, support, z], yaw };
  }

  function recoverFeet() {
    if (flying || !active?.landAt) return false;
    const current = [eyes.x, eyes.y, eyes.z];
    let stop = lastSafeFeet?.space === active ? safeStop(lastSafeFeet.point, lastSafeFeet.yaw) : null;
    if (!stop && active === street) {
      const road = roads.closest(current, { ignoreHeight: true });
      for (const candidate of [road, streetInitialStop]) {
        stop = candidate && safeStop(candidate.position, candidate.yaw, 0.6, 1.1);
        if (stop) break;
      }
    }
    if (!stop && active.spots) {
      const closest = [...active.spots].sort((a, b) => distanceTo(a.position) - distanceTo(b.position));
      for (const spot of closest) {
        const candidate = active.locateSpot(spot);
        stop = candidate && safeStop(candidate.position, candidate.yaw);
        if (stop) break;
      }
    }
    if (!stop) {
      if (active.exit) void transfer(active.exit.label, () => changeSpace(street, active.exit.arrival, active.exit.yaw));
      return false;
    }
    setFeet(stop.point, stop.yaw);
    lastSafeFeet = stop;
    held.clear();
    recoveryHint.hidden = false;
    env.clearTimeout(recoveryTimer);
    recoveryTimer = env.timeout(() => { recoveryHint.hidden = true; }, 2300);
    fade.animate([{ opacity: 0.65 }, { opacity: 0 }], { duration: 180 });
    return true;
  }

  function checkFeet() {
    if (eyes.velocityY !== null) return;
    const { x, y, z, yaw } = eyes;
    if (checkedFeet?.x === x && checkedFeet.y === y && checkedFeet.z === z) {
      if (checkedFeet.safe) lastSafeFeet.yaw = yaw;
      return;
    }
    const support = active.groundAt(x, z, y, 0.07, 0.12, false);
    if (!checkedFeet && support === null && active.groundAt(x, z, y, 0.07, 0.12) === null) {
      eyes.launchY = y;
      eyes.velocityY = 0;
      return;
    }
    if (support !== null) eyes.hasHeadroom ??= active.hasHeadroom(x, z, support);
    const safe = support !== null && eyes.hasHeadroom;
    if (safe) {
      eyes.y = support;
      lastSafeFeet ??= { space: active, point: [x, support, z], yaw };
      lastSafeFeet.point[0] = x;
      lastSafeFeet.point[1] = support;
      lastSafeFeet.point[2] = z;
      lastSafeFeet.yaw = yaw;
    }
    checkedFeet ??= {};
    checkedFeet.x = x;
    checkedFeet.y = eyes.y;
    checkedFeet.z = z;
    checkedFeet.safe = safe;
  }

  function showPin(element, point, height, camera, { bottomAnchor = false, marginX = 0.92, marginY = 0.84 } = {}) {
    if (!point || switching) { element.hidden = true; return; }
    projected.set(point[0], point[1] + height, point[2]).project(camera);
    const { x, y, z } = projected;
    element.hidden = z < -1 || z > 1 || Math.abs(x) > marginX || (bottomAnchor ? (y < -0.92 || y > 0.98) : Math.abs(y) > marginY);
    if (element.hidden) return;
    const left = (0.5 + x * 0.5) * canvas.clientWidth;
    let top = (0.5 - y * 0.5) * canvas.clientHeight;
    if (bottomAnchor) top = Math.max(element.offsetHeight + 14, top);
    element.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px) translate(-50%, ${bottomAnchor ? '-100%' : '-50%'})`;
  }

  function driveCamera(camera, dt) {
    const near = active === street ? 0.16 : 0.05;
    if (camera.fov !== 56 || camera.near !== near) {
      camera.fov = 56;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    const activeWalk = locked() || canWalk();
    if (!switching) move(dt, activeWalk);
    camera.position.set(eyes.x, eyes.y + EYE_HEIGHT, eyes.z);
    camera.rotation.set(eyes.pitch, eyes.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const anchor = nearbyResidentAnchor();
    const speaking = Boolean(
      anchor && performance.now() < chatBubbleUntil
      && distanceTo(anchor) <= BUBBLE_REACH && Math.abs(anchor[1] - eyes.y) < BUBBLE_MAX_DY
      && !character.isOccluded?.(),
    );
    let bubblePoint = null;
    let bubbleHeight = 1.55;
    if (speaking) {
      const head = character.group?.visible ? character.headPosition() : null;
      const nearAnchor = head && Math.hypot(head[0] - anchor[0], head[1] - anchor[1], head[2] - anchor[2]) < 2.5;
      bubblePoint = nearAnchor ? head : anchor;
      bubbleHeight = nearAnchor ? 0.14 : 1.55;
    }
    showPin(chatBubble, bubblePoint, bubbleHeight, camera, { bottomAnchor: true, marginX: 0.96 });
    if (!activeWalk) return;
    const action = flying || eyes.velocityY !== null ? null : nearestAction();
    const ready = action && distanceTo(action.point) <= (action.reach ?? DOOR_REACH);
    const baseText = notice || (ready ? 'E ' + action.label
      : flying ? '空格 上升 · C 下降 · F 降落' : active.hint);
    const text = switching || (locked() ? baseText : baseText + ' · 点击画面锁定鼠标');
    if (hint.textContent !== text) hint.textContent = text;
    if (action && marker.textContent !== action.label) marker.textContent = action.label;
    showPin(marker, ready ? null : action?.point, 1.9, camera);
    const bubbleShown = speaking && !chatBubble.hidden;
    const activePin = bubbleShown ? null
      : active === street ? residentAnchor
      : (indoorResidentAnchor && distanceTo(indoorResidentAnchor) > 3.5 ? indoorResidentAnchor : null);
    showPin(residentPin, activePin, active === street ? 2.6 : 1.9, camera);
  }

  function setFeet(point, yaw) {
    [eyes.x, eyes.y, eyes.z] = point;
    eyes.velocityY = null;
    eyes.launchY = null;
    eyes.hasHeadroom = undefined;
    checkedFeet = null;
    failedRecovery = null;
    eyes.yaw = yaw;
    eyes.pitch = 0;
  }

  function applyWeather(nextWeather) {
    if (nextWeather !== 'clear' && nextWeather !== 'rain') return;
    renderOptions.weather = nextWeather;
    map?.setWeather?.(nextWeather);
    if (mounted && mounted !== map) mounted.setWeather?.(nextWeather);
  }

  function syncResidentPresentation(state) {
    if (!state) {
      map?.setResidentKey?.(null);
      host?.setCharacterVisible(false);
      residentAnchor = null;
      indoorResidentAnchor = null;
      return;
    }

    const at = state.sayAt || '';
    let freshAct;
    let freshSay;
    if ((state.say || state.act) && (!at || Math.abs(Date.now() - Date.parse(at)) < 30_000)) {
      const cue = (state.saySeq ?? '') + ':' + at + ':' + (state.say || '') + ':' + (state.act || '');
      if (cue !== lastVisitCue) {
        lastVisitCue = cue;
        freshSay = state.say || undefined;
        freshAct = state.act || undefined;
      }
    }
    character.applyState({
      outfit: state.outfit || undefined,
      figureScheme: state.figureScheme || undefined,
      act: freshAct,
      say: freshSay,
    });

    if (active === street) {
      syncedIndoorKey = '';
      syncedIndoorSpot = '';
      syncedIndoorBedPose = '';
      syncedIndoorPetPosture = '';
      indoorResidentAnchor = null;
      if (state.validLocation && state.worldId === world?.id) {
        const mapKey = state.scene || '';
        const spotId = !mapKey ? (state.spotId || '') : '';
        const bedOpts = !mapKey ? {
          ...(state.bedPose ? { bedPose: state.bedPose } : {}),
          ...(state.petPosture ? { petPosture: state.petPosture } : {}),
        } : {};
        map?.setResidentKey?.(mapKey, spotId, bedOpts);
        const placedAnchor = mapKey === ''
          ? (map?.getSpotAnchor?.(spotId)?.position ?? world.ground.safeCharPos)
          : (map?.getSpotAnchor?.(mapKey)?.position ?? null);
        if (placedAnchor) {
          host?.setCharacterVisible(true);
          residentAnchor = placedAnchor;
        } else {
          map?.setResidentKey?.(null);
          host?.setCharacterVisible(false);
          residentAnchor = null;
        }
      } else {
        map?.setResidentKey?.(null);
        host?.setCharacterVisible(false);
        residentAnchor = null;
      }
      return;
    }

    residentAnchor = null;
    if (state.validLocation && state.worldId === world?.id && state.scene && active?.sceneKey === state.scene) {
      const resolved = active.adapter.resolveTarget?.(state.spotId) ?? active.adapter.resolveTarget?.(active.defaultSpot);
      const targetSpotId = resolved?.id || state.spotId || active.defaultSpot || '';
      const bedPose = state.bedPose || '';
      const petPosture = state.petPosture || '';
      if (targetSpotId) {
        const presentation = {
          ...(bedPose ? { bedPose } : {}),
          ...(petPosture ? { petPosture } : {}),
        };
        if (syncedIndoorKey !== active.sceneKey) {
          (active.adapter.startAt ?? active.adapter.goTo)?.(targetSpotId, presentation);
        } else if (syncedIndoorSpot !== targetSpotId || syncedIndoorBedPose !== bedPose || syncedIndoorPetPosture !== petPosture) {
          (active.adapter.applyTarget ?? active.adapter.goTo ?? active.adapter.startAt)?.(targetSpotId, presentation);
        }
        syncedIndoorKey = active.sceneKey;
        syncedIndoorSpot = targetSpotId;
        syncedIndoorBedPose = bedPose;
        syncedIndoorPetPosture = petPosture;
      }
      host?.setCharacterVisible(true);
      indoorResidentAnchor = (targetSpotId && active.adapter.getSpotAnchor?.(targetSpotId)?.position) ?? null;
    } else {
      host?.setCharacterVisible(false);
      indoorResidentAnchor = null;
      syncedIndoorKey = '';
      syncedIndoorSpot = '';
      syncedIndoorBedPose = '';
      syncedIndoorPetPosture = '';
    }
  }

  function toggleFlight() {
    if (flying) {
      const y = terrain?.landAt(eyes.x, eyes.z, eyes.y) ?? null;
      const stop = y === null ? null : safeStop([eyes.x, y, eyes.z], eyes.yaw);
      void transfer('降落', () => {
        if (stop) return changeSpace(street, stop.point, stop.yaw);
        flying = false;
        place.textContent = street.title;
        recoverFeet();
      });
      return;
    }
    notice = '';
    held.clear();
    flying = true;
    eyes.velocityY = null;
    eyes.launchY = null;
    eyes.y = THREE.MathUtils.clamp(eyes.y + 3.2, flightBounds.y0, flightBounds.y1);
    place.textContent = street.title + ' · 飞行';
  }

  async function changeSpace(space, point, yaw) {
    const adapter = space.adapter ?? map;
    if (adapter !== mounted) {
      const targetOpts = space.worldContext
        ? { sceneKey: space.backdropKey ?? space.sceneKey, worldContext: space.worldContext }
        : {};
      const rollbackOpts = active?.worldContext
        ? { sceneKey: active.backdropKey ?? active.sceneKey, worldContext: active.worldContext }
        : {};
      try { host.setViewTarget(adapter, false, targetOpts); }
      catch (error) { host.setViewTarget(mounted, false, rollbackOpts); throw error; }
      mounted = adapter;
    }
    const previous = active;
    active = space;
    if (previous !== space) {
      lastSafeFeet = null;
      chatBubbleUntil = 0;
    }
    flying = false;
    place.textContent = space.title;
    exitRoom.hidden = !space.exit;
    if (previous?.spots !== space.spots) {
      const spots = space.spots ?? [];
      indoorDestination.replaceChildren(...spots.map(spot => new Option(sceneName(spot.label) || spot.id, spot.id)));
      indoorTeleport.hidden = !spots.length;
    }
    adapter.setTime?.(renderOptions.time);
    adapter.setWeather?.(renderOptions.weather);
    setFeet(point, yaw);
    const stop = safeStop(point, yaw, 0.48, 0.65);
    if (stop) {
      eyes.y = stop.point[1];
      lastSafeFeet = stop;
    }
    syncResidentPresentation(resident);
    if (previous !== space && previous.adapter) {
      try { previous.adapter.dispose(); } catch (error) { console.warn('已退出场景的资源释放失败', error); }
    }
  }

  async function transfer(label, apply, success = '') {
    if (switching) return;
    switching = '正在' + label + '…';
    held.clear();
    notice = '';
    if (!locked()) message.textContent = switching;
    fade.classList.add('active');
    try {
      await new Promise(resolve => env.timeout(resolve, 155));
      await apply();
      if (!locked()) message.textContent = success;
    } catch (error) {
      console.warn('游览切换失败', error);
      notice = label + '暂不可用，请稍后再试。';
      if (!locked()) message.textContent = notice;
    } finally {
      switching = '';
      fade.classList.remove('active');
    }
  }

  function buildIndoorSpace(scene, visit, { key, backdropKey, worldContext, exitPoint, exitYaw, title }) {
    const exit = { point: visit.point, label: '出门', target: street, arrival: exitPoint, yaw: exitYaw };
    return {
      adapter: visit.adapter, sceneKey: key, sceneId: scene.id, sceneName: title,
      backdropKey: backdropKey ?? key,
      worldContext: worldContext ?? null,
      defaultSpot: scene.defaultSpot || scene.spots?.[0]?.id || '',
      title: title + ' · 室内', hint: 'Esc 回到门外',
      ...visit.terrain,
      spots: scene.spots.filter(spot => Array.isArray(spot.position)), locateSpot: visit.locateSpot,
      exit, actions: [exit],
    };
  }

  async function enterIndoorScene(scenes, scene, { key, backdropKey = key, exitPoint, exitYaw }) {
    const title = sceneName(scene.name);
    const setup = { manifest: scene, options: { ...renderOptions, view: 'stack', walls: 'full', roof: 'full' }, ...sceneCallbacks };
    const visit = await loadPackVisit(scenes, scene, setup);
    if (env.signal?.aborted) { visit.adapter.dispose(); return; }
    const anchor = map?.getBackdropCaptureAnchor?.(backdropKey) ?? map?.getBackdropCaptureAnchor?.(key);
    const resolvedBackdropKey = map?.getBackdropCaptureAnchor?.(backdropKey) ? backdropKey : key;
    const worldContext = anchor
      ? { theme: anchor.theme, zoneKind: anchor.zoneKind, yaw: anchor.yaw }
      : resolveSceneWorldContext(world.id, scenes.catalog().scenes, key);
    if (mounted === map && anchor) {
      await Promise.race([
        map.whenBuildingsReady?.({ optionalKeys: map.getRooms().map(r => r.id), optionalTimeoutMs: 1200 }) ?? Promise.resolve(),
        new Promise(resolve => env.timeout(resolve, 1200)),
      ]).catch(() => null);
      if (env.signal?.aborted) { visit.adapter.dispose(); return; }
      await new Promise(resolve => env.frame(resolve));
      if (env.signal?.aborted) { visit.adapter.dispose(); return; }
      host.captureWorldBackdrop?.(resolvedBackdropKey);
    }
    const inside = buildIndoorSpace(scene, visit, { key, backdropKey: resolvedBackdropKey, worldContext, exitPoint, exitYaw, title });
    const look = visit.adapter.descriptor.camera.target;
    try {
      await changeSpace(inside, visit.point, Math.atan2(visit.point[0] - look[0], visit.point[2] - look[2]));
    } catch (error) {
      visit.adapter.dispose();
      throw error;
    }
  }

  async function enterRequestedScene(targetKey) {
    if (!targetKey || !scenesRef) return;
    const door = street.actions.find(a => a.sceneKey === targetKey || a.sceneId === targetKey);
    if (door?.enter) {
      await transfer('进入' + (door.label?.replace(/^进入/, '') || '场景'), door.enter);
      return;
    }
    const scene = scenesRef.find(targetKey);
    if (!scene) {
      message.textContent = '未找到场景「' + targetKey + '」，当前停留在室外。';
      return;
    }
    const key = scene.key ?? scene.id;
    await transfer('进入' + (sceneName(scene.name) || '场景'), () =>
      enterIndoorScene(scenesRef, scene, {
        key,
        backdropKey: key,
        exitPoint: streetInitialStop.position,
        exitYaw: streetInitialStop.yaw,
      }),
    );
  }

  function registerPackDoors(scenes) {
    for (const room of map.getRooms()) {
      const key = room.enterKey || room.sceneKey || room.id;
      const scene = scenes.find(key);
      const anchor = map.getSpotAnchor?.(room.id);
      if (!scene || !Array.isArray(anchor?.position)) continue;
      const [x, guess, z] = anchor.position;
      const y = terrain.groundAt(x, z, guess, 0.8, 1.2) ?? guess;
      const title = sceneName(scene.name);
      const point = [x, y, z];
      const yaw = anchor.yaw || 0;
      street.actions.push({
        point, reach: 1.65, destination: title + '门口', yaw, label: '进入' + title,
        sceneKey: key, sceneId: scene.id,
        enter: () => enterIndoorScene(scenes, scene, { key, backdropKey: room.id, exitPoint: point, exitYaw: yaw + Math.PI }),
      });
    }
  }

  function addOption(select, value, text) {
    const option = new Option(text, value);
    select.add(option);
  }

  const PROBE_DIRS = Array.from({ length: 8 }, (_, index) => {
    const angle = index * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const SPOT_PROBE_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, 3 * Math.PI / 4, -3 * Math.PI / 4, Math.PI];
  const SPOT_PROBE_RADII = [0.85, 1.15, 0.65, 1.55];
  function canMoveOnStreet(x, y, z) {
    if (!terrain) return false;
    return PROBE_DIRS.some(([walkX, walkZ]) => {
      const visitor = { x, y, z, velocityY: null };
      return !advanceVisitorWalk(visitor, terrain, walkX * 0.32, walkZ * 0.32, 0.2)
        && visitor.velocityY === null && Math.hypot(visitor.x - x, visitor.z - z) >= 0.24;
    });
  }
  function resolveWorldSpotStop(pos, yaw = 0, { avoidCenter = false } = {}) {
    if (terrain) {
      const ringOffsets = SPOT_PROBE_RADII.flatMap(radius =>
        SPOT_PROBE_ANGLES.map(rel => [Math.sin(yaw + rel) * radius, Math.cos(yaw + rel) * radius]));
      const offsets = avoidCenter ? [...ringOffsets, [0, 0]] : [[0, 0], ...ringOffsets];
      const probe = (stepUp, stepDown, maxDy, requireSight) => {
        for (const [dx, dz] of offsets) {
          const x = pos[0] + dx, z = pos[2] + dz;
          const y = terrain.groundAt(x, z, pos[1], stepUp, stepDown, false);
          if (y === null || y <= terrain.recoveryY || Math.abs(y - pos[1]) > maxDy) continue;
          if (!terrain.hasHeadroom(x, z, y) || !canMoveOnStreet(x, y, z)) continue;
          const dist = Math.hypot(dx, dz);
          if (requireSight && dist > 0.2 && terrain.hitsWall(x, z, pos[0], pos[2], y)) continue;
          const faceYaw = dist > 0.15 ? Math.atan2(x - pos[0], z - pos[2]) : yaw + Math.PI;
          return { position: [x, y, z], yaw: faceYaw, distance: dist };
        }
        return null;
      };
      const best = probe(0.22, 0.45, 0.28, true)
        ?? probe(0.22, 0.45, 0.28, false)
        ?? probe(0.55, 1.0, 0.9, false);
      if (best) return best;
    }
    const stop = roads?.closest(pos, { ignoreHeight: true });
    return stop && stop.distance <= 25 ? { position: stop.position, yaw: stop.yaw, distance: stop.distance } : null;
  }

  function destinations(initial) {
    const select = $('visitDestination');
    const prevLabel = destinationChoices[Number(select.value)]?.name || '';
    select.replaceChildren();
    const choices = [initial];
    addOption(select, '0', initial.name);
    const regions = world.regions.length ? world.regions : Object.entries(world.districts).map(([id, district]) => ({ name: district.name, zones: [id] }));
    for (const region of regions) {
      const plot = world.plots.find(p => (region.plots?.includes(p.id) || region.zones?.includes(p.zone)) && p.roadNode);
      const node = world.walkNodes[plot?.roadNode];
      if (!node) continue;
      const stop = roads.closest([node.x, node.y, node.z]);
      if (stop.distance > 1) continue;
      const name = localizeWorldLabel(region.name, 'zh', region.id);
      addOption(select, String(choices.length), name);
      choices.push({ ...stop, name });
    }
    for (const spot of world.spots ?? []) {
      const avoidCenter = spot.pose === 'sit' || spot.pose === 'lie';
      const stop = resolveWorldSpotStop(spot.position, spot.yaw ?? 0, { avoidCenter });
      if (!stop) continue;
      addOption(select, String(choices.length), spot.label);
      choices.push({ position: stop.position, yaw: stop.yaw, name: spot.label });
    }
    for (const action of street.actions) {
      if (!action.destination) continue;
      addOption(select, String(choices.length), action.destination);
      choices.push({ position: action.point, yaw: action.yaw, name: action.destination });
    }
    destinationChoices = choices;
    const keepIdx = prevLabel ? choices.findIndex(c => c.name === prevLabel) : 0;
    select.value = String(keepIdx >= 0 ? keepIdx : 0);
  }

  function rebuildStreetWorld(scenesRegistry, initialStop) {
    if (!street || !map || !terrain) return;
    street.actions = [];
    registerPackDoors(scenesRegistry);
    destinations(initialStop);
  }

  function refreshStreetTerrain() {
    terrain = createTerrainWalk(map.group, world.ground.waterY, { indexTriangles: true });
    Object.assign(street, terrain);
    if (active === street) {
      checkedFeet = null;
      failedRecovery = null;
      eyes.hasHeadroom = undefined;
    }
    rebuildStreetWorld(scenesRef, streetInitialStop);
  }

  function refreshStreetBuildings() {
    if (!map.whenBuildingsReady) return;
    const optionalKeys = map.getRooms().map(room => room.id);
    if (!optionalKeys.length) return;
    void map.whenBuildingsReady({ optionalKeys, optionalTimeoutMs: 45000 }).then(() => {
      refreshStreetTerrain();
      syncResidentPresentation(resident);
    }).catch(error => console.warn('游览建筑碰撞更新失败', error));
  }

  function visitorTarget(state) {
    if (!state?.validLocation) return null;
    if (state.worldId !== world.id) return getAllWorldManifests().some(w => w.id === state.worldId && hasWalkRoutes(w)) ? { otherWorld: state.worldId } : null;
    if (state.scene && active.sceneKey === state.scene && state.spot) {
      const stop = active.locateSpot?.(state.spot);
      if (stop) return { ...stop, space: active, name: owner + '所在楼层' };
    }
    if (!state.scene && state.spotId) {
      const anchor = map?.getSpotAnchor?.(state.spotId)?.position ?? state.spot?.position;
      const stop = anchor ? resolveWorldSpotStop(anchor, state.spot?.yaw ?? 0, { avoidCenter: true }) : null;
      if (stop) return { ...stop, space: street, name: (state.spot?.label || state.spotId) + '附近' };
    }
    const anchor = state.scene ? map.getSpotAnchor?.(state.scene)?.position : world.ground.safeCharPos;
    if (!anchor) return null;
    const stop = roads.closest(anchor);
    return stop.distance <= 15 ? { ...stop, space: street, name: state.scene ? owner + '所在场景门外' : owner + '所在的户外广场' } : null;
  }

  function locateResident() {
    const target = visitorTarget(resident);
    if (target?.otherWorld) {
      const p = new URLSearchParams({ world: target.otherWorld, find: 'resident' });
      if (isPreview) p.set('preview', '1');
      if (VALID_TIMES.has(renderOptions.time)) p.set('time', renderOptions.time);
      if (renderOptions.weather) p.set('weather', renderOptions.weather);
      if (pinnedHour !== null) p.set('hour', String(pinnedHour));
      env.navigateMode('visit', p);
    } else if (target) {
      void transfer('传送', () => changeSpace(target.space, target.position, target.yaw), '已到达' + target.name);
    } else {
      message.textContent = owner + '所在处附近暂无可用落点。';
    }
  }

  async function refreshWorldCatalogAndLayout({ reloadWorlds = false } = {}) {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        const tasks = [scenesRef.refresh(), hydrateSharedWorldLayout({ preview: isPreview, readOnly: true })];
        if (reloadWorlds) tasks.push(refreshWorldManifests().catch(() => null));
        const [catalog] = await Promise.all(tasks);
        if (env.signal?.aborted) return;
        const nextWorld = getAllWorldManifests().find(w => w.id === world?.id);
        if (nextWorld) world = nextWorld;
        const nextResidentKey = resident?.validLocation && resident.worldId === world?.id ? (resident.scene || '') : null;
        map?.syncCatalog?.(catalog.scenes, nextResidentKey);
        refreshStreetTerrain();
        refreshStreetBuildings();
        syncResidentPresentation(resident);
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  function updateResident(state) {
    resident = state;
    if (state?.weather === 'clear' || state?.weather === 'rain') {
      const shouldApplyWeather = !urlPinnedWeather || (Boolean(lastSseWeather) && state.weather !== lastSseWeather);
      lastSseWeather = state.weather;
      if (shouldApplyWeather) applyWeather(state.weather);
    }
    if (state?.sceneId && !scenesRef.find(state.sceneId) && missingSceneChecked !== state.sceneId) {
      missingSceneChecked = state.sceneId;
      void refreshWorldCatalogAndLayout({ reloadWorlds: true });
    }
    syncResidentPresentation(state);
    residentJump.disabled = !visitorTarget(state);
    residentJump.title = residentJump.disabled ? '伙伴所在处附近暂无可用落点' : '';
    if (!state?.validLocation || !requestedResidentJump) return;
    requestedResidentJump = false;
    const p = new URLSearchParams({ world: world.id });
    if (isPreview) p.set('preview', '1');
    if (VALID_TIMES.has(urlTime)) p.set('time', urlTime);
    if (urlPinnedWeather) p.set('weather', urlWeather);
    if (pinnedHour !== null) p.set('hour', String(pinnedHour));
    env.replaceSearchParams(p);
    if (state.worldId === world.id) locateResident();
    else message.textContent = owner + '已经换了世界，可以再次传送。';
  }
  residentJump.addEventListener('click', locateResident);

  function updateCompanion({ botName, visitorHelperUrl }) {
    owner = botName?.trim() || '伙伴';
    visitChat.setBotName(owner);
    const title = botName?.trim() ? '进入' + owner + (/\w$/.test(owner) ? ' 的世界' : '的世界') : '进入雨的世界';
    $('visitTitle').textContent = title;
    if (!env.embedded) document.title = title;
    env.domRoot.querySelector('.resident-heading b').textContent = owner;
    env.domRoot.querySelector('.resident-card').setAttribute('aria-label', owner + '的实时位置和发言');
    residentPin.textContent = owner + '所在位置';
    residentJump.textContent = '传送到' + owner + '所在处';
    if (!isPreview && !env.embedded) helperCleanup = bindDesktopPet($('visitListening'), $('visitTyping'), $('visitPetDialog'), visitorHelperUrl, helperCleanup);
  }
  env.listen(window, 'pagehide', () => { helperCleanup?.dispose(); helperCleanup = undefined; });
  if (env.embedded) env.own(() => {
    if (locked()) document.exitPointerLock();
    helperCleanup?.dispose();
    if (mounted !== map) mounted?.dispose?.();
    map?.dispose?.();
  });

  function configurePreviewVisit() {
    const form = $('visitWorld')?.form;
    if (form) {
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = 'preview';
      field.value = '1';
      form.append(field);
    }
    syncBackLink();
    env.domRoot.querySelector('.visit-location span').textContent = 'Esc 菜单 · 验收台第一人称预览';
    $('visitTyping').hidden = true;
  }

  async function prepareVisit() {
    if (typeof canvas.requestPointerLock !== 'function') throw new Error('请用电脑浏览器打开游览。');
    await preloadWorldManifests();
    env.checkActive();
    const worlds = getAllWorldManifests().filter(hasWalkRoutes);
    world = worlds.find(w => w.id === query.get('world')) || defaultVisitWorld(worlds);
    if (!world) throw new Error('当前没有可供游览的步行路段。');
    syncBackLink();
    if (isPreview) configurePreviewVisit();
    const scenes = createSceneRegistry();
    scenesRef = scenes;
    const [catalog] = await Promise.all([scenes.refresh(), hydrateSharedWorldLayout({ preview: isPreview, readOnly: true })]);
    env.checkActive();
    roads = createRoadWalk(world);
    const nodes = Object.values(world.walkNodes);
    const coordinates = axis => nodes.map(node => node[axis]);
    flightBounds = {
      x0: Math.min(...coordinates('x')) - 18, x1: Math.max(...coordinates('x')) + 18,
      z0: Math.min(...coordinates('z')) - 18, z1: Math.max(...coordinates('z')) + 18,
      y0: Math.min(...coordinates('y')) + 1.2, y1: Math.max(...coordinates('y')) + 72,
    };
    map = mountWorldMapByTheme(world.id, { sceneList: catalog.scenes, sceneRegistry: scenes, residentKey: null, options: { ...renderOptions, view: 'stack', walls: 'full', roof: 'full' }, ...sceneCallbacks });
    street = { title: worldName(world) + ' · 室外', hint: '自由行走 · 门口按 E · F 起飞', groundAt: roads.groundAt, actions: [] };
    const initial = { ...roads.closest(world.ground.safeCharPos), name: '步行起点' };
    streetInitialStop = initial;
    active = street;
    setFeet(initial.position, initial.yaw);
    place.textContent = active.title;
    host = createHost({
      options: renderOptions,
      adapter: map,
      character,
      driveCamera,
      onClock: noop,
    });
    if (pinnedHour !== null) host.setClockHour(pinnedHour);
    mounted = map;
    host.setCharacterVisible(false);
    host.start();
    void character.syncInstalledFigures();
    await map.ready;
    env.checkActive();
    refreshStreetTerrain();
    refreshStreetBuildings();
    const initialFeet = safeStop(initial.position, initial.yaw, 0.48, 0.65);
    if (initialFeet) setFeet(initialFeet.point, initialFeet.yaw);
    const select = $('visitWorld');
    for (const item of worlds) addOption(select, item.id, worldName(item));
    select.value = world.id;
    if (env.embedded) {
      select.form.addEventListener('submit', event => {
        event.preventDefault();
        const next = new URLSearchParams(query);
        next.set('world', select.value);
        next.delete('scene');
        next.delete('find');
        env.navigateMode('visit', next);
      });
    }
    $('visitJumps').hidden = false;
    message.textContent = '';
    start.disabled = false;
    unstuck.disabled = false;
    start.focus({ preventScroll: true });
    env.listen(window, 'storage', event => {
      if (!event.key || event.key === WORLD_LAYOUT_STORAGE_KEY) void refreshWorldCatalogAndLayout();
    });
    observeResident(scenes, updateResident, {
      preview: isPreview,
      currentWorldId: world.id,
      onCompanion: updateCompanion,
      onLayoutChange: () => void refreshWorldCatalogAndLayout(),
      onWorldsChange: () => void refreshWorldCatalogAndLayout({ reloadWorlds: true }),
      onChat: visitChat.receive,
      onChatOffline: visitChat.offline,
    });
    if (requestedScene) {
      const targetSceneKey = requestedScene;
      requestedScene = '';
      await enterRequestedScene(targetSceneKey);
    }
  }

  try { await prepareVisit(); }
  catch (error) {
    if (env.embedded) throw error;
    console.error('游览页面加载失败', error);
    message.textContent = error.message || '暂时无法加载游览。';
  }
}

if (typeof __RAINS_NATIVE_PANEL__ === 'undefined') void mountVisit();
