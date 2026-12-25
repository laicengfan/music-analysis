/**
 * WebGL 播放动效 GLSL 片段着色器库（统一使用 CSS 逻辑像素坐标，最高 2x Retina 亚像素光栅化并带内外分支早退）：
 *  1) `shaderField`  (光雾 · 柔融晕染)：音符球背后的次表面 SDF 光学流体场
 *  2) `liquidGlass`  (液玻 · 折射流光)：3D 曲面水玻璃折射圆顶与表面张力流动液滴
 *  3) `frostedGlass` (液玻 · 霜玉空间)：visionOS 空间磨砂厚液态玻璃质感
 *  4) `prismGlass`   (液玻 · 虹彩棱镜)：高折射率双色散棱镜玻璃与光学涟漪
 */

export const MAX_SHADER_NODES = 48;

export type ShaderProgramMode =
  | 'shaderField'
  | 'liquidGlass'
  | 'frostedGlass'
  | 'prismGlass';

export const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const OPTICAL_FIELD_FRAG_SRC = `
precision mediump float;
varying vec2 vUv;

uniform vec2 uResolution;            // CSS 逻辑视口尺寸
uniform float uTime;
uniform float uAudio;
uniform float uIsLightBg;
uniform int uCount;
uniform vec4 uNodes[${MAX_SHADER_NODES}];   // CSS 逻辑坐标 xy、半径与权重（0..1）
uniform vec3 uColors[${MAX_SHADER_NODES}];

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

void main() {
  if (uCount <= 0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec2 px = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);

  float fieldD = 1e5;
  vec3 colorAcc = vec3(0.0);
  float colorWeightAcc = 0.0;
  float energyAcc = 0.0;
  vec2 normalAcc = vec2(0.0);
  float maxW = 0.0;
  float localEnvW = 0.0;

  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    maxW = max(maxW, w);

    float r = max(4.0, nd.z);
    vec2 diff = px - nd.xy;
    float dist = length(diff);
    float effR = r * (0.22 + 1.04 * w);
    float d = dist - effR;
    float localInf = exp(-max(0.0, d) / max(24.0, effR * 1.25));
    localEnvW = max(localEnvW, w * localInf);
    float blendK = r * (0.35 + 1.85 * w);
    fieldD = smin(fieldD, d, blendK);

    float reach = max(6.0, r * (1.15 + 1.98 * w));
    float distNorm = dist / reach;
    float falloff = w / (1.0 + distNorm * distNorm * 2.05);
    colorAcc += uColors[i] * falloff;
    colorWeightAcc += falloff;

    if (dist > 0.5) {
      normalAcc += (diff / dist) * falloff;
    }

    float core = exp(-distNorm * distNorm * 1.85) * w;
    energyAcc += core;
  }

  if (colorWeightAcc <= 0.001 || localEnvW <= 0.004) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 baseCol = colorAcc / colorWeightAcc;
  float nLen = length(normalAcc);
  vec2 surfN = nLen > 0.001 ? (normalAcc / nLen) : vec2(0.0, -1.0);

  float breathMod = 0.94 + 0.06 * sin(uTime * 2.1) + uAudio * 0.18;
  float innerLiquid = smoothstep(24.0 * localEnvW, -8.0, fieldD) * smoothstep(0.02, 0.22, localEnvW);
  float auraDecay = mix(0.068, 0.021, localEnvW);
  float outerAura = exp(-max(0.0, fieldD) * auraDecay) * clamp(energyAcc * 0.92, 0.0, 1.0);

  float wave1 = sin(px.x * 0.028 - uTime * 1.95 + px.y * 0.018);
  float wave2 = cos(px.x * 0.020 + uTime * 1.45 - px.y * 0.030);
  float caustic = (0.5 + 0.5 * wave1 * wave2) * innerLiquid * (0.2 + uAudio * 0.08);

  vec2 lightDir = normalize(vec2(cos(uTime * 0.68), sin(uTime * 0.52) - 0.35));
  float specFacing = clamp(dot(surfN, lightDir) * 0.5 + 0.5, 0.0, 1.0);
  float directionalSheen = 0.28 + 0.72 * pow(specFacing, 1.75);
  float edgeGlow = exp(-abs(fieldD) * mix(0.24, 0.12, localEnvW)) * clamp(energyAcc * 0.92, 0.0, 1.0) * 0.44 * directionalSheen * breathMod;

  float coreLift = clamp(energyAcc * 0.16 * innerLiquid, 0.0, 0.2);
  vec3 finalRgb = mix(baseCol, vec3(1.0), clamp(coreLift + caustic + edgeGlow * 0.68, 0.0, 0.56));
  float alpha = clamp((innerLiquid * 0.33 + outerAura * 0.37 + edgeGlow * 0.27) * (0.94 + uAudio * 0.12), 0.0, 0.74) * smoothstep(0.0, 0.16, localEnvW);

  gl_FragColor = vec4(finalRgb * alpha, alpha);
}
`;

