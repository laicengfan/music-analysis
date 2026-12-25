import {
  findLatestKeyframeIndex,
  type EffectNoteKeyframe,
  type EffectTrack,
} from './playEffectsEngine';
import { MAX_SHADER_NODES } from './liquidGlassShaders';
import type {
  ShaderFieldNodeInput,
  ShaderFieldRenderer,
  ShaderProgramMode,
} from './shaderFieldRenderer';

export function isWebglParadigmEffect(effect: string): effect is ShaderProgramMode {
  return (
    effect === 'shaderField' ||
    effect === 'liquidGlass' ||
    effect === 'frostedGlass' ||
    effect === 'prismGlass'
  );
}

export interface ParadigmNoteKeyframe extends EffectNoteKeyframe {
  noteKey: string;
}

export interface ParadigmTrack extends EffectTrack {
  keyframes: ParadigmNoteKeyframe[];
  /** 可选预计算的单轨最大音符时长（秒），用于精确 O(log N) 时间窗二分检索 */
  maxNoteDurSec?: number;
}

export interface AudioEnergyInput {
  rms: number;
  low: number;
  mid: number;
  high: number;
}

interface ShaderNodeSpring {
  w: number;
  vw: number;
  r: number;
  vr: number;
}

/**
 * WebGL 光学流体场与 Apple 液态玻璃 60fps 状态弹簧控制器：
 * - 针对 5,000+ 音符大曲目采用 O(log N + W) 时间窗二分查找，避免 O(N) 全轨遍历
 * - 复用内部对象池与缓冲 Set，实现每帧零 GC 内存分配
 */
export class ParadigmEffectsController {
  private lastPerfMs = 0;
  private shaderSprings = new Map<string, ShaderNodeSpring>();
  private smoothRms = 0;
  private activeKeys = new Set<string>();
  private nodePool: ShaderFieldNodeInput[] = [];
  private activeNodes: ShaderFieldNodeInput[] = [];
  private trackMaxDurCache = new WeakMap<ParadigmNoteKeyframe[], number>();

  private getTrackMaxDur(kfs: ParadigmNoteKeyframe[], provided?: number): number {
    if (provided !== undefined) return provided;
    let cached = this.trackMaxDurCache.get(kfs);
    if (cached === undefined) {
      let maxDur = 0.5;
      for (let i = 0; i < kfs.length; i++) {
        const d = kfs[i].endT - kfs[i].t;
        if (d > maxDur) maxDur = d;
      }
      cached = maxDur;
      this.trackMaxDurCache.set(kfs, cached);
    }
    return cached;
  }

  private computeDt(): number {
    const now = performance.now();
    if (this.lastPerfMs <= 0) {
      this.lastPerfMs = now;
      return 1 / 60;
    }
    const raw = (now - this.lastPerfMs) / 1000;
    this.lastPerfMs = now;
    return Math.max(0.004, Math.min(0.045, raw));
  }

  private pushPooledNode(
    x: number,
    y: number,
    r: number,
    weight: number,
    colorHex: string,
    priority = 0,
  ): void {
    const idx = this.activeNodes.length;
    let slot = this.nodePool[idx];
    if (!slot) {
      slot = { x, y, r, weight, colorHex, priority };
      this.nodePool[idx] = slot;
    } else {
      slot.x = x;
      slot.y = y;
      slot.r = r;
      slot.weight = weight;
      slot.colorHex = colorHex;
      slot.priority = priority;
    }
    this.activeNodes.push(slot);
  }

