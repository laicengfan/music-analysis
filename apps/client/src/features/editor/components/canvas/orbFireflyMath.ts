/**
 * 「光珠 · 轻快弹跳」与「萤火 · 失重曳光」纯数学物理轨迹采样模块：
 * 计算弹珠抛物线跳跃/尾音融滴曲线以及萤火虫悬停/滑翔/尾声升空漂散姿态。
 */
import type { OrbKeyframe } from './canvasTypes';

export interface FireflySample {
  visible: boolean;
  x: number;
  y: number;
  color: string;
  opacity: number;
  pulseScale: number;
  finaleProgress: number;
}

export function sampleFireflyState(kfs: OrbKeyframe[], sampleSec: number, z: number): FireflySample {
  const hidden: FireflySample = {
    visible: false,
    x: 0,
    y: 0,
    color: '#3b82f6',
    opacity: 0,
    pulseScale: 1,
    finaleProgress: 0,
  };
  if (kfs.length === 0) return hidden;
  const first = kfs[0];
  const last = kfs[kfs.length - 1];
  const FINALE_DUR = 1.15;
  const lastDur = Math.max(0.15, last.endT - last.t);
  const finaleHold = Math.max(0, lastDur - FINALE_DUR);
  const finaleEnd = last.t + finaleHold + FINALE_DUR;

  if (sampleSec < first.t - 0.04 || sampleSec > finaleEnd + 0.04) {
    return hidden;
  }

  const hoverYOf = (kf: OrbKeyframe) => Math.max(12 * z, kf.centerY - kf.radius * 0.72);
  const pulse = 1 + 0.09 * Math.sin(sampleSec * 4.4);

  if (sampleSec <= first.t) {
    const fadeIn = Math.max(0, Math.min(1, (sampleSec - (first.t - 0.04)) / 0.04));
    return {
      visible: true,
      x: first.x,
      y: hoverYOf(first),
      color: first.color,
      opacity: fadeIn,
      pulseScale: pulse,
      finaleProgress: 0,
    };
  }

  if (sampleSec >= last.t) {
    const elapsed = sampleSec - last.t;
    const baseY = hoverYOf(last);
    if (elapsed < finaleHold) {
      const hx = last.x + Math.sin(elapsed * 2.5) * 4 * z;
      const hy = baseY + Math.sin(elapsed * 5.0) * 2 * z;
      return {
        visible: true,
        x: hx,
        y: Math.max(12 * z, hy),
        color: last.color,
        opacity: 1,
        pulseScale: pulse,
        finaleProgress: 0,
      };
    }
    const u = Math.min(1, (elapsed - finaleHold) / FINALE_DUR);
    const ease = 1 - Math.pow(1 - u, 2.2);
    const driftX = last.x + Math.sin(u * Math.PI * 1.4) * 9 * z + ease * 10 * z;
    const driftY = Math.max(10 * z, baseY - ease * 26 * z);
    const opacity = Math.max(0, 1 - Math.pow(u, 1.55));
    return {
      visible: u < 0.995,
      x: driftX,
      y: driftY,
      color: last.color,
      opacity,
      pulseScale: 1 + 0.16 * Math.sin(u * Math.PI),
      finaleProgress: Math.max(0.001, u),
    };
  }

  let lo = 0;
  let hi = kfs.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (kfs[mid].t <= sampleSec) lo = mid;
    else hi = mid - 1;
  }
  const a = kfs[lo];
  const b = kfs[lo + 1];
  const gap = Math.max(1e-4, b.t - a.t);
  const elapsed = sampleSec - a.t;
  const glideDur = Math.min(gap, Math.max(0.24, Math.min(0.64, gap * 0.78)));
  const holdDur = Math.max(0, gap - glideDur);

  const ay = hoverYOf(a);
  const by = hoverYOf(b);

  if (elapsed < holdDur) {
    const hx = a.x + Math.sin(elapsed * 2.6) * 4.2 * z;
    const hy = ay + Math.sin(elapsed * 5.2) * 2.1 * z;
    return {
      visible: true,
      x: hx,
      y: Math.max(12 * z, hy),
      color: a.color,
      opacity: 1,
      pulseScale: pulse,
      finaleProgress: 0,
    };
  }

  const gu = Math.max(0, Math.min(1, (elapsed - holdDur) / Math.max(1e-4, glideDur)));
  const s = gu * gu * (3 - 2 * gu);
  const x = a.x + (b.x - a.x) * s;
  const distX = Math.abs(b.x - a.x);
  const leapY = Math.abs(by - ay);
  const arcLift = Math.sin(s * Math.PI) * Math.min(18 * z, 5.5 * z + distX * 0.055 + leapY * 0.08);
  const breeze = Math.sin(sampleSec * 3.1) * 2.1 * z;
  const y = Math.max(12 * z, ay + (by - ay) * s - arcLift + breeze);

  return {
    visible: true,
    x,
    y,
    color: gu < 0.55 ? a.color : b.color,
    opacity: 1,
    pulseScale: pulse,
    finaleProgress: 0,
  };
}

