import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { compareWorldManifests, validateWorldManifest, WORLD_THEME_ID_RE } from './map-engine.js';

export const PROTECTED_WORLD_IDS = new Set(['rainshore-town']);
export const WORLD_MODEL_ASSET_EXTENSIONS = new Set([
  '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg',
]);
export const WORLD_SCRIPT_FILE_RE = /\.(?:[mc]?js|html?)$/i;
export const WORLD_FORBIDDEN_SCRIPT_RE = /\.(?:cjs|html?)$/i;
export const WORLD_MODULE_SCRIPT_RE = /\.m?js$/i;
export const SAFE_WORLD_ADAPTER_RE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.m?js$/;
export const isWorldPackScriptFile = relPath => WORLD_SCRIPT_FILE_RE.test(relPath);

const validId = id => typeof id === 'string' && WORLD_THEME_ID_RE.test(id);
const inside = (root, file) => {
  const rel = relative(root, file);
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};
const warnings = new Map();
const cache = new Map();

export function isValidWorldRenderField(render) {
  return render === undefined || (render !== null && typeof render === 'object' && !Array.isArray(render)
    && Object.keys(render).every(key => key === 'adapter')
    && (!Object.hasOwn(render, 'adapter') || (typeof render.adapter === 'string'
      && (render.adapter === '' || SAFE_WORLD_ADAPTER_RE.test(render.adapter)))));
}

export function verifyWorldRenderScripts(packDir, adapter, scriptFiles) {
  if (adapter && (!SAFE_WORLD_ADAPTER_RE.test(adapter) || !scriptFiles.includes(adapter)
    || !resolveWorldPackFile(packDir, adapter))) {
    throw new Error('render.adapter 必须指向包内存在的 .js 或 .mjs 文件：' + adapter);
  }
  if (scriptFiles.length && !adapter) throw new Error('包含脚本的世界包必须声明 render.adapter');
}

function safeParts(path) {
  if (typeof path !== 'string' || !path || /[\\:%\x00-\x1f\x7f-\x9f]/.test(path)) return null;
  const parts = path.split('/');
  return parts.some(part => !part || part.startsWith('.') || /[. ]$/.test(part)) ? null : parts;
}

