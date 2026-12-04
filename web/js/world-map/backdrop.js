// 雨的世界 · 室内场景的地图实景背景
// 1. 离开世界地图进入场景前，1 帧内 (<10ms) 用 CubeCamera 在该地块真实位置与朝向拍摄 360° 实景全景（隐藏自身缩略屋与编辑辅助线）；
// 2. 室内根据场景自身 bounds 外框自动铺设「中心严格镂空 + 边缘柔雾羽化」的片区延展基底（临海泛光水面 / 街区柔焦石板 / 绿地草坡）+ 接触投影光晕；
// 3. 支持用户实时切换「世界背景：开/关」与「背景虚化：清晰/柔焦/梦幻」，并自动跟随室内昼夜与微雨调色。
import * as THREE from 'three';

const ENABLED_KEY = 'xiaoyu-house.world-backdrop.enabled';
const BLUR_KEY = 'xiaoyu-house.world-backdrop.blur';

export const BACKDROP_BLUR_PRESETS = {
  sharp:  { id: 'sharp',  label: '清晰', value: 0.12 },
  soft:   { id: 'soft',   label: '柔焦', value: 0.56 },
  dreamy: { id: 'dreamy', label: '梦幻', value: 1.00 },
};

export function readStoredBackdropSettings() {
  let enabled = true;
  let blur = 'soft';
  try {
    const e = window.localStorage?.getItem(ENABLED_KEY);
    if (e === '0' || e === 'false') enabled = false;
    const b = window.localStorage?.getItem(BLUR_KEY);
    if (b && Object.hasOwn(BACKDROP_BLUR_PRESETS, b)) blur = b;
  } catch { /* ignore */ }
  return { enabled, blur };
}

export function storeBackdropSettings({ enabled, blur }) {
  try {
    if (typeof enabled === 'boolean') window.localStorage?.setItem(ENABLED_KEY, enabled ? '1' : '0');
    if (blur && Object.hasOwn(BACKDROP_BLUR_PRESETS, blur)) window.localStorage?.setItem(BLUR_KEY, blur);
  } catch { /* ignore */ }
}

