<script setup lang="ts">
/**
 * 长乐句底部缩略图导航组件：
 * 使用按颜色合批的 2D Canvas 绘制全曲与多轨音高概览，通过命令式 DOM 更新实时播放头光点与可视窗口框，
 * 支持点击或拖拽快速跳转至全曲任意位置。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Note, VoiceRole } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';

export interface MinimapMainItem {
  note: Note;
  motif: { id: string; group_color?: string };
  x: number;
  y: number;
  color: string;
}

export interface MinimapMotifHeader {
  x: number;
}

export interface MinimapOverlayLane {
  phraseId: string;
  voiceRole?: VoiceRole;
  notes: Array<{
    note: Note;
    motifId: string;
    x: number;
    y: number;
    size: number;
    color: string;
    motifColor: string;
  }>;
}

interface Props {
  items: MinimapMainItem[];
  motifHeaders: MinimapMotifHeader[];
  overlayLanes: MinimapOverlayLane[];
  totalWidth: number;
  totalHeight: number;
  scrollLeft: number;
  viewportWidth: number;
  containerScrollWidth: number;
  noteSize: number;
  motifGapX: number;
  baseTopOffset: number;
  maxHeight: number;
  heightStepPx: number;
  embedded?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  embedded: false,
});

const emit = defineEmits<{
  scrub: [targetCenterX: number];
}>();

const store = useEditorStore();
const minimapRef = ref<HTMLElement | null>(null);
const staticCanvasRef = ref<HTMLCanvasElement | null>(null);
const viewportBoxRef = ref<HTMLElement | null>(null);
const playheadDotMap = new Map<string, SVGCircleElement>();
const minimapWidth = ref(0);
const minimapHeight = 34;
let resizeObserver: ResizeObserver | null = null;
let latestScrollLeft = 0;

function registerPlayheadDot(trackKey: string, el: unknown) {
  if (el instanceof SVGCircleElement) {
    playheadDotMap.set(trackKey, el);
    el.style.opacity = '0';
  } else {
    playheadDotMap.delete(trackKey);
  }
}

/** O(1) 命令式播放头光点更新（多轨 25 音/秒密集播放时零 Vue 响应式重排） */
function updatePlayheadDot(trackKey: string, noteId: string | null) {
  const el = playheadDotMap.get(trackKey);
  if (!el) return;
  if (!noteId) {
    if (el.style.opacity !== '0') el.style.opacity = '0';
    return;
  }
  const geom = staticGeometry.value;
  const coord =
    trackKey === 'main'
      ? geom.mainCoordMap.get(noteId)
      : geom.overlayCoordMaps.get(trackKey)?.get(noteId);
  if (!coord) {
    if (el.style.opacity !== '0') el.style.opacity = '0';
    return;
  }
  el.setAttribute('cx', coord.cx.toFixed(1));
  el.setAttribute('cy', coord.cy.toFixed(1));
  el.setAttribute('stroke', coord.color);
  el.style.opacity = '1';
}

function clearAllPlayheadDots() {
  for (const el of playheadDotMap.values()) {
    if (el.style.opacity !== '0') el.style.opacity = '0';
  }
}

function syncViewportBoxStyle(scrollLeftPx: number) {
  latestScrollLeft = scrollLeftPx;
  const box = viewportBoxRef.value;
  if (!box) return;
  const totalW = Math.max(1, props.totalWidth, props.containerScrollWidth);
  const wPct = Math.max(4, Math.min(100, (props.viewportWidth / totalW) * 100));
  const leftPct = Math.max(0, Math.min(100 - wPct, (scrollLeftPx / totalW) * 100));
  const mapW = minimapWidth.value || props.viewportWidth;
  const txPx = (leftPct / 100) * mapW;
  box.style.width = `${wPct}%`;
  box.style.transform = `translate3d(${txPx.toFixed(2)}px, 0, 0)`;
}

defineExpose({
  updateScrollLeft: syncViewportBoxStyle,
});

function syncMinimapWidth() {
  if (minimapRef.value) {
    minimapWidth.value = minimapRef.value.clientWidth;
    syncViewportBoxStyle(latestScrollLeft);
  }
}

let unsubscribeBeat: (() => void) | null = null;
let stopActiveScrub: (() => void) | null = null;

onMounted(() => {
  syncMinimapWidth();
  if (minimapRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncMinimapWidth);
    resizeObserver.observe(minimapRef.value);
  }
  drawStaticMinimap();
  unsubscribeBeat = store.onPlaybackBeat((trackKey, noteId) => {
    updatePlayheadDot(trackKey, noteId);
  });
});

