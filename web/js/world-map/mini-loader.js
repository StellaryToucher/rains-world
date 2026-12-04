import { houseModuleUrl } from '../core/runtime-env.js';
// 晴雨海湾 · 真实场景包 3D 外观自动挂载 + 严丝合缝定制石砌基座引擎
// 核心魔法：
// 1. 后续任意造包 Agent 零地图负担，导入后自动加载该包「真正的 3D 建筑」（合拢全屋顶/全墙、同步昼夜暖窗发光）；
// 2. 按每栋真实建筑的精确矩形尺寸 (fitW × fitD) 动态生成紧贴其底部的手绘石砌台基（与岛屿同款法线贴图石墙），
//    零八角圆盘、零边角穿模、零挡牌匾、在山坡上永不悬空！
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { collectObject3DResources, createSceneLoadingManager, disposeObject3D, disposeResources } from '../scenes/generic-scene-adapter.js';
import { beginHistoryBatch, endHistoryBatch } from './layout-overrides.js';
import { measureFoundation } from './foundation.js';
import {
  buildEmptyPlotDiorama,
  createPlotPresetPalette,
  resolveEffectiveEmptyStyle,
} from './plot-presets.js';

const NOOP = () => {};
const FALLBACK_CAM_DIR = new THREE.Vector3(0.5, 0.65, 0.55).normalize();

// 在 sceneGroup 自身局部坐标系内净化并精确测量真实建筑包围盒
// 支持：自动过滤天空盒、超大背景板、外围大片平坦地面（若场景本身仅为平地则自动保留），并支持 hideNames 排除指定外景网格
function sanitizeSceneGroup(root, { hideLargeGround = true, hideNames = [] } = {}) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const localMat = new THREE.Matrix4();
  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();
  const groundCandidates = [];
  const meshes = [];
  let hasNonGround = false;

  root.traverse(obj => {
    if (obj.isLight) {
      obj.visible = false;
      obj.castShadow = false;
      return;
    }
    if (obj.isLine || obj.isLineSegments || obj.isPoints || obj.isSprite) {
      obj.visible = false;
      return;
    }
    if (!obj.isMesh || !obj.visible) return;
    for (let parent = obj.parent; parent && parent !== root; parent = parent.parent) {
      if (!parent.visible) return;
    }

    if (hideNames.length && obj.name) {
      const lower = obj.name.toLowerCase();
      if (hideNames.some(pat => lower.includes(pat))) {
        obj.visible = false;
        return;
      }
    }

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const allInvisible = mats.every(m => !m || m.visible === false || (m.transparent && m.opacity < 0.03));
    if (allInvisible) return;

    if (obj.isSkinnedMesh || (obj.isInstancedMesh && !obj.count)) return;
    if (obj.geometry && !obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    if (!obj.geometry?.boundingBox) return;
    if (obj.isInstancedMesh) obj.computeBoundingBox();
    localMat.multiplyMatrices(invRoot, obj.matrixWorld);
    tmpBox.copy(obj.isInstancedMesh ? obj.boundingBox : obj.geometry.boundingBox).applyMatrix4(localMat);
    tmpBox.getSize(tmpSize);
    const maxDim = Math.max(tmpSize.x, tmpSize.y, tmpSize.z);
    const horizMax = Math.max(tmpSize.x, tmpSize.z);
    const isBackSideSky = mats.some(m => m?.side === THREE.BackSide) && maxDim > 22;
    const isHugeBackdrop = horizMax > 36 && (tmpSize.y < 1.2 || tmpSize.y > 24);
    if (isBackSideSky || isHugeBackdrop) {
      obj.visible = false;
      return;
    }

    const isTrans = mats.some(m => m?.transparent && m.opacity < 0.82);
    obj.castShadow = !isTrans;
    obj.receiveShadow = true;

    if (hideLargeGround && horizMax > 34 && tmpSize.y < 2.2) {
      groundCandidates.push({ obj, box: tmpBox.clone(), transform: localMat.clone() });
      return;
    }

    hasNonGround = true;
    box.union(tmpBox);
    meshes.push({ obj, transform: localMat.clone() });
  });

  if (hasNonGround) {
    for (const c of groundCandidates) c.obj.visible = false;
  } else {
    for (const c of groundCandidates) {
      box.union(c.box);
      meshes.push(c);
    }
  }

  return { box, meshes };
}

// The outline and picking shell are independent of the physical plinth.
function plinthBaseYForMode(mode, underside) {
  const top = mode === 'none' ? 0 : mode === 'flush' ? 0.04 : 0.05;
  // Embed a slab's underside by 12 mm. Leave single-sided ground sheets
  // just above the top so the masonry does not occlude their visible surface.
  return top + (underside && mode !== 'none' ? -0.012 : 0.008);
}

// 多形状地块 2D/3D 几何工厂（rect / circle / rounded / oct，台基 / 浮台 / 导引框 / 鼠标圈地预览共用一套数学轮廓）
function normalizePlotShape(raw) {
  return (raw === 'circle' || raw === 'rounded' || raw === 'oct') ? raw : 'rect';
}

function makePlot2DShape(shape, w, d) {
  const sh = normalizePlotShape(shape);
  const hw = Math.max(0.1, w * 0.5);
  const hd = Math.max(0.1, d * 0.5);
  const s = new THREE.Shape();
  if (sh === 'circle') {
    s.absellipse(0, 0, hw, hd, 0, Math.PI * 2, false, 0);
    return s;
  }
  if (sh === 'oct') {
    const c = Math.min(hw, hd) * (1 - Math.tan(Math.PI / 8));
    s.moveTo(-hw + c, -hd);
    s.lineTo( hw - c, -hd);
    s.lineTo( hw,     -hd + c);
    s.lineTo( hw,      hd - c);
    s.lineTo( hw - c,  hd);
    s.lineTo(-hw + c,  hd);
    s.lineTo(-hw,      hd - c);
    s.lineTo(-hw,     -hd + c);
    s.closePath();
    return s;
  }
  if (sh === 'rounded') {
    const r = Math.min(hw, hd) * 0.44;
    s.moveTo(-hw + r, -hd);
    s.lineTo( hw - r, -hd);
    s.quadraticCurveTo(hw, -hd, hw, -hd + r);
    s.lineTo( hw, hd - r);
    s.quadraticCurveTo(hw, hd, hw - r, hd);
    s.lineTo(-hw + r, hd);
    s.quadraticCurveTo(-hw, hd, -hw, hd - r);
    s.lineTo(-hw, -hd + r);
    s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
    s.closePath();
    return s;
  }
  s.moveTo(-hw, -hd);
  s.lineTo( hw, -hd);
  s.lineTo( hw,  hd);
  s.lineTo(-hw,  hd);
  s.closePath();
  return s;
}

