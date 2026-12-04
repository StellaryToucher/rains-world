// V5 电影级实时后处理管线（零外部依赖，完整兼容透明天空背景、3渲2 卡通材质与室内/旧主题 100% 零回归）
// 包含：深度重建螺旋采样 SSAO + 5+5 双边保边滤波 + 单级/3级 Dual-Kawase 多层 HDR 电影 Bloom +
//       真 3D 深度《八方旅人》移轴奶油散景 DoF（自动跟焦+焦外光斑）+ 像素级四区墨线/微调色 + 太阳投影空气微芒 + FXAA
import * as THREE from 'three';

const QUAD_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// 1. 深度重建螺旋采样 SSAO（最小深度差分法线，消除物体外轮廓黑边光晕）
const SSAO_FRAG = /* glsl */`
  uniform sampler2D tDepth;
  uniform mat4 uProj;
  uniform mat4 uProjInv;
  uniform vec2 uRes;
  uniform float uRadius;
  uniform float uBias;
  varying vec2 vUv;

  vec3 viewPosFromDepth(vec2 uv, float d) {
    vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec4 vp = uProjInv * clip;
    return vp.xyz / vp.w;
  }

  void main() {
    float dC = texture2D(tDepth, vUv).x;
    if (dC >= 0.9998) {
      gl_FragColor = vec4(1.0);
      return;
    }
    vec2 texel = 1.0 / uRes;
    vec3 P = viewPosFromDepth(vUv, dC);

    float dL = texture2D(tDepth, vUv - vec2(texel.x, 0.0)).x;
    float dR = texture2D(tDepth, vUv + vec2(texel.x, 0.0)).x;
    float dD = texture2D(tDepth, vUv - vec2(0.0, texel.y)).x;
    float dU = texture2D(tDepth, vUv + vec2(0.0, texel.y)).x;

    vec3 dx = (abs(dR - dC) < abs(dC - dL))
      ? (viewPosFromDepth(vUv + vec2(texel.x, 0.0), dR) - P)
      : (P - viewPosFromDepth(vUv - vec2(texel.x, 0.0), dL));
    vec3 dy = (abs(dU - dC) < abs(dC - dD))
      ? (viewPosFromDepth(vUv + vec2(0.0, texel.y), dU) - P)
      : (P - viewPosFromDepth(vUv - vec2(0.0, texel.y), dD));

    vec3 N = normalize(cross(dx, dy));

    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float ang0 = ign * 6.2831853;
    float ca = cos(ang0), sa = sin(ang0);

    vec3 up = abs(N.z) < 0.95 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
    vec3 T0 = normalize(cross(up, N));
    vec3 B0 = cross(N, T0);
    // 每像素仅算一次 sin/cos，直接旋转正交基 T/B，省去循环内 16 次 sin/cos/sqrt！
    vec3 T = T0 * ca + B0 * sa;
    vec3 B = B0 * ca - T0 * sa;

    // 精确预计算 16 采样黄金角半球向量（与原 sqrt((i+0.5)/16) & 2.3999632 六位小数严格等价！）
    vec3 kHemi[16];
    kHemi[ 0] = vec3( 0.064059,  0.164762, 0.984251);
    kHemi[ 1] = vec3(-0.274583, -0.135479, 0.951972);
    kHemi[ 2] = vec3( 0.379530, -0.110484, 0.918559);
    kHemi[ 3] = vec3(-0.242824,  0.399733, 0.883883);
    kHemi[ 4] = vec3(-0.103145, -0.520203, 0.847791);
    kHemi[ 5] = vec3( 0.472562,  0.347038, 0.810093);
    kHemi[ 6] = vec3(-0.633650,  0.068831, 0.770552);
    kHemi[ 7] = vec3( 0.451946, -0.514291, 0.728869);
    kHemi[ 8] = vec3( 0.015061,  0.728713, 0.684653);
    kHemi[ 9] = vec3(-0.532130, -0.557304, 0.637377);
    kHemi[10] = vec3( 0.808282,  0.054132, 0.586302);
    kHemi[11] = vec3(-0.662005,  0.529622, 0.530330);
    kHemi[12] = vec3( 0.135939, -0.873367, 0.467707);
    kHemi[13] = vec3( 0.508926,  0.764686, 0.395285);
    kHemi[14] = vec3(-0.924244, -0.228086, 0.306186);
    kHemi[15] = vec3( 0.863911, -0.471601, 0.200000);

    float p22 = uProj[2][2];
    float p32 = uProj[3][2];
    float occ = 0.0;
    for (int i = 0; i < 16; i++) {
      vec3 hemi = kHemi[i];
      vec3 sampleDir = T * hemi.x + B * hemi.y + N * hemi.z;
      vec3 sampleP = P + sampleDir * uRadius;

      vec4 offset = uProj * vec4(sampleP, 1.0);
      if (offset.w <= 0.0001) continue;
      vec2 sUv = (offset.xy / offset.w) * 0.5 + 0.5;
      float inB = step(0.0, sUv.x) * step(sUv.x, 1.0) * step(0.0, sUv.y) * step(sUv.y, 1.0);
      float sD = textureLod(tDepth, clamp(sUv, 0.001, 0.999), 0.0).x;
      float valid = inB * step(sD, 0.9997);
      // 标量解析反算视图 Z（等价于 viewPosFromDepth(sUv, sD).z，省去每像素 16 次 4×4 矩阵乘法！）
      float actualZ = -p32 / (sD * 2.0 - 1.0 + p22);

      float rangeCheck = smoothstep(0.0, 1.0, uRadius / (abs(P.z - actualZ) + 0.001));
      occ += (actualZ >= sampleP.z + uBias ? 1.0 : 0.0) * rangeCheck * valid;
    }

    float ao = clamp(1.0 - (occ / 16.0) * 1.15, 0.0, 1.0);
    gl_FragColor = vec4(vec3(ao), 1.0);
  }
`;

// 2. 可分离 5+5 深度感知双边滤波
const AO_BLUR_FRAG = /* glsl */`
  uniform sampler2D tAo;
  uniform sampler2D tDepth;
  uniform vec2 uDir;
  varying vec2 vUv;

  void main() {
    float cD = texture2D(tDepth, vUv).x;
    if (cD >= 0.9998) {
      gl_FragColor = vec4(1.0);
      return;
    }
    float sum = textureLod(tAo, vUv, 0.0).x;
    float wSum = 1.0;
    for (int i = -2; i <= 2; i++) {
      if (i == 0) continue;
      vec2 uv = clamp(vUv + float(i) * uDir, 0.001, 0.999);
      float d = textureLod(tDepth, uv, 0.0).x;
      float ao = textureLod(tAo, uv, 0.0).x;
      float wSpatial = exp(-float(i * i) * 0.28);
      float wDepth = exp(-abs(d - cD) * 950.0);
      float w = wSpatial * wDepth;
      sum += ao * w;
      wSum += w;
    }
    gl_FragColor = vec4(vec3(sum / max(0.0001, wSum)), 1.0);
  }
`;

// 3a. 传统单级高光提取 + 横向柔光高斯模糊（旧场景与室内默认走此路，逐像素零回归）
const BLOOM_H_FRAG = /* glsl */`
  uniform sampler2D tColor;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;

  vec3 extractBright(vec2 uv) {
    vec4 c = texture2D(tColor, uv);
    vec3 rgb = c.rgb;
    float br = max(rgb.r, max(rgb.g, rgb.b));
    float soft = clamp((br - uThreshold + 0.16) / 0.32, 0.0, 1.0);
    float contrib = max(0.0, br - uThreshold) + soft * soft * 0.18;
    return rgb * (contrib / max(0.0001, br));
  }

  void main() {
    vec3 sum = extractBright(vUv) * 0.227027;
    sum += (extractBright(vUv + vec2(uTexel.x * 1.4, 0.0)) + extractBright(vUv - vec2(uTexel.x * 1.4, 0.0))) * 0.316216;
    sum += (extractBright(vUv + vec2(uTexel.x * 3.3, 0.0)) + extractBright(vUv - vec2(uTexel.x * 3.3, 0.0))) * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const BLOOM_V_FRAG = /* glsl */`
  uniform sampler2D tBloom;
  uniform vec2 uTexel;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(tBloom, vUv).rgb * 0.227027;
    sum += (texture2D(tBloom, vUv + vec2(0.0, uTexel.y * 1.4)).rgb + texture2D(tBloom, vUv - vec2(0.0, uTexel.y * 1.4)).rgb) * 0.316216;
    sum += (texture2D(tBloom, vUv + vec2(0.0, uTexel.y * 3.3)).rgb + texture2D(tBloom, vUv - vec2(0.0, uTexel.y * 3.3)).rgb) * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// 3b. 电影级 3 级 Dual-Kawase 多层空气辉光（核心锐亮 + 中层柔晕 + 广域空气光晕 + Karis 防萤火虫噪点抑制！）
