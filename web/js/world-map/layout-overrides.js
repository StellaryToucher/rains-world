import { getRuntimeEnv } from '../core/runtime-env.js';
// 雨的世界 · 大地图布局、可建可拖预留位、可复用素材摆件与跨端口共享配置引擎
// 支持：
// 1. 场景包 scene.json 内可选 `worldMap: { zone, plot, size, rotateDeg, scale, hideLargeGround, hideNames }`；
// 2. 场景摆放覆盖（换地块/互换、0°–360° 朝向、缩放、Shift 自由坐标）；
// 3. 预留位全生命周期管理（新建 S/M/L 或 6–22m 自定义宽×深预留位、内置预留位同样可拖/改大小/旋转/隐藏原占位小品/复位）；
// 4. 素材库可复用 3D 摆件（增删改查/复制/高度微调/跨端口同步）；
// 5. 保存后，各页面从同一个网关读取世界布局。

const STORAGE_KEY = 'xiaoyu-house.world-map-layout.v1';
export const WORLD_LAYOUT_STORAGE_KEY = STORAGE_KEY;
const CANDIDATE_KEY_RE = /^candidate-([a-z0-9][a-z0-9_-]*)-[0-9a-f]{12}$/i;
export const SCALE_MIN = 0.55;
export const SCALE_MAX = 1.60;
export const PLOT_DIM_MIN = 4.0;
export const PLOT_DIM_MAX = 40.0;
export const PROP_SCALE_MIN = 0.40;
export const PROP_SCALE_MAX = 2.50;
export const PROP_YOFF_MIN = -1.5;
export const PROP_YOFF_MAX = 12.0;

export const PLOT_SHAPES = ['rect', 'circle', 'rounded', 'oct'];
export function cleanPlotShape(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return PLOT_SHAPES.includes(s) ? s : 'rect';
}

export const PLOT_SIZE_PRESETS = {
  S: { id: 'S', w: 8.0,  d: 8.0,  label: '小型 8×8m' },
  M: { id: 'M', w: 12.0, d: 12.0, label: '中型 12×12m' },
  L: { id: 'L', w: 16.0, d: 16.0, label: '大型 16×16m' },
};

let syncEnabled = false;
let syncStatusCb = null;
let historyChangeCb = null;
let memStore = null;
let serverBaselineJson = '';
let lastSyncedAt = '';
let lastSyncStatus = '';
let pendingCandidateCount = 0;
let localEditSeq = 0;
let isPublishing = false;
const MAX_HISTORY = 50;
const undoStack = [];
const redoStack = [];
let batchDepth = 0;
let batchBaseline = null;

function round2(n) { return Math.round(n * 100) / 100; }
function round1(n) { return Math.round(n * 10) / 10; }

export function clampLayoutScale(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1.0;
  return round2(Math.max(SCALE_MIN, Math.min(SCALE_MAX, n)));
}

export function clampPlotDim(v, fallback = 8.0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return round1(Math.max(PLOT_DIM_MIN, Math.min(PLOT_DIM_MAX, n)));
}

export function clampPropScale(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1.0;
  return round2(Math.max(PROP_SCALE_MIN, Math.min(PROP_SCALE_MAX, n)));
}

export function clampPropYOff(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(PROP_YOFF_MIN, Math.min(PROP_YOFF_MAX, n)));
}

export function normalizeRotateDeg(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const r = ((Math.round(n) % 360) + 360) % 360;
  return r === 360 ? 0 : r;
}

export function normalizeCustomPos(v) {
  if (!Array.isArray(v) || v.length < 2) return null;
  const x = Number(v[0]), z = Number(v[1]);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return [round2(x), round2(z)];
}

function pickThemeVal(raw, theme) {
  if (raw == null) return undefined;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw[theme];
  return raw;
}

function cleanSceneEntry(v) {
  if (!v || typeof v !== 'object') return null;
  const entry = {};
  if (v.hidden === true) {
    entry.hidden = true;
  } else {
    if (typeof v.plot === 'string' && v.plot.trim()) entry.plot = v.plot.trim();
    const cp = normalizeCustomPos(v.pos);
    if (cp) entry.pos = cp;
  }
  if (Number.isFinite(Number(v.rotateDeg))) entry.rotateDeg = normalizeRotateDeg(v.rotateDeg);
  if (Number.isFinite(Number(v.scale))) entry.scale = clampLayoutScale(v.scale);
  return Object.keys(entry).length ? entry : null;
}

function cleanEmptyStyle(raw) {
  if (raw === 'pavilion' || raw === 'shops' || raw === 'plaza' || raw === 'empty') return raw;
  return null;
}

function cleanPlotEntry(id, v) {
  if (!v || typeof v !== 'object') return null;
  const entry = {};
  const es = cleanEmptyStyle(v.emptyStyle);
  const sh = cleanPlotShape(v.shape);
  if (v.custom === true) {
    entry.custom = true;
    entry.id = String(id);
    if (typeof v.label === 'string' && v.label.trim()) entry.label = v.label.trim().slice(0, 28);
    if (typeof v.zone === 'string' && v.zone.trim()) entry.zone = v.zone.trim();
    entry.x = Number.isFinite(Number(v.x)) ? round2(Number(v.x)) : 0;
    entry.z = Number.isFinite(Number(v.z)) ? round2(Number(v.z)) : 0;
    entry.width = clampPlotDim(v.width, 12.0);
    entry.depth = clampPlotDim(v.depth, 12.0);
    entry.faceYawDeg = normalizeRotateDeg(v.faceYawDeg ?? 0);
    if (sh !== 'rect') entry.shape = sh;
    if (es) entry.emptyStyle = es;
    return entry;
  }
  if (Number.isFinite(Number(v.x))) entry.x = round2(Number(v.x));
  if (Number.isFinite(Number(v.z))) entry.z = round2(Number(v.z));
  if (Number.isFinite(Number(v.width))) entry.width = clampPlotDim(v.width, 8.0);
  if (Number.isFinite(Number(v.depth))) entry.depth = clampPlotDim(v.depth, 8.0);
  if (Number.isFinite(Number(v.faceYawDeg))) entry.faceYawDeg = normalizeRotateDeg(v.faceYawDeg);
  if (typeof v.label === 'string' && v.label.trim()) entry.label = v.label.trim().slice(0, 28);
  const rawShape = typeof v.shape === 'string' ? v.shape.trim().toLowerCase() : '';
  if (PLOT_SHAPES.includes(rawShape)) entry.shape = rawShape;
  if (v.hideNativeProp === true) entry.hideNativeProp = true;
  if (es) entry.emptyStyle = es;
  return Object.keys(entry).length ? entry : null;
}