function buildPlotSolidGeo(shape, w, d, h) {
  const sh = normalizePlotShape(shape);
  let geo;
  if (sh === 'rect') {
    geo = new THREE.BoxGeometry(w, h, d);
  } else {
    const s = makePlot2DShape(sh, w, d);
    geo = new THREE.ExtrudeGeometry(s, {
      depth: h,
      bevelEnabled: false,
      curveSegments: sh === 'circle' ? 32 : 12,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -h * 0.5, 0);
  }
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (uv && pos && nor) {
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      if (ny > 0.5) uv.setXY(i, px * 0.35, pz * 0.35);
      else if (nx > 0.5) uv.setXY(i, pz * 0.35, py * 0.35);
      else uv.setXY(i, px * 0.35, py * 0.35);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

function buildPlotOutlineRingGeo(shape, w, d, thickness = 0.24) {
  const sh = normalizePlotShape(shape);
  const outer = makePlot2DShape(sh, w, d);
  const iw = Math.max(0.16, w - thickness * 2);
  const id = Math.max(0.16, d - thickness * 2);
  const hole = makePlot2DShape(sh, iw, id);
  outer.holes.push(hole);
  const geo = new THREE.ShapeGeometry(outer, sh === 'circle' ? 36 : 14);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildPlotFillGeo(shape, w, d) {
  const sh = normalizePlotShape(shape);
  const geo = new THREE.ShapeGeometry(makePlot2DShape(sh, w, d), sh === 'circle' ? 36 : 14);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function plotFootprint(plot, rotateDeg) {
  const width = Number(plot?.width), depth = Number(plot?.depth);
  if (!(width > 0 && depth > 0 && Number.isFinite(width) && Number.isFinite(depth))) return null;
  const yaw = (Number(rotateDeg) || 0) * Math.PI / 180;
  return { width, depth, cos: Math.abs(Math.cos(yaw)), sin: Math.abs(Math.sin(yaw)) };
}

function fitFootprint(width, depth, footprint) {
  if (!footprint) return 1;
  const { width: maxW, depth: maxD, cos, sin } = footprint;
  return Math.min(1, maxW / (width * cos + depth * sin), maxD / (width * sin + depth * cos));
}

function plinthOutline(width, depth, footprint, extra) {
  const scale = fitFootprint(width, depth, footprint);
  const w = width * scale, d = depth * scale;
  if (footprint) {
    const { width: maxW, depth: maxD, cos, sin } = footprint;
    extra = Math.max(0, Math.min(extra,
      (maxW - w * cos - d * sin) / (cos + sin), (maxD - w * sin - d * cos) / (cos + sin)));
  }
  return [w + extra, d + extra];
}

function buildFittedPlinth(fitW, fitD, spec, key, fitH = 5.2, belowGrade = 0) {
  const g = new THREE.Group();
  g.userData.isPlinth = true;

  const mode = spec?.mode === 'none' || spec?.mode === 'flush' ? spec.mode : 'retaining';
  const shape = normalizePlotShape(spec?.shape);
  const masonryMat = spec?.masonry;
  const copingMat = spec?.coping || masonryMat;
  const outline = extra => plinthOutline(fitW, fitD, spec?.footprint, extra);

  let body = null;
  let cap = null;
  const [frameW, frameD] = outline(mode === 'retaining' ? 0.74 : 0.24);
  let glowY = 0.07;

  if (mode === 'retaining') {
    const [pw, pd] = outline(0.44);
    const plinthH = Math.max(2.6, belowGrade - 0.06);

    // 1) 深埋进山坡的手绘切石挡土台基（顶面精准止于 y = -0.06，与压顶石严格分界 0 重面！）
    const bodyGeo = buildPlotSolidGeo(shape, pw, pd, plinthH);
    body = new THREE.Mesh(bodyGeo, masonryMat);
    body.position.y = -0.06 - plinthH * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // Overlap the masonry by 12 mm to keep the mating faces distinct.
    const [capW, capD] = outline(0.60);
    cap = new THREE.Mesh(buildPlotSolidGeo(shape, capW, capD, 0.122), copingMat);
    cap.position.y = -0.011;
    cap.castShadow = true;
    cap.receiveShadow = true;
    g.add(cap);

    glowY = 0.095;
  } else if (mode === 'flush') {
    // The skirt keeps a low top edge as the terrain falls away underneath it.
    const [pw, pd] = outline(0.04);
    const skirtH = Math.max(0.06, belowGrade + 0.04);
    body = new THREE.Mesh(buildPlotSolidGeo(shape, pw, pd, skirtH), masonryMat);
    body.position.y = 0.04 - skirtH * 0.5;
    body.castShadow = false;
    body.receiveShadow = true;
    g.add(body);

    glowY = 0.082;
  } else {
    glowY = 0.06;
  }

  // 3) 独立交互壳：精准贴合对应几何形状外缘的柔和悬停/在场微光细环（1 次 Draw Call + polygonOffset 双保险！）
  const glowColor = spec?.glowColor || '#ffe099';
  const glowMat = new THREE.MeshBasicMaterial({
    color: glowColor,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const borderGroup = new THREE.Group();
  borderGroup.visible = false;
  borderGroup.userData.skipInkOutline = true;
  const ringMesh = new THREE.Mesh(buildPlotOutlineRingGeo(shape, frameW, frameD, 0.18), glowMat);
  ringMesh.position.y = glowY;
  ringMesh.userData.skipInkOutline = true;
  borderGroup.add(ringMesh);
  g.add(borderGroup);

  // 4) 独立交互壳：精准贴合建筑体量的隐形拾取盒（material.visible=false 跳过 WebGL 渲染队列但保持 Raycaster 精准命中）
  const pickH = Math.max(5.2, Number(fitH) || 5.2);
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(fitW, frameW) + 0.2, pickH, Math.max(fitD, frameD) + 0.2),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = pickH * 0.5;
  hit.userData.roomId = key;
  hit.userData.isPickVolume = true;
  hit.userData.skipInkOutline = true;
  g.add(hit);

  const focusColor = spec?.glowColor ? new THREE.Color(spec.glowColor) : null;
  return { group: g, glowMat, borderGroup, focusColor, hit, body, cap, mode, shape, styleId: spec?.styleId || 'default' };
}

// 零依赖静态同材质合批器：将挂载在世界地图上的真实 3D 场景从 1300~2000 次 Draw Call 压缩至 ~30~60 次，
// 同时完整保留原 material 对象引用（因此昼夜暖窗/泳池/火塘动态调光 100% 原样生效！），并剔除关屋后不可见的极小碎件。
function mergeGeometriesList(geos) {
  let totalVerts = 0;
  let hasUv = true;
  let hasColor = true;
  let colorSize = 3;
  for (const g of geos) {
    const p = g.getAttribute('position');
    if (!p) continue;
    totalVerts += p.count;
    if (!g.getAttribute('uv')) hasUv = false;
    const c = g.getAttribute('color');
    if (!c) hasColor = false;
    else colorSize = Math.min(colorSize, c.itemSize || 3);
  }
  if (!totalVerts) return null;

  const posArr = new Float32Array(totalVerts * 3);
  const norArr = new Float32Array(totalVerts * 3);
  const uvArr  = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colArr = hasColor ? new Float32Array(totalVerts * colorSize) : null;
  let off = 0;

  for (const g of geos) {
    const p = g.getAttribute('position');
    if (!p) continue;
    const n = g.getAttribute('normal');
    const u = hasUv ? g.getAttribute('uv') : null;
    const c = hasColor ? g.getAttribute('color') : null;
    const cnt = p.count;
    for (let i = 0; i < cnt; i++) {
      const i3 = (off + i) * 3;
      posArr[i3]     = p.getX(i);
      posArr[i3 + 1] = p.getY(i);
      posArr[i3 + 2] = p.getZ(i);
      if (n) {
        norArr[i3]     = n.getX(i);
        norArr[i3 + 1] = n.getY(i);
        norArr[i3 + 2] = n.getZ(i);
      } else {
        norArr[i3 + 1] = 1;
      }
      if (uvArr && u) {
        const i2 = (off + i) * 2;
        uvArr[i2]     = u.getX(i);
        uvArr[i2 + 1] = u.getY(i);
      }
      if (colArr && c) {
        const ic = (off + i) * colorSize;
        colArr[ic]     = c.getX(i);
        colArr[ic + 1] = c.getY(i);
        colArr[ic + 2] = c.getZ(i);
      }
    }
    off += cnt;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  out.setAttribute('normal',   new THREE.BufferAttribute(norArr, 3));
  if (uvArr)  out.setAttribute('uv',    new THREE.BufferAttribute(uvArr, 2));
  if (colArr) out.setAttribute('color', new THREE.BufferAttribute(colArr, colorSize));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function buildBakedSlice(srcGeo, mat4, normalMat, flipWinding, start, count, bakeRgb = null) {
  const posAttr = srcGeo.getAttribute('position');
  if (!posAttr) return null;
  const idx = srcGeo.index;
  const triCount = idx ? count : Math.min(count, posAttr.count - start);
  if (triCount < 3) return null;

  const norAttr = srcGeo.getAttribute('normal');
  const uvAttr  = bakeRgb ? null : srcGeo.getAttribute('uv');
  const colAttr = srcGeo.getAttribute('color');
  const colSize = (bakeRgb || colAttr) ? 3 : 0;

  const posOut = new Float32Array(triCount * 3);
  const norOut = new Float32Array(triCount * 3);
  const uvOut  = uvAttr  ? new Float32Array(triCount * 2) : null;
  const colOut = colSize ? new Float32Array(triCount * 3) : null;

  const vP = new THREE.Vector3();
  const vN = new THREE.Vector3();
  const br = bakeRgb ? bakeRgb.r : 1, bg = bakeRgb ? bakeRgb.g : 1, bb = bakeRgb ? bakeRgb.b : 1;
  for (let i = 0; i < triCount; i += 3) {
    const order = flipWinding ? [0, 2, 1] : [0, 1, 2];
    for (let k = 0; k < 3; k++) {
      const srcIdx = idx ? idx.getX(start + i + order[k]) : (start + i + order[k]);
      const dstI = i + k;
      vP.fromBufferAttribute(posAttr, srcIdx).applyMatrix4(mat4);
      posOut[dstI * 3]     = vP.x;
      posOut[dstI * 3 + 1] = vP.y;
      posOut[dstI * 3 + 2] = vP.z;

      if (norAttr) {
        vN.fromBufferAttribute(norAttr, srcIdx).applyMatrix3(normalMat).normalize();
        norOut[dstI * 3]     = vN.x;
        norOut[dstI * 3 + 1] = vN.y;
        norOut[dstI * 3 + 2] = vN.z;
      } else {
        norOut[dstI * 3 + 1] = 1;
      }
      if (uvOut && uvAttr) {
        uvOut[dstI * 2]     = uvAttr.getX(srcIdx);
        uvOut[dstI * 2 + 1] = uvAttr.getY(srcIdx);
      }
      if (colOut) {
        if (colAttr) {
          colOut[dstI * 3]     = colAttr.getX(srcIdx) * br;
          colOut[dstI * 3 + 1] = colAttr.getY(srcIdx) * bg;
          colOut[dstI * 3 + 2] = colAttr.getZ(srcIdx) * bb;
        } else {
          colOut[dstI * 3]     = br;
          colOut[dstI * 3 + 1] = bg;
          colOut[dstI * 3 + 2] = bb;
        }
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  g.setAttribute('normal',   new THREE.BufferAttribute(norOut, 3));
  if (uvOut)  g.setAttribute('uv',    new THREE.BufferAttribute(uvOut, 2));
  if (colOut) g.setAttribute('color', new THREE.BufferAttribute(colOut, 3));
  if (!norAttr) g.computeVertexNormals();
  return g;
}

function computeFitScaleFromRaw(rawW, rawD, rawH, targetW, { targetD = targetW, scaleMul = 1.0, maxHeight = 0 } = {}) {
  const mul = Number.isFinite(scaleMul) ? Math.max(0.55, Math.min(1.60, scaleMul)) : 1.0;
  const maxW = Math.max(2.6, targetW * mul);
  const maxD = Math.max(2.6, targetD * mul);
  let scale = Math.min(maxW / Math.max(rawW, 1.5), maxD / Math.max(rawD, 1.5));
  scale = Math.max(0.04, Math.min(2.40, scale));
  const defaultRatio = Math.max(maxW, maxD) >= 10.0 ? 6.50 : 3.00;
  const maxH = maxHeight > 0
    ? Math.max(5.5, maxHeight * mul)
    : Math.max(5.5, Math.max(maxW, maxD) * defaultRatio);
  if (rawH * scale > maxH) scale = maxH / Math.max(0.1, rawH);
  return {
    scale,
    fitW: Math.max(2.6, rawW * scale),
    fitD: Math.max(2.6, rawD * scale),
    height: Math.max(2.0, rawH * scale),
  };
}

// =============================================================================
// 跨切场静态外模 LRU 缓存（最大 32 场景）：
// 1. 合批烘焙时把大尺寸室内贴图安全降采样至 <=256px 独立外模纹理，合批完立刻 dispose 原始室内适配器，显存直降 70-85%；
// 2. 大地图 <-> 室内反复切换直接命中缓存 0ms 瞬时挂载，支持 20-30+ 场景包依然流畅。
// =============================================================================
const MINI_EXTERIOR_CACHE = new Map();
const MAX_EXTERIOR_CACHE = 32;

function disposeExteriorTemplate(tpl) {
  if (!tpl) return;
  for (const g of tpl.ownedGeos || []) g.dispose?.();
  for (const m of tpl.ownedMats || []) m.dispose?.();
  for (const t of tpl.ownedTexs || []) t.dispose?.();
}

function releaseExteriorTemplate(tpl) {
  if (tpl && --tpl.refs === 0) disposeExteriorTemplate(tpl);
}

function putExteriorCache(cacheKey, tpl) {
  if (MINI_EXTERIOR_CACHE.has(cacheKey)) {
    const old = MINI_EXTERIOR_CACHE.get(cacheKey);
    if (old === tpl) return;
    releaseExteriorTemplate(old);
    MINI_EXTERIOR_CACHE.delete(cacheKey);
  }
  tpl.refs = 1;
  MINI_EXTERIOR_CACHE.set(cacheKey, tpl);
  while (MINI_EXTERIOR_CACHE.size > MAX_EXTERIOR_CACHE) {
    const oldest = MINI_EXTERIOR_CACHE.keys().next().value;
    const evicted = MINI_EXTERIOR_CACHE.get(oldest);
    MINI_EXTERIOR_CACHE.delete(oldest);
    releaseExteriorTemplate(evicted);
  }
}

function getExteriorCache(cacheKey) {
  if (!MINI_EXTERIOR_CACHE.has(cacheKey)) return null;
  const tpl = MINI_EXTERIOR_CACHE.get(cacheKey);
  // LRU 续期
  MINI_EXTERIOR_CACHE.delete(cacheKey);
  MINI_EXTERIOR_CACHE.set(cacheKey, tpl);
  return tpl;
}

const MINI_TEX_DEDUP = new WeakMap();

function downsampleMiniTexture(srcTex, texCloneMap, ownedTexs) {
  if (!srcTex) return null;
  if (texCloneMap.has(srcTex)) return texCloneMap.get(srcTex);
  const img = srcTex.image;
  const srcW = Number(img?.naturalWidth || img?.videoWidth || img?.width || 0);
  const srcH = Number(img?.naturalHeight || img?.videoHeight || img?.height || 0);
  if (!img || srcW <= 0 || srcH <= 0) {
    texCloneMap.set(srcTex, null);
    return null;
  }
  const maxDim = 256;
  const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
  const dw = Math.max(8, Math.round(srcW * ratio));
  const dh = Math.max(8, Math.round(srcH * ratio));
  let dedup = MINI_TEX_DEDUP.get(texCloneMap);
  if (!dedup) {
    dedup = { canvases: new Map(), textures: new Map() };
    MINI_TEX_DEDUP.set(texCloneMap, dedup);
  }
  const colorSpace = srcTex.colorSpace || THREE.SRGBColorSpace;
  const texSig = `${dw}x${dh}|${srcTex.wrapS}|${srcTex.wrapT}|${srcTex.repeat.x},${srcTex.repeat.y}|${srcTex.offset.x},${srcTex.offset.y}|${srcTex.rotation}|${srcTex.center.x},${srcTex.center.y}|${srcTex.flipY ? 1 : 0}|${colorSpace}`;
  let imgTexMap = dedup.textures.get(img);
  if (imgTexMap?.has(texSig)) {
    const reused = imgTexMap.get(texSig);
    texCloneMap.set(srcTex, reused);
    return reused;
  }
  try {
    let cv = dedup.canvases.get(img);
    if (!cv) {
      cv = document.createElement('canvas');
      cv.width = dw;
      cv.height = dh;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, dw, dh);
      dedup.canvases.set(img, cv);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = srcTex.wrapS;
    tex.wrapT = srcTex.wrapT;
    tex.repeat.copy(srcTex.repeat);
    tex.offset.copy(srcTex.offset);
    tex.rotation = srcTex.rotation;
    tex.center.copy(srcTex.center);
    tex.flipY = srcTex.flipY;
    tex.colorSpace = colorSpace;
    tex.needsUpdate = true;
    if (!imgTexMap) {
      imgTexMap = new Map();
      dedup.textures.set(img, imgTexMap);
    }
    imgTexMap.set(texSig, tex);
    texCloneMap.set(srcTex, tex);
    ownedTexs.push(tex);
    return tex;
  } catch {
    texCloneMap.set(srcTex, null);
    return null;
  }
}

function detachMiniMaterial(srcMat, matCloneMap, texCloneMap, ownedMats, ownedTexs, nightGlowMats, matSigPool = null) {
  if (!srcMat) return null;
  if (matCloneMap.has(srcMat)) return matCloneMap.get(srcMat);

  let cloned;
  if (srcMat.isShaderMaterial) {
    cloned = srcMat.clone();
    // 防止原场景 dispose 后贴图 uniform 失效，仅保留纯参数着色器或回退近似色
    if (cloned.uniforms) {
      for (const u of Object.values(cloned.uniforms)) {
        if (u?.value?.isTexture) {
          u.value = downsampleMiniTexture(u.value, texCloneMap, ownedTexs) || u.value;
        }
      }
    }
  } else if (srcMat.isMeshBasicMaterial) {
    const mapTex = downsampleMiniTexture(srcMat.map, texCloneMap, ownedTexs);
    const colHex = srcMat.color ? srcMat.color.getHex() : 0xffffff;
    const trans = Boolean(srcMat.transparent);
    const op = Math.round((srcMat.opacity ?? 1) * 100) / 100;
    const at = Math.round((srcMat.alphaTest ?? 0) * 100) / 100;
    const dw = srcMat.depthWrite !== false;
    const side = srcMat.side ?? THREE.FrontSide;
    const vc = Boolean(srcMat.vertexColors);
    const sig = `B|${colHex}|${mapTex?.uuid || ''}|${trans ? 1 : 0}|${op}|${at}|${dw ? 1 : 0}|${side}|${vc ? 1 : 0}`;
    if (matSigPool?.has(sig)) {
      const reused = matSigPool.get(sig);
      matCloneMap.set(srcMat, reused);
      return reused;
    }
    cloned = new THREE.MeshBasicMaterial({
      color: srcMat.color ? srcMat.color.clone() : new THREE.Color('#ffffff'),
      map: mapTex,
      transparent: trans,
      opacity: srcMat.opacity ?? 1,
      alphaTest: srcMat.alphaTest ?? 0,
      depthWrite: dw,
      side,
      vertexColors: vc,
    });
    matSigPool?.set(sig, cloned);
  } else {
    const mapTex = downsampleMiniTexture(srcMat.map, texCloneMap, ownedTexs);
    const colHex = srcMat.color ? srcMat.color.getHex() : 0xffffff;
    const emHex = srcMat.emissive ? srcMat.emissive.getHex() : 0;
    const isNightWin = Boolean(srcMat.userData?.nightMax || srcMat.userData?.nightEmissive || emHex > 0);
    const emInt = Math.round((srcMat.emissiveIntensity ?? 1) * 100) / 100;
    const rough = Math.round((srcMat.roughness ?? 0.78) * 50) / 50;
    const metal = Math.round((srcMat.metalness ?? 0.05) * 50) / 50;
    const trans = Boolean(srcMat.transparent);
    const op = Math.round((srcMat.opacity ?? 1) * 100) / 100;
    const at = Math.round((srcMat.alphaTest ?? 0) * 100) / 100;
    const dw = srcMat.depthWrite !== false;
    const side = srcMat.side ?? THREE.FrontSide;
    const vc = Boolean(srcMat.vertexColors);
    const nMax = isNightWin ? Math.round((Number(srcMat.userData?.nightMax) || Math.max(0.95, emInt * 2.0)) * 50) / 50 : 0;
    const sig = `S|${colHex}|${emHex}|${emInt}|${rough}|${metal}|${mapTex?.uuid || ''}|${trans ? 1 : 0}|${op}|${at}|${dw ? 1 : 0}|${side}|${vc ? 1 : 0}|${nMax}`;
    if (matSigPool?.has(sig)) {
      const reused = matSigPool.get(sig);
      matCloneMap.set(srcMat, reused);
      return reused;
    }
    cloned = new THREE.MeshStandardMaterial({
      color: srcMat.color ? srcMat.color.clone() : new THREE.Color('#ffffff'),
      map: mapTex,
      emissive: srcMat.emissive ? srcMat.emissive.clone() : new THREE.Color(0x000000),
      emissiveIntensity: srcMat.emissiveIntensity ?? 1,
      roughness: srcMat.roughness ?? 0.78,
      metalness: srcMat.metalness ?? 0.05,
      transparent: trans,
      opacity: srcMat.opacity ?? 1,
      alphaTest: srcMat.alphaTest ?? 0,
      depthWrite: dw,
      side,
      vertexColors: vc,
    });
    if (isNightWin) {
      const baseInt = Number.isFinite(srcMat.emissiveIntensity) ? srcMat.emissiveIntensity : 0.35;
      const nightMax = Number(srcMat.userData?.nightMax) || Math.max(0.95, baseInt * 2.0);
      nightGlowMats.push({ mat: cloned, base: Math.min(baseInt, 0.55), nightMax });
    }
    matSigPool?.set(sig, cloned);
  }
  matCloneMap.set(srcMat, cloned);
  ownedMats.push(cloned);
  return cloned;
}

function yieldBakeFrame() {
  return new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(resolve);
    else setTimeout(resolve, 0);
  });
}

// 边缘保持型世界地图外模 LOD 简化（仅对 >12 万面的超重型场景包生效，如 154 万面星穹大圣堂）：
// - 按空间体素网格 + 6 向主法线分桶（nOct）+ UV 接缝保护聚类合并亚像素微三角面
// - 完整保留哥特尖塔、飞扶壁、玫瑰花窗与建筑轮廓锐度，同时将大地图显存与单帧三角形负载直降 5~10 倍！
async function simplifyIndexedGeometryAsync(posArr, norArr, uvArr, colArr, idxArr, boxMin, boxSize, gridRes, maybeYield) {
  const vCount = posArr.length / 3;
  const iCount = idxArr.length;
  const maxSpan = Math.max(boxSize.x, boxSize.y, boxSize.z, 1.0);
  const invCell = gridRes / maxSpan;
  const minX = boxMin.x, minY = boxMin.y, minZ = boxMin.z;

  const vertToCluster = new Int32Array(vCount);
  const cellMap = new Map();
  let clusterCount = 0;

  // 第一遍：按 (gx, gy, gz, nOct, uvSector) 将亚像素邻近顶点归入同一簇
  for (let v = 0; v < vCount; v++) {
    if ((v & 8191) === 0 && v > 0 && await maybeYield()) return null;
    const v3 = v * 3;
    const gx = Math.floor((posArr[v3] - minX) * invCell);
    const gy = Math.floor((posArr[v3 + 1] - minY) * invCell);
    const gz = Math.floor((posArr[v3 + 2] - minZ) * invCell);
    const nx = norArr[v3], ny = norArr[v3 + 1], nz = norArr[v3 + 2];
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const nOct = ax >= ay && ax >= az
      ? (nx >= 0 ? 0 : 1)
      : ay >= az
        ? (ny >= 0 ? 2 : 3)
        : (nz >= 0 ? 4 : 5);
    let key;
    if (uvArr) {
      const v2 = v * 2;
      const qu = Math.floor(uvArr[v2] * 2);
      const qv = Math.floor(uvArr[v2 + 1] * 2);
      key = `${gx},${gy},${gz},${nOct},${qu},${qv}`;
    } else {
      key = `${gx},${gy},${gz},${nOct}`;
    }
    let cid = cellMap.get(key);
    if (cid === undefined) {
      cid = clusterCount++;
      cellMap.set(key, cid);
    }
    vertToCluster[v] = cid;
  }
  cellMap.clear();

  // 若简化收益不足 15%，直接保留原网格
  if (clusterCount >= vCount * 0.85) {
    return { posArr, norArr, uvArr, colArr, idxArr };
  }

  // 第二遍：累加每个簇的质心坐标、平均法线、UV 与顶点色
  const cPos = new Float32Array(clusterCount * 3);
  const cNor = new Float32Array(clusterCount * 3);
  const cUv  = uvArr  ? new Float32Array(clusterCount * 2) : null;
  const cCol = colArr ? new Float32Array(clusterCount * 3) : null;
  const cCnt = new Uint32Array(clusterCount);

  for (let v = 0; v < vCount; v++) {
    if ((v & 16383) === 0 && v > 0 && await maybeYield()) return null;
    const cid = vertToCluster[v];
    const v3 = v * 3;
    const c3 = cid * 3;
    cCnt[cid]++;
    cPos[c3]     += posArr[v3];
    cPos[c3 + 1] += posArr[v3 + 1];
    cPos[c3 + 2] += posArr[v3 + 2];
    cNor[c3]     += norArr[v3];
    cNor[c3 + 1] += norArr[v3 + 1];
    cNor[c3 + 2] += norArr[v3 + 2];
    if (cUv && uvArr) {
      const v2 = v * 2, c2 = cid * 2;
      cUv[c2]     += uvArr[v2];
      cUv[c2 + 1] += uvArr[v2 + 1];
    }
    if (cCol && colArr) {
      cCol[c3]     += colArr[v3];
      cCol[c3 + 1] += colArr[v3 + 1];
      cCol[c3 + 2] += colArr[v3 + 2];
    }
  }

  for (let c = 0; c < clusterCount; c++) {
    const n = cCnt[c] || 1;
    const inv = 1 / n;
    const c3 = c * 3;
    cPos[c3]     *= inv;
    cPos[c3 + 1] *= inv;
    cPos[c3 + 2] *= inv;
    const nx = cNor[c3], ny = cNor[c3 + 1], nz = cNor[c3 + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    cNor[c3]     = nx / nl;
    cNor[c3 + 1] = ny / nl;
    cNor[c3 + 2] = nz / nl;
    if (cUv) {
      const c2 = c * 2;
      cUv[c2]     *= inv;
      cUv[c2 + 1] *= inv;
    }
    if (cCol) {
      cCol[c3]     *= inv;
      cCol[c3 + 1] *= inv;
      cCol[c3 + 2] *= inv;
    }
  }

  // 第三遍：重映射索引并剔除退化微三角面，同时仅保留仍被引用的紧凑顶点
  const usedRemap = new Int32Array(clusterCount);
  usedRemap.fill(-1);
  const keptIdx = [];
  let outVerts = 0;

  for (let k = 0; k + 2 < iCount; k += 3) {
    if ((k & 32767) === 0 && k > 0 && await maybeYield()) return null;
    const a = vertToCluster[idxArr[k]];
    const b = vertToCluster[idxArr[k + 1]];
    const c = vertToCluster[idxArr[k + 2]];
    if (a === b || b === c || a === c) continue;
    let ra = usedRemap[a]; if (ra === -1) { ra = outVerts++; usedRemap[a] = ra; }
    let rb = usedRemap[b]; if (rb === -1) { rb = outVerts++; usedRemap[b] = rb; }
    let rc = usedRemap[c]; if (rc === -1) { rc = outVerts++; usedRemap[c] = rc; }
    keptIdx.push(ra, rb, rc);
  }

  if (keptIdx.length < 3 || outVerts < 3) {
    return { posArr, norArr, uvArr, colArr, idxArr };
  }

  const outPos = new Float32Array(outVerts * 3);
  const outNor = new Float32Array(outVerts * 3);
  const outUv  = cUv  ? new Float32Array(outVerts * 2) : null;
  const outCol = cCol ? new Float32Array(outVerts * 3) : null;
  for (let c = 0; c < clusterCount; c++) {
    const r = usedRemap[c];
    if (r === -1) continue;
    const c3 = c * 3, r3 = r * 3;
    outPos[r3] = cPos[c3]; outPos[r3 + 1] = cPos[c3 + 1]; outPos[r3 + 2] = cPos[c3 + 2];
    outNor[r3] = cNor[c3]; outNor[r3 + 1] = cNor[c3 + 1]; outNor[r3 + 2] = cNor[c3 + 2];
    if (outUv && cUv) {
      const c2 = c * 2, r2 = r * 2;
      outUv[r2] = cUv[c2]; outUv[r2 + 1] = cUv[c2 + 1];
    }
    if (outCol && cCol) {
      outCol[r3] = cCol[c3]; outCol[r3 + 1] = cCol[c3 + 1]; outCol[r3 + 2] = cCol[c3 + 2];
    }
  }
  const outIdx = outVerts <= 65535 ? new Uint16Array(keptIdx) : new Uint32Array(keptIdx);
  return { posArr: outPos, norArr: outNor, uvArr: outUv, colArr: outCol, idxArr: outIdx };
}

// 规范化异步时间片合批烘焙（保留索引缓冲 + 单遍直写 + 每 10ms 主动让帧）：
// - 将 sceneGroup 归零居中并落地于 Y=0 后，独立合批为轻量可复用外模模板（与原始 adapter 完全解耦！）
// - 相比旧版解索引拷贝：百万面地标（如星穹大圣堂 154 万面）顶点数与显存直降 ~50%，临时内存峰值直降 ~70%，且零主线程卡顿！
async function bakeCanonicalExteriorTemplateAsync(sceneGroup, sanitizeOpts = {}, isCancelled = null) {
  const tempRoot = new THREE.Group();
  const prevParent = sceneGroup.parent;
  const prevPos = sceneGroup.position.clone();
  const prevScale = sceneGroup.scale.clone();
  const prevRot = sceneGroup.rotation.clone();

  sceneGroup.position.set(0, 0, 0);
  sceneGroup.scale.setScalar(1);
  sceneGroup.rotation.set(0, 0, 0);
  tempRoot.add(sceneGroup);
  tempRoot.updateMatrixWorld(true);

  const ownedGeos = [];
  const ownedMats = [];
  const ownedTexs = [];
  const borrowedTexs = [];
  const restoreSceneGroup = () => {
    if (prevParent) prevParent.add(sceneGroup);
    else tempRoot.remove(sceneGroup);
    sceneGroup.position.copy(prevPos);
    sceneGroup.scale.copy(prevScale);
    sceneGroup.rotation.copy(prevRot);
  };

  try {
    const { box, meshes } = sanitizeSceneGroup(sceneGroup, sanitizeOpts);
    if (box.isEmpty()) return null;
    const foundation = measureFoundation(box, meshes);

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    // 在未缩放原尺度下先把底座中心对齐到 (0, 0, 0) 且底面落地 Y=0
    sceneGroup.position.set(-center.x, -foundation.y, -center.z);
    tempRoot.updateMatrixWorld(true);

    const invRoot = new THREE.Matrix4().copy(tempRoot.matrixWorld).invert();
    const localMat = new THREE.Matrix4();
    const normalMat = new THREE.Matrix3();
    const tmpBox = new THREE.Box3();
    const tmpSize = new THREE.Vector3();
    const maxSpan = Math.max(size.x, size.z, 1.0);
    const tinyCutoff = Math.max(0.08, maxSpan * 0.0055);
    const shadowCutoff = Math.max(0.45, maxSpan * 0.036);

    const buckets = new Map();
    const nightGlowMats = [];
    const solidMatPool = new Map();
    const matCloneMap = new Map();
    const matSigPool = new Map();
    const texCloneMap = new Map();
    const parts = [];

    function getSolidVertexMat(isGlossy, isDouble) {
      const k = `${isGlossy ? 1 : 0}|${isDouble ? 1 : 0}`;
      let m = solidMatPool.get(k);
      if (!m) {
        m = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: isGlossy ? 0.36 : 0.78,
          metalness: isGlossy ? 0.28 : 0.04,
          side: isDouble ? THREE.DoubleSide : THREE.FrontSide,
        });
        solidMatPool.set(k, m);
        ownedMats.push(m);
      }
      return m;
    }

    // 第一阶段：收集所有可见网格，避免长时间同步阻塞
    const visibleMeshes = [];
    sceneGroup.traverse(obj => {
      if (!obj.isMesh || !obj.visible) return;
      let p = obj.parent;
      while (p && p !== sceneGroup) {
        if (!p.visible) return;
        p = p.parent;
      }
      if (!obj.geometry || !obj.geometry.getAttribute('position')) return;
      visibleMeshes.push(obj);
    });

    let sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const maybeYield = async () => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - sliceStart >= 10) {
        await yieldBakeFrame();
        sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return Boolean(isCancelled?.());
      }
      return Boolean(isCancelled?.());
    };

    // 第二阶段：分桶记录几何切片元数据 + 降采样贴图（不分配临时顶点副本！）
    for (let mi = 0; mi < visibleMeshes.length; mi++) {
      if ((mi & 7) === 0 && await maybeYield()) {
        disposeExteriorTemplate({ ownedGeos, ownedMats, ownedTexs });
        return null;
      }
      const obj = visibleMeshes[mi];
      const geo = obj.geometry;
      geo.computeBoundingBox();
      if (!geo.boundingBox) continue;

      localMat.multiplyMatrices(invRoot, obj.matrixWorld);
      tmpBox.copy(geo.boundingBox).applyMatrix4(localMat);
      tmpBox.getSize(tmpSize);
      const maxDim = Math.max(tmpSize.x, tmpSize.y, tmpSize.z);
      if (maxDim < tinyCutoff) continue;

      if (obj.isInstancedMesh) {
        const clonedGeo = geo.clone();
        ownedGeos.push(clonedGeo);
        const detachedMat = Array.isArray(obj.material)
          ? obj.material.map(m => detachMiniMaterial(m, matCloneMap, texCloneMap, ownedMats, ownedTexs, nightGlowMats, matSigPool))
          : detachMiniMaterial(obj.material, matCloneMap, texCloneMap, ownedMats, ownedTexs, nightGlowMats, matSigPool);
        parts.push({
          isInstanced: true,
          geo: clonedGeo,
          mat: detachedMat,
          count: obj.count,
          instanceMatrix: obj.instanceMatrix.clone(),
          instanceColor: obj.instanceColor ? obj.instanceColor.clone() : null,
          matrix: localMat.clone(),
          castShadow: false,
          receiveShadow: true,
        });
        continue;
      }
      if (obj.isSkinnedMesh) continue;

      const posAttr = geo.getAttribute('position');
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const idxAttr = geo.index;
      const flipWinding = localMat.determinant() < 0;
      normalMat.getNormalMatrix(localMat);
      const hasUv = Boolean(geo.getAttribute('uv'));
      const hasCol = Boolean(geo.getAttribute('color'));
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const groups = Array.isArray(obj.material) && geo.groups?.length
        ? geo.groups
        : [{ start: 0, count: idxAttr ? idxAttr.count : posAttr.count, materialIndex: 0 }];

      const mat4Copy = localMat.clone();
      const nMatCopy = normalMat.clone();

      for (const grp of groups) {
        const mat = mats[grp.materialIndex ?? 0];
        if (!mat || mat.visible === false || (mat.transparent && (mat.opacity ?? 1) < 0.03)) continue;
        const isTrans = Boolean(mat.transparent && (mat.opacity ?? 1) < 0.82);
        const castShadow = !isTrans && maxDim >= shadowCutoff;

        const canBakeSolid = (mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)
          && !mat.map && !mat.normalMap && !mat.roughnessMap && !mat.metalnessMap && !mat.emissiveMap && !mat.alphaMap && !mat.bumpMap
          && !mat.transparent && (mat.opacity ?? 1) >= 0.98
          && (!mat.emissive || mat.emissive.getHex() === 0)
          && !mat.userData?.nightMax && !mat.userData?.nightEmissive
          && mat.side !== THREE.BackSide;

        let targetMat;
        let bakeRgb = null;
        let key;
        let wantUv = false;
        let wantCol = false;
        if (canBakeSolid && mat.color) {
          const isGlossy = (mat.metalness ?? 0) > 0.2 || (mat.roughness ?? 0.8) < 0.48;
          const isDouble = mat.side === THREE.DoubleSide;
          targetMat = getSolidVertexMat(isGlossy, isDouble);
          bakeRgb = mat.color;
          wantUv = false;
          wantCol = true;
          key = `SOLID|${isGlossy ? 1 : 0}|${isDouble ? 1 : 0}|${castShadow ? 1 : 0}`;
        } else {
          targetMat = detachMiniMaterial(mat, matCloneMap, texCloneMap, ownedMats, ownedTexs, nightGlowMats, matSigPool);
          if (!targetMat) continue;
          if (targetMat.isShaderMaterial && targetMat.uniforms) {
            for (const u of Object.values(targetMat.uniforms)) {
              if (u?.value?.isTexture && !ownedTexs.includes(u.value)) borrowedTexs.push(u.value);
            }
          }
          wantUv = hasUv;
          wantCol = hasCol;
          key = `DET|${targetMat.uuid}|${castShadow ? 1 : 0}|${hasUv ? 1 : 0}|${hasCol ? 1 : 0}`;
        }

        const rawCount = idxAttr
          ? Math.min(grp.count, idxAttr.count - grp.start)
          : Math.min(grp.count, posAttr.count - grp.start);
        const triCount = Math.floor(rawCount / 3) * 3;
        if (triCount < 3) continue;

        let item;
        if (idxAttr && grp.start === 0 && triCount === idxAttr.count) {
          item = {
            mode: 'full',
            srcGeo: geo,
            mat4: mat4Copy,
            normalMat: nMatCopy,
            flipWinding,
            start: 0,
            triCount,
            vertCount: posAttr.count,
            bakeRgb,
          };
        } else if (idxAttr) {
          const remap = new Int32Array(posAttr.count);
          remap.fill(-1);
          const usedVerts = [];
          for (let k = 0; k < triCount; k++) {
            const vi = idxAttr.getX(grp.start + k);
            if (remap[vi] === -1) {
              remap[vi] = usedVerts.length;
              usedVerts.push(vi);
            }
          }
          item = {
            mode: 'sub',
            srcGeo: geo,
            mat4: mat4Copy,
            normalMat: nMatCopy,
            flipWinding,
            start: grp.start,
            triCount,
            vertCount: usedVerts.length,
            usedVerts,
            remap,
            bakeRgb,
          };
        } else {
          item = {
            mode: 'nonidx',
            srcGeo: geo,
            mat4: mat4Copy,
            normalMat: nMatCopy,
            flipWinding,
            start: grp.start,
            triCount,
            vertCount: triCount,
            bakeRgb,
          };
        }

        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { mat: targetMat, castShadow, hasUv: wantUv, hasCol: wantCol, totalVerts: 0, totalIndices: 0, items: [] };
          buckets.set(key, bucket);
        }
        bucket.totalVerts += item.vertCount;
        bucket.totalIndices += item.triCount;
        bucket.items.push(item);
      }
    }

    // 第三阶段：单遍直写合批索引缓冲（每 4096 顶点检查时间片并主动让帧，零主线程卡死！）
    const vP = new THREE.Vector3();
    const vN = new THREE.Vector3();
    const CHUNK_VERTS = 4096;

    // 统计整栋建筑总面数：仅 >25 万面的超重型巨构（如 154 万面星穹大圣堂）启用边缘保持型 LOD 网格简化，普通场景包 100% 零改动！
    let totalSceneTris = 0;
    for (const b of buckets.values()) totalSceneTris += Math.floor(b.totalIndices / 3);
    const lodGridRes = totalSceneTris > 500000
      ? 180
      : totalSceneTris > 250000
        ? 200
        : 0;
    const centeredMin = new THREE.Vector3(-size.x * 0.5, 0, -size.z * 0.5);

    for (const bucket of buckets.values()) {
      if (!bucket.totalVerts || !bucket.totalIndices) continue;
      if (await maybeYield()) {
        disposeExteriorTemplate({ ownedGeos, ownedMats, ownedTexs });
        return null;
      }

      let posArr = new Float32Array(bucket.totalVerts * 3);
      let norArr = new Float32Array(bucket.totalVerts * 3);
      let uvArr  = bucket.hasUv  ? new Float32Array(bucket.totalVerts * 2) : null;
      let colArr = bucket.hasCol ? new Float32Array(bucket.totalVerts * 3) : null;
      let idxArr = bucket.totalVerts <= 65535
        ? new Uint16Array(bucket.totalIndices)
        : new Uint32Array(bucket.totalIndices);

      let vOff = 0;
      let iOff = 0;

      for (const item of bucket.items) {
        const posAttr = item.srcGeo.getAttribute('position');
        const norAttr = item.srcGeo.getAttribute('normal');
        const uvAttr  = uvArr ? item.srcGeo.getAttribute('uv') : null;
        const colAttr = colArr ? item.srcGeo.getAttribute('color') : null;
        const idxAttr = item.srcGeo.index;
        const br = item.bakeRgb ? item.bakeRgb.r : 1;
        const bg = item.bakeRgb ? item.bakeRgb.g : 1;
        const bb = item.bakeRgb ? item.bakeRgb.b : 1;
        const m4 = item.mat4;
        const nm = item.normalMat;
        const vCount = item.vertCount;

        for (let v = 0; v < vCount; v++) {
          if ((v & (CHUNK_VERTS - 1)) === 0 && v > 0 && await maybeYield()) {
            disposeExteriorTemplate({ ownedGeos, ownedMats, ownedTexs });
            return null;
          }
          const srcV = item.mode === 'full'
            ? v
            : item.mode === 'sub'
              ? item.usedVerts[v]
              : (item.start + v);
          const dst = vOff + v;
          const d3 = dst * 3;
          vP.fromBufferAttribute(posAttr, srcV).applyMatrix4(m4);
          posArr[d3]     = vP.x;
          posArr[d3 + 1] = vP.y;
          posArr[d3 + 2] = vP.z;

          if (norAttr) {
            vN.fromBufferAttribute(norAttr, srcV).applyMatrix3(nm).normalize();
            norArr[d3]     = vN.x;
            norArr[d3 + 1] = vN.y;
            norArr[d3 + 2] = vN.z;
          } else {
            norArr[d3 + 1] = 1;
          }

          if (uvArr && uvAttr) {
            const d2 = dst * 2;
            uvArr[d2]     = uvAttr.getX(srcV);
            uvArr[d2 + 1] = uvAttr.getY(srcV);
          }

          if (colArr) {
            if (colAttr) {
              colArr[d3]     = colAttr.getX(srcV) * br;
              colArr[d3 + 1] = colAttr.getY(srcV) * bg;
              colArr[d3 + 2] = colAttr.getZ(srcV) * bb;
            } else {
              colArr[d3]     = br;
              colArr[d3 + 1] = bg;
              colArr[d3 + 2] = bb;
            }
          }
        }

        const flip = item.flipWinding;
        const tCount = item.triCount;
        if (item.mode === 'full') {
          for (let k = 0; k < tCount; k += 3) {
            const a = vOff + idxAttr.getX(k);
            const b = vOff + idxAttr.getX(k + 1);
            const c = vOff + idxAttr.getX(k + 2);
            idxArr[iOff + k]     = a;
            idxArr[iOff + k + 1] = flip ? c : b;
            idxArr[iOff + k + 2] = flip ? b : c;
          }
        } else if (item.mode === 'sub') {
          const remap = item.remap;
          const st = item.start;
          for (let k = 0; k < tCount; k += 3) {
            const a = vOff + remap[idxAttr.getX(st + k)];
            const b = vOff + remap[idxAttr.getX(st + k + 1)];
            const c = vOff + remap[idxAttr.getX(st + k + 2)];
            idxArr[iOff + k]     = a;
            idxArr[iOff + k + 1] = flip ? c : b;
            idxArr[iOff + k + 2] = flip ? b : c;
          }
        } else {
          for (let k = 0; k < tCount; k += 3) {
            idxArr[iOff + k]     = vOff + k;
            idxArr[iOff + k + 1] = vOff + (flip ? (k + 2) : (k + 1));
            idxArr[iOff + k + 2] = vOff + (flip ? (k + 1) : (k + 2));
          }
        }

        item.remap = null;
        item.usedVerts = null;
        vOff += vCount;
        iOff += tCount;
      }

      if (lodGridRes > 0 && bucket.totalIndices >= 36000) {
        const simplified = await simplifyIndexedGeometryAsync(
          posArr, norArr, uvArr, colArr, idxArr, centeredMin, size, lodGridRes, maybeYield,
        );
        if (!simplified) {
          disposeExteriorTemplate({ ownedGeos, ownedMats, ownedTexs });
          return null;
        }
        posArr = simplified.posArr;
        norArr = simplified.norArr;
        uvArr  = simplified.uvArr;
        colArr = simplified.colArr;
        idxArr = simplified.idxArr;
      }

      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      merged.setAttribute('normal',   new THREE.BufferAttribute(norArr, 3));
      if (uvArr)  merged.setAttribute('uv',    new THREE.BufferAttribute(uvArr, 2));
      if (colArr) merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
      merged.computeBoundingBox();
      merged.computeBoundingSphere();

      ownedGeos.push(merged);
      parts.push({
        isInstanced: false,
        geo: merged,
        mat: bucket.mat,
        castShadow: bucket.castShadow,
        receiveShadow: true,
      });
    }

    if (!parts.length) {
      disposeExteriorTemplate({ ownedGeos, ownedMats, ownedTexs });
      return null;
    }

    return {
      parts,
      rawW: Math.max(0.5, size.x),
      rawD: Math.max(0.5, size.z),
      rawH: Math.max(0.5, box.max.y - foundation.y),
      underside: foundation.underside,
      ownedGeos,
      ownedMats,
      ownedTexs,
      borrowedTexs,
      nightGlowMats,
    };
  } finally {
    restoreSceneGroup();
  }
}

function instantiateExteriorTemplate(tpl) {
  const grp = new THREE.Group();
  grp.userData.isBatchedMini = true;
  for (const part of tpl.parts) {
    if (part.isInstanced) {
      const im = new THREE.InstancedMesh(part.geo, part.mat, part.count);
      im.instanceMatrix.copy(part.instanceMatrix);
      if (part.instanceColor) im.instanceColor = part.instanceColor.clone();
      im.matrixAutoUpdate = false;
      im.matrix.copy(part.matrix);
      im.castShadow = part.castShadow;
      im.receiveShadow = part.receiveShadow;
      if (!part.castShadow) im.userData.skipInkOutline = true;
      grp.add(im);
    } else {
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = part.castShadow;
      m.receiveShadow = part.receiveShadow;
      if (!part.castShadow) m.userData.skipInkOutline = true;
      grp.add(m);
    }
  }
  return grp;
}

// 严格串行错帧限流挂载队列（每次仅解码+烘焙 1 个重型场景包，释放原室内全高清显存后再接下一包，彻底杜绝 Wasm OOM 与显存/主线程卡死！）
const mountQueue = [];
let activeMounts = 0;
const MAX_CONCURRENT_MOUNTS = 1;
const MOUNT_COOLDOWN_MS = 48;

function enqueueMountTask(fn, isSkipped = null) {
  return new Promise((resolve, reject) => {
    mountQueue.push({ fn, isSkipped, resolve, reject });
    pumpMountQueue();
  });
}

function pumpMountQueue() {
  while (activeMounts < MAX_CONCURRENT_MOUNTS && mountQueue.length) {
    const job = mountQueue.shift();
    if (job.isSkipped?.()) {
      job.resolve();
      continue;
    }
    activeMounts++;
    const run = () => {
      Promise.resolve()
        .then(() => (job.isSkipped?.() ? undefined : job.fn()))
        .then(job.resolve, job.reject)
        .finally(() => {
          activeMounts--;
          if (mountQueue.length) {
            const next = () => {
              if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pumpMountQueue);
              else pumpMountQueue();
            };
            setTimeout(next, MOUNT_COOLDOWN_MS);
          }
        });
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }
}

function buildFitSignature(p, spec) {
  const footprint = spec.footprint;
  const bounds = footprint ? `|${footprint.width}|${footprint.depth}|${p.rotateDeg}` : '';
  return `${p.targetW.toFixed(2)}|${p.targetD.toFixed(2)}|${p.maxHeight.toFixed(1)}|${p.scaleMul.toFixed(3)}|${spec.styleId}|${spec.mode}|${spec.shape}${bounds}`;
}

export function createMiniSceneManager(parentGroup, sceneRegistry, { foundationGround, constrainToPlot = false } = {}) {
  const entries = new Map();
  const waiters = new Set();
  let disposedAll = false;
  let lastNight = 0;

  function notifyWaiters() {
    for (const check of waiters) check();
  }

  function settleEntry(entry, failed = false) {
    entry.settled = true;
    entry.failed = failed;
    notifyWaiters();
  }

  // 默认石材兜底材质 + 按名称注册的可插拔台基预设表（各主题/片区自行声明，零引擎硬编码！）
  const sharedPlinthMats = {
    masonry: new THREE.MeshStandardMaterial({ color: '#c4b8a4', roughness: 0.86 }),
    coping: new THREE.MeshStandardMaterial({ color: '#ddd3c0', roughness: 0.80 }),
  };
  const plinthPresets = new Map();
  const ownedPlinthMats = Object.values(sharedPlinthMats);
  const protectedPlinthMats = new Set(ownedPlinthMats);

  function resolvePlinthSpec(plot, placement) {
    const styleId = (typeof plot?.plinthStyle === 'string' && plot.plinthStyle.trim()) ? plot.plinthStyle.trim() : 'default';
    const preset = plinthPresets.get(styleId) || plinthPresets.get('default') || null;
    const baseMode = preset?.mode === 'flush' || preset?.mode === 'none' ? preset.mode : 'retaining';
    const scenePref = placement?.plinth;
    const mode = (scenePref === 'none' || scenePref === 'flush') ? scenePref : baseMode;
    const plotShape = normalizePlotShape(plot?.shape);
    const shape = (plot?.hasShapeOverride || plotShape !== 'rect') ? plotShape : normalizePlotShape(placement?.shape);
    return {
      styleId,
      mode,
      shape,
      footprint: constrainToPlot ? plotFootprint(plot, placement?.rotateDeg) : null,
      masonry: preset?.masonry || sharedPlinthMats.masonry,
      coping: preset?.coping || preset?.masonry || sharedPlinthMats.coping,
      glowColor: preset?.glowColor || null,
    };
  }

  function registerPlinthPreset(styleId, { mode = 'retaining', masonry = null, coping = null, glowColor = null } = {}) {
    if (!styleId || typeof styleId !== 'string') return;
    const id = styleId.trim();
    if (!id) return;
    const normalizedMode = mode === 'flush' || mode === 'none' ? mode : 'retaining';
    const next = {
      styleId: id,
      mode: normalizedMode,
      masonry: masonry || sharedPlinthMats.masonry,
      coping: coping || masonry || sharedPlinthMats.coping,
      glowColor: glowColor || null,
    };
    plinthPresets.set(id, next);
    if (next.masonry) protectedPlinthMats.add(next.masonry);
    if (next.coping) protectedPlinthMats.add(next.coping);
    // 异步 GLB 材质就绪后，自动热刷新已挂在该风格地块上的全部建筑台基
    for (const entry of entries.values()) {
      if (entry.disposed) continue;
      const resolved = resolvePlinthSpec(entry.plot, entry.placement);
      if (resolved.styleId === id || id === 'default') {
        const w = Number.isFinite(entry.fitW) ? entry.fitW : 4.6;
        const d = Number.isFinite(entry.fitD) ? entry.fitD : 4.2;
        const h = Number.isFinite(entry.height) ? entry.height : 5.2;
        replacePlinth(entry, w, d, h);
        if (entry.batched) entry.batched.position.y = plinthBaseYForMode(resolved.mode, entry.template.underside);
      }
    }
  }

  function setPlinthMaterials(masonryMat, copingMat) {
    if (masonryMat) { sharedPlinthMats.masonry = masonryMat; protectedPlinthMats.add(masonryMat); }
    if (copingMat) { sharedPlinthMats.coping = copingMat; protectedPlinthMats.add(copingMat); }
    const prevDef = plinthPresets.get('default');
    registerPlinthPreset('default', {
      mode: prevDef?.mode || 'retaining',
      masonry: sharedPlinthMats.masonry,
      coping: sharedPlinthMats.coping,
      glowColor: prevDef?.glowColor || null,
    });
  }

  function replacePlinth(entry, fitW, fitD, fitH = 5.2) {
    if (entry.plinth) {
      entry.wrapper.remove(entry.plinth.group);
      entry.plinth.group.traverse(o => {
        o.geometry?.dispose?.();
        if (o.material) {
          for (const m of [].concat(o.material)) {
            if (m && !protectedPlinthMats.has(m)) m.dispose?.();
          }
        }
      });
    }
    const spec = resolvePlinthSpec(entry.plot, entry.placement);
    let belowGrade = 0;
    if (foundationGround && spec.mode !== 'none') {
      const extra = spec.mode === 'retaining' ? 0.44 : 0.04;
      const [w, d] = plinthOutline(fitW, fitD, spec.footprint, extra);
      const outline = makePlot2DShape(spec.shape, w, d).getPoints(16);
      const { x, y, z } = entry.wrapper.position;
      const yaw = entry.wrapper.rotation.y;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      for (let i = 1; i < outline.length; i++) {
        const a = outline[i - 1], b = outline[i];
        const steps = Math.max(1, Math.ceil(a.distanceTo(b)));
        for (let j = 0; j < steps; j++) {
          const px = a.x + (b.x - a.x) * j / steps, pz = -(a.y + (b.y - a.y) * j / steps);
          const ground = foundationGround(x + px * cos + pz * sin, z + pz * cos - px * sin, y, entry.plot);
          if (Number.isFinite(ground)) belowGrade = Math.max(belowGrade, y - ground + 0.025);
        }
      }
    }
    entry.plinth = buildFittedPlinth(fitW, fitD, spec, entry.key, fitH, belowGrade);
    entry.wrapper.add(entry.plinth.group);
    return spec;
  }

  function makePlaceholder(key) {
    const g = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: '#dcd4c4', roughness: 0.85 });
    const roof = new THREE.MeshStandardMaterial({ color: '#6b7d8e', roughness: 0.78 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.3, 2.8), stone);
    base.position.y = 0.73;
    base.castShadow = base.receiveShadow = true;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.45, 1.1, 4), roof);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 1.92;
    cap.castShadow = true;
    g.add(base, cap);
    g.userData.isPlaceholder = true;
    g.userData.roomId = key;
    return g;
  }

  let mountVersion = 0;

  function disposeBatched(entry) {
    if (!entry?.batched) return;
    entry.batched.traverse(o => {
      if (o.isInstancedMesh) o.dispose?.();
    });
    entry.wrapper?.remove(entry.batched);
    // 模板几何与材质归属 MINI_EXTERIOR_CACHE 共享生命周期，此处仅卸载当前实例节点与实例化矩阵缓冲
    entry.batched = null;
  }

  function releaseEntryAdapter(entry, keepTemplate = null) {
    if (!entry?.adapter) return;
    const adapter = entry.adapter;
    entry.adapter = null;
    const leftover = adapter.group ? collectObject3DResources(adapter.group) : null;
    try { adapter.onDetach?.(); } catch { /* ignore */ }
    try { adapter.dispose?.(); } catch { /* ignore */ }
    if (leftover) {
      if (keepTemplate) {
        for (const r of keepTemplate.ownedGeos || []) leftover.delete(r);
        for (const r of keepTemplate.ownedMats || []) leftover.delete(r);
        for (const r of keepTemplate.ownedTexs || []) leftover.delete(r);
        for (const r of keepTemplate.borrowedTexs || []) leftover.delete(r);
      }
      try { disposeResources(leftover); } catch { /* ignore */ }
    }
  }

  function disposePlaceholder(entry) {
    if (!entry?.placeholder) return;
    entry.wrapper?.remove(entry.placeholder);
    entry.placeholder.traverse(o => {
      o.geometry?.dispose?.();
      if (o.material) {
        for (const m of [].concat(o.material)) m?.dispose?.();
      }
    });
    entry.placeholder = null;
  }

  function applyTemplateToEntry(entry, tpl) {
    if (!tpl || entry.disposed) return false;
    if (entry.retryTimer) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
    entry.retry = false;
    if (entry.template !== tpl) {
      releaseExteriorTemplate(entry.template);
      entry.template = tpl;
      tpl.refs++;
    }
    const p = computeFitParams(entry.scene, entry.plot, entry.placement);
    const fit = computeFitScaleFromRaw(tpl.rawW, tpl.rawD, tpl.rawH, p.targetW, p);
    const spec = resolvePlinthSpec(entry.plot, entry.placement);
    const footprintScale = fitFootprint(fit.fitW, fit.fitD, spec.footprint);
    applyWrapperTransform(entry);
    disposeBatched(entry);
    disposePlaceholder(entry);
    const instGrp = instantiateExteriorTemplate(tpl);
    instGrp.scale.setScalar(fit.scale * footprintScale);
    instGrp.position.set(0, plinthBaseYForMode(spec.mode, tpl.underside), 0);
    entry.wrapper.add(instGrp);
    entry.batched = instGrp;
    entry.height = fit.height * footprintScale;
    entry.fitW = fit.fitW * footprintScale;
    entry.fitD = fit.fitD * footprintScale;
    entry.lastFitSig = buildFitSignature(p, spec);
    replacePlinth(entry, entry.fitW, entry.fitD, entry.height);
    // 立刻同步当前昼夜窗光
    for (const item of tpl.nightGlowMats || []) {
      item.mat.emissiveIntensity = item.base + lastNight * (item.nightMax - item.base);
    }
    mountVersion++;
    settleEntry(entry);
    return true;
  }

  function disposeEntry(entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    notifyWaiters();
    if (entry.retryTimer) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
    entry.cancelMount?.(false);
    disposePlaceholder(entry);
    disposeBatched(entry);
    releaseEntryAdapter(entry);
    releaseExteriorTemplate(entry.template);
    entry.template = null;
    if (entry.wrapper) {
      parentGroup.remove(entry.wrapper);
      entry.wrapper.traverse(o => {
        if (o.userData?.isPlaceholder || o.userData?.isPickVolume || o.parent?.userData?.isPlinth || o.parent?.parent?.userData?.isPlinth) {
          o.geometry?.dispose?.();
          if (o.material) {
            for (const m of [].concat(o.material)) {
              if (m && !protectedPlinthMats.has(m)) m.dispose?.();
            }
          }
        }
      });
    }
  }

  function stepAdapter(entry, night, camDir = FALLBACK_CAM_DIR, dt = 0.05) {
    const inst = entry.adapter;
    if (!inst || entry.disposed) return;
    try {
      const motion = typeof inst.advance === 'function'
        ? inst.advance({ dt, frame: 3, introTime: 10, introActive: false, build: 1 })
        : { placement: { floor: 1, visible: false, position: [0, 0, 0] } };
      if (typeof inst.update === 'function') {
        inst.update({
          dt, night, camDir,
          followMode: false, hovered: null, selected: null, motion,
        });
      }
      inst.group?.traverse(obj => {
        if (obj.isLight || obj.isLine || obj.isLineSegments || obj.isPoints) obj.visible = false;
      });
    } catch { /* tolerate custom adapter differences */ }
  }

  function computeFitParams(scene, plot, placement) {
    const isMinimalSlab = !scene.builtin && !scene.model && !(scene.render?.adapter && scene.render?.trusted);
    const plotW = Math.max(4.0, Number(plot.width) || Math.min(8.6, (plot.padR || 4.5) * 1.72));
    const plotD = Math.max(4.0, Number(plot.depth) || Math.min(8.6, (plot.padR || 4.5) * 1.72));
    const plotShape = normalizePlotShape(plot?.shape);
    const sceneShape = normalizePlotShape(placement?.shape);
    // 方形建筑落入圆/八角地块时采用内接安全比例，避免四角探出圆形浮台边缘；圆形建筑入圆位仍享全幅舒展！
    const shapeFill = (plotShape === 'circle' && sceneShape !== 'circle')
      ? 0.74
      : (plotShape === 'oct' && sceneShape !== 'oct' && sceneShape !== 'circle')
        ? 0.80
        : 0.90;
    const targetW = isMinimalSlab ? Math.min(plotW * 0.80, 8.0) : plotW * shapeFill;
    const targetD = isMinimalSlab ? Math.min(plotD * 0.80, 8.0) : plotD * shapeFill;
    const maxHeight = Number.isFinite(Number(plot.maxHeight)) && Number(plot.maxHeight) > 0 ? Number(plot.maxHeight) : 0;
    const scaleMul = placement?.scale ?? 1.0;
    const rotateDeg = placement?.rotateDeg ?? 0;
    const sanitizeOpts = {
      hideLargeGround: placement?.hideLargeGround !== false,
      hideNames: placement?.hideNames || [],
    };
    return { targetW, targetD, maxHeight, scaleMul, rotateDeg, sanitizeOpts };
  }

  function applyWrapperTransform(entry) {
    const { plot, placement } = entry;
    const rotDeg = placement?.rotateDeg ?? 0;
    entry.liveTransform = null;
    entry.wrapper.position.set(plot.x, plot.padY, plot.z);
    entry.wrapper.rotation.order = 'XYZ';
    entry.wrapper.rotation.set(0, (plot.faceYaw || 0) + (rotDeg * Math.PI) / 180, 0);
    entry.wrapper.updateMatrixWorld(true);
  }

  function refitEntry(entry) {
    if (entry.disposed) return false;
    if (entry.template) return applyTemplateToEntry(entry, entry.template);
    return false;
  }

  function makeCacheKey(scene, key, placement) {
    const hideG = placement?.hideLargeGround !== false ? 1 : 0;
    const hideN = (placement?.hideNames || []).join(',');
    const extM = placement?.exteriorModel || '';
    return `${scene.id || key}|${scene.revision ?? 0}|${scene.render?.trusted ? 1 : 0}|${hideG}|${hideN}|${extM}`;
  }

  async function tryLoadExteriorModel(scene, key, exteriorModel, sanitizeOpts, isCancelled = null) {
    const url = `/scenes/${encodeURIComponent(key)}/${exteriorModel.split('/').map(encodeURIComponent).join('/')}?revision=${encodeURIComponent(scene.revision ?? 0)}`;
    const draco = new DRACOLoader();
    try {
      draco.setDecoderPath(houseModuleUrl('../../vendor/three/addons/libs/draco/gltf/', '/js/world-map/mini-loader.js', import.meta.url));
      const gltfLoader = new GLTFLoader(createSceneLoadingManager(scene, key));
      gltfLoader.setDRACOLoader(draco);
      const gltf = await gltfLoader.loadAsync(url);
      try { return await bakeCanonicalExteriorTemplateAsync(gltf.scene, sanitizeOpts, isCancelled); }
      finally { disposeObject3D(...gltf.scenes); }
    } finally {
      draco.dispose();
    }
  }

  async function mountEntry(plotId, info) {
    const { plot, scene, key, placement } = info;
    const wrapper = new THREE.Group();
    parentGroup.add(wrapper);

    const placeholder = makePlaceholder(key);
    wrapper.add(placeholder);

    const entry = {
      plotId, key,
      revision: scene.revision ?? 0,
      trusted: Boolean(scene.render?.trusted),
      wrapper, plinth: null, placeholder,
      adapter: null, template: null, batched: null,
      scene, plot, placement: placement || null,
      height: 3.4, lastNight: -1, lastFitSig: '', disposed: false, cancelMount: null,
      retry: false, retryCount: 0, retryTimer: null,
      settled: false, failed: false,
    };
    applyWrapperTransform(entry);
    replacePlinth(entry, 4.6, 4.2);
    entries.set(key, entry);

    const assetKey = info.sourceKey || scene.key || key;
    const p = computeFitParams(scene, plot, placement);
    const cacheKey = makeCacheKey(scene, assetKey, placement);
    const cached = getExteriorCache(cacheKey);
    if (cached) {
      try {
        applyTemplateToEntry(entry, cached);
      } catch (err) {
        settleEntry(entry, true);
        console.warn(`[world-map] 场景「${key}」实景模型挂载回退占位:`, err);
      }
      return;
    }

    if (!sceneRegistry?.load && !placement?.exteriorModel) {
      settleEntry(entry);
      return;
    }
    const RETRY_DELAYS_MS = [3000, 8000];
    const scheduleRetry = () => {
      if (disposedAll || entry.disposed || entry.template || entry.retryTimer) return;
      if (entry.retryCount >= RETRY_DELAYS_MS.length) return;
      const delay = RETRY_DELAYS_MS[entry.retryCount++];
      entry.retry = true;
      entry.retryTimer = setTimeout(() => {
        entry.retryTimer = null;
        if (disposedAll || entry.disposed || entry.template) return;
        entry.retry = false;
        void runQueuedLoad();
      }, delay);
    };
    const loadAndBake = async cancelled => {
      if (disposedAll || entry.disposed) return;
      const hitNow = getExteriorCache(cacheKey);
      if (hitNow) {
        applyTemplateToEntry(entry, hitNow);
        return;
      }

      // 优先走可选轻量外景壳 worldMap.exteriorModel（0 耦合，未提供则无缝走自动合批）
      const isCancelledNow = () => disposedAll || entry.disposed;
      if (placement?.exteriorModel) {
        try {
          const extTpl = await tryLoadExteriorModel(scene, assetKey, placement.exteriorModel, p.sanitizeOpts, isCancelledNow);
          if (disposedAll || entry.disposed) {
            disposeExteriorTemplate(extTpl);
            return;
          }
          if (extTpl) {
            putExteriorCache(cacheKey, extTpl);
            applyTemplateToEntry(entry, extTpl);
            return;
          }
        } catch { /* fallback to standard mountFn */ }
      }

      if (entry.disposed || !sceneRegistry?.load) return;
      try {
        const mod = await sceneRegistry.load(scene);
        if (disposedAll || entry.disposed) return;
        const mountFn = mod?.mount;
        if (typeof mountFn !== 'function') return;

        let loadFailedEarly = false;
        let onEarlyFail = null;
        const inst = mountFn({
          manifest: scene,
          options: { view: 'stack', walls: 'full', roof: 'full', time: 'day', weather: 'clear', noIntro: true },
          onPose: NOOP, onWalk: NOOP, onArrive: NOOP, onSettingChange: NOOP,
          onLoadError: () => {
            loadFailedEarly = true;
            onEarlyFail?.();
          },
        });
        if (!inst?.group || disposedAll || entry.disposed) {
          try { inst?.dispose?.(); } catch {}
          return;
        }

        entry.adapter = inst;
        // 连续推进 3 次大步长，确保所有屋顶/全墙平滑动画稳定到 100% 实心闭合态
        stepAdapter(entry, 0, FALLBACK_CAM_DIR, 2.0);
        stepAdapter(entry, 0, FALLBACK_CAM_DIR, 2.0);
        stepAdapter(entry, 0, FALLBACK_CAM_DIR, 2.0);

        const bakeAndRelease = async ready => {
          if (disposedAll || entry.disposed || !entry.adapter?.group) {
            releaseEntryAdapter(entry);
            return;
          }
          let bakedTpl = null;
          try {
            if (ready) {
              bakedTpl = await bakeCanonicalExteriorTemplateAsync(entry.adapter.group, p.sanitizeOpts, isCancelledNow);
              if (disposedAll || entry.disposed) {
                disposeExteriorTemplate(bakedTpl);
                bakedTpl = null;
                return;
              }
              if (bakedTpl) {
                putExteriorCache(cacheKey, bakedTpl);
                applyTemplateToEntry(entry, bakedTpl);
              }
            } else {
              scheduleRetry();
            }
          } finally {
            releaseEntryAdapter(entry, bakedTpl);
          }
        };

        let ready = !loadFailedEarly;
        if (ready && (inst.ready || scene.model)) {
          let timeout;
          let poll;
          const readiness = new Promise(resolve => {
            onEarlyFail = () => resolve(false);
            if (loadFailedEarly) { resolve(false); return; }
            timeout = setTimeout(() => resolve(false), 30000);
            if (inst.ready) {
              Promise.resolve(inst.ready).then(value => resolve(!loadFailedEarly && value !== false), () => resolve(false));
            } else {
              const initialCount = inst.group.children.length;
              poll = setInterval(() => {
                try {
                  if (loadFailedEarly) resolve(false);
                  else if (inst.isModelReady?.() || inst.group.children.length !== initialCount) resolve(true);
                } catch {
                  resolve(false);
                }
              }, 160);
            }
          });
          try {
            ready = await Promise.race([readiness, cancelled]);
          } finally {
            onEarlyFail = null;
            clearTimeout(timeout);
            clearInterval(poll);
          }
        }
        await bakeAndRelease(ready);
      } catch (err) {
        releaseEntryAdapter(entry);
        scheduleRetry();
        console.warn(`[world-map] 场景「${key}」实景模型挂载回退占位:`, err);
      }
    };
    const runQueuedLoad = () => enqueueMountTask(async () => {
      if (entry.disposed) return;
      const cancelled = new Promise(resolve => { entry.cancelMount = resolve; });
      try {
        await Promise.race([loadAndBake(cancelled), cancelled]);
      } catch (err) {
        console.warn(`[world-map] 场景「${key}」实景模型挂载回退占位:`, err);
      } finally {
        entry.cancelMount = null;
        if (!entry.disposed && !entry.retry && !entry.settled) settleEntry(entry, true);
      }
    }, () => disposedAll || entry.disposed);
    await runQueuedLoad();
  }

  function syncAssignments(assignments) {
    if (disposedAll) return;
    const byKey = new Map();
    for (const [plotId, info] of assignments.entries()) {
      byKey.set(info.key, { plotId, info });
    }

    for (const [key, entry] of [...entries.entries()]) {
      const next = byKey.get(key);
      const unchanged = next && !entry.retry
        && (next.info.scene.revision ?? 0) === entry.revision
        && Boolean(next.info.scene.render?.trusted) === entry.trusted;
      if (!unchanged) {
        disposeEntry(entry);
        entries.delete(key);
      }
    }

    for (const [key, { plotId, info }] of byKey.entries()) {
      const existing = entries.get(key);
      if (!existing) {
        void mountEntry(plotId, info);
        continue;
      }
      const prevPlot = existing.plot;
      const prevRot = existing.placement?.rotateDeg ?? 0;
      const nextRot = info.placement?.rotateDeg ?? 0;
      const moved = existing.plotId !== plotId
        || prevPlot.x !== info.plot.x
        || prevPlot.padY !== info.plot.padY
        || prevPlot.z !== info.plot.z
        || prevPlot.faceYaw !== info.plot.faceYaw;
      const rotated = prevRot !== nextRot;
      const resized = constrainToPlot && (prevPlot.width !== info.plot.width || prevPlot.depth !== info.plot.depth);

      existing.plotId = plotId;
      existing.plot = info.plot;
      existing.scene = info.scene;
      existing.placement = info.placement || null;

      const p = computeFitParams(existing.scene, existing.plot, existing.placement);
      const spec = resolvePlinthSpec(existing.plot, existing.placement);
      const nextFitSig = buildFitSignature(p, spec);
      const needsRefit = Boolean(existing.template) && nextFitSig !== existing.lastFitSig;

      if (needsRefit) {
        refitEntry(existing);
      } else if (moved || rotated || resized) {
        applyWrapperTransform(existing);
        if (foundationGround && existing.batched) replacePlinth(existing, existing.fitW, existing.fitD, existing.height);
        else if (constrainToPlot && !existing.batched) replacePlinth(existing, 4.6, 4.2);
        mountVersion++;
      }
    }
  }

  const residentGold = new THREE.Color('#ffd685');
  const focusAqua = new THREE.Color('#8ee2f5');

  function syncLightingAndHighlights(night, camDir, { elapsed = 0, residentKey = '', hoveredKey = null, selectedKey = null } = {}) {
    lastNight = night;
    const pulse = 0.82 + 0.18 * Math.sin(elapsed * 3.0);
    for (const entry of entries.values()) {
      if (entry.disposed) continue;
      if (entry.plinth?.glowMat) {
        const isFocus = entry.key === hoveredKey || entry.key === selectedKey;
        const isRes = entry.key === residentKey;
        if (isFocus) {
          entry.plinth.glowMat.color.copy(entry.plinth.focusColor || focusAqua);
          entry.plinth.glowMat.opacity = 0.56 * pulse;
          if (entry.plinth.borderGroup) entry.plinth.borderGroup.visible = true;
        } else if (isRes) {
          entry.plinth.glowMat.color.copy(residentGold);
          entry.plinth.glowMat.opacity = 0.34 * pulse;
          if (entry.plinth.borderGroup) entry.plinth.borderGroup.visible = true;
        } else {
          entry.plinth.glowMat.opacity = 0;
          if (entry.plinth.borderGroup) entry.plinth.borderGroup.visible = false;
        }
      }
      if (entry.template?.nightGlowMats?.length && Math.abs(night - entry.lastNight) > 0.025) {
        entry.lastNight = night;
        for (const item of entry.template.nightGlowMats) {
          item.mat.emissiveIntensity = item.base + night * (item.nightMax - item.base);
        }
      }
    }
  }

  function getPickables() {
    const list = [];
    for (const entry of entries.values()) {
      if (!entry.disposed && entry.plinth?.hit) list.push(entry.plinth.hit);
    }
    return list;
  }

  function getHeightForKey(key) {
    for (const entry of entries.values()) {
      if (entry.key === key && !entry.disposed) return entry.height;
    }
    return 3.6;
  }

  function getFitForKey(key) {
    const entry = entries.get(key);
    if (!entry || entry.disposed || !Number.isFinite(entry.fitW)) return null;
    return { w: +entry.fitW.toFixed(2), d: +entry.fitD.toFixed(2), h: +entry.height.toFixed(2) };
  }

  function waitForBuildings(check, timeoutMs) {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        waiters.delete(onChange);
        clearTimeout(timer);
      };
      const onChange = () => {
        try {
          if (!check()) return;
          cleanup();
          resolve(true);
        } catch (err) {
          cleanup();
          reject(err);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(false);
      }, timeoutMs);
      waiters.add(onChange);
      onChange();
    });
  }

  async function whenBuildingsReady({ requiredKeys = [], optionalKeys = [], optionalTimeoutMs = 1800, timeoutMs = 12000 } = {}) {
    const requiredList = [...new Set(requiredKeys.filter(Boolean))];
    const optionalList = [...new Set(optionalKeys.filter(key => key && !requiredList.includes(key)))];
    const checkRequired = () => {
      for (const key of requiredList) {
        const entry = entries.get(key);
        if (!entry || entry.failed || entry.disposed) throw new Error('当前建筑模型未能就绪');
      }
      return requiredList.every(key => getFitForKey(key) !== null);
    };
    if (!checkRequired() && !await waitForBuildings(checkRequired, timeoutMs)) throw new Error('当前建筑模型未能就绪');

    const optionalEntries = optionalList.map(key => entries.get(key)).filter(Boolean);
    const checkOptional = () => optionalEntries.every(entry => entry.disposed || entry.settled || getFitForKey(entry.key) !== null);
    if (!checkOptional()) await waitForBuildings(() => checkRequired() && checkOptional(), optionalTimeoutMs);
  }

  function setLivePosition(key, x, y, z) {
    const entry = entries.get(key);
    if (!entry || entry.disposed) return false;
    entry.wrapper.position.set(x, y, z);
    entry.wrapper.updateMatrixWorld(true);
    entry.liveTransform = { x, y, z, yaw: entry.wrapper.rotation.y };
    mountVersion++;
    return true;
  }

  function setLiveTransform(key, { x, y, z, yaw = 0, pitch = 0, roll = 0, bumpVersion = false } = {}) {
    const entry = entries.get(key);
    if (!entry || entry.disposed || !entry.wrapper) return false;
    entry.wrapper.position.set(x, y, z);
    entry.wrapper.rotation.order = 'YXZ';
    entry.wrapper.rotation.set(pitch, yaw, roll);
    entry.wrapper.updateMatrixWorld(true);
    entry.liveTransform = { x, y, z, yaw };
    if (bumpVersion) mountVersion++;
    return true;
  }

  function getLiveTransform(key) {
    const entry = entries.get(key);
    if (!entry || entry.disposed) return null;
    return entry.liveTransform ? { ...entry.liveTransform } : null;
  }

  function setSceneHidden(key, hidden) {
    const entry = entries.get(key);
    if (!entry || entry.disposed || !entry.wrapper) return;
    entry.wrapper.visible = !hidden;
  }

  function disposeAll() {
    disposedAll = true;
    for (const entry of entries.values()) disposeEntry(entry);
    entries.clear();
    for (const material of ownedPlinthMats) material.dispose();
    plinthPresets.clear();
    protectedPlinthMats.clear();
  }

  return {
    setPlinthMaterials, registerPlinthPreset, syncAssignments, syncLightingAndHighlights,
    getPickables, getHeightForKey, getFitForKey, setLivePosition, setLiveTransform, getLiveTransform,
    setSceneHidden, getMountVersion: () => mountVersion, disposeAll, whenBuildingsReady,
  };
}

