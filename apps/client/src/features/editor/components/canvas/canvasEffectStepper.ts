import type { PlayEffectMode } from '@music-analysis/shared';
import { audioEngine } from '../../audio/AudioEngine';
import {
  findLatestKeyframeIndex,
  stepExtendedPlayEffect,
  type ExtendedEffectDomRefs,
} from '../../utils/playEffectsEngine';
import {
  isWebglParadigmEffect,
  type ParadigmEffectsController,
} from '../../utils/paradigmEffectsEngine';
import type { ShaderFieldRenderer } from '../../utils/shaderFieldRenderer';
import {
  buildOrbMeltPaths,
  buildTaperedTrailPaths,
  sampleFireflyState,
  sampleOrbState,
} from './orbFireflyMath';
import type {
  ConstellationArcSegment,
  ConstellationArcSlotHandle,
  FireflyHandle,
  FluidLineTrack,
  OrbMeltHandle,
  OrbTrack,
  ZoomMetrics,
} from './canvasTypes';

export const CONSTELLATION_ARC_SLOTS = Array.from({ length: 16 }, (_, i) => i);

export interface CanvasEffectStepContext {
  effect: PlayEffectMode;
  nowSec: number;
  zoomMetrics: ZoomMetrics;
  svgWindow: { left: number; width: number };
  shaderViewport: { left: number; top: number; width: number; height: number };
  isLightBg: boolean;
  fluidLineTracks: FluidLineTrack[];
  constellationArcSegments: ConstellationArcSegment[];
  orbTracks: OrbTrack[];
  contourProgressState: Map<string, number>;
  axisProgressState: Map<string, number>;
  contourLitElMap: Map<string, SVGElement>;
  axisLitElMap: Map<string, SVGElement>;
  sparkElMap: Map<string, SVGElement>;
  sketchNibElMap: Map<string, SVGElement>;
  constellationArcSlotElMap: Map<number, ConstellationArcSlotHandle>;
  constellationStarElMap: Map<string, SVGElement>;
  fireflyElMap: Map<string, FireflyHandle>;
  chimePinElMap: Map<string, SVGElement>;
  orbElMap: Map<string, SVGElement>;
  orbTrailElMap: Map<string, SVGElement>;
  orbMeltElMap: Map<string, OrbMeltHandle>;
  orbMeltClipElMap: Map<string, SVGCircleElement>;
  extRefs: ExtendedEffectDomRefs;
  paradigmController: ParadigmEffectsController;
  shaderFieldRenderer: ShaderFieldRenderer;
  applyLineProgress: (el: SVGElement | undefined, frac: number) => void;
  applySparkPosition: (el: SVGElement | undefined, visible: boolean, x?: number, y?: number) => void;
}

/**
 * 纯命令式 60fps 播放动效帧步进器（驱动全部 SVG 与 WebGL 动效）：
 * 零 Vue 响应式触发、零运行期 querySelector 查询、O(log N) 关键帧检索。
 */
