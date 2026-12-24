export interface EffectNoteKeyframe {
  t: number;
  endT: number;
  x: number;
  y: number;
  centerY: number;
  radius: number;
  color: string;
}

export interface EffectTrack {
  id: string;
  color: string;
  keyframes: EffectNoteKeyframe[];
}

export interface DirectionalSample {
  visible: boolean;
  x: number;
  y: number;
  angleDeg: number;
  color: string;
  opacity: number;
}

export interface WaterRippleSlotHandle {
  group: SVGElement;
  wave: Element | null;
}

export interface KiteElHandle {
  group: SVGElement;
  wakeL: Element | null;
  wakeR: Element | null;
  body: SVGElement | null;
}

export interface ExtendedEffectDomRefs {
  kiteElMap: Map<string, KiteElHandle>;
  waterRippleSlotElMap: Map<number, WaterRippleSlotHandle>;
}

export const WATER_RIPPLE_SLOTS = Array.from({ length: 18 }, (_, i) => i);

/** O(log N) 二分查找最后一个满足 kf.t <= sampleSec 的关键帧下标（早于首音返回 -1） */
export function findLatestKeyframeIndex(kfs: EffectNoteKeyframe[], sampleSec: number): number {
  let lo = -1;
  let l = 0;
  let h = kfs.length - 1;
  while (l <= h) {
    const m = (l + h) >> 1;
    if (kfs[m].t <= sampleSec) {
      lo = m;
      l = m + 1;
    } else {
      h = m - 1;
    }
  }
  return lo;
}

const KITE_HIDDEN: DirectionalSample = {
  visible: false,
  x: 0,
  y: 0,
  angleDeg: 0,
  color: '#3b82f6',
  opacity: 0,
};

/** 采样「纸鸢 · 气流双丝」气动位置与切线航向角 */
export function sampleKiteState(
  kfs: EffectNoteKeyframe[],
  sampleSec: number,
  z: number,
): DirectionalSample {
  if (kfs.length === 0) return KITE_HIDDEN;

  const posAt = (sec: number): { x: number; y: number; color: string; op: number; vis: boolean } => {
    const first = kfs[0];
    const last = kfs[kfs.length - 1];
    const FINALE_DUR = 1.1;
    const lastDur = Math.max(0.15, last.endT - last.t);
    const finaleHold = Math.max(0, lastDur - FINALE_DUR);
    const finaleEnd = last.t + finaleHold + FINALE_DUR;
    if (sec < first.t - 0.05 || sec > finaleEnd + 0.05) {
      return { x: 0, y: 0, color: first.color, op: 0, vis: false };
    }
    const baseHover = (kf: EffectNoteKeyframe) => Math.max(14 * z, kf.centerY - kf.radius - 10 * z);

    if (sec <= first.t) {
      return {
        x: first.x - (first.t - sec) * 140 * z,
        y: baseHover(first),
        color: first.color,
        op: Math.max(0, Math.min(1, (sec - (first.t - 0.05)) / 0.05)),
        vis: true,
      };
    }
    if (sec >= last.t) {
      const el = sec - last.t;
      const by = baseHover(last);
      if (el < finaleHold) {
        return {
          x: last.x + Math.sin(el * 3.0) * 5 * z,
          y: by + Math.sin(el * 6.0) * 2.2 * z,
          color: last.color,
          op: 1,
          vis: true,
        };
      }
      const u = Math.min(1, (el - finaleHold) / FINALE_DUR);
      const ease = 1 - Math.pow(1 - u, 2.0);
      return {
        x: last.x + ease * 58 * z,
        y: Math.max(10 * z, by - ease * 34 * z - Math.sin(u * Math.PI) * 6 * z),
        color: last.color,
        op: Math.max(0, 1 - Math.pow(u, 1.6)),
        vis: u < 0.995,
      };
    }

    const lo = findLatestKeyframeIndex(kfs, sec);
    const idx = Math.max(0, Math.min(kfs.length - 2, lo));
    const a = kfs[idx];
    const b = kfs[idx + 1];
    const gap = Math.max(1e-4, b.t - a.t);
    const u = Math.max(0, Math.min(1, (sec - a.t) / gap));
    const s = u * u * (3 - 2 * u);
    const ay = baseHover(a);
    const by = baseHover(b);
    const swoop = Math.sin(s * Math.PI) * Math.min(16 * z, 5 * z + Math.abs(b.x - a.x) * 0.05);
    return {
      x: a.x + (b.x - a.x) * s,
      y: Math.max(12 * z, ay + (by - ay) * s - swoop),
      color: u < 0.6 ? a.color : b.color,
      op: 1,
      vis: true,
    };
  };

  const cur = posAt(sampleSec);
  if (!cur.vis) return KITE_HIDDEN;
  const ahead = posAt(sampleSec + 0.025);
  const behind = posAt(sampleSec - 0.025);
  const vx = (ahead.vis ? ahead.x : cur.x) - (behind.vis ? behind.x : cur.x);
  const vy = (ahead.vis ? ahead.y : cur.y) - (behind.vis ? behind.y : cur.y);
  const rawDeg = Math.hypot(vx, vy) > 0.2 ? (Math.atan2(vy, vx) * 180) / Math.PI : 0;
  const angleDeg = Math.max(-48, Math.min(48, rawDeg));
  return {
    visible: true,
    x: cur.x,
    y: cur.y,
    angleDeg,
    color: cur.color,
    opacity: cur.op,
  };
}