function cleanPropEntry(p) {
  if (!p || typeof p !== 'object') return null;
  const rawPath = typeof p.relPath === 'string' ? p.relPath.replaceAll('\\', '/').replace(/^\/+/, '').trim() : '';
  const relPath = rawPath.replace(/^muyu-props\//, 'street-props/');
  if (!relPath || relPath.includes('..') || !/\.glb$/i.test(relPath)) return null;
  const uid = typeof p.uid === 'string' && p.uid.trim() ? p.uid.trim() : `prop_${Math.random().toString(36).slice(2, 10)}`;
  const url = typeof p.url === 'string' && (p.url.startsWith('/assets/world-props/') || p.url.startsWith('/api/preview/props/raw/'))
    ? p.url.replace(/^\/assets\/world-props\/muyu-props\//, '/assets/world-props/street-props/')
    : '/assets/world-props/' + relPath.split('/').map(encodeURIComponent).join('/');
  return {
    uid,
    relPath,
    url,
    label: typeof p.label === 'string' && p.label.trim() ? p.label.trim().slice(0, 28) : relPath.split('/').pop().replace(/\.glb$/i, ''),
    x: Number.isFinite(Number(p.x)) ? round2(Number(p.x)) : 0,
    z: Number.isFinite(Number(p.z)) ? round2(Number(p.z)) : 0,
    yOff: clampPropYOff(p.yOff ?? 0),
    rotateDeg: normalizeRotateDeg(p.rotateDeg ?? 0),
    scale: clampPropScale(p.scale ?? 1.0),
  };
}

function cleanCopyEntry(c) {
  if (!c || typeof c !== 'object') return null;
  const rawSrc = typeof c.sourceId === 'string' ? c.sourceId.trim() : '';
  if (!rawSrc) return null;
  const sourceId = CANDIDATE_KEY_RE.exec(rawSrc)?.[1] || rawSrc;
  const uid = typeof c.uid === 'string' && c.uid.trim().startsWith('copy_')
    ? c.uid.trim()
    : `copy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const plot = typeof c.plot === 'string' && c.plot.trim() ? c.plot.trim() : '';
  const pos = normalizeCustomPos(c.pos);
  if (!plot && !pos) return null;
  const out = {
    uid,
    sourceId,
    rotateDeg: normalizeRotateDeg(c.rotateDeg ?? 0),
    scale: clampLayoutScale(c.scale ?? 1.0),
  };
  if (plot) out.plot = plot;
  if (pos) out.pos = pos;
  return out;
}

export function normalizeThemeBucket(raw) {
  const out = { scenes: {}, plots: {}, props: [], copies: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  // 兼容 v1 旧格式（主题桶下直接放 sceneKey -> { plot, pos, rotateDeg, scale }）
  const hasV2Shape = ('scenes' in raw) || ('plots' in raw) || ('props' in raw) || ('copies' in raw);
  const srcScenes = hasV2Shape ? raw.scenes : raw;
  if (srcScenes && typeof srcScenes === 'object' && !Array.isArray(srcScenes)) {
    for (const [k, v] of Object.entries(srcScenes)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const c = cleanSceneEntry(v);
      if (c) out.scenes[k] = c;
    }
  }
  if (hasV2Shape && raw.plots && typeof raw.plots === 'object' && !Array.isArray(raw.plots)) {
    for (const [id, v] of Object.entries(raw.plots)) {
      if (id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
      const c = cleanPlotEntry(id, v);
      if (c) out.plots[id] = c;
    }
  }
  if (hasV2Shape && Array.isArray(raw.props)) {
    for (const item of raw.props) {
      const c = cleanPropEntry(item);
      if (c) out.props.push(c);
    }
  }
  if (hasV2Shape && Array.isArray(raw.copies)) {
    const seenUid = new Set();
    for (const item of raw.copies) {
      const c = cleanCopyEntry(item);
      if (c && !seenUid.has(c.uid)) {
        seenUid.add(c.uid);
        out.copies.push(c);
      }
    }
  }
  return out;
}

function normalizeStore(raw) {
  const store = { version: 2, updatedAt: '', themes: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return store;
  if (raw.version === 2 && raw.themes && typeof raw.themes === 'object') {
    store.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : '';
    if (typeof raw.hasDraft === 'boolean') store.hasDraft = raw.hasDraft;
    if (typeof raw.baseUpdatedAt === 'string') store.baseUpdatedAt = raw.baseUpdatedAt;
    if (typeof raw.lastAppliedServerAt === 'string') store.lastAppliedServerAt = raw.lastAppliedServerAt;
    for (const [theme, bucket] of Object.entries(raw.themes)) {
      const nb = normalizeThemeBucket(bucket);
      if (Object.keys(nb.scenes).length || Object.keys(nb.plots).length || nb.props.length || nb.copies.length) {
        store.themes[theme] = nb;
      }
    }
    return store;
  }
  // v1 迁移
  for (const [theme, bucket] of Object.entries(raw)) {
    if (theme === 'version' || theme === 'updatedAt') continue;
    const nb = normalizeThemeBucket(bucket);
    if (Object.keys(nb.scenes).length || Object.keys(nb.plots).length || nb.props.length || nb.copies.length) {
      store.themes[theme] = nb;
    }
  }
  return store;
}

function readLocalStorageStore() {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (raw) return normalizeStore(JSON.parse(raw));
  } catch { /* ignore */ }
  return null;
}

function readStore() {
  if (memStore) return memStore;
  const local = readLocalStorageStore();
  if (local) {
    memStore = local;
    return memStore;
  }
  memStore = { version: 2, updatedAt: '', themes: {} };
  return memStore;
}

function cloneStore(store) {
  return JSON.parse(JSON.stringify(normalizeStore(store)));
}

function canonicalThemesSignature(store) {
  const norm = normalizeStore(store);
  const out = {};
  for (const theme of Object.keys(norm.themes).sort()) {
    const b = norm.themes[theme];
    const scenes = {};
    for (const k of Object.keys(b.scenes).sort()) scenes[k] = b.scenes[k];
    const plots = {};
    for (const k of Object.keys(b.plots).sort()) plots[k] = b.plots[k];
    const props = b.props.map(p => ({
      uid: p.uid,
      relPath: p.relPath,
      label: p.label,
      x: p.x,
      z: p.z,
      yOff: p.yOff,
      rotateDeg: p.rotateDeg,
      scale: p.scale,
    }));
    const copies = b.copies.map(c => ({
      uid: c.uid,
      sourceId: c.sourceId,
      plot: c.plot || '',
      pos: c.pos || null,
      rotateDeg: c.rotateDeg,
      scale: c.scale,
    }));
    out[theme] = { scenes, plots, props, copies };
  }
  return JSON.stringify(out);
}

function isStoreDirty() {
  return canonicalThemesSignature(readStore()) !== serverBaselineJson;
}

let conflictPending = false;

export function setPendingCandidateCount(count) {
  const next = Math.max(0, Number(count) || 0);
  if (next === pendingCandidateCount) return;
  pendingCandidateCount = next;
  notifyAllListeners();
}

export function getSyncState() {
  const layoutDirty = syncEnabled ? isStoreDirty() : false;
  const pendingPacks = syncEnabled ? pendingCandidateCount : 0;
  return {
    syncCapable: syncEnabled,
    dirty: layoutDirty || pendingPacks > 0,
    layoutDirty,
    pendingCandidateCount: pendingPacks,
    conflictPending: syncEnabled ? conflictPending : false,
    lastSyncedAt,
    status: lastSyncStatus,
  };
}

export function getHistoryState() {
  return {
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undoCount: undoStack.length,
    redoCount: redoStack.length,
  };
}

function notifyAllListeners(overrideStatus) {
  if (overrideStatus !== undefined) lastSyncStatus = overrideStatus;
  else if (isPublishing) lastSyncStatus = 'saving';
  else if (syncEnabled && conflictPending) lastSyncStatus = 'conflict';
  else if (syncEnabled) lastSyncStatus = (isStoreDirty() || pendingCandidateCount > 0) ? 'dirty' : 'synced';
  syncStatusCb?.(getSyncState());
  historyChangeCb?.(getHistoryState());
}

function pushUndoSnapshot(snapshot) {
  undoStack.push(cloneStore(snapshot));
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
}

function writeLocalStorage(store) {
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch { /* ignore quota errors */ }
}

function persistLocalOnly(store) {
  memStore = normalizeStore(store);
  writeLocalStorage(memStore);
}

function persistEdit(store) {
  localEditSeq++;
  conflictPending = false;
  persistLocalOnly({ ...store, updatedAt: new Date().toISOString(), hasDraft: true, baseUpdatedAt: lastSyncedAt });
  notifyAllListeners();
}

function commitStore(store, { recordHistory = true, explicitClear = false } = {}) {
  const prev = readStore();
  const next = normalizeStore(store);
  if (canonicalThemesSignature(prev) === canonicalThemesSignature(next)) {
    if (explicitClear) persistEdit(next);
    return;
  }
  if (recordHistory && batchDepth === 0) pushUndoSnapshot(prev);
  persistEdit(next);
}

export function beginHistoryBatch() {
  if (batchDepth === 0) batchBaseline = cloneStore(readStore());
  batchDepth++;
}

export function endHistoryBatch() {
  if (batchDepth <= 0) return;
  batchDepth--;
  if (batchDepth === 0 && batchBaseline) {
    const base = batchBaseline;
    batchBaseline = null;
    if (canonicalThemesSignature(base) !== canonicalThemesSignature(readStore())) {
      pushUndoSnapshot(base);
      notifyAllListeners();
    }
  }
}

export function undoWorldLayout() {
  if (batchDepth > 0) {
    batchDepth = 1;
    endHistoryBatch();
  }
  if (!undoStack.length) return false;
  const current = cloneStore(readStore());
  const prev = undoStack.pop();
  redoStack.push(current);
  if (redoStack.length > MAX_HISTORY) redoStack.shift();
  persistEdit(prev);
  return true;
}

export function redoWorldLayout() {
  if (batchDepth > 0) {
    batchDepth = 1;
    endHistoryBatch();
  }
  if (!redoStack.length) return false;
  const current = cloneStore(readStore());
  const next = redoStack.pop();
  undoStack.push(current);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  persistEdit(next);
  return true;
}

let syncEndpoint = '/api/preview/world-layout';

export function configureSharedLayoutSync({ enabled = false, endpoint = '/api/preview/world-layout', onSyncStatus = null, onHistoryChange = null } = {}) {
  syncEnabled = Boolean(enabled);
  if (typeof endpoint === 'string' && endpoint.trim()) syncEndpoint = endpoint.trim();
  syncStatusCb = typeof onSyncStatus === 'function' ? onSyncStatus : null;
  historyChangeCb = typeof onHistoryChange === 'function' ? onHistoryChange : null;
  notifyAllListeners();
}

export async function publishSharedWorldLayout({ force = false } = {}) {
  if (!syncEnabled) return { ok: false, error: '当前页面不支持写入共享世界配置' };
  if (isPublishing) return { ok: false, error: '共享布局正在同步' };
  if (batchDepth > 0) {
    batchDepth = 1;
    endHistoryBatch();
  }
  const snapshot = cloneStore(readStore());
  const seqAtSend = localEditSeq;
  const shouldForce = Boolean(force || conflictPending);
  const baseUpdatedAt = shouldForce ? '' : lastSyncedAt;
  isPublishing = true;
  notifyAllListeners('saving');
  try {
    const res = await getRuntimeEnv().apiFetch(syncEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ layout: { version: snapshot.version, themes: snapshot.themes }, baseUpdatedAt, force: shouldForce }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      isPublishing = false;
      conflictPending = true;
      notifyAllListeners('conflict');
      return {
        ok: false,
        status: 409,
        conflictPending: true,
        error: data.error || '⚠ 检测到旧版本草稿冲突：再点一次上方「仍以此版覆盖同步」即以当前画面覆盖保存（或点「放弃草稿」恢复线上旧版）。',
      };
    }
    if (!res.ok) throw Error(data.error || `HTTP ${res.status}`);
    conflictPending = false;
    const saved = data.layout ? normalizeStore(data.layout) : snapshot;
    saved.updatedAt = data.updatedAt || saved.updatedAt || new Date().toISOString();
    delete saved.baseUpdatedAt;
    for (const { scenes } of Object.values(saved.themes)) {
      for (const [key, entry] of Object.entries(scenes)) {
        const id = CANDIDATE_KEY_RE.exec(key)?.[1];
        if (!id) continue;
        scenes[id] = entry;
        delete scenes[key];
      }
    }
    serverBaselineJson = canonicalThemesSignature(saved);
    lastSyncedAt = saved.updatedAt;
    if (Number.isFinite(Number(data.pendingCandidateCount))) {
      pendingCandidateCount = Math.max(0, Number(data.pendingCandidateCount));
    }
    const editedWhileSaving = localEditSeq !== seqAtSend;
    if (editedWhileSaving) persistLocalOnly({ ...readStore(), baseUpdatedAt: lastSyncedAt });
    else persistLocalOnly({ ...saved, hasDraft: false, lastAppliedServerAt: saved.updatedAt });
    isPublishing = false;
    notifyAllListeners(editedWhileSaving || pendingCandidateCount > 0 ? 'dirty' : 'synced');
    return {
      ok: true,
      updatedAt: saved.updatedAt,
      stagedCount: Number(data.stagedCount || 0),
      syncedPacks: Array.isArray(data.syncedPacks) ? data.syncedPacks : [],
      syncedWorlds: Array.isArray(data.syncedWorlds) ? data.syncedWorlds : [],
      pendingCandidateCount,
    };
  } catch (err) {
    isPublishing = false;
    notifyAllListeners('error');
    return { ok: false, error: err?.message || '同步失败' };
  }
}

export async function discardDraftAndReloadFromServer() {
  if (!syncEnabled || isPublishing) return { ok: false };
  if (batchDepth > 0) {
    batchDepth = 1;
    endHistoryBatch();
  }
  const seqAtSend = localEditSeq;
  const baseUpdatedAt = lastSyncedAt;
  try {
    const res = await getRuntimeEnv().apiFetch(syncEndpoint, { cache: 'no-store' });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (localEditSeq !== seqAtSend || isPublishing || lastSyncedAt !== baseUpdatedAt) {
      return { ok: false, error: '布局已在拉取期间更新，请重新确认后再拉取' };
    }
    const server = normalizeStore(raw?.layout);
    const prev = readStore();
    if (canonicalThemesSignature(prev) !== canonicalThemesSignature(server)) {
      pushUndoSnapshot(prev);
    }
    conflictPending = false;
    persistLocalOnly({ ...server, hasDraft: false });
    serverBaselineJson = canonicalThemesSignature(server);
    lastSyncedAt = server.updatedAt || '';
    notifyAllListeners('reloaded');
    return { ok: true, updatedAt: server.updatedAt || '' };
  } catch (err) {
    notifyAllListeners('error');
    return { ok: false, error: err?.message || '拉取失败' };
  }
}

// 兼容别名：保留给外部脚本手动调用
export async function flushSharedLayoutSync() {
  return publishSharedWorldLayout();
}

let latestHydrateRequest = 0;

export async function hydrateSharedWorldLayout({ preview = false, readOnly = false } = {}) {
  const request = ++latestHydrateRequest;
  const baselineAtRequest = lastSyncedAt;
  try {
    let raw = null;
    let writable = Boolean(preview);
    let endpoint = preview ? '/api/preview/world-layout' : '';
    if (preview) {
      if (readOnly) {
        const local = readLocalStorageStore();
        if (local?.hasDraft === true) {
          memStore = local;
          return { loaded: true, source: 'local-draft', updatedAt: local.updatedAt || '', writable: false, endpoint };
        }
      }
      const res = await getRuntimeEnv().apiFetch(endpoint, { cache: 'no-store' });
      if (!res.ok) {
        notifyAllListeners();
        return { loaded: false, source: 'local', writable: false };
      }
      raw = await res.json();
    } else {
      // 优先请求正式网关 /api/world-layout（支持将用户大世界布局持久保存到 data/world-layout.json）；
      // 若处于纯静态预览服则自动回退读取静态 world-layout.json
      const liveRes = await getRuntimeEnv().apiFetch('/api/world-layout', { cache: 'no-store' }).catch(() => null);
      if (liveRes?.ok) {
        const liveData = await liveRes.json().catch(() => null);
        if (liveData?.ok && liveData?.layout) {
          raw = liveData;
          writable = Boolean(liveData.writable);
          endpoint = '/api/world-layout';
        }
      }
      if (!raw) {
        const staticRes = await getRuntimeEnv().assetFetch(`/js/world-map/world-layout.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!staticRes.ok) {
          notifyAllListeners();
          return { loaded: false, source: 'local', writable: false };
        }
        raw = await staticRes.json();
      }
    }
    if (request !== latestHydrateRequest || baselineAtRequest !== lastSyncedAt) {
      return { loaded: false, source: 'local', writable, endpoint };
    }
    const server = normalizeStore((preview || endpoint === '/api/world-layout') ? raw?.layout : raw);
    if (readOnly) {
      const local = readLocalStorageStore();
      if (local?.hasDraft === true) {
        const localTime = Date.parse(local.updatedAt || '') || 0;
        const serverTime = Date.parse(server.updatedAt || '') || 0;
        const serverAdvanced = Boolean(
          server.updatedAt &&
          server.updatedAt !== local.lastAppliedServerAt &&
          server.updatedAt !== local.baseUpdatedAt,
        );
        if (!serverAdvanced || localTime >= serverTime) {
          memStore = local;
          return { loaded: true, source: 'local-draft', updatedAt: local.updatedAt || '', writable: false, endpoint };
        }
      }
      memStore = server;
      return { loaded: true, source: 'shared', updatedAt: server.updatedAt, writable: false, endpoint };
    }
    if (preview && Number.isFinite(Number(raw?.pendingCandidateCount))) {
      pendingCandidateCount = Math.max(0, Number(raw.pendingCandidateCount));
    }
    const local = readStore();
    serverBaselineJson = canonicalThemesSignature(server);
    lastSyncedAt = server.updatedAt || '';
    const hasServerData = Object.keys(server.themes).length > 0;
    const hasLocalData = local.hasDraft ?? (Object.keys(local.themes).length > 0);
    const serverTime = Date.parse(server.updatedAt || '') || 0;
    const localTime = Date.parse(local.updatedAt || '') || 0;
    const serverAdvanced = Boolean(server.updatedAt && server.updatedAt !== local.lastAppliedServerAt);

    if ((preview || writable) && local.hasDraft && typeof local.baseUpdatedAt === 'string' && isStoreDirty()) {
      lastSyncedAt = local.baseUpdatedAt;
      notifyAllListeners();
      return { loaded: false, source: 'local', writable, endpoint };
    }

    if ((hasServerData || serverTime > 0) && (!hasLocalData || serverTime >= localTime || (!preview && serverAdvanced))) {
      persistLocalOnly({
        ...server,
        hasDraft: false,
        lastAppliedServerAt: server.updatedAt || '',
      });
      notifyAllListeners(preview && pendingCandidateCount > 0 ? 'dirty' : 'synced');
      return { loaded: true, source: 'shared', updatedAt: server.updatedAt, writable, endpoint };
    }
    notifyAllListeners();
    return { loaded: false, source: 'local', writable, endpoint };
  } catch {
    notifyAllListeners();
  }
  return { loaded: false, source: 'local', writable: false };
}