export function stepCanvasEffectFrame(ctx: CanvasEffectStepContext): void {
  const { effect, nowSec, zoomMetrics, svgWindow } = ctx;
  const z = zoomMetrics.z;

  if (effect === 'ribbon' || effect === 'sketch' || effect === 'constellation') {
    for (const track of ctx.fluidLineTracks) {
      const kfs = track.keyframes;
      const first = kfs[0];
      const last = kfs[kfs.length - 1];
      const stateMap = track.kind === 'contour' ? ctx.contourProgressState : ctx.axisProgressState;
      const prevFrac = stateMap.get(track.key);
      if (nowSec < first.t - 0.04 && prevFrac === 0) continue;
      if (nowSec > last.t + 0.6 && prevFrac === 1) continue;

      let frac = 0;
      let sparkVisible = false;
      let sparkX = first.x;
      let sparkY = first.y;

      if (nowSec >= last.t) {
        frac = 1;
        sparkX = last.x;
        sparkY = last.y;
      } else if (nowSec > first.t) {
        let lo = 0;
        let hi = kfs.length - 2;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (kfs[mid].t <= nowSec) lo = mid;
          else hi = mid - 1;
        }
        const a = kfs[lo];
        const b = kfs[lo + 1];
        const u = Math.max(0, Math.min(1, (nowSec - a.t) / Math.max(1e-4, b.t - a.t)));
        frac = a.frac + (b.frac - a.frac) * u;
        sparkX = a.x + (b.x - a.x) * u;
        sparkY = a.y + (b.y - a.y) * u;
        sparkVisible = effect === 'ribbon' && frac > 0.005 && frac < 0.995;
      }

      const elMap = track.kind === 'contour' ? ctx.contourLitElMap : ctx.axisLitElMap;
      if (prevFrac === undefined || Math.abs(frac - prevFrac) > 0.0005) {
        stateMap.set(track.key, frac);
        ctx.applyLineProgress(elMap.get(track.key), frac);
      }
      if (track.kind === 'contour') {
        ctx.applySparkPosition(ctx.sparkElMap.get(track.key), sparkVisible, sparkX, sparkY);
        if (effect === 'sketch') {
          const nibEl = ctx.sketchNibElMap.get(track.key);
          if (nibEl) {
            if (nowSec < first.t - 0.02) {
              if (nibEl.style.opacity !== '0') nibEl.style.opacity = '0';
            } else if (nowSec <= last.t) {
              nibEl.style.opacity = '1';
              nibEl.setAttribute('transform', `translate(${sparkX.toFixed(1)}, ${sparkY.toFixed(1)})`);
            } else {
              const liftDt = nowSec - last.t;
              if (liftDt >= 0.52) {
                if (nibEl.style.opacity !== '0') nibEl.style.opacity = '0';
              } else {
                const lu = liftDt / 0.52;
                const ease = 1 - Math.pow(1 - lu, 2.2);
                nibEl.style.opacity = Math.max(0, 1 - Math.pow(lu, 1.4)).toFixed(3);
                nibEl.setAttribute(
                  'transform',
                  `translate(${(last.x + ease * 11 * z).toFixed(1)}, ${(last.y - ease * 13 * z).toFixed(1)})`,
                );
              }
            }
          }
        }
      }
    }

    if (effect === 'constellation') {
      const glowW = (zoomMetrics.strokeWidth + 2.2 * z).toFixed(2);
      const coreW = (1.15 * z).toFixed(2);
      const minVisX = svgWindow.left - 80 * z;
      const maxVisX = svgWindow.left + svgWindow.width + 80 * z;
      const segs = ctx.constellationArcSegments;

      let latestSeg = -1;
      let sl = 0;
      let sh = segs.length - 1;
      while (sl <= sh) {
        const sm = (sl + sh) >> 1;
        if (segs[sm].t2 <= nowSec) {
          latestSeg = sm;
          sl = sm + 1;
        } else {
          sh = sm - 1;
        }
      }

      let slot = 0;
      for (let i = latestSeg; i >= 0 && slot < CONSTELLATION_ARC_SLOTS.length; i--) {
        const seg = segs[i];
        const dt = nowSec - seg.t2;
        if (dt > 0.96) break;
        const dur = seg.isLast ? 0.95 : 0.68;
        if (dt < 0 || dt > dur || seg.x2 < minVisX || seg.x1 > maxVisX) continue;
        const handle = ctx.constellationArcSlotElMap.get(slot);
        if (!handle) continue;

        const u = dt / dur;
        const op = Math.min(1, u / 0.12) * Math.pow(1 - u, 1.7);
        if (op < 0.015) continue;

        const arch = Math.min(18 * z, 5 * z + seg.len * 0.11);
        const sign = seg.ny <= 0 ? 1 : -1;
        const cx = seg.mx + seg.nx * sign * arch * 2;
        const cy = seg.my + seg.ny * sign * arch * 2;
        const arcD = `M ${seg.x1.toFixed(1)} ${seg.y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${seg.x2.toFixed(1)} ${seg.y2.toFixed(1)}`;

        handle.group.style.opacity = '1';
        handle.group.style.color = seg.color;
        if (handle.glow) {
          handle.glow.setAttribute('d', arcD);
          handle.glow.setAttribute('stroke-width', glowW);
          handle.glow.setAttribute('stroke-opacity', (op * 0.42).toFixed(3));
        }
        if (handle.core) {
          handle.core.setAttribute('d', arcD);
          handle.core.setAttribute('stroke-width', coreW);
          handle.core.setAttribute('stroke-opacity', (op * 0.9).toFixed(3));
        }
        slot++;
      }
      for (let s = slot; s < CONSTELLATION_ARC_SLOTS.length; s++) {
        const unused = ctx.constellationArcSlotElMap.get(s);
        if (unused && unused.group.style.opacity !== '0') unused.group.style.opacity = '0';
      }

      for (const track of ctx.orbTracks) {
        const starEl = ctx.constellationStarElMap.get(track.id);
        if (!starEl || track.keyframes.length === 0) continue;
        const kfs = track.keyframes;
        const lo = findLatestKeyframeIndex(kfs, nowSec);
        if (lo < 0) {
          if (starEl.style.opacity !== '0') starEl.style.opacity = '0';
          continue;
        }
        const kf = kfs[lo];
        const isLast = lo === kfs.length - 1;
        const dt = nowSec - kf.t;
        const glintDur = isLast ? 1.15 : 0.54;
        if (dt < 0 || dt > glintDur) {
          if (starEl.style.opacity !== '0') starEl.style.opacity = '0';
        } else {
          const u = dt / glintDur;
          const env = Math.sin(Math.min(1, u) * Math.PI) * (1 - u * 0.3);
          const scale = (0.55 + 0.55 * Math.sin(u * Math.PI)) * (isLast ? 1.15 : 0.92);
          starEl.style.opacity = Math.max(0, Math.min(1, env * 0.92)).toFixed(3);
          starEl.style.color = kf.color;
          starEl.setAttribute(
            'transform',
            `translate(${kf.x.toFixed(1)}, ${(kf.centerY - kf.radius * 0.55).toFixed(1)}) rotate(${(u * (isLast ? 34 : 20)).toFixed(1)}) scale(${scale.toFixed(3)})`,
          );
        }
      }
    }
    return;
  }

  if (effect === 'firefly') {
    const glowW = (6.8 * z).toFixed(2);
    const filaW = (1.25 * z).toFixed(2);
    for (const track of ctx.orbTracks) {
      const handle = ctx.fireflyElMap.get(track.id);
      if (!handle) continue;
      const head = sampleFireflyState(track.keyframes, nowSec, z);
      if (!head.visible || head.opacity <= 0.01) {
        if (handle.group.style.opacity !== '0') handle.group.style.opacity = '0';
        continue;
      }
      handle.group.style.opacity = head.opacity.toFixed(3);
      handle.group.style.color = head.color;

      const trailPts: Array<{ x: number; y: number }> = [{ x: head.x, y: head.y }];
      for (let k = 1; k < 11; k++) {
        const past = sampleFireflyState(track.keyframes, nowSec - k * 0.032, z);
        if (!past.visible || past.opacity <= 0.05) break;
        trailPts.push({ x: past.x, y: past.y });
      }
      const { ribbonD, centerD } = buildTaperedTrailPaths(trailPts, 2.7 * z);
      if (handle.glowTrail) {
        handle.glowTrail.setAttribute('d', centerD);
        handle.glowTrail.setAttribute('stroke-width', glowW);
      }
      if (handle.ribbonTrail) handle.ribbonTrail.setAttribute('d', ribbonD);
      if (handle.filamentTrail) {
        handle.filamentTrail.setAttribute('d', centerD);
        handle.filamentTrail.setAttribute('stroke-width', filaW);
      }
      if (handle.headG) {
        handle.headG.setAttribute(
          'transform',
          `translate(${head.x.toFixed(1)}, ${head.y.toFixed(1)}) scale(${head.pulseScale.toFixed(3)})`,
        );
      }

      const fp = head.finaleProgress;
      for (let mi = 0; mi < 3; mi++) {
        const mote = handle.motes[mi];
        if (!mote) continue;
        if (fp <= 0.04) {
          mote.setAttribute('opacity', '0');
        } else {
          const delay = mi * 0.14;
          const mu = Math.max(0, Math.min(1, (fp - delay) / Math.max(0.1, 1 - delay)));
          const mx = head.x + (mi - 1) * (5.5 + mu * 7.5) * z + Math.sin(mu * 5 + mi) * 2.5 * z;
          const my = head.y - mu * (10 + mi * 4) * z;
          mote.setAttribute('cx', mx.toFixed(1));
          mote.setAttribute('cy', my.toFixed(1));
          mote.setAttribute('r', ((1.7 - mi * 0.25) * (1 - mu * 0.35) * z).toFixed(2));
          mote.setAttribute('opacity', (Math.sin(mu * Math.PI) * 0.85).toFixed(3));
        }
      }
    }
    return;
  }

  if (effect === 'chime') {
    for (const track of ctx.orbTracks) {
      const pinEl = ctx.chimePinElMap.get(track.id);
      if (!pinEl || track.keyframes.length === 0) continue;
      const kfs = track.keyframes;
      const lo = findLatestKeyframeIndex(kfs, nowSec);
      if (lo < 0) {
        if (pinEl.style.opacity !== '0') pinEl.style.opacity = '0';
        continue;
      }
      const kf = kfs[lo];
      const dt = nowSec - kf.t;
      if (dt < 0 || dt > 0.34) {
        if (pinEl.style.opacity !== '0') pinEl.style.opacity = '0';
      } else {
        const u = dt / 0.34;
        const lift = Math.sin(u * Math.PI) * 5.5 * z;
        const op = Math.sin(Math.min(1, u) * Math.PI);
        const tilt = -14 * Math.exp(-6 * u) * Math.sin(u * Math.PI * 2.5);
        pinEl.style.opacity = Math.max(0, Math.min(1, op * 0.92)).toFixed(3);
        pinEl.style.color = kf.color;
        pinEl.setAttribute(
          'transform',
          `translate(${kf.x.toFixed(1)}, ${(kf.centerY + kf.radius + 7 * z - lift).toFixed(1)}) rotate(${tilt.toFixed(1)})`,
        );
      }
    }
    return;
  }

  if (
    ctx.paradigmController.step(
      effect,
      nowSec,
      ctx.orbTracks,
      audioEngine.getRealtimeAudioEnergy(true),
      isWebglParadigmEffect(effect) ? ctx.shaderFieldRenderer : null,
      ctx.shaderViewport.left,
      ctx.shaderViewport.width,
      ctx.shaderViewport.height,
      ctx.isLightBg,
      ctx.shaderViewport.top,
    )
  ) {
    return;
  }

  if (
    stepExtendedPlayEffect(
      effect,
      nowSec,
      ctx.orbTracks,
      z,
      svgWindow.left,
      svgWindow.width,
      ctx.extRefs,
    )
  ) {
    return;
  }

  if (effect === 'orb') {
    const trailOffsets = [0.036, 0.072, 0.108];
    for (const track of ctx.orbTracks) {
      const st = sampleOrbState(track.keyframes, nowSec, z);
      const orbEl = ctx.orbElMap.get(track.id);
      if (orbEl) {
        if (!st.visible || st.opacity <= 0.01) {
          if (orbEl.style.opacity !== '0') orbEl.style.opacity = '0';
        } else {
          orbEl.style.opacity = st.opacity.toFixed(3);
          orbEl.setAttribute(
            'transform',
            `translate(${st.x.toFixed(1)}, ${st.y.toFixed(1)}) scale(${st.scaleX.toFixed(3)}, ${st.scaleY.toFixed(3)})`,
          );
          orbEl.style.color = st.color;
          const haloEl = orbEl.firstElementChild as SVGElement | null;
          if (haloEl) haloEl.setAttribute('transform', `scale(${st.haloScale.toFixed(3)})`);
        }
      }
      const meltHandle = ctx.orbMeltElMap.get(track.id);
      if (meltHandle) {
        const mp = st.meltProgress;
        if (!st.visible || mp <= 0.001 || mp >= 0.995) {
          if (meltHandle.group.style.opacity !== '0') meltHandle.group.style.opacity = '0';
        } else {
          const { r, glazeD, meniscusD, opacity } = buildOrbMeltPaths(st.meltRadius, mp);
          meltHandle.group.style.opacity = opacity.toFixed(3);
          meltHandle.group.style.color = st.color;
          meltHandle.group.setAttribute(
            'transform',
            `translate(${st.x.toFixed(1)}, ${st.meltCenterY.toFixed(1)})`,
          );
          ctx.orbMeltClipElMap.get(track.id)?.setAttribute('r', r.toFixed(2));
          meltHandle.glazePath?.setAttribute('d', glazeD);
          if (meltHandle.rimPath) {
            meltHandle.rimPath.setAttribute('d', meniscusD);
            meltHandle.rimPath.setAttribute('stroke-width', (1.1 * z).toFixed(2));
          }
        }
      }
      for (let ti = 0; ti < trailOffsets.length; ti++) {
        const tEl = ctx.orbTrailElMap.get(`${track.id}:${ti}`);
        if (!tEl) continue;
        const tst = sampleOrbState(track.keyframes, nowSec - trailOffsets[ti], z);
        if (!st.visible || !tst.visible || st.meltProgress > 0.05 || (st.isHolding && tst.isHolding) || st.opacity < 0.35) {
          if (tEl.style.opacity !== '0') tEl.style.opacity = '0';
        } else {
          const baseOp = ti === 0 ? 0.66 : ti === 1 ? 0.42 : 0.22;
          tEl.style.opacity = (baseOp * st.opacity * tst.opacity).toFixed(3);
          tEl.setAttribute('transform', `translate(${tst.x.toFixed(1)}, ${tst.y.toFixed(1)})`);
          tEl.style.color = tst.color;
        }
      }
    }
  }
}