export const LIQUID_GLASS_FRAG_SRC = `
precision highp float;
varying vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform float uAudio;
uniform float uIsLightBg;
uniform int uCount;
uniform vec4 uNodes[${MAX_SHADER_NODES}];
uniform vec3 uColors[${MAX_SHADER_NODES}];

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(0.001, k), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float evalGlassSdf(vec2 p) {
  float d = 1e5;
  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float r = max(4.0, nd.z) * (0.25 + 0.75 * smoothstep(0.0, 0.92, w));
    float di = length(p - nd.xy) - r;
    float k = max(5.0, nd.z * (0.42 + 0.78 * w));
    d = smin(d, di, k);
  }
  return d;
}

void main() {
  if (uCount <= 0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 px = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);

  float minRawD = 1e5;
  vec3 colorAcc = vec3(0.0);
  float colorWAcc = 0.0;
  float maxW = 0.0;
  float localEnvW = 0.0;
  float localR = 20.0;

  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float dist = length(px - nd.xy);
    float effR = max(4.0, nd.z) * (0.25 + 0.75 * smoothstep(0.0, 0.92, w));
    float rawD = dist - effR;
    if (rawD < minRawD) {
      minRawD = rawD;
      localR = max(10.0, effR);
    }
    maxW = max(maxW, w);
    float localInf = exp(-max(0.0, rawD) / max(22.0, effR * 1.15));
    localEnvW = max(localEnvW, w * localInf);
    float reach = max(12.0, nd.z * 2.4);
    float dn = dist / reach;
    float cw = w / (1.0 + dn * dn * 3.0);
    colorAcc += uColors[i] * cw;
    colorWAcc += cw;
  }

  if (minRawD > localR * 1.55 + 16.0 || maxW <= 0.004 || localEnvW <= 0.004 || colorWAcc <= 0.0005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float fieldD = evalGlassSdf(px);
  if (fieldD > 36.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 tint = colorAcc / colorWAcc;
  float masterEnv = smoothstep(0.0, 0.20, localEnvW);
  float bodyMask = 1.0 - smoothstep(-0.75, 0.85, fieldD);
  float outerMask = 1.0 - bodyMask;

  vec3 bodyRgb = vec3(0.0);
  float bodyAlpha = 0.0;

  if (bodyMask > 0.001) {
    // 2 采样前向差分法线梯度（CSS 逻辑像素）
    float eps = 0.75;
    vec2 grad2 = vec2(
      evalGlassSdf(px + vec2(eps, 0.0)) - fieldD,
      evalGlassSdf(px + vec2(0.0, eps)) - fieldD
    );
    float gLen = length(grad2);
    vec2 n2 = gLen > 1e-4 ? (grad2 / gLen) : vec2(0.0, -1.0);

    float bevelWidth = max(8.0, localR * 0.60);
    float rimCurve = clamp(1.0 - max(0.0, -fieldD) / bevelWidth, 0.0, 1.0);
    float radialTilt = pow(rimCurve, 1.55) * 0.94;
    float nz = sqrt(max(0.04, 1.0 - radialTilt * radialTilt));
    vec3 N = normalize(vec3(n2 * radialTilt, nz));
    vec3 V = vec3(0.0, 0.0, 1.0);

    float fresnel = pow(1.0 - max(0.0, N.z), 2.35);

    float swayX = 0.08 * sin(uTime * 0.85);
    float swayY = 0.06 * cos(uTime * 0.68);
    vec3 L1 = normalize(vec3(-0.54 + swayX, -0.74 + swayY, 0.42));
    vec3 H1 = normalize(L1 + V);
    float specKey = pow(max(0.0, dot(N, H1)), 34.0);
    float rimKey = pow(max(0.0, dot(n2, normalize(vec2(-0.56 + swayX, -0.78 + swayY)))), 2.1);

    vec3 L2 = normalize(vec3(0.56 - swayX * 0.6, 0.72 - swayY * 0.6, 0.38));
    vec3 H2 = normalize(L2 + V);
    float specBounce = pow(max(0.0, dot(N, H2)), 14.0);
    float rimBounce = pow(max(0.0, dot(n2, normalize(vec2(0.58, 0.74)))), 1.9);

    float hairlineRim = exp(-abs(fieldD + 1.05) * 0.95) * bodyMask;
    float innerBevel = smoothstep(-bevelWidth * 0.9, -0.8, fieldD) * bodyMask;

    // 单向采样 + 线性反射近似棱镜 RGB 边缘色散
    float dispShift = 1.45;
    float dR = evalGlassSdf(px - n2 * dispShift);
    float dB = 2.0 * fieldD - dR;
    float edgeR = exp(-abs(dR + 0.9) * 0.95);
    float edgeG = exp(-abs(fieldD + 0.9) * 0.95);
    float edgeB = exp(-abs(dB + 0.9) * 0.95);
    vec3 prismCol = vec3(
      edgeR * (0.55 + 0.45 * rimKey),
      edgeG * 0.85,
      edgeB * (0.55 + 0.45 * rimBounce)
    );
    vec3 spectralSheen = mix(vec3(1.0), vec3(1.0, 0.84, 0.96), clamp(edgeR - edgeB, 0.0, 1.0)) *
                         mix(vec3(1.0), vec3(0.74, 0.94, 1.0), clamp(edgeB - edgeR, 0.0, 1.0));

    float causticWave = 0.5 + 0.5 * sin(px.x * 0.06 - uTime * 2.2 + px.y * 0.045) *
                                    cos(px.x * 0.042 + uTime * 1.65 - px.y * 0.055);
    float internalCaustic = (rimBounce * 0.55 + specBounce * 0.65) * innerBevel * (0.72 + 0.28 * causticWave) * (1.0 + uAudio * 0.25);

    float bodyFillAlpha = bodyMask * (uIsLightBg > 0.5 ? (0.06 + 0.16 * fresnel) : (0.05 + 0.14 * fresnel));
    float rimAlpha = hairlineRim * (0.28 + 0.62 * rimKey + 0.34 * rimBounce);
    float specAlpha = bodyMask * (specKey * 0.88 + specBounce * 0.28);
    float causticAlpha = internalCaustic * (uIsLightBg > 0.5 ? 0.26 : 0.34);
    float prismAlpha = bodyMask * fresnel * (edgeR + edgeB) * 0.16;

    vec3 glassBaseRgb = mix(
      mix(tint, vec3(0.95, 0.98, 1.0), uIsLightBg > 0.5 ? 0.55 : 0.65),
      spectralSheen,
      0.42
    );
    vec3 edgeDefinition = uIsLightBg > 0.5
      ? mix(tint * 0.62, vec3(0.28, 0.36, 0.48), 0.45)
      : mix(tint, vec3(1.0), 0.72);

    bodyRgb = glassBaseRgb * bodyFillAlpha
            + mix(edgeDefinition, vec3(1.0), 0.58 + 0.42 * rimKey) * rimAlpha
            + vec3(1.0) * specAlpha
            + mix(tint, vec3(1.0), 0.35) * causticAlpha
            + prismCol * spectralSheen * prismAlpha;
    bodyAlpha = bodyFillAlpha + rimAlpha * 0.92 + specAlpha * 0.95 + causticAlpha * 0.75 + prismAlpha * 0.7;
  }

  vec3 shadowRgb = vec3(0.0);
  float shadowAlpha = 0.0;
  if (outerMask > 0.001) {
    float shadowOffsetD = evalGlassSdf(px - vec2(0.0, 2.8));
    float dropShadow = exp(-max(0.0, shadowOffsetD) * 0.24) * outerMask * (uIsLightBg > 0.5 ? 0.22 : 0.34);
    float outerRefractHalo = exp(-max(0.0, fieldD) * 0.15) * outerMask * (uIsLightBg > 0.5 ? 0.14 : 0.22);
    shadowRgb = mix(vec3(0.02, 0.04, 0.08), tint * 0.25, 0.35) * dropShadow
              + mix(tint, vec3(0.88, 0.94, 1.0), 0.35) * outerRefractHalo;
    shadowAlpha = dropShadow + outerRefractHalo * 0.75;
  }

  vec3 premulRgb = (bodyRgb + shadowRgb) * masterEnv;
  float totalAlpha = clamp((bodyAlpha + shadowAlpha) * masterEnv, 0.0, 0.92);
  premulRgb = min(premulRgb, vec3(totalAlpha));
  gl_FragColor = vec4(premulRgb, totalAlpha);
}
`;

