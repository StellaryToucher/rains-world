// 角色的世界 · 分规格「空位基础街景」（S 花亭小院 / M 町屋商铺 / L 商业广场 / 纯空基座）
// 随预留位实时拖动、旋转、自适应宽×深，并在真实场景包入驻后自动隐藏
import * as THREE from 'three';

export const EMPTY_PLOT_STYLES = [
  { id: 'auto',     label: '自动匹配（按尺寸）' },
  { id: 'pavilion', label: '小型 · 街角花亭小院' },
  { id: 'shops',    label: '中型 · 町屋双间商铺' },
  { id: 'plaza',    label: '大型 · 滨海商业广场' },
  { id: 'empty',    label: '纯空基座（自搭用）' },
];

export function normalizeEmptyPlotStyle(raw) {
  if (raw === 'pavilion' || raw === 'shops' || raw === 'plaza' || raw === 'empty') return raw;
  return 'auto';
}

export function resolveEffectiveEmptyStyle(plot) {
  const pref = normalizeEmptyPlotStyle(plot?.emptyStyle);
  if (pref !== 'auto') return pref;
  const dim = Math.max(Number(plot?.width) || 8, Number(plot?.depth) || 8);
  if (dim >= 14.5) return 'plaza';
  if (dim >= 10.5) return 'shops';
  return 'pavilion';
}

export function createPlotPresetPalette() {
  const mats = {
    curb:        new THREE.MeshStandardMaterial({ color: '#9ca8ba', roughness: 0.72 }),
    paver:       new THREE.MeshStandardMaterial({ color: '#d0d7e2', roughness: 0.78 }),
    cobble:      new THREE.MeshStandardMaterial({ color: '#c4b8a6', roughness: 0.84 }),
    deck:        new THREE.MeshStandardMaterial({ color: '#8f5a38', roughness: 0.72 }),
    woodDark:    new THREE.MeshStandardMaterial({ color: '#5c3b28', roughness: 0.76 }),
    woodWarm:    new THREE.MeshStandardMaterial({ color: '#ba8352', roughness: 0.70 }),
    hedge:       new THREE.MeshStandardMaterial({ color: '#3b6440', roughness: 0.88 }),
    moss:        new THREE.MeshStandardMaterial({ color: '#6b9458', roughness: 0.90 }),
    roofMoss:    new THREE.MeshStandardMaterial({ color: '#456840', roughness: 0.78 }),
    roofSlate:   new THREE.MeshStandardMaterial({ color: '#43536e', roughness: 0.72 }),
    roofTile:    new THREE.MeshStandardMaterial({ color: '#b5604a', roughness: 0.74 }),
    wallCream:   new THREE.MeshStandardMaterial({ color: '#efe5d4', roughness: 0.82 }),
    wallTerra:   new THREE.MeshStandardMaterial({ color: '#cf8b6d', roughness: 0.82 }),
    wallSage:    new THREE.MeshStandardMaterial({ color: '#a5b7a3', roughness: 0.84 }),
    awnRed:      new THREE.MeshStandardMaterial({ color: '#cc5752', roughness: 0.68 }),
    awnTeal:     new THREE.MeshStandardMaterial({ color: '#4a9aa8', roughness: 0.68 }),
    awnMustard:  new THREE.MeshStandardMaterial({ color: '#dfb152', roughness: 0.68 }),
    steel:       new THREE.MeshStandardMaterial({ color: '#3f4c63', roughness: 0.56, metalness: 0.2 }),
    sakura:      new THREE.MeshStandardMaterial({ color: '#f3b7c8', roughness: 0.84 }),
    sakuraHi:    new THREE.MeshStandardMaterial({ color: '#f9d4df', roughness: 0.82 }),
    camphor:     new THREE.MeshStandardMaterial({ color: '#5b8a52', roughness: 0.86 }),
    winGlow:     new THREE.MeshStandardMaterial({
      color: '#fff2d0', emissive: '#ffbf64', emissiveIntensity: 0.42, roughness: 0.35,
    }),
    lampGlow:    new THREE.MeshStandardMaterial({
      color: '#fff6d8', emissive: '#ffd580', emissiveIntensity: 0.95, roughness: 0.25,
    }),
    solidVertex: new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.78, metalness: 0.05,
    }),
  };

  function setNight(night = 0) {
    const n = Math.max(0, Math.min(1, Number(night) || 0));
    mats.winGlow.emissiveIntensity = 0.22 + n * 1.35;
    mats.lampGlow.emissiveIntensity = 0.55 + n * 1.45;
  }

  function dispose() {
    for (const m of Object.values(mats)) m.dispose?.();
  }

  const matSet = new Set(Object.values(mats));
  return { mats, matSet, setNight, dispose };
}

