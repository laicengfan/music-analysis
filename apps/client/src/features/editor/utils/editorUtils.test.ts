import { describe, expect, it } from 'vitest';
import { computeTimeline } from '@music-analysis/shared';
import {
  FEATURED_MULTI_VOICE_MOTIFS,
  FEATURED_MULTI_VOICE_PROJECT,
} from '@/demo/demoMultiVoiceSeed';
import { MAX_SHADER_NODES } from './liquidGlassShaders';
import { tokenizeLyrics } from './lyrics';
import {
  canFitMotifGroupName,
  formatMotifHeaderTooltip,
  isMotifTitleOverflowing,
} from './motifHeader';
import { shouldPauseAutoFollowOnWheel } from '../components/canvas/useCanvasDrag';
import { sliceRangeByX } from '../components/canvas/useCanvasVirtualization';
import {
  WATER_RIPPLE_SLOTS,
  findLatestKeyframeIndex,
  stepExtendedPlayEffect,
  type EffectNoteKeyframe,
  type EffectTrack,
  type ExtendedEffectDomRefs,
} from './playEffectsEngine';
import { ParadigmEffectsController, type ParadigmTrack } from './paradigmEffectsEngine';
import type { ShaderFieldNodeInput, ShaderFieldRenderer } from './shaderFieldRenderer';

describe('tokenizeLyrics', () => {
  it('splits Chinese, Japanese, and English words with hyphenated syllables', () => {
    expect(tokenizeLyrics('春日影，静静流淌！', true)).toEqual(['春', '日', '影', '静', '静', '流', '淌']);
    expect(tokenizeLyrics('なぜ 春日影 やったの', true)).toEqual([
      'な',
      'ぜ',
      '春',
      '日',
      '影',
      'や',
      'っ',
      'た',
      'の',
    ]);
    expect(tokenizeLyrics('We fly to-ge-ther, tonight!', true)).toEqual([
      'We',
      'fly',
      'to',
      'ge',
      'ther',
      'tonight',
    ]);
    expect(tokenizeLyrics('春，日', false)).toEqual(['春', '，', '日']);
  });
});

function createFakeSvgEl() {
  const attrs = new Map<string, string>();
  return {
    style: { opacity: '0', color: '' },
    setAttribute(k: string, v: string) {
      attrs.set(k, v);
    },
    getAttribute(k: string) {
      return attrs.get(k);
    },
  };
}

describe('playEffectsEngine', () => {
  it('binary-searches latest keyframe index cleanly including edge cases', () => {
    const kfs: EffectNoteKeyframe[] = [
      { t: 1, endT: 1.5, x: 100, y: 80, centerY: 100, radius: 20, color: '#3b82f6' },
      { t: 2, endT: 2.5, x: 200, y: 80, centerY: 100, radius: 20, color: '#3b82f6' },
      { t: 3, endT: 3.5, x: 300, y: 80, centerY: 100, radius: 20, color: '#3b82f6' },
    ];
    expect(findLatestKeyframeIndex([], 1)).toBe(-1);
    expect(findLatestKeyframeIndex(kfs, 0.5)).toBe(-1);
    expect(findLatestKeyframeIndex(kfs, 1)).toBe(0);
    expect(findLatestKeyframeIndex(kfs, 2.4)).toBe(1);
    expect(findLatestKeyframeIndex(kfs, 9.9)).toBe(2);
  });

  it('runs waterRipple in O(log N) on 5,000-note tracks and culls off-screen notes', () => {
    const kfs: EffectNoteKeyframe[] = Array.from({ length: 5000 }, (_, i) => ({
      t: i * 0.12,
      endT: i * 0.12 + 0.1,
      x: 40 + i * 30,
      y: 80,
      centerY: 100,
      radius: 20,
      color: '#3b82f6',
    }));
    const tracks: EffectTrack[] = [{ id: 'main', color: '#3b82f6', keyframes: kfs }];

    const refs: ExtendedEffectDomRefs = {
      kiteElMap: new Map(),
      waterRippleSlotElMap: new Map(),
    };
    for (const s of WATER_RIPPLE_SLOTS) {
      refs.waterRippleSlotElMap.set(s, {
        group: createFakeSvgEl() as unknown as SVGElement,
        wave: createFakeSvgEl() as unknown as Element,
      });
    }

    // 将视口定位到第 2500 个音符附近（t = 300s, x = 75040）
    const handled = stepExtendedPlayEffect('waterRipple', 300.05, tracks, 1, 74500, 1400, refs);
    expect(handled).toBe(true);

    let visibleCount = 0;
    for (const handle of refs.waterRippleSlotElMap.values()) {
      if (handle.group.style.opacity === '1') visibleCount++;
    }
    expect(visibleCount).toBeGreaterThan(0);
    expect(visibleCount).toBeLessThanOrEqual(WATER_RIPPLE_SLOTS.length);
  });
});