export const FROSTED_GLASS_FRAG_SRC = `
precision highp float;
varying vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform float uAudio;
uniform float uIsLightBg;
uniform int uCount;
uniform vec4 uNodes[${MAX_SHADER_NODES}];
uniform vec3 uColors[${MAX_SHADER_NODES}];

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(0.001, k), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float evalFrostSdf(vec2 p) {
  float d = 1e5;
  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float r = max(6.0, nd.z) * (0.34 + 0.66 * smoothstep(0.0, 0.88, w));
    float di = length(p - nd.xy) - r;
    float k = max(10.0, nd.z * (0.95 + 0.95 * w));
    d = smin(d, di, k);
  }
  return d;
}

void main() {
  if (uCount <= 0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 px = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);

  float minRawD = 1e5;
  vec3 colorAcc = vec3(0.0);
  float colorWAcc = 0.0;
  float maxW = 0.0;
  float localEnvW = 0.0;
  float localR = 28.0;

  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float dist = length(px - nd.xy);
    float effR = max(6.0, nd.z) * (0.34 + 0.66 * smoothstep(0.0, 0.88, w));
    float rawD = dist - effR;
    if (rawD < minRawD) {
      minRawD = rawD;
      localR = max(14.0, effR);
    }
    maxW = max(maxW, w);
    float localInf = exp(-max(0.0, rawD) / max(24.0, effR * 1.25));
    localEnvW = max(localEnvW, w * localInf);
    float reach = max(16.0, nd.z * 2.8);
    float dn = dist / reach;
    float cw = w / (1.0 + dn * dn * 2.2);
    colorAcc += uColors[i] * cw;
    colorWAcc += cw;
  }

  if (minRawD > localR * 1.8 + 20.0 || maxW <= 0.004 || localEnvW <= 0.004 || colorWAcc <= 0.0005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float fieldD = evalFrostSdf(px);
  if (fieldD > 42.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 tint = colorAcc / colorWAcc;
  float env = smoothstep(0.0, 0.22, localEnvW);
  float bodyMask = 1.0 - smoothstep(-0.95, 1.05, fieldD);
  float outerMask = 1.0 - bodyMask;
  float breath = 0.94 + 0.06 * sin(uTime * 1.9) + uAudio * 0.16;

  vec3 bodyRgb = vec3(0.0);
  float bodyAlpha = 0.0;

  if (bodyMask > 0.001) {
    float eps = 0.9;
    vec2 grad2 = vec2(
      evalFrostSdf(px + vec2(eps, 0.0)) - fieldD,
      evalFrostSdf(px + vec2(0.0, eps)) - fieldD
    );
    float gLen = length(grad2);
    vec2 n2 = gLen > 1e-4 ? (grad2 / gLen) : vec2(0.0, -1.0);

    float depthInside = max(0.0, -fieldD);
    float edgeBand = clamp(1.0 - depthInside / max(12.0, localR * 0.72), 0.0, 1.0);
    float satinSheen = pow(edgeBand, 1.35);

    float topEdge = clamp(-n2.y * 0.75 - n2.x * 0.35 + 0.2, 0.0, 1.0);
    float bottomEdge = clamp(n2.y * 0.8 + n2.x * 0.25 + 0.1, 0.0, 1.0);
    float rimLine = exp(-abs(fieldD + 1.1) * 0.92) * bodyMask;
    float innerGlowBand = smoothstep(-localR * 0.7, -1.6, fieldD) * bodyMask;

    float grain = (hash12(floor(px * 0.85)) - 0.5) * 0.07;
    float skyGrad = clamp(0.5 - n2.y * 0.45, 0.0, 1.0);

    float frostedFillA = bodyMask * (uIsLightBg > 0.5 ? (0.14 + 0.22 * satinSheen) : (0.13 + 0.20 * satinSheen)) * breath;
    float topRimA = rimLine * (0.28 + 0.62 * topEdge);
    float bottomRimA = rimLine * bottomEdge * (uIsLightBg > 0.5 ? 0.28 : 0.18);
    float innerMistA = innerGlowBand * (0.06 + 0.09 * skyGrad) * breath;

    vec3 milkyFrost = mix(
      uIsLightBg > 0.5 ? vec3(0.98, 0.99, 1.0) : vec3(0.90, 0.94, 0.99),
      tint,
      uIsLightBg > 0.5 ? 0.22 : 0.26
    ) + vec3(grain);

    vec3 topRimCol = uIsLightBg > 0.5
      ? mix(vec3(0.76, 0.82, 0.90), vec3(1.0), 0.65 + 0.35 * topEdge)
      : vec3(1.0);
    vec3 bottomRimCol = uIsLightBg > 0.5
      ? mix(tint * 0.55, vec3(0.32, 0.38, 0.48), 0.55)
      : mix(tint, vec3(0.35, 0.42, 0.56), 0.45);

    bodyRgb = milkyFrost * frostedFillA
            + topRimCol * topRimA
            + bottomRimCol * bottomRimA
            + mix(vec3(1.0), tint, 0.32) * innerMistA;
    bodyAlpha = frostedFillA + topRimA * 0.88 + bottomRimA * 0.72 + innerMistA;
  }

  vec3 outerRgb = vec3(0.0);
  float outerAlpha = 0.0;
  if (outerMask > 0.001) {
    float shD = evalFrostSdf(px - vec2(0.0, 3.6));
    float spatialShadow = exp(-max(0.0, shD) * 0.16) * outerMask * (uIsLightBg > 0.5 ? 0.17 : 0.32);
    float softBacklight = exp(-max(0.0, fieldD) * 0.11) * outerMask * (uIsLightBg > 0.5 ? 0.16 : 0.24) * breath;
    outerRgb = vec3(0.03, 0.05, 0.10) * spatialShadow
             + mix(tint, vec3(0.94, 0.97, 1.0), 0.45) * softBacklight;
    outerAlpha = spatialShadow + softBacklight * 0.8;
  }

  vec3 premul = (bodyRgb + outerRgb) * env;
  float alpha = clamp((bodyAlpha + outerAlpha) * env, 0.0, 0.86);
  premul = min(premul, vec3(alpha));
  gl_FragColor = vec4(premul, alpha);
}
`;