export function buildTaperedTrailPaths(
  pts: Array<{ x: number; y: number }>,
  maxHalfW: number,
): { ribbonD: string; centerD: string } {
  const clean: Array<{ x: number; y: number }> = [];
  for (const p of pts) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 0.45) {
      clean.push(p);
    }
  }
  const m = clean.length;
  if (m < 2) return { ribbonD: '', centerD: '' };

  const leftPts: Array<{ x: number; y: number }> = [];
  const rightPts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < m; i++) {
    const pPrev = clean[Math.max(0, i - 1)];
    const pNext = clean[Math.min(m - 1, i + 1)];
    const dx = pNext.x - pPrev.x;
    const dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const hw = maxHalfW * Math.pow(1 - i / (m - 1), 1.35);
    leftPts.push({ x: clean[i].x + nx * hw, y: clean[i].y + ny * hw });
    rightPts.push({ x: clean[i].x - nx * hw, y: clean[i].y - ny * hw });
  }

  let ribbonD = `M ${leftPts[0].x.toFixed(1)} ${leftPts[0].y.toFixed(1)}`;
  for (let i = 1; i < m; i++) {
    ribbonD += ` L ${leftPts[i].x.toFixed(1)} ${leftPts[i].y.toFixed(1)}`;
  }
  for (let i = m - 2; i >= 0; i--) {
    ribbonD += ` L ${rightPts[i].x.toFixed(1)} ${rightPts[i].y.toFixed(1)}`;
  }
  ribbonD += ' Z';

  let centerD = `M ${clean[0].x.toFixed(1)} ${clean[0].y.toFixed(1)}`;
  for (let i = 1; i < m; i++) {
    centerD += ` L ${clean[i].x.toFixed(1)} ${clean[i].y.toFixed(1)}`;
  }
  return { ribbonD, centerD };
}

export interface OrbSample {
  visible: boolean;
  x: number;
  y: number;
  color: string;
  isHolding: boolean;
  scaleX: number;
  scaleY: number;
  opacity: number;
  haloScale: number;
  meltProgress: number;
  meltCenterY: number;
  meltRadius: number;
}

export function sampleOrbState(kfs: OrbKeyframe[], sampleSec: number, z: number): OrbSample {
  const hidden: OrbSample = {
    visible: false,
    x: 0,
    y: 0,
    color: '#3b82f6',
    isHolding: false,
    scaleX: 1,
    scaleY: 1,
    opacity: 0,
    haloScale: 1,
    meltProgress: 0,
    meltCenterY: 0,
    meltRadius: 20,
  };
  if (kfs.length === 0) return hidden;
  const first = kfs[0];
  const last = kfs[kfs.length - 1];
  const REBOUND_DUR = 0.34;
  const MELT_DUR = 1.0;
  const FINALE_DUR = REBOUND_DUR + MELT_DUR;
  const lastDur = Math.max(0.15, last.endT - last.t);
  const finaleHold = Math.max(0, lastDur - FINALE_DUR);
  const finaleEnd = last.t + finaleHold + FINALE_DUR;

  if (sampleSec < first.t - 0.02 || sampleSec > finaleEnd + 0.04) {
    return hidden;
  }
  if (sampleSec <= first.t) {
    return {
      visible: true,
      x: first.x,
      y: first.y,
      color: first.color,
      isHolding: true,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      haloScale: 1,
      meltProgress: 0,
      meltCenterY: first.centerY,
      meltRadius: first.radius,
    };
  }

  if (sampleSec >= last.t) {
    const elapsed = sampleSec - last.t;
    if (elapsed < finaleHold) {
      const breatheY = Math.sin((elapsed / Math.max(0.2, finaleHold)) * Math.PI) * 2.5 * z;
      return {
        visible: true,
        x: last.x,
        y: Math.max(10 * z, last.y - breatheY),
        color: last.color,
        isHolding: true,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        haloScale: 1 + 0.1 * Math.sin((elapsed / Math.max(0.2, finaleHold)) * Math.PI),
        meltProgress: 0,
        meltCenterY: last.centerY,
        meltRadius: last.radius,
      };
    }

    const fdt = elapsed - finaleHold;
    const crownY = last.centerY - last.radius;
    const safeArc = Math.min(24 * z, Math.max(12 * z, crownY - 12 * z));

    if (fdt <= REBOUND_DUR) {
      const u = fdt / REBOUND_DUR;
      const lift = 4 * u * (1 - u);
      return {
        visible: true,
        x: last.x,
        y: Math.max(10 * z, crownY - 2 - lift * safeArc),
        color: last.color,
        isHolding: false,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        haloScale: 1 + 0.12 * lift,
        meltProgress: 0,
        meltCenterY: last.centerY,
        meltRadius: last.radius,
      };
    }

    const u = Math.min(1, (fdt - REBOUND_DUR) / MELT_DUR);
    const meltEase = 1 - Math.pow(1 - u, 2.5);
    const handoffT = Math.min(1, u / 0.2);
    const orbScale = Math.max(0.22, 1 - handoffT * 0.72);
    const orbOpacity = Math.max(0, 1 - Math.pow(handoffT, 1.35));

    return {
      visible: u < 0.995,
      x: last.x,
      y: crownY - 0.5 + handoffT * 2 * z,
      color: last.color,
      isHolding: true,
      scaleX: orbScale,
      scaleY: orbScale,
      opacity: orbOpacity,
      haloScale: 1 + handoffT * 0.4,
      meltProgress: Math.max(0.001, meltEase),
      meltCenterY: last.centerY,
      meltRadius: last.radius,
    };
  }

  let lo = 0;
  let hi = kfs.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (kfs[mid].t <= sampleSec) lo = mid;
    else hi = mid - 1;
  }
  const a = kfs[lo];
  const b = kfs[lo + 1];
  const gap = Math.max(1e-4, b.t - a.t);
  const elapsed = sampleSec - a.t;

  const holdDur = gap > 0.48 ? Math.min(gap * 0.48, gap - 0.28) : 0;
  if (elapsed <= holdDur) {
    const breatheY = Math.sin((elapsed / Math.max(0.2, holdDur)) * Math.PI) * 2.5 * z;
    return {
      visible: true,
      x: a.x,
      y: Math.max(10 * z, a.y - breatheY),
      color: a.color,
      isHolding: true,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      haloScale: 1,
      meltProgress: 0,
      meltCenterY: a.centerY,
      meltRadius: a.radius,
    };
  }

  const leapDur = Math.max(1e-4, gap - holdDur);
  const u = Math.max(0, Math.min(1, (elapsed - holdDur) / leapDur));
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const rawArc = Math.min(48 * z, Math.max(20 * z, dist * 0.26));
  const minEndpointY = Math.min(a.y, b.y);
  const safeArc = Math.min(rawArc, Math.max(10 * z, minEndpointY - 12 * z));
  const x = a.x + (b.x - a.x) * u;
  const y = Math.max(10 * z, a.y + (b.y - a.y) * u - 4 * safeArc * u * (1 - u));
  return {
    visible: true,
    x,
    y,
    color: u < 0.7 ? a.color : b.color,
    isHolding: false,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    haloScale: 1,
    meltProgress: 0,
    meltCenterY: a.centerY,
    meltRadius: a.radius,
  };
}