/** 由纸鸢轨迹点生成左右翼尖双缕尾流曲线路径 */
export function buildKiteSlipstreams(
  pts: Array<{ x: number; y: number; angleDeg: number }>,
  wingHalfSpan: number,
): { leftD: string; rightD: string } {
  if (pts.length < 2) return { leftD: '', rightD: '' };
  let leftD = '';
  let rightD = '';
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const rad = (p.angleDeg * Math.PI) / 180;
    const nx = -Math.sin(rad);
    const ny = Math.cos(rad);
    const backX = -Math.cos(rad) * wingHalfSpan * 0.8;
    const backY = -Math.sin(rad) * wingHalfSpan * 0.8;
    const lx = p.x + backX + nx * wingHalfSpan;
    const ly = p.y + backY + ny * wingHalfSpan;
    const rx = p.x + backX - nx * wingHalfSpan;
    const ry = p.y + backY - ny * wingHalfSpan;
    const cmd = i === 0 ? 'M' : 'L';
    leftD += `${cmd} ${lx.toFixed(1)} ${ly.toFixed(1)} `;
    rightD += `${cmd} ${rx.toFixed(1)} ${ry.toFixed(1)} `;
  }
  return { leftD: leftD.trim(), rightD: rightD.trim() };
}

const MAX_WATER_RIPPLE_DUR = 1.18;

/**
 * 60fps 命令式步进扩展播放动效（纸鸢与极简水波）：
 * 采用 O(log N) 时间窗二分查找、视口裁剪与预缓存 SVG 句柄（运行期 0 次 querySelector）。
 */