onUnmounted(() => {
  stopActiveScrub?.();
  stopActiveScrub = null;
  unsubscribeBeat?.();
  unsubscribeBeat = null;
  resizeObserver?.disconnect();
  resizeObserver = null;
});

watch(
  () => store.isPlaying,
  (playing) => {
    if (!playing) clearAllPlayheadDots();
  },
);

watch(
  () => props.viewportWidth,
  () => nextTick(syncMinimapWidth),
  { flush: 'post' },
);

/**
 * 纯静态缩略图几何与 O(1) 坐标查找表：
 * 不依赖当前播放音符 ID，避免播放期间重算 1,500+ 个音符缩略坐标。
 */
const staticGeometry = computed(() => {
  const w = Math.max(1, minimapWidth.value || props.viewportWidth - 80);
  const h = minimapHeight;
  const scaleX = w / Math.max(1, props.totalWidth);
  const isSplit = store.overlayLayout === 'split' && store.overlayTracks.length > 0;
  const padY = isSplit ? 3 : 5;
  const usableH = Math.max(1, h - padY * 2);
  const minY = isSplit ? 0 : props.baseTopOffset;
  const maxY = isSplit
    ? Math.max(1, props.totalHeight)
    : props.baseTopOffset + props.maxHeight * props.heightStepPx + props.noteSize;
  const mapY = (rawY: number) =>
    padY + ((rawY - minY) / Math.max(1, maxY - minY)) * usableH;

  const byMotif = new Map<string, { color: string; pts: Array<[number, number]>; dashed: boolean }>();
  const dotsByColor = new Map<string, number[]>();
  const mainCoordMap = new Map<string, { cx: number; cy: number; color: string }>();
  const overlayCoordMaps = new Map<string, Map<string, { cx: number; cy: number; color: string }>>();

  const pushDot = (color: string, cx: number, cy: number) => {
    let arr = dotsByColor.get(color);
    if (!arr) {
      arr = [];
      dotsByColor.set(color, arr);
    }
    arr.push(cx, cy);
  };

  for (const item of props.items) {
    const cx = (item.x + props.noteSize / 2) * scaleX;
    const cy = mapY(item.y + props.noteSize / 2);
    pushDot(item.color, cx, cy);
    mainCoordMap.set(item.note.id, { cx, cy, color: item.color });
    if (store.voiceRole !== 'drums') {
      let entry = byMotif.get(item.motif.id);
      if (!entry) {
        entry = { color: item.motif.group_color || '#3b82f6', pts: [], dashed: false };
        byMotif.set(item.motif.id, entry);
      }
      entry.pts.push([cx, cy]);
    }
  }

  for (const lane of props.overlayLanes) {
    const laneMap = new Map<string, { cx: number; cy: number; color: string }>();
    overlayCoordMaps.set(lane.phraseId, laneMap);
    for (const ovNote of lane.notes) {
      const cx = (ovNote.x + ovNote.size / 2) * scaleX;
      const cy = mapY(ovNote.y + ovNote.size / 2);
      pushDot(ovNote.color, cx, cy);
      laneMap.set(ovNote.note.id, { cx, cy, color: ovNote.color });
      if (lane.voiceRole !== 'drums') {
        const motifKey = `ov-${lane.phraseId}-${ovNote.motifId}`;
        let entry = byMotif.get(motifKey);
        if (!entry) {
          entry = { color: ovNote.motifColor, pts: [], dashed: !isSplit };
          byMotif.set(motifKey, entry);
        }
        entry.pts.push([cx, cy]);
      }
    }
  }

  const separators = props.motifHeaders
    .slice(1)
    .map((hdr) => (hdr.x - props.motifGapX / 2) * scaleX);

  const lines = Array.from(byMotif.values()).filter((v) => v.pts.length > 1);

  return { width: w, height: h, lines, dotsByColor, separators, mainCoordMap, overlayCoordMaps };
});