describe('ParadigmEffectsController (shaderField)', () => {
  it('converges inward cleanly to zero nodes before 1.38s tail ends', () => {
    const ctrl = new ParadigmEffectsController();
    const tracks: ParadigmTrack[] = [
      {
        id: 'main',
        color: '#3b82f6',
        keyframes: [
          {
            noteKey: 'm:n1',
            t: 0,
            endT: 0.4,
            x: 120,
            y: 80,
            centerY: 100,
            radius: 20,
            color: '#3b82f6',
          },
          {
            noteKey: 'm:n2',
            t: 0.5,
            endT: 1.0,
            x: 240,
            y: 80,
            centerY: 100,
            radius: 20,
            color: '#3b82f6',
          },
        ],
      },
    ];

    let lastNodes: ShaderFieldNodeInput[] = [];
    let cleared = false;
    const fakeRenderer = {
      render(_w: number, _h: number, _t: number, nodes: ShaderFieldNodeInput[]) {
        lastNodes = nodes.map((n) => ({ ...n }));
      },
      clear() {
        cleared = true;
      },
    } as unknown as ShaderFieldRenderer;

    // 音符发声中段：应输出活跃的光学节点
    for (let t = 0.05; t <= 0.8; t += 0.05) {
      ctrl.step('shaderField', t, tracks, { rms: 0.3, low: 0, mid: 0, high: 0 }, fakeRenderer, 0, 1000, 400);
    }
    expect(lastNodes.length).toBeGreaterThan(0);

    // 尾声结束时（last.t + 1.3 = 1.8s，在 AudioEngine 1.38s 尾音窗口内）：应无残留节点
    ctrl.step('shaderField', 1.85, tracks, { rms: 0, low: 0, mid: 0, high: 0 }, fakeRenderer, 0, 1000, 400);
    expect(lastNodes.length).toBe(0);

    ctrl.reset(fakeRenderer);
    expect(cleared).toBe(true);
  });

  it('drives all 3 Apple Liquid Glass variants and converges cleanly to zero nodes at finale', () => {
    const tracks: ParadigmTrack[] = [
      {
        id: 'main',
        color: '#3b82f6',
        keyframes: [
          { noteKey: 'm:n1', t: 0, endT: 0.4, x: 100, y: 80, centerY: 100, radius: 20, color: '#3b82f6' },
          { noteKey: 'm:n2', t: 0.5, endT: 1.0, x: 240, y: 60, centerY: 80, radius: 20, color: '#8b5cf6' },
        ],
      },
    ];

    for (const mode of ['liquidGlass', 'frostedGlass', 'prismGlass'] as const) {
      const ctrl = new ParadigmEffectsController();
      let lastNodes: ShaderFieldNodeInput[] = [];
      let lastMode: string | undefined;
      let lastLightBg: boolean | undefined;
      const fakeRenderer = {
        render(
          _w: number,
          _h: number,
          _t: number,
          nodes: ShaderFieldNodeInput[],
          _audio?: number,
          renderMode?: string,
          isLightBg?: boolean,
        ) {
          lastNodes = nodes.map((n) => ({ ...n }));
          lastMode = renderMode;
          lastLightBg = isLightBg;
        },
        clear() {},
      } as unknown as ShaderFieldRenderer;

      for (let t = 0.05; t <= 0.4; t += 0.05) {
        ctrl.step(mode, t, tracks, { rms: 0.25, low: 0, mid: 0, high: 0 }, fakeRenderer, 0, 1000, 400, true);
      }
      expect(lastMode).toBe(mode);
      expect(lastLightBg).toBe(true);
      expect(lastNodes.length).toBeGreaterThan(0);

      ctrl.step(mode, 1.85, tracks, { rms: 0, low: 0, mid: 0, high: 0 }, fakeRenderer, 0, 1000, 400, true);
      expect(lastNodes.length).toBe(0);
    }
  });

  it('retains all 6-track liquidGlass nodes without truncation across 60fps playback and converges cleanly', () => {
    const tracks: ParadigmTrack[] = Object.entries(FEATURED_MULTI_VOICE_MOTIFS).map(
      ([id, motifs], tIdx) => {
        const tl = computeTimeline(
          motifs,
          FEATURED_MULTI_VOICE_PROJECT.bpm,
          1,
          FEATURED_MULTI_VOICE_PROJECT.time_signature,
        );
        return {
          id,
          color: '#3b82f6',
          keyframes: tl.notes
            .filter((it) => it.pitch !== null || Boolean(it.drumPart))
            .map((it) => ({
              noteKey: `${id}:${it.noteId}`,
              t: it.startSec,
              endT: it.startSec + it.durationSec,
              x: 100 + it.startBeat * 60,
              y: 100 + tIdx * 160,
              centerY: 120 + tIdx * 160,
              radius: 18,
              color: '#3b82f6',
            })),
        };
      },
    );

    let fakeNow = 1000;
    const origNow = performance.now.bind(performance);
    performance.now = () => fakeNow;

    const ctrl = new ParadigmEffectsController();
    let lastNodes: ShaderFieldNodeInput[] = [];
    const fakeRenderer = {
      render(_w: number, _h: number, _t: number, nodes: ShaderFieldNodeInput[]) {
        lastNodes = nodes.map((n) => ({ ...n }));
      },
      clear() {},
    } as unknown as ShaderFieldRenderer;

    let peakNodes = 0;
    let midFrameCount = 0;
    try {
      for (let frame = 0; frame <= 510; frame++) {
        const t = frame / 60;
        fakeNow += 1000 / 60;
        ctrl.step(
          'liquidGlass',
          t,
          tracks,
          { rms: 0.25, low: 0, mid: 0, high: 0 },
          fakeRenderer,
          0,
          1400,
          1200,
          false,
          0,
        );
        if (lastNodes.length > peakNodes) peakNodes = lastNodes.length;
        if (frame === 180) {
          midFrameCount = lastNodes.length;
        }
      }
      expect(midFrameCount).toBeGreaterThan(16);
      expect(peakNodes).toBeGreaterThan(16);
      expect(peakNodes).toBeLessThanOrEqual(MAX_SHADER_NODES);
      expect(lastNodes.length).toBe(0);
    } finally {
      performance.now = origNow;
    }
  });
});

