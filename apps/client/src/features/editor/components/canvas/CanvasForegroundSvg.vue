<script setup lang="ts">
/**
 * 画布前景窗口化 SVG 组件（层级 z-30 严格高于播放中音符球）：
 * 承载光珠弹跳与尾迹融滴、萤火曳光、星轨光点、音盒拨片与纸鸢双丝尾流等前景动效元素。
 */
import { useEditorStore } from '../../stores/editorStore';
import type { OrbTrack, ZoomMetrics } from './canvasTypes';

defineProps<{
  svgWindow: { left: number; width: number };
  canvasDisplayHeight: number;
  zoomMetrics: ZoomMetrics;
  orbTracks: OrbTrack[];
  registerOrbEl: (trackId: string, el: unknown) => void;
  registerOrbTrailEl: (key: string, el: unknown) => void;
  registerOrbMeltEl: (trackId: string, el: unknown) => void;
  registerOrbMeltClipEl: (trackId: string, el: unknown) => void;
  registerFireflyEl: (id: string, el: unknown) => void;
  registerConstellationStarEl: (id: string, el: unknown) => void;
  registerChimePinEl: (id: string, el: unknown) => void;
  registerKiteEl: (id: string, el: unknown) => void;
}>();

const store = useEditorStore();
</script>

<template>
  <!-- 最顶层窗口化 SVG（z-30 严格高于 z-18 播放态音符球），用于前景播放特效 -->
  <svg
    v-if="
      store.isPlaying &&
      (store.playEffect === 'orb' ||
        store.playEffect === 'firefly' ||
        store.playEffect === 'constellation' ||
        store.playEffect === 'chime' ||
        store.playEffect === 'kite') &&
      orbTracks.length > 0
    "
    class="pointer-events-none absolute top-0 z-30"
    :style="{ left: `${svgWindow.left}px` }"
    :width="svgWindow.width"
    :height="canvasDisplayHeight"
    :viewBox="`${svgWindow.left} 0 ${svgWindow.width} ${canvasDisplayHeight}`"
  >
    <template v-if="store.playEffect === 'orb'">
      <defs>
        <linearGradient id="orb-melt-sheen" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.74" />
          <stop offset="55%" stop-color="#ffffff" stop-opacity="0.42" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.16" />
        </linearGradient>
        <clipPath
          v-for="(oTrack, oIdx) in orbTracks"
          :id="`orb-melt-clip-${oIdx}`"
          :key="`orb-clip-${oTrack.id}`"
        >
          <circle
            :ref="(el) => registerOrbMeltClipEl(oTrack.id, el)"
            cx="0"
            cy="0"
            :r="zoomMetrics.noteSize / 2"
          />
        </clipPath>
      </defs>
      <template v-for="(oTrack, oIdx) in orbTracks" :key="`orb-trk-${oTrack.id}`">
        <g
          v-for="ti in [2, 1, 0]"
          :key="`orb-tr-${oTrack.id}-${ti}`"
          :ref="(el) => registerOrbTrailEl(`${oTrack.id}:${ti}`, el)"
          :style="{ color: oTrack.color, opacity: 0 }"
        >
          <circle :r="(ti === 0 ? 3.2 : ti === 1 ? 2.3 : 1.5) * zoomMetrics.z" fill="currentColor" />
        </g>
        <g
          :ref="(el) => registerOrbMeltEl(oTrack.id, el)"
          :style="{ color: oTrack.color, opacity: 0 }"
        >
          <g :clip-path="`url(#orb-melt-clip-${oIdx})`">
            <path class="orb-melt-glaze" fill="url(#orb-melt-sheen)" />
            <path class="orb-melt-rim" fill="none" stroke="#ffffff" stroke-opacity="0.68" stroke-linecap="round" />
          </g>
        </g>
        <g
          :ref="(el) => registerOrbEl(oTrack.id, el)"
          :style="{ color: oTrack.color, opacity: 0 }"
        >
          <circle :r="10.5 * zoomMetrics.z" fill="currentColor" fill-opacity="0.38" />
          <circle :r="5.6 * zoomMetrics.z" fill="currentColor" fill-opacity="0.96" />
          <circle :r="3 * zoomMetrics.z" fill="#ffffff" fill-opacity="1" />
        </g>
      </template>
    </template>

    <!-- 失重萤火虫 + 渐细流光丝尾与星尘收尾 -->
    <template v-else-if="store.playEffect === 'firefly'">
      <g
        v-for="oTrack in orbTracks"
        :key="`ff-trk-${oTrack.id}`"
        :ref="(el) => registerFireflyEl(oTrack.id, el)"
        :style="{ color: oTrack.color, opacity: 0 }"
      >
        <path
          class="ff-trail-glow"
          fill="none"
          stroke="currentColor"
          stroke-opacity="0.16"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path class="ff-trail-ribbon" fill="currentColor" fill-opacity="0.44" />
        <path
          class="ff-trail-filament"
          fill="none"
          stroke="#ffffff"
          stroke-opacity="0.76"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <g class="ff-head">
          <circle :r="14 * zoomMetrics.z" fill="currentColor" fill-opacity="0.2" />
          <circle :r="7.4 * zoomMetrics.z" fill="currentColor" fill-opacity="0.48" />
          <circle :r="3.5 * zoomMetrics.z" fill="currentColor" fill-opacity="0.95" />
          <circle :r="2 * zoomMetrics.z" fill="#ffffff" fill-opacity="1" />
        </g>
        <circle class="ff-mote-0" fill="#ffffff" opacity="0" />
        <circle class="ff-mote-1" fill="currentColor" opacity="0" />
        <circle class="ff-mote-2" fill="#ffffff" opacity="0" />
      </g>
    </template>

    <!-- 星语四角星芒闪烁 -->
    <template v-else-if="store.playEffect === 'constellation'">
      <g
        v-for="oTrack in orbTracks"
        :key="`cst-star-${oTrack.id}`"
        :ref="(el) => registerConstellationStarEl(oTrack.id, el)"
        :style="{ color: oTrack.color, opacity: 0 }"
      >
        <circle :r="7.5 * zoomMetrics.z" fill="currentColor" fill-opacity="0.24" />
        <path
          :d="`M 0 ${(-9 * zoomMetrics.z).toFixed(1)} Q 0 0 ${(9 * zoomMetrics.z).toFixed(1)} 0 Q 0 0 0 ${(9 * zoomMetrics.z).toFixed(1)} Q 0 0 ${(-9 * zoomMetrics.z).toFixed(1)} 0 Q 0 0 0 ${(-9 * zoomMetrics.z).toFixed(1)} Z`"
          fill="#ffffff"
          fill-opacity="0.96"
        />
      </g>
    </template>

    <!-- 八音盒拨齿与拨针弹动效果 -->
    <template v-else-if="store.playEffect === 'chime'">
      <g
        v-for="oTrack in orbTracks"
        :key="`chm-pin-${oTrack.id}`"
        :ref="(el) => registerChimePinEl(oTrack.id, el)"
        :style="{ color: oTrack.color, opacity: 0 }"
      >
        <line
          x1="0"
          :y1="10 * zoomMetrics.z"
          x2="0"
          :y2="0"
          stroke="currentColor"
          :stroke-width="2.2 * zoomMetrics.z"
          stroke-linecap="round"
        />
        <circle cx="0" cy="0" :r="2.6 * zoomMetrics.z" fill="#ffffff" stroke="currentColor" :stroke-width="1.2 * zoomMetrics.z" />
      </g>
    </template>

    <!-- 折纸风筝与双翼尖气流尾迹 -->
    <template v-else-if="store.playEffect === 'kite'">
      <g
        v-for="oTrack in orbTracks"
        :key="`kit-${oTrack.id}`"
        :ref="(el) => registerKiteEl(oTrack.id, el)"
        :style="{ color: oTrack.color, opacity: 0 }"
      >
        <path class="kite-wake-l" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-linecap="round" stroke-linejoin="round" />
        <path class="kite-wake-r" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-linecap="round" stroke-linejoin="round" />
        <g class="kite-body">
          <path
            :d="`M ${(10 * zoomMetrics.z).toFixed(1)} 0 L ${(-6.8 * zoomMetrics.z).toFixed(1)} ${(-5.2 * zoomMetrics.z).toFixed(1)} L ${(-3.2 * zoomMetrics.z).toFixed(1)} 0 L ${(-6.8 * zoomMetrics.z).toFixed(1)} ${(5.2 * zoomMetrics.z).toFixed(1)} Z`"
            fill="#ffffff"
            stroke="currentColor"
            :stroke-width="1.25 * zoomMetrics.z"
            stroke-linejoin="round"
          />
          <line
            :x1="10 * zoomMetrics.z"
            y1="0"
            :x2="-3.2 * zoomMetrics.z"
            y2="0"
            stroke="currentColor"
            :stroke-width="0.9 * zoomMetrics.z"
            stroke-opacity="0.7"
          />
        </g>
      </g>
    </template>
  </svg>
</template>