const KAWASE_PREFILTER_FRAG = /* glsl */`
  uniform sampler2D tColor;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;

  vec3 softExtract(vec2 uv) {
    vec3 rgb = min(texture2D(tColor, uv).rgb, vec3(7.5));
    float br = max(rgb.r, max(rgb.g, rgb.b));
    float knee = 0.28;
    float soft = clamp((br - uThreshold + knee) / max(0.001, 2.0 * knee), 0.0, 1.0);
    float contrib = max(0.0, br - uThreshold) + soft * soft * knee * 0.62;
    return rgb * (contrib / max(0.0001, br));
  }
  float karisW(vec3 c) {
    return 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * 0.35);
  }
  void main() {
    vec2 h = uTexel * 0.85;
    vec3 c0 = softExtract(vUv);
    vec3 c1 = softExtract(vUv + vec2(-h.x, -h.y));
    vec3 c2 = softExtract(vUv + vec2( h.x, -h.y));
    vec3 c3 = softExtract(vUv + vec2(-h.x,  h.y));
    vec3 c4 = softExtract(vUv + vec2( h.x,  h.y));
    float w0 = karisW(c0) * 2.0, w1 = karisW(c1), w2 = karisW(c2), w3 = karisW(c3), w4 = karisW(c4);
    vec3 outC = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) / max(0.0001, w0 + w1 + w2 + w3 + w4);
    gl_FragColor = vec4(outC, 1.0);
  }
`;

const KAWASE_DOWN_FRAG = /* glsl */`
  uniform sampler2D tSrc;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel * 1.05;
    vec3 sum = texture2D(tSrc, vUv).rgb * 4.0;
    sum += texture2D(tSrc, clamp(vUv + vec2(-o.x, -o.y), 0.002, 0.998)).rgb;
    sum += texture2D(tSrc, clamp(vUv + vec2( o.x, -o.y), 0.002, 0.998)).rgb;
    sum += texture2D(tSrc, clamp(vUv + vec2(-o.x,  o.y), 0.002, 0.998)).rgb;
    sum += texture2D(tSrc, clamp(vUv + vec2( o.x,  o.y), 0.002, 0.998)).rgb;
    gl_FragColor = vec4(sum * 0.125, 1.0);
  }
`;

const KAWASE_UP_FRAG = /* glsl */`
  uniform sampler2D tLow;
  uniform sampler2D tHigh;
  uniform vec2 uTexel;
  uniform float uMixLow;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel * 1.15;
    vec3 low = texture2D(tLow, clamp(vUv + vec2(-o.x * 2.0, 0.0), 0.002, 0.998)).rgb;
    low += texture2D(tLow, clamp(vUv + vec2( o.x * 2.0, 0.0), 0.002, 0.998)).rgb;
    low += texture2D(tLow, clamp(vUv + vec2(0.0, -o.y * 2.0), 0.002, 0.998)).rgb;
    low += texture2D(tLow, clamp(vUv + vec2(0.0,  o.y * 2.0), 0.002, 0.998)).rgb;
    low += texture2D(tLow, clamp(vUv + vec2(-o.x, -o.y), 0.002, 0.998)).rgb * 2.0;
    low += texture2D(tLow, clamp(vUv + vec2( o.x, -o.y), 0.002, 0.998)).rgb * 2.0;
    low += texture2D(tLow, clamp(vUv + vec2(-o.x,  o.y), 0.002, 0.998)).rgb * 2.0;
    low += texture2D(tLow, clamp(vUv + vec2( o.x,  o.y), 0.002, 0.998)).rgb * 2.0;
    low *= (1.0 / 12.0);
    vec3 high = texture2D(tHigh, vUv).rgb;
    gl_FragColor = vec4(high * 0.56 + low * uMixLow, 1.0);
  }
`;

// 4. 真 3D 深度《八方旅人》微缩移轴散景（半分辨率 CoC 预计算 + 16 采样黄金角奶油散景 Bokeh Gather）
const DOF_COC_FRAG = /* glsl */`
  uniform sampler2D tColor;
  uniform sampler2D tAo;
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  uniform float uFocusDist;
  uniform float uFocusRange;
  uniform float uTiltMix;
  uniform float uAoStrength;
  uniform vec3 uAoTintDay;
  uniform vec3 uAoTintNight;
  uniform float uNight;
  varying vec2 vUv;

  float linD(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(0.0001, uFar + uNear - z * (uFar - uNear));
  }

  void main() {
    vec4 base = texture2D(tColor, vUv);
    float d = texture2D(tDepth, vUv).r;
    float ao = texture2D(tAo, vUv).x;
    vec3 aoTint = mix(uAoTintDay, uAoTintNight, uNight * 0.65);
    vec3 aoF = mix(vec3(1.0), mix(aoTint, vec3(1.0), ao), uAoStrength * base.a);
    vec3 col = base.rgb * aoF;

    float cocDepth = 0.0;
    if (d >= 0.9997) {
      // 保护天穹太阳、弯月、星尘与新海诚云峰不过度糊化成雾团，保留温润大气焦外！
      cocDepth = 0.24;
    } else {
      float z = linD(d);
      float dz = abs(z - uFocusDist);
      float span = max(8.0, uFocusRange);
      // 前景略柔和不抢焦、远景自然化开成奶油散景，焦内保持 100% 锐利零糊
      float nearBias = z < uFocusDist ? 0.78 : 1.0;
      cocDepth = clamp((dz * nearBias - span * 0.48) / max(6.0, span * 1.55), 0.0, 1.0);
    }
    // 叠加微缩移轴镜头倾角（高空俯瞰大沙盘时同样拥有上/下边渐进微缩模型焦外！）
    float band = abs(vUv.y - 0.50);
    float cocTilt = smoothstep(0.20, 0.50, band);
    float coc = clamp(max(cocDepth, cocTilt * uTiltMix * 0.82) * 0.72 + (cocDepth * 0.65 + cocTilt * uTiltMix * 0.45) * 0.28, 0.0, 1.0);
    gl_FragColor = vec4(col, coc);
  }
`;

const DOF_BOKEH_FRAG = /* glsl */`
  uniform sampler2D tDofSrc;
  uniform vec2 uTexel;
  uniform float uMaxBlur;
  uniform float uBokehBoost;
  varying vec2 vUv;

  void main() {
    vec4 center = texture2D(tDofSrc, vUv);
    float cCoc = center.a;
    if (cCoc < 0.015) {
      gl_FragColor = center;
      return;
    }
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float ang0 = ign * 6.2831853;
    float ca = cos(ang0), sa = sin(ang0);
    // GLSL 列主序 mat2(ca, sa, -sa, ca) * v = (v.x*ca - v.y*sa, v.x*sa + v.y*ca)，与 cos/sin(theta+ang0) 严格等价！
    mat2 rotM = mat2(ca, sa, -sa, ca);
    vec2 stepRad = uTexel * (cCoc * uMaxBlur);

    // 精确预计算 16 采样黄金角 Vogel Disk
    vec2 kVogel[16];
    kVogel[ 0] = vec2( 0.064059,  0.164762);
    kVogel[ 1] = vec2(-0.274583, -0.135479);
    kVogel[ 2] = vec2( 0.379530, -0.110484);
    kVogel[ 3] = vec2(-0.242824,  0.399733);
    kVogel[ 4] = vec2(-0.103145, -0.520203);
    kVogel[ 5] = vec2( 0.472562,  0.347038);
    kVogel[ 6] = vec2(-0.633650,  0.068831);
    kVogel[ 7] = vec2( 0.451946, -0.514291);
    kVogel[ 8] = vec2( 0.015061,  0.728713);
    kVogel[ 9] = vec2(-0.532130, -0.557304);
    kVogel[10] = vec2( 0.808282,  0.054132);
    kVogel[11] = vec2(-0.662005,  0.529622);
    kVogel[12] = vec2( 0.135939, -0.873367);
    kVogel[13] = vec2( 0.508926,  0.764686);
    kVogel[14] = vec2(-0.924244, -0.228086);
    kVogel[15] = vec2( 0.863911, -0.471601);

    vec3 acc = center.rgb * 0.35;
    float wTot = 0.35;
    for (int i = 0; i < 16; i++) {
      vec2 off = (rotM * kVogel[i]) * stepRad;
      vec2 suv = clamp(vUv + off, 0.002, 0.998);
      vec4 s = texture2D(tDofSrc, suv);
      float cocW = smoothstep(0.02, 0.24, s.a) * 0.78 + 0.22;
      float br = max(s.r, max(s.g, s.b));
      float bokehW = 1.0 + smoothstep(0.88, 2.15, br) * uBokehBoost * s.a;
      float w = cocW * bokehW;
      acc += s.rgb * w;
      wTot += w;
    }
    gl_FragColor = vec4(acc / max(0.0001, wTot), cCoc);
  }
`;