function addBox(parent, w, h, d, mat, x, y, z, { cast = true, recv = true, ry = 0, rx = 0, rz = 0, skipInk = false } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  if (ry) m.rotation.y = ry;
  if (rx) m.rotation.x = rx;
  if (rz) m.rotation.z = rz;
  m.castShadow = cast;
  m.receiveShadow = recv;
  if (skipInk) m.userData.skipInkOutline = true;
  parent.add(m);
  return m;
}

function addCyl(parent, rt, rb, h, seg, mat, x, y, z, { cast = true, recv = true, skipInk = false } = {}) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = recv;
  if (skipInk) m.userData.skipInkOutline = true;
  parent.add(m);
  return m;
}

function addParasolSet(parent, mats, x, z, awnMat, scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(x, 0.08, z);
  g.scale.setScalar(scale);
  addCyl(g, 0.04, 0.045, 2.05, 8, mats.woodDark, 0, 1.02, 0);
  addCyl(g, 0.44, 0.44, 0.07, 14, mats.woodWarm, 0, 0.72, 0);
  addCyl(g, 0.08, 0.14, 0.14, 10, mats.steel, 0, 0.07, 0);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.18, 0.44, 8), awnMat);
  cone.position.set(0, 2.04, 0);
  cone.castShadow = true;
  cone.receiveShadow = true;
  g.add(cone);
  for (const ang of [0.4, 2.5, 4.5]) {
    const sx = Math.cos(ang) * 0.68, sz = Math.sin(ang) * 0.68;
    addBox(g, 0.30, 0.06, 0.30, mats.woodWarm, sx, 0.44, sz, { ry: -ang });
    addBox(g, 0.08, 0.42, 0.24, mats.woodDark, sx, 0.21, sz, { ry: -ang });
  }
  parent.add(g);
}

function addLampPost(parent, mats, x, z, tall = false) {
  const h = tall ? 2.85 : 0.48;
  addCyl(parent, tall ? 0.055 : 0.075, tall ? 0.085 : 0.095, h, 8, mats.steel, x, 0.06 + h * 0.5, z);
  if (tall) {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), mats.lampGlow);
    bulb.position.set(x, 0.08 + h + 0.12, z);
    bulb.userData.skipInkOutline = true;
    parent.add(bulb);
  } else {
    addCyl(parent, 0.06, 0.06, 0.09, 8, mats.lampGlow, x, 0.06 + h + 0.04, z, { cast: false, recv: false, skipInk: true });
  }
}

function addBench(parent, mats, x, z, ry = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0.08, z);
  g.rotation.y = ry;
  addBox(g, 1.45, 0.08, 0.44, mats.woodWarm, 0, 0.42, 0);
  addBox(g, 1.45, 0.30, 0.07, mats.woodWarm, 0, 0.64, -0.19, { rx: -0.14 });
  addBox(g, 0.09, 0.42, 0.38, mats.steel, -0.56, 0.21, 0);
  addBox(g, 0.09, 0.42, 0.38, mats.steel,  0.56, 0.21, 0);
  parent.add(g);
}

function addTree(parent, mats, x, z, isSakura = true, scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(x, 0.08, z);
  g.scale.setScalar(scale);
  addBox(g, 1.25, 0.20, 1.25, mats.curb, 0, 0.10, 0, { cast: false });
  addBox(g, 1.04, 0.18, 1.04, mats.moss, 0, 0.14, 0, { cast: false });
  addCyl(g, 0.11, 0.17, 1.75, 8, mats.woodDark, 0, 0.96, 0);
  const cMat = isSakura ? mats.sakura : mats.camphor;
  const hiMat = isSakura ? mats.sakuraHi : mats.camphor;
  const puffs = [
    [0, 2.35, 0, 1.08, cMat],
    [-0.58, 2.08, 0.35, 0.76, hiMat],
    [0.58, 2.15, -0.25, 0.80, cMat],
    [0.12, 2.78, 0.22, 0.68, hiMat],
  ];
  for (const [px, py, pz, r, m] of puffs) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m);
    s.position.set(px, py, pz);
    s.scale.set(1.12, 0.82, 1.06);
    s.castShadow = true;
    s.receiveShadow = true;
    g.add(s);
  }
  parent.add(g);
}

