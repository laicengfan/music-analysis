<script setup lang="ts">
/**
 * 画布背景窗口化 SVG 与 WebGL 光场宿主组件：
 * 挂载底色网格、小节线、WebGL 光学流体/液态玻璃画布、水波涟漪槽、轮廓线、鼓轴脉冲杆、音程标签与幽灵对比线。
 */
import type { Motif } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import { WATER_RIPPLE_SLOTS } from '../../utils/playEffectsEngine';
import { isWebglParadigmEffect } from '../../utils/paradigmEffectsEngine';
import { CONSTELLATION_ARC_SLOTS } from './usePlaybackEffects';
import type {
  DraggingState,
  DrumAxisLine,
  DrumPulseStem,
  GhostContour,
  IntervalSegment,
  OrbTrack,
  SettlingItem,
  VisibleOverlayLane,
  ZoomMetrics,
} from './canvasTypes';

defineProps<{
  hideGrid: boolean;
  svgWindow: { left: number; width: number };
  canvasDisplayHeight: number;
  zoomMetrics: ZoomMetrics;
  horizontalGridYs: number[];
  motifHeaders: Array<{ motif: Motif; x: number; width: number }>;
  ghostContours: GhostContour[];
  visibleOverlayLanes: VisibleOverlayLane[];
  visibleDrumAxes: DrumAxisLine[];
  visibleDrumStems: DrumPulseStem[];
  visibleMotifContours: Array<{ motifId: string; color: string; points: string }>;
  visibleIntervalSegments: IntervalSegment[];
  orbTracks: OrbTrack[];
  usesLitContour: boolean;
  dragging: DraggingState | null;
  settlingMotif: SettlingItem | null;
  flipOffsets: Record<string, number>;
  flipActive: Record<string, boolean>;
  getMotifMotionStyle: (
    motifId: string,
    idleTransition?: string,
    includeVerticalPreview?: boolean,
  ) => Record<string, string | undefined>;
  registerShaderCanvas: (el: unknown) => void;
  registerContourLitEl: (key: string, el: unknown) => void;
  registerAxisLitEl: (key: string, el: unknown) => void;
  registerSparkEl: (key: string, el: unknown) => void;
  registerSketchNibEl: (key: string, el: unknown) => void;
  registerStemEl: (key: string, el: unknown) => void;
  registerConstellationArcSlotEl: (slot: number, el: unknown) => void;
  registerWaterRippleSlotEl: (slot: number, el: unknown) => void;
}>();

const store = useEditorStore();
</script>