function getThemeBucket(theme) {
  const store = readStore();
  return normalizeThemeBucket(store.themes[theme]);
}

function saveThemeBucket(theme, bucket, opts) {
  const store = readStore();
  const nb = normalizeThemeBucket(bucket);
  const nextThemes = { ...store.themes };
  if (Object.keys(nb.scenes).length || Object.keys(nb.plots).length || nb.props.length || nb.copies.length) {
    nextThemes[theme] = nb;
  } else {
    delete nextThemes[theme];
  }
  commitStore({ version: 2, updatedAt: store.updatedAt, themes: nextThemes }, opts);
}

// ---------- 兼容导出（场景摆放覆盖） ----------
export function readAllLayoutOverrides() {
  const store = readStore();
  const out = {};
  for (const [t, b] of Object.entries(store.themes)) out[t] = { ...b.scenes };
  return out;
}

export function readThemeLayoutOverrides(theme) {
  return { ...getThemeBucket(theme).scenes };
}

export function readThemePlotConfigs(theme) {
  return { ...getThemeBucket(theme).plots };
}

export function readThemeProps(theme) {
  return getThemeBucket(theme).props.map(p => ({ ...p }));
}

export function isCopyKey(key) {
  return typeof key === 'string' && key.startsWith('copy_');
}

export function readThemeCopies(theme) {
  return getThemeBucket(theme).copies.map(c => ({ ...c }));
}