function addPavilionRoof(parent, mats, x, z, w, d, h = 2.35) {
  const g = new THREE.Group();
  g.position.set(x, 0.08, z);
  addBox(g, w, 0.12, d, mats.deck, 0, 0.06, 0, { cast: false });
  const px = w * 0.5 - 0.18, pz = d * 0.5 - 0.18;
  for (const [cx, cz] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz]]) {
    addBox(g, 0.15, h, 0.15, mats.woodDark, cx, h * 0.5 + 0.08, cz);
  }
  addBox(g, w + 0.28, 0.16, d + 0.28, mats.roofMoss, 0, h + 0.16, 0, { rx: 0.05 });
  addBox(g, w + 0.14, 0.10, 0.14, mats.woodDark, 0, h + 0.02,  pz);
  addBox(g, w + 0.14, 0.10, 0.14, mats.woodDark, 0, h + 0.02, -pz);
  addBench(g, mats, 0, -0.35, 0);
  parent.add(g);
}

function addMachiyaShop(parent, mats, x, z, w, d, h, {
  wallMat = mats.wallTerra,
  roofMat = mats.roofSlate,
  awnMat = mats.awnRed,
  ry = 0,
} = {}) {
  const g = new THREE.Group();
  g.position.set(x, 0.08, z);
  g.rotation.y = ry;
  // 墙体 + 底座石沿
  addBox(g, w + 0.18, 0.18, d + 0.18, mats.curb, 0, 0.09, 0, { cast: false });
  addBox(g, w, h, d, wallMat, 0, h * 0.5 + 0.12, 0);
  // 挑檐斜屋顶
  addBox(g, w + 0.42, 0.26, d + 0.44, roofMat, 0, h + 0.24, 0, { rx: 0.08 });
  addBox(g, w + 0.16, 0.18, d * 0.55, roofMat, 0, h + 0.44, -0.10);
  // 暖光临街大橱窗 + 木格窗棂
  const winW = w * 0.72;
  addBox(g, winW, h * 0.56, 0.09, mats.winGlow, 0, h * 0.38 + 0.12, d * 0.5 + 0.02, { cast: false, skipInk: true });
  for (const fx of [-winW * 0.34, 0, winW * 0.34]) {
    addBox(g, 0.07, h * 0.58, 0.12, mats.woodDark, fx, h * 0.38 + 0.12, d * 0.5 + 0.03, { cast: false });
  }
  // 彩色遮阳棚 + 小招牌
  addBox(g, w * 0.84, 0.10, 0.92, awnMat, 0, h * 0.74 + 0.12, d * 0.5 + 0.40, { rx: 0.28 });
  addBox(g, w * 0.46, 0.30, 0.10, mats.lampGlow, 0, h * 0.90 + 0.12, d * 0.5 + 0.06, { cast: false, skipInk: true });
  // 门前花箱
  for (const bx of [-w * 0.38, w * 0.38]) {
    addBox(g, 0.62, 0.30, 0.34, mats.woodWarm, bx, 0.24, d * 0.5 + 0.24);
    addBox(g, 0.54, 0.22, 0.28, mats.hedge, bx, 0.44, d * 0.5 + 0.24);
  }
  parent.add(g);
}

function buildPerimeterHedges(parent, mats, w, d) {
  const hx = w * 0.5 - 0.26;
  const hz = d * 0.5 - 0.26;
  // 后边整段矮篱 + 左右各半段矮篱（前侧留出开敞临街入口）
  addBox(parent, Math.max(1.2, w - 0.7), 0.38, 0.34, mats.hedge, 0, 0.27, -hz);
  const sideLen = Math.max(1.2, d * 0.58);
  addBox(parent, 0.34, 0.38, sideLen, mats.hedge, -hx, 0.27, -hz + sideLen * 0.5);
  addBox(parent, 0.34, 0.38, sideLen, mats.hedge,  hx, 0.27, -hz + sideLen * 0.5);
}