// 5. 最终合成：FXAA + 像素级四区差异化三渲二墨线 + 真深度移轴散景混合 + 多层电影 Bloom + 太阳投影光晕 + 分区微调色
const COMPOSITE_FRAG = /* glsl */`
  uniform sampler2D tColor;
  uniform sampler2D tAo;
  uniform sampler2D tBloom;
  uniform sampler2D tDof;
  uniform sampler2D tNormal;
  uniform sampler2D tSolidDepth;
  uniform sampler2D tSceneDepth;
  uniform mat4 uInvViewProj;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform float uInkStrength;
  uniform vec3 uInkColor;
  uniform float uInkFadeNear;
  uniform float uInkFadeFar;
  uniform float uAoStrength;
  uniform vec3 uAoTintDay;
  uniform vec3 uAoTintNight;
  uniform float uBloomStrength;
  uniform float uVignette;
  uniform float uSaturation;
  uniform float uContrast;
  uniform float uTiltShift;
  uniform float uDofStrength;
  uniform float uFocusDist;
  uniform float uFocusRange;
  uniform float uTiltMix;
  uniform float uZoneFx;
  uniform float uExposureBias;
  uniform vec3 uZoneTint;
  uniform vec2 uSunScreen;
  uniform float uSunFacing;
  uniform float uSunHaze;
  uniform float uWarmGrade;
  uniform float uNight;
  varying vec2 vUv;

  float linD(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(0.0001, uFar + uNear - z * (uFar - uNear));
  }
  float luma(vec3 c) { return dot(sqrt(clamp(c, 0.0, 1.0)), vec3(0.299, 0.587, 0.114)); }

  vec3 worldPosFromDepth(vec2 uv, float d) {
    vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec4 wp = uInvViewProj * clip;
    return wp.xyz / max(0.00001, wp.w);
  }

  void main() {
    vec4 cM  = texture2D(tColor, vUv);
    vec4 cNW = texture2D(tColor, vUv + vec2(-uTexel.x,  uTexel.y));
    vec4 cNE = texture2D(tColor, vUv + vec2( uTexel.x,  uTexel.y));
    vec4 cSW = texture2D(tColor, vUv + vec2(-uTexel.x, -uTexel.y));
    vec4 cSE = texture2D(tColor, vUv + vec2( uTexel.x, -uTexel.y));

    float lM  = luma(cM.rgb);
    float lNW = luma(cNW.rgb);
    float lNE = luma(cNE.rgb);
    float lSW = luma(cSW.rgb);
    float lSE = luma(cSE.rgb);

    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));

    vec4 base = cM;
    if (lMax - lMin > max(0.035, lMax * 0.10)) {
      vec2 dir;
      dir.x = -((lNW + lNE) - (lSW + lSE));
      dir.y =  ((lNW + lSW) - (lNE + lSE));
      float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
      float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
      dir = clamp(dir * rcpDirMin, vec2(-6.0), vec2(6.0)) * uTexel;

      vec4 rgbA = 0.5 * (
        texture2D(tColor, vUv + dir * (1.0 / 3.0 - 0.5)) +
        texture2D(tColor, vUv + dir * (2.0 / 3.0 - 0.5))
      );
      vec4 rgbB = rgbA * 0.5 + 0.25 * (
        texture2D(tColor, vUv + dir * -0.5) +
        texture2D(tColor, vUv + dir *  0.5)
      );
      float lB = luma(rgbB.rgb);
      base = (lB < lMin || lB > lMax) ? rgbA : rgbB;
    }

    float dScene = texture2D(tSceneDepth, vUv).r;
    float hasWorld = step(dScene, 0.9996);

    // 像素级四区平滑权重（零额外 Pass，8~10m 跨块丝滑羽化，兼容一切未来拖入的新场景包！）
    float wNW = 1.0, wE = 0.0, wS = 0.0, wSE = 0.0;
    float zoneValid = 0.0;
    vec3 wp = vec3(0.0);
    if (uZoneFx > 0.5 && hasWorld > 0.5) {
      wp = worldPosFromDepth(vUv, dScene);
      float eastW  = smoothstep(38.0, 48.0, wp.x);
      float southW = smoothstep(38.0, 48.0, wp.z);
      wNW = (1.0 - eastW) * (1.0 - southW);
      wE  = eastW * (1.0 - southW);
      wS  = (1.0 - eastW) * southW;
      wSE = eastW * southW;
      // 仅对大世界 2x2 岛域内生效，远离天穹云海自动归零
      float inIsland = smoothstep(-58.0, -44.0, wp.x) * (1.0 - smoothstep(132.0, 148.0, wp.x))
                     * smoothstep(-58.0, -44.0, wp.z) * (1.0 - smoothstep(132.0, 148.0, wp.z));
      zoneValid = inIsland;
    }

    float ao = texture2D(tAo, vUv).x;
    vec3 aoTint = mix(uAoTintDay, uAoTintNight, uNight * 0.65);
    if (zoneValid > 0.01) {
      // 四区角落 AO 色温各显神通：NW 清透天蓝、E 深冷蓝钢、S 暖绛紫褐、SE 铜版画炭黑！
      vec3 zAoDay = wNW * uAoTintDay
                  + wE  * vec3(0.14, 0.24, 0.42)
                  + wS  * vec3(0.30, 0.20, 0.26)
                  + wSE * vec3(0.14, 0.14, 0.18);
      vec3 zAoNight = wNW * uAoTintNight
                    + wE  * vec3(0.03, 0.08, 0.18)
                    + wS  * vec3(0.14, 0.07, 0.08)
                    + wSE * vec3(0.06, 0.06, 0.08);
      aoTint = mix(aoTint, mix(zAoDay, zAoNight, uNight * 0.68), zoneValid);
    }
    vec3 aoFactor = mix(vec3(1.0), mix(aoTint, vec3(1.0), ao), uAoStrength * base.a);
    vec3 col = base.rgb * aoFactor;

    // 可选屏幕空间三渲二轮廓线（线性深度遮挡 + 远距/零权先退出省 8 次邻域采样 + 修复 pow 负底数 UB！）
    if (uInkStrength > 0.005) {
      float dSolid = texture2D(tSolidDepth, vUv).r;
      if (dSolid < 0.9994) {
        float zC = linD(dSolid);
        float zScene = dScene < 0.9998 ? linD(dScene) : 1e6;
        float fade = 1.0 - smoothstep(uInkFadeNear, uInkFadeFar, zC);
        if (fade > 0.002 && abs(zC - zScene) < max(0.35, zC * 0.012)) {
          float zInkStr = 1.0;
          vec3 zInkCol = uInkColor;
          if (zoneValid > 0.01) {
            float perStr = wNW * 1.00 + wE * 0.10 + wS * 0.46 + wSE * 0.70;
            vec3 perCol = wNW * uInkColor
                        + wE  * vec3(0.06, 0.16, 0.28)
                        + wS  * vec3(0.20, 0.10, 0.08)
                        + wSE * vec3(0.08, 0.08, 0.11);
            zInkStr = mix(1.0, perStr, zoneValid);
            zInkCol = mix(uInkColor, perCol, zoneValid);
          }
          if (zInkStr > 0.005) {
            vec2 o = uTexel * mix(0.85, 0.72, wSE * zoneValid);
            float z0 = linD(texture2D(tSolidDepth, vUv + vec2(-o.x, -o.y)).r);
            float z1 = linD(texture2D(tSolidDepth, vUv + vec2( o.x,  o.y)).r);
            float z2 = linD(texture2D(tSolidDepth, vUv + vec2( o.x, -o.y)).r);
            float z3 = linD(texture2D(tSolidDepth, vUv + vec2(-o.x,  o.y)).r);
            float dzA = z1 - z0;
            float dzB = z3 - z2;
            float dEdge = smoothstep(0.42, 1.25, sqrt(dzA * dzA + dzB * dzB) / max(1.0, zC * 0.075));

            vec3 n0 = texture2D(tNormal, vUv + vec2(-o.x, -o.y)).rgb * 2.0 - 1.0;
            vec3 n1 = texture2D(tNormal, vUv + vec2( o.x,  o.y)).rgb * 2.0 - 1.0;
            vec3 n2 = texture2D(tNormal, vUv + vec2( o.x, -o.y)).rgb * 2.0 - 1.0;
            vec3 n3 = texture2D(tNormal, vUv + vec2(-o.x,  o.y)).rgb * 2.0 - 1.0;
            vec3 dnA = n1 - n0;
            vec3 dnB = n3 - n2;
            float nEdge = smoothstep(0.58, 1.06, sqrt(dot(dnA, dnA) + dot(dnB, dnB)));

            float edge = clamp(max(dEdge * 0.88, nEdge * 0.56), 0.0, 1.0) * fade * uInkStrength * zInkStr * base.a;
            vec3 inkCol = mix(zInkCol, col * zInkCol * 1.45, 0.42);
            col = mix(col, inkCol, edge);
          }
        }
      }
    }

    // 真 3D 深度《八方旅人》移轴奶油散景合成（焦内建筑边缘 100% 锐利保护，焦内像素跳过 tDof 采样零画质折损！）
    if (uDofStrength > 0.005) {
      float fullCoc = 0.0;
      if (dScene >= 0.9997) {
        fullCoc = 0.24;
      } else {
        float z = linD(dScene);
        float dz = abs(z - uFocusDist);
        float span = max(8.0, uFocusRange);
        float nearBias = z < uFocusDist ? 0.78 : 1.0;
        fullCoc = clamp((dz * nearBias - span * 0.48) / max(6.0, span * 1.55), 0.0, 1.0);
      }
      float band = abs(vUv.y - 0.50);
      float cocTilt = smoothstep(0.20, 0.50, band);
      float coc = clamp(max(fullCoc, cocTilt * uTiltMix * 0.82) * 0.72 + (fullCoc * 0.65 + cocTilt * uTiltMix * 0.45) * 0.28, 0.0, 1.0);
      if (coc > 0.03) {
        vec4 dofS = texture2D(tDof, vUv);
        // 仅在自身已进入散景带时温和引入半分辨率邻域 CoC，严防焦内屋檐渗糊！
        float effCoc = mix(coc, max(coc, dofS.a * 0.72), smoothstep(0.03, 0.16, coc));
        float dofBlend = smoothstep(0.04, 0.34, effCoc) * clamp(uDofStrength, 0.0, 1.0) * 0.94;
        col = mix(col, dofS.rgb, dofBlend);
      }
    } else if (uTiltShift > 0.005) {
      float band = abs(vUv.y - 0.50);
      float coc = smoothstep(0.19, 0.52, band) * uTiltShift;
      if (coc > 0.01) {
        float rad = coc * 2.65;
        vec3 dofSum = col * 0.22;
        float wTot = 0.22;
        vec2 taps[8];
        taps[0] = vec2( 1.0,  0.0);
        taps[1] = vec2(-1.0,  0.0);
        taps[2] = vec2( 0.0,  1.0);
        taps[3] = vec2( 0.0, -1.0);
        taps[4] = vec2( 0.707,  0.707);
        taps[5] = vec2(-0.707,  0.707);
        taps[6] = vec2( 0.707, -0.707);
        taps[7] = vec2(-0.707, -0.707);
        for (int i = 0; i < 8; i++) {
          vec2 suv = clamp(vUv + taps[i] * uTexel * rad, 0.002, 0.998);
          vec3 sc = texture2D(tColor, suv).rgb;
          float sAo = texture2D(tAo, suv).x;
          vec3 sAoF = mix(vec3(1.0), mix(aoTint, vec3(1.0), sAo), uAoStrength * base.a);
          float hl = 1.0 + smoothstep(0.85, 1.8, max(sc.r, max(sc.g, sc.b))) * 0.45 * coc;
          dofSum += sc * sAoF * hl;
          wTot += hl;
        }
        col = mix(col, dofSum / wTot, clamp(coc * 0.92, 0.0, 0.92));
      }
    }

    // 叠加 HDR 多层空气辉光（分区轻微放大赛博霓虹与山城金檐空气晕染）
    float bloomZoneMult = 1.0;
    if (zoneValid > 0.01) {
      float zbm = wNW * 0.96 + wE * (1.16 + uNight * 0.14) + wS * (1.06 + uNight * 0.12) + wSE * (0.94 + uNight * 0.08);
      bloomZoneMult = mix(1.0, zbm, zoneValid);
    }
    vec3 bloom = texture2D(tBloom, vUv).rgb * uBloomStrength * bloomZoneMult;

    // 太阳方向投影空气光晕（随 24h 时钟与相机朝向自然呼应，绝不灰雾糊屏）
    if (uSunHaze > 0.005) {
      float sd = length((vUv - uSunScreen) * vec2(1.30, 1.0));
      float beam = exp(-sd * 2.05) * (0.55 + 0.45 * smoothstep(0.08, 0.92, vUv.y));
      vec3 hazeCol = mix(vec3(1.08, 0.86, 0.56), vec3(0.30, 0.48, 0.88), uNight);
      bloom += hazeCol * beam * uSunHaze * uSunFacing * 0.34 * base.a;
    }

    float outAlpha = clamp(base.a + max(bloom.r, max(bloom.g, bloom.b)) * 0.55, 0.0, 1.0);
    vec2 vc = vUv - 0.5;
    float vig = 1.0 - dot(vc, vc) * uVignette * base.a;
    vec3 straight = (col + bloom) * vig * uExposureBias * uZoneTint / max(outAlpha, 0.0001);

    // 全局 HD-2D 电影冷暗暖亮分离调色
    if (uWarmGrade > 0.005) {
      float lumG = dot(straight, vec3(0.2126, 0.7152, 0.0722));
      vec3 shdTone = mix(vec3(0.88, 0.94, 1.12), vec3(0.82, 0.90, 1.18), uNight);
      vec3 litTone = mix(vec3(1.08, 1.02, 0.92), vec3(1.02, 0.99, 1.04), uNight);
      vec3 grade = mix(shdTone, litTone, smoothstep(0.08, 0.72, lumG));
      straight = mix(straight, straight * grade, uWarmGrade);
    }

    // 像素级四区微调色（同框和谐不割裂，同时赋予每块一眼可辨的专属电影滤镜质感！）
    float effSat = uSaturation;
    float effCon = uContrast;
    if (zoneValid > 0.01) {
      float lumZ = dot(straight, vec3(0.2126, 0.7152, 0.0722));
      // NW 清透新海诚蓝白奶油 / E 冷钢赛博高反差 / S 暖琥珀雕塑 / SE 欧陆铜版古典克制
      vec3 zShd = wNW * vec3(0.97, 1.00, 1.05)
                + wE  * vec3(0.88, 0.96, 1.10)
                + wS  * vec3(1.04, 0.95, 0.90)
                + wSE * vec3(0.95, 0.95, 0.99);
      vec3 zLit = wNW * vec3(1.03, 1.01, 0.98)
                + wE  * vec3(0.96, 1.03, 1.07)
                + wS  * vec3(1.08, 1.01, 0.91)
                + wSE * vec3(1.02, 0.99, 0.95);
      vec3 zTint = mix(zShd, zLit, smoothstep(0.10, 0.74, lumZ));
      straight = mix(straight, straight * zTint, zoneValid * 0.72);
      float zSatDelta = wNW * 0.04 + wE * 0.05 + wS * 0.04 + wSE * (-0.07 * (1.0 - uNight * 0.55));
      float zConDelta = wNW * 0.00 + wE * 0.07 + wS * 0.05 + wSE * 0.08;
      effSat += zSatDelta * zoneValid;
      effCon += zConDelta * zoneValid;
    }

    if (abs(effSat - 1.0) > 0.001) {
      float gray = dot(straight, vec3(0.2126, 0.7152, 0.0722));
      straight = max(vec3(0.0), mix(vec3(gray), straight, effSat));
    }
    if (abs(effCon - 1.0) > 0.001) {
      straight = max(vec3(0.0), (straight - 0.18) * effCon + 0.18);
    }
    gl_FragColor = vec4(straight, outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <premultiplied_alpha_fragment>
  }
`;