export function addSceneCopy(theme, spec = {}) {
  if (!theme) return null;
  const bucket = getThemeBucket(theme);
  const item = cleanCopyEntry({
    uid: `copy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ...spec,
  });
  if (!item) return null;
  bucket.copies.push(item);
  saveThemeBucket(theme, bucket, { immediateSync: true });
  return { ...item };
}

export function updateSceneCopy(theme, uid, patch = {}) {
  if (!theme || !uid) return null;
  const bucket = getThemeBucket(theme);
  const idx = bucket.copies.findIndex(c => c.uid === uid);
  if (idx < 0) return null;
  const prev = { ...bucket.copies[idx] };
  if ('plot' in patch) {
    if (typeof patch.plot === 'string' && patch.plot.trim()) prev.plot = patch.plot.trim();
    else delete prev.plot;
    if (!('pos' in patch)) delete prev.pos;
  }
  if ('pos' in patch) {
    const cp = normalizeCustomPos(patch.pos);
    if (cp) prev.pos = cp;
    else delete prev.pos;
  }
  if ('rotateDeg' in patch) prev.rotateDeg = normalizeRotateDeg(patch.rotateDeg ?? 0);
  if ('scale' in patch) prev.scale = clampLayoutScale(patch.scale ?? 1.0);
  const cleaned = cleanCopyEntry(prev);
  if (!cleaned) return null;
  bucket.copies[idx] = cleaned;
  saveThemeBucket(theme, bucket);
  return { ...cleaned };
}

export function removeSceneCopy(theme, uid) {
  if (!theme || !uid) return false;
  const bucket = getThemeBucket(theme);
  const before = bucket.copies.length;
  bucket.copies = bucket.copies.filter(c => c.uid !== uid);
  if (bucket.copies.length === before) return false;
  saveThemeBucket(theme, bucket, { explicitClear: true });
  return true;
}

export function readManifestWorldMap(scene, theme) {
  const wm = scene?.worldMap;
  if (!wm || typeof wm !== 'object' || Array.isArray(wm)) {
    return { zone: null, plot: null, size: null, shape: null, rotateDeg: 0, scale: 1.0, hideLargeGround: true, hideNames: [], exteriorModel: null, plinth: 'auto' };
  }
  const zoneRaw = pickThemeVal(wm.zone, theme);
  const plotRaw = pickThemeVal(wm.plot, theme);
  const sizeRaw = pickThemeVal(wm.size, theme);
  const shapeRaw = pickThemeVal(wm.shape, theme);
  const rotRaw = pickThemeVal(wm.rotateDeg ?? wm.yawDeg, theme);
  const yawRadRaw = pickThemeVal(wm.yawOffset, theme);
  const scaleRaw = pickThemeVal(wm.scale, theme);
  const plinthRaw = pickThemeVal(wm.plinth, theme);

  let rotateDeg = 0;
  if (rotRaw !== undefined && Number.isFinite(Number(rotRaw))) {
    rotateDeg = normalizeRotateDeg(rotRaw);
  } else if (yawRadRaw !== undefined && Number.isFinite(Number(yawRadRaw))) {
    rotateDeg = normalizeRotateDeg((Number(yawRadRaw) * 180) / Math.PI);
  }

  const size = typeof sizeRaw === 'string' && ['S', 'M', 'L'].includes(sizeRaw.trim().toUpperCase())
    ? sizeRaw.trim().toUpperCase()
    : null;

  const rawShape = typeof shapeRaw === 'string' ? shapeRaw.trim().toLowerCase() : '';
  const shape = PLOT_SHAPES.includes(rawShape) ? rawShape : null;

  const hideNames = Array.isArray(wm.hideNames)
    ? wm.hideNames.filter(s => typeof s === 'string' && s.trim().length > 0).map(s => s.trim().toLowerCase())
    : [];

  const rawExt = typeof wm.exteriorModel === 'string' ? wm.exteriorModel.replaceAll('\\', '/').replace(/^\/+/, '').trim() : '';
  const exteriorModel = (rawExt && !rawExt.includes('..') && !rawExt.includes(':') && /\.(glb|gltf)$/i.test(rawExt)) ? rawExt : null;

  const rawPlinth = typeof plinthRaw === 'string' ? plinthRaw.trim().toLowerCase() : '';
  const plinth = ['auto', 'flush', 'none'].includes(rawPlinth) ? rawPlinth : 'auto';

  return {
    zone: typeof zoneRaw === 'string' && zoneRaw.trim() ? zoneRaw.trim() : null,
    plot: typeof plotRaw === 'string' && plotRaw.trim() ? plotRaw.trim() : null,
    size,
    shape,
    rotateDeg,
    scale: scaleRaw !== undefined ? clampLayoutScale(scaleRaw) : 1.0,
    hideLargeGround: wm.hideLargeGround !== false,
    hideNames,
    exteriorModel,
    plinth,
  };
}

function editSceneKey(scenes, sceneKey) {
  const id = CANDIDATE_KEY_RE.exec(sceneKey)?.[1];
  if (!id || !Object.hasOwn(scenes, id)) return sceneKey;
  if (Object.hasOwn(scenes, sceneKey)) {
    scenes[id] = scenes[sceneKey];
    delete scenes[sceneKey];
  }
  return id;
}

export function setSceneLayoutOverride(theme, sceneKey, patch) {
  if (!theme || !sceneKey) return;
  if (isCopyKey(sceneKey)) {
    updateSceneCopy(theme, sceneKey, patch);
    return;
  }
  const bucket = getThemeBucket(theme);
  sceneKey = editSceneKey(bucket.scenes, sceneKey);
  const prev = bucket.scenes[sceneKey] ? { ...bucket.scenes[sceneKey] } : {};
  if ('hidden' in patch) {
    if (patch.hidden === true) {
      prev.hidden = true;
      delete prev.plot;
      delete prev.pos;
    } else {
      delete prev.hidden;
    }
  }
  if ('plot' in patch) {
    if (typeof patch.plot === 'string' && patch.plot.trim()) {
      prev.plot = patch.plot.trim();
      delete prev.hidden;
    } else {
      delete prev.plot;
    }
    if (!('pos' in patch)) delete prev.pos;
  }
  if ('pos' in patch) {
    const cp = normalizeCustomPos(patch.pos);
    if (cp) {
      prev.pos = cp;
      delete prev.hidden;
    } else {
      delete prev.pos;
    }
  }
  if ('rotateDeg' in patch) {
    if (patch.rotateDeg == null) delete prev.rotateDeg;
    else prev.rotateDeg = normalizeRotateDeg(patch.rotateDeg);
  }
  if ('scale' in patch) {
    if (patch.scale == null) delete prev.scale;
    else prev.scale = clampLayoutScale(patch.scale);
  }
  const c = cleanSceneEntry(prev);
  if (c) bucket.scenes[sceneKey] = c;
  else delete bucket.scenes[sceneKey];
  saveThemeBucket(theme, bucket);
}

export function unplaceSceneFromTheme(theme, sceneKey) {
  if (!theme || !sceneKey || isCopyKey(sceneKey)) return false;
  const bucket = getThemeBucket(theme);
  const k = editSceneKey(bucket.scenes, sceneKey);
  const prev = bucket.scenes[k] ? { ...bucket.scenes[k] } : {};
  delete prev.plot;
  delete prev.pos;
  prev.hidden = true;
  bucket.scenes[k] = cleanSceneEntry(prev);
  saveThemeBucket(theme, bucket);
  return true;
}

export function placeScenePrimaryOnTheme(theme, sceneKey, plotId, { currentAssignments = null, allowSwap = false } = {}) {
  const pid = typeof plotId === 'string' ? plotId.trim() : '';
  if (!theme || !sceneKey || !pid || isCopyKey(sceneKey)) return false;
  if (currentAssignments && typeof currentAssignments.get === 'function') {
    const occ = currentAssignments.get(pid);
    if (occ && occ.key !== sceneKey && occ.scene?.id !== sceneKey) {
      if (allowSwap) {
        const isAlreadyPlaced = Array.from(currentAssignments.values()).some(
          info => !info.isCopy && (info.key === sceneKey || info.scene?.id === sceneKey),
        );
        if (isAlreadyPlaced) {
          swapOrMoveScenePlot(theme, sceneKey, pid, currentAssignments);
          return true;
        }
      }
      return false;
    }
  }
  const bucket = getThemeBucket(theme);
  const k = editSceneKey(bucket.scenes, sceneKey);
  if (!currentAssignments && !allowSwap) {
    for (const [otherKey, otherOv] of Object.entries(bucket.scenes)) {
      if (otherKey !== k && otherOv && otherOv.hidden !== true && otherOv.plot === pid) {
        return false;
      }
    }
  }
  const next = { ...(bucket.scenes[k] || {}), plot: pid };
  delete next.hidden;
  delete next.pos;
  bucket.scenes[k] = cleanSceneEntry(next);
  saveThemeBucket(theme, bucket);
  return true;
}

function assignItemPlotInBucket(bucket, itemKey, plotId) {
  if (isCopyKey(itemKey)) {
    const idx = bucket.copies.findIndex(c => c.uid === itemKey);
    if (idx >= 0) {
      const next = { ...bucket.copies[idx], plot: plotId };
      delete next.pos;
      bucket.copies[idx] = next;
    }
    return;
  }
  const k = editSceneKey(bucket.scenes, itemKey);
  const next = { ...(bucket.scenes[k] || {}), plot: plotId };
  delete next.hidden;
  delete next.pos;
  bucket.scenes[k] = next;
}

export function swapOrMoveScenePlot(theme, sceneKey, targetPlotId, currentAssignments) {
  if (!theme || !sceneKey || !targetPlotId) return;
  let fromPlotId = null;
  let fromOverflow = false;
  let occupantKey = null;
  for (const [pid, info] of currentAssignments?.entries?.() || []) {
    if (info.key === sceneKey) {
      fromPlotId = pid;
      fromOverflow = Boolean(info.plot?.overflow);
    }
    if (pid === targetPlotId && info.key !== sceneKey) {
      occupantKey = info.key;
    }
  }
  if (fromPlotId === targetPlotId) return;

  const bucket = getThemeBucket(theme);
  assignItemPlotInBucket(bucket, sceneKey, targetPlotId);
  if (occupantKey && fromPlotId && !fromOverflow) {
    assignItemPlotInBucket(bucket, occupantKey, fromPlotId);
  }
  saveThemeBucket(theme, bucket);
}

export function clearSceneLayoutOverride(theme, sceneKey, defaultPlotId = null) {
  if (!theme || !sceneKey) return;
  if (isCopyKey(sceneKey)) {
    removeSceneCopy(theme, sceneKey);
    return;
  }
  const bucket = getThemeBucket(theme);
  delete bucket.scenes[editSceneKey(bucket.scenes, sceneKey)];
  if (defaultPlotId) {
    for (const [k, v] of Object.entries(bucket.scenes)) {
      if (v && v.plot === defaultPlotId) {
        const next = { ...v };
        delete next.plot;
        if (Object.keys(next).length) bucket.scenes[k] = next;
        else delete bucket.scenes[k];
      }
    }
  }
  saveThemeBucket(theme, bucket, { explicitClear: true });
}

export function clearThemeLayoutOverrides(theme, { keepCustomPlots = false, keepProps = false, keepCopies = false } = {}) {
  if (!theme) return;
  const prev = getThemeBucket(theme);
  const nextPlots = {};
  if (keepCustomPlots) {
    for (const [id, p] of Object.entries(prev.plots)) if (p.custom) nextPlots[id] = p;
  }
  saveThemeBucket(theme, {
    scenes: {},
    plots: nextPlots,
    props: keepProps ? prev.props : [],
    copies: keepCopies ? prev.copies : [],
  }, { explicitClear: true });
}

// ---------- 预留位 CRUD 与有效列表解析 ----------
export function findNearestWalkNode(walkNodes, x, z, fallback = null) {
  let bestId = fallback;
  let bestD = Infinity;
  for (const [id, n] of Object.entries(walkNodes || {})) {
    const d = Math.hypot((n.x ?? 0) - x, (n.z ?? 0) - z);
    if (d < bestD) { bestD = d; bestId = id; }
  }
  return bestId;
}

export function resolveThemePlots(theme, basePlots, { walkNodes = null, defaultY = () => 0.28, defaultZone = 'town', plotConfigs } = {}) {
  const plotCfg = plotConfigs ?? getThemeBucket(theme).plots;
  const out = [];
  const seen = new Set();

  for (const bp of basePlots || []) {
    const defSpan = round1(Math.min(9.6, (bp.padR || 4.5) * 1.78));
    const defWidth = Number.isFinite(Number(bp.width)) ? round1(Math.max(PLOT_DIM_MIN, Number(bp.width))) : defSpan;
    const defDepth = Number.isFinite(Number(bp.depth)) ? round1(Math.max(PLOT_DIM_MIN, Number(bp.depth))) : defSpan;
    const defYawDeg = normalizeRotateDeg(bp.faceYawDeg ?? ((bp.faceYaw || 0) * 180) / Math.PI);
    const ov = plotCfg[bp.id] && !plotCfg[bp.id].custom ? plotCfg[bp.id] : null;
    const x = ov && Number.isFinite(ov.x) ? ov.x : bp.x;
    const z = ov && Number.isFinite(ov.z) ? ov.z : bp.z;
    const moved = Boolean(ov && (Math.abs(x - bp.x) > 0.05 || Math.abs(z - bp.z) > 0.05));
    const width = ov && Number.isFinite(ov.width) ? ov.width : defWidth;
    const depth = ov && Number.isFinite(ov.depth) ? ov.depth : defDepth;
    const resized = Math.abs(width - defWidth) > 0.05 || Math.abs(depth - defDepth) > 0.05;
    const faceYawDeg = ov && Number.isFinite(ov.faceYawDeg) ? ov.faceYawDeg : defYawDeg;
    const rotated = faceYawDeg !== defYawDeg;
    const defShape = cleanPlotShape(bp.shape);
    const shape = ov?.shape ? cleanPlotShape(ov.shape) : defShape;
    const reshaped = shape !== defShape;
    const padY = moved ? defaultY(x, z) : bp.padY;
    const padR = round2(Math.max(width, depth) * 0.54);
    const roadNode = moved && walkNodes ? findNearestWalkNode(walkNodes, x, z, bp.roadNode) : bp.roadNode;
    const emptyStyle = ov?.emptyStyle || (ov?.hideNativeProp ? 'empty' : bp.emptyStyle || 'auto');
    const hideNativeProp = Boolean(ov?.hideNativeProp || moved || resized || rotated || reshaped || emptyStyle !== 'auto');

    out.push({
      ...bp,
      x, z, padY, padR, width, depth, shape,
      faceYaw: (faceYawDeg * Math.PI) / 180,
      faceYawDeg,
      roadNode,
      label: ov?.label || bp.label || '',
      custom: false,
      emptyStyle,
      hideNativeProp,
      hasShapeOverride: Boolean(ov?.shape),
      hasOverride: Boolean(ov && (moved || resized || rotated || reshaped || ov.hideNativeProp || ov.emptyStyle || ov.label)),
      defaults: { x: bp.x, z: bp.z, padY: bp.padY, width: defWidth, depth: defDepth, faceYawDeg: defYawDeg, shape: defShape },
    });
    seen.add(bp.id);
  }

  // 追加用户新建的自定义预留位（D1, D2, ...）
  const customEntries = Object.entries(plotCfg)
    .filter(([id, v]) => v?.custom === true && !seen.has(id))
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));

  for (const [id, c] of customEntries) {
    const x = c.x, z = c.z;
    const width = clampPlotDim(c.width, 12.0);
    const depth = clampPlotDim(c.depth, 12.0);
    const shape = cleanPlotShape(c.shape);
    const faceYawDeg = normalizeRotateDeg(c.faceYawDeg ?? 0);
    const roadNode = walkNodes ? findNearestWalkNode(walkNodes, x, z, null) : null;
    const rn = roadNode && walkNodes?.[roadNode] ? walkNodes[roadNode] : null;
    out.push({
      id,
      custom: true,
      label: c.label || `预留位 ${id}`,
      zone: c.zone || defaultZone,
      x, z,
      padY: defaultY(x, z),
      padR: round2(Math.max(width, depth) * 0.54),
      width,
      depth,
      shape,
      faceYaw: (faceYawDeg * Math.PI) / 180,
      faceYawDeg,
      roadNode,
      road: rn ? [rn.x, rn.z] : [x, z],
      emptyStyle: c.emptyStyle || 'auto',
      hideNativeProp: true,
      hasOverride: true,
    });
  }

  return out;
}

export function createCustomPlot(theme, {
  sizePreset = 'M',
  width,
  depth,
  shape = 'rect',
  x = 0,
  z = 0,
  label = '',
  zone = 'town',
  faceYawDeg = 0,
  emptyStyle = 'auto',
  existingIds = [],
} = {}) {
  const bucket = getThemeBucket(theme);
  const used = new Set([...existingIds, ...Object.keys(bucket.plots)]);
  let idx = 1;
  while (used.has(`D${idx}`)) idx++;
  const id = `D${idx}`;
  const preset = PLOT_SIZE_PRESETS[sizePreset] || PLOT_SIZE_PRESETS.M;
  const w = clampPlotDim(width ?? preset.w, preset.w);
  const d = clampPlotDim(depth ?? preset.d, preset.d);
  const sh = cleanPlotShape(shape);
  const es = cleanEmptyStyle(emptyStyle);
  bucket.plots[id] = {
    custom: true,
    id,
    label: (label || '').trim() || `自定义地块 ${id}`,
    zone,
    x: round2(Number(x) || 0),
    z: round2(Number(z) || 0),
    width: w,
    depth: d,
    faceYawDeg: normalizeRotateDeg(faceYawDeg),
    ...(sh !== 'rect' ? { shape: sh } : {}),
    ...(es ? { emptyStyle: es } : {}),
  };
  saveThemeBucket(theme, bucket);
  return id;
}

export function updatePlotConfig(theme, plotId, patch = {}, { isCustom = false } = {}) {
  if (!theme || !plotId) return null;
  const bucket = getThemeBucket(theme);
  const prev = bucket.plots[plotId] ? { ...bucket.plots[plotId] } : (isCustom ? { custom: true, id: plotId } : {});
  if ('x' in patch && Number.isFinite(Number(patch.x))) prev.x = round2(Number(patch.x));
  if ('z' in patch && Number.isFinite(Number(patch.z))) prev.z = round2(Number(patch.z));
  if ('width' in patch) prev.width = clampPlotDim(patch.width, prev.width ?? 8.0);
  if ('depth' in patch) prev.depth = clampPlotDim(patch.depth, prev.depth ?? 8.0);
  if ('shape' in patch) {
    const sh = cleanPlotShape(patch.shape);
    if (isCustom) {
      if (sh !== 'rect') prev.shape = sh;
      else delete prev.shape;
    } else {
      prev.shape = sh;
    }
  }
  if ('faceYawDeg' in patch) prev.faceYawDeg = normalizeRotateDeg(patch.faceYawDeg);
  if ('label' in patch) {
    const s = String(patch.label ?? '').trim().slice(0, 28);
    if (s) prev.label = s;
    else delete prev.label;
  }
  if ('zone' in patch && typeof patch.zone === 'string' && patch.zone.trim()) prev.zone = patch.zone.trim();
  if ('emptyStyle' in patch) {
    const es = cleanEmptyStyle(patch.emptyStyle);
    if (es) prev.emptyStyle = es;
    else delete prev.emptyStyle;
    if (es !== 'empty') delete prev.hideNativeProp;
  }
  if ('hideNativeProp' in patch) {
    if (patch.hideNativeProp) prev.hideNativeProp = true;
    else delete prev.hideNativeProp;
  }
  const c = cleanPlotEntry(plotId, prev);
  if (c) bucket.plots[plotId] = c;
  else delete bucket.plots[plotId];
  saveThemeBucket(theme, bucket);
  return bucket.plots[plotId] || null;
}

export function deleteOrResetPlot(theme, plotId) {
  if (!theme || !plotId) return false;
  const bucket = getThemeBucket(theme);
  const had = Boolean(bucket.plots[plotId]);
  const wasCustom = Boolean(bucket.plots[plotId]?.custom);
  delete bucket.plots[plotId];
  if (wasCustom) {
    for (const [sk, sv] of Object.entries(bucket.scenes)) {
      if (sv?.plot === plotId) {
        const next = { ...sv };
        delete next.plot;
        if (Object.keys(next).length) bucket.scenes[sk] = next;
        else delete bucket.scenes[sk];
      }
    }
    bucket.copies = bucket.copies.filter(c => c.plot !== plotId);
  }
  saveThemeBucket(theme, bucket, { immediateSync: true });
  return had;
}

// ---------- 可复用素材摆件 CRUD ----------
export function addPlacedProp(theme, spec = {}) {
  const bucket = getThemeBucket(theme);
  const item = cleanPropEntry({
    uid: `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ...spec,
  });
  if (!item) return null;
  bucket.props.push(item);
  saveThemeBucket(theme, bucket, { immediateSync: true });
  return { ...item };
}