function mergeDioramaGroup(rawRoot, palette) {
  rawRoot.updateMatrixWorld(true);
  const mats = palette.mats;
  const buckets = {
    solidCast:   { pos: [], nor: [], col: [], mat: mats.solidVertex, cast: true,  recv: true,  skipInk: false },
    solidFlat:   { pos: [], nor: [], col: [], mat: mats.solidVertex, cast: false, recv: true,  skipInk: false },
    winGlow:     { pos: [], nor: [], col: null, mat: mats.winGlow,   cast: false, recv: false, skipInk: true  },
    lampGlow:    { pos: [], nor: [], col: null, mat: mats.lampGlow,  cast: false, recv: false, skipInk: true  },
  };
  const nMat = new THREE.Matrix3();
  const vP = new THREE.Vector3();
  const vN = new THREE.Vector3();
  const toDispose = [];

  rawRoot.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    toDispose.push(g);
    const posAttr = g.getAttribute('position');
    if (!posAttr) return;
    const norAttr = g.getAttribute('normal');
    const idx = g.index;
    const count = idx ? idx.count : posAttr.count;
    if (count < 3) return;

    const m = o.material;
    let b;
    if (m === mats.winGlow) b = buckets.winGlow;
    else if (m === mats.lampGlow) b = buckets.lampGlow;
    else b = o.castShadow ? buckets.solidCast : buckets.solidFlat;

    const mw = o.matrixWorld;
    const flip = mw.determinant() < 0;
    nMat.getNormalMatrix(mw);
    const c = b.col && m?.color ? m.color : null;
    const cr = c ? c.r : 1, cg = c ? c.g : 1, cb = c ? c.b : 1;

    for (let i = 0; i < count; i += 3) {
      const ord = flip ? [0, 2, 1] : [0, 1, 2];
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx.getX(i + ord[k]) : (i + ord[k]);
        vP.fromBufferAttribute(posAttr, vi).applyMatrix4(mw);
        b.pos.push(vP.x, vP.y, vP.z);
        if (norAttr) {
          vN.fromBufferAttribute(norAttr, vi).applyMatrix3(nMat).normalize();
          b.nor.push(vN.x, vN.y, vN.z);
        } else {
          b.nor.push(0, 1, 0);
        }
        if (b.col) b.col.push(cr, cg, cb);
      }
    }
  });

  for (const g of toDispose) g.dispose();

  const merged = new THREE.Group();
  merged.userData.isMergedPlotDiorama = true;
  for (const b of Object.values(buckets)) {
    if (!b.pos.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    if (b.col) geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, b.mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.recv;
    if (b.skipInk) mesh.userData.skipInkOutline = true;
    merged.add(mesh);
  }
  return merged;
}