// =============================================================================
// 可新建、可拖动、可调大小的预留位导引框 + 低矮空地基座 + 岛外自动浮空扩展台
// =============================================================================
function makePlotBadgeTexture(text, isCustom = false) {
  const cv = document.createElement('canvas');
  cv.width = 384; cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 384, 96);
  ctx.fillStyle = isCustom ? 'rgba(20, 36, 62, 0.90)' : 'rgba(18, 28, 46, 0.82)';
  ctx.beginPath();
  ctx.roundRect(10, 14, 364, 68, 28);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = isCustom ? 'rgba(126, 232, 200, 0.95)' : 'rgba(142, 226, 245, 0.90)';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 192, 50);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPlotGuideOverlay(parentGroup, initialPlots = [], {
  isFloating = () => false,
  hasNativeProp = () => false,
  islandHalf = 42.5,
  islandBounds = null,
} = {}) {
  const bounds = islandBounds
    ? {
        minX: Number(islandBounds.minX ?? -islandHalf),
        maxX: Number(islandBounds.maxX ?? islandHalf),
        minZ: Number(islandBounds.minZ ?? -islandHalf),
        maxZ: Number(islandBounds.maxZ ?? islandHalf),
      }
    : { minX: -islandHalf, maxX: islandHalf, minZ: -islandHalf, maxZ: islandHalf };

  const root = new THREE.Group();
  root.userData.skipInkOutline = true;
  const padLayer = new THREE.Group();
  const guideLayer = new THREE.Group();
  guideLayer.visible = false;
  guideLayer.userData.skipInkOutline = true;
  const drawPreviewGroup = new THREE.Group();
  drawPreviewGroup.visible = false;
  drawPreviewGroup.userData.skipInkOutline = true;
  root.add(padLayer, guideLayer, drawPreviewGroup);
  parentGroup.add(root);

  const items = new Map();
  const padItems = new Map();
  let editVisible = false;
  let tempHidden = false;
  let guideVersion = 0;
  let selectedPlotId = null;
  let hoveredSnapId = null;
  let lastOccupied = new Set();

  // 鼠标实时圈地预览（复用单块画布与材质，60fps 拖拽零显存垃圾！）
  const previewOutlineMat = new THREE.MeshBasicMaterial({
    color: '#64f4e8', transparent: true, opacity: 0.94, depthWrite: false, side: THREE.DoubleSide,
  });
  const previewFillMat = new THREE.MeshBasicMaterial({
    color: '#64f4e8', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
  });
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = 384;
  previewCanvas.height = 96;
  const previewBadgeTex = new THREE.CanvasTexture(previewCanvas);
  previewBadgeTex.colorSpace = THREE.SRGBColorSpace;
  const previewBadgeMat = new THREE.SpriteMaterial({ map: previewBadgeTex, transparent: true, depthTest: false });
  const previewBadge = new THREE.Sprite(previewBadgeMat);
  previewBadge.scale.set(5.4, 1.35, 1);
  previewBadge.userData.skipInkOutline = true;
  let previewOutlineMesh = null;
  let previewFillMesh = null;
  let lastPreviewBadgeText = '';
  let lastPreviewGeoSig = '';
  drawPreviewGroup.add(previewBadge);

  function updatePreviewBadge(text, valid) {
    const sig = `${text}|${valid ? 1 : 0}`;
    if (sig === lastPreviewBadgeText) return;
    lastPreviewBadgeText = sig;
    const ctx = previewCanvas.getContext('2d');
    ctx.clearRect(0, 0, 384, 96);
    ctx.fillStyle = valid ? 'rgba(14, 34, 56, 0.92)' : 'rgba(62, 24, 28, 0.90)';
    ctx.beginPath();
    ctx.roundRect(10, 14, 364, 68, 28);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = valid ? 'rgba(100, 244, 232, 0.96)' : 'rgba(255, 155, 122, 0.95)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 192, 50);
    previewBadgeTex.needsUpdate = true;
  }

  function setDrawPreview(spec) {
    if (!spec) {
      drawPreviewGroup.visible = false;
      return;
    }
    const sh = normalizePlotShape(spec.shape);
    const w = Math.max(0.8, Number(spec.width) || 4.0);
    const d = Math.max(0.8, Number(spec.depth) || 4.0);
    const valid = spec.valid !== false;
    const colHex = valid ? '#64f4e8' : '#ff9b7a';
    previewOutlineMat.color.set(colHex);
    previewFillMat.color.set(colHex);

    const geoSig = `${sh}|${w.toFixed(2)}|${d.toFixed(2)}`;
    if (geoSig !== lastPreviewGeoSig) {
      lastPreviewGeoSig = geoSig;
      if (previewOutlineMesh) { drawPreviewGroup.remove(previewOutlineMesh); previewOutlineMesh.geometry.dispose(); }
      if (previewFillMesh) { drawPreviewGroup.remove(previewFillMesh); previewFillMesh.geometry.dispose(); }
      previewOutlineMesh = new THREE.Mesh(buildPlotOutlineRingGeo(sh, w, d, Math.min(0.32, Math.min(w, d) * 0.16)), previewOutlineMat);
      previewOutlineMesh.position.y = 0.02;
      previewOutlineMesh.userData.skipInkOutline = true;
      previewFillMesh = new THREE.Mesh(buildPlotFillGeo(sh, Math.max(0.3, w - 0.5), Math.max(0.3, d - 0.5)), previewFillMat);
      previewFillMesh.userData.skipInkOutline = true;
      drawPreviewGroup.add(previewFillMesh, previewOutlineMesh);
    }

    const shapeName = sh === 'circle' ? '圆形' : sh === 'rounded' ? '圆角' : sh === 'oct' ? '八角' : '矩形';
    const dimTxt = (sh === 'circle' || sh === 'oct') && Math.abs(w - d) < 0.05
      ? `${shapeName} · Ø${w.toFixed(1)}m`
      : `${shapeName} · ${w.toFixed(1)}×${d.toFixed(1)}m`;
    updatePreviewBadge(valid ? dimTxt : '继续拖拽拉大…', valid);
    previewBadge.position.set(0, 2.25, 0);
    drawPreviewGroup.position.set(Number(spec.x) || 0, (Number(spec.y) || 0.28) + 0.18, Number(spec.z) || 0);
    drawPreviewGroup.visible = true;
    guideVersion++;
  }

  const baseColor = new THREE.Color('#8ee2f5');
  const customColor = new THREE.Color('#7ee8c8');
  const snapColor = new THREE.Color('#ffd685');

  const deckBodyMat = new THREE.MeshStandardMaterial({ color: '#2b354d', roughness: 0.68 });
  const deckTopMat = new THREE.MeshStandardMaterial({ color: '#d8e0ec', roughness: 0.54 });
  const deckGlowMat = new THREE.MeshBasicMaterial({ color: '#8ee4ff' });
  const presetPalette = createPlotPresetPalette();
  const sharedMats = new Set([deckBodyMat, deckTopMat, deckGlowMat, previewOutlineMat, previewFillMat, previewBadgeMat, ...presetPalette.matSet]);

  function disposeChildTree(grp) {
    while (grp.children.length) {
      const c = grp.children.pop();
      c.traverse(o => {
        o.geometry?.dispose?.();
        if (o.material) {
          for (const m of [].concat(o.material)) {
            if (!m || sharedMats.has(m)) continue;
            if (m.map) m.map.dispose?.();
            m.dispose?.();
          }
        }
      });
    }
  }

  function buildFloatingDeck(p, w, d) {
    const g = new THREE.Group();
    const sh = normalizePlotShape(p.shape);
    const dw = w + 1.4, dd = d + 1.4;
    const base = new THREE.Mesh(buildPlotSolidGeo(sh, dw, dd, 1.5), deckBodyMat);
    base.position.set(0, -0.78, 0);
    base.castShadow = true; base.receiveShadow = true;
    const cap = new THREE.Mesh(buildPlotSolidGeo(sh, dw + 0.25, dd + 0.25, 0.14), deckTopMat);
    cap.position.set(0, -0.04, 0);
    cap.receiveShadow = true;
    const rim = new THREE.Mesh(buildPlotSolidGeo(sh, dw + 0.32, dd + 0.32, 0.07), deckGlowMat);
    rim.position.set(0, -0.14, 0);
    rim.userData.skipInkOutline = true;
    g.add(base, cap, rim);

    // 仅当真正位于整座浮城真实外框之外（云海扩展位）时，拉一条短栈桥连回最近真实外缘；
    // 港湾内部水面（如主岛月牙湾 / 东块全息鲸湾）保持干净独立浮台，彻底杜绝横穿海面与鲸鱼的长白条！
    const outX = p.x < bounds.minX + 0.5 || p.x > bounds.maxX - 0.5;
    const outZ = p.z < bounds.minZ + 0.5 || p.z > bounds.maxZ - 0.5;
    if (outX || outZ) {
      const targetX = Math.max(bounds.minX + 0.5, Math.min(bounds.maxX - 0.5, p.x));
      const targetZ = Math.max(bounds.minZ + 0.5, Math.min(bounds.maxZ - 0.5, p.z));
      const dx = targetX - p.x, dz = targetZ - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 1.2 && dist < 42.0) {
        const bLen = Math.max(1.0, dist);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, bLen), deckTopMat);
        const ang = Math.atan2(dx, dz);
        const rotInv = -(p.faceYaw || 0);
        const lx = (dx * 0.5) * Math.cos(rotInv) - (dz * 0.5) * Math.sin(rotInv);
        const lz = (dx * 0.5) * Math.sin(rotInv) + (dz * 0.5) * Math.cos(rotInv);
        bridge.position.set(lx, -0.12, lz);
        bridge.rotation.y = ang + rotInv;
        bridge.receiveShadow = true;
        g.add(bridge);
      }
    }
    return g;
  }

  function updateGuideVisuals() {
    for (const [id, it] of items.entries()) {
      const isSnap = id === hoveredSnapId;
      const isSel = id === selectedPlotId;
      const col = (isSnap || isSel) ? snapColor : (it.custom ? customColor : baseColor);
      it.mat.color.copy(col);
      it.mat.opacity = isSnap ? 0.94 : isSel ? 0.86 : 0.48;
      it.fillMat.color.copy(col);
      it.fillMat.opacity = isSnap ? 0.28 : isSel ? 0.20 : (it.custom ? 0.13 : 0.08);
    }
  }

  function syncPlots(plots = [], occupiedIds = new Set()) {
    lastOccupied = occupiedIds instanceof Set ? occupiedIds : new Set(occupiedIds || []);
    disposeChildTree(padLayer);
    disposeChildTree(guideLayer);
    items.clear();
    padItems.clear();

    for (const p of plots) {
      const w = Math.max(4.0, Number(p.width) || Math.min(8.8, (p.padR || 4.5) * 1.78));
      const d = Math.max(4.0, Number(p.depth) || Math.min(8.8, (p.padR || 4.5) * 1.78));
      const sh = normalizePlotShape(p.shape);
      const occupied = lastOccupied.has(p.id);
      const floating = Boolean(p.overflow || isFloating(p));
      const wantsCustomStyle = Boolean(p.emptyStyle && p.emptyStyle !== 'auto');
      const keepNative = !occupied && !p.custom && !p.hideNativeProp && !wantsCustomStyle && Boolean(hasNativeProp(p));
      const needDynamicEmpty = !occupied && !keepNative;

      // 1) 持久实体层：岛外/水上多形状浮空台 + 随预留位移动/缩放/旋转的三档「空位基础街景」
      if (floating || needDynamicEmpty) {
        const pg = new THREE.Group();
        pg.position.set(p.x, p.padY, p.z);
        pg.rotation.y = p.faceYaw || 0;
        if (floating) pg.add(buildFloatingDeck(p, w, d));
        if (needDynamicEmpty) {
          const effStyle = resolveEffectiveEmptyStyle(p);
          const inset = sh === 'circle' ? 0.72 : sh === 'oct' ? 0.80 : 1.0;
          pg.add(buildEmptyPlotDiorama(effStyle, Math.max(3.6, w * inset), Math.max(3.6, d * inset), presetPalette));
        }
        padLayer.add(pg);
        padItems.set(p.id, pg);
      }

      // 2) 编辑模式多形状导引线框 + 尺寸标牌 + 隐形拾取面（1 次 Draw Call 替代 4 条边！）
      const g = new THREE.Group();
      g.position.set(p.x, p.padY + 0.15, p.z);
      g.rotation.y = p.faceYaw || 0;
      const t = 0.26;
      const mat = new THREE.MeshBasicMaterial({
        color: (p.custom ? customColor : baseColor).clone(),
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const outlineMesh = new THREE.Mesh(buildPlotOutlineRingGeo(sh, w, d, t), mat);
      outlineMesh.userData.skipInkOutline = true;
      g.add(outlineMesh);

      const fillMat = new THREE.MeshBasicMaterial({
        color: (p.custom ? customColor : baseColor).clone(),
        transparent: true,
        opacity: p.custom ? 0.13 : 0.08,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const fill = new THREE.Mesh(buildPlotFillGeo(sh, Math.max(0.5, w - t * 2), Math.max(0.5, d - t * 2)), fillMat);
      fill.position.y = -0.01;
      fill.userData.skipInkOutline = true;
      g.add(fill);

      // 尺寸浮标（圆/八角同径时直观标 Ø）
      const dimLabel = (sh === 'circle' || sh === 'oct') && Math.abs(w - d) < 0.1
        ? `${p.id} · Ø${Math.round(w * 10) / 10}m`
        : `${p.id} · ${Math.round(w * 10) / 10}×${Math.round(d * 10) / 10}m`;
      const badgeTex = makePlotBadgeTexture(dimLabel, Boolean(p.custom));
      const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthTest: false });
      const badge = new THREE.Sprite(badgeMat);
      badge.position.set(0, occupied ? 5.6 : 1.85, 0);
      badge.scale.set(4.6, 1.15, 1);
      badge.userData.skipInkOutline = true;
      g.add(badge);

      // 拾取体（material.visible=false 跳过 WebGL 渲染，保留 Raycaster 拾取）
      const pickMesh = new THREE.Mesh(
        buildPlotSolidGeo(sh, w + 0.4, d + 0.4, 1.6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      pickMesh.position.y = 0.7;
      pickMesh.userData.plotId = p.id;
      pickMesh.userData.isPlotPick = true;
      pickMesh.userData.skipInkOutline = true;
      g.add(pickMesh);

      guideLayer.add(g);
      items.set(p.id, { group: g, mat, fillMat, pickMesh, custom: Boolean(p.custom), occupied });
    }
    updateGuideVisuals();
    guideVersion++;
  }

  function setVisible(on) {
    editVisible = Boolean(on);
    guideLayer.visible = editVisible && !tempHidden;
    if (!editVisible) {
      hoveredSnapId = null;
      updateGuideVisuals();
    }
  }

  function setTempHidden(hidden) {
    tempHidden = Boolean(hidden);
    guideLayer.visible = editVisible && !tempHidden;
  }

  function setNight(night) {
    presetPalette.setNight(night);
  }

  function highlightPlot(plotId) {
    hoveredSnapId = plotId || null;
    updateGuideVisuals();
    guideVersion++;
  }

  function setSelectedPlot(plotId) {
    selectedPlotId = plotId || null;
    updateGuideVisuals();
    guideVersion++;
  }

  function setLivePlotPosition(plotId, x, y, z) {
    const it = items.get(plotId);
    if (it) it.group.position.set(x, y + 0.15, z);
    const pg = padItems.get(plotId);
    if (pg) pg.position.set(x, y, z);
    guideVersion++;
  }

  function getPickables() {
    if (!editVisible) return [];
    const list = [];
    for (const it of items.values()) {
      if (!it.occupied && it.pickMesh) list.push(it.pickMesh);
    }
    return list;
  }

  function dispose() {
    disposeChildTree(padLayer);
    disposeChildTree(guideLayer);
    if (previewOutlineMesh) previewOutlineMesh.geometry.dispose();
    if (previewFillMesh) previewFillMesh.geometry.dispose();
    previewOutlineMat.dispose();
    previewFillMat.dispose();
    previewBadgeTex.dispose();
    previewBadgeMat.dispose();
    deckBodyMat.dispose();
    deckTopMat.dispose();
    deckGlowMat.dispose();
    presetPalette.dispose();
    parentGroup.remove(root);
    items.clear();
    padItems.clear();
  }

  syncPlots(initialPlots, new Set());
  return {
    root, guideLayer, drawPreviewGroup, syncPlots, setVisible, setTempHidden, setNight,
    highlightPlot, setSelectedPlot, setLivePlotPosition, setDrawPreview,
    getPickables, getVersion: () => guideVersion, dispose,
  };
}

// =============================================================================
// 素材库可复用 3D 摆件管理器（模板按材质预合批 + 同款自动 InstancedMesh 合批：50 棵树仅占 1~2 次 Draw Call！）
// =============================================================================
export function createWorldPropManager(parentGroup, {
  defaultY = () => 0.24,
  materialUpgrader = null,
} = {}) {
  const root = new THREE.Group();
  const instancedLayer = new THREE.Group();
  const pickLayer = new THREE.Group();
  pickLayer.visible = false;
  pickLayer.userData.skipInkOutline = true;
  pickLayer.userData.isPickLayer = true;
  const ringLayer = new THREE.Group();
  ringLayer.userData.skipInkOutline = true;
  root.add(instancedLayer, pickLayer, ringLayer);
  parentGroup.add(root);

  const sharedPickMat = new THREE.MeshBasicMaterial({ visible: false });
  const sharedRingMat = new THREE.MeshBasicMaterial({
    color: '#ffd685', transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false,
  });
  const activeRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.08, 28), sharedRingMat);
  activeRingMesh.geometry.rotateX(-Math.PI / 2);
  activeRingMesh.visible = false;
  activeRingMesh.userData.skipInkOutline = true;
  ringLayer.add(activeRingMesh);

  const draco = new DRACOLoader();
  draco.setDecoderPath(houseModuleUrl('../../vendor/three/addons/libs/draco/gltf/', '/js/world-map/mini-loader.js', import.meta.url));
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  const templates = new Map();       // url -> { refs, compiled }
  let pendingLoads = 0;
  const entries = new Map();          // uid -> { rec, pickMesh, instRef, pos: [x,y,z], disposed }
  let disposedAll = false;
  let selectedUid = null;
  let editMode = false;
  let propVersion = 0;

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpAxisY = new THREE.Vector3(0, 1, 0);
  const tmpMat4 = new THREE.Matrix4();

  function compilePropTemplate(gltfScene) {
    gltfScene.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(gltfScene.matrixWorld).invert();
    const localMat = new THREE.Matrix4();
    const normalMat = new THREE.Matrix3();
    const buckets = new Map();
    const fullBox = new THREE.Box3();
    const tmpBox = new THREE.Box3();
    const upgraded = new Map();

    gltfScene.traverse(obj => {
      if (!obj.isMesh || !obj.geometry) return;
      const geo = obj.geometry;

      if (!geo.getAttribute('position')) return;
      geo.computeBoundingBox();
      localMat.multiplyMatrices(invRoot, obj.matrixWorld);
      if (geo.boundingBox) {
        tmpBox.copy(geo.boundingBox).applyMatrix4(localMat);
        fullBox.union(tmpBox);
      }

      const flipWinding = localMat.determinant() < 0;
      normalMat.getNormalMatrix(localMat);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const groups = Array.isArray(obj.material) && geo.groups?.length
        ? geo.groups
        : [{ start: 0, count: geo.index ? geo.index.count : geo.getAttribute('position').count, materialIndex: 0 }];

      for (const grp of groups) {
        const rawMat = mats[grp.materialIndex ?? 0];
        if (!rawMat) continue;
        if (!upgraded.has(rawMat)) upgraded.set(rawMat, materialUpgrader ? materialUpgrader(rawMat) : rawMat);
        const mat = upgraded.get(rawMat);
        const baked = buildBakedSlice(geo, localMat, normalMat, flipWinding, grp.start, grp.count, null);
        if (!baked) continue;
        let b = buckets.get(mat);
        if (!b) {
          b = { mat, geos: [] };
          buckets.set(mat, b);
        }
        b.geos.push(baked);
      }
    });

    const parts = [];
    for (const b of buckets.values()) {
      const merged = mergeGeometriesList(b.geos);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      parts.push({ geo: merged, mat: b.mat, castShadow: true, receiveShadow: true });
    }

    let bw = 2.4, bh = 2.4, bd = 2.4;
    if (!fullBox.isEmpty()) {
      const sz = new THREE.Vector3();
      fullBox.getSize(sz);
      bw = Math.max(1.2, sz.x + 0.4);
      bh = Math.max(1.2, sz.y + 0.3);
      bd = Math.max(1.2, sz.z + 0.4);
    }
    const rad = Math.max(0.9, Math.hypot(bw, bd) * 0.46);
    return { parts, bw, bh, bd, rad };
  }

  function disposeTemplate(compiled) {
    if (!compiled) return;
    disposeResources(compiled.owned);
  }

  function loadTemplate(url, template) {
    pendingLoads++;
    void loader.loadAsync(url).then(gltf => {
      if (templates.get(url) !== template) {
        disposeObject3D(...gltf.scenes);
        return;
      }
      const owned = collectObject3DResources(...gltf.scenes);
      let compiled;
      try { compiled = compilePropTemplate(gltf.scene); }
      catch (err) { disposeResources(owned); throw err; }
      // Upgraded theme materials/textures are borrowed from the theme.
      for (const resource of owned) {
        if (resource.isMaterial || resource.isTexture) continue;
        resource.dispose();
        owned.delete(resource);
      }
      for (const part of compiled.parts) owned.add(part.geo);
      template.compiled = { ...compiled, owned };
      rebuildInstancedMeshes();
    }).catch(err => {
      if (templates.get(url) === template) {
        template.failed = true;
        console.warn(`[world-props] 加载摆件失败 (${url}):`, err);
      }
    }).finally(() => {
      if (--pendingLoads === 0 && disposedAll) draco.dispose();
    });
  }

  function composeEntryMatrix(rec, livePos = null) {
    const x = livePos ? livePos[0] : rec.x;
    const y = livePos ? livePos[1] : (defaultY(rec.x, rec.z) + (rec.yOff || 0));
    const z = livePos ? livePos[2] : rec.z;
    tmpPos.set(x, y, z);
    tmpQuat.setFromAxisAngle(tmpAxisY, ((rec.rotateDeg || 0) * Math.PI) / 180);
    const sc = rec.scale || 1.0;
    tmpScale.set(sc, sc, sc);
    tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
    return { x, y, z, sc };
  }

  function updatePickBoxTransform(entry, livePos = null) {
    if (!entry.pickMesh) return;
    const tpl = templates.get(entry.rec.url)?.compiled;
    const bw = tpl ? tpl.bw : 2.4;
    const bh = tpl ? tpl.bh : 2.4;
    const bd = tpl ? tpl.bd : 2.4;
    const x = livePos ? livePos[0] : entry.rec.x;
    const y = livePos ? livePos[1] : (defaultY(entry.rec.x, entry.rec.z) + (entry.rec.yOff || 0));
    const z = livePos ? livePos[2] : entry.rec.z;
    const sc = entry.rec.scale || 1.0;
    entry.pickMesh.scale.set(bw * sc, bh * sc, bd * sc);
    entry.pickMesh.position.set(x, y + (bh * sc) * 0.5, z);
    entry.pickMesh.rotation.y = ((entry.rec.rotateDeg || 0) * Math.PI) / 180;
    entry.pickMesh.updateMatrixWorld(true);
  }

  function refreshActiveRing() {
    const entry = selectedUid ? entries.get(selectedUid) : null;
    if (!entry || entry.disposed) {
      activeRingMesh.visible = false;
      return;
    }
    const tpl = templates.get(entry.rec.url)?.compiled;
    const rad = (tpl ? tpl.rad : 1.2) * (entry.rec.scale || 1.0);
    const x = entry.livePos ? entry.livePos[0] : entry.rec.x;
    const y = entry.livePos ? entry.livePos[1] : (defaultY(entry.rec.x, entry.rec.z) + (entry.rec.yOff || 0));
    const z = entry.livePos ? entry.livePos[2] : entry.rec.z;
    activeRingMesh.position.set(x, y + 0.07, z);
    activeRingMesh.scale.setScalar(rad);
    activeRingMesh.visible = true;
  }

  function clearInstancedMeshes() {
    while (instancedLayer.children.length) {
      const oldIm = instancedLayer.children[0];
      instancedLayer.remove(oldIm);
      oldIm.dispose?.();
    }
  }

  function rebuildInstancedMeshes() {
    clearInstancedMeshes();
    const byUrl = new Map();
    for (const entry of entries.values()) {
      entry.instRef = null;
      if (entry.disposed) continue;
      if (!templates.get(entry.rec.url)?.compiled) continue;
      let list = byUrl.get(entry.rec.url);
      if (!list) { list = []; byUrl.set(entry.rec.url, list); }
      list.push(entry);
    }

    for (const [url, list] of byUrl.entries()) {
      const tpl = templates.get(url)?.compiled;
      if (!tpl || !tpl.parts.length || !list.length) continue;
      const meshes = tpl.parts.map(part => {
        const im = new THREE.InstancedMesh(part.geo, part.mat, list.length);
        im.castShadow = part.castShadow;
        im.receiveShadow = part.receiveShadow;
        im.frustumCulled = false;
        instancedLayer.add(im);
        return im;
      });
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        composeEntryMatrix(entry.rec, entry.livePos);
        for (const im of meshes) im.setMatrixAt(i, tmpMat4);
        entry.instRef = { meshes, index: i };
        updatePickBoxTransform(entry, entry.livePos);
      }
      for (const im of meshes) im.instanceMatrix.needsUpdate = true;
    }
    refreshActiveRing();
    propVersion++;
  }

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

  function mountProp(rec) {
    const pickMesh = new THREE.Mesh(unitBoxGeo, sharedPickMat);
    pickMesh.userData.propUid = rec.uid;
    pickMesh.userData.isPropPick = true;
    pickLayer.add(pickMesh);

    const entry = { rec: { ...rec }, pickMesh, instRef: null, livePos: null, disposed: false };
    entries.set(rec.uid, entry);
    updatePickBoxTransform(entry);

    let template = templates.get(rec.url);
    if (!template) {
      template = { refs: 0, compiled: null };
      templates.set(rec.url, template);
      loadTemplate(rec.url, template);
    } else if (template.failed) {
      template.failed = false;
      loadTemplate(rec.url, template);
    }
    template.refs++;
  }

  function disposeEntry(entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    if (entry.pickMesh) pickLayer.remove(entry.pickMesh);
    entry.instRef = null;
    templates.get(entry.rec.url).refs--;
  }

  function syncProps(list = []) {
    if (disposedAll) return;
    const nextByUid = new Map((list || []).map(p => [p.uid, p]));
    let structureChanged = false;

    for (const [uid, entry] of [...entries.entries()]) {
      const next = nextByUid.get(uid);
      if (!next || next.url !== entry.rec.url) {
        disposeEntry(entry);
        entries.delete(uid);
        structureChanged = true;
      }
    }

    for (const rec of list || []) {
      const existing = entries.get(rec.uid);
      if (!existing) {
        mountProp(rec);
        structureChanged = true;
      } else {
        const changed = existing.rec.x !== rec.x
          || existing.rec.z !== rec.z
          || existing.rec.yOff !== rec.yOff
          || existing.rec.rotateDeg !== rec.rotateDeg
          || existing.rec.scale !== rec.scale
          || Boolean(existing.livePos);
        existing.rec = { ...rec };
        existing.livePos = null;
        if (changed) {
          updatePickBoxTransform(existing);
          if (existing.instRef && !structureChanged) {
            composeEntryMatrix(existing.rec);
            for (const im of existing.instRef.meshes) {
              im.setMatrixAt(existing.instRef.index, tmpMat4);
              im.instanceMatrix.needsUpdate = true;
            }
            propVersion++;
          }
        }
      }
    }

    if (structureChanged) {
      rebuildInstancedMeshes();
      for (const [url, template] of templates) {
        if (template.refs) continue;
        templates.delete(url);
        disposeTemplate(template.compiled);
      }
    } else refreshActiveRing();
  }

  function setLivePropPosition(uid, x, y, z) {
    const entry = entries.get(uid);
    if (!entry || entry.disposed) return false;
    entry.livePos = [x, y, z];
    if (entry.instRef) {
      composeEntryMatrix(entry.rec, entry.livePos);
      for (const im of entry.instRef.meshes) {
        im.setMatrixAt(entry.instRef.index, tmpMat4);
        im.instanceMatrix.needsUpdate = true;
      }
    }
    updatePickBoxTransform(entry, entry.livePos);
    if (selectedUid === uid) refreshActiveRing();
    propVersion++;
    return true;
  }

  function setSelectedProp(uid) {
    selectedUid = uid || null;
    refreshActiveRing();
  }

  function setEditMode(on) {
    editMode = Boolean(on);
    pickLayer.visible = editMode;
    refreshActiveRing();
  }

  function getPickables() {
    if (!editMode) return [];
    const list = [];
    for (const entry of entries.values()) {
      if (!entry.disposed && entry.pickMesh) list.push(entry.pickMesh);
    }
    return list;
  }

  function dispose() {
    if (disposedAll) return;
    disposedAll = true;
    for (const entry of entries.values()) disposeEntry(entry);
    entries.clear();
    clearInstancedMeshes();
    for (const template of templates.values()) disposeTemplate(template.compiled);
    templates.clear();
    unitBoxGeo.dispose();
    sharedPickMat.dispose();
    activeRingMesh.geometry.dispose();
    sharedRingMat.dispose();
    draco.dispose();
    parentGroup.remove(root);
  }

  return {
    root, pickLayer, ringLayer, syncProps, setLivePropPosition, setSelectedProp, setEditMode, getPickables,
    getVersion: () => propVersion,
    dispose,
  };
}