export const PRISM_GLASS_FRAG_SRC = `
precision highp float;
varying vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform float uAudio;
uniform float uIsLightBg;
uniform int uCount;
uniform vec4 uNodes[${MAX_SHADER_NODES}];
uniform vec3 uColors[${MAX_SHADER_NODES}];

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(0.001, k), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

vec3 dichroicPalette(float t) {
  vec3 a = vec3(0.68, 0.74, 0.86);
  vec3 b = vec3(0.32, 0.26, 0.24);
  vec3 c = vec3(1.0, 1.0, 1.0);
  vec3 d = vec3(0.55, 0.72, 0.92);
  return clamp(a + b * cos(6.28318 * (c * t + d)), 0.0, 1.0);
}

float evalPrismSdf(vec2 p) {
  float d = 1e5;
  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float r = max(5.0, nd.z) * (0.26 + 0.74 * smoothstep(0.0, 0.9, w));
    float di = length(p - nd.xy) - r;
    float k = max(7.0, nd.z * (0.55 + 0.85 * w));
    d = smin(d, di, k);
  }
  return d;
}

void main() {
  if (uCount <= 0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 px = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);

  float minRawD = 1e5;
  vec3 colorAcc = vec3(0.0);
  float colorWAcc = 0.0;
  float maxW = 0.0;
  float localEnvW = 0.0;
  float localR = 24.0;
  float ripplePerturb = 0.0;

  for (int i = 0; i < ${MAX_SHADER_NODES}; i++) {
    if (i >= uCount) break;
    vec4 nd = uNodes[i];
    float w = nd.w;
    if (w <= 0.004) continue;
    float dist = length(px - nd.xy);
    float effR = max(5.0, nd.z) * (0.26 + 0.74 * smoothstep(0.0, 0.9, w));
    float rawD = dist - effR;
    if (rawD < minRawD) {
      minRawD = rawD;
      localR = max(12.0, effR);
    }
    maxW = max(maxW, w);
    float localInf = exp(-max(0.0, rawD) / max(22.0, effR * 1.15));
    localEnvW = max(localEnvW, w * localInf);
    float reach = max(16.0, nd.z * 2.6);
    float dn = dist / reach;
    float cw = w / (1.0 + dn * dn * 2.6);
    colorAcc += uColors[i] * cw;
    colorWAcc += cw;

    float wavePhase = dist * 0.34 - uTime * 7.2;
    float waveEnv = exp(-abs(dist - effR * 0.72) * 0.095) * w;
    ripplePerturb += sin(wavePhase) * waveEnv;
  }

  if (minRawD > localR * 1.55 + 18.0 || maxW <= 0.004 || localEnvW <= 0.004 || colorWAcc <= 0.0005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float fieldD = evalPrismSdf(px);
  if (fieldD > 38.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 tint = colorAcc / colorWAcc;
  float env = smoothstep(0.0, 0.20, localEnvW);
  float bodyMask = 1.0 - smoothstep(-0.75, 0.9, fieldD);
  float outerMask = 1.0 - bodyMask;

  // 仅在液玻本体内部或外圈棱镜辉光附近按需计算共享 2 采样梯度
  float eps = 0.8;
  vec2 grad2 = vec2(
    evalPrismSdf(px + vec2(eps, 0.0)) - fieldD,
    evalPrismSdf(px + vec2(0.0, eps)) - fieldD
  );
  float gLen = length(grad2);
  vec2 n2 = gLen > 1e-4 ? (grad2 / gLen) : vec2(0.0, -1.0);

  float anglePhase = atan(n2.y, n2.x) / 6.28318 + uTime * 0.14 + ripplePerturb * 0.12;

  vec3 bodyRgb = vec3(0.0);
  float bodyAlpha = 0.0;
  if (bodyMask > 0.001) {
    float bevelW = max(10.0, localR * 0.68);
    float rimT = clamp(1.0 - max(0.0, -fieldD) / bevelW, 0.0, 1.0);
    float tilt = clamp(pow(rimT, 1.45) * 0.94 + ripplePerturb * 0.085, 0.0, 0.97);
    float nz = sqrt(max(0.03, 1.0 - tilt * tilt));
    vec3 N = normalize(vec3(n2 * tilt, nz));
    vec3 V = vec3(0.0, 0.0, 1.0);

    float fresnel = pow(1.0 - max(0.0, N.z), 2.1);

    // 单向采样 + 线性反射实现高折射率三波长光谱色散
    float dispShift = 2.6 + uAudio * 0.7;
    float dR = evalPrismSdf(px - n2 * dispShift);
    float dB = 2.0 * fieldD - dR;
    float bandR = exp(-abs(dR + 1.3) * 0.56);
    float bandG = exp(-abs(fieldD + 1.3) * 0.56);
    float bandB = exp(-abs(dB + 1.3) * 0.56);
    vec3 spectralSplit = vec3(bandR, bandG, bandB);

    vec3 iridescence = dichroicPalette(anglePhase + rimT * 0.35);
    vec3 prismRibbon = mix(iridescence, mix(tint, vec3(1.0), 0.35), 0.25);

    float sway = 0.11 * sin(uTime * 0.95);
    vec3 L1 = normalize(vec3(-0.56 + sway, -0.72, 0.40));
    vec3 H1 = normalize(L1 + V);
    float specKey = pow(max(0.0, dot(N, H1)), 36.0);
    float rimKey = pow(max(0.0, dot(n2, normalize(vec2(-0.56 + sway, -0.78)))), 1.85);

    vec3 L2 = normalize(vec3(0.58 - sway * 0.5, 0.70, 0.40));
    vec3 H2 = normalize(L2 + V);
    float specBounce = pow(max(0.0, dot(N, H2)), 16.0);
    float rimBounce = pow(max(0.0, dot(n2, normalize(vec2(0.58, 0.72)))), 1.8);

    float crispEdge = exp(-abs(fieldD + 1.05) * 0.85) * bodyMask;
    float rippleHighlight = abs(ripplePerturb) * bodyMask * (0.28 + 0.55 * fresnel);

    float bodyFillA = bodyMask * (0.06 + 0.22 * fresnel);
    float prismEdgeA = bodyMask * (0.34 + 0.52 * fresnel) * max(bandR, max(bandG, bandB)) * 0.64;
    float crispRimA = crispEdge * (0.30 + 0.65 * rimKey + 0.38 * rimBounce);
    float specA = bodyMask * (specKey * 0.95 + specBounce * 0.42 + rippleHighlight * 0.32);

    bodyRgb = mix(prismRibbon, tint, 0.38) * bodyFillA
            + (spectralSplit * prismRibbon * 1.25) * prismEdgeA
            + mix(prismRibbon, vec3(1.0), 0.62 + 0.38 * rimKey) * crispRimA
            + mix(vec3(1.0), iridescence, 0.22) * specA;
    bodyAlpha = bodyFillA + prismEdgeA * 0.85 + crispRimA * 0.92 + specA * 0.95;
  }

  vec3 outerRgb = vec3(0.0);
  float outerAlpha = 0.0;
  if (outerMask > 0.001) {
    vec3 outerIridescence = dichroicPalette(anglePhase);
    float shD = evalPrismSdf(px - vec2(0.0, 2.9));
    float dropShadow = exp(-max(0.0, shD) * 0.22) * outerMask * (uIsLightBg > 0.5 ? 0.20 : 0.36);
    float outerPrismGlow = exp(-max(0.0, fieldD) * 0.14) * outerMask * (uIsLightBg > 0.5 ? 0.22 : 0.32);
    outerRgb = vec3(0.02, 0.03, 0.08) * dropShadow
             + mix(outerIridescence, tint, 0.35) * outerPrismGlow;
    outerAlpha = dropShadow + outerPrismGlow * 0.78;
  }

  vec3 premul = (bodyRgb + outerRgb) * env;
  float alpha = clamp((bodyAlpha + outerAlpha) * env, 0.0, 0.94);
  premul = min(premul, vec3(alpha));
  gl_FragColor = vec4(premul, alpha);
}
`;