export function stepExtendedPlayEffect(
  effect: string,
  nowSec: number,
  tracks: EffectTrack[],
  z: number,
  svgWindowLeft: number,
  svgWindowWidth: number,
  refs: ExtendedEffectDomRefs,
): boolean {
  // 基础模式：参考 Ant Design 极简无边框扩散水波（水波 · 涟漪散开）
  if (effect === 'waterRipple') {
    const minVisX = svgWindowLeft - 80 * z;
    const maxVisX = svgWindowLeft + svgWindowWidth + 80 * z;
    let slot = 0;

    for (let tIdx = 0; tIdx < tracks.length && slot < WATER_RIPPLE_SLOTS.length; tIdx++) {
      const kfs = tracks[tIdx].keyframes;
      if (kfs.length === 0) continue;
      // O(log N) 直接跳转到当前时刻前的最近触发音符
      const latestIdx = findLatestKeyframeIndex(kfs, nowSec);
      if (latestIdx < 0) continue;

      for (let i = latestIdx; i >= 0 && slot < WATER_RIPPLE_SLOTS.length; i--) {
        const kf = kfs[i];
        const dt = nowSec - kf.t;
        // 关键帧按时间递增，一旦经过时长超过最大水波寿命立即早停
        if (dt > MAX_WATER_RIPPLE_DUR) break;

        const noteDur = Math.max(0.12, kf.endT - kf.t);
        const durFactor = Math.min(1, Math.max(0, (noteDur - 0.25) / 1.1));
        const totalDur = 0.62 + durFactor * 0.56;
        if (dt < 0 || dt > totalDur) continue;
        // 跳过可视 SVG 窗口之外的离屏水波
        if (kf.x < minVisX || kf.x > maxVisX) continue;

        const handle = refs.waterRippleSlotElMap.get(slot);
        if (!handle) continue;

        const u = dt / totalDur;
        // 模拟 Ant Design 标志性先快后缓扩散曲线 cubic-bezier(0.08, 0.82, 0.17, 1)
        const spreadEase = 1 - Math.pow(1 - u, 3.6);
        const maxSpread = (13 + durFactor * 5) * z;
        const r = kf.radius + spreadEase * maxSpread;
        const op = 0.44 * Math.pow(1 - u, 1.8);

        handle.group.style.opacity = '1';
        handle.group.style.color = kf.color;
        handle.group.setAttribute(
          'transform',
          `translate(${kf.x.toFixed(1)}, ${kf.centerY.toFixed(1)})`,
        );

        if (handle.wave) {
          handle.wave.setAttribute('r', r.toFixed(2));
          handle.wave.setAttribute('fill-opacity', op.toFixed(3));
        }

        slot++;
      }
    }
    for (let s = slot; s < WATER_RIPPLE_SLOTS.length; s++) {
      const unused = refs.waterRippleSlotElMap.get(s);
      if (unused && unused.group.style.opacity !== '0') {
        unused.group.style.opacity = '0';
      }
    }
    return true;
  }

  if (effect === 'kite') {
    const sampleCount = 10;
    const stepSec = 0.028;
    const strokeW = (1.15 * z).toFixed(2);
    for (const track of tracks) {
      const handle = refs.kiteElMap.get(track.id);
      if (!handle) continue;
      const head = sampleKiteState(track.keyframes, nowSec, z);
      if (!head.visible || head.opacity <= 0.01) {
        if (handle.group.style.opacity !== '0') handle.group.style.opacity = '0';
        continue;
      }
      handle.group.style.opacity = head.opacity.toFixed(3);
      handle.group.style.color = head.color;

      const pts: Array<{ x: number; y: number; angleDeg: number }> = [
        { x: head.x, y: head.y, angleDeg: head.angleDeg },
      ];
      for (let k = 1; k < sampleCount; k++) {
        const past = sampleKiteState(track.keyframes, nowSec - k * stepSec, z);
        if (!past.visible || past.opacity <= 0.05) break;
        pts.push({ x: past.x, y: past.y, angleDeg: past.angleDeg });
      }
      const { leftD, rightD } = buildKiteSlipstreams(pts, 4.6 * z);
      if (handle.wakeL) {
        handle.wakeL.setAttribute('d', leftD);
        handle.wakeL.setAttribute('stroke-width', strokeW);
      }
      if (handle.wakeR) {
        handle.wakeR.setAttribute('d', rightD);
        handle.wakeR.setAttribute('stroke-width', strokeW);
      }
      if (handle.body) {
        handle.body.setAttribute(
          'transform',
          `translate(${head.x.toFixed(1)}, ${head.y.toFixed(1)}) rotate(${head.angleDeg.toFixed(1)})`,
        );
      }
    }
    return true;
  }

  return false;
}

/** 立即隐藏并重置纸鸢尾流与全部水波涟漪槽位 DOM 元素 */
export function resetExtendedPlayEffects(refs: ExtendedEffectDomRefs): void {
  for (const h of refs.kiteElMap.values()) h.group.style.opacity = '0';
  for (const h of refs.waterRippleSlotElMap.values()) h.group.style.opacity = '0';
}