const DOME_VERT = /* glsl */`
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const DOME_FRAG = /* glsl */`
  uniform samplerCube uCube;
  uniform float uHasCube;
  uniform float uYaw;
  uniform float uBlur;
  uniform float uNight;
  uniform float uRain;
  uniform float uCapturedNight;
  uniform float uTheme; // 0=muyu, 1=shinkai, 2=bay/meridian
  uniform float uTime;
  varying vec3 vWorldDir;

  vec3 rotY(vec3 v, float a) {
    float c = cos(a), s = sin(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  vec3 sampleBlurredCube(vec3 dir, float blurAmt) {
    vec3 d = normalize(dir);
    vec3 up = abs(d.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 right = normalize(cross(up, d));
    vec3 ortho = cross(d, right);
    float spread = mix(0.002, 0.038, blurAmt * blurAmt * 0.65 + blurAmt * 0.35);
    float lodBias = mix(0.0, 2.35, blurAmt);

    vec3 acc = textureCube(uCube, d, lodBias).rgb * 0.24;
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.78539816 + 0.35;
      float r = spread * (mod(float(i), 2.0) < 0.5 ? 1.0 : 0.55);
      vec3 sd = normalize(d + (right * cos(ang) + ortho * sin(ang)) * r);
      acc += textureCube(uCube, sd, lodBias).rgb * 0.095;
    }
    return acc;
  }

  vec3 proceduralWorldSky(vec3 dir) {
    float y = clamp(dir.y, -1.0, 1.0);
    float az = atan(dir.z, dir.x); // -PI..PI

    // 主题昼/暮/夜天色
    vec3 dayTop = uTheme > 1.5 ? vec3(0.32, 0.62, 0.90) : (uTheme > 0.5 ? vec3(0.28, 0.56, 0.88) : vec3(0.30, 0.57, 0.86));
    vec3 dayMid = uTheme > 1.5 ? vec3(0.76, 0.89, 0.96) : vec3(0.75, 0.86, 0.94);
    vec3 dayHor = uTheme > 1.5 ? vec3(0.95, 0.93, 0.86) : vec3(0.94, 0.91, 0.86);

    vec3 duskTop = vec3(0.20, 0.25, 0.48);
    vec3 duskMid = vec3(0.72, 0.45, 0.48);
    vec3 duskHor = vec3(0.98, 0.69, 0.47);

    vec3 nightTop = vec3(0.04, 0.06, 0.14);
    vec3 nightMid = vec3(0.08, 0.12, 0.24);
    vec3 nightHor = vec3(0.15, 0.20, 0.34);

    float duskW = clamp(1.0 - abs(uNight - 0.52) * 2.2, 0.0, 1.0);
    float deepN = smoothstep(0.42, 0.95, uNight);

    vec3 topC = mix(mix(dayTop, duskTop, duskW), nightTop, deepN);
    vec3 midC = mix(mix(dayMid, duskMid, duskW), nightMid, deepN);
    vec3 horC = mix(mix(dayHor, duskHor, duskW), nightHor, deepN);

    // 微雨柔灰调和
    vec3 rainMist = mix(vec3(0.56, 0.63, 0.72), vec3(0.12, 0.16, 0.24), deepN);
    topC = mix(topC, rainMist, uRain * 0.42);
    midC = mix(midC, rainMist * 1.12, uRain * 0.48);
    horC = mix(horC, rainMist * 1.15, uRain * 0.45);

    vec3 sky;
    if (y >= 0.0) {
      float t1 = smoothstep(0.0, 0.24, y);
      float t2 = smoothstep(0.18, 0.85, y);
      sky = mix(mix(horC, midC, t1), topC, t2);
      // 柔软层积云带
      float cl = sin(az * 3.0 + uTime * 0.015) * 0.5 + sin(az * 7.0 - 1.2) * 0.3 + cos(az * 11.0 + 0.7) * 0.2;
      float cloudBand = smoothstep(0.04, 0.18, y) * smoothstep(0.46, 0.18, y) * smoothstep(-0.1, 0.65, cl);
      vec3 cloudCol = mix(mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.82, 0.68), duskW), vec3(0.22, 0.27, 0.42), deepN);
      sky = mix(sky, cloudCol, cloudBand * (0.38 - uBlur * 0.12) * (1.0 - uRain * 0.35));
    } else {
      // 地平线下：柔焦海面与大气雾海过渡
      vec3 seaDay = uTheme > 1.5 ? vec3(0.40, 0.72, 0.84) : vec3(0.45, 0.66, 0.80);
      vec3 seaNight = vec3(0.07, 0.12, 0.22);
      vec3 seaCol = mix(mix(seaDay, vec3(0.48, 0.44, 0.56), duskW * 0.65), seaNight, deepN);
      sky = mix(horC, seaCol, smoothstep(0.0, -0.32, y));
    }

    // 远景天际线柔焦剪影（摩天轮/海湾桥塔/城市屋脊/远山）
    float softEdge = mix(0.008, 0.036, uBlur);
    float ridge = 0.025 + 0.024 * sin(az * 2.0 + 0.6) + 0.016 * cos(az * 5.0 - 0.9);
    float towers = 0.0;
    if (uTheme < 1.5) {
      // 城市天际线建筑阶梯 + 摩天轮柔影
      float cell = floor((az + 3.14159) * 14.0);
      float h = hash11(cell * 1.37) * 0.072;
      float cityMask = smoothstep(-0.2, 0.5, sin(az - 0.6));
      towers = h * cityMask;
      // 斜拉桥塔尖剪影
      float bridgeDist = abs(az - 1.15);
      towers = max(towers, exp(-bridgeDist * bridgeDist * 55.0) * 0.115);
    }
    float silH = ridge + towers;
    float silMask = smoothstep(silH + softEdge, silH - softEdge, y) * smoothstep(-0.08, -0.01, y);
    vec3 silCol = mix(mix(vec3(0.56, 0.66, 0.78), vec3(0.36, 0.34, 0.52), duskW), vec3(0.09, 0.12, 0.22), deepN);
    sky = mix(sky, silCol, silMask * mix(0.62, 0.36, uBlur));

    // 夜色远景微暖灯火点缀
    if (uNight > 0.28 && silMask > 0.05 && uTheme < 1.5) {
      float gx = fract(az * 34.0);
      float gy = fract(y * 120.0);
      float id = hash11(floor(az * 34.0) * 19.3 + floor(y * 120.0) * 7.1);
      float dotMask = smoothstep(0.32, 0.08, length(vec2(gx - 0.5, gy - 0.5))) * step(0.76, id);
      sky += vec3(1.0, 0.78, 0.45) * dotMask * silMask * smoothstep(0.28, 0.85, uNight) * (1.0 - uBlur * 0.55) * 0.65;
    }
    return sky;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 rDir = rotY(dir, uYaw);
    vec3 col;

    if (uHasCube > 0.5) {
      col = sampleBlurredCube(rDir, uBlur);
      // 轻度柔化远景饱和度，保留清晰可辨的桥/摩天轮/海湾/高架实景，同时不抢室内主体焦点
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(lum), mix(0.04, 0.16, uBlur));
      vec3 proc = proceduralWorldSky(rDir);
      // 若进入室内后手动切换了昼夜/雨天，将实景全景顺滑调和至当前光照氛围
      float nightDiff = abs(uNight - uCapturedNight);
      float regrade = clamp(nightDiff * 0.68 + uRain * 0.22, 0.0, 0.72);
      if (uNight > uCapturedNight + 0.12) {
        vec3 nightTint = mix(vec3(0.42, 0.48, 0.68), vec3(0.16, 0.21, 0.38), smoothstep(0.35, 0.95, uNight));
        col = mix(col * nightTint * 1.15, proc, regrade * 0.40);
      } else if (uNight + 0.12 < uCapturedNight) {
        col = mix(col * 1.32 + vec3(0.06, 0.08, 0.10), proc, regrade * 0.46);
      }
      // 柔和地平线空气透视微融
      float horGlow = exp(-abs(dir.y) * mix(7.5, 3.6, uBlur));
      col = mix(col, proc, horGlow * mix(0.08, 0.28, uBlur) + uRain * 0.12);
    } else {
      col = proceduralWorldSky(rDir);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const APRON_VERT = /* glsl */`
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const APRON_FRAG = /* glsl */`
  uniform samplerCube uCube;
  uniform float uHasCube;
  uniform float uYaw;
  uniform vec2 uCutCenter;
  uniform vec2 uCutHalf;
  uniform float uZoneKind; // 0=water, 1=street, 2=park
  uniform float uBlur;
  uniform float uNight;
  uniform float uRain;
  uniform float uTime;
  varying vec3 vWorldPos;

  vec3 rotY(vec3 v, float a) {
    float c = cos(a), s = sin(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  float sdBox(vec2 p, vec2 b) {
    vec2 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec2 rel = vWorldPos.xz - uCutCenter;
    float dEdge = sdBox(rel, uCutHalf);
    // 严格在场景 bounds 外侧绘制，绝不侵入底座内部或穿模泳池/草坪
    if (dEdge < -0.22) discard;

    float maxR = max(uCutHalf.x, uCutHalf.y);
    float radial = length(rel);
    // 有真实世界全景时，延展基底收紧至 4.5..24m 内优雅羽化，让外圈真实 360° 街景/海湾/斜拉桥/摩天轮清晰透出来！
    float fadeStart = uHasCube > 0.5 ? (maxR + 3.8) : (maxR + 12.0);
    float fadeEnd   = uHasCube > 0.5 ? (maxR + 24.0) : (maxR + 72.0);
    float outerFade = 1.0 - smoothstep(fadeStart, fadeEnd, radial);
    if (outerFade <= 0.004) discard;

    // 紧贴场景底座外缘的柔和接触阴影光晕（消除“悬在空中”的漂浮感）
    float contactAO = exp(-max(0.0, dEdge) * 0.62) * 0.38;
    float innerFeather = smoothstep(-0.22, 0.14, dEdge);

    // 柔和采样世界全景反射色
    vec3 envTint = mix(vec3(0.76, 0.86, 0.94), vec3(0.14, 0.20, 0.34), smoothstep(0.35, 0.95, uNight));
    if (uHasCube > 0.5) {
      vec3 reflDir = rotY(normalize(vec3(rel.x, 24.0, rel.y)), uYaw);
      vec3 cSample = textureCube(uCube, reflDir, 4.0).rgb;
      envTint = mix(envTint, cSample, 0.58 * (1.0 - smoothstep(0.4, 0.95, uNight) * 0.35));
    }

    float detailAmt = mix(1.0, 0.25, uBlur);
    vec3 surfCol;

    if (uZoneKind < 0.5) {
      // 0: 滨海水岸（如晴岚水畔别院 / 湾畔与浮空扩展台）
      vec2 wuv = rel * 0.16;
      float w1 = vnoise(wuv + vec2(uTime * 0.16, -uTime * 0.11));
      float w2 = vnoise(wuv * 1.9 - vec2(uTime * 0.12, uTime * 0.18));
      float wave = (w1 * 0.6 + w2 * 0.4);

      vec3 shallowDay = vec3(0.42, 0.75, 0.84);
      vec3 deepDay    = vec3(0.24, 0.52, 0.72);
      vec3 shallowN   = vec3(0.08, 0.17, 0.28);
      vec3 deepN      = vec3(0.05, 0.09, 0.18);
      float distT = smoothstep(0.0, 32.0, dEdge);
      vec3 waterBase = mix(
        mix(shallowDay, deepDay, distT),
        mix(shallowN, deepN, distT),
        smoothstep(0.30, 0.95, uNight)
      );
      surfCol = mix(waterBase, envTint, 0.34 + distT * 0.24);
      // 柔波碎光
      float glint = smoothstep(0.66, 0.92, wave) * detailAmt * (1.0 - uRain * 0.55);
      vec3 glintCol = mix(vec3(1.0, 0.96, 0.86), vec3(0.62, 0.80, 1.0), smoothstep(0.4, 0.95, uNight));
      surfCol += glintCol * glint * 0.24;
      // 底座岸边温柔白沫涟漪
      float foam = exp(-max(0.0, dEdge) * 0.72) * (0.48 + 0.52 * sin(dEdge * 2.4 - uTime * 1.4 + wave * 3.0));
      surfCol = mix(surfCol, mix(vec3(0.95, 0.97, 0.99), vec3(0.48, 0.60, 0.74), uNight), clamp(foam * 0.42, 0.0, 0.42));
    } else if (uZoneKind < 1.5) {
      // 1: 都市街区（如街角旧书咖啡馆 / 合院坡檐）
      float nSoft = vnoise(rel * 0.12);
      vec2 grid = abs(fract(rel * 0.34) - 0.5);
      float tileLine = smoothstep(0.45, 0.495, max(grid.x, grid.y)) * detailAmt * 0.16;
      vec3 stoneDay = vec3(0.76, 0.78, 0.82);
      vec3 stoneDusk = vec3(0.56, 0.54, 0.62);
      vec3 stoneNight = vec3(0.14, 0.17, 0.26);
      float duskW = clamp(1.0 - abs(uNight - 0.5) * 2.2, 0.0, 1.0);
      vec3 baseStone = mix(mix(stoneDay, stoneDusk, duskW), stoneNight, smoothstep(0.42, 0.95, uNight));
      surfCol = baseStone * (0.94 + nSoft * 0.10) - vec3(tileLine * 0.25);
      // 外侧环街微润柏油带
      float roadBand = smoothstep(4.2, 6.2, dEdge) * (1.0 - smoothstep(13.5, 16.5, dEdge));
      vec3 asphalt = mix(vec3(0.32, 0.35, 0.41), vec3(0.09, 0.11, 0.17), smoothstep(0.35, 0.95, uNight));
      surfCol = mix(surfCol, asphalt, roadBand * 0.62);
      // 湿润微雨 / 夜色暖光反光
      float wetSheen = (0.14 + uRain * 0.36 + uNight * 0.18) * roadBand;
      surfCol = mix(surfCol, envTint, wetSheen * 0.55);
      if (uNight > 0.25) {
        float pool = smoothstep(0.62, 0.92, vnoise(rel * 0.14 + 3.1));
        surfCol += vec3(1.0, 0.76, 0.44) * pool * (0.14 + uRain * 0.18) * smoothstep(0.25, 0.85, uNight);
      }
      // 远端温柔融向雾海
      surfCol = mix(surfCol, envTint, smoothstep(16.0, 48.0, dEdge) * 0.65);
    } else {
      // 2: 公园草坡 / 山林
      float n1 = vnoise(rel * 0.14);
      float n2 = vnoise(rel * 0.38);
      vec3 grassDay = mix(vec3(0.52, 0.68, 0.48), vec3(0.64, 0.76, 0.54), n1);
      vec3 grassNight = vec3(0.10, 0.17, 0.16);
      surfCol = mix(grassDay, grassNight, smoothstep(0.32, 0.95, uNight));
      surfCol *= 0.94 + (n2 - 0.5) * 0.12 * detailAmt;
      surfCol = mix(surfCol, envTint, smoothstep(14.0, 48.0, dEdge) * 0.70);
    }

    // 施加底座边缘接触阴影
    surfCol *= (1.0 - contactAO);

    float alpha = innerFeather * outerFade * mix(0.92, 0.82, uBlur * 0.35);
    gl_FragColor = vec4(surfCol, clamp(alpha, 0.0, 0.96));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createWorldBackdropController({ renderer, scene, hasHDR = false }) {
  const saved = readStoredBackdropSettings();
  let enabled = saved.enabled;
  let blurPreset = saved.blur;
  let active = false;
  let yieldedByScene = false;
  let elapsed = 0;

  // sceneKey -> { rt: WebGLCubeRenderTarget, theme, zoneKind, yaw, capturedNight, capturedAt }
  const captures = new Map();
  const MAX_CAPTURES = 6;

  const dummyFace = document.createElement('canvas');
  dummyFace.width = 1;
  dummyFace.height = 1;
  const dummyCtx = dummyFace.getContext('2d');
  if (dummyCtx) {
    dummyCtx.fillStyle = '#b4c8dc';
    dummyCtx.fillRect(0, 0, 1, 1);
  }
  const dummyCube = new THREE.CubeTexture([
    dummyFace, dummyFace, dummyFace, dummyFace, dummyFace, dummyFace,
  ]);
  dummyCube.needsUpdate = true;

  const group = new THREE.Group();
  group.name = 'HostWorldBackdrop';
  group.visible = false;
  group.userData.skipInkOutline = true;

  const domeUniforms = {
    uCube:          { value: dummyCube },
    uHasCube:       { value: 0 },
    uYaw:           { value: 0 },
    uBlur:          { value: BACKDROP_BLUR_PRESETS[blurPreset].value },
    uNight:         { value: 0 },
    uRain:          { value: 0 },
    uCapturedNight: { value: 0 },
    uTheme:         { value: 0 },
    uTime:          { value: 0 },
  };
  const domeGeo = new THREE.SphereGeometry(122, 48, 32);
  const domeMat = new THREE.ShaderMaterial({
    uniforms: domeUniforms,
    vertexShader: DOME_VERT,
    fragmentShader: DOME_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.frustumCulled = false;
  domeMesh.renderOrder = -30;
  group.add(domeMesh);

  const apronUniforms = {
    uCube:      { value: dummyCube },
    uHasCube:   { value: 0 },
    uYaw:       { value: 0 },
    uCutCenter: { value: new THREE.Vector2(0, 0) },
    uCutHalf:   { value: new THREE.Vector2(10, 10) },
    uZoneKind:  { value: 1 },
    uBlur:      { value: BACKDROP_BLUR_PRESETS[blurPreset].value },
    uNight:     { value: 0 },
    uRain:      { value: 0 },
    uTime:      { value: 0 },
  };
  const apronGeo = new THREE.PlaneGeometry(240, 240, 1, 1);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.ShaderMaterial({
    uniforms: apronUniforms,
    vertexShader: APRON_VERT,
    fragmentShader: APRON_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.frustumCulled = false;
  apronMesh.renderOrder = -20;
  group.add(apronMesh);

  scene.add(group);

  function themeToIndex(theme) {
    if (theme === 'shinkai') return 1;
    if (theme === 'bay' || theme === 'meridian') return 2;
    return 0;
  }

  function zoneToIndex(zoneKind) {
    if (zoneKind === 'water') return 0;
    if (zoneKind === 'park') return 2;
    return 1;
  }

  function syncVisibility() {
    group.visible = Boolean(active && enabled && !yieldedByScene);
  }

  function evictOldCaptures() {
    while (captures.size > MAX_CAPTURES) {
      const oldestKey = captures.keys().next().value;
      const rec = captures.get(oldestKey);
      rec?.rt?.dispose?.();
      captures.delete(oldestKey);
    }
  }

  // 在离开 3D 世界地图进入某个场景包前的 1 帧内，拍摄该地块真实 360° 环景
  function captureFromWorldMap({ sceneKey, mapAdapter, characterGroup, currentNight = 0 }) {
    if (!sceneKey || !mapAdapter?.descriptor?.isWorldMap) return false;
    const anchor = mapAdapter.getBackdropCaptureAnchor?.(sceneKey);
    if (!anchor || !Array.isArray(anchor.position)) return false;

    const prevTone = renderer.toneMapping;
    const prevExp = renderer.toneMappingExposure;
    const prevCharVis = characterGroup ? characterGroup.visible : true;
    const prevBackdropVis = group.visible;

    // 复用或新建 512px 含 mipmap 的 CubeRenderTarget
    let existing = captures.get(sceneKey);
    if (existing) {
      existing.rt?.dispose?.();
      captures.delete(sceneKey);
    }
    const rt = new THREE.WebGLCubeRenderTarget(512, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      type: hasHDR ? THREE.HalfFloatType : THREE.UnsignedByteType,
    });
    const cubeCam = new THREE.CubeCamera(0.45, 900, rt);
    cubeCam.position.set(anchor.position[0], anchor.position[1], anchor.position[2]);

    try {
      group.visible = false;
      if (characterGroup) characterGroup.visible = false;
      mapAdapter.setCaptureIsolation?.(sceneKey, true);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.toneMappingExposure = 1.0;
      cubeCam.update(renderer, scene);
      captures.set(sceneKey, {
        rt,
        theme: anchor.theme || 'rainshore-town',
        zoneKind: anchor.zoneKind || 'street',
        yaw: Number(anchor.yaw) || 0,
        capturedNight: Number(currentNight) || 0,
        capturedAt: Date.now(),
      });
      evictOldCaptures();
      return true;
    } catch {
      rt.dispose();
      return false;
    } finally {
      mapAdapter.setCaptureIsolation?.(sceneKey, false);
      renderer.toneMapping = prevTone;
      renderer.toneMappingExposure = prevExp;
      if (characterGroup) characterGroup.visible = prevCharVis;
      group.visible = prevBackdropVis;
    }
  }

  function applyForScene({ adapter, sceneKey = '', worldContext = null, cameraFar = 180 }) {
    if (!adapter || adapter.descriptor?.isWorldMap) {
      active = false;
      yieldedByScene = false;
      syncVisibility();
      return;
    }
    // 尊重场景包自带专属背景：显式声明 worldBackdrop: false、自定义 renderPreset.background（纹理或纯色）、
    // hideCssSky: true（如自建 3D 天空穹顶/密闭暗室）或零脚本 environment.skyColor 时，宿主自动退让不叠加世界背景
    const desc = adapter.descriptor || {};
    const preset = adapter.renderPreset ?? desc.renderPreset ?? {};
    const explicitOpt = desc.worldBackdrop ?? desc.worldMap?.worldBackdrop;
    if (explicitOpt === true) {
      yieldedByScene = false;
    } else if (explicitOpt === false) {
      yieldedByScene = true;
    } else {
      const hasCustomBg = preset.background != null;
      const hidesSky = Boolean(preset.hideCssSky ?? desc.lighting?.hideCssSky);
      const hasCustomSkyColor = Boolean(desc.environment?.skyColor);
      yieldedByScene = hasCustomBg || hidesSky || hasCustomSkyColor;
    }
    active = true;

    // 精确计算场景本体包围盒（取 manifest.bounds 与实时几何 Box3 的并集，绝不穿模！）
    const bMin = new THREE.Vector3(-10, -0.8, -10);
    const bMax = new THREE.Vector3( 10,  10,   10);
    const mb = adapter.descriptor?.bounds;
    if (Array.isArray(mb?.min) && Array.isArray(mb?.max)) {
      bMin.fromArray(mb.min);
      bMax.fromArray(mb.max);
    }
    if (adapter.group) {
      adapter.group.updateMatrixWorld(true);
      const liveBox = new THREE.Box3().setFromObject(adapter.group);
      if (!liveBox.isEmpty() && Number.isFinite(liveBox.min.x) && liveBox.max.x - liveBox.min.x < 160) {
        bMin.x = Math.min(bMin.x, liveBox.min.x);
        bMin.z = Math.min(bMin.z, liveBox.min.z);
        bMax.x = Math.max(bMax.x, liveBox.max.x);
        bMax.z = Math.max(bMax.z, liveBox.max.z);
        bMin.y = Math.min(bMin.y, liveBox.min.y);
      }
    }

    const cx = (bMin.x + bMax.x) * 0.5;
    const cz = (bMin.z + bMax.z) * 0.5;
    const hx = Math.max(3.5, (bMax.x - bMin.x) * 0.5 + 0.12);
    const hz = Math.max(3.5, (bMax.z - bMin.z) * 0.5 + 0.12);
    const baseY = Math.min(bMin.y, -0.05) - 0.14;

    // 穹顶半径严守 camera.far 之内，防远裁剪面切断
    const domeScale = Math.max(0.22, Math.min(1.4, (cameraFar * 0.72) / 122));
    domeMesh.scale.setScalar(domeScale);
    apronMesh.position.set(cx, baseY, cz);
    apronUniforms.uCutCenter.value.set(cx, cz);
    apronUniforms.uCutHalf.value.set(hx, hz);

    const ctxTheme = worldContext?.theme || 'rainshore-town';
    const ctxZone = worldContext?.zoneKind || 'street';
    const ctxYaw = Number(worldContext?.yaw) || 0;

    const cap = sceneKey ? captures.get(sceneKey) : null;
    const useCap = Boolean(cap && cap.theme === ctxTheme);
    domeUniforms.uTheme.value = themeToIndex(ctxTheme);
    apronUniforms.uZoneKind.value = zoneToIndex(useCap ? cap.zoneKind : ctxZone);

    if (useCap) {
      domeUniforms.uCube.value = cap.rt.texture;
      domeUniforms.uHasCube.value = 1;
      domeUniforms.uYaw.value = -cap.yaw;
      domeUniforms.uCapturedNight.value = cap.capturedNight;
      apronUniforms.uCube.value = cap.rt.texture;
      apronUniforms.uHasCube.value = 1;
      apronUniforms.uYaw.value = -cap.yaw;
    } else {
      domeUniforms.uCube.value = dummyCube;
      domeUniforms.uHasCube.value = 0;
      domeUniforms.uYaw.value = -ctxYaw;
      domeUniforms.uCapturedNight.value = 0;
      apronUniforms.uCube.value = dummyCube;
      apronUniforms.uHasCube.value = 0;
      apronUniforms.uYaw.value = -ctxYaw;
    }

    syncVisibility();
  }

  function update(dt, { night = 0, rain = 0, cameraPos = null } = {}) {
    if (!group.visible) return;
    elapsed += dt;
    domeUniforms.uTime.value = elapsed;
    domeUniforms.uNight.value = night;
    domeUniforms.uRain.value = rain;
    apronUniforms.uTime.value = elapsed;
    apronUniforms.uNight.value = night;
    apronUniforms.uRain.value = rain;
    if (cameraPos) domeMesh.position.set(cameraPos.x, cameraPos.y * 0.15, cameraPos.z);
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    storeBackdropSettings({ enabled });
    syncVisibility();
    return getState();
  }

  function setBlurPreset(next) {
    if (!Object.hasOwn(BACKDROP_BLUR_PRESETS, next)) return getState();
    blurPreset = next;
    const v = BACKDROP_BLUR_PRESETS[blurPreset].value;
    domeUniforms.uBlur.value = v;
    apronUniforms.uBlur.value = v;
    storeBackdropSettings({ blur: blurPreset });
    return getState();
  }

  function getState() {
    return {
      enabled,
      blur: blurPreset,
      active,
      yieldedByScene,
      hasLiveCapture: domeUniforms.uHasCube.value > 0.5,
    };
  }

  function dispose() {
    for (const rec of captures.values()) rec?.rt?.dispose?.();
    captures.clear();
    dummyCube.dispose();
    domeGeo.dispose();
    domeMat.dispose();
    apronGeo.dispose();
    apronMat.dispose();
    scene.remove(group);
  }

  return {
    captureFromWorldMap,
    applyForScene,
    update,
    setEnabled,
    setBlurPreset,
    getState,
    dispose,
  };
}