  /** 推进一帧弹簧阻尼光学节点物理状态并触发 WebGL 着色器渲染（含尾音收敛包络与液滴流动） */
  step(
    effect: string,
    nowSec: number,
    tracks: ParadigmTrack[],
    audioEnergy: AudioEnergyInput,
    shaderRenderer: ShaderFieldRenderer | null,
    viewportLeft: number,
    viewportWidth: number,
    viewportHeight: number,
    isLightBg = false,
    viewportTop = 0,
  ): boolean {
    if (!isWebglParadigmEffect(effect)) return false;
    const isFrostedGlass = effect === 'frostedGlass';
    const isPrismGlass = effect === 'prismGlass';
    const isLiquidDroplet = effect === 'liquidGlass' || isPrismGlass;
    const dt = this.computeDt();

    if (shaderRenderer) {
      // 轻度耦合实时音频响度，赋予光学折射自然的呼吸起伏
      this.smoothRms =
        audioEnergy.rms > this.smoothRms
          ? this.smoothRms + (audioEnergy.rms - this.smoothRms) * 0.35
          : this.smoothRms + (audioEnergy.rms - this.smoothRms) * 0.12;

      this.activeNodes.length = 0;
      this.activeKeys.clear();

      for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
        const track = tracks[tIdx];
        const kfs = track.keyframes;
        const n = kfs.length;
        if (n === 0) continue;

        // 确保尾音向内完全收敛在 AudioEngine 的 1.38s 尾声结束之前平滑收尾
        const last = kfs[n - 1];
        const finaleEnd = Math.max(last.endT, last.t + 1.3);
        const retractDur = Math.min(0.84, Math.max(0.46, finaleEnd - last.t - 0.16));
        const retractStart = finaleEnd - retractDur;
        const retractU =
          nowSec <= retractStart
            ? 0
            : Math.min(1, (nowSec - retractStart) / Math.max(0.12, retractDur));
        // 单调平滑 S 曲线呼出包络（0 -> 1 零回弹）
        const retractEase = retractU <= 0 ? 0 : retractU * retractU * (3 - 2 * retractU);

        if (retractU >= 0.998) continue;

        // 相邻音符间的表面张力液滴流动（折射流光与虹彩棱镜共用）
        if (isLiquidDroplet && nowSec >= kfs[0].t - 0.14 && nowSec <= finaleEnd) {
          const latestIdx = findLatestKeyframeIndex(kfs, nowSec);
          if (latestIdx >= 0 && latestIdx < n - 1) {
            const a = kfs[latestIdx];
            const b = kfs[latestIdx + 1];
            const span = Math.max(0.06, b.t - a.t);
            const rawU = Math.max(0, Math.min(1, (nowSec - a.t) / span));
            const glideU = rawU * rawU * (3 - 2 * rawU);
            const dx = b.x - a.x;
            const dy = b.centerY - a.centerY;
            const dist = Math.hypot(dx, dy);
            const arcLift = Math.min(20, dist * 0.08) * Math.sin(glideU * Math.PI);
            const gx = a.x + dx * glideU - viewportLeft;
            const gy = a.centerY + dy * glideU - arcLift - viewportTop;
            if (
              gx >= -140 &&
              gx <= viewportWidth + 140 &&
              gy >= -140 &&
              gy <= viewportHeight + 140
            ) {
              const travelPresence = Math.sin(glideU * Math.PI);
              const radiusMult = isPrismGlass ? 1.04 : 0.94;
              const baseR =
                (a.radius + (b.radius - a.radius) * glideU) * (radiusMult + 0.24 * travelPresence);
              const beadW = (0.78 + 0.22 * travelPresence) * (1 - retractEase);
              if (beadW > 0.02) {
                this.pushPooledNode(gx, gy, baseR, beadW, glideU < 0.55 ? a.color : b.color, 2);
                if (dist > a.radius * 1.4 && travelPresence > 0.12) {
                  const neckU = Math.max(0, glideU - 0.16);
                  const nx = a.x + dx * neckU - viewportLeft;
                  const ny =
                    a.centerY +
                    dy * neckU -
                    Math.min(16, dist * 0.065) * Math.sin(neckU * Math.PI) -
                    viewportTop;
                  this.pushPooledNode(
                    nx,
                    ny,
                    baseR * (0.64 + 0.12 * travelPresence),
                    beadW * 0.78 * travelPresence,
                    a.color,
                    0,
                  );
                }
              }
            }
          }
        }

        // O(log N) 时间窗定位：直接跳转到最早可能处于活跃态的音符下标
        const maxDur = this.getTrackMaxDur(kfs, track.maxNoteDurSec);
        const lookbackSec = Math.max(isFrostedGlass ? 2.4 : 1.8, maxDur + (isFrostedGlass ? 1.65 : 1.15));
        const startIdx = Math.max(0, findLatestKeyframeIndex(kfs, nowSec - lookbackSec));
        const endLimitSec = nowSec + 0.25;

        for (let i = startIdx; i < n; i++) {
          const kf = kfs[i];
          if (kf.t > endLimitSec) break;

          const isLast = i === n - 1;
          const noteDur = Math.max(0.12, kf.endT - kf.t);
          const lingerDur = isLast
            ? Math.max(0.5, finaleEnd - kf.endT)
            : isFrostedGlass
              ? Math.min(1.28, 0.86 + noteDur * 0.28)
              : isLiquidDroplet
                ? Math.min(0.68, 0.44 + noteDur * 0.2)
                : Math.min(0.92, 0.64 + noteDur * 0.24);

          const inWindow = nowSec >= kf.t - 0.18 && nowSec <= kf.endT + lingerDur + 0.15;
          const existingSpring = this.shaderSprings.get(kf.noteKey);
          if (!inWindow && !existingSpring) continue;

          const rawLocalX = kf.x - viewportLeft;
          const rawLocalY = kf.centerY - viewportTop;
          if (
            rawLocalX < -180 ||
            rawLocalX > viewportWidth + 180 ||
            rawLocalY < -180 ||
            rawLocalY > viewportHeight + 180
          ) {
            continue;
          }

          // 按各光学原型的特征自适应音符时值呼吸深度
          const durFactor = Math.max(0, Math.min(1, (noteDur - 0.18) / 0.75));
          const depthScale = isFrostedGlass
            ? 1.54 + durFactor * 0.32
            : isPrismGlass
              ? 1.42 + durFactor * 0.28
              : isLiquidDroplet
                ? 1.32 + durFactor * 0.24
                : 0.78 + durFactor * 0.36;

          let targetW = 0;
          let targetR = isLiquidDroplet || isFrostedGlass ? 0.34 : 0.22;
          const isDecaying = nowSec > kf.endT || retractU > 0;

          if (nowSec < kf.t - 0.18) {
            targetW = 0;
            targetR = isLiquidDroplet || isFrostedGlass ? 0.34 : 0.22;
          } else if (nowSec < kf.t) {
            const preU = (nowSec - (kf.t - 0.18)) / 0.18;
            const preEase = preU * preU * (3 - 2 * preU);
            targetW = preEase * (isLiquidDroplet || isFrostedGlass ? 0.44 : 0.32);
            targetR = (isLiquidDroplet || isFrostedGlass ? 0.68 : 0.45) + 0.45 * preEase * depthScale;
          } else if (isLast) {
            const holdDt = nowSec - kf.t;
            const chestBreath = 1 + 0.06 * Math.sin(holdDt * 4.0) * (1 - retractEase);
            const audioBoost = 1 + this.smoothRms * 0.12 * (1 - retractEase);
            targetW = Math.max(0, (1 - retractEase) * (0.95 + 0.05 * chestBreath));
            targetR = Math.max(0.18, depthScale * chestBreath * audioBoost * (1 - retractEase * 0.78));
          } else if (nowSec <= kf.endT) {
            const holdDt = nowSec - kf.t;
            const breathAmp = isFrostedGlass ? 0.05 + 0.07 * durFactor : 0.035 + 0.055 * durFactor;
            const chestBreath = 1 + breathAmp * Math.sin(holdDt * (isFrostedGlass ? 3.2 : 4.2));
            const audioBoost = 1 + this.smoothRms * (isFrostedGlass ? 0.16 : 0.12);
            targetW = Math.min(1.04, 0.94 + 0.06 * chestBreath);
            targetR = depthScale * chestBreath * audioBoost;
          } else {
            const tail = Math.min(1, (nowSec - kf.endT) / Math.max(0.14, lingerDur));
            const tailEase = tail * tail * (3 - 2 * tail);
            targetW = Math.max(0, 1 - tailEase);
            targetR = Math.max(0.24, depthScale * (1 - tailEase * 0.68));
          }

          if (!isLast && retractEase > 0) {
            targetW *= 1 - retractEase;
            targetR *= Math.max(0.22, 1 - retractEase * 0.55);
          }

          let sp = existingSpring;
          if (!sp) {
            sp = { w: 0, vw: 0, r: isLiquidDroplet || isFrostedGlass ? 0.48 : 0.25, vr: 0 };
            this.shaderSprings.set(kf.noteKey, sp);
          }
          // 差异化弹簧阻尼：霜玉空间更舒缓柔和，折射流光与虹彩棱镜更利落清脆
          const kW = isFrostedGlass
            ? isDecaying ? 96 : 112
            : isLiquidDroplet
              ? isDecaying ? 175 : 195
              : isDecaying ? 145 : 128;
          const cW = isFrostedGlass
            ? isDecaying ? 22 : 18.5
            : isLiquidDroplet
              ? isDecaying ? 30 : 20.5
              : isDecaying ? 28 : 16.2;
          const kR = isFrostedGlass
            ? isDecaying ? 92 : 108
            : isLiquidDroplet
              ? isDecaying ? 168 : 185
              : isDecaying ? 140 : 118;
          const cR = isFrostedGlass
            ? isDecaying ? 21 : 17.5
            : isLiquidDroplet
              ? isDecaying ? 28 : 18.8
              : isDecaying ? 27 : 15.2;

          sp.vw += (kW * (targetW - sp.w) - cW * sp.vw) * dt;
          sp.w += sp.vw * dt;
          sp.vr += (kR * (targetR - sp.r) - cR * sp.vr) * dt;
          sp.r += sp.vr * dt;

          if (sp.w < 0) {
            sp.w = 0;
            if (sp.vw < 0) sp.vw = 0;
          }

          const ceilingW = retractU > 0 ? 1 - retractEase : 1;
          const clampedW = Math.max(0, Math.min(ceilingW, sp.w));
          const maxR = isFrostedGlass ? 1.98 : isPrismGlass ? 1.8 : isLiquidDroplet ? 1.68 : 1.38;
          const clampedR = Math.max(0.14, Math.min(maxR, sp.r));

          if (clampedW > 0.012) {
            this.activeKeys.add(kf.noteKey);
            this.pushPooledNode(
              rawLocalX,
              rawLocalY,
              kf.radius * clampedR,
              Math.min(1, clampedW),
              kf.color,
              1,
            );
          } else if (targetW <= 0.001) {
            this.shaderSprings.delete(kf.noteKey);
          } else {
            this.activeKeys.add(kf.noteKey);
          }
        }
      }

      if (this.shaderSprings.size > this.activeKeys.size) {
        for (const key of this.shaderSprings.keys()) {
          if (!this.activeKeys.has(key)) this.shaderSprings.delete(key);
        }
      }

      if (this.activeNodes.length > MAX_SHADER_NODES) {
        this.activeNodes.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.weight - a.weight);
      }
      shaderRenderer.render(
        viewportWidth,
        viewportHeight,
        nowSec,
        this.activeNodes,
        this.smoothRms,
        effect,
        isLightBg,
        viewportLeft,
        viewportTop,
      );
    }
    return true;
  }

  /** 清空内部弹簧状态机与对象池并重置 WebGL 画布 */
  reset(shaderRenderer: ShaderFieldRenderer | null): void {
    this.lastPerfMs = 0;
    this.shaderSprings.clear();
    this.activeKeys.clear();
    this.activeNodes.length = 0;
    this.smoothRms = 0;
    shaderRenderer?.clear();
  }
}