export function updatePlacedProp(theme, uid, patch = {}) {
  if (!theme || !uid) return null;
  const bucket = getThemeBucket(theme);
  const idx = bucket.props.findIndex(p => p.uid === uid);
  if (idx < 0) return null;
  const merged = { ...bucket.props[idx] };
  if ('x' in patch && Number.isFinite(Number(patch.x))) merged.x = round2(Number(patch.x));
  if ('z' in patch && Number.isFinite(Number(patch.z))) merged.z = round2(Number(patch.z));
  if ('yOff' in patch) merged.yOff = clampPropYOff(patch.yOff);
  if ('rotateDeg' in patch) merged.rotateDeg = normalizeRotateDeg(patch.rotateDeg);
  if ('scale' in patch) merged.scale = clampPropScale(patch.scale);
  if ('label' in patch && typeof patch.label === 'string' && patch.label.trim()) merged.label = patch.label.trim().slice(0, 28);
  const cleaned = cleanPropEntry(merged);
  if (!cleaned) return null;
  bucket.props[idx] = cleaned;
  saveThemeBucket(theme, bucket);
  return { ...cleaned };
}

export function duplicatePlacedProp(theme, uid) {
  const bucket = getThemeBucket(theme);
  const src = bucket.props.find(p => p.uid === uid);
  if (!src) return null;
  return addPlacedProp(theme, { ...src, uid: undefined, x: src.x + 2.4, z: src.z + 1.4 });
}