export function buildEmptyPlotDiorama(style, w, d, palette) {
  const mats = palette.mats;
  const root = new THREE.Group();

  // 1) 通用外框石沿 + 地面铺装（精准贴合当前预留位的 width × depth）
  addBox(root, w + 0.16, 0.11, d + 0.16, mats.curb, 0, 0.015, 0, { cast: false, recv: true });
  addBox(root, w - 0.14, 0.09, d - 0.14, style === 'empty' ? mats.paver : mats.cobble, 0, 0.035, 0, { cast: false, recv: true });

  if (style === 'empty') {
    const hx = w * 0.5 - 0.26, hz = d * 0.5 - 0.26;
    for (const [bx, bz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) {
      addLampPost(root, mats, bx, bz, false);
    }
    return mergeDioramaGroup(root, palette);
  }

  // 2) 按规格构造内景容器，并自适应当前宽高（留出清晰石沿边界，不变形穿帮）
  buildPerimeterHedges(root, mats, w, d);
  const inner = new THREE.Group();

  if (style === 'pavilion') {
    // 小型 S（基线 7.6×7.6m）：花亭 + 街角小铺 + 红伞咖啡座 + 庭院路灯
    const sx = Math.max(0.68, Math.min(1.65, (w - 0.75) / 7.2));
    const sz = Math.max(0.68, Math.min(1.65, (d - 0.75) / 7.2));
    const sy = Math.max(0.82, Math.min(1.22, Math.sqrt(sx * sz)));
    inner.scale.set(sx, sy, sz);
    addPavilionRoof(inner, mats, -1.55, 0.85, 3.1, 3.1, 2.25);
    addMachiyaShop(inner, mats, -1.35, -1.85, 3.3, 2.15, 2.10, {
      wallMat: mats.wallCream, roofMat: mats.roofSlate, awnMat: mats.awnMustard,
    });
    addParasolSet(inner, mats, 1.75, 0.55, mats.awnRed, 1.0);
    addBox(inner, 2.2, 0.07, 1.9, mats.moss, 1.75, 0.08, -1.75, { cast: false });
    addBench(inner, mats, 1.75, -1.75, 0);
    addLampPost(inner, mats, 0.15, 2.35, true);
    addLampPost(inner, mats, 2.85, 2.55, false);
  } else if (style === 'shops') {
    // 中型 M（基线 11.2×11.2m）：双间町屋小商铺 + 露天双伞茶座 + 樱花小树
    const sx = Math.max(0.68, Math.min(1.55, (w - 0.85) / 11.0));
    const sz = Math.max(0.68, Math.min(1.55, (d - 0.85) / 11.0));
    const sy = Math.max(0.84, Math.min(1.25, Math.sqrt(sx * sz)));
    inner.scale.set(sx, sy, sz);
    // 后排双间町屋商铺
    addMachiyaShop(inner, mats, -2.55, -2.65, 4.45, 3.1, 2.85, {
      wallMat: mats.wallTerra, roofMat: mats.roofSlate, awnMat: mats.awnRed,
    });
    addMachiyaShop(inner, mats,  2.45, -2.55, 4.35, 2.95, 2.55, {
      wallMat: mats.wallCream, roofMat: mats.roofTile, awnMat: mats.awnMustard,
    });
    // 前院木栈露台 + 两组遮阳伞座
    addBox(inner, 6.2, 0.10, 3.4, mats.deck, -1.65, 0.09, 2.25, { cast: false });
    addParasolSet(inner, mats, -3.15, 2.20, mats.awnRed, 1.05);
    addParasolSet(inner, mats, -0.15, 2.25, mats.awnTeal, 1.02);
    // 右前角樱花树池 + 长椅 + 庭院灯
    addTree(inner, mats, 3.35, 2.25, true, 1.02);
    addBench(inner, mats, 3.25, 0.45, -Math.PI * 0.5);
    addLampPost(inner, mats, -4.45, 3.85, true);
    addLampPost(inner, mats,  4.45, 3.85, true);
  } else {
    // 大型 L（基线 15.2×15.2m）：L 形滨海商业馆 + 中央花坛樱花广场 + 凉亭木栈露台 + 3 组咖啡伞座
    const sx = Math.max(0.68, Math.min(1.42, (w - 0.95) / 15.0));
    const sz = Math.max(0.68, Math.min(1.42, (d - 0.95) / 15.0));
    const sy = Math.max(0.86, Math.min(1.25, Math.sqrt(sx * sz)));
    inner.scale.set(sx, sy, sz);
    // L 形两翼商业馆（北翼 + 西翼）
    addMachiyaShop(inner, mats, -2.4, -4.4, 6.2, 3.6, 3.35, {
      wallMat: mats.wallCream, roofMat: mats.roofSlate, awnMat: mats.awnTeal,
    });
    addMachiyaShop(inner, mats,  3.7, -4.3, 4.8, 3.3, 2.95, {
      wallMat: mats.wallTerra, roofMat: mats.roofTile, awnMat: mats.awnMustard,
    });
    addMachiyaShop(inner, mats, -4.7,  0.5, 4.6, 3.2, 2.90, {
      wallMat: mats.wallSage, roofMat: mats.roofSlate, awnMat: mats.awnRed, ry: Math.PI * 0.5,
    });
    // 中央圆形花坛广场 + 樱花主树 + 两侧长椅
    addCyl(inner, 2.05, 2.15, 0.24, 24, mats.curb, 0.25, 0.16, 0.45, { cast: false });
    addCyl(inner, 1.82, 1.82, 0.26, 24, mats.moss, 0.25, 0.18, 0.45, { cast: false });
    addTree(inner, mats, 0.25, 0.45, true, 1.22);
    addBench(inner, mats, 0.25,  2.85, 0);
    addBench(inner, mats, 2.80,  0.45, -Math.PI * 0.5);
    // 右前滨海木栈露台 + 凉亭 + 三组伞座
    addBox(inner, 6.0, 0.11, 4.4, mats.deck, 3.5, 0.09, 3.85, { cast: false });
    addPavilionRoof(inner, mats, 4.75, 4.05, 3.1, 3.1, 2.45);
    addParasolSet(inner, mats,  1.65, 4.35, mats.awnRed, 1.05);
    addParasolSet(inner, mats, -3.55, 4.75, mats.awnMustard, 1.02);
    addParasolSet(inner, mats,  5.05, -0.45, mats.awnTeal, 0.98);
    // 樟树点景 + 4 盏庭院柱灯
    addTree(inner, mats, -5.25, 4.85, false, 1.08);
    addLampPost(inner, mats, -6.2,  6.1, true);
    addLampPost(inner, mats,  6.2,  6.1, true);
    addLampPost(inner, mats, -6.2, -5.8, true);
    addLampPost(inner, mats,  6.2, -5.8, true);
  }

  root.add(inner);
  return mergeDioramaGroup(root, palette);
}