function drawStaticMinimap() {
  const canvas = staticCanvasRef.value;
  if (!canvas) return;
  const geom = staticGeometry.value;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.max(1, Math.round(geom.width * dpr));
  const targetH = Math.max(1, Math.round(geom.height * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, geom.width, geom.height);

  // 淡雅的动机分隔虚线（音符极度密集时自动跳过保持画面通透）
  if (geom.separators.length > 0 && geom.separators.length <= 120) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    for (const sepX of geom.separators) {
      ctx.moveTo(sepX, 2);
      ctx.lineTo(sepX, geom.height - 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 静态旋律与贝斯轮廓线
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.72;
  for (const line of geom.lines) {
    ctx.strokeStyle = line.color;
    ctx.setLineDash(line.dashed ? [3, 2] : []);
    ctx.beginPath();
    ctx.moveTo(line.pts[0][0], line.pts[0][1]);
    for (let i = 1; i < line.pts.length; i++) {
      ctx.lineTo(line.pts[i][0], line.pts[i][1]);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 按颜色合批绘制 2D Canvas 音符点：每种唯一颜色仅执行 1 次 fill()（~5 次调用替代 5,000 次）
  const dotRadius = 1.8;
  const twoPi = Math.PI * 2;
  for (const [color, coords] of geom.dotsByColor.entries()) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < coords.length; i += 2) {
      const cx = coords[i];
      const cy = coords[i + 1];
      ctx.moveTo(cx + dotRadius, cy);
      ctx.arc(cx, cy, dotRadius, 0, twoPi);
    }
    ctx.fill();
  }
}

watch(staticGeometry, () => {
  void nextTick(() => {
    drawStaticMinimap();
    syncViewportBoxStyle(latestScrollLeft);
  });
});

watch(
  () => [props.viewportWidth, props.totalWidth, props.containerScrollWidth] as const,
  () => {
    syncViewportBoxStyle(latestScrollLeft);
  },
);

watch(
  () => props.scrollLeft,
  (sl) => {
    syncViewportBoxStyle(sl);
  },
  { immediate: true },
);

const minimapTrackKeys = computed(() => [
  'main',
  ...props.overlayLanes.map((l) => l.phraseId),
]);

const minimapViewportRect = computed(() => {
  const totalW = Math.max(1, props.totalWidth, props.containerScrollWidth);
  const wPct = Math.max(4, Math.min(100, (props.viewportWidth / totalW) * 100));
  const leftPct = Math.max(0, Math.min(100 - wPct, (props.scrollLeft / totalW) * 100));
  return { leftPct, wPct };
});

function emitScrubFromClientX(clientX: number) {
  const mapEl = minimapRef.value;
  if (!mapEl) return;
  const rect = mapEl.getBoundingClientRect();
  const ratioX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  emit('scrub', ratioX * props.totalWidth);
}

function onMinimapPointerDown(event: PointerEvent) {
  event.stopPropagation();
  stopActiveScrub?.();
  emitScrubFromClientX(event.clientX);
  const onMove = (e: PointerEvent) => emitScrubFromClientX(e.clientX);
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', cleanup);
    window.removeEventListener('pointercancel', cleanup);
    window.removeEventListener('blur', cleanup);
    if (stopActiveScrub === cleanup) stopActiveScrub = null;
  };
  stopActiveScrub = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', cleanup);
  window.addEventListener('pointercancel', cleanup);
  window.addEventListener('blur', cleanup);
}
</script>

<template>
  <div
    :class="[
      'flex shrink-0 items-center px-3 py-1.5',
      embedded
        ? 'border-b border-border/60 bg-background/40'
        : 'border-t border-border/70 bg-card/90',
    ]"
    @pointerdown.stop
    @click.stop
  >
    <div
      ref="minimapRef"
      class="relative flex-1 cursor-pointer overflow-hidden rounded bg-background/70 ring-1 ring-border/60"
      :style="{ height: `${minimapHeight}px` }"
      @pointerdown="onMinimapPointerDown"
    >
      <canvas
        ref="staticCanvasRef"
        class="pointer-events-none block h-full w-full"
      />
      <svg
        v-if="store.isPlaying"
        :width="staticGeometry.width"
        :height="staticGeometry.height"
        class="pointer-events-none absolute inset-0 block h-full w-full"
      >
        <circle
          v-for="tKey in minimapTrackKeys"
          :key="`mh-${tKey}`"
          :ref="(el) => registerPlayheadDot(tKey, el)"
          cx="0"
          cy="0"
          r="3.2"
          fill="#ffffff"
          stroke="#3b82f6"
          stroke-width="1.5"
          style="opacity: 0"
        />
      </svg>
      <div
        ref="viewportBoxRef"
        class="pointer-events-none absolute top-0 bottom-0 left-0 rounded border border-primary bg-primary/20 will-change-transform"
        :style="{
          width: `${minimapViewportRect.wPct}%`,
        }"
      />
    </div>
  </div>
</template>