<template>
  <!-- WebGL 片元着色器画布（视口等大并在 rAF 中直接通过 GPU 平移）：
       - `shaderField` 位于音符球下方（`z-0`），作为次表面光学流体光场
       - 所有 Apple 液态玻璃变体直接覆盖于音符球上方（`z-[25]`），作为曲面折射透镜 -->
  <canvas
    v-if="store.isPlaying && isWebglParadigmEffect(store.playEffect)"
    :ref="registerShaderCanvas"
    :class="[
      'pointer-events-none absolute left-0 top-0',
      store.playEffect === 'shaderField' ? 'z-0' : 'z-[25]',
    ]"
  />

  <!-- 窗口化背景网格与旋律轮廓 SVG（通过 viewBox 仅光栅化约 3,500px 视口切片，避免 73,000px+ 超大位图） -->
  <svg
    class="pointer-events-none absolute top-0"
    :style="{ left: `${svgWindow.left}px` }"
    :width="svgWindow.width"
    :height="canvasDisplayHeight"
    :viewBox="`${svgWindow.left} 0 ${svgWindow.width} ${canvasDisplayHeight}`"
  >
    <!-- 水平音高参考线与动机分割线（仅编辑模式显示） -->
    <template v-if="store.isEditing && !hideGrid">
      <line
        v-for="y in horizontalGridYs"
        :key="`row-${y}`"
        :x1="svgWindow.left"
        :y1="y"
        :x2="svgWindow.left + svgWindow.width"
        :y2="y"
        stroke="var(--canvas-grid)"
        stroke-dasharray="4 4"
      />
      <line
        v-for="(hdr, idx) in motifHeaders.slice(1)"
        :key="`sep-${hdr.motif.id}`"
        :x1="(motifHeaders[idx].x + motifHeaders[idx].width + hdr.x) / 2"
        y1="0"
        :x2="(motifHeaders[idx].x + motifHeaders[idx].width + hdr.x) / 2"
        :y2="canvasDisplayHeight"
        stroke="var(--canvas-barline)"
        stroke-dasharray="3 4"
        stroke-width="1"
      />
    </template>

    <!-- 幽灵对照层（旋律变换前的对比轮廓） -->
    <template v-if="store.showGhostOverlay && ghostContours.length > 0">
      <g v-for="ghost in ghostContours" :key="`ghost-${ghost.motifId}`" opacity="0.52">
        <polyline
          v-if="ghost.points"
          :points="ghost.points"
          fill="none"
          :stroke="ghost.color"
          stroke-width="1.75"
          stroke-dasharray="5 4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle
          v-for="(dot, dIdx) in ghost.dots"
          :key="`gdot-${ghost.motifId}-${dIdx}`"
          :cx="dot.x"
          :cy="dot.y"
          r="14"
          :fill="ghost.color"
          fill-opacity="0.14"
          :stroke="ghost.color"
          stroke-width="1.25"
          stroke-dasharray="3 3"
        />
      </g>
    </template>

    <!-- 叠加/分屏对比音轨轮廓线与鼓组节奏轴 -->
    <template v-for="lane in visibleOverlayLanes" :key="`ov-svg-${lane.phraseId}`">
      <template v-for="(contour, cIdx) in store.showContour ? lane.visibleContours : []" :key="`ov-line-${lane.phraseId}-${cIdx}`">
        <polyline
          :points="contour.points"
          fill="none"
          :stroke="contour.color"
          :stroke-opacity="
            store.isTrackDimmed(lane.phraseId)
              ? 0.14
              : store.isPlaying && store.playEffect === 'sketch'
                ? 0.12
                : store.isPlaying &&
                    (store.playEffect === 'constellation' || store.playEffect === 'shaderField')
                  ? 0.14
                  : store.isPlaying && usesLitContour
                    ? 0.2
                    : store.isEditing
                      ? 0.28
                      : store.overlayLayout === 'split'
                        ? 0.55
                        : 0.72
          "
          :stroke-width="zoomMetrics.strokeWidth"
          :stroke-dasharray="
            store.isPlaying && store.playEffect === 'sketch'
              ? '3 4'
              : store.overlayLayout === 'split'
                ? undefined
                : '5 3'
          "
          stroke-linecap="round"
          stroke-linejoin="round"
          style="transition: stroke-opacity 180ms ease"
        />
        <polyline
          v-if="store.isPlaying && usesLitContour && !store.isTrackDimmed(lane.phraseId)"
          :ref="(el) => registerContourLitEl(`o:${lane.phraseId}:${contour.motifId}`, el)"
          :points="contour.points"
          fill="none"
          :stroke="contour.color"
          stroke-opacity="0"
          :stroke-width="zoomMetrics.strokeWidth + 0.5"
          pathLength="1000"
          stroke-dasharray="1000"
          stroke-dashoffset="1000"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <g
          v-if="store.isPlaying && store.playEffect === 'ribbon' && !store.isTrackDimmed(lane.phraseId)"
          :ref="(el) => registerSparkEl(`o:${lane.phraseId}:${contour.motifId}`, el)"
          opacity="0"
        >
          <circle :r="6 * zoomMetrics.z" :fill="contour.color" fill-opacity="0.42" />
          <circle :r="2.8 * zoomMetrics.z" fill="#ffffff" fill-opacity="0.98" />
        </g>
        <g
          v-if="store.isPlaying && store.playEffect === 'sketch' && !store.isTrackDimmed(lane.phraseId)"
          :ref="(el) => registerSketchNibEl(`o:${lane.phraseId}:${contour.motifId}`, el)"
          :style="{ color: contour.color, opacity: 0 }"
        >
          <circle :r="3.2 * zoomMetrics.z" fill="currentColor" fill-opacity="0.34" />
          <path
            :d="`M 0 0 L ${(3.2 * zoomMetrics.z).toFixed(1)} ${(-9.5 * zoomMetrics.z).toFixed(1)} L 0 ${(-12.5 * zoomMetrics.z).toFixed(1)} L ${(-3.2 * zoomMetrics.z).toFixed(1)} ${(-9.5 * zoomMetrics.z).toFixed(1)} Z`"
            fill="currentColor"
            stroke="#ffffff"
            :stroke-width="0.9 * zoomMetrics.z"
            transform="rotate(28)"
          />
        </g>
      </template>

      <template v-if="store.showContour">
        <template v-for="axis in lane.visibleDrumAxes" :key="`ov-daxis-${lane.phraseId}-${axis.motifId}`">
          <line
            :x1="axis.x1"
            :y1="axis.y"
            :x2="axis.x2"
            :y2="axis.y"
            :stroke="axis.color"
            :stroke-opacity="
              store.isTrackDimmed(lane.phraseId)
                ? 0.12
                : store.isPlaying && usesLitContour
                  ? 0.18
                  : store.isEditing
                    ? 0.24
                    : 0.44
            "
            :stroke-width="zoomMetrics.strokeWidth"
            stroke-linecap="round"
            style="transition: stroke-opacity 180ms ease"
          />
          <line
            v-if="store.isPlaying && usesLitContour && !store.isTrackDimmed(lane.phraseId)"
            :ref="(el) => registerAxisLitEl(`o:${lane.phraseId}:${axis.motifId}`, el)"
            :x1="axis.x1"
            :y1="axis.y"
            :x2="axis.x2"
            :y2="axis.y"
            :stroke="axis.color"
            stroke-opacity="0"
            :stroke-width="zoomMetrics.strokeWidth + 0.4"
            pathLength="1000"
            stroke-dasharray="1000"
            stroke-dashoffset="1000"
            stroke-linecap="round"
          />
        </template>
        <g
          v-for="stem in lane.visibleDrumStems"
          :key="stem.id"
          :ref="(el) => registerStemEl(`o:${lane.phraseId}:${stem.noteId}`, el)"
          class="drum-stem-group"
          :opacity="store.isTrackDimmed(lane.phraseId) ? 0.14 : store.isEditing ? 0.3 : 0.65"
        >
          <line
            :x1="stem.x"
            :y1="stem.y1"
            :x2="stem.x"
            :y2="stem.y2"
            :stroke="stem.color"
            :stroke-width="zoomMetrics.strokeWidth"
            stroke-linecap="round"
          />
          <circle :cx="stem.x" :cy="stem.y1" :r="zoomMetrics.stemAnchorR" :fill="stem.color" />
        </g>
      </template>
    </template>

    <!-- 主音轨鼓组中心节奏轴与垂直脉冲竖线 -->
    <template v-if="store.showContour">
      <template v-for="axis in visibleDrumAxes" :key="`daxis-${axis.motifId}`">
        <line
          :x1="axis.x1"
          :y1="axis.y"
          :x2="axis.x2"
          :y2="axis.y"
          :stroke="axis.color"
          :stroke-opacity="
            store.isTrackDimmed('main')
              ? 0.12
              : store.isPlaying && usesLitContour
                ? 0.18
                : dragging?.type === 'motif' && dragging.moved && dragging.id !== axis.motifId
                  ? 0.2
                  : 0.46
          "
          :stroke-width="zoomMetrics.strokeWidth"
          stroke-linecap="round"
          :style="getMotifMotionStyle(axis.motifId, 'stroke-opacity 150ms', true)"
        />
        <line
          v-if="store.isPlaying && usesLitContour && !store.isTrackDimmed('main')"
          :ref="(el) => registerAxisLitEl(`m:${axis.motifId}`, el)"
          :x1="axis.x1"
          :y1="axis.y"
          :x2="axis.x2"
          :y2="axis.y"
          :stroke="axis.color"
          stroke-opacity="0"
          :stroke-width="zoomMetrics.strokeWidth + 0.4"
          pathLength="1000"
          stroke-dasharray="1000"
          stroke-dashoffset="1000"
          stroke-linecap="round"
        />
      </template>
      <g
        v-for="stem in visibleDrumStems"
        :key="stem.id"
        :ref="(el) => registerStemEl(`m:${stem.noteId}`, el)"
        class="drum-stem-group"
        :opacity="
          store.isTrackDimmed('main')
            ? 0.14
            : dragging?.type === 'note' &&
                dragging.noteAxis === 'vertical' &&
                dragging.dragVisualOffsetY &&
                dragging.noteStartHeights?.has(stem.noteId)
              ? 0
              : dragging?.type === 'motif' && dragging.moved && dragging.id !== stem.motifId
                ? 0.25
                : 0.68
        "
        :style="getMotifMotionStyle(stem.motifId, 'opacity 150ms', true)"
      >
        <line
          :x1="stem.x"
          :y1="stem.y1"
          :x2="stem.x"
          :y2="stem.y2"
          :stroke="stem.color"
          :stroke-width="zoomMetrics.strokeWidth"
          stroke-linecap="round"
        />
        <circle :cx="stem.x" :cy="stem.y1" :r="zoomMetrics.stemAnchorR" :fill="stem.color" />
      </g>
    </template>

    <!-- 主旋律连线轮廓叠加层 -->
    <template v-for="contour in store.showContour ? visibleMotifContours : []" :key="`contour-${contour.motifId}`">
      <polyline
        :points="contour.points"
        fill="none"
        :stroke="contour.color"
        :stroke-opacity="
          store.isTrackDimmed('main')
            ? 0.14
            : store.isPlaying && store.playEffect === 'sketch'
              ? 0.12
              : store.isPlaying &&
                  (store.playEffect === 'constellation' || isWebglParadigmEffect(store.playEffect))
                ? 0.14
                : store.isPlaying && usesLitContour
                  ? 0.2
                  : dragging?.type === 'note' &&
                      dragging.noteAxis === 'vertical' &&
                      dragging.dragVisualOffsetY &&
                      dragging.motifId === contour.motifId
                    ? 0.2
                    : dragging?.type === 'motif' && dragging.moved && dragging.id !== contour.motifId
                      ? 0.25
                      : 0.55
        "
        :stroke-width="zoomMetrics.strokeWidth"
        :stroke-dasharray="store.isPlaying && store.playEffect === 'sketch' ? '3 4' : undefined"
        stroke-linecap="round"
        stroke-linejoin="round"
        :style="{
          transform:
            dragging?.type === 'motif' && dragging.moved && dragging.id === contour.motifId
              ? `translate3d(${dragging.dragVisualOffsetX ?? 0}px, -10px, 0)`
              : dragging?.type === 'motif-height' && dragging.id === contour.motifId && dragging.dragVisualOffsetY
                ? `translate3d(0px, ${dragging.dragVisualOffsetY}px, 0)`
                : settlingMotif?.id === contour.motifId
                  ? settlingMotif.active
                    ? 'translate3d(0px, 0px, 0)'
                    : `translate3d(${settlingMotif.offsetX}px, -10px, 0)`
                  : flipOffsets[contour.motifId]
                    ? `translate3d(${flipOffsets[contour.motifId]}px, 0, 0)`
                    : undefined,
          transition:
            settlingMotif?.id === contour.motifId && settlingMotif.active
              ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
              : flipActive[contour.motifId]
                ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                : 'none',
        }"
      />
      <polyline
        v-if="store.isPlaying && usesLitContour && !store.isTrackDimmed('main')"
        :ref="(el) => registerContourLitEl(`m:${contour.motifId}`, el)"
        :points="contour.points"
        fill="none"
        :stroke="contour.color"
        stroke-opacity="0"
        :stroke-width="zoomMetrics.strokeWidth + 0.5"
        pathLength="1000"
        stroke-dasharray="1000"
        stroke-dashoffset="1000"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <g
        v-if="store.isPlaying && store.playEffect === 'ribbon' && !store.isTrackDimmed('main')"
        :ref="(el) => registerSparkEl(`m:${contour.motifId}`, el)"
        opacity="0"
      >
        <circle :r="6.5 * zoomMetrics.z" :fill="contour.color" fill-opacity="0.44" />
        <circle :r="3 * zoomMetrics.z" fill="#ffffff" fill-opacity="1" />
      </g>
      <g
        v-if="store.isPlaying && store.playEffect === 'sketch' && !store.isTrackDimmed('main')"
        :ref="(el) => registerSketchNibEl(`m:${contour.motifId}`, el)"
        :style="{ color: contour.color, opacity: 0 }"
      >
        <circle :r="3.4 * zoomMetrics.z" fill="currentColor" fill-opacity="0.34" />
        <path
          :d="`M 0 0 L ${(3.4 * zoomMetrics.z).toFixed(1)} ${(-10 * zoomMetrics.z).toFixed(1)} L 0 ${(-13 * zoomMetrics.z).toFixed(1)} L ${(-3.4 * zoomMetrics.z).toFixed(1)} ${(-10 * zoomMetrics.z).toFixed(1)} Z`"
          fill="currentColor"
          stroke="#ffffff"
          :stroke-width="0.95 * zoomMetrics.z"
          transform="rotate(28)"
        />
      </g>
    </template>

    <!-- 星语瞬逝星弧连线 -->
    <template v-if="store.isPlaying && store.playEffect === 'constellation' && store.showContour">
      <g
        v-for="slot in CONSTELLATION_ARC_SLOTS"
        :key="`cst-arc-${slot}`"
        :ref="(el) => registerConstellationArcSlotEl(slot, el)"
        style="opacity: 0"
      >
        <path class="cst-arc-glow" fill="none" stroke="currentColor" stroke-linecap="round" />
        <path class="cst-arc-core" fill="none" stroke="#ffffff" stroke-linecap="round" />
      </g>
    </template>

    <!-- 基础模式：类 Ant Design 极简无边框水波涟漪 -->
    <template v-if="store.isPlaying && store.playEffect === 'waterRipple' && orbTracks.length > 0">
      <g
        v-for="slot in WATER_RIPPLE_SLOTS"
        :key="`wr-${slot}`"
        :ref="(el) => registerWaterRippleSlotEl(slot, el)"
        style="opacity: 0"
      >
        <circle class="wr-wave" cx="0" cy="0" r="0" fill="currentColor" fill-opacity="0" />
      </g>
    </template>

    <!-- 音程差与级进/跳进可视化标注 -->
    <template v-if="store.showIntervals">
      <g v-for="seg in visibleIntervalSegments" :key="`int-${seg.id}`">
        <line
          v-if="seg.isLeap"
          :x1="seg.x1"
          :y1="seg.y1"
          :x2="seg.x2"
          :y2="seg.y2"
          :stroke="seg.color"
          stroke-opacity="0.85"
          stroke-width="3"
          stroke-dasharray="6 3"
          stroke-linecap="round"
        />
        <rect
          :x="seg.mx - 13"
          :y="seg.my - 17"
          width="26"
          height="15"
          rx="7.5"
          :fill="seg.isLeap ? '#f59e0b' : 'rgba(15, 23, 42, 0.72)'"
          :stroke="seg.isLeap ? '#fbbf24' : 'rgba(255,255,255,0.16)'"
          stroke-width="1"
        />
        <text
          :x="seg.mx"
          :y="seg.my - 6.5"
          text-anchor="middle"
          :fill="seg.isLeap ? '#111827' : '#e2e8f0'"
          font-size="9.5"
          font-weight="700"
          font-family="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {{ seg.label }}
        </text>
      </g>
    </template>
  </svg>
</template>