export function buildOrbMeltPaths(
  meltRadius: number,
  mp: number,
): { r: number; glazeD: string; meniscusD: string; opacity: number } {
  const r = Math.max(8, meltRadius + 0.2);
  const pad = r + 2;
  const waveY = -r + mp * (1.42 * r);
  const swell = Math.sin(Math.min(1, mp) * Math.PI) * r * 0.26;
  const yRight = waveY - swell * 0.18;
  const yDip1 = waveY + swell * 0.85;
  const yRise = waveY - swell * 0.12;
  const yDip2 = waveY + swell * 0.48;
  const yLeft = waveY - swell * 0.2;

  const waveCurve = [
    `C ${(r * 0.72).toFixed(2)} ${yRight.toFixed(2)}, ${(r * 0.52).toFixed(2)} ${yDip1.toFixed(2)}, ${(r * 0.24).toFixed(2)} ${yDip1.toFixed(2)}`,
    `C ${(r * 0.02).toFixed(2)} ${yDip1.toFixed(2)}, ${(-r * 0.04).toFixed(2)} ${yRise.toFixed(2)}, ${(-r * 0.18).toFixed(2)} ${yRise.toFixed(2)}`,
    `C ${(-r * 0.34).toFixed(2)} ${yRise.toFixed(2)}, ${(-r * 0.38).toFixed(2)} ${yDip2.toFixed(2)}, ${(-r * 0.56).toFixed(2)} ${yDip2.toFixed(2)}`,
    `C ${(-r * 0.76).toFixed(2)} ${yDip2.toFixed(2)}, ${(-r * 0.88).toFixed(2)} ${yLeft.toFixed(2)}, ${(-pad).toFixed(2)} ${yLeft.toFixed(2)}`,
  ].join(' ');

  const glazeD = `M ${(-pad).toFixed(2)} ${(-pad).toFixed(2)} L ${pad.toFixed(2)} ${(-pad).toFixed(2)} L ${pad.toFixed(2)} ${yRight.toFixed(2)} ${waveCurve} Z`;
  const meniscusD = `M ${pad.toFixed(2)} ${yRight.toFixed(2)} ${waveCurve}`;
  const fadeIn = Math.min(1, mp / 0.18);
  const fadeOut = Math.max(0, 1 - Math.pow(mp, 1.8));
  return { r, glazeD, meniscusD, opacity: fadeIn * fadeOut * 0.88 };
}
