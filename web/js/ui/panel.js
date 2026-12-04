import { getRuntimeEnv } from '../core/runtime-env.js';
import { beginHistoryBatch, endHistoryBatch } from '../world-map/layout-overrides.js';
import { getCachedPropThumb, requestPropThumb } from '../world-map/prop-thumbs.js';
import { WORLD_THEME_ID_RE } from '../world-map/map-engine.js';
import { getWorldMapThemeLabel } from '../world-map/placements.js';
import { currentClockHour, describeClockHour, formatClockHour } from '../core/solar-clock.js';
import { createChatMirror } from './chat-mirror.js';
import { bindFullscreenButton } from './fullscreen.js';

const $ = selector => getRuntimeEnv().domRoot.querySelector(selector);
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function bindBatchSlider(input) {
  if (!input || input.dataset.batchBound) return;
  input.dataset.batchBound = '1';
  let active = false;
  const start = () => {
    if (active) return;
    active = true;
    beginHistoryBatch();
  };
  const stop = () => {
    if (!active) return;
    active = false;
    endHistoryBatch();
  };
  input.addEventListener('pointerdown', start);
  input.addEventListener('focus', start);
  input.addEventListener('change', stop);
  input.addEventListener('pointerup', stop);
  input.addEventListener('blur', stop);
}

export function readPageOptions(search) {
  const params = new URLSearchParams(search);
  const shot = params.has('shot');
  const mapVal = params.get('map');
  return {
    embed: params.has('embed'),
    preview: params.get('preview') === '1',
    map: params.has('map'),
    mapTheme: WORLD_THEME_ID_RE.test(mapVal ?? '') ? mapVal : params.get('mapTheme'),
    follow: params.has('follow'),
    noIntro: shot || params.has('nointro'),
    shot,
    noPost: params.has('nopost'),
    source: params.get('src'),
    pollMs: Math.max(1000, Number(params.get('poll')) || 4000),
    initialSpot: params.get('spot'),
    initialRoom: params.get('focus'),
    simulationTime: params.get('sim'),
    target: params.get('to'),
    outfit: params.get('outfit'),
    view: params.get('view'),
    time: params.get('time'),
    weather: params.get('weather'),
    walls: params.get('walls'),
    roof: params.get('roof'),
  };
}

const SANDBOX_DOCK_KEY = 'rain-world-sandbox-dock-v1';

export function createSandboxChat({ getPlace }) {
  const env = getRuntimeEnv();
  const dock = $('#log'), dockBody = $('#logBody'), collapseButton = $('#logCollapseBtn');
  const chatTab = $('#logTabChat'), footprintTab = $('#logTabFootprint'), unreadDot = $('#sandboxChatUnread');
  const chatPane = $('#logPaneChat'), footprintPane = $('#logPaneFootprint');
  const log = $('#sandboxChatLog'), status = $('#sandboxChatStatus');
  const form = $('#sandboxChatForm'), input = $('#sandboxChatInput'), send = $('#sandboxChatSend');
  if (env.embedded) {
    chatPane.id = 'chatDrawer';
    chatTab.setAttribute('aria-controls', 'chatDrawer');
  }
  let preference;
  try { preference = JSON.parse(localStorage.getItem(SANDBOX_DOCK_KEY)); } catch { /* Optional storage. */ }
  let preferredTab = preference?.tab === 'footprint' ? 'footprint' : 'chat';
  let collapsed = typeof preference?.collapsed === 'boolean' ? preference.collapsed : env.viewportSize().width <= 900;
  let live = false, available = false, canChat = false, viewingChat = false;

  function savePreference() {
    try { localStorage.setItem(SANDBOX_DOCK_KEY, JSON.stringify({ tab: preferredTab, collapsed })); }
    catch { /* Optional storage. */ }
  }

  function setUnread(unread) {
    unreadDot.hidden = !unread;
    chatTab.setAttribute('aria-label', unread ? '对话，有未读消息' : '对话');
  }

  function markUnread() {
    if (live && !viewingChat) setUnread(true);
  }

  function resizeInput() {
    if (!viewingChat) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
  }

  function syncDock() {
    const wasViewingChat = viewingChat;
    canChat = live && available;
    const chatSelected = canChat && preferredTab === 'chat';
    const isCollapsed = canChat && collapsed;
    viewingChat = chatSelected && !isCollapsed;
    env.stageEl.classList.toggle('chat-live', canChat);
    env.stageEl.classList.toggle('log-tab-chat', chatSelected);
    env.stageEl.classList.toggle('log-collapsed', isCollapsed);
    dock.classList.toggle('collapsed', isCollapsed);
    dockBody.hidden = isCollapsed;
    collapseButton.setAttribute('aria-expanded', String(!isCollapsed));
    collapseButton.setAttribute('aria-label', isCollapsed ? '展开浮窗' : '收起浮窗');
    collapseButton.textContent = isCollapsed ? '▸' : '▾';
    chatTab.hidden = !canChat;
    for (const [tab, selected] of [[chatTab, chatSelected], [footprintTab, !chatSelected]]) {
      tab.classList.toggle('on', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = canChat && selected ? 0 : -1;
    }
    chatPane.hidden = !chatSelected;
    footprintPane.hidden = chatSelected;
    if (viewingChat) {
      setUnread(false);
      if (!wasViewingChat) {
        resizeInput();
        mirror.render(true);
      }
    }
  }

  const mirror = createChatMirror({
    log, input, classPrefix: 'sandbox-chat', isVisible: () => viewingChat,
    attachments: { container: chatPane, form, pending: $('#sandboxChatPending'),
      fileInput: $('#sandboxChatFile'), attach: $('#sandboxChatAttach') },
    onSay: markUnread,
    onItemsChange: ({ appended, isReset }) => {
      if (!isReset && appended.some(item => item.role === 'assistant' || item.via === 'voice')) markUnread();
    },
    onMeta: meta => {
      available = meta.available;
      input.placeholder = `和 ${meta.botName} 说点什么…`;
      input.setAttribute('aria-label', `给${meta.botName}发消息`);
      send.setAttribute('aria-label', `发送消息给${meta.botName}`);
      send.title = `发送消息给${meta.botName}`;
      send.textContent = meta.sending ? '发送中…' : '发送';
      input.disabled = !meta.canCompose;
      send.disabled = !meta.canSend;
      status.textContent = meta.error || (meta.loading ? '正在同步对话…' : '');
      status.hidden = !status.textContent;
      syncDock();
    },
  });

  function selectTab(tab) {
    if (!canChat) return;
    preferredTab = tab === chatTab ? 'chat' : 'footprint';
    collapsed = false;
    savePreference();
    syncDock();
  }
  for (const tab of [chatTab, footprintTab]) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      if (!canChat || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? chatTab : event.key === 'End' || tab === chatTab ? footprintTab : chatTab;
      selectTab(next);
      next.focus();
    });
  }
  collapseButton.addEventListener('click', () => {
    if (!canChat) return;
    collapsed = !collapsed;
    savePreference();
    syncDock();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (send.disabled) return;
    const hadFocus = form.contains(env.activeElement);
    await mirror.send({ ...getPlace(), via: 'sandbox' });
    resizeInput();
    const active = env.activeElement;
    const idleFocus = env.embedded
      ? (active === null && (!document.activeElement || document.activeElement === document.body || document.activeElement === env.domRoot?.host))
      : (active === null || active === env.stageEl || active === document.body);
    if (viewingChat && !input.disabled && (form.contains(active) || (hadFocus && idleFocus))) {
      input.focus({ preventScroll: true });
    }
  });
  input.addEventListener('input', resizeInput);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  dock.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
  }, { passive: true });
  for (const type of ['pointerdown', 'mousedown']) dock.addEventListener(type, event => event.stopPropagation());

  return {
    receive: mirror.receive, offline: mirror.offline, setBotName: mirror.setBotName,
    setLive(on) {
      if (live === on) return;
      live = on;
      if (!live) setUnread(false);
      syncDock();
    },
  };
}

export function getCharacterElements(companionMirror) {
  const dock = $('#l2dDock');
  return {
    avaEl: $('.st-ava'),
    companion: {
      dock: companionMirror ? dock : null,
      mirror: companionMirror ? $('#l2dMirror') : null,
      titleEl: companionMirror ? $('#l2dTitle') : null,
      subBarEl: companionMirror ? $('#l2dSubBar') : null,
      actsEl: companionMirror ? $('#l2dActs') : null,
      minBtn: companionMirror ? $('#l2dMinBtn') : null,
      statusEl: companionMirror ? $('#figureStatus') : null,
    },
  };
}


const COO_STYLES = [
  ['薄荷猫耳', 'mint-cat-none-none-bell'],
  ['蜜桃兔耳', 'heart-bunny-bow-none-bowtie'],
  ['海盐水手', 'navigator-sailor-headphones-none-scarf'],
  ['奶黄光环', 'naicoo-halo-none-round-none'],
  ['星夜礼帽', 'purple-tophat-none-monocle-bowtie'],
];
const QUICK_ACTIONS = [
  ['happy', '开心'], ['love', '喜欢'], ['shy', '害羞'], ['wink', '眨眼'], ['smug', '得意'],
  ['surprised', '惊讶'], ['angry', '生气'], ['sad', '委屈'], ['cry', '大哭'], ['confused', '疑惑'],
  ['dizzy', '晕乎'], ['wave', '挥手'], ['bow', '鞠躬'], ['jump', '跳跃'], ['dance', '跳舞'],
];