export function removePlacedProp(theme, uid) {
  if (!theme || !uid) return false;
  const bucket = getThemeBucket(theme);
  const before = bucket.props.length;
  bucket.props = bucket.props.filter(p => p.uid !== uid);
  if (bucket.props.length === before) return false;
  saveThemeBucket(theme, bucket, { immediateSync: true });
  return true;
}

// ---------- 场景分配引擎（支持自定义大预留位与 manifest.worldMap.size 匹配！） ----------
function plotMinSpanForSize(sizeTag) {
  if (sizeTag === 'L') return 14.0;
  if (sizeTag === 'M') return 10.5;
  return 0;
}

function plotMatchesSize(plot, sizeTag) {
  const need = plotMinSpanForSize(sizeTag);
  if (!need) return true;
  const span = Math.max(plot.width ?? (plot.padR * 1.78), plot.depth ?? (plot.padR * 1.78));
  return span >= need - 0.1;
}

function runCoreAssignment({ ordered, plots, preferredById, inferZone, sizeFn, createOverflowPlot, explicitPlotFn }) {
  const plotsById = new Map(plots.map(p => [p.id, p]));
  const used = new Set();
  const pickedByKey = new Map();
  const overflowPlots = [];

  if (explicitPlotFn) {
    for (const scene of ordered) {
      const key = scene.key ?? scene.id;
      const req = explicitPlotFn(scene, key);
      if (req && plotsById.has(req) && !used.has(req)) {
        const plot = plotsById.get(req);
        used.add(plot.id);
        pickedByKey.set(key, plot);
      }
    }
  }

  for (const scene of ordered) {
    const key = scene.key ?? scene.id;
    if (pickedByKey.has(key)) continue;
    let picked = null;
    const reqSize = sizeFn ? sizeFn(scene, key) : null;
    const prefId = preferredById?.[scene.id];
    if (prefId && plotsById.has(prefId) && !used.has(prefId) && plotMatchesSize(plotsById.get(prefId), reqSize)) {
      picked = plotsById.get(prefId);
    }
    if (!picked && reqSize && reqSize !== 'S') {
      const zone = inferZone(scene);
      picked = plots.find(p => p.zone === zone && !used.has(p.id) && plotMatchesSize(p, reqSize))
        || plots.find(p => !used.has(p.id) && plotMatchesSize(p, reqSize));
    }
    if (!picked) {
      const zone = inferZone(scene);
      picked = plots.find(p => p.zone === zone && !used.has(p.id))
        || plots.find(p => !used.has(p.id));
    }
    if (!picked) {
      picked = createOverflowPlot(overflowPlots.length);
      overflowPlots.push(picked);
    }
    used.add(picked.id);
    pickedByKey.set(key, picked);
  }

  return { pickedByKey, overflowPlots };
}

function findOtherThemesForPlot(plotId, theme, otherThemePlotIds = null) {
  if (!plotId || !otherThemePlotIds) return [];
  const entries = otherThemePlotIds instanceof Map ? [...otherThemePlotIds] : Object.entries(otherThemePlotIds);
  return entries.filter(([otherTheme, ids]) => otherTheme !== theme
    && (ids instanceof Set ? ids.has(plotId) : Array.isArray(ids) && ids.includes(plotId))).map(([otherTheme]) => otherTheme);
}

function inferNativeOtherThemes(scene, theme, plotsById, otherThemePlotIds = null) {
  const rawPlot = scene?.worldMap?.plot;
  if (rawPlot && typeof rawPlot === 'object' && !Array.isArray(rawPlot)) {
    return Object.entries(rawPlot)
      .filter(([t, v]) => t !== theme && typeof v === 'string' && v.trim())
      .map(([t]) => t);
  }
  if (typeof rawPlot === 'string' && rawPlot.trim()) {
    const p = rawPlot.trim();
    const otherThemes = findOtherThemesForPlot(p, theme, otherThemePlotIds);
    if (otherThemes.length > 0) return otherThemes;
    const localPlot = plotsById.get(p);
    if (localPlot && !localPlot.custom) return [];
    return [];
  }
  return [];
}