const DEFAULT_POST_CFG = {
  aoStrength: 0.40,
  aoRadius: 0.46,
  aoBias: 0.022,
  aoScale: 0.55,
  aoTintDay: [0.44, 0.34, 0.28],
  aoTintNight: [0.28, 0.30, 0.44],
  bloomThreshold: 1.25,
  bloomNightShift: 0.09,
  bloomStrength: 0.14,
  bloomNightBoost: 0.12,
  bloomMultiMip: 0,
  vignette: 0.10,
  saturation: 1.0,
  contrast: 1.0,
  inkOutline: 0,
  inkColor: [0.17, 0.09, 0.23],
  inkFadeNear: 68.0,
  inkFadeFar: 180.0,
  tiltShift: 0,
  dofStrength: 0,
  dofFocusDist: 120.0,
  dofFocusRange: 48.0,
  dofMaxBlur: 10.5,
  dofTiltMix: 0.36,
  dofBokehBoost: 0.85,
  zoneFx: 0,
  sunHaze: 0,
  warmGrade: 0,
};

function finiteOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function toTintVec3(v, fallback) {
  if (Array.isArray(v) && v.length >= 3 && v.every(n => typeof n === 'number' && Number.isFinite(n))) {
    return new THREE.Vector3(v[0], v[1], v[2]);
  }
  if (typeof v === 'string' || typeof v === 'number' || v?.isColor) {
    const c = new THREE.Color(v);
    return new THREE.Vector3(c.r, c.g, c.b);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function solidTex(r, g, b, a = 255) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

export function createPostPipeline(renderer, camera, hasHDR) {
  const rtType = hasHDR ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const aoFormat = renderer.capabilities.isWebGL2 ? THREE.RedFormat : THREE.RGBAFormat;

  function makeRT(w, h, { depth = false, type = rtType, format = THREE.RGBAFormat } = {}) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format,
      type,
      depthBuffer: depth,
      stencilBuffer: false,
    });
    if (depth) {
      const dt = new THREE.DepthTexture(w, h);
      dt.type = THREE.UnsignedIntType;
      dt.minFilter = THREE.NearestFilter;
      dt.magFilter = THREE.NearestFilter;
      rt.depthTexture = dt;
    }
    return rt;
  }

  let pw = 1280, ph = 720;
  const sceneRT = makeRT(pw, ph, { depth: true });
  const aoRT = makeRT(960, 540, { type: THREE.UnsignedByteType, format: aoFormat });
  const aoBlurRT = makeRT(960, 540, { type: THREE.UnsignedByteType, format: aoFormat });
  const bloomRT1 = makeRT(512, 288);
  const bloomRT2 = makeRT(512, 288);

  // 惰性分配的高级电影级 RT（旧场景/室内零额外显存占用；dofCocRT 与 bloomM1 生命周期严格错开，复用同一半分辨率 RT 省 5.6 MiB！）
  let halfSharedRT = null;
  let bloomM1 = null, bloomM2 = null, bloomM3 = null, bloomUp2 = null, bloomUp1 = null;
  let dofCocRT = null, dofBlurRT = null;
  let normalRT = null;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();

  const ssaoMat = new THREE.ShaderMaterial({
    uniforms: {
      tDepth:   { value: sceneRT.depthTexture },
      uProj:    { value: new THREE.Matrix4() },
      uProjInv: { value: new THREE.Matrix4() },
      uRes:     { value: new THREE.Vector2(960, 540) },
      uRadius:  { value: 0.46 },
      uBias:    { value: 0.022 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: SSAO_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  let aoTexelX = 1 / 960, aoTexelY = 1 / 540;
  const aoBlurMat = new THREE.ShaderMaterial({
    uniforms: {
      tAo:    { value: aoRT.texture },
      tDepth: { value: sceneRT.depthTexture },
      uDir:   { value: new THREE.Vector2(aoTexelX, 0) },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: AO_BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const bloomHMat = new THREE.ShaderMaterial({
    uniforms: {
      tColor:     { value: sceneRT.texture },
      uTexel:     { value: new THREE.Vector2(1 / 512, 1 / 288) },
      uThreshold: { value: 1.25 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: BLOOM_H_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const bloomVMat = new THREE.ShaderMaterial({
    uniforms: {
      tBloom: { value: bloomRT1.texture },
      uTexel: { value: new THREE.Vector2(1 / 512, 1 / 288) },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: BLOOM_V_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const kawasePrefilterMat = new THREE.ShaderMaterial({
    uniforms: {
      tColor:     { value: sceneRT.texture },
      uTexel:     { value: new THREE.Vector2(1 / pw, 1 / ph) },
      uThreshold: { value: 0.85 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: KAWASE_PREFILTER_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const kawaseDownMat = new THREE.ShaderMaterial({
    uniforms: {
      tSrc:   { value: null },
      uTexel: { value: new THREE.Vector2(1 / 640, 1 / 360) },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: KAWASE_DOWN_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const kawaseUpMat = new THREE.ShaderMaterial({
    uniforms: {
      tLow:    { value: null },
      tHigh:   { value: null },
      uTexel:  { value: new THREE.Vector2(1 / 320, 1 / 180) },
      uMixLow: { value: 0.65 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: KAWASE_UP_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const dofCocMat = new THREE.ShaderMaterial({
    uniforms: {
      tColor:       { value: sceneRT.texture },
      tAo:          { value: aoBlurRT.texture },
      tDepth:       { value: sceneRT.depthTexture },
      uNear:        { value: 0.5 },
      uFar:         { value: 1600 },
      uFocusDist:   { value: 120 },
      uFocusRange:  { value: 48 },
      uTiltMix:     { value: 0.36 },
      uAoStrength:  { value: 0.40 },
      uAoTintDay:   { value: toTintVec3(DEFAULT_POST_CFG.aoTintDay, DEFAULT_POST_CFG.aoTintDay) },
      uAoTintNight: { value: toTintVec3(DEFAULT_POST_CFG.aoTintNight, DEFAULT_POST_CFG.aoTintNight) },
      uNight:       { value: 0 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: DOF_COC_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const dofBokehMat = new THREE.ShaderMaterial({
    uniforms: {
      tDofSrc:     { value: null },
      uTexel:      { value: new THREE.Vector2(2 / pw, 2 / ph) },
      uMaxBlur:    { value: 5.5 },
      uBokehBoost: { value: 0.85 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: DOF_BOKEH_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const whiteTex = solidTex(255, 255, 255, 255);
  const blackTex = solidTex(0, 0, 0, 255);
  const normMat = new THREE.MeshNormalMaterial();
  const invViewProjMat = new THREE.Matrix4();
  let cfg = { ...DEFAULT_POST_CFG };

  const dyn = {
    focusDist: null,
    focusRange: null,
    dofStrength: null,
    dofMaxBlur: null,
    dofTiltMix: null,
    bloomStrength: null,
    bloomThreshold: null,
    aoStrength: null,
    vignette: null,
    saturation: null,
    contrast: null,
    warmGrade: null,
    sunHaze: null,
    sunFacing: 1.0,
    exposureBias: 1.0,
  };

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tColor:         { value: sceneRT.texture },
      tAo:            { value: aoBlurRT.texture },
      tBloom:         { value: bloomRT2.texture },
      tDof:           { value: blackTex },
      tNormal:        { value: whiteTex },
      tSolidDepth:    { value: whiteTex },
      tSceneDepth:    { value: sceneRT.depthTexture },
      uInvViewProj:   { value: invViewProjMat },
      uTexel:         { value: new THREE.Vector2(1 / pw, 1 / ph) },
      uNear:          { value: 0.1 },
      uFar:           { value: 500 },
      uInkStrength:   { value: 0 },
      uInkColor:      { value: toTintVec3(DEFAULT_POST_CFG.inkColor, DEFAULT_POST_CFG.inkColor) },
      uInkFadeNear:   { value: DEFAULT_POST_CFG.inkFadeNear },
      uInkFadeFar:    { value: DEFAULT_POST_CFG.inkFadeFar },
      uAoStrength:    { value: DEFAULT_POST_CFG.aoStrength },
      uAoTintDay:     { value: toTintVec3(DEFAULT_POST_CFG.aoTintDay, DEFAULT_POST_CFG.aoTintDay) },
      uAoTintNight:   { value: toTintVec3(DEFAULT_POST_CFG.aoTintNight, DEFAULT_POST_CFG.aoTintNight) },
      uBloomStrength: { value: DEFAULT_POST_CFG.bloomStrength },
      uVignette:      { value: DEFAULT_POST_CFG.vignette },
      uSaturation:    { value: DEFAULT_POST_CFG.saturation },
      uContrast:      { value: DEFAULT_POST_CFG.contrast },
      uTiltShift:     { value: DEFAULT_POST_CFG.tiltShift },
      uDofStrength:   { value: 0 },
      uFocusDist:     { value: DEFAULT_POST_CFG.dofFocusDist },
      uFocusRange:    { value: DEFAULT_POST_CFG.dofFocusRange },
      uTiltMix:       { value: DEFAULT_POST_CFG.dofTiltMix },
      uZoneFx:        { value: 0 },
      uExposureBias:  { value: 1.0 },
      uZoneTint:      { value: new THREE.Vector3(1, 1, 1) },
      uSunScreen:     { value: new THREE.Vector2(0.14, 0.92) },
      uSunFacing:     { value: 1.0 },
      uSunHaze:       { value: DEFAULT_POST_CFG.sunHaze },
      uWarmGrade:     { value: DEFAULT_POST_CFG.warmGrade },
      uNight:         { value: 0 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: COMPOSITE_FRAG,
    toneMapped: true,
    premultipliedAlpha: true,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });

  function ensureNormalRT() {
    if (!normalRT) normalRT = makeRT(pw, ph, { depth: true, type: THREE.UnsignedByteType });
    return normalRT;
  }

  function ensureHalfSharedRT() {
    const w1 = Math.max(2, Math.round(pw * 0.50)), h1 = Math.max(2, Math.round(ph * 0.50));
    if (!halfSharedRT) halfSharedRT = makeRT(w1, h1);
    return { rt: halfSharedRT, w1, h1 };
  }

  function ensureKawaseRTs() {
    const { rt, w1, h1 } = ensureHalfSharedRT();
    const w2 = Math.max(2, Math.round(w1 * 0.50)), h2 = Math.max(2, Math.round(h1 * 0.50));
    const w3 = Math.max(2, Math.round(w2 * 0.50)), h3 = Math.max(2, Math.round(h2 * 0.50));
    if (!bloomM1) {
      bloomM1 = rt;
      bloomM2 = makeRT(w2, h2);
      bloomM3 = makeRT(w3, h3);
      bloomUp2 = makeRT(w2, h2);
      bloomUp1 = makeRT(w1, h1);
    }
    return { w1, h1, w2, h2, w3, h3 };
  }

  function ensureDofRTs() {
    const { rt, w1: dw, h1: dh } = ensureHalfSharedRT();
    if (!dofCocRT) {
      dofCocRT = rt;
      dofBlurRT = makeRT(dw, dh);
    }
    return { dw, dh };
  }

  function setInkStyle(strength, color) {
    if (typeof strength === 'number' && Number.isFinite(strength)) {
      cfg.inkOutline = Math.max(0, Math.min(1.2, strength));
      compositeMat.uniforms.uInkStrength.value = cfg.inkOutline;
    }
    if (color !== undefined) {
      compositeMat.uniforms.uInkColor.value.copy(toTintVec3(color, DEFAULT_POST_CFG.inkColor));
    }
  }

  function resetDynamic() {
    dyn.focusDist = null;
    dyn.focusRange = null;
    dyn.dofStrength = null;
    dyn.dofMaxBlur = null;
    dyn.dofTiltMix = null;
    dyn.bloomStrength = null;
    dyn.bloomThreshold = null;
    dyn.aoStrength = null;
    dyn.vignette = null;
    dyn.saturation = null;
    dyn.contrast = null;
    dyn.warmGrade = null;
    dyn.sunHaze = null;
    dyn.sunFacing = 1.0;
    dyn.exposureBias = 1.0;
    compositeMat.uniforms.uSunScreen.value.set(0.14, 0.92);
    compositeMat.uniforms.uSunFacing.value = 1.0;
    compositeMat.uniforms.uExposureBias.value = 1.0;
    compositeMat.uniforms.uZoneTint.value.set(1, 1, 1);
  }

  function setDynamicParams(p = {}) {
    if (!p || typeof p !== 'object') return;
    if (typeof p.focusDist === 'number' && Number.isFinite(p.focusDist)) dyn.focusDist = Math.max(2, p.focusDist);
    if (typeof p.focusRange === 'number' && Number.isFinite(p.focusRange)) dyn.focusRange = Math.max(4, p.focusRange);
    if (typeof p.dofStrength === 'number' && Number.isFinite(p.dofStrength)) dyn.dofStrength = Math.max(0, Math.min(1.5, p.dofStrength));
    if (typeof p.dofMaxBlur === 'number' && Number.isFinite(p.dofMaxBlur)) dyn.dofMaxBlur = Math.max(1, Math.min(24, p.dofMaxBlur));
    if (typeof p.dofTiltMix === 'number' && Number.isFinite(p.dofTiltMix)) dyn.dofTiltMix = Math.max(0, Math.min(1, p.dofTiltMix));
    if (typeof p.bloomStrength === 'number' && Number.isFinite(p.bloomStrength)) dyn.bloomStrength = Math.max(0, Math.min(3, p.bloomStrength));
    if (typeof p.bloomThreshold === 'number' && Number.isFinite(p.bloomThreshold)) dyn.bloomThreshold = Math.max(0.05, Math.min(10, p.bloomThreshold));
    if (typeof p.aoStrength === 'number' && Number.isFinite(p.aoStrength)) dyn.aoStrength = Math.max(0, Math.min(2, p.aoStrength));
    if (typeof p.vignette === 'number' && Number.isFinite(p.vignette)) dyn.vignette = Math.max(0, Math.min(1.5, p.vignette));
    if (typeof p.saturation === 'number' && Number.isFinite(p.saturation)) dyn.saturation = Math.max(0, Math.min(3, p.saturation));
    if (typeof p.contrast === 'number' && Number.isFinite(p.contrast)) dyn.contrast = Math.max(0.2, Math.min(3, p.contrast));
    if (typeof p.warmGrade === 'number' && Number.isFinite(p.warmGrade)) dyn.warmGrade = Math.max(0, Math.min(1, p.warmGrade));
    if (typeof p.sunHaze === 'number' && Number.isFinite(p.sunHaze)) dyn.sunHaze = Math.max(0, Math.min(1.5, p.sunHaze));
    if (typeof p.sunFacing === 'number' && Number.isFinite(p.sunFacing)) {
      dyn.sunFacing = Math.max(0, Math.min(1.5, p.sunFacing));
      compositeMat.uniforms.uSunFacing.value = dyn.sunFacing;
    }
    if (Array.isArray(p.sunScreen) && p.sunScreen.length >= 2) {
      compositeMat.uniforms.uSunScreen.value.set(p.sunScreen[0], p.sunScreen[1]);
    }
    if (typeof p.exposureBias === 'number' && Number.isFinite(p.exposureBias)) {
      dyn.exposureBias = Math.max(0.7, Math.min(1.35, p.exposureBias));
      compositeMat.uniforms.uExposureBias.value = dyn.exposureBias;
    }
    if (Array.isArray(p.zoneTint) && p.zoneTint.length >= 3) {
      compositeMat.uniforms.uZoneTint.value.set(p.zoneTint[0], p.zoneTint[1], p.zoneTint[2]);
    }
  }

  function setConfig(next = {}) {
    const src = next && typeof next === 'object' ? next : {};
    resetDynamic();
    cfg = {
      aoStrength: Math.max(0, Math.min(2, finiteOr(src.aoStrength, DEFAULT_POST_CFG.aoStrength))),
      aoRadius: Math.max(0.02, Math.min(8, finiteOr(src.aoRadius, DEFAULT_POST_CFG.aoRadius))),
      aoBias: Math.max(0, Math.min(1, finiteOr(src.aoBias, DEFAULT_POST_CFG.aoBias))),
      aoScale: Math.max(0.30, Math.min(0.75, finiteOr(src.aoScale, DEFAULT_POST_CFG.aoScale))),
      aoTintDay: src.aoTintDay ?? src.aoTint ?? DEFAULT_POST_CFG.aoTintDay,
      aoTintNight: src.aoTintNight ?? src.aoTint ?? DEFAULT_POST_CFG.aoTintNight,
      bloomThreshold: Math.max(0.05, Math.min(10, finiteOr(src.bloomThreshold, DEFAULT_POST_CFG.bloomThreshold))),
      bloomNightShift: finiteOr(src.bloomNightShift, DEFAULT_POST_CFG.bloomNightShift),
      bloomStrength: Math.max(0, Math.min(3, finiteOr(src.bloomStrength, DEFAULT_POST_CFG.bloomStrength))),
      bloomNightBoost: finiteOr(src.bloomNightBoost, DEFAULT_POST_CFG.bloomNightBoost),
      bloomMultiMip: src.bloomMultiMip ? 1 : 0,
      vignette: Math.max(0, Math.min(1.5, finiteOr(src.vignette, DEFAULT_POST_CFG.vignette))),
      saturation: Math.max(0, Math.min(3, finiteOr(src.saturation, DEFAULT_POST_CFG.saturation))),
      contrast: Math.max(0.2, Math.min(3, finiteOr(src.contrast, DEFAULT_POST_CFG.contrast))),
      inkOutline: Math.max(0, Math.min(1.2, finiteOr(src.inkOutline, DEFAULT_POST_CFG.inkOutline))),
      inkColor: src.inkColor ?? DEFAULT_POST_CFG.inkColor,
      inkFadeNear: Math.max(5, finiteOr(src.inkFadeNear, DEFAULT_POST_CFG.inkFadeNear)),
      inkFadeFar: Math.max(20, finiteOr(src.inkFadeFar, DEFAULT_POST_CFG.inkFadeFar)),
      tiltShift: Math.max(0, Math.min(1.5, finiteOr(src.tiltShift, DEFAULT_POST_CFG.tiltShift))),
      dofStrength: Math.max(0, Math.min(1.5, finiteOr(src.dofStrength, DEFAULT_POST_CFG.dofStrength))),
      dofFocusDist: Math.max(2, finiteOr(src.dofFocusDist, DEFAULT_POST_CFG.dofFocusDist)),
      dofFocusRange: Math.max(4, finiteOr(src.dofFocusRange, DEFAULT_POST_CFG.dofFocusRange)),
      dofMaxBlur: Math.max(1, Math.min(24, finiteOr(src.dofMaxBlur, DEFAULT_POST_CFG.dofMaxBlur))),
      dofTiltMix: Math.max(0, Math.min(1, finiteOr(src.dofTiltMix, DEFAULT_POST_CFG.dofTiltMix))),
      dofBokehBoost: Math.max(0, Math.min(2.5, finiteOr(src.dofBokehBoost, DEFAULT_POST_CFG.dofBokehBoost))),
      zoneFx: src.zoneFx ? 1 : 0,
      sunHaze: Math.max(0, Math.min(1.5, finiteOr(src.sunHaze, DEFAULT_POST_CFG.sunHaze))),
      warmGrade: Math.max(0, Math.min(1.0, finiteOr(src.warmGrade, DEFAULT_POST_CFG.warmGrade))),
    };
    ssaoMat.uniforms.uRadius.value = cfg.aoRadius;
    ssaoMat.uniforms.uBias.value = cfg.aoBias;
    compositeMat.uniforms.uAoStrength.value = cfg.aoStrength;
    compositeMat.uniforms.uAoTintDay.value.copy(toTintVec3(cfg.aoTintDay, DEFAULT_POST_CFG.aoTintDay));
    compositeMat.uniforms.uAoTintNight.value.copy(toTintVec3(cfg.aoTintNight, DEFAULT_POST_CFG.aoTintNight));
    dofCocMat.uniforms.uAoTintDay.value.copy(compositeMat.uniforms.uAoTintDay.value);
    dofCocMat.uniforms.uAoTintNight.value.copy(compositeMat.uniforms.uAoTintNight.value);
    compositeMat.uniforms.uVignette.value = cfg.vignette;
    compositeMat.uniforms.uSaturation.value = cfg.saturation;
    compositeMat.uniforms.uContrast.value = cfg.contrast;
    compositeMat.uniforms.uInkStrength.value = cfg.inkOutline;
    compositeMat.uniforms.uInkColor.value.copy(toTintVec3(cfg.inkColor, DEFAULT_POST_CFG.inkColor));
    compositeMat.uniforms.uInkFadeNear.value = cfg.inkFadeNear;
    compositeMat.uniforms.uInkFadeFar.value = cfg.inkFadeFar;
    compositeMat.uniforms.uTiltShift.value = cfg.tiltShift;
    compositeMat.uniforms.uDofStrength.value = cfg.dofStrength;
    compositeMat.uniforms.uFocusDist.value = cfg.dofFocusDist;
    compositeMat.uniforms.uFocusRange.value = cfg.dofFocusRange;
    compositeMat.uniforms.uTiltMix.value = cfg.dofTiltMix;
    compositeMat.uniforms.uZoneFx.value = cfg.zoneFx;
    compositeMat.uniforms.uSunHaze.value = cfg.sunHaze;
    compositeMat.uniforms.uWarmGrade.value = cfg.warmGrade;
    const aw = Math.max(2, Math.round(pw * cfg.aoScale));
    const ah = Math.max(2, Math.round(ph * cfg.aoScale));
    if (aoRT.width !== aw || aoRT.height !== ah) {
      aoRT.setSize(aw, ah);
      aoBlurRT.setSize(aw, ah);
      aoTexelX = 1 / aw;
      aoTexelY = 1 / ah;
      ssaoMat.uniforms.uRes.value.set(aw, ah);
      aoBlurMat.uniforms.uDir.value.set(aoTexelX, 0);
    }
  }

  const quad = new THREE.Mesh(quadGeo, ssaoMat);
  quad.frustumCulled = false;
  quadScene.add(quad);

  const tmpDrawBuf = new THREE.Vector2();
  function setSize(w, h) {
    renderer.getDrawingBufferSize(tmpDrawBuf);
    const nextPw = Math.max(2, tmpDrawBuf.x || Math.floor(w * renderer.getPixelRatio()));
    const nextPh = Math.max(2, tmpDrawBuf.y || Math.floor(h * renderer.getPixelRatio()));
    const sizeChanged = nextPw !== pw || nextPh !== ph;
    pw = nextPw;
    ph = nextPh;
    const aw = Math.max(2, Math.round(pw * cfg.aoScale)), ah = Math.max(2, Math.round(ph * cfg.aoScale));
    const bw = Math.max(2, Math.round(pw * 0.42)), bh = Math.max(2, Math.round(ph * 0.42));

    if (sizeChanged || sceneRT.width !== pw || sceneRT.height !== ph) {
      sceneRT.setSize(pw, ph);
      if (sceneRT.depthTexture) {
        sceneRT.depthTexture.image.width = pw;
        sceneRT.depthTexture.image.height = ph;
        sceneRT.depthTexture.needsUpdate = true;
      }
    }
    if (normalRT && (normalRT.width !== pw || normalRT.height !== ph)) {
      normalRT.setSize(pw, ph);
      if (normalRT.depthTexture) {
        normalRT.depthTexture.image.width = pw;
        normalRT.depthTexture.image.height = ph;
        normalRT.depthTexture.needsUpdate = true;
      }
    }
    if (halfSharedRT) {
      const w1 = Math.max(2, Math.round(pw * 0.50)), h1 = Math.max(2, Math.round(ph * 0.50));
      if (halfSharedRT.width !== w1 || halfSharedRT.height !== h1) halfSharedRT.setSize(w1, h1);
    }
    if (bloomM2) {
      const w1 = Math.max(2, Math.round(pw * 0.50)), h1 = Math.max(2, Math.round(ph * 0.50));
      const w2 = Math.max(2, Math.round(w1 * 0.50)), h2 = Math.max(2, Math.round(h1 * 0.50));
      const w3 = Math.max(2, Math.round(w2 * 0.50)), h3 = Math.max(2, Math.round(h2 * 0.50));
      if (bloomUp1.width !== w1 || bloomUp1.height !== h1) {
        bloomM2.setSize(w2, h2);
        bloomM3.setSize(w3, h3);
        bloomUp2.setSize(w2, h2);
        bloomUp1.setSize(w1, h1);
      }
    }
    if (dofBlurRT) {
      const dw = Math.max(2, Math.round(pw * 0.50)), dh = Math.max(2, Math.round(ph * 0.50));
      if (dofBlurRT.width !== dw || dofBlurRT.height !== dh) {
        dofBlurRT.setSize(dw, dh);
      }
    }
    if (aoRT.width !== aw || aoRT.height !== ah) {
      aoRT.setSize(aw, ah);
      aoBlurRT.setSize(aw, ah);
    }
    if (bloomRT1.width !== bw || bloomRT1.height !== bh) {
      bloomRT1.setSize(bw, bh);
      bloomRT2.setSize(bw, bh);
    }

    aoTexelX = 1 / aw;
    aoTexelY = 1 / ah;
    ssaoMat.uniforms.uRes.value.set(aw, ah);
    aoBlurMat.uniforms.uDir.value.set(aoTexelX, 0);
    bloomHMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
    bloomVMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
    kawasePrefilterMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
    compositeMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
  }

  const hiddenInkScratch = [];
  const prevInkClearCol = new THREE.Color();
  function render(scene, nightAmt = 0, afterScene = null) {
    // 禁用 Three.js 全屏四边形 Pass 的隐式 autoClear（主场景与法线 Pass 显式清一次，全屏覆写 Pass 零冗余清屏！）
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
    // 1) 主场景渲染至高清 HDR + 深度缓冲
    renderer.setRenderTarget(sceneRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    if (afterScene) afterScene(renderer, camera);

    // 更新全局深度线性化参数与世界反算矩阵
    compositeMat.uniforms.uNear.value = camera.near;
    compositeMat.uniforms.uFar.value = camera.far;
    if (cfg.zoneFx > 0.5) {
      invViewProjMat.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    }

    // 1.5) 可选三渲二建筑轮廓线法线深度通道（try/finally 保护可见性与阴影标记状态！）
    if (cfg.inkOutline > 0.005) {
      const nRT = ensureNormalRT();
      hiddenInkScratch.length = 0;
      const walkInk = (o) => {
        if (!o.visible) return;
        const ud = o.userData;
        const skip = ud?.skipInkOutline || ud?.isFoliage || ud?.isPickVolume || ud?.isPickLayer || ud?.isPropPick || ud?.isAvatar
          || o.isPoints || o.isLine || o.isSprite
          || (o.isMesh && o.material && !Array.isArray(o.material) && o.material.transparent
            && (o.material.depthWrite === false || (o.material.opacity ?? 1) < 0.55 || (o.material.alphaTest ?? 0) > 0.01));
        if (skip) {
          o.visible = false;
          hiddenInkScratch.push(o);
          return;
        }
        const kids = o.children;
        for (let i = 0; i < kids.length; i++) walkInk(kids[i]);
      };
      walkInk(scene);
      const prevShadow = renderer.shadowMap.autoUpdate;
      const prevShadowNeeds = renderer.shadowMap.needsUpdate;
      const prevOverride = scene.overrideMaterial;
      const prevRT = renderer.getRenderTarget();
      renderer.getClearColor(prevInkClearCol);
      const prevClearAlpha = renderer.getClearAlpha();
      try {
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = false;
        scene.overrideMaterial = normMat;
        renderer.setRenderTarget(nRT);
        renderer.setClearColor(0x8080ff, 1);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
      } finally {
        scene.overrideMaterial = prevOverride;
        renderer.shadowMap.autoUpdate = prevShadow;
        renderer.shadowMap.needsUpdate = prevShadowNeeds;
        renderer.setClearColor(prevInkClearCol, prevClearAlpha);
        renderer.setRenderTarget(prevRT);
        for (let i = 0; i < hiddenInkScratch.length; i++) hiddenInkScratch[i].visible = true;
        hiddenInkScratch.length = 0;
      }

      compositeMat.uniforms.tNormal.value = nRT.texture;
      compositeMat.uniforms.tSolidDepth.value = nRT.depthTexture;
      compositeMat.uniforms.tSceneDepth.value = sceneRT.depthTexture;
    }

    // 2) SSAO 空间角落遮蔽与可分离 5+5 双边保边模糊
    const effAo = dyn.aoStrength ?? cfg.aoStrength;
    if (effAo > 0.001) {
      ssaoMat.uniforms.uProj.value.copy(camera.projectionMatrix);
      ssaoMat.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
      quad.material = ssaoMat;
      renderer.setRenderTarget(aoRT);
      renderer.render(quadScene, orthoCam);

      quad.material = aoBlurMat;
      aoBlurMat.uniforms.tAo.value = aoRT.texture;
      aoBlurMat.uniforms.uDir.value.set(aoTexelX, 0);
      renderer.setRenderTarget(aoBlurRT);
      renderer.render(quadScene, orthoCam);

      aoBlurMat.uniforms.tAo.value = aoBlurRT.texture;
      aoBlurMat.uniforms.uDir.value.set(0, aoTexelY);
      renderer.setRenderTarget(aoRT);
      renderer.render(quadScene, orthoCam);
      compositeMat.uniforms.tAo.value = aoRT.texture;
    } else {
      compositeMat.uniforms.tAo.value = whiteTex;
    }

    // 2.5) 真 3D 深度《八方旅人》移轴奶油散景（仅 dofStrength > 0 时激活，室内零开销！）
    const effDof = dyn.dofStrength ?? cfg.dofStrength;
    const effFocusDist = dyn.focusDist ?? cfg.dofFocusDist;
    const effFocusRange = dyn.focusRange ?? cfg.dofFocusRange;
    const effTiltMix = dyn.dofTiltMix ?? cfg.dofTiltMix;
    const effMaxBlur = dyn.dofMaxBlur ?? cfg.dofMaxBlur;
    if (effDof > 0.005) {
      const { dw, dh } = ensureDofRTs();
      dofCocMat.uniforms.tAo.value = compositeMat.uniforms.tAo.value;
      dofCocMat.uniforms.uNear.value = camera.near;
      dofCocMat.uniforms.uFar.value = camera.far;
      dofCocMat.uniforms.uFocusDist.value = effFocusDist;
      dofCocMat.uniforms.uFocusRange.value = effFocusRange;
      dofCocMat.uniforms.uTiltMix.value = effTiltMix;
      dofCocMat.uniforms.uAoStrength.value = effAo;
      dofCocMat.uniforms.uNight.value = nightAmt;
      quad.material = dofCocMat;
      renderer.setRenderTarget(dofCocRT);
      renderer.render(quadScene, orthoCam);

      // 半分辨率下的半径自动折半并随像素密度等比例缩放（高分屏和低分屏观感一致！）
      const dprScale = Math.max(0.75, Math.min(2.0, renderer.getPixelRatio()));
      dofBokehMat.uniforms.tDofSrc.value = dofCocRT.texture;
      dofBokehMat.uniforms.uTexel.value.set(1 / dw, 1 / dh);
      dofBokehMat.uniforms.uMaxBlur.value = effMaxBlur * 0.50 * dprScale;
      dofBokehMat.uniforms.uBokehBoost.value = cfg.dofBokehBoost;
      quad.material = dofBokehMat;
      renderer.setRenderTarget(dofBlurRT);
      renderer.render(quadScene, orthoCam);
      compositeMat.uniforms.tDof.value = dofBlurRT.texture;
    } else {
      compositeMat.uniforms.tDof.value = blackTex;
    }

    // 3) HDR 电影柔光辉光（支持 3 级 Dual-Kawase 多层空气光晕或经典单级高斯）
    const baseBloom = dyn.bloomStrength ?? cfg.bloomStrength;
    const baseThresh = dyn.bloomThreshold ?? cfg.bloomThreshold;
    const effBloom = Math.max(0, baseBloom + nightAmt * cfg.bloomNightBoost);
    const effThresh = Math.max(0.05, baseThresh - nightAmt * cfg.bloomNightShift);
    if (effBloom > 0.001) {
      if (cfg.bloomMultiMip > 0.5) {
        const { w1, h1, w2, h2, w3, h3 } = ensureKawaseRTs();
        // Prefilter → M1 (0.5x)
        kawasePrefilterMat.uniforms.uThreshold.value = effThresh;
        kawasePrefilterMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
        quad.material = kawasePrefilterMat;
        renderer.setRenderTarget(bloomM1);
        renderer.render(quadScene, orthoCam);
        // Down M1 → M2 (0.25x)
        kawaseDownMat.uniforms.tSrc.value = bloomM1.texture;
        kawaseDownMat.uniforms.uTexel.value.set(1 / w1, 1 / h1);
        quad.material = kawaseDownMat;
        renderer.setRenderTarget(bloomM2);
        renderer.render(quadScene, orthoCam);
        // Down M2 → M3 (0.125x 广域大气辉光层!)
        kawaseDownMat.uniforms.tSrc.value = bloomM2.texture;
        kawaseDownMat.uniforms.uTexel.value.set(1 / w2, 1 / h2);
        renderer.setRenderTarget(bloomM3);
        renderer.render(quadScene, orthoCam);
        // Up M3 + M2 → Up2
        kawaseUpMat.uniforms.tLow.value = bloomM3.texture;
        kawaseUpMat.uniforms.tHigh.value = bloomM2.texture;
        kawaseUpMat.uniforms.uTexel.value.set(1 / w3, 1 / h3);
        kawaseUpMat.uniforms.uMixLow.value = 0.78;
        quad.material = kawaseUpMat;
        renderer.setRenderTarget(bloomUp2);
        renderer.render(quadScene, orthoCam);
        // Up Up2 + M1 → Up1
        kawaseUpMat.uniforms.tLow.value = bloomUp2.texture;
        kawaseUpMat.uniforms.tHigh.value = bloomM1.texture;
        kawaseUpMat.uniforms.uTexel.value.set(1 / w2, 1 / h2);
        kawaseUpMat.uniforms.uMixLow.value = 0.72;
        renderer.setRenderTarget(bloomUp1);
        renderer.render(quadScene, orthoCam);
        compositeMat.uniforms.tBloom.value = bloomUp1.texture;
      } else {
        bloomHMat.uniforms.uThreshold.value = effThresh;
        quad.material = bloomHMat;
        renderer.setRenderTarget(bloomRT1);
        renderer.render(quadScene, orthoCam);

        quad.material = bloomVMat;
        renderer.setRenderTarget(bloomRT2);
        renderer.render(quadScene, orthoCam);
        compositeMat.uniforms.tBloom.value = bloomRT2.texture;
      }
    } else {
      compositeMat.uniforms.tBloom.value = blackTex;
    }

    // 4) 终帧 FXAA + 分区墨线 + 真景深 + 多层空气辉光 + 电影调色合成上屏
    compositeMat.uniforms.uNight.value = nightAmt;
    compositeMat.uniforms.uAoStrength.value = effAo;
    compositeMat.uniforms.uBloomStrength.value = effBloom;
    compositeMat.uniforms.uDofStrength.value = effDof;
    compositeMat.uniforms.uFocusDist.value = effFocusDist;
    compositeMat.uniforms.uFocusRange.value = effFocusRange;
    compositeMat.uniforms.uTiltMix.value = effTiltMix;
    compositeMat.uniforms.uVignette.value = dyn.vignette ?? cfg.vignette;
    compositeMat.uniforms.uSaturation.value = dyn.saturation ?? cfg.saturation;
    compositeMat.uniforms.uContrast.value = dyn.contrast ?? cfg.contrast;
    compositeMat.uniforms.uWarmGrade.value = dyn.warmGrade ?? cfg.warmGrade;
    compositeMat.uniforms.uSunHaze.value = dyn.sunHaze ?? cfg.sunHaze;
    quad.material = compositeMat;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, orthoCam);
    } finally {
      renderer.autoClear = prevAutoClear;
    }
  }

  function dispose() {
    for (const resource of [sceneRT, aoRT, aoBlurRT, bloomRT1, bloomRT2, halfSharedRT,
      bloomM1, bloomM2, bloomM3, bloomUp2, bloomUp1, dofCocRT, dofBlurRT, normalRT,
      quadGeo, ssaoMat, aoBlurMat, bloomHMat, bloomVMat, kawasePrefilterMat, kawaseDownMat,
      kawaseUpMat, dofCocMat, dofBokehMat, normMat, compositeMat, whiteTex, blackTex]) resource?.dispose();
  }

  return { setSize, render, setConfig, setInkStyle, setDynamicParams, dispose, getConfig: () => ({ ...cfg }) };
}
