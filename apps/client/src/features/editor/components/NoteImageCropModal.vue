<script setup lang="ts">
/**
 * 音符圆形头像裁剪弹窗组件：基于 Canvas 支持缩放/拖拽平移、透明 PNG 自动裁边与实时棋盘格预览，输出 160x160 WebP。
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  renderCroppedNoteImageDataUrl,
  type PreparedNoteImage,
} from '../utils/noteImage';

const props = defineProps<{
  open: boolean;
  prepared: PreparedNoteImage | null;
  uploading?: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  confirm: [dataUrl: string];
}>();

const PREVIEW_SIZE = 224;
const canvasRef = ref<HTMLCanvasElement | null>(null);
const zoom = ref(1);
const offsetX = ref(0);
const offsetY = ref(0);

let dragging = false;
let lastX = 0;
let lastY = 0;

function drawPreview() {
  const canvas = canvasRef.value;
  const prepared = props.prepared;
  if (!canvas || !prepared) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const target = Math.round(PREVIEW_SIZE * dpr);
  if (canvas.width !== target || canvas.height !== target) {
    canvas.width = target;
    canvas.height = target;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);

  // 为透明背景 PNG 提供淡雅棋盘格底纹预览
  const cell = 12;
  for (let y = 0; y < PREVIEW_SIZE; y += cell) {
    for (let x = 0; x < PREVIEW_SIZE; x += cell) {
      ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.06)';
      ctx.fillRect(x, y, cell, cell);
    }
  }

  const { bitmap, bounds } = prepared;
  const baseScale = PREVIEW_SIZE / Math.min(bounds.w, bounds.h);
  const finalScale = baseScale * zoom.value;
  const drawW = bitmap.width * finalScale;
  const drawH = bitmap.height * finalScale;
  const subjectCenterX = (bounds.x + bounds.w / 2) * finalScale;
  const subjectCenterY = (bounds.y + bounds.h / 2) * finalScale;

  const dx = PREVIEW_SIZE / 2 - subjectCenterX + offsetX.value * PREVIEW_SIZE;
  const dy = PREVIEW_SIZE / 2 - subjectCenterY + offsetY.value * PREVIEW_SIZE;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, dx, dy, drawW, drawH);
}

function resetView() {
  zoom.value = 1;
  offsetX.value = 0;
  offsetY.value = 0;
  drawPreview();
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return;
  offsetX.value += (e.clientX - lastX) / PREVIEW_SIZE;
  offsetY.value += (e.clientY - lastY) / PREVIEW_SIZE;
  lastX = e.clientX;
  lastY = e.clientY;
  drawPreview();
}

function onPointerUp(e: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  const el = e.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(e.pointerId)) {
    el.releasePointerCapture(e.pointerId);
  }
}

function onWheel(e: WheelEvent) {
  e.preventDefault();
  const delta = e.deltaY < 0 ? 0.12 : -0.12;
  zoom.value = Math.max(0.7, Math.min(4, Number((zoom.value + delta).toFixed(2))));
}

function handleZoomInput(e: Event) {
  zoom.value = Number((e.target as HTMLInputElement).value);
}

function handleConfirm() {
  if (!props.prepared) return;
  const dataUrl = renderCroppedNoteImageDataUrl(props.prepared, zoom.value, offsetX.value, offsetY.value, 160);
  emit('confirm', dataUrl);
}

watch(
  () => [props.open, props.prepared] as const,
  ([open]) => {
    if (open) {
      zoom.value = 1;
      offsetX.value = 0;
      offsetY.value = 0;
      void nextTick(drawPreview);
    }
  },
);

watch(zoom, drawPreview);

onBeforeUnmount(() => {
  dragging = false;
});
</script>

<template>
  <a-modal
    :open="open"
    title="调整图片构图"
    :width="336"
    :confirm-loading="uploading"
    ok-text="确认上传"
    cancel-text="取消"
    centered
    @cancel="emit('cancel')"
    @ok="handleConfirm"
  >
    <div class="flex flex-col items-center gap-3 py-1">
      <div
        class="relative cursor-grab overflow-hidden rounded-full ring-2 ring-primary/60 active:cursor-grabbing"
        :style="{ width: `${PREVIEW_SIZE}px`, height: `${PREVIEW_SIZE}px` }"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel="onWheel"
      >
        <canvas
          ref="canvasRef"
          class="block h-full w-full touch-none select-none"
        />
      </div>

      <div class="flex w-full items-center gap-2.5 px-2 text-xs text-muted-foreground">
        <span class="shrink-0">缩放</span>
        <input
          type="range"
          min="0.7"
          max="4"
          step="0.05"
          :value="zoom"
          class="h-1.5 flex-1 cursor-pointer accent-primary"
          @input="handleZoomInput"
        />
        <span class="w-10 shrink-0 text-right font-mono tabular-nums">{{ zoom.toFixed(1) }}x</span>
        <button
          type="button"
          class="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[11px] text-primary hover:underline"
          @click="resetView"
        >
          重置
        </button>
      </div>

      <p class="m-0 text-center text-[11px] text-muted-foreground">
        <template v-if="prepared?.bounds.trimmed">
          已自动裁去透明留白并居中主体 · 可拖动或滚轮微调
        </template>
        <template v-else>
          拖动调整位置 · 滚轮或滑块缩放铺满圆形
        </template>
      </p>
    </div>
  </a-modal>
</template>