export function assignPlotsWithOverrides({
  theme,
  sceneList,
  plots,
  districts,
  defaultDistrictKey = 'town',
  preferredById = null,
  inferZone,
  createOverflowPlot,
  priorityFn,
  themeOverrides = null,
  themeCopies = null,
  otherThemePlotIds = null,
}) {
  const ordered = [...(sceneList || [])].sort((a, b) => {
    const dp = priorityFn(a) - priorityFn(b);
    if (dp !== 0) return dp;
    return (a.key || a.id).localeCompare(b.key || b.id);
  });

  const overrides = themeOverrides || readThemeLayoutOverrides(theme);
  const getOverride = (scene, key) => (Object.hasOwn(overrides, key) ? overrides[key] : undefined)
    || (scene.id && Object.hasOwn(overrides, scene.id) ? overrides[scene.id] : undefined);
  const plotsById = new Map(plots.map(p => [p.id, p]));
  const BUILTIN_WORLD_THEMES = new Set(['rainshore-town']);
  const isForeignPlotConflict = (scene) => {
    const rawPlot = scene?.worldMap?.plot;
    if (typeof rawPlot !== 'string') return false;
    const p = rawPlot.trim();
    const localPlot = p && plotsById.get(p);
    if (!localPlot) return false;
    const conflicts = findOtherThemesForPlot(p, theme, otherThemePlotIds);
    if (BUILTIN_WORLD_THEMES.has(theme) && !localPlot.custom) {
      return conflicts.some(t => BUILTIN_WORLD_THEMES.has(t));
    }
    return conflicts.length > 0;
  };
  const manifestByKey = new Map();
  const isNativeByKey = new Map();
  for (const scene of ordered) {
    const key = scene.key ?? scene.id;
    const man = readManifestWorldMap(scene, theme);
    manifestByKey.set(key, man);
    const hasNativeManifestPlot = Boolean(man.plot && plotsById.has(man.plot) && !isForeignPlotConflict(scene));
    const prefId = preferredById?.[scene.id];
    const hasNativePreferredPlot = Boolean(prefId && plotsById.has(prefId));
    isNativeByKey.set(key, hasNativeManifestPlot || hasNativePreferredPlot);
  }

  const effectiveInferZone = (scene) => {
    const m = manifestByKey.get(scene.key ?? scene.id);
    if (m?.zone && Object.hasOwn(districts, m.zone)) return m.zone;
    return inferZone(scene);
  };
  const sizeFn = (_scene, key) => manifestByKey.get(key)?.size || null;

  // 默认落位仅对本主题原生可出场场景计算，外主题/未绑定通用包不占用本主题默认地块
  const nativeOrdered = ordered.filter(scene => isNativeByKey.get(scene.key ?? scene.id));
  const defaultRun = runCoreAssignment({
    ordered: nativeOrdered,
    plots,
    preferredById,
    inferZone: effectiveInferZone,
    sizeFn,
    createOverflowPlot,
    explicitPlotFn: (scene, key) => {
      const req = manifestByKey.get(key)?.plot || null;
      return (req && plotsById.has(req) && !isForeignPlotConflict(scene)) ? req : null;
    },
  });

  const used = new Set();
  const pickedByKey = new Map();
  const overflowPlots = [];
  const unplacedScenes = [];
  const userExplicitList = [];
  const nativeList = [];

  // 四级裁决：1. 本主题显式收起(hidden) → 2. 本主题显式摆放(plot/pos) → 3. 本主题原生(manifest/preferred) → 4. 其余一律进待放置库
  for (const scene of ordered) {
    const key = scene.key ?? scene.id;
    const userOv = getOverride(scene, key);
    if (userOv?.hidden === true) {
      unplacedScenes.push({
        scene,
        key,
        id: scene.id || key,
        hiddenByUser: true,
        nativeOtherThemes: inferNativeOtherThemes(scene, theme, plotsById, otherThemePlotIds),
      });
      continue;
    }
    const hasUserPlot = typeof userOv?.plot === 'string' && userOv.plot.trim().length > 0;
    const hasUserPos = Boolean(normalizeCustomPos(userOv?.pos));
    if (hasUserPlot || hasUserPos) {
      userExplicitList.push(scene);
      continue;
    }
    if (isNativeByKey.get(key)) {
      nativeList.push(scene);
      continue;
    }
    unplacedScenes.push({
      scene,
      key,
      id: scene.id || key,
      hiddenByUser: false,
      nativeOtherThemes: inferNativeOtherThemes(scene, theme, plotsById, otherThemePlotIds),
    });
  }

  const pickFallbackPlot = (scene, key) => {
    let picked = null;
    const manPlot = manifestByKey.get(key)?.plot;
    if (manPlot && plotsById.has(manPlot) && !used.has(manPlot) && !isForeignPlotConflict(scene)) {
      picked = plotsById.get(manPlot);
    }
    const reqSize = sizeFn(scene, key);
    const prefId = preferredById?.[scene.id];
    if (!picked && prefId && plotsById.has(prefId) && !used.has(prefId) && plotMatchesSize(plotsById.get(prefId), reqSize)) {
      picked = plotsById.get(prefId);
    }
    if (!picked && reqSize && reqSize !== 'S') {
      const zone = effectiveInferZone(scene);
      picked = plots.find(p => p.zone === zone && !used.has(p.id) && plotMatchesSize(p, reqSize))
        || plots.find(p => !used.has(p.id) && plotMatchesSize(p, reqSize));
    }
    if (!picked) {
      const zone = effectiveInferZone(scene);
      picked = plots.find(p => p.zone === zone && !used.has(p.id))
        || plots.find(p => !used.has(p.id));
    }
    if (!picked) {
      picked = createOverflowPlot(overflowPlots.length);
      overflowPlots.push(picked);
    }
    return picked;
  };

  // Pass 2a：用户在本主题显式指定的有效地块优先落位
  for (const scene of userExplicitList) {
    const key = scene.key ?? scene.id;
    const req = getOverride(scene, key)?.plot;
    if (req && plotsById.has(req) && !used.has(req)) {
      const plot = plotsById.get(req);
      used.add(plot.id);
      pickedByKey.set(key, plot);
    }
  }
  // Pass 3a：本主题原生 manifest.worldMap.plot 精确命中地块
  for (const scene of nativeList) {
    const key = scene.key ?? scene.id;
    if (pickedByKey.has(key) || isForeignPlotConflict(scene)) continue;
    const req = manifestByKey.get(key)?.plot;
    if (req && plotsById.has(req) && !used.has(req)) {
      const plot = plotsById.get(req);
      used.add(plot.id);
      pickedByKey.set(key, plot);
    }
  }
  // Pass 2b：用户显式覆盖了失效地块或仅指定自定义坐标时的安全回退
  for (const scene of userExplicitList) {
    const key = scene.key ?? scene.id;
    if (pickedByKey.has(key)) continue;
    const picked = pickFallbackPlot(scene, key);
    used.add(picked.id);
    pickedByKey.set(key, picked);
  }
  // Pass 3b：本主题其余原生场景（preferredById / 被占用的原生包）落位
  for (const scene of nativeList) {
    const key = scene.key ?? scene.id;
    if (pickedByKey.has(key)) continue;
    const picked = pickFallbackPlot(scene, key);
    used.add(picked.id);
    pickedByKey.set(key, picked);
  }

  const assignments = new Map();
  for (const scene of ordered) {
    const key = scene.key ?? scene.id;
    const basePlot = pickedByKey.get(key);
    if (!basePlot) continue;
    const man = manifestByKey.get(key);
    const userOv = getOverride(scene, key);
    const customPos = normalizeCustomPos(userOv?.pos);
    const picked = customPos
      ? { ...basePlot, x: customPos[0], z: customPos[1], customPos: true }
      : basePlot;
    const rotateDeg = userOv?.rotateDeg !== undefined ? normalizeRotateDeg(userOv.rotateDeg) : man.rotateDeg;
    const scale = userOv?.scale !== undefined ? clampLayoutScale(userOv.scale) : man.scale;
    const defaultPlotId = defaultRun.pickedByKey.get(key)?.id || null;
    const hasUserOverride = Boolean(
      userOv && (
        (userOv.plot && userOv.plot !== defaultPlotId)
        || Boolean(customPos)
        || (userOv.rotateDeg !== undefined && normalizeRotateDeg(userOv.rotateDeg) !== man.rotateDeg)
        || (userOv.scale !== undefined && Math.abs(clampLayoutScale(userOv.scale) - man.scale) > 0.001)
      ),
    );
    assignments.set(picked.id, {
      plot: picked,
      scene,
      key,
      district: (Object.hasOwn(districts, picked.zone) && districts[picked.zone]) || districts[defaultDistrictKey] || Object.values(districts)[0],
      placement: {
        rotateDeg,
        scale,
        customPos,
        defaultPlotId,
        defaultRotateDeg: man.rotateDeg,
        defaultScale: man.scale,
        hasUserOverride,
        hideLargeGround: man.hideLargeGround,
        hideNames: man.hideNames,
        exteriorModel: man.exteriorModel,
        plinth: man.plinth,
        shape: man.shape,
      },
    });
  }

  // 场景包大世界外观复刻件（方案 A：共享已烘焙模板，不污染角色真实场景列表，支持独立朝向/比例/换地/删除）
  const activeCopies = Array.isArray(themeCopies) ? themeCopies : readThemeCopies(theme);
  for (const cp of activeCopies) {
    const sourceScene = ordered.find(s => s.id === cp.sourceId || s.key === cp.sourceId);
    if (!sourceScene) continue;
    const sourceKey = sourceScene.key ?? sourceScene.id;
    const man = manifestByKey.get(sourceKey) || readManifestWorldMap(sourceScene, theme);
    let basePlot = null;
    if (cp.plot && plotsById.has(cp.plot) && !used.has(cp.plot)) {
      basePlot = plotsById.get(cp.plot);
    } else {
      basePlot = plots.find(p => !used.has(p.id));
      if (!basePlot) {
        basePlot = createOverflowPlot(overflowPlots.length);
        overflowPlots.push(basePlot);
      }
    }
    used.add(basePlot.id);
    const customPos = normalizeCustomPos(cp.pos);
    const picked = customPos
      ? { ...basePlot, x: customPos[0], z: customPos[1], customPos: true }
      : basePlot;
    assignments.set(picked.id, {
      plot: picked,
      scene: sourceScene,
      key: cp.uid,
      sourceKey,
      isCopy: true,
      copyUid: cp.uid,
      district: (Object.hasOwn(districts, picked.zone) && districts[picked.zone]) || districts[defaultDistrictKey] || Object.values(districts)[0],
      placement: {
        rotateDeg: normalizeRotateDeg(cp.rotateDeg ?? man.rotateDeg),
        scale: clampLayoutScale(cp.scale ?? man.scale),
        customPos,
        defaultPlotId: basePlot.id,
        defaultRotateDeg: man.rotateDeg,
        defaultScale: man.scale,
        hasUserOverride: true,
        hideLargeGround: man.hideLargeGround,
        hideNames: man.hideNames,
        exteriorModel: man.exteriorModel,
        plinth: man.plinth,
        shape: man.shape,
      },
    });
  }
  return { assignments, overflowPlots, unplacedScenes };
}

export function buildLayoutState({ theme, sceneKey, assignments, plots, districts, sceneLabel }) {
  let active = null;
  for (const info of assignments.values()) {
    if (info.key === sceneKey) { active = info; break; }
  }
  if (!active) return null;

  const list = plots.map(p => {
    const occ = assignments.get(p.id);
    const w = round1(p.width ?? (p.padR * 1.78));
    const d = round1(p.depth ?? (p.padR * 1.78));
    return {
      id: p.id,
      custom: Boolean(p.custom),
      label: p.label || '',
      width: w,
      depth: d,
      zoneName: p.custom ? (p.label || '自定义位') : (districts[p.zone]?.name || p.zone),
      occupiedByKey: occ ? occ.key : null,
      occupiedLabel: occ ? `${sceneLabel(occ.scene)}${occ.isCopy ? ' · 复刻' : ''}` : '',
      isCurrent: p.id === active.plot.id,
    };
  });
  if (active.plot.overflow && !list.some(item => item.id === active.plot.id)) {
    list.push({
      id: active.plot.id,
      custom: false,
      label: '',
      width: round1(active.plot.width ?? 9.0),
      depth: round1(active.plot.depth ?? 9.0),
      zoneName: '云海浮台',
      occupiedByKey: active.key,
      occupiedLabel: `${sceneLabel(active.scene)}${active.isCopy ? ' · 复刻' : ''}`,
      isCurrent: true,
    });
  }

  return {
    theme,
    sceneKey: active.key,
    sourceKey: active.sourceKey || active.key,
    isCopy: Boolean(active.isCopy),
    plotId: active.plot.id,
    defaultPlotId: active.placement?.defaultPlotId || active.plot.id,
    rotateDeg: active.placement?.rotateDeg ?? 0,
    scale: active.placement?.scale ?? 1.0,
    customPos: active.placement?.customPos || null,
    pos: [active.plot.x, active.plot.z],
    hasOverride: Boolean(active.placement?.hasUserOverride),
    plots: list,
  };
}

