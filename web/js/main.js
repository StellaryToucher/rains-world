import { getRuntimeEnv } from './core/runtime-env.js';
import { hasWalkRoutes } from './visit/route.js';
import { createHost } from './core/host.js';
import { createSceneRegistry, sceneName } from './core/scene-registry.js';
import { createCharacterRegistry } from './core/character-registry.js';
import { createPanel, createSandboxChat, getCharacterElements, readPageOptions } from './ui/panel.js';
import { getWorldMapThemes, getWorldMapThemeLabel, mountWorldMapByTheme, normalizeWorldMapTheme, resolveSceneWorldContext } from './world-map/index.js';
import { WORLD_THEME_ID_RE } from './world-map/map-engine.js';
import { getWorldManifest, onWorldManifestsChanged, refreshWorldManifests } from './world-map/world-manifests.js';
import {
  configureSharedLayoutSync,
  discardDraftAndReloadFromServer,
  flushSharedLayoutSync,
  getHistoryState,
  getSyncState,
  hydrateSharedWorldLayout,
  publishSharedWorldLayout,
  redoWorldLayout,
  setPendingCandidateCount,
  undoWorldLayout,
} from './world-map/layout-overrides.js';

export async function mountSandbox(env = getRuntimeEnv()) {
  const MAP_THEME_KEY = 'rain-world-map-theme';
  function readStoredMapTheme() {
    try { return localStorage.getItem(MAP_THEME_KEY); } catch { return null; }
  }
  function storeMapTheme(theme) {
    try { localStorage.setItem(MAP_THEME_KEY, theme); } catch { /* ignore */ }
  }

  let scene, host, panel, state, houseApi;
  const { signal } = env;
  const params = env.getSearchParams();
  if (env.embedded) {
    await refreshWorldManifests();
    env.checkActive();
    env.own(() => { scene?.dispose?.(); configureSharedLayoutSync({ enabled: false }); });
  }
  const $ = selector => env.domRoot.querySelector(selector);
  const options = readPageOptions(params.toString());
  const lookRequest = options.shot ? globalThis.__houseLookRequest : null;
  env.stageEl.classList.toggle('is-preview', options.preview);
  env.stageEl.classList.toggle('house-look', Boolean(lookRequest));
  configureSharedLayoutSync({
    enabled: options.preview,
    onSyncStatus: st => panel?.setStudioSyncStatus?.(st),
    onHistoryChange: h => panel?.setStudioHistoryState?.(h),
  });
  const initialHydrate = await hydrateSharedWorldLayout({ preview: options.preview });
  env.checkActive();
  if (!options.preview && !lookRequest && initialHydrate?.writable) {
    configureSharedLayoutSync({
      enabled: true,
      endpoint: initialHydrate.endpoint || '/api/world-layout',
      onSyncStatus: st => panel?.setStudioSyncStatus?.(st),
      onHistoryChange: h => panel?.setStudioHistoryState?.(h),
    });
  }
  let lastLiveLayoutUpdatedAt = initialHydrate?.updatedAt || '';
  const scenes = createSceneRegistry();
  const initialCatalog = await scenes.refresh();
  env.checkActive();
  const resident = scenes.find(initialCatalog.defaultScene) ?? initialCatalog.scenes[0];
  const requested = scenes.find(lookRequest?.scene ?? new URLSearchParams(params.toString()).get('scene'));
  const first = requested ?? resident;
  const emptyScene = { id: '', key: '', name: '', defaultSpot: 'empty', capabilities: {},
    camera: { position: [6, 5, 7], target: [0, 0, 0], fov: 32 },
    bounds: { min: [-2, 0, -2], max: [2, 2, 2] }, spots: [{ id: 'empty', label: '' }] };
  const firstModule = first && lookRequest?.view !== 'map' ? await scenes.load(first).catch(() => null) : null;
  const generic = firstModule ?? await import('./scenes/generic-scene-adapter.js');
  env.checkActive();
  const sceneSelect = $('#sceneSelect');
  const returnButton = $('#returnResidentBtn');
  const spotSelect = $('#sceneSpotSelect');
  let source = options.preview ? 'preview' : options.source ? 'connecting' : 'demo';
  let disconnected = false;
  let lastLiveUpdate = null;
  let residentMapTheme = lookRequest?.theme ?? null;
  let switchingResidentWorld = false;
  let worldSwitchError = '';
  const initialResident = lookRequest ? requested : resident;
  let residentScene = initialResident?.key ?? initialResident?.id ?? '';
  let viewedScene = first?.key ?? first?.id ?? '';
  let viewedRevision = firstModule ? first?.revision : undefined;
  let viewedTrusted = firstModule ? Boolean(first?.render?.trusted) : false;
  let followingResidentScene = viewedScene === residentScene;
  let latest = null;
  let demoTimer = null, generation = 0, lastCue = null;
  const pendingCues = [];
  let sceneError = first && !firstModule && lookRequest?.view !== 'map' ? '场景加载失败' : '';
  let desktopPetMissing = false;
  let inWorldMap = false, worldMapCatalogSig = '', pendingTravel = null, internalFollowUpdate = false;
  let mountedWorldManifest = null;
  let liveableCutawayMode = 'auto';
  let inspectedWorldSpot = null;
  let internalCutawaySync = false;
  const storedMapTheme = readStoredMapTheme();
  let mapThemePinnedByUser = Boolean(options.mapTheme || storedMapTheme || options.preview);
  let worldMapTheme = normalizeWorldMapTheme(
    lookRequest?.theme || options.mapTheme || storedMapTheme || 'rainshore-town',
  );
  let previewUI = null;
  const sandboxChat = !options.preview && !options.shot && !options.source
    ? createSandboxChat({ getPlace: sandboxChatPlace }) : null;

  function setSystemFollow(on) {
    internalFollowUpdate = true;
    try { host.setFollow(on); }
    finally { internalFollowUpdate = false; }
  }

  const character = createCharacterRegistry(options, {
    ...getCharacterElements(true),
    onSpeech: (emoji, text, speaking) => panel.showBubble(emoji, text, speaking),
    onSpeechEnd: () => panel.restoreAmbientBubble(),
    onLog: text => panel.addLog(text),
    onOutfitChange: id => panel.setActiveOutfit(id),
    onCatalogChange: (outfits, active) => {
      houseApi.outfits = publicOutfits(outfits);
      panel.renderOutfitBar(outfits, active);
    },
    onDesktopPetMissing: missing => {
      if (desktopPetMissing === Boolean(missing)) return;
      desktopPetMissing = Boolean(missing);
      if (typeof updateSceneControls === 'function') updateSceneControls();
    },
    onPreviewPatch: previewPatch,
  });

  function mount(module, manifest, settings) {
    let adapter;
    adapter = module.mount({
      manifest, options: settings,
      onPose: (pose, opts) => character.setPose(pose, opts),
      onWalk: (room, label) => panel?.setStatusWalking(room, label),
      onArrive: commitArrival,
      onSettingChange: (key, value) => {
        panel?.refreshSeg(key, value);
        if (key === 'time' || key === 'weather') syncFirstPersonVisitLink();
      },
      onLoadError(error) {
        if (scene && scene !== adapter) return;
        sceneError = '场景模型加载失败';
        console.warn(sceneError, error);
        if (host) updateSceneControls();
      },
    });
    return adapter;
  }

  async function waitForSceneReady(adapter) {
    if (!adapter?.ready?.then) return;
    let timeout;
    try {
      const limit = new Promise((_, reject) => {
        timeout = env.timeout(() => reject(new Error('场景载入超时')), 15_000);
      });
      if (await Promise.race([adapter.ready, limit]) === false) throw new Error('场景资源载入失败');
    } finally {
      env.clearTimeout(timeout);
    }
  }

  try {
    try {
      env.checkActive();
      scene = mount(generic, firstModule ? first : emptyScene, options);
      await waitForSceneReady(scene);
      env.checkActive();
      state = { ...scene.getPresence(), activity: '', emoji: '', since: new Date() };
    } catch (error) {
      env.checkActive();
      console.warn('首个场景加载失败', error);
      scene?.dispose?.();
      scene = mount(await import('./scenes/generic-scene-adapter.js'), emptyScene, options);
      state = { ...scene.getPresence(), activity: '', emoji: '', since: new Date() };
      viewedRevision = undefined;
      viewedTrusted = false;
      sceneError = '首个场景打开失败，可以从场景列表改选其他场景。';
    }
    host = createHost({
      options, adapter: scene, character,
      onSelectRoom: (room, opts) => panel?.selectRoom(room, opts),
      onSelectPlot: (plotId, opts) => panel?.selectPlot(plotId, opts),
      onSelectProp: (uid, opts) => panel?.selectProp(uid, opts),
      onFollowChange: on => {
        panel?.setFollowActive(on);
        if (!internalFollowUpdate && pendingTravel) pendingTravel.preserveFollow = on;
        if (on && !internalFollowUpdate && inWorldMap && !residentScene && mountedWorldManifest?.spots?.length) {
          inspectedWorldSpot = null;
          panel?.clearWorldSpotSelection?.();
          liveableCutawayMode = 'auto';
          syncLiveableWorldCutaway(scene, { inspectSpotId: null });
          panel?.refreshHousePresets?.();
        }
      },
      onClock: date => panel?.updateClock(date),
      onClockChange: st => {
        panel?.refreshSolarClock?.(st);
        syncFirstPersonVisitLink();
      },
      onDragChange: on => panel?.syncDragMode(on),
      onDragComplete: target => panel?.syncAfterDrag(target),
      onDrawPlotChange: st => panel?.syncDrawPlotMode?.(st),
      onDrawPlotComplete: res => panel?.syncAfterDrawPlot?.(res),
    });
  } catch (error) {
    env.checkActive();
    $('#loaderMessage').textContent = '3D 画面启动失败。请检查浏览器的图形加速设置后重新加载。';
    $('#loader .ld-roof').style.animation = 'none';
    const retry = $('#loaderRetry');
    retry.hidden = false;
    retry.onclick = () => env.reload();
    throw error;
  }

  function replaceSceneAdapter(next, viewOptions) {
    const previous = scene;
    try {
      host.setViewTarget(next, false, viewOptions);
    } catch (error) {
      try {
        const oldView = inWorldMap ? {} : {
          sceneKey: viewedScene, worldContext: resolveSceneWorldContext(worldMapTheme, scenes.catalog().scenes, viewedScene),
        };
        host.setViewTarget(previous, false, oldView);
      } finally {
        next?.dispose?.();
      }
      throw error;
    }
    scene = next;
    try { previous.dispose(); } catch (error) { console.warn('旧场景释放失败', error); }
  }
  function performWorldUndo() {
    if (!inWorldMap || !undoWorldLayout()) return false;
    scene.reloadFromLayoutStore?.();
    panel?.syncAfterHistory?.();
    exposeScene();
    return true;
  }

  function performWorldRedo() {
    if (!inWorldMap || !redoWorldLayout()) return false;
    scene.reloadFromLayoutStore?.();
    panel?.syncAfterHistory?.();
    exposeScene();
    return true;
  }

  async function performWorldPublish(opts = {}) {
    const res = await publishSharedWorldLayout(opts);
    if (res?.ok) {
      if (res.updatedAt) lastLiveLayoutUpdatedAt = res.updatedAt;
      const syncedPacks = Array.isArray(res.syncedPacks) ? res.syncedPacks : [];
      const syncedWorlds = Array.isArray(res.syncedWorlds) ? res.syncedWorlds : [];
      if (syncedPacks.length || syncedWorlds.length) {
        await refreshScenes({ skipPacks: true });
        await previewUI?.refreshPacks({ silent: true });
        if (syncedWorlds.length) updateWorldMapUI();
      }
      if (inWorldMap) {
        scene.reloadFromLayoutStore?.();
        panel?.syncAfterHistory?.();
        void panel?.refreshPropCatalog?.();
        exposeScene();
      }
      const bits = [];
      if (syncedPacks.length) bits.push(`${syncedPacks.length} 个场景包`);
      if (syncedWorlds.length) bits.push(`${syncedWorlds.length} 个世界包`);
      if (res.stagedCount) bits.push(`${res.stagedCount} 个摆件`);
      bits.push('最新世界布局');
      const syncState = getSyncState();
      panel?.setStudioSyncStatus?.({
        ...syncState,
        status: syncState.dirty ? 'dirty' : 'synced',
        conflictPending: false,
        message: syncState.layoutDirty ? '上一版已保存，还有新改动。' : options.preview
          ? `✓ 已同步到雨的世界：${bits.join(' + ')}已生效`
          : '✓ 已保存最新世界布局',
      });
    } else if (res?.status === 409) {
      panel?.setStudioSyncStatus?.({
        ...getSyncState(),
        status: 'conflict',
        conflictPending: true,
        message: res.error,
      });
    } else if (res && !res.ok && res.error) {
      panel?.setStudioSyncStatus?.({ ...getSyncState(), status: 'error', message: `⚠ ${res.error}` });
    }
    return res;
  }

  async function performWorldDiscard() {
    const res = await discardDraftAndReloadFromServer();
    if (res?.ok) {
      if (res.updatedAt) lastLiveLayoutUpdatedAt = res.updatedAt;
      if (inWorldMap) {
        scene.reloadFromLayoutStore?.();
        panel?.syncAfterHistory?.();
      }
    }
    return res;
  }

  function persistLiveOutfit(outfit, figureScheme) {
    if (options.preview || options.source || source !== 'live' || !outfit) return;
    const payload = { outfit, ...(figureScheme ? { figureScheme } : {}) };
    void env.apiFetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  panel = createPanel({
    options, scene, host, character,
    onDemoChange: scheduleDemo,
    onPreviewPatch: previewPatch,
    onSelectOutfit: persistLiveOutfit,
    canLog: () => followingResidentScene && !options.preview && (!inWorldMap || (!residentScene && Boolean(mountedWorldManifest?.spots?.length) && mapShowsResident())),
    onEnterMapScene: key => closeWorldMap(key),
    onTravelMapScene: key => travelToScene(key, { follow: true, summonOnArrive: options.preview || source === 'demo' }),
    onUndoWorldLayout: performWorldUndo,
    onRedoWorldLayout: performWorldRedo,
    onPublishWorldLayout: performWorldPublish,
    onDiscardWorldDraft: performWorldDiscard,
    onWorldSpotInspect: spotId => {
      if (!inWorldMap || !mountedWorldManifest?.spots?.length) return;
      inspectedWorldSpot = spotId || null;
      if (liveableCutawayMode === 'auto') {
        syncLiveableWorldCutaway(scene, { inspectSpotId: inspectedWorldSpot });
      }
    },
    onCutawayModeChange: mode => {
      liveableCutawayMode = mode === 'manual' ? 'manual' : 'auto';
      inspectedWorldSpot = null;
      panel?.clearWorldSpotSelection?.();
      if (liveableCutawayMode === 'auto') {
        if (inWorldMap) syncLiveableWorldCutaway(scene, { inspectSpotId: null });
      } else {
        scene?.setCutawayFocus?.(null);
      }
      panel?.refreshHousePresets?.();
    },
    isCutawayAutoMode: () => liveableCutawayMode === 'auto',
    onCameraHome: () => {
      if (inspectedWorldSpot && inWorldMap && liveableCutawayMode === 'auto') {
        inspectedWorldSpot = null;
        panel?.clearWorldSpotSelection?.();
        syncLiveableWorldCutaway(scene, { inspectSpotId: null });
      }
    },
  });
  host.refreshWorldBackdrop?.(viewedScene, resolveSceneWorldContext(worldMapTheme, initialCatalog.scenes, viewedScene));
  panel.refreshBackdropControls?.();
  panel.setStudioSyncStatus(getSyncState());
  panel.setStudioHistoryState(getHistoryState());
  host.setCharacterVisible(Boolean(firstModule) && followingResidentScene);
  const { setOutfit, setWhaleLook, say, doAction } = character;
  const publicOutfits = outfits => outfits.map(({ id, name, desc }) => ({ id, name, desc }));

  function renderCurrentStatus() {
    if (!followingResidentScene && !inWorldMap) {
      const vm = scenes.find(viewedScene);
      const rm = scenes.find(residentScene);
      panel.renderBrowseStatus({
        browsedName: vm ? sceneName(vm.name) : viewedScene,
        residentName: rm ? sceneName(rm.name) : residentScene,
      });
    } else {
      panel.renderStatus(state);
    }
  }

  function commitArrival(presence, completedWalk) {
    const moved = presence.spot !== state.spot;
    const preserveLiveDesc = inWorldMap && !residentScene;
    const nextActivity = presence.activity || (preserveLiveDesc ? (latest?.activity || state?.activity || '') : presence.activity);
    const nextEmoji = presence.emoji || (preserveLiveDesc ? (latest?.emoji || state?.emoji || '') : presence.emoji);
    state = { ...state, ...presence, activity: nextActivity, emoji: nextEmoji, since: new Date(presence.since || state.since) };
    renderCurrentStatus();
    if (moved || completedWalk) {
      logArrival();
      if (host.isFollow()) host.syncFollow();
    }
    if (completedWalk) scheduleDemo();
  }

  function logArrival() {
    const label = scene.getRooms().find(r => r.id === state.room)?.name
      ?? scene.resolveTarget(state.spot)?.label
      ?? mountedWorldManifest?.spots?.find(s => s.id === state.spot)?.label;
    if (label) panel.addLog(`到了${label}${state.activity ? ' · ' + state.activity : ''}`);
  }

  function worldMapName(key) {
    return getWorldMapThemeLabel(key || worldMapTheme);
  }

  function sandboxChatPlace() {
    const world = { worldId: worldMapTheme, worldName: worldMapName(worldMapTheme) };
    if (inWorldMap) return world;
    const viewedMeta = scenes.find(viewedScene);
    if (!viewedMeta) return {};
    const place = { sceneId: viewedScene, sceneName: sceneName(viewedMeta.name) };
    const context = resolveSceneWorldContext(worldMapTheme, scenes.catalog().scenes, viewedScene);
    return context.placed ? { ...world, ...place } : place;
  }

  function mapShowsResident(theme = worldMapTheme) {
    return options.preview || !residentMapTheme || theme === residentMapTheme;
  }

  function canSwitchResidentWorld() {
    return inWorldMap && Boolean(latest?.activeMapTheme) && !mapShowsResident() && !options.preview && !options.source && !options.shot;
  }

  function updateSceneControls() {
    const catalog = scenes.catalog();
    const resident = scenes.find(residentScene);
    const viewedMeta = scenes.find(viewedScene);
    const unavailable = Boolean(latest && residentScene && (!resident || (!resident.builtin && latest.spot && !resident.spots.some(s => s.id === latest.spot))));
    sceneSelect.replaceChildren(...catalog.scenes.map(item => {
      const caption = sceneName(item.name);
      const duplicate = item.candidate && catalog.scenes.some(other =>
        other !== item && other.candidate && sceneName(other.name) === caption);
      const prefix = duplicate ? `候选 ${item.key.slice(-5)} · ` : '候选 · ';
      return new Option(item.candidate ? prefix + caption : caption, item.key ?? item.id);
    }));
    if (viewedScene && !viewedMeta) sceneSelect.add(new Option('场景暂不可用', viewedScene));
    sceneSelect.value = viewedScene;

    const isAtResident = Boolean(residentScene) && viewedScene === residentScene;
    const browse = !inWorldMap && (!followingResidentScene || !isAtResident);
    returnButton.hidden = inWorldMap || (!browse && !unavailable);
    const summonButton = $('#previewSummonBtn');
    if (summonButton) summonButton.hidden = !(options.preview && browse && !inWorldMap && Boolean(viewedMeta));

    const status = $('#sceneStatus');
    const residentLabel = resident ? sceneName(resident.name) : (residentScene || (residentMapTheme ? worldMapName(residentMapTheme) : ''));
    const viewedLabel = viewedMeta ? sceneName(viewedMeta.name) : viewedScene;
    const browseMsg = browse
      ? `正在空场浏览${viewedLabel ? `「${viewedLabel}」` : ''}${residentLabel ? ` · ${panel?.getOwnerName?.() || '角色'}此刻在「${residentLabel}」` : ''}`
      : '';
    const problem = sceneError || (unavailable ? `当前所在场景「${residentScene}」暂不可用` : '') ||
      (desktopPetMissing ? '未检测到桌宠插件（cortico-world-desktop-pet），请先安装并启用桌宠插件以显示角色形象' : '') ||
      browseMsg || (options.preview ? catalog.problems?.join('；') : '');
    status.hidden = !problem;
    status.textContent = problem;
    const connection = $('#connectionStatus');
    connection.hidden = !disconnected || !lastLiveUpdate;
    connection.textContent = connection.hidden ? '' : `上次收到状态 ${lastLiveUpdate.toLocaleTimeString()}，正在尝试重连。`;
    const mapInfo = $('#worldViewStatus');
    mapInfo.hidden = !inWorldMap || !residentMapTheme || residentMapTheme === worldMapTheme;
    mapInfo.textContent = mapInfo.hidden ? '' : `正在浏览${worldMapName(worldMapTheme)} · 角色所在世界为${worldMapName(residentMapTheme)}`;
    const switchWorld = $('#switchResidentWorldBtn');
    switchWorld.hidden = !canSwitchResidentWorld();
    switchWorld.disabled = disconnected || switchingResidentWorld;
    switchWorld.textContent = switchingResidentWorld ? '正在切换世界…' : `让${panel?.getOwnerName?.() || '角色'}切到${worldMapName(worldMapTheme)}`;
    const switchFeedback = $('#worldSwitchFeedback');
    switchFeedback.hidden = !inWorldMap || !worldSwitchError;
    switchFeedback.textContent = worldSwitchError;
    $('#browseSpots').hidden = inWorldMap || !((options.preview && !browse) || browse);
    $('#sceneMoveBtn').hidden = !(options.preview && !browse && !inWorldMap);
    spotSelect.disabled = false;
    const previous = spotSelect.value;
    spotSelect.replaceChildren(...scene.getSpots().map(spot => new Option(spot.label, spot.id)));
    spotSelect.value = scene.resolveTarget(previous) ? previous : scene.getPresence().spot;
    panel.setSource(browse ? 'browse' : source, { disconnected });
    sandboxChat?.setLive(source === 'live');
    env.stageEl.classList.toggle('is-browsing', browse);
    host.setCharacterVisible(inWorldMap
      ? mapShowsResident() && (Boolean(scene.getRooms?.().length) || !residentScene)
      : (Boolean(viewedMeta) && !browse && !unavailable && !sceneError));

    syncWorldEditAvailability(catalog);
    syncFirstPersonVisitLink();
    updateEmptyGuide(catalog);
    if (options.preview) previewUI?.renderCandidates();
  }

  function syncWorldEditAvailability(catalog = scenes.catalog()) {
    const hasStandaloneScenes = catalog.scenes.length > 0;
    const noIndoorScenes = inWorldMap && !hasStandaloneScenes;
    const sceneBar = $('.panel-scene-bar');
    if (sceneBar) sceneBar.hidden = noIndoorScenes;
    const topWorldBtn = $('#worldMapBtn');
    if (topWorldBtn) {
      topWorldBtn.disabled = noIndoorScenes;
      topWorldBtn.hidden = noIndoorScenes;
      topWorldBtn.classList.toggle('hidden', noIndoorScenes);
    }
    const sideWorldBtn = $('#openWorldMapBtn');
    if (sideWorldBtn) sideWorldBtn.disabled = noIndoorScenes;

    const hasPlots = Boolean((scene?.getPlotsState?.() || mountedWorldManifest?.plots || []).length > 0);
    const canEditWorld = inWorldMap && typeof scene?.getPlotsState === 'function' && (hasPlots || hasStandaloneScenes);
    const dragBtn = $('#dragModeBtn');
    if (dragBtn) {
      dragBtn.classList.toggle('hidden', !canEditWorld);
      if (!canEditWorld && host.isDragMode?.()) host.setDragMode(false);
    }
    panel?.setEditAvailable?.(canEditWorld);
  }

  let emptyGuideDismissed = false;
  try { emptyGuideDismissed = sessionStorage.getItem('rain-world-outdoor-guide-dismissed') === '1'; } catch { /* optional storage */ }
  $('#dismissEmptyGuide').onclick = () => {
    emptyGuideDismissed = true;
    try { sessionStorage.setItem('rain-world-outdoor-guide-dismissed', '1'); } catch { /* optional storage */ }
    updateEmptyGuide(scenes.catalog());
  };
  function updateEmptyGuide(catalog) {
    $('#emptyGuideBanner').hidden = emptyGuideDismissed || options.shot || !inWorldMap || catalog.scenes.length > 0 || Boolean(mountedWorldManifest?.spots?.length);
    $('#emptyGuideWorld').textContent = worldMapName(worldMapTheme) + ' · 户外模式';
  }

  const ONBOARDING_STORAGE_KEY = 'rain-world-onboarding-v1-done';
  const ONBOARDING_STEPS = [
    {
      title: '认识你的 3D 小世界',
      desc: '按住左键拖动旋转视角，滚轮缩放，右键或按住 Ctrl + 左键拖动可自由平移镜头；点右侧头像旁的「跟随」，一眼就能找到伙伴。',
    },
    {
      title: '看进屋里，也能走进去逛',
      desc: '打开右侧面板，在「画面」可切换外观、剖视、楼层和昼夜晴雨；点面板顶部的「第一人称 →」入口，就能用 WASD 亲自走进世界散步。',
    },
    {
      title: '换更多世界和房子',
      desc: '打开左侧「世界与房子」，拖入新的 .zip 压缩包就能自动识别安装，随时给伙伴换个新去处。',
    },
  ];
  let onboardingStep = 0;
  let onboardingVisible = false;
  const onboardingEl = $('#onboardingCard');
  const guideHelpBtn = $('#guideHelpBtn');

  function setOnboardingDone() {
    try { localStorage.setItem(ONBOARDING_STORAGE_KEY, '1'); } catch { /* optional storage */ }
  }
  function isOnboardingDone() {
    try { return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1'; } catch { return false; }
  }
  function renderOnboardingCard() {
    if (!onboardingEl) return;
    const suppressed = Boolean(options.shot || options.preview || options.embed);
    onboardingEl.hidden = suppressed || !onboardingVisible;
    if (guideHelpBtn) {
      guideHelpBtn.classList.toggle('on', !onboardingEl.hidden);
      guideHelpBtn.setAttribute('aria-expanded', String(!onboardingEl.hidden));
    }
    if (onboardingEl.hidden) return;
    const idx = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, onboardingStep));
    const step = ONBOARDING_STEPS[idx];
    $('#onboardingStepBadge').textContent = `${idx + 1} / ${ONBOARDING_STEPS.length}`;
    $('#onboardingTitle').textContent = step.title;
    $('#onboardingDesc').textContent = step.desc;
    $('#onboardingPrevBtn').hidden = idx === 0;
    $('#onboardingNextBtn').textContent = idx === ONBOARDING_STEPS.length - 1 ? '开始体验' : '下一步';
  }
  function closeOnboarding(persist = true) {
    onboardingVisible = false;
    if (persist) setOnboardingDone();
    renderOnboardingCard();
  }
  function openOnboarding(step = 0) {
    if (options.shot || options.preview || options.embed) return;
    onboardingStep = step;
    onboardingVisible = true;
    renderOnboardingCard();
  }
  if (onboardingEl) {
    $('#onboardingCloseBtn').onclick = () => closeOnboarding(true);
    $('#onboardingSkipBtn').onclick = () => closeOnboarding(true);
    $('#onboardingPrevBtn').onclick = () => {
      if (onboardingStep > 0) { onboardingStep--; renderOnboardingCard(); }
    };
    $('#onboardingNextBtn').onclick = () => {
      if (onboardingStep < ONBOARDING_STEPS.length - 1) {
        onboardingStep++;
        renderOnboardingCard();
      } else {
        closeOnboarding(true);
      }
    };
    if (!options.shot && !options.preview && !options.embed && !isOnboardingDone()) {
      onboardingVisible = true;
      renderOnboardingCard();
    }
  }
  if (guideHelpBtn) {
    if (options.shot || options.preview || options.embed) guideHelpBtn.hidden = true;
    guideHelpBtn.onclick = () => {
      const hiddenByLayout = env.stageEl.classList.contains('zen')
        || (env.stageEl.classList.contains('is-compact') && env.stageEl.classList.contains('compact-panel-open'));
      if (onboardingVisible && !hiddenByLayout) {
        closeOnboarding(false);
      } else {
        if (env.stageEl.classList.contains('zen')) panel.setZen(false);
        else if (env.stageEl.classList.contains('is-compact') && env.stageEl.classList.contains('compact-panel-open')) panel.setZen(true);
        openOnboarding(0);
      }
    };
  }

  function scheduleDemo() {
    env.clearTimeout(demoTimer);
    if (source !== 'demo' || !followingResidentScene || !scene.descriptor.demoScript?.length) return;
    demoTimer = env.timeout(() => {
      if (source !== 'demo' || !followingResidentScene || !panel.isDemoAuto()) return scheduleDemo();
      const steps = scene.descriptor.demoScript.filter(step => step.spot !== state.spot);
      const step = steps[(Math.random() * steps.length) | 0];
      if (step) scene.goTo(step.spot, step);
    }, 16000 + Math.random() * 12000);
  }

  function applyView(st) {
    for (const setting of ['view', 'time', 'weather', 'walls', 'roof']) {
      if (st[setting]) scene['set' + setting[0].toUpperCase() + setting.slice(1)]?.(st[setting]);
    }
  }

  function showLocation(st, snap) {
    character.applyState({ ...st, say: undefined, act: undefined, mouthOpen: undefined });
    scene.setTraces(st);
    applyView(st);
    panel.refreshTraceChips();
    const alias = scene.resolveAlias?.(st.action || st.intent || st.spot || st.room);
    const spot = scene.resolveTarget(st.spot) || scene.resolveTarget(st.action || st.intent) || scene.resolveTarget(st.room);
    if (!spot) return;
    const presentation = {
      activity: st.activity ?? alias?.activity ?? '', emoji: st.emoji ?? alias?.emoji ?? '',
      bedPose: st.bedPose, petPosture: st.petPosture, since: st.since,
    };
    if (snap) scene.startAt(spot.id, presentation);
    else scene.applyTarget(spot.id, presentation);
  }

  function catalogSignature() {
    return scenes.catalog().scenes.map(s => `${s.key ?? s.id}:${s.revision}:${s.cover || ''}`).join('|');
  }

  function currentUiLanguage() {
    return env.language?.toLowerCase().startsWith('en') ? 'en' : 'zh';
  }

  function createWorldThemePicker(bar, topBar, brand) {
    const add = (parent, tag, className = '') => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (tag === 'button') element.type = 'button';
      parent.append(element);
      return element;
    };
    const pills = add(bar, 'div', 'map-theme-inline');
    const trigger = add(bar, 'button', 'map-theme-trigger');
    const triggerLabel = add(trigger, 'span', 'map-theme-trigger-label');
    const dot = add(trigger, 'span', 'map-theme-trigger-dot');
    const count = add(trigger, 'span', 'map-theme-trigger-count');
    const arrow = add(trigger, 'span', 'map-theme-trigger-arrow');
    const popover = add(bar, 'div', 'map-theme-popover glass');
    const head = add(popover, 'div', 'map-theme-popover-head');
    const heading = add(head, 'h2');
    const total = add(head, 'span', 'map-theme-popover-total');
    const resident = add(head, 'button', 'map-theme-resident');
    const searchRow = add(popover, 'div', 'map-theme-search-row');
    const search = add(searchRow, 'input', 'map-theme-search');
    const clear = add(searchRow, 'button', 'map-theme-clear');
    const grid = add(popover, 'div', 'map-theme-grid');
    const empty = add(popover, 'p', 'map-theme-empty');

    bar.dataset.mode = 'compact';
    arrow.textContent = '▾';
    for (const element of [dot, count, arrow]) element.setAttribute('aria-hidden', 'true');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    popover.id = 'worldMapThemePopover';
    trigger.setAttribute('aria-controls', popover.id);
    heading.id = 'worldMapThemeHeading';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-labelledby', heading.id);
    popover.tabIndex = -1;
    popover.hidden = true;
    search.type = 'search';
    empty.setAttribute('role', 'status');

    const tools = [...topBar.children].filter(child => child !== bar);
    let themes = [], catalogDirty = true, contentSignature = '';
    let language, en, ownerName, layoutFrame;

    function markSelected(btn) {
      const selected = btn.dataset.theme === worldMapTheme;
      btn.classList.toggle('on', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }

    function renderResults() {
      const query = search.value.trim().toLowerCase();
      clear.hidden = !search.value;
      const results = document.createDocumentFragment();
      const activeId = grid.contains(env.activeElement) ? env.activeElement.dataset.theme : null;
      let nextFocus;
      for (const theme of themes) {
        if (query && ![theme.name, theme.en, theme.id, theme.about].some(value => value.toLowerCase().includes(query))) continue;
        const item = add(results, 'button', 'map-theme-item');
        item.dataset.theme = theme.id;
        item.onclick = () => select(theme.id);
        markSelected(item);
        if (theme.id === activeId) nextFocus = item;
        if (theme.icon) {
          const icon = add(item, 'span', 'map-theme-item-icon');
          icon.textContent = theme.icon;
          icon.setAttribute('aria-hidden', 'true');
        }
        const details = add(item, 'span', 'map-theme-item-details');
        const name = add(details, 'strong');
        name.textContent = name.title = theme.name;
        const { districtCount, plotCount } = theme;
        const spotCount = getWorldManifest(theme.id)?.spots?.length || 0;
        add(details, 'span', 'map-theme-item-meta').textContent = spotCount > 0 && plotCount === 0
          ? (en
            ? `${spotCount} ${spotCount === 1 ? 'living spot' : 'living spots'} · ${districtCount} ${districtCount === 1 ? 'district' : 'districts'}`
            : `${spotCount} 个生活位置 · ${districtCount} 个片区`)
          : (en
            ? `${districtCount} ${districtCount === 1 ? 'district' : 'districts'} · ${plotCount} ${plotCount === 1 ? 'plot' : 'plots'}`
            : `${districtCount} 片区 · ${plotCount} 地块`);
        if (theme.about) {
          const about = add(details, 'span', 'map-theme-item-about');
          about.textContent = about.title = theme.about;
        }
        if (theme.id === worldMapTheme || theme.id === residentMapTheme) {
          const badges = add(details, 'span', 'map-theme-item-badges');
          if (theme.id === worldMapTheme) add(badges, 'span').textContent = en ? 'Current' : '当前';
          if (theme.id === residentMapTheme) {
            const badge = add(badges, 'span', 'map-theme-item-resident');
            badge.textContent = en ? 'Here' : `${ownerName}在此`;
          }
        }
      }
      empty.hidden = results.childElementCount > 0;
      grid.hidden = !empty.hidden;
      grid.replaceChildren(results);
      if (activeId) (nextFocus ?? (searchRow.hidden ? popover : search)).focus({ preventScroll: true });
    }

    function positionPopover() {
      const { width: clientWidth, height: clientHeight } = env.viewportSize();
      const origin = env.stageOrigin();
      const rect = bar.getBoundingClientRect();
      const anchor = { right: rect.right - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top };
      const anchorRight = anchor.right - parseFloat(getComputedStyle(bar).borderRightWidth);
      const anchorTop = anchor.top + bar.clientTop;
      const width = popover.getBoundingClientRect().width;
      const left = Math.max(12, Math.min(anchorRight - width, clientWidth - width - 12));
      const maxHeight = Math.min(clientHeight * 0.68, 520, Math.max(0, clientHeight - 24));
      const below = anchor.bottom + 8;
      const top = clientHeight - 12 - below >= Math.min(200, maxHeight)
        ? below : clientHeight - 12 - maxHeight;
      popover.style.setProperty('--popover-shift', `${left + width - anchorRight}px`);
      popover.style.setProperty('--popover-top', `${Math.max(12, top) - anchorTop}px`);
      popover.style.setProperty('--popover-height', `${Math.max(0, Math.min(maxHeight, clientHeight - 12 - top))}px`);
    }

    function updatePanelTop() {
      if (!topBar.getClientRects().length) return;
      const topBarBottom = topBar.getBoundingClientRect().bottom - env.stageOrigin().top;
      env.stageEl.style.setProperty('--panel-top', `${Math.max(52, Math.ceil(topBarBottom) + 8)}px`);
    }

    function scheduleLayout() {
      if (layoutFrame !== undefined) return;
      layoutFrame = env.frame(() => {
        layoutFrame = undefined;
        const stageWidth = env.viewportSize().width;
        const brandRight = brand?.getClientRects().length && getComputedStyle(brand).visibility === 'visible'
          ? brand.getBoundingClientRect().right - env.stageOrigin().left : 0;
        const left = Math.ceil(brandRight) + 16;
        topBar.style.setProperty('--top-bar-start', `${left}px`);
        updatePanelTop();
        if (!inWorldMap || !topBar.getClientRects().length) return;

        const topStyle = getComputedStyle(topBar);
        const gap = parseFloat(topStyle.columnGap);
        const available = tools.reduce((width, tool) => {
          const toolWidth = tool.getBoundingClientRect().width;
          return toolWidth && getComputedStyle(tool).visibility === 'visible'
            ? width - toolWidth - gap : width;
        }, stageWidth - left - parseFloat(topStyle.right));
        bar.style.setProperty('--theme-bar-space', `${Math.max(0, available)}px`);
        const { paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(bar);
        const chrome = [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth]
          .reduce((width, part) => width + parseFloat(part), 0);
        const fitsInline = stageWidth > 1040 && themes.length <= 4 && pills.getBoundingClientRect().width + chrome <= available;
        // Keep the open dialog anchored during a resize or catalog update.
        const mode = fitsInline && popover.hidden ? 'inline' : 'compact';
        if (bar.dataset.mode !== mode) {
          const hadFocus = bar.contains(env.activeElement);
          bar.dataset.mode = mode;
          trigger.hidden = mode === 'inline';
          if (hadFocus) {
            (trigger.hidden ? pills.querySelector('.on') ?? pills.firstElementChild : trigger)?.focus({ preventScroll: true });
          }
        }
        updatePanelTop();
        if (!popover.hidden) positionPopover();
      });
    }

    function close(restoreFocus = false) {
      if (popover.hidden) return false;
      popover.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({ preventScroll: true });
      scheduleLayout();
      return true;
    }

    function select(id) {
      close(true);
      setWorldMapTheme(id);
    }

    function update() {
      const nextLanguage = currentUiLanguage();
      const catalogChanged = catalogDirty || nextLanguage !== language;
      if (catalogChanged) {
        catalogDirty = false;
        language = nextLanguage;
        themes = getWorldMapThemes(language);
        pills.replaceChildren();
        if (themes.length <= 4) {
          for (const theme of themes) {
            const btn = add(pills, 'button');
            btn.dataset.theme = theme.id;
            btn.textContent = theme.buttonLabel || [theme.icon, theme.name].filter(Boolean).join(' ');
            btn.title = theme.buttonTitle || theme.name;
            btn.onclick = () => select(theme.id);
          }
        }
      }
      const hidden = !inWorldMap || themes.length <= 1;
      bar.classList.toggle('hidden', hidden);
      scheduleLayout();
      if (hidden) {
        close();
        return;
      }
      en = language === 'en';
      ownerName = panel?.getOwnerName?.() || (en ? 'the character' : '角色');
      const signature = JSON.stringify([language, worldMapTheme, residentMapTheme, ownerName]);
      if (!catalogChanged && signature === contentSignature) return;
      contentSignature = signature;
      pills.querySelectorAll('button').forEach(markSelected);
      const current = themes.find(theme => theme.id === worldMapTheme);
      triggerLabel.textContent = current ? [current.icon, current.name].filter(Boolean).join(' ') : worldMapTheme;
      trigger.title = triggerLabel.textContent;
      dot.hidden = !residentMapTheme || residentMapTheme === worldMapTheme;
      count.textContent = themes.length;
      total.textContent = en ? `${themes.length} ${themes.length === 1 ? 'world' : 'worlds'}` : `共 ${themes.length} 个世界`;
      heading.textContent = en ? 'Switch World' : '切换世界地图';
      bar.setAttribute('aria-label', heading.textContent);
      trigger.setAttribute('aria-label', `${heading.textContent} · ${triggerLabel.textContent} · ${total.textContent}`);
      resident.hidden = dot.hidden || !themes.some(theme => theme.id === residentMapTheme);
      resident.textContent = en ? `Go to ${ownerName}'s world` : `去${ownerName}所在世界`;
      search.placeholder = en ? 'Search worlds' : '搜索世界';
      search.setAttribute('aria-label', search.placeholder);
      clear.textContent = en ? 'Clear' : '清空';
      empty.textContent = en ? 'No matching worlds' : '没有匹配的世界';
      if (!popover.hidden) {
        // Do not hide a search field the user is already using if the catalog shrinks.
        if (themes.length >= 6) searchRow.hidden = false;
        renderResults();
      }
    }

    env.own(onWorldManifestsChanged(() => {
      catalogDirty = true;
      update();
    }));
    trigger.onclick = () => {
      if (close()) return;
      update();
      search.value = '';
      searchRow.hidden = themes.length < 6;
      renderResults();
      popover.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      positionPopover();
      const focusTarget = searchRow.hidden ? grid.querySelector('button.on') ?? grid.firstElementChild ?? popover : search;
      focusTarget.focus({ preventScroll: true });
    };
    resident.onclick = () => select(residentMapTheme);
    search.oninput = () => {
      grid.scrollTop = 0;
      renderResults();
    };
    clear.onclick = () => {
      search.value = '';
      search.focus();
      search.oninput();
    };
    env.listen(document, 'click', event => {
      if (!event.composedPath().includes(bar)) close();
    }, true);

    const resize = new ResizeObserver(scheduleLayout);
    for (const element of [topBar, brand, env.stageEl, pills, ...tools]) {
      if (element) resize.observe(element);
    }
    env.onResize(scheduleLayout);
    env.own(() => resize.disconnect());
    let stageClassSig = `${env.stageEl.classList.contains('zen')}:${env.stageEl.classList.contains('is-compact')}:${env.stageEl.classList.contains('compact-panel-open')}`;
    const onZen = new MutationObserver(() => {
      const next = `${env.stageEl.classList.contains('zen')}:${env.stageEl.classList.contains('is-compact')}:${env.stageEl.classList.contains('compact-panel-open')}`;
      if (next === stageClassSig) return;
      stageClassSig = next;
      scheduleLayout();
    });
    onZen.observe(env.stageEl, { attributes: true, attributeFilter: ['class'] });
    env.own(() => onZen.disconnect());
    if (!env.embedded) new MutationObserver(update).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return { update, close };
  }

  const { update: updateThemeBar, close: closeThemePopover } = createWorldThemePicker(
    $('#worldMapThemeBar'), $('#topBar'), $('#brand'),
  );

  function activeVisitSceneMeta() {
    return !inWorldMap && viewedScene ? scenes.find(viewedScene) : null;
  }

  function firstPersonVisitHref(theme, sceneKey = '') {
    const p = new URLSearchParams({ world: theme });
    if (sceneKey) p.set('scene', sceneKey);
    if (options.preview) p.set('preview', '1');
    const cur = scene?.getSettings?.() || {};
    if (['auto', 'day', 'dusk', 'night'].includes(cur.time)) p.set('time', cur.time);
    if (['clear', 'rain'].includes(cur.weather)) p.set('weather', cur.weather);
    const clock = host?.getClockState?.();
    if (clock?.active && Number.isFinite(clock.hour)) p.set('hour', String(+clock.hour.toFixed(2)));
    return './js/visit/index.html?' + p.toString();
  }

  function syncFirstPersonVisitLink() {
    const visitLink = $('#firstPersonVisitLink');
    if (!visitLink) return;
    const targetScene = activeVisitSceneMeta();
    const visible = !options.shot && hasWalkRoutes(getWorldManifest(worldMapTheme)) && (inWorldMap || Boolean(targetScene));
    visitLink.hidden = !visible;
    if (!visible) return;
    const visitText = visitLink.querySelector('span');
    const visitLabel = visitLink.querySelector('small');
    if (targetScene) {
      visitLink.dataset.visitMode = 'scene';
      const key = targetScene.key ?? targetScene.id;
      const title = sceneName(targetScene.name);
      visitLink.href = firstPersonVisitHref(worldMapTheme, key);
      if (visitText) visitText.textContent = title ? `第一人称进入「${title}」` : '第一人称进入此场景';
      if (visitLabel) visitLabel.textContent = options.preview ? '直达室内 · 验收 →' : '直达室内 →';
      return;
    }
    visitLink.dataset.visitMode = 'world';
    visitLink.href = firstPersonVisitHref(worldMapTheme);
    if (visitText) visitText.textContent = visitLink.dataset.worldTitle || '进入雨的世界';
    if (visitLabel) visitLabel.textContent = options.preview ? '第一人称 · 验收 →' : '第一人称 →';
  }

  let allowInternalUnload = false;
  let allowInternalUnloadTimer = null;
  function allowInAppNavigation() {
    allowInternalUnload = true;
    env.clearTimeout(allowInternalUnloadTimer);
    allowInternalUnloadTimer = env.timeout(() => { allowInternalUnload = false; }, 3000);
  }

  const visitLinkEl = $('#firstPersonVisitLink');
  if (visitLinkEl) {
    for (const evt of ['pointerdown', 'focus']) {
      visitLinkEl.addEventListener(evt, () => syncFirstPersonVisitLink());
    }
    visitLinkEl.addEventListener('click', ev => {
      syncFirstPersonVisitLink();
      if (env.embedded) {
        ev.preventDefault();
        env.navigateMode('visit', new URL(visitLinkEl.href).searchParams);
        return;
      }
      if (!ev.defaultPrevented && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
        allowInAppNavigation();
      }
    });
  }

  function updateWorldMapUI() {
    syncFirstPersonVisitLink();
    const catalog = scenes.catalog();
    const topBtn = $('#worldMapBtn');
    const canEnterScene = catalog.scenes.length > 0;
    if (topBtn) topBtn.textContent = inWorldMap && canEnterScene ? '↩ 返回场景' : '🗺️ 世界地图';
    const sideBtn = $('#openWorldMapBtn');
    if (sideBtn) sideBtn.textContent = inWorldMap && canEnterScene ? '↩ 室内' : '🗺️ 地图';
    const packBtn = $('#packLibraryBtn');
    if (packBtn) packBtn.classList.toggle('hidden', !options.preview);
    const sidePackBtn = $('#panelOpenPackLibBtn');
    if (sidePackBtn) sidePackBtn.hidden = !options.preview;
    syncWorldEditAvailability(catalog);
    updateThemeBar();
    const banner = $('#travelBanner');
    if (banner) {
      if (pendingTravel) {
        const fromMeta = scenes.find(pendingTravel.fromKey);
        const toMeta = scenes.find(pendingTravel.toKey);
        const fromLabel = fromMeta ? sceneName(fromMeta.name) : pendingTravel.fromKey;
        const toLabel = toMeta ? sceneName(toMeta.name) : pendingTravel.toKey;
        $('#travelText').textContent = `👣 正在从「${fromLabel}」沿街步行前往「${toLabel}」…`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  function finishTravel() {
    const t = pendingTravel;
    pendingTravel = null;
    updateWorldMapUI();
    if (!t) return;
    if (inWorldMap) host.captureWorldBackdrop?.(t.toKey);
    const arriveFollow = Boolean(t.summonOnArrive || t.follow || t.toKey === residentScene);
    const keepFollow = Boolean(t.preserveFollow && arriveFollow);
    setSystemFollow(keepFollow);
    if (t.summonOnArrive) {
      if (options.preview && t.toKey !== residentScene) {
        residentScene = t.toKey;
        void previewPatch({ scene: t.toKey });
      } else if (!options.preview && source === 'demo') {
        residentScene = t.toKey;
      }
    }
    void viewScene(t.toKey, { follow: arriveFollow, snap: true, forceReload: true }).then(ok => {
      if (ok && arriveFollow && latest) for (const cue of pendingCues.splice(0)) deliverCue(cue, 45_000);
    });
  }

  const LIVEABLE_OUTDOOR_ROOMS = new Set([
    'waterfront', 'canal', 'bridge', 'pier', 'embankment', 'street', 'promenade',
    'tramstop', 'station', 'stop', 'dock', 'park', 'courtyard', 'balcony', 'roof',
    'onsen', 'engawa', 'greenhouse', 'terrace', 'garden', 'yard', 'plaza',
  ]);

  function buildSpotCutawayTarget(activeSpot, { role = 'resident', preferOpenRoof = true } = {}) {
    if (!activeSpot) return null;
    const floor = activeSpot.floor ?? 1;
    const isIndoor = Boolean(activeSpot.room && !LIVEABLE_OUTDOOR_ROOMS.has(activeSpot.room));
    const keepUpperFloor = !isIndoor && floor >= 2 && Boolean(activeSpot.room && LIVEABLE_OUTDOOR_ROOMS.has(activeSpot.room));
    const prefix = String(activeSpot.id || '').split('.')[0];
    const hasUpperFloor = Boolean(mountedWorldManifest?.spots?.some(
      s => (s.floor ?? 1) >= 2 && String(s.id || '').split('.')[0] === prefix && s.room && !LIVEABLE_OUTDOOR_ROOMS.has(s.room),
    ));
    const wantF1 = isIndoor && floor === 1 && hasUpperFloor;
    return {
      role,
      spotId: activeSpot.id,
      room: activeSpot.room || '',
      floor,
      position: activeSpot.position,
      indoor: isIndoor,
      ...(keepUpperFloor ? { keepUpperFloor: true } : {}),
      view: wantF1 ? 'f1' : 'stack',
      walls: isIndoor ? 'cutaway' : 'full',
      roof: isIndoor ? (preferOpenRoof ? 'open' : 'semi') : 'full',
    };
  }

  function applyGlobalLiveableCutaway(targetAdapter, target, preferOpenRoof = true) {
    const caps = targetAdapter.descriptor?.capabilities || {};
    internalCutawaySync = true;
    try {
      if (target?.indoor) {
        if (targetAdapter.setRoof) {
          const nextRoof = Array.isArray(caps.roof)
            ? (preferOpenRoof
              ? (caps.roof.includes('open') ? 'open' : caps.roof.includes('semi') ? 'semi' : 'full')
              : (caps.roof.includes('semi') ? 'semi' : caps.roof.includes('open') ? 'open' : 'full'))
            : (preferOpenRoof ? 'open' : 'semi');
          targetAdapter.setRoof(nextRoof);
        }
        if (targetAdapter.setWalls) {
          const nextWalls = Array.isArray(caps.walls)
            ? (caps.walls.includes('cutaway') ? 'cutaway' : caps.walls.includes('low') ? 'low' : 'full')
            : 'cutaway';
          targetAdapter.setWalls(nextWalls);
        }
        if (targetAdapter.setView) {
          const allowF1 = caps.views === true || (Array.isArray(caps.views) && caps.views.includes('f1'));
          targetAdapter.setView(target.view === 'f1' && allowF1 ? 'f1' : 'stack');
        }
      } else {
        targetAdapter.setView?.('stack');
        targetAdapter.setWalls?.('full');
        targetAdapter.setRoof?.('full');
      }
    } finally {
      internalCutawaySync = false;
    }
  }

  function syncLiveableWorldCutaway(targetAdapter, { residentSpotId, inspectSpotId = inspectedWorldSpot, preferOpenRoof = true, allowShot = false } = {}) {
    if (!targetAdapter || (options.shot && !allowShot) || !mountedWorldManifest?.spots?.length || mountedWorldManifest?.plots?.length !== 0) return;
    const spotsList = mountedWorldManifest.spots;
    const resolvedResidentId = residentSpotId ?? targetAdapter.getPresence?.().worldSpot ?? targetAdapter.getPresence?.().spot;
    const residentSpot = resolvedResidentId ? spotsList.find(s => s.id === resolvedResidentId) : null;
    const inspectSpot = inspectSpotId ? spotsList.find(s => s.id === inspectSpotId) : null;

    if (liveableCutawayMode === 'manual' && !allowShot) {
      // Anti-float guard: if the companion moves onto an upper floor while manual view is stuck on 'f1', restore full floors.
      if (residentSpot && (residentSpot.floor ?? 1) >= 2 && targetAdapter.getSettings?.().view === 'f1') {
        internalCutawaySync = true;
        try { targetAdapter.setView?.('stack'); }
        finally { internalCutawaySync = false; }
      }
      return;
    }

    const resTarget = buildSpotCutawayTarget(residentSpot, { role: 'resident', preferOpenRoof });
    const inspTarget = inspectSpot && inspectSpot.id !== residentSpot?.id
      ? buildSpotCutawayTarget(inspectSpot, { role: 'inspect', preferOpenRoof })
      : null;

    if (typeof targetAdapter.setCutawayFocus === 'function') {
      const targets = [];
      if (resTarget?.indoor || resTarget?.keepUpperFloor) targets.push(resTarget);
      if (inspTarget?.indoor || inspTarget?.keepUpperFloor) targets.push(inspTarget);
      targetAdapter.setCutawayFocus(targets);
      panel?.refreshHousePresets?.();
      return;
    }

    applyGlobalLiveableCutaway(targetAdapter, inspTarget ?? resTarget, preferOpenRoof);
    panel?.refreshHousePresets?.();
  }

  function focusLiveableWorldSpot(targetAdapter, spotId, { focusCamera = true, allowShot = false, preferOpenRoof = false } = {}) {
    if (!targetAdapter || (options.shot && !allowShot) || !mountedWorldManifest?.spots?.length || mountedWorldManifest?.plots?.length !== 0) return;
    const activeSpot = mountedWorldManifest.spots.find(s => s.id === spotId);
    if (!activeSpot) return;
    syncLiveableWorldCutaway(targetAdapter, {
      residentSpotId: spotId,
      inspectSpotId: null,
      preferOpenRoof: preferOpenRoof || !allowShot,
      allowShot,
    });
    if (focusCamera && !host.isFollow() && activeSpot.position) {
      const [sx, sy, sz] = activeSpot.position;
      host.focusHint({ target: [sx, sy + 0.9, sz], distance: 21, minElevation: 0.46 });
    }
  }

  function openWorldMap({ travelFrom, travelTo, follow = followingResidentScene, theme, autoFocus = true } = {}) {
    const token = ++generation;
    const preserveFollow = pendingTravel ? pendingTravel.preserveFollow : host.isFollow();
    env.clearTimeout(demoTimer);
    const nextTheme = normalizeWorldMapTheme(theme || worldMapTheme);
    const mapResident = mapShowsResident(nextTheme) ? residentScene : null;
    const curSettings = scene.getSettings?.() || {};
    const catalog = scenes.catalog().scenes;
    let mapAdapter;
    try {
      mapAdapter = mountWorldMapByTheme(nextTheme, {
        sceneList: catalog,
        sceneRegistry: scenes,
        residentKey: mapResident,
        options: { ...options, time: curSettings.time, weather: curSettings.weather },
        onPose: (pose, opts) => character.setPose(pose, opts),
        onWalk: (room, label) => panel?.setStatusWalking(room, label),
        onArrive: commitArrival,
        onSettingChange: (key, value) => {
          if ((key === 'view' || key === 'walls' || key === 'roof') && !internalCutawaySync) {
            liveableCutawayMode = 'manual';
            inspectedWorldSpot = null;
            panel?.clearWorldSpotSelection?.();
          }
          panel?.refreshSeg(key, value);
          if (key === 'time' || key === 'weather') syncFirstPersonVisitLink();
        },
      });
      replaceSceneAdapter(mapAdapter);
    } catch (error) {
      console.warn('世界地图打开失败', error);
      sceneError = '世界地图打开失败，已保留当前画面。';
      updateSceneControls();
      scheduleDemo();
      return false;
    }
    worldMapTheme = nextTheme;
    mountedWorldManifest = getWorldManifest(nextTheme);
    sceneError = '';
    inWorldMap = true;
    liveableCutawayMode = 'auto';
    inspectedWorldSpot = null;
    worldMapCatalogSig = catalogSignature();
    panel.setScene(scene);
    exposeScene();

    if (travelTo) {
      const fromKey = travelFrom || viewedScene || residentScene;
      pendingTravel = { fromKey, toKey: travelTo, follow, token, preserveFollow };
      updateWorldMapUI();
      const walking = mapAdapter.travelBetween(fromKey, travelTo, () => {
        if (signal?.aborted || token !== generation) return;
        finishTravel();
      });
      if (walking && pendingTravel?.token === token) setSystemFollow(true);
    } else {
      pendingTravel = null;
      if (mapShowsResident() && !residentScene && latest?.spot) {
        const initPoseOpts = {
          ...(latest.bedPose ? { bedPose: latest.bedPose } : {}),
          ...(latest.petPosture ? { petPosture: latest.petPosture } : {}),
        };
        mapAdapter.startAt(latest.spot, initPoseOpts);
      } else {
        mapAdapter.startAt(mapResident);
      }
      if (mapResident !== null && host.isFollow()) host.syncFollow();
      const pres = mapShowsResident() ? mapAdapter.getPresence() : { room: '', spot: '' };
      if (autoFocus && mapShowsResident() && !residentScene && pres.spot && (latest || options.preview || source === 'demo')) {
        focusLiveableWorldSpot(mapAdapter, pres.spot, { focusCamera: true });
      }
      const resMeta = scenes.find(residentScene);
      const worldSpotLabel = mountedWorldManifest?.spots?.find(s => s.id === pres.spot)?.label;
      state = {
        ...pres,
        fallbackWhere: !mapShowsResident() ? `在${worldMapName(residentMapTheme)}` :
          pres.outdoor ? (worldSpotLabel || '户外广场') : !pres.room && resMeta ? `${sceneName(resMeta.name)}（未摆在本世界）` : '',
        activity: latest?.activity || state?.activity || '',
        emoji: latest?.emoji || state?.emoji || '',
        since: state?.since || new Date(),
      };
      renderCurrentStatus();
      if (mapShowsResident() && !residentScene && pres.spot && source === 'demo') logArrival();
      updateWorldMapUI();
    }
    updateSceneControls();
    return true;
  }

  function closeWorldMap(targetKey = viewedScene || residentScene) {
    closeThemePopover();
    const dest = targetKey || scenes.catalog().defaultScene || scenes.catalog().scenes[0]?.key;
    if (!dest) return;
    const wasTravel = pendingTravel;
    if (inWorldMap) {
      scene.cancelTravel?.();
      host.captureWorldBackdrop?.(dest);
    }
    pendingTravel = null;
    updateWorldMapUI();
    if (wasTravel) setSystemFollow(Boolean(wasTravel.preserveFollow && dest === residentScene));
    // 浏览建筑时，仅在伙伴实际所在的场景显示角色。
    void viewScene(dest, { follow: dest === residentScene, snap: true, forceReload: true });
  }

  function travelToScene(targetKey, { follow = false, summonOnArrive = false } = {}) {
    if (!scenes.find(targetKey)) return;
    if (inWorldMap) {
      const token = ++generation;
      const preserveFollow = pendingTravel ? pendingTravel.preserveFollow : host.isFollow();
      const fromKey = scene.getPresence?.().room || residentScene || viewedScene;
      pendingTravel = { fromKey, toKey: targetKey, follow, summonOnArrive, token, preserveFollow };
      updateWorldMapUI();
      const walking = scene.travelBetween?.(fromKey, targetKey, () => {
        if (signal?.aborted || token !== generation) return;
        finishTravel();
      });
      if (walking && pendingTravel?.token === token) setSystemFollow(true);
      else if (!walking) finishTravel();
    } else {
      openWorldMap({ travelFrom: residentScene || viewedScene, travelTo: targetKey, follow });
    }
  }

  let pendingSceneView = null;

  function viewScene(key, opts = {}) {
    const follow = opts.follow ?? followingResidentScene;
    if (pendingSceneView?.key === key && pendingSceneView.follow === follow && pendingSceneView.generation === generation && !opts.refresh) {
      return pendingSceneView.promise;
    }
    const promise = loadSceneView(key, { ...opts, follow });
    const request = { key, follow, generation, promise };
    pendingSceneView = request;
    const clear = () => { if (pendingSceneView === request) pendingSceneView = null; };
    void promise.then(clear, clear);
    return promise;
  }

  async function loadSceneView(key, { follow, snap = false, refresh = false, forceReload = false }) {
    const token = ++generation;
    const shouldFollow = Boolean(follow && key === residentScene);
    env.clearTimeout(demoTimer);
    if (refresh || !scenes.find(key)) await scenes.refresh();
    if (signal?.aborted || token !== generation) return false;
    const manifest = scenes.find(key);
    sceneError = '';
    if (!manifest || (shouldFollow && latest?.spot && !manifest.builtin && !manifest.spots.some(s => s.id === latest.spot))) {
      if (shouldFollow) {
        state = { ...state, activity: '', emoji: '', unavailable: true };
        renderCurrentStatus();
      }
      updateSceneControls();
      return false;
    }
    const switching = forceReload || inWorldMap || key !== viewedScene || manifest.revision !== viewedRevision || Boolean(manifest.render?.trusted) !== viewedTrusted;
    if (switching) {
      try {
        const loaded = await scenes.load(manifest);
        if (signal?.aborted || token !== generation) return false;
        const next = mount(loaded, manifest, { ...options, noIntro: true });
        try {
          await waitForSceneReady(next);
        } catch (error) {
          next?.dispose?.();
          throw error;
        }
        if (signal?.aborted || token !== generation) {
          next?.dispose?.();
          return false;
        }
        const worldContext = resolveSceneWorldContext(worldMapTheme, scenes.catalog().scenes, key);
        replaceSceneAdapter(next, { sceneKey: key, worldContext });
        inWorldMap = false;
        pendingTravel = null;
        followingResidentScene = shouldFollow;
        if (!shouldFollow) pendingCues.length = 0;
        viewedScene = key;
        viewedRevision = manifest.revision;
        viewedTrusted = Boolean(manifest.render?.trusted);
        state = { ...scene.getPresence(), activity: '', emoji: '', since: new Date() };
        panel.setScene(scene);
        exposeScene();
        updateWorldMapUI();
        if (followingResidentScene && latest) {
          showLocation(latest, true);
          if (host.isFollow()) host.syncFollow();
          if (!snap) logArrival();
        } else {
          if (!followingResidentScene && host.isFollow()) setSystemFollow(false);
          scene.startAt(scene.descriptor.defaultSpot);
          if (followingResidentScene && host.isFollow()) host.syncFollow();
        }
      } catch (error) {
        if (signal?.aborted || token !== generation) return false;
        sceneError = `「${sceneName(manifest.name)}」打开失败，已保留当前画面。`;
        console.warn(sceneError, error);
        updateSceneControls();
        scheduleDemo();
        return false;
      }
    } else {
      followingResidentScene = shouldFollow;
      if (shouldFollow && latest) {
        state.unavailable = false;
        showLocation(latest, snap);
        if (host.isFollow()) host.syncFollow();
      } else if (!shouldFollow) {
        pendingCues.length = 0;
        if (host.isFollow()) setSystemFollow(false);
        scene.startAt(scene.descriptor.defaultSpot, {});
      }
    }
    if (!followingResidentScene) {
      const resMeta = scenes.find(residentScene);
      panel.renderBrowseStatus({
        browsedName: sceneName(manifest.name),
        residentName: resMeta ? sceneName(resMeta.name) : residentScene,
      });
    } else if (scene.getPresence().arrived) {
      renderCurrentStatus();
    }
    updateSceneControls();
    scheduleDemo();
    return true;
  }

  function deliverCue(st, maxAgeMs = 8000) {
    if (!st.say && !st.act && typeof st.mouthOpen !== 'number') return;
    const at = st.sayAt || st.updatedAt;
    if (at && !(Math.abs(Date.now() - Date.parse(at)) < maxAgeMs)) return;
    if (st.saySeq !== undefined && (st.say || st.act)) {
      const cue = st.saySeq + ':' + at;
      if (cue === lastCue) return;
      lastCue = cue;
    }
    character.applyState({ say: st.say, act: st.act, mouthOpen: st.mouthOpen });
  }

  async function applyState(input) {
    if (signal?.aborted || !input || typeof input !== 'object') return;
    const st = input.xiaoyu || input.house || input;
    panel.setCompanionAvatar(st.avatarRev || '');
    if (st.botName) {
      panel.setOwnerName(st.botName);
      sandboxChat?.setBotName(st.botName);
    }
    if (st.mode === 'demo' && !options.preview) {
      disconnected = false;
      latest = null;
      residentMapTheme = null;
      pendingCues.length = 0;
      source = 'demo';
      if (inWorldMap) updateThemeBar();
      updateSceneControls();
      scheduleDemo();
      return;
    }
    const wasLive = Boolean(latest);
    const priorTheme = residentMapTheme;
    const reportedTheme = st.activeMapTheme || st.defaultMapTheme;
    if (typeof reportedTheme === 'string' && WORLD_THEME_ID_RE.test(reportedTheme)) {
      residentMapTheme = reportedTheme;
      if (!getWorldManifest(reportedTheme)) void refreshScenes();
    }
    const changedWorld = priorTheme !== null && priorTheme !== residentMapTheme;
    disconnected = false;
    lastLiveUpdate = new Date();
    latest = st;
    const previousResident = residentScene;
    const nextResident = st.scene ?? '';
    if (changedWorld || nextResident !== residentScene) pendingCues.length = 0;
    residentScene = nextResident;
    if (!nextResident) followingResidentScene = true;
    if (followingResidentScene && (st.say || st.act || typeof st.mouthOpen === 'number')) {
      pendingCues.push(st);
      if (pendingCues.length > 32) pendingCues.shift();
    }
    source = options.preview ? 'preview' : 'live';
    if (!mapThemePinnedByUser && getWorldManifest(residentMapTheme) && residentMapTheme !== worldMapTheme) {
      if (inWorldMap) openWorldMap({ theme: residentMapTheme });
      else worldMapTheme = residentMapTheme;
    }
    if (!nextResident && !inWorldMap) openWorldMap({ theme: worldMapTheme });
    if (inWorldMap) {
      updateThemeBar();
      character.applyState({ ...st, say: undefined, act: undefined, mouthOpen: undefined });
      if (st.weather) scene.setWeather?.(st.weather);
    }
    if (inWorldMap && !nextResident) {
      pendingTravel = null;
      const here = mapShowsResident();
      const spotId = here && typeof st.spot === 'string' ? st.spot : '';
      const bedOpts = {
        ...(st.bedPose ? { bedPose: st.bedPose } : {}),
        ...(st.petPosture ? { petPosture: st.petPosture } : {}),
      };
      let shouldLogLiveSpot = false;
      if (here && spotId) {
        if (previousResident || changedWorld || !wasLive) {
          scene.cancelTravel?.();
          scene.setResidentKey?.('', spotId, bedOpts);
          inspectedWorldSpot = null;
          panel?.clearWorldSpotSelection?.();
          focusLiveableWorldSpot(scene, spotId, { focusCamera: true });
          shouldLogLiveSpot = true;
        } else if (typeof scene.applyTarget === 'function') {
          const currentSpot = scene.getPresence?.().worldSpot || scene.getPresence?.().spot;
          const spotChanged = currentSpot !== spotId;
          scene.applyTarget(spotId, bedOpts);
          if (spotChanged) {
            inspectedWorldSpot = null;
            panel?.clearWorldSpotSelection?.();
            syncLiveableWorldCutaway(scene, { residentSpotId: spotId, inspectSpotId: null });
            shouldLogLiveSpot = !scene.isTraveling?.();
          }
        } else {
          const prevSpot = scene.getPresence?.().worldSpot || scene.getPresence?.().spot;
          scene.setResidentKey?.('', spotId, bedOpts);
          inspectedWorldSpot = null;
          panel?.clearWorldSpotSelection?.();
          syncLiveableWorldCutaway(scene, { residentSpotId: spotId, inspectSpotId: null });
          shouldLogLiveSpot = prevSpot !== spotId;
        }
      } else {
        scene.cancelTravel?.();
        scene.setResidentKey?.(here ? '' : null);
      }
      const worldSpotLabel = mountedWorldManifest?.spots?.find(s => s.id === (spotId || scene.getPresence?.().spot))?.label;
      state = {
        ...scene.getPresence(),
        ...(here && spotId ? { spot: spotId } : {}),
        fallbackWhere: here ? (worldSpotLabel || '户外广场') : '在' + worldMapName(residentMapTheme),
        activity: st.activity || '', emoji: st.emoji || '', since: st.since ? new Date(st.since) : null,
      };
      if (shouldLogLiveSpot) logArrival();
      if (here) for (const cue of pendingCues.splice(0)) deliverCue(cue);
      if (here && host.isFollow() && (previousResident || changedWorld)) host.syncFollow();
      renderCurrentStatus();
      updateWorldMapUI();
      updateSceneControls();
      return;
    }
    if (inWorldMap && followingResidentScene && !previousResident && mapShowsResident() && !st.sceneUnavailable) {
      const ok = await viewScene(nextResident, { snap: true, refresh: !scenes.find(nextResident) });
      if (ok && latest === st) for (const cue of pendingCues.splice(0)) deliverCue(cue);
      if (ok || latest !== st) return;
    }
    if (inWorldMap && (!mapShowsResident() || changedWorld)) {
      const here = mapShowsResident();
      scene.cancelTravel?.();
      pendingTravel = null;
      scene.setResidentKey?.(here ? residentScene : null);
      if (here && followingResidentScene) viewedScene = residentScene;
      const pres = here ? scene.getPresence() : { room: '', spot: '' };
      state = {
        ...pres,
        fallbackWhere: here ? '' : `在${worldMapName(residentMapTheme)}`,
        activity: st.activity || '', emoji: st.emoji || '', since: st.since ? new Date(st.since) : null,
      };
      if (here && host.isFollow()) host.syncFollow();
      renderCurrentStatus();
      updateWorldMapUI();
      updateSceneControls();
      return;
    }
    if (followingResidentScene) {
      const catalogScenes = scenes.catalog().scenes;
      const canScenicWalk = wasLive && !changedWorld && mapShowsResident() && !options.shot && !inWorldMap && viewedScene && nextResident !== viewedScene &&
        scenes.find(viewedScene) && scenes.find(nextResident) &&
        resolveSceneWorldContext(worldMapTheme, catalogScenes, viewedScene).placed &&
        resolveSceneWorldContext(worldMapTheme, catalogScenes, nextResident).placed;
      if (canScenicWalk) {
        openWorldMap({ travelFrom: viewedScene, travelTo: nextResident, follow: true });
      } else if (inWorldMap) {
        const pres = scene.getPresence?.();
        const activeKey = pres?.targetRoom || pres?.room;
        const onThisMap = scene.getRooms?.().some(r => !r.isCopy && r.id === nextResident);
        if (onThisMap && nextResident !== activeKey && scenes.find(nextResident)) {
          travelToScene(nextResident, { follow: true });
        } else if (!onThisMap) {
          scene.cancelTravel?.();
          pendingTravel = null;
          updateWorldMapUI();
          const resMeta = scenes.find(residentScene);
          state = {
            ...state,
            room: '',
            spot: '',
            fallbackWhere: resMeta ? `${sceneName(resMeta.name)}（未摆在本世界）` : '',
            activity: latest?.activity || '',
            emoji: latest?.emoji || '',
          };
          renderCurrentStatus();
        }
        scene.setResidentKey?.(residentScene);
        updateSceneControls();
      } else {
        const ok = await viewScene(residentScene, { snap: changedWorld || !wasLive && residentScene !== viewedScene,
          refresh: st.sceneUnavailable === true || !scenes.find(residentScene) });
        if (ok && latest === st) for (const cue of pendingCues.splice(0)) deliverCue(cue);
      }
    } else {
      if (inWorldMap) scene.setResidentKey?.(mapShowsResident() ? residentScene : null);
      updateSceneControls();
    }
  }

  async function refreshScenes({ packEvent = false, skipPacks = false } = {}) {
    const prevSig = catalogSignature();
    const [, manifestRefresh] = await Promise.all([
      scenes.refresh(),
      refreshWorldManifests().catch(() => ({ changedIds: [], removedIds: [] })),
    ]);
    if (signal?.aborted) return;
    const nextSig = catalogSignature();
    const catalogChanged = nextSig !== prevSig;
    const manifestChanged = manifestRefresh.changedIds.length > 0 || manifestRefresh.removedIds.length > 0;
    if (options.preview && !skipPacks && (packEvent || catalogChanged || manifestChanged)) void previewUI?.refreshPacks({ silent: true });
    const autoTheme = !mapThemePinnedByUser && getWorldManifest(residentMapTheme) ? residentMapTheme : null;
    if (manifestChanged) {
      if (!inWorldMap) worldMapTheme = autoTheme ?? normalizeWorldMapTheme(worldMapTheme);
      updateWorldMapUI();
    }
    if (!options.preview) {
      const layRes = await hydrateSharedWorldLayout({ preview: false }).catch(() => null);
      if (signal?.aborted) return;
      if (layRes?.loaded && layRes.updatedAt && layRes.updatedAt !== lastLiveLayoutUpdatedAt) {
        lastLiveLayoutUpdatedAt = layRes.updatedAt;
        if (inWorldMap) {
          scene.reloadFromLayoutStore?.();
          panel?.syncAfterHistory?.();
          exposeScene();
        }
      }
    }
    if (inWorldMap) {
      if (!pendingTravel && (mountedWorldManifest !== getWorldManifest(worldMapTheme) || (autoTheme && autoTheme !== worldMapTheme))) {
        openWorldMap({ theme: autoTheme ?? worldMapTheme });
        updateSceneControls();
        return;
      }
      if (nextSig !== worldMapCatalogSig || manifestChanged) {
        worldMapCatalogSig = nextSig;
        scene.syncCatalog?.(scenes.catalog().scenes, mapShowsResident() ? residentScene : null);
        host.setViewTarget(scene);
        panel.setScene(scene);
        exposeScene();
        updateWorldMapUI();
      }
      updateSceneControls();
      return;
    }
    if (!scenes.catalog().scenes.length && !residentScene) {
      followingResidentScene = true;
      openWorldMap({ theme: worldMapTheme });
      return;
    }
    if (followingResidentScene && latest) {
      const wasUnavailable = state.unavailable;
      const item = scenes.find(residentScene);
      if (!item || viewedScene !== residentScene || viewedRevision !== item.revision || Boolean(item.render?.trusted) !== viewedTrusted || wasUnavailable) {
        await viewScene(residentScene, { snap: true });
        return;
      }
    } else if (scenes.find(viewedScene)?.revision !== viewedRevision || Boolean(scenes.find(viewedScene)?.render?.trusted) !== viewedTrusted) {
      const item = scenes.find(viewedScene) ?? scenes.find(scenes.catalog().defaultScene) ?? scenes.catalog().scenes[0];
      if (item) {
        await viewScene(item.key ?? item.id, { snap: true });
        return;
      }
    }
    updateSceneControls();
  }

  async function previewRequest(path, body) {
    try {
      const response = await env.apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '请求失败');
      return result;
    } catch (error) {
      sceneError = error.message;
      updateSceneControls();
      return null;
    }
  }
  function previewPatch(body) {
    return previewRequest('/api/preview/state', body);
  }

  sceneSelect.onchange = () => {
    const dest = sceneSelect.value;
    const wasTravel = pendingTravel;
    if (inWorldMap && dest) host.captureWorldBackdrop?.(dest);
    if (wasTravel) {
      pendingTravel = null;
      setSystemFollow(Boolean(wasTravel.preserveFollow && dest === residentScene));
    }
    void viewScene(dest, { follow: dest === residentScene, snap: true });
  };
  returnButton.onclick = () => {
    if (!residentScene) {
      followingResidentScene = true;
      openWorldMap({ theme: residentMapTheme || worldMapTheme });
      return;
    }
    void viewScene(residentScene, { follow: true, snap: true, refresh: true });
  };
  if ($('#previewSummonBtn')) {
    $('#previewSummonBtn').onclick = async () => {
      if (!options.preview || !viewedScene) return;
      followingResidentScene = true;
      residentScene = viewedScene;
      await previewPatch({ scene: viewedScene });
    };
  }
  $('#previewControls').hidden = !options.preview;
  if (options.preview) {
    let pendingTrustToken = null;
    let pendingTrustLabel = '';
    let pendingBatchQueue = [];
    let importing = false;
    let importOpSeq = 0;
    let packCatalog = [];
    let worldCatalog = [];
    let candidateWorlds = [];
    let renderedWorldCandidates, renderedWorldCandidatesBusy;
    let syncableCandCount = 0;
    let libraryRefreshSeq = 0;
    let worldFilter = 'all';
    let packCatalogLoaded = false;
    let packSearchQuery = '';
    let packFilter = 'all';
    let packLibTab = 'packs';
    let candidatesMetaByKey = new Map();
    let activePlaceTarget = null;
    let activePlaceMode = 'copy';

    const backdrop = $('#packLibraryBackdrop');
    const packLibBtn = $('#packLibraryBtn');
    const trustBox = $('#previewTrustBox');
    const trustMsg = $('#previewTrustMsg');
    const trustAllowBtn = $('#previewTrustAllow');
    const trustDataBtn = $('#previewTrustData');
    const trustCancelBtn = $('#previewTrustCancel');
    const noticeEl = $('#packLibNotice');
    const zipInput = $('#previewZipInput');
    const folderInput = $('#previewFolderInput');
    const dropZone = $('#previewDropZone');
    const searchInput = $('#packSearchInput');
    const worldSearchInput = $('#worldPackSearchInput');

    const STATUS_META = {
      installed: { label: '已同步', cls: 'imported' },
      imported: { label: '待同步', cls: 'changed' },
      changed: { label: '有更新', cls: 'changed' },
      builtin: { label: '已内置', cls: 'builtin' },
      new: { label: '未导入', cls: 'new' },
    };

    function isPackLibraryOpen() {
      return Boolean(backdrop && !backdrop.classList.contains('hidden'));
    }

    function showPackNotice(msg, isErr = false) {
      if (!noticeEl) return;
      noticeEl.textContent = msg || '';
      noticeEl.hidden = !msg;
      noticeEl.classList.toggle('err', Boolean(isErr));
    }

    function setTrustButtonsDisabled(disabled) {
      if (trustAllowBtn) trustAllowBtn.disabled = disabled;
      if (trustDataBtn) trustDataBtn.disabled = disabled;
      if (trustCancelBtn) trustCancelBtn.disabled = disabled;
    }

    function readBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') resolve(reader.result.slice(reader.result.indexOf(',') + 1));
          else reject(reader.error || new Error(file.name));
        };
        reader.readAsDataURL(file);
      });
    }

    function clearTrustPrompt(notifyServer = false) {
      const token = pendingTrustToken;
      pendingTrustToken = null;
      pendingTrustLabel = '';
      if (trustBox) trustBox.hidden = true;
      setTrustButtonsDisabled(false);
      if (notifyServer && token) void previewRequest('/api/preview/import/discard', { token });
    }

    function renderPackPlaceBar() {
      const bar = $('#packPlaceBar');
      const titleEl = $('#packPlaceTitle');
      const slotsEl = $('#packPlaceSlots');
      if (!bar || !slotsEl) return;
      if (!activePlaceTarget || !inWorldMap || typeof scene.getEmptyPlots !== 'function') {
        bar.hidden = true;
        return;
      }
      bar.hidden = false;
      if (titleEl) titleEl.textContent = `📍 把「${activePlaceTarget.title}」摆到空位`;
      bar.querySelectorAll('[data-place-mode]').forEach(btn => {
        btn.classList.toggle('on', btn.dataset.placeMode === activePlaceMode);
      });
      const emptyPlots = scene.getEmptyPlots?.() || [];
      slotsEl.replaceChildren();
      if (!emptyPlots.length) {
        const hint = document.createElement('span');
        hint.className = 'hint';
        hint.style.margin = '0';
        hint.textContent = '当前地图暂无空预留位，可直接点右侧新建一个：';
        const newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.className = 'pack-slot-chip';
        newBtn.textContent = '+ 新建中型空位 (12×12m)';
        newBtn.onclick = () => {
          const created = scene.createPlot?.({ sizePreset: 'M' });
          if (created) {
            panel?.syncAfterHistory?.();
            renderPackPlaceBar();
          }
        };
        slotsEl.append(hint, newBtn);
        return;
      }
      for (const p of emptyPlots) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pack-slot-chip';
        chip.dataset.plotId = p.id;
        const b = document.createElement('span');
        b.textContent = p.id;
        const sm = document.createElement('small');
        sm.textContent = `${p.zoneName} ${Math.round(p.width)}×${Math.round(p.depth)}m`;
        chip.append(b, sm);
        chip.onclick = () => {
          const isUnplaced = (scene.getUnplacedScenes?.() || []).some(
            u => u.key === activePlaceTarget.key || u.id === activePlaceTarget.key,
          );
          const copy = isUnplaced ? false : (activePlaceMode === 'copy');
          const placed = scene.placeSceneOnPlot?.(activePlaceTarget.key, p.id, { copy });
          if (placed) {
            panel?.syncAfterHistory?.();
            exposeScene();
            showPackNotice(placed.isCopy
              ? `✓ 已在 ${p.id} 复刻一栋「${activePlaceTarget.title}」（可继续点下一块空位连铺）`
              : `✓ 已将「${activePlaceTarget.title}」放入 ${p.id}`);
            renderPackPlaceBar();
          }
        };
        slotsEl.append(chip);
      }
    }

    function openPackPlacePicker(sceneKey, title) {
      if (!inWorldMap) {
        showPackNotice('请先打开 3D 世界地图再投放到空位');
        return;
      }
      const isUnplaced = (scene.getUnplacedScenes?.() || []).some(u => u.key === sceneKey || u.id === sceneKey);
      activePlaceMode = isUnplaced ? 'move' : 'copy';
      activePlaceTarget = { key: sceneKey, title };
      renderPackPlaceBar();
    }

    function focusOrViewScene(key) {
      if (!key) return;
      closePackLibrary();
      if (inWorldMap) {
        if (scene.getRooms?.().some(r => r.id === key)) {
          panel.selectRoom(key);
        } else {
          closeWorldMap(key);
        }
      } else {
        void viewScene(key, { follow: key === residentScene, snap: true });
      }
    }

    function pendingWorkspacePacks(catalog) {
      return catalog.filter(pack => !pack.error && pack.path && ['new', 'changed'].includes(pack.status));
    }

    function currentPackCatalog() {
      if (packLibTab === 'packs') return packCatalog;
      if (packLibTab === 'worlds') return worldCatalog;
      return [];
    }

    function updatePackBadges() {
      const allPacks = [...packCatalog, ...worldCatalog];
      const total = allPacks.length;
      const pendingCount = pendingWorkspacePacks(allPacks).length;
      const syncedCount = allPacks.filter(p => !p.error && ['installed', 'builtin'].includes(p.status)).length;
      const pendingWorldCount = candidateWorlds.length;
      const importedCount = scenes.catalog().scenes.filter(s => s.candidate).length + pendingWorldCount;
      const pendingSyncCount = syncableCandCount + pendingWorldCount;
      setPendingCandidateCount(pendingSyncCount);

      const badge = $('#packLibBadge');
      badge.textContent = pendingSyncCount ? pendingSyncCount + ' 待同步' : pendingCount ? pendingCount + ' 新' : String(total);
      badge.classList.toggle('hidden', !total && !pendingSyncCount);
      const counts = ['共 ' + total + ' 个', '已同步 ' + syncedCount + ' 个'];
      if (pendingSyncCount) counts.push(pendingSyncCount + ' 个待同步');
      if (pendingCount) counts.push(pendingCount + ' 个可导入/更新');
      const text = counts.join(' · ');
      $('#panelPackLibMeta').textContent = packCatalogLoaded ? text : '全中文封面 · 导入管理';
      $('#packLibSummary').textContent = packCatalogLoaded ? text : '正在读取成品包…';

      const tabPendingCount = pendingWorkspacePacks(currentPackCatalog()).length;
      const importAllBtn = $('#packImportAllBtn');
      importAllBtn.hidden = !tabPendingCount;
      importAllBtn.disabled = importing;
      importAllBtn.textContent = importing ? '⏳ 导入中…' : '⬇ 批量导入 (' + tabPendingCount + ')';

      $('#packCandTabCount').textContent = importedCount ? '(' + importedCount + ')' : '';
      const worldCount = worldCatalog.length ? '(' + worldCatalog.length + ')' : '';
      $('#worldPackTabBadge').textContent = pendingWorldCount ? '(' + pendingWorldCount + ' 待同步)' : worldCount;
      $('#previewClear').disabled = !importedCount || importing;

      const sync = getSyncState();
      $('#worldPackSyncBar').hidden = !pendingWorldCount;
      $('#worldPackSyncText').textContent = pendingWorldCount + ' 个世界包待同步';
      const syncBtn = $('#worldPackSyncBtn');
      syncBtn.textContent = sync.conflictPending ? '⚠ 仍以此版覆盖同步' : '⬆ 同步到雨的世界';
      syncBtn.disabled = importing || sync.status === 'saving';
      $('#worldPackClearBtn').disabled = importing || sync.status === 'saving';
    }

    function buildCoverBox(coverUrl, title, plotLabel, statusLabel, statusCls) {
      const coverWrap = document.createElement('div');
      coverWrap.className = 'pack-cover-wrap';
      if (coverUrl) {
        const img = document.createElement('img');
        img.src = env.assetUrl(coverUrl);
        img.alt = title;
        img.loading = 'lazy';
        img.onerror = () => {
          img.remove();
          const ph = document.createElement('div');
          ph.className = 'pack-cover-ph';
          ph.textContent = title;
          coverWrap.prepend(ph);
        };
        coverWrap.append(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'pack-cover-ph';
        ph.textContent = title;
        coverWrap.append(ph);
      }
      if (plotLabel) {
        const pt = document.createElement('span');
        pt.className = 'pack-plot-tag';
        pt.textContent = `📍 ${plotLabel}`;
        coverWrap.append(pt);
      }
      if (statusLabel) {
        const st = document.createElement('span');
        st.className = `pack-status-pill ${statusCls || 'new'}`;
        st.textContent = statusLabel;
        coverWrap.append(st);
      }
      return coverWrap;
    }

    function worldTitle(world) {
      return [world.icon, world.nameZh || world.nameEn || world.id || world.name].filter(Boolean).join(' ');
    }

    function focusWorld(id) {
      closePackLibrary();
      mapThemePinnedByUser = true;
      openWorldMap({ theme: id });
    }

    function makeWorldCard(world, candidateOnly = false) {
      const title = worldTitle(world);
      const status = candidateOnly ? 'imported' : world.status;
      const { label, cls } = world.error ? { label: '解析失败', cls: 'err' }
        : status === 'builtin' ? { label: '内置', cls: 'builtin' }
        : STATUS_META[status] || STATUS_META.new;
      const card = document.createElement('article');
      card.className = 'pack-card pack-world-card';
      const tag = world.error ? '' : (world.districtCount || 0) + ' 片区 · ' + (world.plotCount || 0) + ' 地块';
      const cover = buildCoverBox(world.coverUrl, title, tag, label, cls);
      const body = document.createElement('div');
      body.className = 'pack-card-body';
      const name = document.createElement('div');
      name.className = 'pack-card-title';
      name.textContent = title;
      const info = document.createElement('div');
      info.className = 'pack-card-sub';
      const details = [(world.walkNodeCount || 0) + ' 个路点'];
      if (!candidateOnly) details.push(Math.max(1, Math.round((world.size || 0) / 1024)) + ' KB');
      details.push('纯数据');
      info.textContent = world.error ? world.file : details.join(' · ');
      const about = document.createElement('div');
      about.className = 'pack-card-id pack-card-about';
      about.textContent = world.error || world.about || world.id;
      about.title = world.error || [world.id, world.about].filter(Boolean).join(' · ');
      const actions = document.createElement('div');
      actions.className = 'pack-card-actions';
      const action = (text, click, { className = '', disabled = false } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.textContent = text;
        btn.disabled = disabled;
        if (click) btn.onclick = click;
        actions.append(btn);
      };
      const primary = { className: 'primary' };
      const importWorld = (text, className = '') => action(text, () => {
        void importPackByPath(world.path, title, 'world');
      }, { className, disabled: importing });

      if (world.error) {
        action('包文件异常', null, { disabled: true });
      } else if (status === 'new') {
        importWorld('一键导入预览', 'primary');
      } else {
        if (status === 'changed') importWorld('更新导入', 'primary');
        action('切到此世界', () => focusWorld(world.id), status === 'changed' ? {} : primary);
        if (world.hasWalkRoutes && ['installed', 'imported'].includes(status)) {
          action('第一人称', () => {
            allowInAppNavigation();
            if (env.embedded) env.navigateMode('visit', new URL(firstPersonVisitHref(world.id), location.href).searchParams);
          else location.href = firstPersonVisitHref(world.id);
          });
        }
        if (status === 'installed') importWorld('导预览');
        if (status === 'imported') {
          if (!candidateOnly) importWorld('重导');
          action('移除', () => { void removeWorldCandidate(world, title); }, { className: 'danger', disabled: importing });
        }
        if (status === 'builtin') action('内置不可覆盖', null, { disabled: true });
      }

      body.append(name, info, about, actions);
      card.append(cover, body);
      return card;
    }

    function renderWorldCards(box, worlds, emptyText, candidateOnly = false) {
      if (!box) return;
      if (worlds.length) box.replaceChildren(...worlds.map(world => makeWorldCard(world, candidateOnly)));
      else {
        const empty = document.createElement('div');
        empty.className = 'pack-empty';
        empty.textContent = emptyText;
        box.replaceChildren(empty);
      }
    }

    function renderWorldCatalog() {
      if (!isPackLibraryOpen() || packLibTab !== 'worlds') return;
      const query = worldSearchInput.value.trim().toLowerCase();
      const filtered = worldCatalog.filter(world => {
        if (worldFilter === 'imported' && !['imported', 'installed', 'builtin'].includes(world.status)) return false;
        if (!['all', 'imported'].includes(worldFilter) && world.status !== worldFilter) return false;
        return [world.nameZh, world.nameEn, world.id, world.about, world.file]
          .filter(Boolean).join(' ').toLowerCase().includes(query);
      });
      const empty = !packCatalogLoaded ? '正在读取世界包…' : worldCatalog.length
        ? '没有匹配的世界包' : '工作区暂无世界包，可在「本地导入」中选择一个包。';
      renderWorldCards($('#previewWorldsBox'), filtered, empty);
    }

    function renderLibrary() {
      updatePackBadges();
      renderPackCatalog();
      renderWorldCatalog();
      renderCandidates();
    }

    function renderPackCatalog() {
      if (!isPackLibraryOpen() || packLibTab !== 'packs') return;
      const box = $('#previewPacksBox');
      if (!box) return;
      const q = packSearchQuery.trim().toLowerCase();
      const filtered = packCatalog.filter(pk => {
        if (packFilter === 'new' && pk.status !== 'new') return false;
        if (packFilter === 'imported' && pk.status !== 'imported' && pk.status !== 'installed' && pk.status !== 'builtin') return false;
        if (packFilter === 'changed' && pk.status !== 'changed') return false;
        if (!q) return true;
        const hay = [pk.nameZh, pk.nameEn, pk.id, pk.name, pk.file, pk.targetPlot, pk.zone].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });

      box.replaceChildren();
      if (!packCatalogLoaded) {
        const el = document.createElement('div');
        el.className = 'pack-empty';
        el.textContent = '正在读取成品包封面与中文信息…';
        box.append(el);
        return;
      }
      if (!filtered.length) {
        const el = document.createElement('div');
        el.className = 'pack-empty';
        el.textContent = packCatalog.length ? '没有匹配当前筛选或搜索关键词的场景包' : '世界包工作区/成品包/ 暂无 .zip 文件';
        box.append(el);
        return;
      }

      for (const pk of filtered) {
        const card = document.createElement('article');
        card.className = 'pack-card';
        card.dataset.packFile = pk.file || pk.name;

        const title = pk.nameZh || pk.nameEn || pk.name;
        const meta = pk.error
          ? { label: '解析失败', cls: 'err' }
          : (STATUS_META[pk.status] || STATUS_META.new);
        const coverWrap = buildCoverBox(pk.coverUrl, title, pk.targetPlot, meta.label, meta.cls);

        const body = document.createElement('div');
        body.className = 'pack-card-body';

        const titleEl = document.createElement('div');
        titleEl.className = 'pack-card-title';
        titleEl.textContent = title;

        const subEl = document.createElement('div');
        subEl.className = 'pack-card-sub';
        const bits = [];
        if (pk.scenes?.length > 1) bits.push(`含 ${pk.scenes.length} 个场景`);
        if (pk.roomCount) bits.push(`${pk.roomCount} 个区域`);
        if (pk.spotCount) bits.push(`${pk.spotCount} 个点位`);
        bits.push(`${Math.max(1, Math.round((pk.size || 0) / 1024))} KB`);
        bits.push(pk.hasScripts ? '含脚本' : '纯数据');
        subEl.textContent = bits.join(' · ');

        const idEl = document.createElement('div');
        idEl.className = 'pack-card-id';
        idEl.textContent = pk.error ? `⚠ ${pk.error}` : `标识：${pk.id || pk.name}`;
        idEl.title = pk.path || pk.file || '';

        const actions = document.createElement('div');
        actions.className = 'pack-card-actions';

        if (pk.error) {
          const badBtn = document.createElement('button');
          badBtn.type = 'button';
          badBtn.disabled = true;
          badBtn.textContent = '包文件异常';
          actions.append(badBtn);
        } else if (pk.status === 'imported') {
          const targetKey = pk.candidateKey || pk.id;
          if (inWorldMap) {
            const placeBtn = document.createElement('button');
            placeBtn.type = 'button';
            placeBtn.className = 'primary';
            placeBtn.textContent = '+ 摆到空位';
            placeBtn.title = '选择任意空预留位直接复刻或移入（无需拖拽）';
            placeBtn.onclick = () => openPackPlacePicker(targetKey, title);
            actions.append(placeBtn);
          }
          const viewBtn = document.createElement('button');
          viewBtn.type = 'button';
          if (!inWorldMap) viewBtn.className = 'primary';
          viewBtn.textContent = inWorldMap ? '定位' : '查看场景';
          viewBtn.onclick = () => focusOrViewScene(targetKey);
          actions.append(viewBtn);

          if (!inWorldMap) {
            const reBtn = document.createElement('button');
            reBtn.type = 'button';
            reBtn.textContent = '重导';
            reBtn.disabled = importing;
            reBtn.onclick = () => { void importPackByPath(pk.path, title); };
            actions.append(reBtn);
          }

          if (pk.candidateKey) {
            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'danger';
            rmBtn.textContent = '移除';
            rmBtn.disabled = importing;
            rmBtn.onclick = () => { void removeCandidateByKey(pk.candidateKey, title); };
            actions.append(rmBtn);
          }
        } else if (pk.status === 'changed') {
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'primary';
          upBtn.textContent = '更新导入';
          upBtn.disabled = importing;
          upBtn.onclick = () => { void importPackByPath(pk.path, title); };
          actions.append(upBtn);

          if (pk.candidateKey) {
            const viewBtn = document.createElement('button');
            viewBtn.type = 'button';
            viewBtn.textContent = '查看当前';
            viewBtn.onclick = () => focusOrViewScene(pk.candidateKey);
            actions.append(viewBtn);
          }
        } else if (pk.status === 'builtin' || pk.status === 'installed') {
          if (inWorldMap) {
            const placeBtn = document.createElement('button');
            placeBtn.type = 'button';
            placeBtn.className = 'primary';
            placeBtn.textContent = '+ 摆到空位';
            placeBtn.title = '选择任意空预留位直接复刻或移入（无需拖拽）';
            placeBtn.onclick = () => openPackPlacePicker(pk.id, title);
            actions.append(placeBtn);
          }
          const viewBtn = document.createElement('button');
          viewBtn.type = 'button';
          if (!inWorldMap) viewBtn.className = 'primary';
          viewBtn.textContent = inWorldMap ? '定位' : '查看场景';
          viewBtn.onclick = () => focusOrViewScene(pk.id);
          actions.append(viewBtn);

          const ovBtn = document.createElement('button');
          ovBtn.type = 'button';
          ovBtn.textContent = inWorldMap ? '导预览' : '导入预览';
          ovBtn.title = '以此 ZIP 作为候选项覆盖预览';
          ovBtn.disabled = importing;
          ovBtn.onclick = () => { void importPackByPath(pk.path, title); };
          actions.append(ovBtn);
        } else {
          const impBtn = document.createElement('button');
          impBtn.type = 'button';
          impBtn.className = 'primary';
          impBtn.textContent = '一键导入';
          impBtn.disabled = importing;
          impBtn.onclick = () => { void importPackByPath(pk.path, title); };
          actions.append(impBtn);
        }

        body.append(titleEl, subEl, idEl, actions);
        card.append(coverWrap, body);
        box.append(card);
      }
    }

    function renderCandidates() {
      if (!isPackLibraryOpen() || packLibTab !== 'candidates') return;
      if (renderedWorldCandidates !== candidateWorlds || renderedWorldCandidatesBusy !== importing) {
        renderWorldCards($('#previewCandidateWorlds'), candidateWorlds, '还没有候选世界', true);
        renderedWorldCandidates = candidateWorlds;
        renderedWorldCandidatesBusy = importing;
      }
      const listBox = $('#previewCandidateList');
      if (!listBox) return;
      const cands = scenes.catalog().scenes.filter(item => item.candidate);
      const sig = cands.map(item => `${item.key ?? item.id}:${item.revision ?? 0}:${item.render?.trusted ? 1 : 0}:${importing ? 1 : 0}:${inWorldMap ? 1 : 0}`).join('|')
        + `|meta:${packCatalog.length}:${candidatesMetaByKey.size}`;
      if (listBox.dataset.candSig === sig) return;
      listBox.dataset.candSig = sig;
      listBox.replaceChildren();

      if (!cands.length) {
        const empty = document.createElement('div');
        empty.className = 'pack-empty';
        empty.textContent = '还没有候选场景';
        listBox.append(empty);
        return;
      }

      for (const item of cands) {
        const key = item.key ?? item.id;
        const packMatch = packCatalog.find(p => p.candidateKey === key || (p.id && p.id === item.id));
        const candMeta = candidatesMetaByKey.get(key);
        const title = candMeta?.nameZh || packMatch?.nameZh || sceneName(item.name);
        const coverUrl = candMeta?.coverUrl
          || (item.cover ? `/scenes/${encodeURIComponent(key)}/${item.cover.split('/').map(encodeURIComponent).join('/')}?revision=${encodeURIComponent(item.revision ?? 0)}` : null)
          || packMatch?.coverUrl || null;
        const rawPlot = item.worldMap?.plot;
        const plotTag = (typeof rawPlot === 'string'
          ? rawPlot
          : (rawPlot && typeof rawPlot === 'object'
            ? (rawPlot[worldMapTheme] || rawPlot.meridian || Object.values(rawPlot).find(v => typeof v === 'string' && v.trim()) || '')
            : '')) || packMatch?.targetPlot || '';
        const trusted = Boolean(item.render?.trusted);

        const card = document.createElement('article');
        card.className = 'pack-card';
        card.dataset.candKey = key;

        const coverWrap = buildCoverBox(
          coverUrl,
          title,
          plotTag,
          trusted ? '已信任脚本' : '纯数据模式',
          trusted ? 'imported' : 'builtin',
        );

        const body = document.createElement('div');
        body.className = 'pack-card-body';

        const titleEl = document.createElement('div');
        titleEl.className = 'pack-card-title';
        titleEl.textContent = title;

        const subEl = document.createElement('div');
        subEl.className = 'pack-card-sub';
        subEl.textContent = `${item.rooms?.length || 0} 个区域 · ${item.spots?.length || 0} 个点位`;

        const idEl = document.createElement('div');
        idEl.className = 'pack-card-id';
        idEl.textContent = `标识：${item.id || key}`;
        idEl.title = key;

        const actions = document.createElement('div');
        actions.className = 'pack-card-actions';

        if (inWorldMap) {
          const placeBtn = document.createElement('button');
          placeBtn.type = 'button';
          placeBtn.className = 'primary';
          placeBtn.textContent = '+ 摆到空位';
          placeBtn.onclick = () => openPackPlacePicker(key, title);
          actions.append(placeBtn);
        }

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        if (!inWorldMap) viewBtn.className = 'primary';
        viewBtn.textContent = inWorldMap ? '定位' : '查看场景';
        viewBtn.onclick = () => focusOrViewScene(key);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'danger';
        delBtn.textContent = '删除';
        delBtn.disabled = importing;
        delBtn.onclick = () => { void removeCandidateByKey(key, title); };

        actions.append(viewBtn, delBtn);
        body.append(titleEl, subEl, idEl, actions);
        card.append(coverWrap, body);
        listBox.append(card);
      }
    }

    async function refreshPackLibrary({ silent = false } = {}) {
      const request = ++libraryRefreshSeq;
      const endpoints = ['packs', 'candidates', 'worlds'];
      const [scenePacks, sceneCandidates, worlds] = await Promise.allSettled(endpoints.map(async endpoint => {
        const res = await env.apiFetch('/api/preview/' + endpoint, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok) throw Error(data.error || 'HTTP ' + res.status);
        return data;
      }));
      if (request !== libraryRefreshSeq) return;
      if (scenePacks.status === 'fulfilled') packCatalog = scenePacks.value.packs || [];
      if (sceneCandidates.status === 'fulfilled') {
        candidatesMetaByKey = new Map((sceneCandidates.value.candidates || []).map(c => [c.key, c]));
        syncableCandCount = sceneCandidates.value.pendingSceneCount || 0;
      }
      if (worlds.status === 'fulfilled') {
        worldCatalog = worlds.value.packs || [];
        candidateWorlds = worlds.value.candidates || [];
      }
      packCatalogLoaded = true;
      renderLibrary();
      if (!silent) {
        const failure = [scenePacks, sceneCandidates, worlds].find(result => result.status === 'rejected');
        showPackNotice(failure ? '读取资源包失败：' + failure.reason.message : '', Boolean(failure));
      }
    }

    function setPackLibTab(next) {
      packLibTab = ['worlds', 'candidates', 'local'].includes(next) ? next : 'packs';
      $('#packLibTabs')?.querySelectorAll('button[data-lib-tab]').forEach(btn => {
        btn.classList.toggle('on', btn.dataset.libTab === packLibTab);
      });
      const panes = {
        packs: $('#packPanePacks'),
        worlds: $('#packPaneWorlds'),
        candidates: $('#packPaneCandidates'),
        local: $('#packPaneLocal'),
      };
      for (const [k, el] of Object.entries(panes)) {
        if (el) el.hidden = k !== packLibTab;
      }
      renderLibrary();
    }

    function openPackLibrary(tab) {
      if (!backdrop) return;
      if (tab) setPackLibTab(tab);
      backdrop.classList.remove('hidden');
      backdrop.setAttribute('aria-hidden', 'false');
      packLibBtn?.classList.add('on');
      renderLibrary();
      renderPackPlaceBar();
      void refreshPackLibrary({ silent: true });
    }

    function closePackLibrary() {
      if (!backdrop) return;
      activePlaceTarget = null;
      renderPackPlaceBar();
      backdrop.classList.add('hidden');
      backdrop.setAttribute('aria-hidden', 'true');
      packLibBtn?.classList.remove('on');
    }

    async function runImportMutex(task, { clearPendingTrust = true, clearBatch = true } = {}) {
      if (importing) {
        showPackNotice('上一个导入操作仍在进行中，请稍候…');
        return null;
      }
      const seq = ++importOpSeq;
      importing = true;
      if (clearBatch) pendingBatchQueue = [];
      if (clearPendingTrust) clearTrustPrompt(true);
      setTrustButtonsDisabled(true);
      renderLibrary();
      try {
        return await task(seq);
      } finally {
        if (seq === importOpSeq) {
          importing = false;
          setTrustButtonsDisabled(false);
          renderLibrary();
        }
      }
    }

    async function refreshPreviewCatalogs() {
      await refreshScenes({ skipPacks: true });
      await refreshPackLibrary({ silent: true });
    }

    async function handleImportResult(result, { label = '', fromBatch = false } = {}) {
      if (!result) return 'error';
      if (result.kind === 'world') {
        clearTrustPrompt(false);
        sceneError = '';
        await refreshPreviewCatalogs();
        updateWorldMapUI();
        if (!fromBatch) {
          const tab = worldCatalog.some(world => result.ids?.includes(world.id)) ? 'worlds' : 'candidates';
          if (isPackLibraryOpen()) setPackLibTab(tab);
          else openPackLibrary(tab);
        }
        const name = result.worlds?.map(worldTitle).join('、') || label || result.ids?.join('、') || '世界包';
        showPackNotice('✓ 已导入世界包「' + name + '」（仅验收台预览，保存布局后生效）');
        return 'done';
      }
      if (result.needsTrust && result.token) {
        pendingTrustToken = result.token;
        pendingTrustLabel = result.packs?.map(p => p.name).filter(Boolean).join('、') || label || '';
        const summary = result.packs.map(p => {
          const list = p.scriptFiles?.slice(0, 4).join('、') || 'adapter.js';
          const more = (p.scriptFiles?.length || 0) > 4 ? ` 等 ${p.scriptFiles.length} 个脚本` : '';
          return `「${p.name}」含脚本（${list}${more}）`;
        }).join('；');
        const tail = pendingBatchQueue.length > 0 ? `（队列剩余 ${pendingBatchQueue.length} 个，确认后自动继续）` : '';
        trustMsg.textContent = `${summary}。确认在本地验收台信任并运行自定义脚本吗？${tail}`;
        trustBox.hidden = false;
        setTrustButtonsDisabled(false);
        if (!isPackLibraryOpen()) openPackLibrary();
        sceneError = '';
        showPackNotice('');
        updateSceneControls();
        return 'needsTrust';
      }
      const rememberedLabel = label || pendingTrustLabel;
      clearTrustPrompt(false);
      sceneError = result.problems?.length ? result.problems.join('；') : '';
      await refreshPreviewCatalogs();
      const firstKey = result.keys?.[0];
      const importedMeta = firstKey ? scenes.find(firstKey) : null;
      const candMeta = firstKey ? candidatesMetaByKey.get(firstKey) : null;
      const packMeta = firstKey ? packCatalog.find(p => p.candidateKey === firstKey) : null;
      const importedName = candMeta?.nameZh || packMeta?.nameZh || (importedMeta ? sceneName(importedMeta.name) : '') || rememberedLabel || firstKey || '场景包';
      const warn = result.problems?.length ? `（提示：${result.problems.join('；')}）` : '';
      showPackNotice(`✓ 已导入「${importedName}」${warn}`, false);
      if (!fromBatch && !isPackLibraryOpen() && firstKey && !inWorldMap) {
        await viewScene(firstKey, { follow: firstKey === residentScene, snap: true });
      }
      return 'done';
    }

    function importFromPath(path, kind) {
      const endpoint = kind === 'world' ? '/api/preview/worlds/import' : '/api/preview/import';
      return previewRequest(endpoint, { kind: 'path', path });
    }

    async function importPackByPath(filePath, label = '', kind) {
      return runImportMutex(async () => {
        showPackNotice(`⏳ 正在导入「${label || filePath}」…`);
        const result = await importFromPath(filePath, kind);
        if (!result) {
          showPackNotice(sceneError || '导入失败', true);
          return 'error';
        }
        return handleImportResult(result, { label });
      });
    }

    async function drainBatchQueue() {
      while (pendingBatchQueue.length > 0) {
        const item = pendingBatchQueue.shift();
        const outcome = await runImportMutex(async () => {
          showPackNotice(`⏳ 批量导入「${item.title}」（剩余 ${pendingBatchQueue.length} 个）…`);
          const result = await importFromPath(item.path, item.kind);
          if (!result) {
            showPackNotice(`导入「${item.title}」失败：${sceneError || '请求失败'}`, true);
            return 'error';
          }
          return handleImportResult(result, { label: item.title, fromBatch: true });
        }, { clearPendingTrust: true, clearBatch: false });
        if (outcome === 'needsTrust') return;
        if (outcome === null) return;
        if (outcome === 'error') { pendingBatchQueue = []; return; }
      }
      showPackNotice('✓ 本批资源包已导入');
    }

    async function importAllPendingPacks() {
      if (importing) {
        showPackNotice('正在导入中，请稍候…');
        return;
      }
      const list = pendingWorkspacePacks(currentPackCatalog());
      if (!list.length) {
        showPackNotice('当前没有待导入或更新的包');
        return;
      }
      const kind = packLibTab === 'worlds' ? 'world' : 'scene';
      pendingBatchQueue = list.map(p => ({ path: p.path, title: p.nameZh || p.name, kind }));
      await drainBatchQueue();
    }

    async function removeCandidateByKey(key, label = '') {
      return runImportMutex(async () => {
        showPackNotice(`⏳ 正在移除「${label || key}」…`);
        if (await previewRequest('/api/preview/candidates/remove', { key })) {
          sceneError = '';
          await refreshPreviewCatalogs();
          showPackNotice(`已移除「${label || key}」`);
        } else {
          showPackNotice(sceneError || '移除失败', true);
        }
      });
    }

    async function refreshAfterWorldRemoval() {
      await refreshPreviewCatalogs();
      const theme = normalizeWorldMapTheme(worldMapTheme);
      if (theme !== worldMapTheme) {
        if (inWorldMap) openWorldMap({ theme });
        else worldMapTheme = theme;
      }
      updateWorldMapUI();
    }

    async function removeWorldCandidate(world, title) {
      await runImportMutex(async () => {
        const result = await previewRequest('/api/preview/worlds/candidates/remove', { id: world.id });
        if (!result) {
          showPackNotice(sceneError || '移除世界失败', true);
          return;
        }
        await refreshAfterWorldRemoval();
        showPackNotice('已移除候选世界「' + title + '」');
      });
    }

    async function clearPackCandidates({ worldsOnly = false } = {}) {
      await runImportMutex(async () => {
        const failures = [];
        if (!worldsOnly && !await previewRequest('/api/preview/candidates', { clear: true })) {
          failures.push(sceneError || '清空候选场景失败');
        }
        if (!await previewRequest('/api/preview/worlds/candidates/clear', {})) {
          failures.push(sceneError || '清空候选世界失败');
        }
        await refreshAfterWorldRemoval();
        showPackNotice(failures.join('；') || (worldsOnly ? '已清空候选世界' : '已清空全部候选'), failures.length > 0);
      });
    }

    async function publishWorldPacks() {
      await runImportMutex(async () => {
        const result = await performWorldPublish();
        if (result?.ok) {
          showPackNotice('✓ 已同步 ' + (result.syncedWorlds?.length || 0) + ' 个世界包到雨的世界');
        } else showPackNotice(result?.error || '同步失败', true);
      }, { clearPendingTrust: false, clearBatch: false });
    }

    async function importZipFile(file) {
      if (!file || !/\.zip$/i.test(file.name)) {
        showPackNotice('请选择单个 .zip 包', true);
        return;
      }
      if (file.size > 40 * 1024 * 1024) {
        showPackNotice('ZIP 大小超过 40 MiB 上限', true);
        return;
      }
      await runImportMutex(async () => {
        showPackNotice(`⏳ 正在读取并校验「${file.name}」…`);
        try {
          const response = await env.apiFetch('/api/preview/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/zip' },
            body: file,
          });
          const result = await response.json();
          if (!response.ok) throw Error(result.error || '导入失败');
          await handleImportResult(result, { label: file.name });
        } catch (error) {
          sceneError = error.message;
          showPackNotice(error.message, true);
          updateSceneControls();
        }
      });
    }

    async function importFolderFiles(fileList) {
      const list = Array.from(fileList || []);
      if (!list.length) return;
      if (list.length > 512 || list.reduce((n, f) => n + f.size, 0) > 40 * 1024 * 1024) {
        showPackNotice('导入文件夹最多支持 512 个文件、总计 40 MiB', true);
        return;
      }
      await runImportMutex(async () => {
        showPackNotice('⏳ 正在读取并校验文件夹…');
        try {
          const files = [];
          for (const file of list) {
            files.push({ path: file.webkitRelativePath || file.name, base64: await readBase64(file) });
          }
          const result = await previewRequest('/api/preview/import', { kind: 'files', files });
          if (result) await handleImportResult(result, { label: '本地文件夹' });
          else showPackNotice(sceneError || '文件夹导入失败', true);
        } catch (error) {
          sceneError = error.message;
          showPackNotice(error.message, true);
          updateSceneControls();
        }
      });
    }

    async function commitPendingTrust(trustScripts) {
      const token = pendingTrustToken;
      if (!token) return;
      const outcome = await runImportMutex(async () => {
        showPackNotice(trustScripts ? '⏳ 正在信任脚本并载入场景包…' : '⏳ 正在以纯数据模式载入场景包…');
        const result = await previewRequest('/api/preview/import/commit', { token, trustScripts });
        if (!result) {
          showPackNotice(sceneError || '确认导入失败', true);
          return 'error';
        }
        return handleImportResult(result, { fromBatch: pendingBatchQueue.length > 0 });
      }, { clearPendingTrust: false, clearBatch: false });
      if (outcome === 'done' && pendingBatchQueue.length > 0) {
        await drainBatchQueue();
      }
    }

    packLibBtn?.addEventListener('click', () => {
      if (isPackLibraryOpen()) closePackLibrary();
      else openPackLibrary('packs');
    });
    $('#panelOpenPackLibBtn')?.addEventListener('click', () => openPackLibrary('packs'));
    $('#packLibCloseBtn')?.addEventListener('click', closePackLibrary);
    $('#packPlaceCloseBtn')?.addEventListener('click', () => { activePlaceTarget = null; renderPackPlaceBar(); });
    $('#packPlaceBar')?.querySelectorAll('[data-place-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        activePlaceMode = btn.dataset.placeMode === 'move' ? 'move' : 'copy';
        renderPackPlaceBar();
      });
    });
    backdrop?.addEventListener('click', ev => { if (ev.target === backdrop) closePackLibrary(); });
    $('#packLibRefreshBtn')?.addEventListener('click', () => { void refreshPackLibrary(); });
    $('#packImportAllBtn')?.addEventListener('click', () => { void importAllPendingPacks(); });
    $('#packLibTabs')?.querySelectorAll('button[data-lib-tab]').forEach(btn => {
      btn.addEventListener('click', () => setPackLibTab(btn.dataset.libTab));
    });
    searchInput?.addEventListener('input', () => {
      packSearchQuery = searchInput.value;
      renderPackCatalog();
    });
    $('#packFilterBar')?.querySelectorAll('button[data-pack-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        packFilter = btn.dataset.packFilter || 'all';
        $('#packFilterBar')?.querySelectorAll('button[data-pack-filter]').forEach(b => {
          b.classList.toggle('on', b.dataset.packFilter === packFilter);
        });
        renderPackCatalog();
      });
    });

    worldSearchInput.addEventListener('input', renderWorldCatalog);
    const worldFilters = $('#worldPackFilterBar').querySelectorAll('button[data-pack-filter]');
    worldFilters.forEach(btn => btn.addEventListener('click', () => {
      worldFilter = btn.dataset.packFilter;
      worldFilters.forEach(button => button.classList.toggle('on', button === btn));
      renderWorldCatalog();
    }));
    $('#worldPackSyncBtn').onclick = () => { void publishWorldPacks(); };
    $('#worldPackClearBtn').onclick = () => { void clearPackCandidates({ worldsOnly: true }); };

    zipInput.onchange = () => {
      const file = zipInput.files?.[0];
      zipInput.value = '';
      if (file) void importZipFile(file);
    };
    folderInput.onchange = () => {
      const list = folderInput.files;
      void importFolderFiles(list).finally(() => { folderInput.value = ''; });
    };
    dropZone.ondragover = ev => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      dropZone.classList.add('over');
    };
    dropZone.ondragleave = () => dropZone.classList.remove('over');
    dropZone.ondrop = ev => {
      ev.preventDefault();
      dropZone.classList.remove('over');
      const file = ev.dataTransfer?.files?.[0];
      if (file) void importZipFile(file);
    };

    if (trustAllowBtn) trustAllowBtn.onclick = () => { void commitPendingTrust(true); };
    if (trustDataBtn) trustDataBtn.onclick = () => { void commitPendingTrust(false); };
    if (trustCancelBtn) trustCancelBtn.onclick = () => {
      const hadBatch = pendingBatchQueue.length > 0;
      pendingBatchQueue = [];
      clearTrustPrompt(true);
      sceneError = '';
      showPackNotice(hadBatch ? '已取消当前与剩余批量导入' : '已取消导入');
      updateSceneControls();
    };

    $('#sceneMoveBtn').onclick = () => { void previewPatch({ spot: spotSelect.value }); };
    $('#previewReload').onclick = () => { void refreshPreviewCatalogs(); void character.syncInstalledFigures(); };
    $('#previewClose').onclick = async () => {
      pendingBatchQueue = [];
      clearTrustPrompt(true);
      if (await previewRequest('/api/shutdown', {})) {
        $('#previewControls').querySelectorAll('button, input').forEach(el => { el.disabled = true; });
        sceneError = '验收服务已关闭';
        showPackNotice('验收服务已关闭');
        updateSceneControls();
        window.close();
      }
    };
    $('#candidateForm').onsubmit = async event => {
      event.preventDefault();
      const pathVal = $('#candidatePath').value.trim();
      if (!pathVal) return;
      const outcome = await importPackByPath(pathVal, pathVal);
      if (outcome === 'done' || outcome === 'needsTrust') $('#candidatePath').value = '';
    };
    $('#previewScanPacks').onclick = () => { void refreshPackLibrary(); };
    $('#previewClear').onclick = () => { void clearPackCandidates(); };

    previewUI = {
      open: openPackLibrary,
      close: closePackLibrary,
      isOpen: isPackLibraryOpen,
      refreshPacks: refreshPackLibrary,
      renderCandidates,
    };
    void refreshPackLibrary({ silent: true });
  }

  async function poll() {
    try {
      const r = await env.apiFetch(options.source, { cache: 'no-store' });
      if (!r.ok) throw Error(r.status);
      await applyState(await r.json());
    } catch {
      disconnected = Boolean(lastLiveUpdate);
      if (!disconnected) source = 'error';
      updateSceneControls();
    }
    env.timeout(poll, options.pollMs);
  }

  let builtinSSE = null;
  let sseReconnectTimer = null;
  function disconnectBuiltinSSE() {
    if (sseReconnectTimer) {
      env.clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (!builtinSSE) return;
    try { builtinSSE.close(); } catch { /* ignore */ }
    builtinSSE = null;
    sandboxChat?.offline();
  }

  function connectBuiltinSSE() {
    if (options.source || (!env.embedded && typeof EventSource === 'undefined') || (options.shot && !options.preview)) return;
    disconnectBuiltinSSE();
    const es = env.subscribeEvents(options.preview ? '/api/preview/events' : '/api/events?chat=1');
    builtinSSE = es;
    let everOpened = false;
    let demoFailures = 0;
    es.onopen = () => {
      everOpened = true;
      demoFailures = 0;
    };
    es.addEventListener('state', event => {
      try {
        const data = JSON.parse(event.data);
        if (data.mode === 'demo' || data.mode === 'live' || typeof data.scene === 'string' || data.spot || data.room || data.action || data.intent ||
            data.say || data.act || data.outfit || data.figureScheme || data.time || data.view || data.walls || data.roof ||
            data.weather || data.weatherDesc ||
            data.studyNote || typeof data.mouthOpen === 'number' || data.whaleScheme || data.whaleOutfit ||
            data.botName || data.avatarRev || data.activeMapTheme || data.defaultMapTheme) void applyState(data);
      } catch { /* Ignore malformed events. */ }
    });
    if (sandboxChat) es.addEventListener('chat', event => {
      try { sandboxChat.receive(JSON.parse(event.data)); }
      catch { /* Ignore malformed events. */ }
    });
    es.addEventListener('catalog', () => void refreshScenes());
    es.addEventListener('scenes', () => void refreshScenes());
    es.addEventListener('worlds', () => void refreshScenes({ packEvent: true }));
    es.addEventListener('layout', async event => {
      try {
        const data = JSON.parse(event.data || '{}');
        if (data.updatedAt && data.updatedAt === lastLiveLayoutUpdatedAt) return;
      } catch { /* ignore */ }
      const layRes = await hydrateSharedWorldLayout({ preview: options.preview }).catch(() => null);
      if (signal?.aborted) return;
      if (layRes?.loaded) {
        if (layRes.updatedAt) lastLiveLayoutUpdatedAt = layRes.updatedAt;
        if (inWorldMap) {
          scene.reloadFromLayoutStore?.();
          panel?.syncAfterHistory?.();
          exposeScene();
        }
      }
    });
    es.addEventListener('redirect', event => {
      try {
        const data = JSON.parse(event.data);
        const next = new URL(data.url, location.href);
        if (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(next.origin) && next.origin !== location.origin) {
          allowInAppNavigation();
          disconnectBuiltinSSE();
          location.replace(next.origin + location.pathname + location.search + location.hash);
        }
      } catch { /* Ignore malformed redirect. */ }
    });
    es.onerror = () => {
      if (!options.preview && source === 'live') {
        sandboxChat?.offline();
        if (!disconnected) {
          disconnected = true;
          updateSceneControls();
        }
      }
      if (!everOpened && source === 'demo' && ++demoFailures >= 3) {
        // 演示页在网关暂未就绪时放缓重连频率，但不永久放弃（每 15s 重试一次直到 pagehide）
        try { es.close(); } catch { /* ignore */ }
        if (builtinSSE === es) builtinSSE = null;
        if (!sseReconnectTimer) {
          sseReconnectTimer = env.timeout(() => {
            sseReconnectTimer = null;
            connectBuiltinSSE();
          }, 15_000);
        }
      }
    };
  }

  const configuredParentOrigin = (() => {
    const raw = new URLSearchParams(params.toString()).get('parentOrigin') || '';
    return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(raw) ? raw : '';
  })();
  const ORIGIN_OK = o => o === location.origin || (configuredParentOrigin !== '' && o === configuredParentOrigin);
  if (!env.embedded) env.listen(window, 'message', e => {
    const trustedSource = e.source === window.parent || e.source === window.opener || e.source === window;
    if (!trustedSource || !ORIGIN_OK(e.origin) || !e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'xiaoyu-house:state') void applyState(e.data);
    else if (e.data.type === 'xiaoyu-house:view') {
      applyView(e.data);
      if (e.data.outfit) setOutfit(e.data.outfit, e.data.figureScheme);
    }
  });

  function setWorldMapTheme(nextTheme) {
    const normalized = normalizeWorldMapTheme(nextTheme);
    if (inWorldMap && normalized !== worldMapTheme) {
      worldSwitchError = '';
      const wasFollow = pendingTravel ? pendingTravel.preserveFollow : host.isFollow();
      scene.cancelTravel?.();
      pendingTravel = null;
      setSystemFollow(wasFollow);
      if (!openWorldMap({ theme: normalized })) return;
    }
    worldMapTheme = normalized;
    mapThemePinnedByUser = true;
    storeMapTheme(worldMapTheme);
    updateWorldMapUI();
    void refreshWorldManifests().then(({ changedIds, removedIds }) => {
      if (signal?.aborted || (!changedIds.length && !removedIds.length)) return;
      if (!inWorldMap) worldMapTheme = normalizeWorldMapTheme(worldMapTheme);
      updateWorldMapUI();
      if (!inWorldMap || pendingTravel) return;
      if (mountedWorldManifest !== getWorldManifest(worldMapTheme)) openWorldMap({ theme: worldMapTheme });
      else {
        scene.syncCatalog?.(scenes.catalog().scenes, mapShowsResident() ? residentScene : null);
        host.setViewTarget(scene);
        panel.setScene(scene);
        exposeScene();
      }
    });
  }

  async function switchResidentWorld() {
    if (switchingResidentWorld || disconnected || !canSwitchResidentWorld()) return;
    const initialState = latest;
    const theme = worldMapTheme;
    const expectedTheme = residentMapTheme;
    switchingResidentWorld = true;
    worldSwitchError = '';
    updateSceneControls();
    try {
      const res = await env.apiFetch('/api/world-theme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme, expectedTheme }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.state) throw new Error(result?.error || '世界切换失败，请稍后重试。');
      if (latest === initialState) await applyState(result.state);
    } catch (error) {
      worldSwitchError = error.message || '世界切换失败，请稍后重试。';
    } finally {
      switchingResidentWorld = false;
      updateSceneControls();
    }
  }

  if (!env.embedded) env.listen(window, 'beforeunload', ev => {
    if (options.shot || allowInternalUnload) return;
    const sync = getSyncState();
    const editedThisSession = getHistoryState().undoCount > 0 || sync.pendingCandidateCount > 0;
    if (sync.dirty && editedThisSession) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });

  const toggleWorldMap = () => {
    if (inWorldMap) {
      if (scenes.catalog().scenes.length) closeWorldMap();
    } else {
      openWorldMap();
    }
  };
  $('#switchResidentWorldBtn').onclick = () => { void switchResidentWorld(); };
  if ($('#worldMapBtn')) $('#worldMapBtn').onclick = toggleWorldMap;
  if ($('#openWorldMapBtn')) $('#openWorldMapBtn').onclick = toggleWorldMap;
  if ($('#travelSkipBtn')) $('#travelSkipBtn').onclick = () => finishTravel();
  if ($('#dragModeBtn')) $('#dragModeBtn').onclick = () => {
    const next = !host.isDragMode?.();
    if (next && env.stageEl.classList.contains('zen')) panel.setZen(false);
    host.setDragMode?.(next);
  };
  if ($('#dragDoneBtn')) $('#dragDoneBtn').onclick = () => host.setDragMode?.(false);
  // 屏蔽浏览器 / WebView 整页缩放误触：面板上按 Ctrl+滚轮不再缩放网页，3D 画布仍正常推拉镜头；清晰度由视图面板「画质」独立调节
  env.listen(env.embedded ? env.domRoot : window, 'wheel', ev => {
    if (ev.ctrlKey || ev.metaKey) ev.preventDefault();
  }, { passive: false, capture: true });

  const isEditableKeyTarget = ev => {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    for (const node of path) {
      if (!node || typeof node !== 'object') continue;
      const tag = node.tagName?.toLowerCase?.();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || node.isContentEditable) return true;
      if (node === env.stageEl || node === env.domRoot) break;
    }
    return false;
  };

  env.listen(env.embedded ? env.domRoot : window, 'keydown', ev => {
    if (ev.isComposing || ev.keyCode === 229) {
      if (ev.key === 'Escape') ev.stopPropagation();
      return;
    }
    if (ev.key === 'Escape') {
      if (env.domRoot.querySelector('.chat-image-lightbox[open]')) return;
      const originTarget = typeof ev.composedPath === 'function' ? ev.composedPath()[0] : ev.target;
      if (originTarget?.id === 'sandboxChatInput') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (env.embedded) $('#scene')?.focus({ preventScroll: true });
        else originTarget.blur?.();
        return;
      }
      if (closeThemePopover(true)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      if (onboardingVisible && onboardingEl && !onboardingEl.hidden && getComputedStyle(onboardingEl).display !== 'none') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        closeOnboarding(true);
        return;
      }
      if (previewUI?.isOpen()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        previewUI.close();
        return;
      }
      if (host.getDrawPlotState?.().active) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        host.setDrawPlotMode?.(false);
        return;
      }
      if (host.isDragMode?.()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        host.setDragMode(false);
        return;
      }
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
      if (ev.key === '+' || ev.key === '=' || ev.key === '-' || ev.key === '_'
        || ev.code === 'Equal' || ev.code === 'Minus' || ev.code === 'NumpadAdd' || ev.code === 'NumpadSubtract') {
        ev.preventDefault();
        return;
      }
    }
    if (isEditableKeyTarget(ev)) return;
    if (env.domRoot.querySelector('dialog[open]') || previewUI?.isOpen() || ($('#worldMapThemePopover') && !$('#worldMapThemePopover').hidden)) return;
    if (inWorldMap && (ev.ctrlKey || ev.metaKey) && !ev.altKey) {
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) {
        ev.preventDefault();
        performWorldUndo();
        return;
      }
      if (k === 'y' || (k === 'z' && ev.shiftKey)) {
        ev.preventDefault();
        performWorldRedo();
        return;
      }
    }
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 'm' || ev.key === 'M')) {
      if (inWorldMap && !scenes.catalog().scenes.length) return;
      toggleWorldMap();
    }
  }, { capture: true });

  houseApi = {
    goTo: (target, opts) => scene.goTo(target, opts), setState: applyState,
    setView: value => scene.setView?.(value), setTime: value => scene.setTime?.(value),
    setWeather: value => scene.setWeather?.(value), setWalls: value => scene.setWalls?.(value),
    setRoof: value => scene.setRoof?.(value), setOutfit, setFollow: host.setFollow, isFollow: host.isFollow, focusRoom: panel.selectRoom,
    getCutawayShellStates: () => scene.getCutawayShellStates?.() ?? null,
    say, doAction, setZen: panel.setZen, setOwnerName: panel.setOwnerName, setWhaleLook,
    openWorldMap, closeWorldMap, travelToScene, setWorldMapTheme,
    setPanelTab: tab => panel?.setPanelTab?.(tab),
    openPackLibrary: tab => previewUI?.open(tab),
    closePackLibrary: () => previewUI?.close(),
    setClockHour: h => host.setClockHour?.(h),
    setClockTimelapse: on => host.setClockTimelapse?.(on),
    getClockState: () => host.getClockState?.() ?? null,
    applyHousePreset: mode => panel?.applyHousePreset?.(mode),
    getEmptyPlots: () => scene.getEmptyPlots?.() ?? [],
    getUnplacedScenes: () => scene.getUnplacedScenes?.() ?? [],
    placeSceneOnPlot: (sceneKey, plotId, opts) => {
      const r = scene.placeSceneOnPlot?.(sceneKey, plotId, opts);
      if (r) { panel?.syncAfterHistory?.(); exposeScene(); }
      return r ?? null;
    },
    unplaceScene: key => {
      const ok = scene.unplaceScene?.(key);
      if (ok) { panel?.syncAfterHistory?.(); exposeScene(); }
      return Boolean(ok);
    },
    deleteSceneCopy: uid => {
      const ok = scene.deleteSceneCopy?.(uid);
      if (ok) { panel?.syncAfterHistory?.(); exposeScene(); }
      return Boolean(ok);
    },
    setDragMode: on => host.setDragMode?.(on),
    getWorldMapLayout: id => scene.getLayoutState?.(id) ?? null,
    setWorldMapLayout: (id, patch) => scene.setLayoutOverride?.(id, patch) ?? null,
    resetWorldMapLayout: id => (id ? scene.resetLayoutOverride?.(id) : scene.resetAllLayoutOverrides?.()),
    getWorldMapPlots: () => scene.getPlotsState?.() ?? [],
    createWorldMapPlot: opts => {
      const p = scene.createPlot?.(opts);
      panel?.renderStudio?.();
      return p ?? null;
    },
    updateWorldMapPlot: (id, patch) => {
      const p = scene.updatePlot?.(id, patch);
      panel?.renderStudio?.();
      return p ?? null;
    },
    deleteWorldMapPlot: id => {
      const ok = scene.deleteOrResetPlot?.(id);
      panel?.renderStudio?.();
      return Boolean(ok);
    },
    getWorldMapProps: () => scene.getPropsState?.() ?? [],
    addWorldMapProp: spec => {
      const p = scene.addProp?.(spec);
      panel?.renderStudio?.();
      return p ?? null;
    },
    updateWorldMapProp: (uid, patch) => {
      const p = scene.updateProp?.(uid, patch);
      panel?.renderStudio?.();
      return p ?? null;
    },
    removeWorldMapProp: uid => {
      const ok = scene.removeProp?.(uid);
      panel?.renderStudio?.();
      return Boolean(ok);
    },
    flushWorldMapLayout: () => flushSharedLayoutSync(),
    publishWorldMapLayout: performWorldPublish,
    discardWorldMapDraft: performWorldDiscard,
    undoWorldMapLayout: performWorldUndo,
    redoWorldMapLayout: performWorldRedo,
    getWorldMapSyncState: getSyncState,
    getWorldMapHistoryState: getHistoryState,
    setWorldBackdropEnabled: on => {
      const st = host.setWorldBackdropEnabled?.(on);
      panel?.refreshBackdropControls?.();
      return st ?? null;
    },
    setWorldBackdropBlur: preset => {
      const st = host.setWorldBackdropBlur?.(preset);
      panel?.refreshBackdropControls?.();
      return st ?? null;
    },
    getWorldBackdropState: () => host.getWorldBackdropState?.() ?? null,
    setRenderQuality: preset => {
      const st = host.setRenderQuality?.(preset);
      panel?.refreshQualityControls?.();
      return st ?? null;
    },
    getRenderQualityState: () => host.getRenderQualityState?.() ?? null,
    getRenderStats: () => host.getRenderStats?.() ?? null,
    get isWorldMap() { return inWorldMap; },
    get worldMapTheme() { return worldMapTheme; },
    get rooms() { return scene ? scene.getRooms().map(({ id, name, floor }) => ({ id, name, floor })) : []; },
    get spots() { return scene ? scene.getSpots().map(({ id, room, label }) => ({ id, room, label })) : []; },
    get actions() { return scene ? scene.getActions() : []; },
    outfits: publicOutfits(character.getOutfits()),
    get residentScene() { return residentScene; },
    get viewedScene() { return viewedScene; },
    get followingResidentScene() { return followingResidentScene; },
    live() { source = 'live'; updateSceneControls(); env.clearTimeout(demoTimer); },
    demo() { source = 'demo'; updateSceneControls(); scheduleDemo(); },
  };
  function exposeScene() {
    // rooms / spots / actions 已通过动态 getter 实时映射当前场景，无需手动覆盖
  }

  async function renderHouseLook(request) {
    const nextFrame = () => new Promise(resolve => env.frame(resolve));
    if (request.scene && requested?.id !== request.scene) throw new Error('当前场景不在渲染目录中');
    await character.syncInstalledFigures();
    setSystemFollow(false);
    host.setClockHour(request.hour);
    scene.setWeather?.(request.weather);
    const needsFigure = request.view === 'scene' || request.zoom === 'near';
    const outfitAvailable = request.outfit ? character.setOutfit(request.outfit, request.figureScheme) : Boolean(character.getOutfit());
    if (request.scene && needsFigure && !outfitAvailable) throw new Error('当前形象不可用');
    if (request.view === 'map') {
      if (request.zoom === 'near') env.stageEl.classList.add('house-look-near');
      if (!getWorldManifest(request.theme)) throw new Error('请求的世界地图不可用');
      if ((!inWorldMap || worldMapTheme !== request.theme) && !openWorldMap({ theme: request.theme, autoFocus: false })) throw new Error('世界地图打开失败');
      if (scene.descriptor?.worldMapTheme !== request.theme) throw new Error('当前世界地图与请求主题不一致');
      if (!outfitAvailable) host.setCharacterVisible(false);
      await waitForSceneReady(scene);
      if (!request.scene) {
        if (request.spot) {
          scene.startAt(request.spot, {
            ...(request.bedPose ? { bedPose: request.bedPose } : {}),
            ...(request.petPosture ? { petPosture: request.petPosture } : {}),
          });
        }
        if (!scene.getPresence().outdoor) throw new Error('当前户外位置无法定位');
        if (request.zoom !== 'overview') {
          const hint = scene.getFollowCameraHint();
          const offset = hint.position.map((coordinate, axis) => coordinate - hint.target[axis]);
          const distance = Math.hypot(...offset) * (request.zoom === 'near' ? 1 : 2.2);
          host.focusHint({ ...hint, distance });
        }
        if (request.spot && request.zoom === 'near') {
          focusLiveableWorldSpot(scene, request.spot, { focusCamera: false, allowShot: true, preferOpenRoof: true });
          for (let i = 0; i < 45; i++) host.step(1 / 30);
        } else if (mountedWorldManifest?.spots?.length) {
          scene.setCutawayFocus?.(null);
          scene.setView?.('stack');
          scene.setWalls?.('full');
          scene.setRoof?.('full');
          for (let i = 0; i < 45; i++) host.step(1 / 30);
        }
      } else {
        const layout = scene.getLayoutState?.(residentScene);
        if (layout?.plotId !== request.plot || scene.getPresence().room !== residentScene) {
          throw new Error('当前位置和地图摆放不一致');
        }
        const buildings = scene.getRooms().filter(room => !room.minor);
        if (typeof scene.whenBuildingsReady === 'function') {
          await scene.whenBuildingsReady({
            requiredKeys: [residentScene],
            optionalKeys: buildings.map(room => room.id),
            optionalTimeoutMs: 1800,
          });
        } else {
          while (!scene.getLayoutState(residentScene)?.fit) await nextFrame();
          const until = performance.now() + 1800;
          while (performance.now() < until && buildings.some(room => !scene.getLayoutState(room.id)?.fit)) await nextFrame();
        }
        if (!scene.getLayoutState(residentScene)?.fit) {
          throw new Error('当前位置和地图摆放不一致');
        }
        if (request.zoom !== 'overview') {
          const hint = scene.getRoomFocusHint?.(residentScene);
          if (!hint) throw new Error('当前建筑在地图上无法定位');
          const factor = request.zoom === 'near' ? 1.5 : 3.3;
          host.focusHint({ ...hint, distance: hint.distance * factor });
        }
      }
    } else {
      if (sceneError || scene.resolveTarget(request.spot)?.id !== request.spot) throw new Error('当前室内点位无法定位');
      scene.setRoof?.('open');
      showLocation({ spot: request.spot, bedPose: request.bedPose, petPosture: request.petPosture }, true);
      const anchor = scene.getSpotAnchor?.(request.spot);
      if (anchor?.position) {
        const [x, y, z] = anchor.position;
        host.focusHint({ target: [x, y + 0.7, z], distance: 9, minElevation: 0.55 });
      }
      if (scene.getPresence().spot !== request.spot) throw new Error('当前室内点位无法显示');
    }
    const caption = document.createElement('div');
    caption.className = 'house-look-caption';
    caption.textContent = request.caption;
    env.stageEl.append(caption);
    await document.fonts.ready;
    await nextFrame();
    if (needsFigure && outfitAvailable) {
      // Wait for the sandbox to paint the selected outfit and pose.
      const deadline = performance.now() + (request.scene ? 9_000 : 3_000);
      while (!character.isFigurePresented()) {
        if (performance.now() >= deadline) {
          if (request.scene) throw new Error('当前形象未能出现在画面中');
          break;
        }
        await nextFrame();
      }
    }
    await nextFrame();
    if (request.view === 'map' && request.scene && $('.label.here')?.style.opacity !== '1') throw new Error('当前位置标记不在画面中');
    return { ready: true };
  }

  exposeScene();
  updateSceneControls();
  if (!env.embedded) window.XiaoyuHouse = houseApi;
  panel.renderOutfitBar(character.getOutfits(), character.getOutfit());
  renderCurrentStatus();
  if (options.follow) host.setFollow(true);
  panel.showBubble('', '');
  scene.startAt(options.initialSpot);
  if ((options.map || !first || lookRequest?.view === 'map') && openWorldMap({ theme: worldMapTheme, autoFocus: !lookRequest })) {
    const key = new URLSearchParams(params.toString()).get('locateScene');
    if (key && scenes.find(key)) {
      if (scene.getRooms().some(room => room.id === key)) panel.selectRoom(key);
      else panel.focusUnplacedScene(key);
    }
  }
  updateWorldMapUI();
  host.start();
  panel.finishLoading();
  if (scene.getRooms().some(room => room.id === options.initialRoom)) {
    const token = generation;
    env.timeout(() => { if (generation === token) panel.selectRoom(options.initialRoom); }, 200);
  }
  if (options.shot && options.simulationTime) {
    const seconds = Math.min(120, Number(options.simulationTime) || 0);
    if (options.target) {
      const target = scene.resolveTarget(options.target);
      scene.goTo(options.target, scene.descriptor.demoScript?.find(step => step.spot === target?.id) || {});
    }
    for (let i = 0; i < seconds * 30; i++) host.step(1 / 30);
  }
  let sceneRefresh = null;
  if (lookRequest) {
    globalThis.__houseLookResult = await renderHouseLook(lookRequest).catch(error => ({ error: error.message }));
  } else {
    void character.syncInstalledFigures();
    if (options.source) void poll();
    else {
      connectBuiltinSSE();
      const demoStart = scene.descriptor.demoStart;
      if (!options.initialSpot && !options.target && demoStart) {
        const token = generation;
        env.timeout(() => {
          if (source === 'demo' && followingResidentScene && token === generation) scene.goTo(demoStart.spot, demoStart);
        }, options.noIntro ? 100 : 2600);
      }
    }
    sceneRefresh = env.interval(refreshScenes, 4500);
  }
  function stopBackgroundSync() {
    disconnectBuiltinSSE();
    if (sceneRefresh) {
      env.clearInterval(sceneRefresh);
      sceneRefresh = null;
    }
  }
  function resumeBackgroundSync() {
    if (!options.source) connectBuiltinSSE();
    if (!sceneRefresh) sceneRefresh = env.interval(refreshScenes, 4500);
    character.resume?.();
    void refreshScenes();
  }
  env.own(stopBackgroundSync);
  env.listen(window, 'pagehide', stopBackgroundSync);
  env.listen(window, 'pageshow', ev => {
    allowInternalUnload = false;
    if (ev.persisted) resumeBackgroundSync();
  });
  if (!env.embedded && window.parent !== window) window.parent.postMessage({ type: 'xiaoyu-house:ready' }, '*');
}

if (typeof __RAINS_NATIVE_PANEL__ === 'undefined') await mountSandbox();