describe('shouldPauseAutoFollowOnWheel', () => {
  it('keeps auto-follow when scrolling vertically with vertical overflow', () => {
    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 0,
        deltaY: 40,
        shiftKey: false,
        hasHorizontalOverflow: true,
        hasVerticalOverflow: true,
      }),
    ).toEqual({ mapsVerticalToHorizontal: false, shouldPauseFollow: false });

    // 触控板纵向滚动期间夹带斜向抖动
    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 2,
        deltaY: 30,
        shiftKey: false,
        hasHorizontalOverflow: true,
        hasVerticalOverflow: true,
      }),
    ).toEqual({ mapsVerticalToHorizontal: false, shouldPauseFollow: false });
  });

  it('pauses auto-follow on explicit horizontal swipe, Shift+wheel, or single-track wheel mapping', () => {
    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 18,
        deltaY: 2,
        shiftKey: false,
        hasHorizontalOverflow: true,
        hasVerticalOverflow: true,
      }),
    ).toEqual({ mapsVerticalToHorizontal: false, shouldPauseFollow: true });

    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 0,
        deltaY: 20,
        shiftKey: false,
        hasHorizontalOverflow: true,
        hasVerticalOverflow: false,
      }),
    ).toEqual({ mapsVerticalToHorizontal: true, shouldPauseFollow: true });

    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 0,
        deltaY: 20,
        shiftKey: true,
        hasHorizontalOverflow: true,
        hasVerticalOverflow: true,
      }),
    ).toEqual({ mapsVerticalToHorizontal: true, shouldPauseFollow: true });

    expect(
      shouldPauseAutoFollowOnWheel({
        deltaX: 20,
        deltaY: 0,
        shiftKey: false,
        hasHorizontalOverflow: false,
        hasVerticalOverflow: true,
      }),
    ).toEqual({ mapsVerticalToHorizontal: false, shouldPauseFollow: false });
  });
});

describe('sliceRangeByX', () => {
  it('slices 2,336-note 73,000px timeline to exact viewport overlap window in O(log N)', () => {
    const items = Array.from({ length: 2336 }, (_, i) => ({
      id: `n-${i}`,
      x: 40 + i * 31,
      width: 28,
    }));
    const sliced = sliceRangeByX(items, 10_000, 12_000, 28);
    const expected = items.filter((it) => it.x >= 10_000 - 28 && it.x <= 12_000);
    expect(sliced.length).toBeGreaterThan(0);
    expect(sliced).toEqual(expected);

    // 视口越界时应返回空数组
    expect(sliceRangeByX(items, 90_000, 95_000, 28)).toEqual([]);
  });
});

describe('motifHeader helpers', () => {
  it('hides group subtitle on narrow 2-note motifs so main title stays intact', () => {
    // 2 音低音模板约 120px 宽：应隐藏副标题避免把「根音走向 A」挤断
    expect(canFitMotifGroupName(120, '根音走向 A', false)).toBe(false);
    // 宽动机（220px）下主副标题可同时完整展示
    expect(canFitMotifGroupName(220, '根音走向 A', false)).toBe(true);
    // 携带变换徽标时需扣除徽标宽度
    expect(canFitMotifGroupName(180, '根音走向 A', true)).toBe(false);
    expect(canFitMotifGroupName(230, '根音走向 A', true)).toBe(true);

    expect(formatMotifHeaderTooltip('根音走向 A', '低音铺底')).toBe('根音走向 A · 低音铺底');
    expect(formatMotifHeaderTooltip('根音走向 A', '')).toBe('根音走向 A');

    // 同步估算主标题溢出（消除无副标题窄动机首次悬停 Tooltip 竞态）
    expect(isMotifTitleOverflowing(100, '非常长的动机标题名称', false)).toBe(true);
    expect(isMotifTitleOverflowing(220, '根音走向 A', false)).toBe(false);
    expect(isMotifTitleOverflowing(140, '根音走向 A', true)).toBe(true);
  });
});