export function resolveWorldPackFile(packDir, relPath) {
  const parts = safeParts(relPath);
  if (!parts) return null;
  try {
    const root = realpathSync(packDir);
    let target = root;
    for (const part of parts) {
      target = join(target, part);
      if (lstatSync(target).isSymbolicLink()) return null;
    }
    const file = realpathSync(target);
    return inside(root, file) && statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

function inspectPack(packDir) {
  const root = realpathSync(packDir);
  const scripts = [];
  const entries = [];
  let symlink = lstatSync(packDir).isSymbolicLink();
  let unsafePath;
  function visit(dir, prefix) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix + entry.name;
      if (entry.isSymbolicLink()) {
        symlink = true;
        continue;
      }
      if (!safeParts(rel)) unsafePath ??= rel;
      if (entry.isDirectory()) {
        const actual = realpathSync(join(dir, entry.name));
        if (!inside(root, actual)) throw new Error('世界资源位于包目录外');
        visit(actual, rel + '/');
      } else if (entry.isFile()) {
        const st = statSync(join(dir, entry.name));
        entries.push(`${rel}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
        if (isWorldPackScriptFile(rel)) scripts.push(rel);
      }
    }
  }
  if (!symlink) visit(root, '');
  const revision = createHash('sha256').update(entries.join('\n')).digest('hex').slice(0, 16);
  return { scripts: scripts.sort(), symlink, unsafePath, revision };
}

export const scanPackScriptFiles = packDir => inspectPack(packDir).scripts;
export const hasPackSymlink = packDir => inspectPack(packDir).symlink;

function readGltfContainerJson(file, modelFile) {
  if (!/\.glb$/i.test(modelFile)) {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  }
  const buf = readFileSync(file);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) {
    throw new Error('GLB 文件头无效');
  }
  const totalLen = buf.readUInt32LE(8);
  if (totalLen > buf.length || totalLen < 20) throw new Error('GLB 文件长度无效');
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a || 20 + chunkLen > totalLen) {
    throw new Error('GLB 缺少有效的 JSON 数据块');
  }
  return JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8').replace(/^\uFEFF/, ''));
}

export function verifyWorldModelAssets(packDir, modelFile) {
  if (!modelFile) return { ok: true };
  const file = resolveWorldPackFile(packDir, modelFile);
  if (!file) return { ok: false, reason: '找不到包内模型文件' };
  try {
    const model = readGltfContainerJson(file, modelFile);
    if (!model || typeof model !== 'object' || Array.isArray(model)) throw new Error('glTF 必须是 JSON 对象');
    if (Array.isArray(model.extensionsRequired) && model.extensionsRequired.includes('KHR_texture_basisu')) {
      throw new Error('世界模型暂不支持必需 KTX2 贴图，请使用 PNG/JPEG/WebP');
    }
    const baseDir = posix.dirname(modelFile);
    for (const group of ['buffers', 'images']) {
      const entries = model[group];
      if (entries === undefined) continue;
      if (!Array.isArray(entries)) throw new Error('glTF 的 ' + group + ' 必须是数组');
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') throw new Error('glTF 的 ' + group + ' 条目无效');
        const uri = entry.uri;
        if (uri === undefined) continue;
        if (typeof uri === 'string' && /^data:/i.test(uri)) continue;
        if (typeof uri !== 'string' || !uri || uri.trim() !== uri || /%2f|%5c|[\\:?#\x00-\x1f\x7f-\x9f]|\.\./i.test(uri)) {
          throw new Error('glTF 资源 URI 必须是安全的包内相对路径');
        }
        const decoded = decodeURIComponent(uri);
        if (decoded.startsWith('/') || /[\\:%\x00-\x1f\x7f-\x9f]|\.\./.test(decoded)) {
          throw new Error('glTF 资源 URI 必须是安全的包内相对路径');
        }
        const ext = extname(decoded).toLowerCase();
        if (group === 'buffers' ? ext !== '.bin' : !WORLD_MODEL_ASSET_EXTENSIONS.has(ext) || ext === '.bin') {
          throw new Error('世界模型不支持该外部资源类型：' + decoded);
        }
        const rel = posix.join(baseDir, decoded);
        if (!resolveWorldPackFile(packDir, rel)) throw new Error('找不到 glTF 包内资源：' + rel);
      }
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

function warn(file, err) {
  const now = Date.now();
  if (now - (warnings.get(file) ?? 0) < 60_000) return;
  warnings.set(file, now);
  if (warnings.size > 256) warnings.delete(warnings.keys().next().value);
  console.warn(`[world-map] 跳过 ${file}：${err.message}`);
}

function listIds(root) {
  try {
    return readdirSync(root, { withFileTypes: true }).filter(entry =>
      (entry.isDirectory() || entry.isSymbolicLink()) && validId(entry.name)).map(entry => entry.name);
  } catch (err) {
    if (err.code !== 'ENOENT') warn(root, err);
    return [];
  }
}

export function readWorldPackFile(root, id, opts = {}) {
  if (!validId(id)) return { state: 'invalid' };
  const dir = join(root, id);
  const file = join(dir, 'world.json');
  try {
    try {
      const stat = lstatSync(dir);
      if (!stat.isDirectory()) throw new Error('世界包根目录必须是非符号链接的目录');
    } catch (err) {
      if (err.code === 'ENOENT') return { state: 'absent' };
      throw err;
    }
    const realRoot = realpathSync(root);
    const realDir = realpathSync(dir);
    if (!inside(realRoot, realDir) || !statSync(realDir).isDirectory()) throw new Error('世界目录无效或位于扫描根外');
    try {
      lstatSync(file);
    } catch (err) {
      if (err.code === 'ENOENT') return { state: 'absent' };
      throw err;
    }
    const realFile = realpathSync(file);
    if (!inside(realDir, realFile)) throw new Error('世界清单位于包目录外');
    const stat = statSync(realFile);
    if (!stat.isFile()) throw new Error('世界清单不是文件');
    const stamp = `${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    const cached = cache.get(realFile);
    let manifest;
    if (cached?.stamp === stamp) {
      ({ manifest } = cached);
    } else {
      const raw = JSON.parse(readFileSync(realFile, 'utf8').replace(/^\uFEFF/, ''));
      if (!isValidWorldRenderField(raw?.render)) throw new Error('render 只允许声明合法的 render.adapter');
      manifest = validateWorldManifest(raw);
    }
    if (manifest?.id !== id) throw new Error('世界清单校验失败');
    cache.set(realFile, { stamp, manifest });
    if (cache.size > 256) cache.delete(cache.keys().next().value);
    const { scripts, symlink, unsafePath, revision } = inspectPack(dir);
    if (symlink) throw new Error('世界包不允许包含符号链接');
    if (unsafePath) throw new Error('世界包包含隐藏或不安全路径：' + unsafePath);
    if (scripts.some(path => WORLD_FORBIDDEN_SCRIPT_RE.test(path))) throw new Error('世界包包含禁止的脚本或 HTML');
    const scriptFiles = scripts.filter(path => WORLD_MODULE_SCRIPT_RE.test(path));
    verifyWorldRenderScripts(realDir, manifest.render?.adapter, scriptFiles);
    const hasScripts = scriptFiles.length > 0;
    if (hasScripts && (opts.pureDataOnly === true || opts.allowScripts === false)) {
      throw new Error('纯数据世界包不允许包含 render.adapter 脚本');
    }
    const assets = verifyWorldModelAssets(realDir, manifest.model.file);
    if (!assets.ok) throw new Error(assets.reason);
    return { state: 'valid', manifest, dir: realDir, scriptFiles, hasScripts, pureData: !hasScripts, revision };
  } catch (err) {
    warn(file, err);
    return { state: 'invalid' };
  }
}

export function resolveWorldPackChild(root, id, relPath) {
  if (!validId(id)) return null;
  try {
    const realRoot = realpathSync(root);
    const dir = realpathSync(join(realRoot, id));
    if (!inside(realRoot, dir) || !statSync(dir).isDirectory()) return null;
    return resolveWorldPackFile(dir, relPath);
  } catch {
    return null;
  }
}

export function isContainedWorldAsset(worldRoot, rawUrl, targetFile) {
  let pathname;
  try {
    pathname = decodeURIComponent(String(rawUrl || '').split('?', 1)[0]);
  } catch {
    return false;
  }
  if (!pathname.startsWith('/js/world-map/')) return true;
  const rel = pathname.slice('/js/world-map/'.length);
  const slash = rel.indexOf('/');
  if (slash < 0) return true;
  const theme = rel.slice(0, slash);
  const sub = rel.slice(slash + 1);
  if (!validId(theme) || !sub || WORLD_FORBIDDEN_SCRIPT_RE.test(sub)) return false;
  try {
    const realRoot = realpathSync(worldRoot);
    const packDir = join(realRoot, theme);
    if (!lstatSync(packDir).isDirectory()) return false;
    return resolveWorldPackFile(packDir, sub) === realpathSync(targetFile);
  } catch {
    return false;
  }
}

export function scanWorldManifestRecords(root, fallbackRoot, extraRoots = []) {
  const roots = new Set(), ids = new Set(), unmanifestedTrustedIds = new Map();
  const records = [], invalidIds = [];
  const candidates = [[root, 'house'], [fallbackRoot, 'builtin'], ...extraRoots.map(dir => [dir, 'installed'])];
  for (const [candidate, source] of candidates) {
    if (!candidate) continue;
    let realRoot;
    try {
      realRoot = realpathSync(candidate);
    } catch (err) {
      if (err.code !== 'ENOENT') warn(candidate, err);
      continue;
    }
    if (roots.has(realRoot)) continue;
    roots.add(realRoot);
    const installed = source === 'installed';
    for (const id of listIds(realRoot)) {
      const key = id.toLowerCase();
      if (installed && (PROTECTED_WORLD_IDS.has(key) || unmanifestedTrustedIds.has(key))) {
        ids.add(key);
        invalidIds.push(id);
        warn(join(realRoot, id), new Error('高优先级或内置保留世界 ID 已被占用'));
        continue;
      }
      if (ids.has(key)) continue;
      const result = readWorldPackFile(realRoot, id, { allowScripts: true });
      // Stage 2 supports shells with legacy world-meta.json beside the bundled manifest.
      if (!installed && result.state === 'absent') {
        unmanifestedTrustedIds.set(key, id);
        continue;
      }
      ids.add(key);
      if (result.state !== 'valid') {
        invalidIds.push(id);
        continue;
      }
      const { manifest, dir, pureData, scriptFiles, hasScripts, revision } = result;
      records.push({ manifest, dir, root: realRoot, source, pureData, scriptFiles, hasScripts, revision });
    }
  }
  for (const [key, id] of unmanifestedTrustedIds) {
    if (!ids.has(key)) invalidIds.push(id);
  }
  records.sort((a, b) => compareWorldManifests(a.manifest, b.manifest));
  const revisions = Object.fromEntries(records.map(record => [record.manifest.id, record.revision]));
  return { records, manifests: records.map(record => record.manifest), invalidIds, revisions };
}

export function scanWorldManifestDirectory(root, fallbackRoot, extraRoots = []) {
  const { manifests, invalidIds, revisions } = scanWorldManifestRecords(root, fallbackRoot, extraRoots);
  return { manifests, invalidIds, revisions };
}