// 多主题共享的世界编辑台绑定器（统一提供预留位、摆件、待放置库、一键收起与场景包直放接口）
export function createStudioBindings({
  theme,
  districts,
  getPlots,
  getAssignments,
  getUnplaced = () => [],
  getCatalog = () => [],
  syncAll,
  guideOverlay,
  propManager,
  defaultY = () => 0.28,
  defaultSpawnPos = () => [0, 0],
  sceneLabel = s => (typeof s?.name === 'string' ? s.name : (s?.name?.zh || s?.id || '')),
}) {
  let cachedProps = readThemeProps(theme);

  function syncPropsNow() {
    cachedProps = readThemeProps(theme);
    propManager?.syncProps?.(cachedProps);
  }

  function getPlotsState() {
    const plots = getPlots() || [];
    const assignments = getAssignments() || new Map();
    return plots.map(p => {
      const occ = assignments.get(p.id);
      return {
        id: p.id,
        custom: Boolean(p.custom),
        label: p.label || (p.custom ? `自定义地块 ${p.id}` : ''),
        zone: p.zone,
        zoneName: districts[p.zone]?.name || p.zone,
        x: round2(p.x),
        z: round2(p.z),
        padY: round2(p.padY),
        width: round1(p.width ?? (p.padR * 1.78)),
        depth: round1(p.depth ?? (p.padR * 1.78)),
        shape: cleanPlotShape(p.shape),
        faceYawDeg: normalizeRotateDeg(p.faceYawDeg ?? ((p.faceYaw || 0) * 180) / Math.PI),
        emptyStyle: p.emptyStyle || (p.hideNativeProp ? 'empty' : 'auto'),
        hideNativeProp: Boolean(p.hideNativeProp),
        hasOverride: Boolean(p.hasOverride),
        occupiedByKey: occ ? occ.key : null,
        occupiedLabel: occ ? `${sceneLabel(occ.scene)}${occ.isCopy ? ' · 复刻' : ''}` : '',
        occupiedIsCopy: Boolean(occ?.isCopy),
      };
    });
  }

  function getEmptyPlots() {
    return getPlotsState().filter(p => !p.occupiedByKey);
  }

  function getUnplacedScenes() {
    return (getUnplaced() || []).map(item => {
      const key = item.key ?? item.scene?.key ?? item.scene?.id ?? item.id;
      const coverPath = item.scene?.cover;
      const coverUrl = coverPath
        ? `/scenes/${encodeURIComponent(key)}/${coverPath.split('/').map(encodeURIComponent).join('/')}?revision=${encodeURIComponent(item.scene?.revision ?? 0)}`
        : '';
      return {
        key,
        id: item.id || item.scene?.id || key,
        name: sceneLabel(item.scene),
        hiddenByUser: Boolean(item.hiddenByUser),
        nativeOtherThemes: Array.isArray(item.nativeOtherThemes) ? [...item.nativeOtherThemes] : [],
        coverUrl,
      };
    });
  }

  function getAvailableScenes() {
    const unplacedMap = new Map((getUnplaced() || []).map(u => [u.key ?? u.id, u]));
    return (getCatalog() || []).map(s => {
      const key = s.key ?? s.id;
      const u = unplacedMap.get(key) || unplacedMap.get(s.id);
      return {
        key,
        id: s.id,
        name: sceneLabel(s),
        placed: !u,
        hiddenByUser: Boolean(u?.hiddenByUser),
        nativeOtherThemes: Array.isArray(u?.nativeOtherThemes) ? [...u.nativeOtherThemes] : [],
      };
    });
  }

  function unplaceScene(sceneKey) {
    if (!sceneKey) return false;
    if (isCopyKey(sceneKey)) return deleteSceneCopy(sceneKey);
    const ok = unplaceSceneFromTheme(theme, sceneKey);
    if (ok) syncAll();
    return ok;
  }

  function placeSceneOnPlot(sceneKey, plotId, opts = {}) {
    if (!sceneKey || !plotId) return null;
    const cat = getCatalog() || [];
    const src = cat.find(s => (s.key ?? s.id) === sceneKey || s.id === sceneKey);
    if (!src) return null;
    const plots = getPlots() || [];
    if (!plots.some(p => p.id === plotId)) return null;

    const primaryKey = src.key ?? src.id;
    const assignments = getAssignments() || new Map();
    const unplacedList = getUnplaced() || [];
    const isUnplaced = unplacedList.some(u => u.key === primaryKey || u.id === src.id);
    // 若该场景尚未摆在本主题且未显式指定 copy: true，则直接放置真实场景主身（清除 hidden 并记录本主题地块）
    const asCopy = isUnplaced ? (opts?.copy === true) : (opts?.copy !== false);

    if (asCopy) {
      if (assignments.has(plotId)) return null;
      const created = addSceneCopy(theme, { sourceId: src.id || primaryKey, plot: plotId });
      if (!created) return null;
      syncAll();
      return { key: created.uid, plotId, isCopy: true, name: sceneLabel(src) };
    }
    if (isUnplaced) {
      const ok = placeScenePrimaryOnTheme(theme, primaryKey, plotId, { currentAssignments: assignments, allowSwap: false });
      if (!ok) return null;
      syncAll();
      return { key: primaryKey, plotId, isCopy: false, name: sceneLabel(src) };
    }
    swapOrMoveScenePlot(theme, primaryKey, plotId, assignments);
    syncAll();
    return { key: primaryKey, plotId, isCopy: false, name: sceneLabel(src) };
  }

  function deleteSceneCopy(uid) {
    if (!isCopyKey(uid)) return false;
    const ok = removeSceneCopy(theme, uid);
    if (ok) syncAll();
    return ok;
  }

  function createPlot(opts = {}) {
    const plots = getPlots() || [];
    const [dx, dz] = defaultSpawnPos(opts);
    const id = createCustomPlot(theme, {
      sizePreset: opts.sizePreset || 'M',
      width: opts.width,
      depth: opts.depth,
      shape: opts.shape || 'rect',
      x: Number.isFinite(Number(opts.x)) ? Number(opts.x) : dx,
      z: Number.isFinite(Number(opts.z)) ? Number(opts.z) : dz,
      label: opts.label || '',
      zone: opts.zone || Object.keys(districts)[0] || 'town',
      faceYawDeg: opts.faceYawDeg ?? 0,
      emptyStyle: opts.emptyStyle || 'auto',
      existingIds: plots.map(p => p.id),
    });
    syncAll();
    guideOverlay?.setSelectedPlot?.(id);
    return getPlotsState().find(p => p.id === id) || null;
  }

  function updatePlot(plotId, patch = {}) {
    const cur = (getPlots() || []).find(p => p.id === plotId);
    if (!cur) return null;
    updatePlotConfig(theme, plotId, patch, { isCustom: Boolean(cur.custom) });
    syncAll();
    guideOverlay?.setSelectedPlot?.(plotId);
    return getPlotsState().find(p => p.id === plotId) || null;
  }

  function removeOrResetPlot(plotId) {
    const ok = deleteOrResetPlot(theme, plotId);
    syncAll();
    guideOverlay?.setSelectedPlot?.(null);
    return ok;
  }

  function selectPlot(plotId) {
    guideOverlay?.setSelectedPlot?.(plotId || null);
    if (plotId) propManager?.setSelectedProp?.(null);
  }

  function getPlotFocusHint(plotId) {
    const p = (getPlots() || []).find(item => item.id === plotId);
    if (!p) return null;
    const span = Math.max(p.width ?? 8, p.depth ?? 8);
    return { target: [p.x, p.padY + 1.0, p.z], distance: Math.max(18, span * 1.9), minElevation: 0.45 };
  }

  function getPropsState() {
    cachedProps = readThemeProps(theme);
    return cachedProps.map(p => ({ ...p }));
  }

  function getPropByUid(uid) {
    return cachedProps.find(p => p.uid === uid) || null;
  }

  function addProp(spec = {}) {
    const [dx, dz] = defaultSpawnPos(spec);
    const created = addPlacedProp(theme, {
      ...spec,
      x: Number.isFinite(Number(spec.x)) ? Number(spec.x) : dx,
      z: Number.isFinite(Number(spec.z)) ? Number(spec.z) : dz,
    });
    if (!created) return null;
    syncPropsNow();
    propManager?.setSelectedProp?.(created.uid);
    guideOverlay?.setSelectedPlot?.(null);
    return created;
  }

  function updateProp(uid, patch = {}) {
    const updated = updatePlacedProp(theme, uid, patch);
    if (!updated) return null;
    syncPropsNow();
    propManager?.setSelectedProp?.(uid);
    return updated;
  }

  function dupProp(uid) {
    const created = duplicatePlacedProp(theme, uid);
    if (!created) return null;
    syncPropsNow();
    propManager?.setSelectedProp?.(created.uid);
    return created;
  }

  function removeProp(uid) {
    const ok = removePlacedProp(theme, uid);
    syncPropsNow();
    propManager?.setSelectedProp?.(null);
    return ok;
  }

  function selectProp(uid) {
    propManager?.setSelectedProp?.(uid || null);
    if (uid) guideOverlay?.setSelectedPlot?.(null);
  }

  function getPropFocusHint(uid) {
    const p = getPropByUid(uid);
    if (!p) return null;
    return { target: [p.x, defaultY(p.x, p.z) + (p.yOff || 0) + 1.0, p.z], distance: 14.0, minElevation: 0.42 };
  }

  syncPropsNow();

  return {
    syncPropsNow,
    getPlotsState,
    getEmptyPlots,
    getUnplacedScenes,
    getAvailableScenes,
    placeSceneOnPlot,
    unplaceScene,
    deleteSceneCopy,
    createPlot,
    updatePlot,
    deleteOrResetPlot: removeOrResetPlot,
    selectPlot,
    getPlotFocusHint,
    getPropsState,
    getPropByUid,
    addProp,
    updateProp,
    duplicateProp: dupProp,
    removeProp,
    selectProp,
    getPropFocusHint,
  };
}