export function createWardrobePanel(companion, select, act) {
  const { dock, mirror, titleEl, subBarEl, actsEl, minBtn, statusEl } = companion;
  minBtn?.addEventListener('click', () => {
    const collapsed = dock.classList.toggle('collapsed');
    minBtn.textContent = collapsed ? '展开' : '收起';
    minBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  function status(kind, detail) {
    if (!statusEl) return;
    statusEl.textContent = kind === 'dom' ? '实时桌宠直连（已启用 3D 深度遮罩）'
      : kind === 'missing-desktop-pet' ? '未检测到桌宠插件（cortico-world-desktop-pet），请先安装并启用桌宠以显示角色形象'
      : kind === 'error' ? ('角色加载失败' + (detail ? ' · ' + detail : ''))
      : kind === 'loading' ? '正在加载角色' : '';
    statusEl.hidden = !statusEl.textContent;
    if (mirror) {
      mirror.dataset.capture = kind;
      mirror.style.display = (kind === 'dom' || kind === 'missing-desktop-pet') ? 'none' : '';
    }
  }

  function render(pack, scheme, picks) {
    if (!dock) return;
    dock.classList.toggle('hidden', !pack);
    if (!pack) return;
    titleEl.textContent = pack.name;
    subBarEl.replaceChildren();
    actsEl.replaceChildren();

    function row(choices, parent = subBarEl) {
      if (!choices.length) return;
      const element = document.createElement('div');
      element.className = 'l2d-subrow';
      for (const { label, id, active } of choices) {
        const button = document.createElement('button');
        button.dataset.scheme = id;
        button.textContent = label;
        button.classList.toggle('on', active);
        button.onclick = () => {
          select(pack.outfitId, id);
          const runtime = getRuntimeEnv();
          if (runtime.stageEl?.classList.contains('is-live')) {
            void runtime.apiFetch('/api/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ outfit: pack.outfitId, ...(id ? { figureScheme: id } : {}) }),
            }).catch(() => {});
          }
        };
        element.append(button);
      }
      parent.append(element);
    }
    const currentAxisScheme = pack.axes.map(axis => picks[axis.id]).join('-');
    const trivialPresets = pack.axes.length > 1 && pack.presets.length > 0 && pack.presets.every(preset =>
      pack.axes.slice(1).every(axis => preset.pick[axis.id] === pack.presets[0].pick[axis.id]));
    const presets = (pack.id === 'coo' || !trivialPresets) ? pack.presets.map((preset) => ({
      id: preset.id, label: preset.name,
      active: preset.id === scheme || pack.axes.map(axis => preset.pick[axis.id]).join('-') === currentAxisScheme,
    })) : [];
    if (pack.id === 'coo') presets.push(...COO_STYLES.map(([label, id]) => ({
      label, id, active: id === currentAxisScheme,
    })));
    row(presets);
    let axisPanel = subBarEl;
    if (pack.id === 'coo') {
      axisPanel = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '调整配饰';
      axisPanel.append(summary);
      subBarEl.append(axisPanel);
    }
    if (pack.axes.length > 1 || !pack.presets.length) {
      for (const axis of pack.axes) {
        row(axis.options.map(option => ({
          label: option.name,
          id: pack.axes.map(a => a.id === axis.id ? option.id : picks[a.id]).join('-'),
          active: picks[axis.id] === option.id,
        })), axisPanel);
      }
    }
    subBarEl.classList.toggle('hidden', !subBarEl.childElementCount);
    const supported = new Set(pack.vocab.map(word => word.id));
    const quick = supported.size ? QUICK_ACTIONS.filter(([id]) => supported.has(id)) : QUICK_ACTIONS;
    for (const [id, label] of quick) {
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = () => act(id);
      actsEl.append(button);
    }
  }
  return { status, render };
}

export function createPanel({
  options, scene: initial, host, character,
  onDemoChange, onPreviewPatch, onSelectOutfit, canLog, onEnterMapScene, onTravelMapScene,
  onUndoWorldLayout, onRedoWorldLayout, onPublishWorldLayout, onDiscardWorldDraft,
  onWorldSpotInspect, onCutawayModeChange, isCutawayAutoMode, onCameraHome,
}) {
  const env = getRuntimeEnv();
  const $ = selector => env.domRoot.querySelector(selector);
  let scene, rooms, roomById, spots, capabilities, demoScript;
  const owner = { ownerName: '角色' };
  const who = () => owner.ownerName || '角色';
  const brandMark = $('#brand .mark');
  const brandEmblem = brandMark?.querySelector('.mark-emblem');
  const bubble = $('#bubble');
  const demoAuto = $('#demoAuto');
  const logItems = [];
  let state;
  let selected = null;
  let selectedWorldSpot = null;
  let selectedPlotId = null;
  let selectedPropUid = null;
  let panelTab = 'roam';
  let editAvailable = true;
  let studioTab = 'buildings';
  let syncingEditDrag = false;
  let drawShape = 'rect';
  let drawPlotActive = false;
  const SHAPE_LABELS = { rect: '矩形', circle: '圆形', rounded: '圆角', oct: '八角' };
  const SHAPE_ICONS = { rect: '▢', circle: '◯', rounded: '⬭', oct: '⬡' };
  let propCatalog = [];
  let propCatalogLoaded = false;
  let propCategory = '全部';
  let latestSyncState = { syncCapable: Boolean(options.preview), dirty: false, status: '' };
  let latestHistoryState = { canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 };
  let source;
  if (options.embed) env.stageEl.classList.add('embed');

  function setStatusWalking(roomId, spotLabel) {
    const name = roomById.get(roomId)?.name ?? spotLabel ?? '下一处';
    $('#stWhere').textContent = `正往${name}走`;
    $('#stActivity').textContent = '…';
    $('#stEmoji').textContent = '👣';
    if (!character.isSpeaking()) showBubble('👣', `去${name}`);
  }

  function renderStatus(next) {
    state = next;
    const r = roomById.get(state.room);
    const spot = spots.get(state.spot);
    const where = state.unavailable ? '场景暂不可用' : r && capabilities.floors && r.floor
      ? `${r.floor === 2 ? '二层' : '一层'} · ${r.name}` : spot?.label ?? r?.name ?? state.fallbackWhere ?? '—';
    $('#stWhere').textContent = where;
    $('#stActivity').textContent = state.activity || '（没有说在做什么）';
    $('#stEmoji').textContent = state.emoji || '';
    $('#stSince').textContent = state.since ? `${hhmm(state.since)} 起` : '';
    $('#chipWhere').textContent = state.unavailable ? where : r?.name ?? spot?.label ?? state.fallbackWhere ?? '—';
    $('#chipAct').textContent = state.activity || '';
    if (!character.isSpeaking()) showBubble(state.emoji || (spot ? '📍' : ''), state.activity || spot?.label || r?.name || '');
    renderRoomList();
  }

  function renderBrowseStatus({ browsedName = '', residentName = '' } = {}) {
    state = { room: '', spot: '', activity: '', emoji: '', browsing: true };
    const actor = who();
    $('#stWhere').textContent = residentName ? `${actor}此刻在「${residentName}」` : '空场浏览';
    $('#stActivity').textContent = browsedName ? `正在浏览「${browsedName}」（${actor}不在此处）` : '正在空场浏览此场景';
    $('#stEmoji').textContent = '👀';
    $('#stSince').textContent = '';
    $('#chipWhere').textContent = browsedName ? `浏览 · ${browsedName}` : '空场浏览';
    $('#chipAct').textContent = residentName ? `${actor}在「${residentName}」` : '';
    showBubble('', '');
    renderRoomList();
  }
  function setOwnerName(name) {
    const n = String(name || '').trim();
    if (!n) return;
    owner.ownerName = n;
    const title = /[A-Za-z0-9]$/.test(n) ? `${n} 的世界` : `${n}的世界`;
    const titleEl = $('#brand h1');
    if (titleEl) titleEl.textContent = title;
    if (!env.embedded) document.title = `${title} · 3D 沙盘`;
    const visitLink = $('#firstPersonVisitLink');
    const visitText = visitLink?.querySelector('span');
    if (visitLink) visitLink.dataset.worldTitle = '进入' + title;
    if (visitText && visitLink.dataset.visitMode !== 'scene') visitText.textContent = '进入' + title;
    const nm = $('#ownerNameEl');
    if (nm) nm.textContent = n;
    const fb = $('#followBtn');
    if (fb) {
      const on = fb.classList.contains('on');
      fb.title = on ? `正在跟随${n}（点击取消）` : `镜头跟随${n}`;
    }
    const rb = $('#returnResidentBtn');
    if (rb) rb.textContent = `回到${n}所在场景`;
    character?.refreshAvaBadge?.();
  }
  function restoreBrandEmblem() {
    brandMark.classList.remove('has-avatar');
    delete brandMark.dataset.avatarSrc;
    if (brandEmblem) brandMark.replaceChildren(brandEmblem);
    else brandMark.replaceChildren();
  }
  function setCompanionAvatar(avatarRev) {
    const avatarUrl = avatarRev ? env.assetUrl('/api/avatar?v=' + encodeURIComponent(avatarRev)) : null;
    character?.setCompanionAvatar?.(avatarUrl);
    if (!brandMark || brandMark.dataset.avatarSrc === (avatarUrl ?? undefined)) return;
    if (!avatarUrl) {
      restoreBrandEmblem();
      return;
    }
    const img = brandMark.ownerDocument.createElement('img');
    img.className = 'mark-img';
    img.alt = '';
    img.onerror = () => {
      if (brandMark.firstElementChild === img) restoreBrandEmblem();
    };
    brandMark.dataset.avatarSrc = avatarUrl;
    brandMark.classList.add('has-avatar');
    brandMark.replaceChildren(img);
    img.src = avatarUrl;
  }
  function renderLogList() {
    const list = $('#logList');
    if (!list) return;
    list.replaceChildren();
    if (!logItems.length) {
      const empty = document.createElement('li');
      empty.className = 'log-empty';
      empty.textContent = '暂无足迹记录';
      list.append(empty);
      return;
    }
    for (const it of logItems) {
      const li = document.createElement('li');
      const tm = document.createElement('time'); tm.textContent = hhmm(it.t);
      const sp = document.createElement('span'); sp.textContent = it.text;
      li.append(tm, sp);
      list.append(li);
    }
  }
  renderLogList();
  function addLog(text) {
    if (!canLog()) return;
    logItems.unshift({ t: new Date(), text });
    logItems.length = Math.min(logItems.length, 6);
    renderLogList();
  }
  function setSource(s, { disconnected = false } = {}) {
    source = s;
    const b = $('#srcBadge');
    b.className = 'badge ' + (disconnected ? 'error' : s);
    b.textContent = disconnected ? '连接中断' : { demo: '演示', live: '实时', connecting: '连接中', error: '连接失败', preview: '验收', browse: '浏览' }[s];
    env.stageEl.classList.toggle('is-demo', s === 'demo');
    env.stageEl.classList.toggle('is-live', !options.preview && (s === 'live' || s === 'browse'));
    const liveTip = $('#livePackImportTip');
    if (liveTip) liveTip.hidden = Boolean(options.preview);
  }

  function showBubble(emoji, text, speaking = false) {
    bubble.querySelector('.b-emoji').textContent = emoji || '';
    bubble.querySelector('.b-text').textContent = text || '';
    bubble.classList.toggle('speaking', !!speaking);
    bubble.classList.toggle('empty', !emoji && !text);
  }

  function restoreAmbientBubble() {
    const presence = scene.getPresence();
    const room = roomById.get(presence.room);
    const spot = spots.get(presence.spot);
    if (!presence.arrived) showBubble('👣', `去${spot?.label || roomById.get(presence.targetRoom)?.name || ''}`);
    else showBubble(state?.emoji || (spot ? '📍' : ''), state?.activity || spot?.label || room?.name || '');
  }

  function renderRoomList() {
    const box = $('#roomList');
    const isMap = Boolean(scene?.descriptor?.isWorldMap);
    const titleEl = $('#roomListTitle');
    const hintEl = $('#roomListHint');
    box.closest('.card').hidden = !isMap && !rooms.length;
    if (isMap && !rooms.length && spots.size > 0) {
      if (titleEl) titleEl.textContent = '世界点位';
      if (hintEl) hintEl.textContent = '点点位聚焦镜头';
      const worldSpotList = [...spots.values()];
      const sig = '__world_spots__:' + worldSpotList.map(s => s.id).join(',');
      if (box.dataset.roomSig === sig) {
        for (const s of worldSpotList) {
          const btn = box.querySelector(`button.chip[data-spot-id="${CSS.escape(String(s.id))}"]`);
          if (btn) {
            btn.classList.toggle('here', s.id === state?.spot);
            btn.classList.toggle('sel', s.id === selectedWorldSpot);
          }
        }
        return;
      }
      box.dataset.roomSig = sig;
      box.replaceChildren();
      const wrap = document.createElement('div');
      wrap.className = 'chips';
      for (const s of worldSpotList) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.spotId = String(s.id);
        b.className = 'chip' + (s.id === state?.spot ? ' here' : '') + (s.id === selectedWorldSpot ? ' sel' : '');
        const icon = document.createElement('i');
        const name = document.createElement('b');
        const floor = document.createElement('small');
        icon.textContent = '📍';
        name.textContent = s.label || s.id;
        floor.textContent = s.floor && s.floor > 1 ? `${s.floor}F` : '';
        b.append(icon, name, floor);
        b.onclick = () => {
          const anchor = scene.getSpotAnchor?.(s.id);
          if (anchor?.position) {
            host.setFollow(false);
            selectedWorldSpot = s.id;
            wrap.querySelectorAll('button.chip[data-spot-id]').forEach(btn => {
              btn.classList.toggle('sel', btn.dataset.spotId === selectedWorldSpot);
            });
            onWorldSpotInspect?.(s.id);
            const [x, y, z] = anchor.position;
            host.focusHint?.({ target: [x, y + 0.7, z], distance: 11, minElevation: 0.48 });
          }
        };
        wrap.append(b);
      }
      box.append(wrap);
      return;
    }
    if (titleEl) titleEl.textContent = isMap ? '世界地标' : '房间';
    if (hintEl) hintEl.textContent = isMap ? '点地标聚焦 / 进入' : '点房间可聚焦';
    if (isMap && !rooms.length) {
      const hasInstalled = Boolean((scene.getAvailableScenes?.() || []).length || (scene.getUnplacedScenes?.() || []).length);
      const emptySig = `__empty_map__:${hasInstalled ? '1' : '0'}`;
      if (box.dataset.roomSig !== emptySig) {
        box.dataset.roomSig = emptySig;
        box.replaceChildren();
        const empty = document.createElement('p');
        empty.className = 'hint rooms-empty-hint';
        empty.textContent = hasInstalled
          ? '当前世界暂无已摆放建筑，可在「🛠️ 编辑 → 待放置场景库」中选空地放入。'
          : '当前世界暂无已摆放建筑，可在控制台「世界与房子」中导入独立房子。';
        box.append(empty);
      }
      return;
    }
    const floors = capabilities.floors ? [2, 1] : [null];
    const groups = floors.map(fl => ({
      fl,
      items: rooms.filter(r => (fl === null || r.floor === fl) && !r.minor),
    }));
    const sig = groups.map(g => `${g.fl ?? ''}:${g.items.map(r => r.id).join(',')}`).join('|');

    if (box.dataset.roomSig === sig) {
      for (const g of groups) {
        for (const r of g.items) {
          const btn = box.querySelector(`button.chip[data-room-id="${CSS.escape(String(r.id))}"]`);
          if (!btn) continue;
          btn.classList.toggle('here', r.id === state?.room);
          btn.classList.toggle('sel', r.id === selected);
          const iconEl = btn.querySelector('i');
          const nameEl = btn.querySelector('b');
          const areaEl = btn.querySelector('small');
          const iconText = r.icon || '·';
          const areaText = Number.isFinite(r.area) ? `${r.area.toFixed(1)}㎡` : '';
          if (iconEl && iconEl.textContent !== iconText) iconEl.textContent = iconText;
          if (nameEl && nameEl.textContent !== r.name) nameEl.textContent = r.name;
          if (areaEl && areaEl.textContent !== areaText) areaEl.textContent = areaText;
        }
      }
      return;
    }

    box.dataset.roomSig = sig;
    box.replaceChildren();
    for (const g of groups) {
      if (g.fl !== null) {
        const h = document.createElement('div');
        h.className = 'floor-h';
        h.textContent = g.fl === 2 ? '二层  2F' : '一层  1F';
        box.append(h);
      }
      const wrap = document.createElement('div');
      wrap.className = 'chips';
      for (const r of g.items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.roomId = String(r.id);
        b.className = 'chip' + (r.id === state?.room ? ' here' : '') + (r.id === selected ? ' sel' : '');
        const icon = document.createElement('i');
        const name = document.createElement('b');
        const area = document.createElement('small');
        icon.textContent = r.icon || '·';
        name.textContent = r.name;
        area.textContent = Number.isFinite(r.area) ? `${r.area.toFixed(1)}㎡` : '';
        b.append(icon, name, area);
        b.onclick = () => selectRoom(r.id);
        wrap.append(b);
      }
      box.append(wrap);
    }
  }
  function syncDrawPlotMode(st = {}) {
    if (typeof st.shape === 'string' && SHAPE_LABELS[st.shape]) drawShape = st.shape;
    drawPlotActive = Boolean(st.active);
    env.stageEl.classList.toggle('is-drawing-plot', drawPlotActive);
    $('#studioDrawShapeSeg')?.querySelectorAll('button[data-draw-shape]').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.drawShape === drawShape);
    });
    const studioBtn = $('#studioDrawPlotBtn');
    if (studioBtn) {
      studioBtn.classList.toggle('on', drawPlotActive);
      studioBtn.textContent = drawPlotActive ? `✏️ 圈地中（${SHAPE_LABELS[drawShape]}）` : '✏️ 鼠标圈地';
    }
    const dragBtn = $('#dragDrawPlotBtn');
    if (dragBtn) {
      dragBtn.classList.toggle('on', drawPlotActive);
      dragBtn.textContent = drawPlotActive ? `✓ 退出圈地` : '✏️ 圈地';
    }
    const hintTxt = $('#dragHintTxt');
    if (hintTxt) {
      hintTxt.textContent = drawPlotActive
        ? `✏️ 圈地（${SHAPE_ICONS[drawShape]} ${SHAPE_LABELS[drawShape]}）：左键按住拖拽拉出地块 · 右键平移 · Esc 退出`
        : '✋ 拖动编辑：可拖建筑 / 预留位 / 摆件';
    }
  }

  function syncAfterDrawPlot(res) {
    if (!res?.id) return;
    rooms = scene.getRooms();
    roomById = new Map(rooms.map(room => [room.id, room]));
    spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
    host.refreshRooms?.();
    renderRoomList();
    selectPlot(res.id, { noFocus: true });
  }

  function syncDragMode(on) {
    const active = Boolean(on);
    const topBtn = $('#dragModeBtn');
    if (topBtn) {
      topBtn.classList.toggle('on', active);
      topBtn.textContent = active ? '✓ 完成编辑' : '🛠️ 布局编辑';
    }
    const banner = $('#dragHintBanner');
    if (banner) banner.classList.toggle('hidden', !active && !drawPlotActive);
    if (!syncingEditDrag && scene?.descriptor?.isWorldMap) {
      syncingEditDrag = true;
      try {
        if (active && panelTab !== 'edit') setPanelTab('edit');
        else if (!active && panelTab === 'edit') setPanelTab('roam');
      } finally {
        syncingEditDrag = false;
      }
    }
  }

  function syncAfterDrag(target) {
    const kind = typeof target === 'object' && target ? (target.kind || 'scene') : 'scene';
    const id = typeof target === 'object' && target ? target.id : target;
    rooms = scene.getRooms();
    roomById = new Map(rooms.map(room => [room.id, room]));
    spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
    renderRoomList();
    if (kind === 'scene' && id) {
      selected = id;
      selectedPlotId = null;
      selectedPropUid = null;
      setStudioTab('buildings');
      const updatedRoom = roomById.get(id);
      if (updatedRoom) {
        const card = $('#roomCard');
        card.querySelector('.rc-name').textContent = `${updatedRoom.icon || ''} ${updatedRoom.name}`;
        card.querySelector('.rc-en').textContent = [updatedRoom.en, capabilities.floors && updatedRoom.floor ? (updatedRoom.floor === 2 ? '二层' : '一层') : '',
          Number.isFinite(updatedRoom.area) ? `${updatedRoom.area.toFixed(1)}㎡` : ''].filter(Boolean).join(' · ');
      }
      renderLayoutControls(id);
    } else if (kind === 'plot' && id) {
      selectedPlotId = id;
    } else if (kind === 'prop' && id) {
      selectedPropUid = id;
    }
    renderStudio();
  }

  function applyStudioSyncUI() {
    const st = latestSyncState || {};
    const capable = Boolean(st.syncCapable);
    const isPreview = Boolean(options.preview);
    const dirty = Boolean(st.dirty);
    const layoutDirty = st.layoutDirty !== undefined ? Boolean(st.layoutDirty) : dirty;
    const pendingPacks = Number(st.pendingCandidateCount || 0);
    const saving = st.status === 'saving';
    const isConflict = st.status === 'conflict' || Boolean(st.conflictPending);
    const syncGroup = $('#studioSyncActions');
    if (syncGroup) syncGroup.hidden = !capable;
    const pubBtn = $('#studioPublishBtn');
    const disBtn = $('#studioDiscardBtn');
    const dragPub = $('#dragPublishBtn');
    if (pubBtn) {
      pubBtn.disabled = saving;
      pubBtn.classList.toggle('dirty', (dirty || isConflict) && !saving);
      pubBtn.classList.toggle('synced', !dirty && !isConflict && !saving);
      if (isPreview) {
        pubBtn.title = '把当前草稿手动同步最新布局';
        pubBtn.textContent = saving
          ? '⏳ 同步中…'
          : isConflict
            ? (pendingPacks > 0 ? `⚠ 仍以此版覆盖同步 (${pendingPacks}包)` : '⚠ 仍以此版覆盖同步')
            : dirty
              ? (pendingPacks > 0 ? `⬆ 同步最新布局 (${pendingPacks}包) ●` : '⬆ 同步最新布局 ●')
              : '✓ 已同步最新布局';
      } else {
        pubBtn.title = '将当前大世界摆放保存到本地数据目录（AI 将自动同步新位置）';
        pubBtn.textContent = saving
          ? '⏳ 保存中…'
          : isConflict
            ? '⚠ 仍覆盖保存'
            : dirty
              ? '💾 保存布局 ●'
              : '✓ 布局已保存';
      }
    }
    if (dragPub) {
      dragPub.hidden = !capable;
      dragPub.disabled = saving;
      dragPub.classList.toggle('dirty', (dirty || isConflict) && !saving);
      if (isPreview) {
        dragPub.title = '将草稿手动同步最新布局';
        const countLabel = pendingPacks ? ' (' + pendingPacks + '包)' : '';
        dragPub.textContent = saving ? '⏳ 同步中' : isConflict ? '⚠ 确认覆盖同步' + countLabel : dirty ? '⬆ 同步' + countLabel + ' ●' : '✓ 已同步';
      } else {
        dragPub.title = '保存当前大世界布局到本地数据目录';
        dragPub.textContent = saving ? '⏳ 保存中' : isConflict ? '⚠ 确认覆盖' : dirty ? '💾 保存 ●' : '✓ 已保存';
      }
    }
    if (disBtn) {
      disBtn.disabled = !layoutDirty || saving;
      disBtn.title = isPreview
        ? '放弃本地未同步草稿，重新拉取已保存的世界布局'
        : '放弃本地未保存草稿，恢复已保存的世界布局';
    }

    const footer = $('#studioSyncNote');
    if (footer) {
      footer.style.color = isConflict ? '#ffd084' : st.status === 'error' ? '#ff9a9a' : st.status === 'synced' ? '#8cf0b8' : '';
      if (isPreview) {
        if (st.status === 'saving') footer.textContent = '⏳ 正在写入共享布局、同步资源包与所用素材到雨的世界…';
        else if (isConflict) footer.textContent = st.message || '⚠ 检测到旧版本草稿冲突：再点一次上方「仍以此版覆盖同步」即以当前验收台画面与全部资源包覆盖同步（或点「放弃草稿」恢复线上旧版）。';
        else if (st.status === 'error') footer.textContent = st.message || '⚠ 同步失败（草稿仍安全留在当前浏览器本地）';
        else if (st.status === 'reloaded') footer.textContent = '↩ 已拉取雨的世界当前正式布局（可按 Ctrl+Z 找回草稿）';
        else if (capable && dirty && pendingPacks > 0) footer.textContent = `● 有 ${pendingPacks} 个新导入资源包${layoutDirty ? '与当前布局草稿' : ''}待同步，点「同步最新布局」正式写入。`;
        else if (capable && dirty) footer.textContent = st.message || '● 当前编辑仅暂存本地草稿，确认后点「同步最新布局」正式生效。';
        else if (capable) footer.textContent = st.message || '✓ 已与雨的世界线上布局一致；后续导入资源包或修改布局，点同步即全部写入。';
        else footer.textContent = '已自动载入共享世界配置（本页微调暂存当前浏览器，支持 Ctrl+Z 撤回）。';
      } else {
        if (st.status === 'saving') footer.textContent = '⏳ 正在将世界布局保存到本地数据目录…';
        else if (isConflict) footer.textContent = st.message || '⚠ 检测到世界布局已被其他页面更新：再点一次上方「仍覆盖保存」即以当前画面覆盖（或点「放弃草稿」恢复最新版）。';
        else if (st.status === 'error') footer.textContent = st.message || '⚠ 保存失败（草稿仍安全留在当前浏览器本地）';
        else if (st.status === 'reloaded') footer.textContent = '↩ 已恢复当前已保存的世界布局（可按 Ctrl+Z 找回草稿）';
        else if (capable && dirty) footer.textContent = st.message || '● 当前摆放仅暂存当前浏览器，点「保存布局」写入本地数据目录。';
        else if (capable) footer.textContent = st.message || '✓ 当前大世界布局已保存；后续拖动建筑、预留位或摆件后点保存即可持久化。';
        else footer.textContent = '已自动载入共享世界配置（本页微调暂存当前浏览器，支持 Ctrl+Z 撤回）。';
      }
    }
  }

  function setStudioSyncStatus(next) {
    if (typeof next === 'string') {
      latestSyncState = { ...latestSyncState, status: next };
    } else if (next && typeof next === 'object') {
      const keepMsg = !('message' in next) && next.status === latestSyncState.status ? latestSyncState.message : next.message;
      latestSyncState = { ...latestSyncState, ...next, message: keepMsg };
    }
    applyStudioSyncUI();
  }

  function setStudioHistoryState(next) {
    if (next && typeof next === 'object') latestHistoryState = { ...latestHistoryState, ...next };
    const { canUndo, canRedo, undoCount, redoCount } = latestHistoryState;
    for (const id of ['#studioUndoBtn', '#dragUndoBtn']) {
      const b = $(id);
      if (!b) continue;
      b.disabled = !canUndo;
      b.textContent = undoCount > 0 ? `↶ 撤回(${undoCount})` : '↶ 撤回';
    }
    for (const id of ['#studioRedoBtn', '#dragRedoBtn']) {
      const b = $(id);
      if (!b) continue;
      b.disabled = !canRedo;
      b.textContent = redoCount > 0 ? `↷ 重做(${redoCount})` : '↷ 重做';
    }
  }

  function hidePropHoverPop() {
    const pop = $('#propPreviewPop');
    if (pop) pop.classList.add('hidden');
  }

  function showPropHoverPop(item, src, anchorRect) {
    const pop = $('#propPreviewPop');
    const img = $('#propPreviewImg');
    if (!pop || !img || !src) return;
    img.src = env.assetUrl(src);
    $('#propPreviewTitle').textContent = item.label || item.id;
    const fp = Array.isArray(item.footprint) ? `${item.footprint[0]}×${item.footprint[1]}m` : '';
    const kb = Math.max(1, Math.round((item.size || 0) / 1024));
    $('#propPreviewInfo').textContent = [item.category, fp, `${kb} KB`].filter(Boolean).join(' · ');
    pop.classList.remove('hidden');
    const panelEl = $('#panel');
    const pRect = panelEl ? panelEl.getBoundingClientRect() : anchorRect;
    const left = Math.max(12, pRect.left - env.stageOrigin().left - 198);
    const top = Math.max(12, Math.min(env.viewportSize().height - 248, anchorRect.top - env.stageOrigin().top - 30));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  async function refreshPropCatalog() {
    const hint = $('#studioPropsDirHint');
    try {
      if (options.preview) {
        const res = await env.apiFetch('/api/preview/props', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          propCatalog = Array.isArray(data?.props) ? data.props : [];
          propCatalogLoaded = true;
          if (hint) hint.textContent = `素材库/models/（已扫描 ${propCatalog.length} 个 .glb）`;
          renderStudio();
          return propCatalog;
        }
      }
      const res = await env.assetFetch('/assets/world-props/street-props/catalog.json', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        propCatalog = (data?.items || []).map(it => ({
          id: it.id,
          relPath: `street-props/${it.file}`,
          file: it.file,
          label: it.label || it.id,
          category: it.category || '街景部件',
          footprint: it.footprint || [2.4, 2.4],
          size: it.size || 0,
          url: `/assets/world-props/street-props/${encodeURIComponent(it.file)}`,
          thumbUrl: it.thumb
            ? `/assets/world-props/street-props/${it.thumb.split('/').map(encodeURIComponent).join('/')}`
            : `/assets/world-props/street-props/thumbs/${encodeURIComponent(it.id)}.png`,
          staged: true,
        }));
        propCatalogLoaded = true;
        if (hint) hint.textContent = `内置共享部件（${propCatalog.length} 个）`;
        renderStudio();
        return propCatalog;
      }
    } catch { /* ignore */ }
    propCatalogLoaded = true;
    renderStudio();
    return propCatalog;
  }

  function setPanelTab(next) {
    const isMap = Boolean(scene?.descriptor?.isWorldMap && typeof scene.getPlotsState === 'function');
    const canEdit = isMap && editAvailable;
    let tab = (next === 'view' || next === 'edit') ? next : 'roam';
    if (tab === 'edit' && !canEdit) tab = 'roam';
    panelTab = tab;
    $('#panelTabs')?.querySelectorAll('button[data-ptab]').forEach(btn => {
      const on = btn.dataset.ptab === panelTab;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
    });
    const panes = {
      roam: $('#panelPaneRoam'),
      view: $('#panelPaneView'),
      edit: $('#panelPaneEdit'),
    };
    for (const [key, el] of Object.entries(panes)) {
      if (el) el.hidden = key !== panelTab;
    }
    if (!syncingEditDrag && canEdit) {
      const wantDrag = panelTab === 'edit';
      if (Boolean(host.isDragMode?.()) !== wantDrag) {
        syncingEditDrag = true;
        try { host.setDragMode?.(wantDrag); }
        finally { syncingEditDrag = false; }
      }
    }
    if (panelTab !== 'edit') hidePropHoverPop();
    if (panelTab === 'edit' && canEdit) {
      setStudioTab(studioTab);
      renderStudio();
      if (studioTab === 'buildings' && selected && roomById.has(selected)) renderLayoutControls(selected);
    }
  }

  function setEditAvailable(enabled) {
    editAvailable = Boolean(enabled);
    const canEdit = Boolean(scene?.descriptor?.isWorldMap && typeof scene.getPlotsState === 'function' && editAvailable);
    const editTabBtn = $('#panelTabs button[data-ptab="edit"]');
    if (editTabBtn) editTabBtn.hidden = !canEdit;
    if (!canEdit && panelTab === 'edit') setPanelTab('roam');
  }

  function setStudioTab(next) {
    studioTab = (next === 'props' || next === 'plots') ? next : 'buildings';
    $('#studioTabBuildings')?.classList.toggle('on', studioTab === 'buildings');
    $('#studioTabPlots')?.classList.toggle('on', studioTab === 'plots');
    $('#studioTabProps')?.classList.toggle('on', studioTab === 'props');
    const bldPane = $('#studioBuildingsPane');
    const plotsPane = $('#studioPlotsPane');
    const propsPane = $('#studioPropsPane');
    if (bldPane) bldPane.hidden = studioTab !== 'buildings';
    if (plotsPane) plotsPane.hidden = studioTab !== 'plots';
    if (propsPane) propsPane.hidden = studioTab !== 'props';
    if (panelTab === 'edit' && studioTab === 'props' && !propCatalogLoaded) void refreshPropCatalog();
  }

  function selectPlot(plotId, { noFocus = false } = {}) {
    if (!scene?.descriptor?.isWorldMap) return;
    selected = null;
    selectedPropUid = null;
    selectedPlotId = plotId || null;
    host.selectRoom(null);
    $('#roomCard')?.classList.add('hidden');
    $('#rcLayoutBox')?.classList.add('hidden');
    scene.selectPlot?.(selectedPlotId);
    renderRoomList();
    if (selectedPlotId) {
      setPanelTab('edit');
      setStudioTab('plots');
      if (!noFocus) {
        const hint = scene.getPlotFocusHint?.(selectedPlotId);
        if (hint) host.focusHint?.(hint);
      }
    }
    renderStudio();
    if (selectedPlotId) $('#plotEditorBox')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  function selectProp(uid, { noFocus = false } = {}) {
    if (!scene?.descriptor?.isWorldMap) return;
    selected = null;
    selectedPlotId = null;
    selectedPropUid = uid || null;
    host.selectRoom(null);
    $('#roomCard')?.classList.add('hidden');
    $('#rcLayoutBox')?.classList.add('hidden');
    scene.selectProp?.(selectedPropUid);
    renderRoomList();
    if (selectedPropUid) {
      setPanelTab('edit');
      setStudioTab('props');
      if (!noFocus) {
        const hint = scene.getPropFocusHint?.(selectedPropUid);
        if (hint) host.focusHint?.(hint);
      }
    }
    renderStudio();
    if (selectedPropUid) $('#propEditorBox')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  function handleCreatePlot(sizePreset = 'M') {
    if (!scene?.descriptor?.isWorldMap || typeof scene.createPlot !== 'function') return null;
    const created = scene.createPlot({ sizePreset, shape: drawShape });
    if (!created) return null;
    if (!host.isDragMode?.()) host.setDragMode?.(true);
    rooms = scene.getRooms();
    roomById = new Map(rooms.map(room => [room.id, room]));
    spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
    host.refreshRooms?.();
    selectPlot(created.id, { noFocus: false });
    return created;
  }

  async function handleSpawnProp(item) {
    if (!scene?.descriptor?.isWorldMap || typeof scene.addProp !== 'function' || !item) return null;
    hidePropHoverPop();
    // 预览草稿中的自定义模型由只读接口提供，保存后从素材目录加载。
    const url = (options.preview && !item.staged && item.previewUrl) ? item.previewUrl : item.url;
    const created = scene.addProp({ relPath: item.relPath, url, label: item.label });
    if (!created) return null;
    if (!host.isDragMode?.()) host.setDragMode?.(true);
    selectProp(created.uid, { noFocus: false });
    return created;
  }

  function renderStudio() {
    const card = $('#worldStudioCard');
    if (!card) return;
    const isMap = Boolean(scene?.descriptor?.isWorldMap && typeof scene.getPlotsState === 'function');
    card.hidden = !isMap;
    if (!isMap) return;

    const bldList = $('#studioBuildingList');
    if (bldList) {
      bldList.replaceChildren();
      for (const r of rooms) {
        if (r.minor) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'studio-chip' + (r.isCopy ? ' custom' : '') + (r.id === selected ? ' sel' : '');
        b.textContent = `${r.icon || '🏠'} ${r.name}`;
        b.title = r.en ? `${r.name} · ${r.en}` : r.name;
        b.onclick = () => selectRoom(r.id);
        bldList.append(b);
      }
    }
    const bldEmpty = $('#buildingEmptyHint');
    const hasSelBuilding = Boolean(selected && roomById.has(selected));
    const plots = scene.getPlotsState?.() || [];
    const emptyPlots = plots.filter(p => !p.occupiedByKey);
    const unplacedScenes = scene.getUnplacedScenes?.() || [];
    const availScenes = scene.getAvailableScenes?.() || [];
    const hasInstalledScenes = availScenes.length > 0 || rooms.length > 0 || unplacedScenes.length > 0;
    if (bldEmpty) {
      bldEmpty.hidden = hasSelBuilding;
      bldEmpty.textContent = rooms.length
        ? '点选上方建筑，或直接在 3D 地图上按住建筑拖动即可调整位置、朝向与大小。'
        : hasInstalledScenes
          ? '当前世界暂未摆放建筑，可从下方「待放置场景库」选一块空地放入。'
          : '尚未安装任何独立房子，可在控制台「世界与房子」中导入 .zip 后摆放到此世界。';
    }
    if (hasSelBuilding) renderLayoutControls(selected);
    else $('#rcLayoutBox')?.classList.add('hidden');

    const unplacedBox = $('#studioUnplacedBox');
    const unplacedTitle = $('#studioUnplacedTitle');
    const unplacedTip = $('#studioUnplacedTip');
    const unplacedList = $('#studioUnplacedList');
    if (unplacedBox && unplacedTitle && unplacedList) {
      unplacedTitle.textContent = `📦 待放置场景库（${unplacedScenes.length}）`;
      if (unplacedTip) {
        unplacedTip.textContent = unplacedScenes.length
          ? '已安装但未摆在当前世界的场景，选一块空地即可放入（各主题独立保存）。'
          : hasInstalledScenes
            ? '已安装的场景均已摆在当前世界中，选中建筑可随时收起回此处。'
            : '当前还没有已安装的独立房子；在控制台「世界与房子」导入后即可摆放到空地块。';
      }
      unplacedList.replaceChildren();
      for (const item of unplacedScenes) {
        const row = document.createElement('div');
        row.className = 'unplaced-item';
        row.dataset.sceneKey = item.key;
        row.dataset.sceneId = item.id;

        const head = document.createElement('div');
        head.className = 'unplaced-item-head';
        const nm = document.createElement('b');
        nm.textContent = item.name;
        nm.title = `${item.name} (${item.id})`;
        const tag = document.createElement('small');
        tag.className = 'unplaced-tag' + (item.hiddenByUser ? ' stowed' : '');
        if (item.hiddenByUser) {
          tag.textContent = '已收起';
        } else if (item.nativeOtherThemes?.length) {
          tag.textContent = `原属 ${item.nativeOtherThemes.map(t => getWorldMapThemeLabel(t)).join('/')}`;
        } else {
          tag.textContent = '通用场景';
        }
        head.append(nm, tag);

        const act = document.createElement('div');
        act.className = 'unplaced-item-actions';
        if (emptyPlots.length > 0 && typeof scene.placeSceneOnPlot === 'function') {
          const sel = document.createElement('select');
          sel.className = 'unplaced-plot-select';
          sel.setAttribute('aria-label', `为 ${item.name} 选择空地块`);
          for (const p of emptyPlots) {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = `${p.id} · ${p.zoneName} (${Math.round(p.width)}×${Math.round(p.depth)}m)`;
            sel.append(opt);
          }
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'unplaced-place-btn';
          btn.textContent = '放入本世界';
          btn.title = `将「${item.name}」主身放入所选空地块`;
          btn.onclick = () => {
            const plotId = sel.value;
            if (!plotId) return;
            const res = scene.placeSceneOnPlot?.(item.key, plotId, { copy: false });
            if (!res) return;
            rooms = scene.getRooms();
            roomById = new Map(rooms.map(r => [r.id, r]));
            spots = new Map(scene.getSpots().map(s => [s.id, s]));
            host.refreshRooms?.();
            renderRoomList();
            renderStudio();
            selectRoom(res.key);
          };
          act.append(sel, btn);
        } else {
          const note = document.createElement('span');
          note.className = 'hint';
          note.style.margin = '0';
          note.textContent = '当前暂无空地块';
          const goPlot = document.createElement('button');
          goPlot.type = 'button';
          goPlot.className = 'rc-layout-reset';
          goPlot.textContent = '去新建空位';
          goPlot.onclick = () => setStudioTab('plots');
          act.append(note, goPlot);
        }

        row.append(head, act);
        unplacedList.append(row);
      }
    }
    const plotList = $('#studioPlotList');
    if (plotList) {
      plotList.replaceChildren();
      for (const p of plots) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'studio-chip' + (p.custom ? ' custom' : '') + (p.id === selectedPlotId ? ' sel' : '');
        const tag = p.occupiedLabel ? '占' : '空';
        const sh = p.shape || 'rect';
        const shIcon = sh !== 'rect' ? `${SHAPE_ICONS[sh] || ''} ` : '';
        const dimTxt = (sh === 'circle' || sh === 'oct') && Math.abs(p.width - p.depth) < 0.1
          ? `Ø${Math.round(p.width * 10) / 10}m`
          : `${Math.round(p.width * 10) / 10}×${Math.round(p.depth * 10) / 10}m`;
        const label = document.createElement('b');
        const detail = document.createElement('small');
        label.textContent = `${shIcon}${p.id}`;
        detail.textContent = `${dimTxt}·${tag}`;
        b.append(label, detail);
        b.title = `${p.id} · ${p.label || p.zoneName} · ${SHAPE_LABELS[sh] || '矩形'}（${p.occupiedLabel ? '已入驻 ' + p.occupiedLabel : '空置预留位'}）`;
        b.onclick = () => selectPlot(p.id);
        plotList.append(b);
      }
    }

    const activePlot = plots.find(p => p.id === selectedPlotId) || null;
    const pBox = $('#plotEditorBox');
    if (pBox) {
      pBox.classList.toggle('hidden', !activePlot);
      if (activePlot) {
        const activeShape = activePlot.shape || 'rect';
        const activeDim = (activeShape === 'circle' || activeShape === 'oct') && Math.abs(activePlot.width - activePlot.depth) < 0.1
          ? `Ø${activePlot.width}m`
          : `${activePlot.width}×${activePlot.depth}m`;
        const title = $('#plotEditorTitle');
        if (title) title.textContent = `${activePlot.id} · ${SHAPE_LABELS[activeShape] || '矩形'} · ${activeDim}`;
        const focusBtn = $('#plotFocusBtn');
        if (focusBtn) focusBtn.onclick = () => {
          const hint = scene.getPlotFocusHint?.(activePlot.id);
          if (hint) host.focusHint?.(hint);
        };
        const rmBtn = $('#plotRemoveBtn');
        if (rmBtn) {
          rmBtn.textContent = activePlot.custom ? '删除位' : '复位';
          rmBtn.classList.toggle('danger', Boolean(activePlot.custom));
          rmBtn.disabled = !activePlot.custom && !activePlot.hasOverride;
          rmBtn.onclick = () => {
            scene.deleteOrResetPlot?.(activePlot.id);
            selectedPlotId = activePlot.custom ? null : activePlot.id;
            rooms = scene.getRooms();
            roomById = new Map(rooms.map(r => [r.id, r]));
            host.refreshRooms?.();
            renderRoomList();
            renderStudio();
          };
        }

        const applyPlotPatch = (patch) => {
          const updated = scene.updatePlot?.(activePlot.id, patch);
          rooms = scene.getRooms();
          roomById = new Map(rooms.map(r => [r.id, r]));
          host.refreshRooms?.();
          if (selected) renderLayoutControls(selected);
          renderStudio();
          return updated;
        };

        pBox.querySelectorAll('[data-plot-shape]').forEach(btn => {
          const sh = btn.dataset.plotShape || 'rect';
          btn.classList.toggle('on', activeShape === sh);
          btn.onclick = () => {
            if (sh === 'circle' || sh === 'oct') {
              const avg = Math.round(((activePlot.width + activePlot.depth) * 0.5) * 2) / 2;
              applyPlotPatch({ shape: sh, width: avg, depth: avg });
            } else {
              applyPlotPatch({ shape: sh });
            }
          };
        });

        pBox.querySelectorAll('[data-plot-size]').forEach(btn => {
          const sz = btn.dataset.plotSize;
          const dim = sz === 'S' ? 8 : sz === 'M' ? 12 : 16;
          btn.classList.toggle('on', Math.abs(activePlot.width - dim) < 0.2 && Math.abs(activePlot.depth - dim) < 0.2);
          btn.onclick = () => applyPlotPatch({ width: dim, depth: dim });
        });

        const wIn = $('#plotWidthRange'), wVal = $('#plotWidthVal');
        if (wIn && wVal) {
          bindBatchSlider(wIn);
          wIn.value = String(activePlot.width);
          wVal.textContent = `${activePlot.width}m`;
          wIn.oninput = () => {
            const v = Number(wIn.value);
            wVal.textContent = `${v}m`;
            scene.updatePlot?.(activePlot.id, { width: v });
          };
          wIn.onchange = () => renderStudio();
        }
        const dIn = $('#plotDepthRange'), dVal = $('#plotDepthVal');
        if (dIn && dVal) {
          bindBatchSlider(dIn);
          dIn.value = String(activePlot.depth);
          dVal.textContent = `${activePlot.depth}m`;
          dIn.oninput = () => {
            const v = Number(dIn.value);
            dVal.textContent = `${v}m`;
            scene.updatePlot?.(activePlot.id, { depth: v });
          };
          dIn.onchange = () => renderStudio();
        }
        const rIn = $('#plotRotRange'), rVal = $('#plotRotVal'), r90 = $('#plotRot90');
        if (rIn && rVal) {
          bindBatchSlider(rIn);
          rIn.value = String(activePlot.faceYawDeg);
          rVal.textContent = `${activePlot.faceYawDeg}°`;
          rIn.oninput = () => {
            const deg = Number(rIn.value) % 360;
            rVal.textContent = `${deg}°`;
            scene.updatePlot?.(activePlot.id, { faceYawDeg: deg });
          };
          rIn.onchange = () => renderStudio();
        }
        if (r90) {
          r90.onclick = () => applyPlotPatch({ faceYawDeg: (Math.round(activePlot.faceYawDeg / 90) * 90 + 90) % 360 });
        }

        const esRow = $('#plotEmptyStyleRow'), esSel = $('#plotEmptyStyleSelect');
        if (esRow && esSel) {
          esRow.hidden = Boolean(activePlot.occupiedByKey);
          esSel.value = activePlot.emptyStyle || 'auto';
          esSel.onchange = () => applyPlotPatch({ emptyStyle: esSel.value });
        }

        // 空预留位直接选场景包放入主身 / 复刻（清晰分组，未放本世界的场景默认直放主身）
        const placeBox = $('#plotPlaceSceneBox');
        const placeSel = $('#plotPlaceSceneSelect');
        const placeCopyBtn = $('#plotPlaceCopyBtn');
        const placeMoveBtn = $('#plotPlaceMoveBtn');
        const occBox = $('#plotOccupiedBox');
        const availScenes = scene.getAvailableScenes?.() || [];
        if (placeBox && placeSel) {
          const canPlace = !activePlot.occupiedByKey && availScenes.length > 0 && typeof scene.placeSceneOnPlot === 'function';
          placeBox.hidden = !canPlace;
          if (canPlace) {
            const prevVal = placeSel.value;
            const unplacedAvail = availScenes.filter(s => s.placed === false);
            const placedAvail = availScenes.filter(s => s.placed !== false);
            const availByKey = new Map(availScenes.map(s => [s.key, s]));
            placeSel.replaceChildren();
            if (unplacedAvail.length > 0) {
              const grpUnplaced = document.createElement('optgroup');
              grpUnplaced.label = '未放在本世界的场景（放置主身）';
              for (const s of unplacedAvail) {
                const opt = document.createElement('option');
                opt.value = s.key;
                opt.textContent = s.hiddenByUser ? `${s.name}（已收起）` : s.name;
                grpUnplaced.append(opt);
              }
              placeSel.append(grpUnplaced);
            }
            if (placedAvail.length > 0) {
              const grpPlaced = document.createElement('optgroup');
              grpPlaced.label = '本世界已放置场景（添加外观复刻）';
              for (const s of placedAvail) {
                const opt = document.createElement('option');
                opt.value = s.key;
                opt.textContent = s.name;
                grpPlaced.append(opt);
              }
              placeSel.append(grpPlaced);
            }
            if (prevVal && availByKey.has(prevVal)) {
              placeSel.value = prevVal;
            } else if (unplacedAvail.length > 0) {
              placeSel.value = unplacedAvail[0].key;
            }
            const doPlace = (copy) => {
              const targetKey = placeSel.value;
              if (!targetKey) return;
              const res = scene.placeSceneOnPlot?.(targetKey, activePlot.id, { copy });
              if (!res) return;
              rooms = scene.getRooms();
              roomById = new Map(rooms.map(r => [r.id, r]));
              spots = new Map(scene.getSpots().map(s => [s.id, s]));
              host.refreshRooms?.();
              renderRoomList();
              renderStudio();
              selectRoom(res.key);
            };
            const syncPlaceButtons = () => {
              const cur = availByKey.get(placeSel.value);
              const isUnplacedSel = Boolean(cur && cur.placed === false);
              if (placeCopyBtn) {
                if (isUnplacedSel) {
                  placeCopyBtn.textContent = '📍 放入本世界（主身）';
                  placeCopyBtn.title = '将该场景真实主身放入此地块（仅影响当前世界主题）';
                  placeCopyBtn.onclick = () => doPlace(false);
                } else {
                  placeCopyBtn.textContent = '+ 复刻一栋放此位';
                  placeCopyBtn.title = '保留原有主建筑，额外复刻一栋放入这块空地';
                  placeCopyBtn.onclick = () => doPlace(true);
                }
              }
              if (placeMoveBtn) {
                placeMoveBtn.hidden = isUnplacedSel;
                placeMoveBtn.textContent = '移主栋到此位';
                placeMoveBtn.onclick = () => doPlace(false);
              }
            };
            placeSel.onchange = syncPlaceButtons;
            syncPlaceButtons();
          }
        }
        if (occBox) {
          occBox.hidden = !activePlot.occupiedByKey;
          if (activePlot.occupiedByKey) {
            const lbl = $('#plotOccupiedLabel');
            if (lbl) lbl.textContent = `已入驻：${activePlot.occupiedLabel || activePlot.occupiedByKey}`;
            const locBtn = $('#plotLocateOccupantBtn');
            if (locBtn) locBtn.onclick = () => selectRoom(activePlot.occupiedByKey);
          }
        }
      }
    }

    // 摆件素材库分类筛选 + 3D 缩略图可视化卡片网格
    const catsBox = $('#studioPropCats');
    const categories = ['全部', ...new Set(propCatalog.map(it => it.category || '其他'))];
    if (!categories.includes(propCategory)) propCategory = '全部';
    if (catsBox) {
      catsBox.replaceChildren();
      catsBox.hidden = categories.length <= 2;
      if (categories.length > 2) {
        for (const cat of categories) {
          const cb = document.createElement('button');
          cb.type = 'button';
          cb.className = 'prop-cat-btn' + (cat === propCategory ? ' on' : '');
          cb.textContent = cat;
          cb.onclick = () => { propCategory = cat; renderStudio(); };
          catsBox.append(cb);
        }
      }
    }

    const catBox = $('#studioPropCatalog');
    if (catBox) {
      catBox.replaceChildren();
      hidePropHoverPop();
      const filtered = propCategory === '全部'
        ? propCatalog
        : propCatalog.filter(it => (it.category || '其他') === propCategory);
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'hint';
        empty.style.gridColumn = '1 / -1';
        empty.textContent = propCatalogLoaded ? '素材库/models/ 暂无 .glb 模型' : '点「刷新」扫描素材库…';
        catBox.append(empty);
      } else {
        for (const item of filtered) {
          const cardBtn = document.createElement('button');
          cardBtn.type = 'button';
          cardBtn.className = 'prop-card';
          cardBtn.dataset.propId = item.id;

          const wrap = document.createElement('div');
          wrap.className = 'prop-thumb-wrap';
          const cacheKey = `${item.relPath}:${item.size || 0}`;
          const initialSrc = item.thumbUrl || getCachedPropThumb(cacheKey);
          let activeThumbSrc = initialSrc;
          if (initialSrc) {
            const img = document.createElement('img');
            img.src = env.assetUrl(initialSrc);
            img.alt = item.label;
            img.loading = 'lazy';
            wrap.append(img);
          } else {
            const ph = document.createElement('div');
            ph.className = 'prop-thumb-ph';
            ph.textContent = '3D 预览生成中…';
            wrap.append(ph);
            const modelUrl = item.previewUrl || item.url;
            if (modelUrl) {
              void requestPropThumb(cacheKey, modelUrl).then(dataUrl => {
                if (!dataUrl || !wrap.isConnected) return;
                activeThumbSrc = dataUrl;
                const img = document.createElement('img');
                img.src = dataUrl;
                img.alt = item.label;
                wrap.replaceChildren(img, badge);
              });
            }
          }
          const badge = document.createElement('span');
          badge.className = 'prop-add-badge';
          badge.textContent = '+ 放入';
          wrap.append(badge);

          const nm = document.createElement('div');
          nm.className = 'prop-card-name';
          nm.textContent = item.label;
          const meta = document.createElement('div');
          meta.className = 'prop-card-meta';
          const fp = Array.isArray(item.footprint) ? `${item.footprint[0]}×${item.footprint[1]}m` : '';
          const category = document.createElement('span');
          const footprint = document.createElement('span');
          category.textContent = item.category || '';
          footprint.textContent = fp;
          meta.append(category, footprint);

          cardBtn.append(wrap, nm, meta);
          cardBtn.onclick = () => { void handleSpawnProp(item); };
          cardBtn.onmouseenter = () => {
            if (activeThumbSrc) showPropHoverPop(item, activeThumbSrc, cardBtn.getBoundingClientRect());
          };
          cardBtn.onmouseleave = hidePropHoverPop;
          catBox.append(cardBtn);
        }
      }
    }

    // 已放置摆件列表
    const placed = scene.getPropsState?.() || [];
    const placedBox = $('#studioPlacedProps');
    if (placedBox) {
      placedBox.replaceChildren();
      placedBox.hidden = !placed.length;
      if (placed.length) {
        const t = document.createElement('div');
        t.className = 'preview-list-title';
        t.textContent = `当前地图已放摆件（${placed.length}）`;
        placedBox.append(t);
        for (const pr of placed) {
          const row = document.createElement('div');
          row.className = 'preview-item';
          const sp = document.createElement('span');
          sp.textContent = pr.uid === selectedPropUid ? `★ ${pr.label}` : pr.label;
          sp.style.cursor = 'pointer';
          sp.onclick = () => selectProp(pr.uid);
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'danger';
          del.textContent = '删';
          del.onclick = () => {
            scene.removeProp?.(pr.uid);
            if (selectedPropUid === pr.uid) selectedPropUid = null;
            renderStudio();
          };
          row.append(sp, del);
          placedBox.append(row);
        }
      }
    }

    // 选中摆件微调面板
    const activeProp = placed.find(p => p.uid === selectedPropUid) || null;
    const prBox = $('#propEditorBox');
    if (prBox) {
      prBox.classList.toggle('hidden', !activeProp);
      if (activeProp) {
        const pt = $('#propEditorTitle');
        if (pt) pt.textContent = `${activeProp.label}`;
        const dupBtn = $('#propDupBtn');
        if (dupBtn) dupBtn.onclick = () => {
          const dup = scene.duplicateProp?.(activeProp.uid);
          if (dup) selectProp(dup.uid);
        };
        const delBtn = $('#propDelBtn');
        if (delBtn) delBtn.onclick = () => {
          scene.removeProp?.(activeProp.uid);
          selectedPropUid = null;
          renderStudio();
        };
        const rIn = $('#propRotRange'), rVal = $('#propRotVal'), r90 = $('#propRot90');
        if (rIn && rVal) {
          bindBatchSlider(rIn);
          rIn.value = String(activeProp.rotateDeg);
          rVal.textContent = `${activeProp.rotateDeg}°`;
          rIn.oninput = () => {
            const deg = Number(rIn.value) % 360;
            rVal.textContent = `${deg}°`;
            scene.updateProp?.(activeProp.uid, { rotateDeg: deg });
          };
          rIn.onchange = () => renderStudio();
        }
        if (r90) r90.onclick = () => {
          scene.updateProp?.(activeProp.uid, { rotateDeg: (Math.round(activeProp.rotateDeg / 90) * 90 + 90) % 360 });
          renderStudio();
        };
        const sIn = $('#propScaleRange'), sVal = $('#propScaleVal');
        if (sIn && sVal) {
          bindBatchSlider(sIn);
          sIn.value = Number(activeProp.scale).toFixed(2);
          sVal.textContent = `${Math.round(activeProp.scale * 100)}%`;
          sIn.oninput = () => {
            const sc = Number(sIn.value);
            sVal.textContent = `${Math.round(sc * 100)}%`;
            scene.updateProp?.(activeProp.uid, { scale: sc });
          };
          sIn.onchange = () => renderStudio();
        }
        const yIn = $('#propYOffRange'), yVal = $('#propYOffVal');
        if (yIn && yVal) {
          bindBatchSlider(yIn);
          yIn.value = Number(activeProp.yOff || 0).toFixed(1);
          yVal.textContent = `${Number(activeProp.yOff || 0).toFixed(1)}m`;
          yIn.oninput = () => {
            const y = Number(yIn.value);
            yVal.textContent = `${y.toFixed(1)}m`;
            scene.updateProp?.(activeProp.uid, { yOff: y });
          };
          yIn.onchange = () => renderStudio();
        }
      }
    }
    applyStudioSyncUI();
    setStudioHistoryState();
  }

  function renderLayoutControls(id) {
    const box = $('#rcLayoutBox');
    if (!box) return;
    const layout = scene.descriptor.isWorldMap ? scene.getLayoutState?.(id) : null;
    const bldEmpty = $('#buildingEmptyHint');
    if (!layout) {
      box.classList.add('hidden');
      if (bldEmpty) bldEmpty.hidden = false;
      return;
    }
    box.classList.remove('hidden');
    if (bldEmpty) bldEmpty.hidden = true;
    const curRoom = roomById.get(id);
    const titleEl = $('#buildingEditorTitle');
    if (titleEl && curRoom) titleEl.textContent = `${curRoom.icon || '🏠'} ${curRoom.name}`;

    const applyUpdate = (patch, { refocus = false } = {}) => {
      const prevPlot = layout.plotId;
      const next = patch === null ? scene.resetLayoutOverride?.(id) : scene.setLayoutOverride?.(id, patch);
      rooms = scene.getRooms();
      roomById = new Map(rooms.map(room => [room.id, room]));
      spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
      host.refreshRooms?.();
      const updatedRoom = roomById.get(id);
      if (!updatedRoom) {
        clearRoomSelection();
        return;
      }
      const card = $('#roomCard');
      card.querySelector('.rc-name').textContent = `${updatedRoom.icon || ''} ${updatedRoom.name}`;
      card.querySelector('.rc-en').textContent = [updatedRoom.en, capabilities.floors && updatedRoom.floor ? (updatedRoom.floor === 2 ? '二层' : '一层') : '',
        Number.isFinite(updatedRoom.area) ? `${updatedRoom.area.toFixed(1)}㎡` : ''].filter(Boolean).join(' · ');
      renderRoomList();
      renderStudio();
      if (refocus || (next && next.plotId !== prevPlot)) host.focusRoom(id);
    };

    const focusBtn = $('#rcFocusBtn');
    if (focusBtn) focusBtn.onclick = () => host.focusRoom(id);

    const sel = $('#rcPlotSelect');
    if (sel) {
      sel.replaceChildren();
      const byZone = new Map();
      for (const p of layout.plots) {
        const z = p.zoneName || '其他地块';
        if (!byZone.has(z)) byZone.set(z, []);
        byZone.get(z).push(p);
      }
      for (const [zoneLabel, list] of byZone.entries()) {
        const grp = document.createElement('optgroup');
        grp.label = zoneLabel;
        for (const p of list) {
          const opt = document.createElement('option');
          opt.value = p.id;
          const dim = `${Math.round(p.width || 8)}×${Math.round(p.depth || 8)}m`;
          const status = p.isCurrent
            ? (layout.customPos ? '自由摆放中' : '当前所在')
            : p.occupiedLabel ? `与「${p.occupiedLabel}」互换` : '空地';
          opt.textContent = `${status} · ${dim}（${p.id}）`;
          opt.selected = p.id === layout.plotId;
          grp.append(opt);
        }
        sel.append(grp);
      }
      sel.onchange = () => {
        if (sel.value) applyUpdate({ plot: sel.value }, { refocus: true });
      };
    }

    const resetBtn = $('#rcLayoutReset');
    const rotInput = $('#rcRotRange');
    const rotVal = $('#rcRotVal');
    const rot90 = $('#rcRot90');
    if (rotInput && rotVal) {
      bindBatchSlider(rotInput);
      rotInput.value = String(layout.rotateDeg);
      rotVal.textContent = `${layout.rotateDeg}°`;
      rotInput.oninput = () => {
        const deg = Number(rotInput.value) % 360;
        rotVal.textContent = `${deg}°`;
        const next = scene.setLayoutOverride?.(id, { rotateDeg: deg });
        if (resetBtn && next) resetBtn.disabled = !next.hasOverride;
      };
      rotInput.onchange = () => renderLayoutControls(id);
    }
    if (rot90) {
      rot90.onclick = () => {
        const cur = Number(rotInput?.value ?? layout.rotateDeg);
        applyUpdate({ rotateDeg: (Math.round(cur / 90) * 90 + 90) % 360 });
      };
    }

    const scaleInput = $('#rcScaleRange');
    const scaleVal = $('#rcScaleVal');
    if (scaleInput && scaleVal) {
      bindBatchSlider(scaleInput);
      const clamped = Math.max(0.55, Math.min(1.60, layout.scale));
      scaleInput.value = clamped.toFixed(2);
      scaleVal.textContent = `${Math.round(layout.scale * 100)}%`;
      scaleInput.oninput = () => {
        const nextScale = Number(scaleInput.value);
        scaleVal.textContent = `${Math.round(nextScale * 100)}%`;
        const next = scene.setLayoutOverride?.(id, { scale: nextScale });
        if (resetBtn && next) resetBtn.disabled = !next.hasOverride;
      };
      scaleInput.onchange = () => renderLayoutControls(id);
    }

    if (resetBtn) {
      if (layout.isCopy) {
        resetBtn.textContent = '🗑️ 删除复刻';
        resetBtn.classList.add('danger');
        resetBtn.disabled = false;
        resetBtn.title = '移除这栋复刻建筑（不影响原主场景，可 Ctrl+Z 撤回）';
        resetBtn.onclick = () => {
          if (scene.deleteSceneCopy?.(id)) {
            rooms = scene.getRooms();
            roomById = new Map(rooms.map(r => [r.id, r]));
            spots = new Map(scene.getSpots().map(s => [s.id, s]));
            host.refreshRooms?.();
            clearRoomSelection();
          }
        };
      } else {
        resetBtn.textContent = '恢复默认';
        resetBtn.classList.remove('danger');
        resetBtn.disabled = !layout.hasOverride;
        resetBtn.title = '恢复这个场景的默认地块、朝向与比例';
        resetBtn.onclick = () => applyUpdate(null, { refocus: true });
      }
    }

    const unplaceRow = $('#rcUnplaceRow');
    const unplaceBtn = $('#rcUnplaceBtn');
    if (unplaceRow && unplaceBtn) {
      const canUnplace = !layout.isCopy && typeof scene.unplaceScene === 'function';
      unplaceRow.hidden = !canUnplace;
      if (canUnplace) {
        unplaceBtn.onclick = () => {
          if (scene.unplaceScene?.(id)) {
            rooms = scene.getRooms();
            roomById = new Map(rooms.map(r => [r.id, r]));
            spots = new Map(scene.getSpots().map(s => [s.id, s]));
            host.refreshRooms?.();
            clearRoomSelection();
          }
        };
      }
    }
  }

  function selectRoom(id, { noFocus = false } = {}) {
    const r = roomById.get(id);
    if (!r) return;
    host.setFollow(false);
    selected = id;
    selectedPlotId = null;
    selectedPropUid = null;
    scene.selectPlot?.(null);
    scene.selectProp?.(null);
    host.selectRoom(id);
    scene.prepareRoomFocus?.(id);
    if (!noFocus) host.focusRoom(id);
    const card = $('#roomCard');
    card.classList.remove('hidden');
    const coverEl = card.querySelector('.rc-cover');
    if (coverEl) {
      if (scene.descriptor.isWorldMap && r.coverUrl) {
        coverEl.src = env.assetUrl(r.coverUrl);
        coverEl.classList.remove('hidden');
      } else {
        coverEl.removeAttribute('src');
        coverEl.classList.add('hidden');
      }
    }
    card.querySelector('.rc-name').textContent = `${r.icon || ''} ${r.name}`;
    card.querySelector('.rc-en').textContent = [r.en, capabilities.floors && r.floor ? (r.floor === 2 ? '二层' : '一层') : '',
      Number.isFinite(r.area) ? `${r.area.toFixed(1)}㎡` : ''].filter(Boolean).join(' · ');
    const rcNote = card.querySelector('.rc-note');
    if (rcNote) {
      const note = scene.getRoomNote?.(id);
      if (note) {
        rcNote.textContent = `📑 书桌留痕：${note}`;
        rcNote.classList.remove('hidden');
      } else {
        rcNote.classList.add('hidden');
      }
    }
    const go = card.querySelector('.rc-go');
    const walkBtn = card.querySelector('.rc-walk');
    const actor = who();
    const editJump = $('#rcEditLayoutBtn');
    const inEditMode = scene.descriptor.isWorldMap && (panelTab === 'edit' || Boolean(host.isDragMode?.()));
    if (scene.descriptor.isWorldMap) {
      const isCopy = Boolean(r.isCopy);
      const here = !isCopy && state?.room === id;
      go.hidden = false;
      go.disabled = false;
      go.textContent = isCopy ? '浏览室内（外观复刻）' : here ? `浏览室内（${actor}此刻在这）` : '浏览室内';
      go.onclick = () => onEnterMapScene?.(r.enterKey || r.id);
      if (walkBtn) {
        const canWalk = !isCopy && !here && ['demo', 'preview', 'browse'].includes(source);
        walkBtn.classList.toggle('hidden', !canWalk);
        walkBtn.disabled = false;
        walkBtn.textContent = `👣 看${actor}沿街走过去`;
        walkBtn.onclick = () => {
          walkBtn.disabled = true;
          onTravelMapScene?.(r.id);
        };
      }
      if (editJump) {
        const canEdit = Boolean(scene.getLayoutState?.(id));
        editJump.classList.toggle('hidden', !canEdit);
        editJump.onclick = () => {
          setStudioTab('buildings');
          setPanelTab('edit');
          renderStudio();
          $('#rcLayoutBox')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        };
      }
    } else {
      walkBtn?.classList.add('hidden');
      editJump?.classList.add('hidden');
      $('#rcLayoutBox')?.classList.add('hidden');
      const here = state?.room === id;
      go.hidden = source === 'browse' || !r.defaultSpot;
      go.disabled = here || !['demo', 'preview'].includes(source);
      go.textContent = here ? `${actor}就在这里` : source === 'preview' ? '走到这里' : source === 'demo' ? `让${actor}过去看看（演示）` : `由${actor}自己决定去哪儿`;
      go.onclick = () => {
        const pick = demoScript.filter(d => spots.get(d.spot)?.room === id);
        const d = pick.length ? pick[(Math.random() * pick.length) | 0] : { spot: r.defaultSpot, activity: '', emoji: '' };
        if (options.preview) onPreviewPatch({ spot: d.spot });
        else scene.goTo(d.spot, d);
        go.disabled = true;
      };
    }
    renderRoomList();
    if (inEditMode) {
      setStudioTab('buildings');
      setPanelTab('edit');
      renderStudio();
      if (!noFocus) $('#rcLayoutBox')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } else {
      setPanelTab('roam');
      const box = $('#roomList');
      const selBtn = box?.querySelector(`button.chip[data-room-id="${CSS.escape(String(id))}"]`);
      if (box && selBtn) {
        const br = box.getBoundingClientRect();
        const sr = selBtn.getBoundingClientRect();
        if (sr.top < br.top) box.scrollTop += (sr.top - br.top) - 6;
        else if (sr.bottom > br.bottom) box.scrollTop += (sr.bottom - br.bottom) + 6;
      }
      card.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function clearWorldSpotSelection() {
    if (!selectedWorldSpot) return;
    selectedWorldSpot = null;
    renderRoomList();
  }

  function clearRoomSelection() {
    selected = null;
    selectedWorldSpot = null;
    selectedPlotId = null;
    selectedPropUid = null;
    scene?.selectPlot?.(null);
    scene?.selectProp?.(null);
    host.selectRoom(null);
    $('#roomCard').classList.add('hidden');
    $('#rcLayoutBox')?.classList.add('hidden');
    renderRoomList();
    renderStudio();
  }

  function setFollowActive(on) {
    const fb = $('#followBtn');
    if (fb) {
      fb.classList.toggle('on', on);
      fb.textContent = on ? '♥ 跟随中' : '♡ 跟随';
      fb.title = on ? `正在跟随${who()}（点击取消）` : `镜头跟随${who()}`;
      fb.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (on) clearRoomSelection();
  }

  const segments = {
    view: ['#viewSeg', 'views', 'setView'],
    time: ['#timeSeg', 'dayNight', 'setTime'],
    weather: ['#weatherSeg', 'weather', 'setWeather'],
    walls: ['#wallSeg', 'walls', 'setWalls'],
    roof: ['#roofSeg', 'roof', 'setRoof'],
  };
  const CAP_DEFAULTS = {
    view: ['explode', 'stack', 'f1', 'f2'],
    time: ['auto', 'day', 'dusk', 'night'],
    weather: ['clear', 'rain'],
    walls: ['cutaway', 'low', 'full'],
    roof: ['open', 'semi', 'full'],
  };
  const capList = (cap, fallback) => (Array.isArray(cap) ? cap : cap ? fallback : []);
  function isAutoCutawayActive() {
    const viewsAllowed = capList(capabilities?.views, CAP_DEFAULTS.view);
    const wallsAllowed = capList(capabilities?.walls, CAP_DEFAULTS.walls);
    const roofAllowed = capList(capabilities?.roof, CAP_DEFAULTS.roof);
    const count = (scene?.setView && viewsAllowed.length ? 1 : 0)
      + (scene?.setWalls && wallsAllowed.length ? 1 : 0)
      + (scene?.setRoof && roofAllowed.length ? 1 : 0);
    const supportsAuto = Boolean(scene?.descriptor?.isWorldMap && (capabilities?.perBuildingCutaway || spots.size > 0) && count >= 2);
    return supportsAuto && Boolean(isCutawayAutoMode?.());
  }

  function refreshHousePresets() {
    const bar = $('#houseViewPresetBar');
    if (!bar) return;
    const viewsAllowed = capList(capabilities?.views, CAP_DEFAULTS.view);
    const wallsAllowed = capList(capabilities?.walls, CAP_DEFAULTS.walls);
    const roofAllowed = capList(capabilities?.roof, CAP_DEFAULTS.roof);
    const hasView = Boolean(scene?.setView && viewsAllowed.length);
    const hasWalls = Boolean(scene?.setWalls && wallsAllowed.length);
    const hasRoof = Boolean(scene?.setRoof && roofAllowed.length);
    const count = (hasView ? 1 : 0) + (hasWalls ? 1 : 0) + (hasRoof ? 1 : 0);
    bar.hidden = count < 2;
    const supportsAuto = Boolean(scene?.descriptor?.isWorldMap && (capabilities?.perBuildingCutaway || spots.size > 0) && count >= 2);
    const autoBtn = $('#viewPresetAutoBtn');
    const extBtn = $('#viewPresetExteriorBtn');
    const intBtn = $('#viewPresetInteriorBtn');
    if (autoBtn) autoBtn.hidden = !supportsAuto;
    bar.classList.toggle('has-auto', supportsAuto);
    if (extBtn) extBtn.textContent = supportsAuto ? '🏠 完整外观' : '🏠 整栋外观';
    if (intBtn) {
      intBtn.textContent = supportsAuto ? '🔍 全镇剖视' : '🔍 室内剖视';
      intBtn.title = viewsAllowed.includes('explode')
        ? '一键还原：分层 + 剖切墙体 + 半透屋顶，方便查看室内'
        : supportsAuto
          ? '手动剖开全镇所有建筑的屋顶与遮挡外墙'
          : '一键掀开屋顶并剖切遮挡外墙，方便在沙盒中查看室内';
    }
    if (bar.hidden) return;
    const autoOn = supportsAuto && Boolean(isCutawayAutoMode?.());
    const st = scene.getSettings?.() || {};
    const intView = viewsAllowed.includes('explode') ? 'explode' : null;
    const isExt = !autoOn
      && (!hasView || !viewsAllowed.includes('stack') || st.view === 'stack')
      && (!hasWalls || st.walls === 'full')
      && (!hasRoof || st.roof === 'full');
    const isInt = !autoOn
      && (!hasView || !intView || st.view === intView)
      && (!hasWalls || st.walls === 'cutaway')
      && (!hasRoof || st.roof === 'semi' || st.roof === 'open');
    autoBtn?.classList.toggle('on', autoOn);
    extBtn?.classList.toggle('on', isExt);
    intBtn?.classList.toggle('on', isInt);
    for (const key of ['view', 'walls', 'roof']) {
      const el = $(segments[key][0]);
      el?.querySelectorAll('button').forEach(b => b.classList.toggle('on', !autoOn && b.dataset.v === st[key]));
    }
  }

  function applyHousePreset(mode) {
    if (!scene) return;
    if (mode === 'auto') {
      onCutawayModeChange?.('auto');
      refreshHousePresets();
      return;
    }
    onCutawayModeChange?.('manual');
    const viewsAllowed = capList(capabilities?.views, CAP_DEFAULTS.view);
    const wallsAllowed = capList(capabilities?.walls, CAP_DEFAULTS.walls);
    const roofAllowed = capList(capabilities?.roof, CAP_DEFAULTS.roof);
    const desired = mode === 'exterior'
      ? {
        view: viewsAllowed.includes('stack') ? 'stack' : undefined,
        walls: wallsAllowed.includes('full') ? 'full' : undefined,
        roof: roofAllowed.includes('full') ? 'full' : undefined,
      }
      : {
        view: viewsAllowed.includes('explode') ? 'explode' : (viewsAllowed.includes('stack') ? 'stack' : undefined),
        walls: wallsAllowed.includes('cutaway') ? 'cutaway' : wallsAllowed.find(v => v !== 'full'),
        roof: roofAllowed.includes('semi') ? 'semi' : (roofAllowed.includes('open') ? 'open' : roofAllowed.find(v => v !== 'full')),
      };
    const patch = {};
    if (desired.view && scene.setView) { patch.view = desired.view; scene.setView(desired.view); }
    if (desired.walls && scene.setWalls) { patch.walls = desired.walls; scene.setWalls(desired.walls); }
    if (desired.roof && scene.setRoof) { patch.roof = desired.roof; scene.setRoof(desired.roof); }
    if (!scene.descriptor.isWorldMap && options.preview && source !== 'browse' && Object.keys(patch).length) {
      onPreviewPatch(patch);
    }
    refreshHousePresets();
  }

  function refreshSolarClock(clockState = host.getClockState?.()) {
    const box = $('#solarClockBox');
    if (!box) return;
    const enabled = Boolean(scene?.setTime && capabilities?.dayNight);
    box.hidden = !enabled;
    if (!enabled) return;
    const st = clockState || { active: false, hour: currentClockHour(), timelapse: false };
    const settings = scene.getSettings?.() || {};
    let displayHour = st.hour;
    if (!st.active) {
      if (settings.time === 'day') displayHour = 12.0;
      else if (settings.time === 'dusk') displayHour = 17.4;
      else if (settings.time === 'night') displayHour = 22.0;
      else displayHour = currentClockHour();
    }
    const desc = describeClockHour(displayHour);
    const iconEl = $('#solarClockIcon');
    const timeEl = $('#solarClockTime');
    const periodEl = $('#solarClockPeriod');
    const rangeEl = $('#solarClockRange');
    const playBtn = $('#solarTimelapseBtn');
    const resetBtn = $('#solarResetBtn');
    if (iconEl) iconEl.textContent = desc.icon;
    if (timeEl) timeEl.textContent = formatClockHour(displayHour);
    if (periodEl) periodEl.textContent = st.active ? `${desc.label} · 手动` : desc.label;
    if (rangeEl && env.activeElement !== rangeEl) rangeEl.value = String(displayHour);
    if (playBtn) {
      playBtn.classList.toggle('on', Boolean(st.timelapse));
      playBtn.textContent = st.timelapse ? '⏸ 暂停' : '▶ 缩时';
    }
    if (resetBtn) resetBtn.hidden = !st.active;
    if (st.active) {
      $('#timeSeg')?.querySelectorAll('button').forEach(b => b.classList.remove('on'));
    } else if (settings.time) {
      $('#timeSeg')?.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.time));
    }
  }

  function refreshSeg(key, value) {
    const el = $(segments[key][0]);
    const clockActive = key === 'time' && Boolean(host.getClockState?.().active);
    const autoCutaway = (key === 'view' || key === 'walls' || key === 'roof') && isAutoCutawayActive();
    el?.querySelectorAll('button').forEach(b => b.classList.toggle('on', !clockActive && !autoCutaway && b.dataset.v === value));
    if (key === 'view' || key === 'walls' || key === 'roof') refreshHousePresets();
    if (key === 'time') refreshSolarClock();
  }
  function refreshBackdropControls() {
    const bdRow = $('#worldBackdropRow');
    const blurRow = $('#worldBackdropBlurRow');
    if (!bdRow || !blurRow) return;
    const isMap = Boolean(scene?.descriptor?.isWorldMap);
    const st = host.getWorldBackdropState?.() || { enabled: true, blur: 'soft', active: false, yieldedByScene: false };
    const showBd = !isMap && !st.yieldedByScene;
    bdRow.style.display = showBd ? '' : 'none';
    blurRow.style.display = (showBd && st.enabled) ? '' : 'none';
    $('#worldBackdropSeg')?.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', (b.dataset.v === 'on') === Boolean(st.enabled));
    });
    $('#worldBackdropBlurSeg')?.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.v === st.blur);
    });
  }
  function refreshQualityControls() {
    const q = host.getRenderQualityState?.() || { preset: 'standard' };
    $('#renderQualitySeg')?.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.v === q.preset);
    });
  }

  function syncAfterHistory() {
    if (!scene?.descriptor?.isWorldMap) return;
    rooms = scene.getRooms();
    roomById = new Map(rooms.map(room => [room.id, room]));
    spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
    host.refreshRooms?.();
    if (selected && !roomById.has(selected)) {
      clearRoomSelection();
      return;
    }
    renderRoomList();
    if (selected && roomById.has(selected)) renderLayoutControls(selected);
    renderStudio();
  }

  function setScene(next) {
    scene = next;
    ({ capabilities, demoScript } = scene.descriptor);
    rooms = scene.getRooms();
    roomById = new Map(rooms.map(room => [room.id, room]));
    spots = new Map(scene.getSpots().map(spot => [spot.id, spot]));
    const name = scene.descriptor.name;
    $('#brandScene').textContent = typeof name === 'string' ? name : name?.zh || name?.en || '';
    const isMap = Boolean(scene.descriptor.isWorldMap);
    const hasStudio = Boolean(isMap && typeof scene.getPlotsState === 'function');
    env.stageEl.classList.toggle('is-map', isMap);
    const editTabBtn = $('#panelTabs button[data-ptab="edit"]');
    if (editTabBtn) editTabBtn.hidden = !(hasStudio && editAvailable);
    const titleEl = $('#roomListTitle');
    const hintEl = $('#roomListHint');
    if (titleEl) titleEl.textContent = isMap ? '世界地标' : '房间';
    if (hintEl) hintEl.textContent = isMap ? '点地标聚焦 / 进入' : '点房间可聚焦';
    env.stageEl.classList.toggle('mirror-off', !capabilities.companionMirror && !options.preview);
    clearRoomSelection();
    hidePropHoverPop();
    refreshTraceChips();
    applyStudioSyncUI();
    renderStudio();
    refreshBackdropControls();
    refreshQualityControls();
    setPanelTab(panelTab);
    const settings = scene.getSettings();
    for (const [key, [selector, capability, method]] of Object.entries(segments)) {
      const el = $(selector);
      const cap = capabilities[capability];
      const allowed = capList(cap, CAP_DEFAULTS[key]);
      const enabled = Boolean(scene[method] && allowed.length);
      el.hidden = !enabled;
      (el.closest('.row') || el).style.display = enabled ? '' : 'none';
      refreshSeg(key, settings[key]);
      el.querySelectorAll('button').forEach(button => {
        const value = button.dataset.v;
        if (key === 'view' && value === 'stack') {
          button.textContent = allowed.includes('explode') ? '合拢' : '全部楼层';
        }
        button.hidden = Array.isArray(cap)
          ? !cap.includes(value)
          : (key === 'view' && !capabilities.floors && ['f1', 'f2'].includes(value));
        button.onclick = () => {
          if (key === 'time') host.setClockHour?.(null);
          if (scene.descriptor.isWorldMap) {
            if (key === 'view' || key === 'walls' || key === 'roof') {
              const wasAuto = isAutoCutawayActive();
              const prevSettings = scene.getSettings?.() || {};
              onCutawayModeChange?.('manual');
              if (wasAuto) {
                const wallsAllowed = capList(capabilities?.walls, CAP_DEFAULTS.walls);
                const roofAllowed = capList(capabilities?.roof, CAP_DEFAULTS.roof);
                if (key === 'view' && prevSettings.walls === 'full' && prevSettings.roof === 'full') {
                  const nextWalls = wallsAllowed.includes('cutaway') ? 'cutaway' : wallsAllowed.find(v => v !== 'full');
                  const nextRoof = value === 'f1'
                    ? (roofAllowed.includes('open') ? 'open' : roofAllowed.find(v => v !== 'full'))
                    : (roofAllowed.includes('semi') ? 'semi' : roofAllowed.includes('open') ? 'open' : roofAllowed.find(v => v !== 'full'));
                  if (nextWalls) scene.setWalls?.(nextWalls);
                  if (nextRoof) scene.setRoof?.(nextRoof);
                } else if (key === 'walls' && value !== 'full' && prevSettings.roof === 'full') {
                  const nextRoof = roofAllowed.includes('semi') ? 'semi' : (roofAllowed.includes('open') ? 'open' : roofAllowed.find(v => v !== 'full'));
                  if (nextRoof) scene.setRoof?.(nextRoof);
                }
              }
            }
            scene[method]?.(value);
            return;
          }
          if (options.preview && source !== 'browse') onPreviewPatch({ [key]: value });
          else scene[method]?.(value);
        };
      });
    }
    refreshHousePresets();
    refreshSolarClock();
  }
  setScene(initial);

  function setActiveOutfit(id) {
    $('#outfitBar')?.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.id === id));
  }

  function renderOutfitBar(outfits, active) {
    const bar = $('#outfitBar');
    if (!bar) return;
    const fold = bar.closest('.wardrobe-fold');
    if (fold) fold.hidden = !outfits.length;
    bar.replaceChildren();
    for (const o of outfits) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = o.id;
      b.textContent = o.name;
      b.title = o.desc;
      b.classList.toggle('on', o.id === active);
      b.onclick = () => {
        if (options.preview) {
          onPreviewPatch({ outfit: o.id });
        } else {
          character.setOutfit(o.id);
          onSelectOutfit?.(o.id);
        }
        addLog(`换上了「${o.name}」`);
      };
      bar.append(b);
    }
  }

  $('#followBtn').onclick = host.toggleFollow;
  $('#homeBtn').onclick = () => {
    host.setFollow(false);
    clearRoomSelection();
    onCameraHome?.();
    host.resetCamera();
  };
  $('#viewPresetAutoBtn')?.addEventListener('click', () => applyHousePreset('auto'));
  $('#viewPresetExteriorBtn')?.addEventListener('click', () => applyHousePreset('exterior'));
  $('#viewPresetInteriorBtn')?.addEventListener('click', () => applyHousePreset('interior'));
  $('#solarClockRange')?.addEventListener('input', ev => {
    host.setClockHour?.(Number(ev.target.value));
  });
  $('#solarTimelapseBtn')?.addEventListener('click', () => {
    const st = host.getClockState?.();
    host.setClockTimelapse?.(!st?.timelapse);
  });
  $('#solarResetBtn')?.addEventListener('click', () => {
    host.setClockHour?.(null);
    if (scene?.setTime) {
      if (scene.descriptor.isWorldMap || !(options.preview && source !== 'browse')) scene.setTime('auto');
      else onPreviewPatch({ time: 'auto' });
    }
    refreshSolarClock();
  });
  $('#panelTabs')?.querySelectorAll('button[data-ptab]').forEach(btn => {
    btn.addEventListener('click', () => setPanelTab(btn.dataset.ptab));
  });
  for (const fold of env.domRoot.querySelectorAll('.wardrobe-fold')) {
    fold.addEventListener('toggle', () => {
      const hint = fold.querySelector('.w-fold-hint');
      if (hint) hint.textContent = fold.open ? '收起' : '展开';
    });
  }
  const controlsTip = $('#quickControlsTip');
  const controlsTipClose = $('#quickControlsTipClose');
  const CONTROLS_TIP_KEY = 'xiaoyu-house.controls-tip-dismissed';
  if (controlsTip && !options.shot && !options.embed) {
    let dismissed = false;
    try { dismissed = localStorage.getItem(CONTROLS_TIP_KEY) === '1'; } catch { /* ignore */ }
    if (!dismissed) controlsTip.classList.remove('hidden');
    controlsTipClose?.addEventListener('click', () => {
      controlsTip.classList.add('hidden');
      try { localStorage.setItem(CONTROLS_TIP_KEY, '1'); } catch { /* ignore */ }
    });
  }
  $('#studioTabBuildings')?.addEventListener('click', () => setStudioTab('buildings'));
  $('#studioTabPlots')?.addEventListener('click', () => setStudioTab('plots'));
  $('#studioTabProps')?.addEventListener('click', () => setStudioTab('props'));
  $('#studioRefreshProps')?.addEventListener('click', () => { void refreshPropCatalog(); });
  $('#studioUndoBtn')?.addEventListener('click', () => onUndoWorldLayout?.());
  $('#dragUndoBtn')?.addEventListener('click', () => onUndoWorldLayout?.());
  $('#studioRedoBtn')?.addEventListener('click', () => onRedoWorldLayout?.());
  $('#dragRedoBtn')?.addEventListener('click', () => onRedoWorldLayout?.());
  $('#studioPublishBtn')?.addEventListener('click', () => { void onPublishWorldLayout?.(); });
  $('#dragPublishBtn')?.addEventListener('click', () => { void onPublishWorldLayout?.(); });
  $('#studioDiscardBtn')?.addEventListener('click', () => { void onDiscardWorldDraft?.(); });
  $('#worldBackdropSeg')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      host.setWorldBackdropEnabled?.(btn.dataset.v === 'on');
      refreshBackdropControls();
    });
  });
  $('#worldBackdropBlurSeg')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      host.setWorldBackdropBlur?.(btn.dataset.v);
      refreshBackdropControls();
    });
  });
  $('#renderQualitySeg')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      host.setRenderQuality?.(btn.dataset.v);
      refreshQualityControls();
    });
  });
  $('#studioDrawShapeSeg')?.querySelectorAll('button[data-draw-shape]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextShape = btn.dataset.drawShape || 'rect';
      drawShape = nextShape;
      if (drawPlotActive) host.setDrawPlotMode?.(true, drawShape);
      else syncDrawPlotMode({ active: false, shape: drawShape });
    });
  });
  const toggleDrawPlot = () => {
    if (!scene?.descriptor?.isWorldMap) return;
    host.setDrawPlotMode?.(!drawPlotActive, drawShape);
  };
  $('#studioDrawPlotBtn')?.addEventListener('click', toggleDrawPlot);
  $('#dragDrawPlotBtn')?.addEventListener('click', toggleDrawPlot);
  env.domRoot.querySelectorAll('[data-new-plot]').forEach(btn => {
    btn.addEventListener('click', () => handleCreatePlot(btn.dataset.newPlot || 'M'));
  });
  demoAuto.onchange = onDemoChange;

  const COMPACT_WIDTH = 900;
  let isCompact = env.viewportSize().width <= COMPACT_WIDTH;

  function syncCompactMode() {
    const nextCompact = env.viewportSize().width <= COMPACT_WIDTH;
    env.stageEl.classList.toggle('is-compact', nextCompact);
    if (nextCompact !== isCompact) {
      isCompact = nextCompact;
      env.stageEl.classList.remove('compact-panel-open');
      if (isCompact) env.stageEl.classList.remove('zen');
      host.resize();
    }
    const zb = $('#zenBtn');
    if (zb) {
      if (isCompact) {
        const open = env.stageEl.classList.contains('compact-panel-open');
        zb.textContent = open ? '✕ 收起面板' : '☰ 面板';
        zb.setAttribute('aria-expanded', String(open));
      } else {
        const on = env.stageEl.classList.contains('zen');
        zb.textContent = on ? '展开面板' : '✦ 纯净视图';
        zb.setAttribute('aria-expanded', String(!on));
      }
    }
  }

  function toggleZen(force) {
    if (isCompact) {
      const open = typeof force === 'boolean' ? !force : !env.stageEl.classList.contains('compact-panel-open');
      env.stageEl.classList.remove('zen');
      env.stageEl.classList.toggle('compact-panel-open', open);
    } else {
      const on = typeof force === 'boolean' ? force : !env.stageEl.classList.contains('zen');
      env.stageEl.classList.toggle('zen', on);
    }
    syncCompactMode();
    host.resize();
  }
  if ($('#zenBtn')) $('#zenBtn').onclick = () => toggleZen();
  const compactObserver = new ResizeObserver(syncCompactMode);
  compactObserver.observe(env.stageEl);
  env.onResize(syncCompactMode);
  env.own(() => compactObserver.disconnect());
  syncCompactMode();
  bindFullscreenButton($('#fullscreenBtn'));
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
  const hasOpenOverlay = () => Boolean(
    env.domRoot.querySelector('dialog[open]')
    || ($('#packLibraryBackdrop') && !$('#packLibraryBackdrop').classList.contains('hidden'))
    || ($('#worldMapThemePopover') && !$('#worldMapThemePopover').hidden),
  );
  env.listen(env.embedded ? env.domRoot : window, 'keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isEditableKeyTarget(ev)) return;
    if (hasOpenOverlay()) return;
    if (ev.key === 'h' || ev.key === 'H') toggleZen();
  });

  // 桌宠同款台词气泡 + 【动作】/<表情> + 张合嘴联动表单
  if ($('#petSayForm')) {
    $('#petSayForm').onsubmit = (ev) => {
      ev.preventDefault();
      const inp = $('#petSayInput');
      if (inp && inp.value.trim()) {
        if (options.preview) onPreviewPatch({ say: inp.value.trim() });
        else character.say(inp.value.trim());
      }
    };
  }

  function refreshTraceChips() {
    const { note, weather } = scene.getTraces();
    const wrap = $('#stTraces'), noteEl = $('#stNoteChip'), wxEl = $('#stWeatherChip');
    if (!wrap || !noteEl || !wxEl) return;
    if (note) {
      noteEl.textContent = `📑 ${note}`;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.classList.add('hidden');
    }
    if (weather) {
      wxEl.textContent = `${scene.getSettings().weather === 'rain' ? '🌧️' : '☀️'} ${weather}`;
      wxEl.classList.remove('hidden');
    } else {
      wxEl.classList.add('hidden');
    }
    wrap.classList.toggle('hidden', !note && !weather);
  }

  function finishLoading() {
    const loader = $('#loader');
    if (options.noIntro) loader.style.display = 'none';
    setTimeout(() => loader.classList.add('done'), 250);
  }

  function focusUnplacedScene(key) {
    setPanelTab('edit');
    setStudioTab('buildings');
    const row = env.domRoot.querySelector(`.unplaced-item[data-scene-key="${CSS.escape(key)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.querySelector('select, button')?.focus({ preventScroll: true });
  }

  return {
    addLog, setSource, setScene, renderStatus, renderBrowseStatus, setStatusWalking, showBubble, restoreAmbientBubble,
    setOwnerName, setCompanionAvatar, getOwnerName: who,
    selectRoom, selectPlot, selectProp, clearWorldSpotSelection, setPanelTab, setEditAvailable, setFollowActive, setZen: toggleZen, refreshSeg, refreshTraceChips, finishLoading, focusUnplacedScene,
    syncDragMode, syncAfterDrag, syncDrawPlotMode, syncAfterDrawPlot, syncAfterHistory, renderStudio, refreshPropCatalog, setStudioSyncStatus, setStudioHistoryState,
    refreshBackdropControls, refreshQualityControls, refreshSolarClock, refreshHousePresets, applyHousePreset,
    setActiveOutfit, renderOutfitBar, isDemoAuto: () => demoAuto.checked,
    updateClock: date => {
      $('#stClock').textContent = hhmm(date);
      if (!host.getClockState?.().active && scene?.getSettings?.().time === 'auto') refreshSolarClock();
    },
  };
}