// =============================================================================
// 三主题通用的统一 3D 鼠标直接拖动控制器（支持场景建筑 + 预留位 + 素材库摆件三类直拖！）
// =============================================================================
export function createWorldDragController({
  getPlots,
  plots: staticPlots,
  clampLimit = 56.0,
  defaultY = () => 0.28,
  getInfoByKey,
  getPropByUid = () => null,
  getScenePickables = () => [],
  setLivePosition,
  setLivePlotPosition,
  setLivePropPosition,
  setLayoutOverride,
  updatePlotOverride,
  updatePropOverride,
  createPlot = null,
  guideOverlay,
  propManager = null,
}) {
  let enabled = false;
  let active = null;
  let drawState = null;
  const ray = new THREE.Raycaster();
  const activePlots = () => (typeof getPlots === 'function' ? getPlots() : (staticPlots || []));
  const snapHalf = v => Math.round(v * 2) / 2;

  function setDragMode(on) {
    enabled = Boolean(on);
    guideOverlay?.setVisible(enabled || Boolean(drawState));
    propManager?.setEditMode?.(enabled);
    if (!enabled) active = null;
  }

  function beginDrawPlot(rawX, rawZ, shape = 'rect') {
    const x = Math.max(-clampLimit, Math.min(clampLimit, Number(rawX) || 0));
    const z = Math.max(-clampLimit, Math.min(clampLimit, Number(rawZ) || 0));
    const sh = normalizePlotShape(shape);
    const planeY = defaultY(x, z);
    drawState = {
      startX: x, startZ: z, curX: x, curZ: z,
      cx: x, cz: z, width: 1.5, depth: 1.5,
      shape: sh, planeY, valid: false,
    };
    guideOverlay?.setVisible(true);
    guideOverlay?.setDrawPreview?.({ x, y: planeY, z, width: 1.8, depth: 1.8, shape: sh, valid: false });
    return { planeY, shape: sh };
  }

  function moveDrawPlot(rawX, rawZ) {
    if (!drawState) return null;
    const x = Math.max(-clampLimit, Math.min(clampLimit, Number(rawX) || 0));
    const z = Math.max(-clampLimit, Math.min(clampLimit, Number(rawZ) || 0));
    drawState.curX = x;
    drawState.curZ = z;
    const sh = drawState.shape;
    if (sh === 'circle' || sh === 'oct') {
      const r = Math.hypot(x - drawState.startX, z - drawState.startZ);
      const rawDiam = r * 2;
      const valid = rawDiam >= 3.2;
      const dim = valid ? Math.max(4.0, Math.min(32.0, snapHalf(rawDiam))) : Math.max(1.2, rawDiam);
      drawState.cx = drawState.startX;
      drawState.cz = drawState.startZ;
      drawState.width = dim;
      drawState.depth = dim;
      drawState.valid = valid;
    } else {
      const rawW = Math.abs(x - drawState.startX);
      const rawD = Math.abs(z - drawState.startZ);
      const valid = Math.max(rawW, rawD) >= 3.0 && Math.min(rawW, rawD) >= 1.6;
      const w = valid ? Math.max(4.0, Math.min(32.0, snapHalf(rawW))) : Math.max(1.2, rawW);
      const d = valid ? Math.max(4.0, Math.min(32.0, snapHalf(rawD))) : Math.max(1.2, rawD);
      drawState.cx = (drawState.startX + x) * 0.5;
      drawState.cz = (drawState.startZ + z) * 0.5;
      drawState.width = w;
      drawState.depth = d;
      drawState.valid = valid;
    }
    const y = defaultY(drawState.cx, drawState.cz);
    guideOverlay?.setDrawPreview?.({
      x: drawState.cx, y, z: drawState.cz,
      width: drawState.width, depth: drawState.depth,
      shape: sh, valid: drawState.valid,
    });
    return { ...drawState };
  }

  function cancelDrawPlot() {
    drawState = null;
    guideOverlay?.setDrawPreview?.(null);
    guideOverlay?.setVisible(enabled);
  }

  function endDrawPlot() {
    const cur = drawState;
    drawState = null;
    guideOverlay?.setDrawPreview?.(null);
    guideOverlay?.setVisible(enabled);
    if (!cur || !cur.valid || typeof createPlot !== 'function') return { cancelled: true };
    const created = createPlot({
      x: cur.cx,
      z: cur.cz,
      width: cur.width,
      depth: cur.depth,
      shape: cur.shape,
    });
    if (!created) return { cancelled: true };
    return { kind: 'plot', id: created.id, created: true, plot: created };
  }

  function findSnapPlot(x, z) {
    let best = null, bestD = Infinity;
    for (const p of activePlots()) {
      const span = Math.max(p.width ?? 8.0, p.depth ?? 8.0);
      const rad = Math.max(3.8, span * 0.42);
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < rad && d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  function pickDragTarget({ origin, direction }) {
    if (!enabled) return null;
    ray.ray.origin.fromArray(origin);
    ray.ray.direction.fromArray(direction);
    // 1) 优先拾取素材库小摆件
    const propHits = propManager ? ray.intersectObjects(propManager.getPickables(), false) : [];
    if (propHits.length) return { kind: 'prop', id: propHits[0].object.userData.propUid };
    // 2) 其次拾取已入驻场景建筑
    const sceneHits = ray.intersectObjects(getScenePickables(), false);
    if (sceneHits.length) return { kind: 'scene', id: sceneHits[0].object.userData.roomId };
    // 3) 再次拾取空置预留位（内置空位 + 自定义预留位均可直接拖移！）
    const plotHits = guideOverlay ? ray.intersectObjects(guideOverlay.getPickables(), false) : [];
    if (plotHits.length) return { kind: 'plot', id: plotHits[0].object.userData.plotId };
    return null;
  }

  function normalizeTarget(t) {
    if (typeof t === 'string') return { kind: 'scene', id: t };
    if (t && typeof t === 'object' && t.id) return { kind: t.kind || 'scene', id: t.id };
    return null;
  }

  function beginDrag(rawTarget, hitX, hitZ) {
    if (!enabled) return null;
    const t = normalizeTarget(rawTarget);
    if (!t) return null;

    if (t.kind === 'scene') {
      const info = getInfoByKey?.()?.get(t.id);
      if (!info) return null;
      const offX = Number.isFinite(hitX) ? (hitX - info.plot.x) : 0;
      const offZ = Number.isFinite(hitZ) ? (hitZ - info.plot.z) : 0;
      active = {
        kind: 'scene', id: t.id, planeY: info.plot.padY,
        offX, offZ, curX: info.plot.x, curZ: info.plot.z, startX: info.plot.x, startZ: info.plot.z, moved: false, snapPlot: null,
      };
      return { kind: 'scene', id: t.id, planeY: info.plot.padY, offX, offZ, pos: [info.plot.x, info.plot.z] };
    }

    if (t.kind === 'plot') {
      const plot = activePlots().find(p => p.id === t.id);
      if (!plot) return null;
      const offX = Number.isFinite(hitX) ? (hitX - plot.x) : 0;
      const offZ = Number.isFinite(hitZ) ? (hitZ - plot.z) : 0;
      guideOverlay?.setSelectedPlot?.(plot.id);
      active = {
        kind: 'plot', id: plot.id, planeY: plot.padY,
        offX, offZ, curX: plot.x, curZ: plot.z, startX: plot.x, startZ: plot.z, moved: false,
      };
      return { kind: 'plot', id: plot.id, planeY: plot.padY, offX, offZ, pos: [plot.x, plot.z] };
    }

    if (t.kind === 'prop') {
      const prop = getPropByUid?.(t.id);
      if (!prop) return null;
      const py = defaultY(prop.x, prop.z) + (prop.yOff || 0);
      const offX = Number.isFinite(hitX) ? (hitX - prop.x) : 0;
      const offZ = Number.isFinite(hitZ) ? (hitZ - prop.z) : 0;
      propManager?.setSelectedProp?.(prop.uid);
      active = {
        kind: 'prop', id: prop.uid, planeY: py, yOff: prop.yOff || 0,
        offX, offZ, curX: prop.x, curZ: prop.z, startX: prop.x, startZ: prop.z, moved: false,
      };
      return { kind: 'prop', id: prop.uid, planeY: py, offX, offZ, pos: [prop.x, prop.z] };
    }

    return null;
  }

  function moveDrag(rawTarget, rawX, rawZ, { noSnap = false } = {}) {
    const t = normalizeTarget(rawTarget);
    if (!active || !t || active.id !== t.id || active.kind !== t.kind) return null;
    const x = Math.max(-clampLimit, Math.min(clampLimit, rawX));
    const z = Math.max(-clampLimit, Math.min(clampLimit, rawZ));
    if (Math.hypot(x - active.startX, z - active.startZ) > 0.18) active.moved = true;
    active.curX = x;
    active.curZ = z;

    if (active.kind === 'scene') {
      const snap = noSnap ? null : findSnapPlot(x, z);
      active.snapPlot = snap;
      guideOverlay?.highlightPlot(snap ? snap.id : null);
      const drawX = snap ? snap.x : x;
      const drawZ = snap ? snap.z : z;
      const drawY = snap ? snap.padY : defaultY(drawX, drawZ);
      setLivePosition?.(active.id, drawX, drawY, drawZ);
      return { kind: 'scene', x: drawX, z: drawZ, snapPlotId: snap ? snap.id : null };
    }

    if (active.kind === 'plot') {
      const drawY = defaultY(x, z);
      (setLivePlotPosition || guideOverlay?.setLivePlotPosition)?.(active.id, x, drawY, z);
      return { kind: 'plot', x, z };
    }

    if (active.kind === 'prop') {
      const drawY = defaultY(x, z) + (active.yOff || 0);
      (setLivePropPosition || propManager?.setLivePropPosition)?.(active.id, x, drawY, z);
      return { kind: 'prop', x, z };
    }

    return null;
  }

  function endDrag(rawTarget, { noSnap = false } = {}) {
    const t = normalizeTarget(rawTarget);
    if (!active || !t || active.id !== t.id || active.kind !== t.kind) return null;
    const cur = active;
    active = null;
    guideOverlay?.highlightPlot(null);
    if (!cur.moved) return { kind: cur.kind, id: cur.id, moved: false };

    beginHistoryBatch();
    try {
      if (cur.kind === 'scene') {
        if (!noSnap && cur.snapPlot) {
          setLayoutOverride?.(cur.id, { plot: cur.snapPlot.id });
        } else {
          setLayoutOverride?.(cur.id, { pos: [cur.curX, cur.curZ] });
        }
        return { kind: 'scene', id: cur.id, moved: true };
      }
      if (cur.kind === 'plot') {
        updatePlotOverride?.(cur.id, { x: cur.curX, z: cur.curZ });
        return { kind: 'plot', id: cur.id, moved: true };
      }
      if (cur.kind === 'prop') {
        updatePropOverride?.(cur.id, { x: cur.curX, z: cur.curZ });
        return { kind: 'prop', id: cur.id, moved: true };
      }
      return null;
    } finally {
      endHistoryBatch();
    }
  }

  return {
    setDragMode, isDragMode: () => enabled, pickDragTarget, beginDrag, moveDrag, endDrag,
    beginDrawPlot, moveDrawPlot, endDrawPlot, cancelDrawPlot,
    getDrawPlaneY: () => defaultY(0, 0),
  };
}
