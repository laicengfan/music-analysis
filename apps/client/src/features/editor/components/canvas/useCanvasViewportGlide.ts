/**
 * 画布视口度量与播放镜头平滑跟随 Composable：
 * 统一管理 ResizeObserver、分桶滚动同步、播控跳转定位，
 * 并在播放主 rAF 内先读后写推进平滑跟随（消除 60fps 强制回流并钳制橡皮筋 overscroll）。
 */
import { nextTick, onMounted, onUnmounted, watch, type ComputedRef, type Ref } from 'vue';
import { useEditorStore } from '../../stores/editorStore';
import { CULL_STEP_PX } from './useCanvasVirtualization';
import type { DraggingState, PositionedNote, ZoomMetrics } from './canvasTypes';

export interface ViewportGlideDeps {
  canvasContainerRef: Ref<HTMLElement | null>;
  minimapCompRef: Ref<{ updateScrollLeft?: (sl: number) => void } | null>;
  hideGrid: () => boolean;
  dragging: Ref<DraggingState | null>;
  scrollLeft: Ref<number>;
  cullScrollLeft: Ref<number>;
  viewportWidth: Ref<number>;
  viewportHeight: Ref<number>;
  containerScrollWidth: Ref<number>;
  zoomMetrics: ComputedRef<ZoomMetrics>;
  noteLayoutMap: ComputedRef<Map<string, PositionedNote>>;
  layout: ComputedRef<{
    totalWidth: number;
    totalHeight: number;
  }>;
}

export function useCanvasViewportGlide(deps: ViewportGlideDeps) {
  const store = useEditorStore();
  const {
    canvasContainerRef,
    minimapCompRef,
    hideGrid,
    dragging,
    scrollLeft,
    cullScrollLeft,
    viewportWidth,
    viewportHeight,
    containerScrollWidth,
    zoomMetrics,
    noteLayoutMap,
    layout,
  } = deps;

  let resizeObserver: ResizeObserver | null = null;
  let viewportSyncRaf: number | null = null;

  // 统一镜头平滑跟随状态（由播放主 rAF 循环单帧统一驱动）
  let glideTargetLeft: number | null = null;
  let glideCurrentLeft = 0;
  let glideLastTs = 0;
  let lastProgrammaticScrollLeft = -1;
  let cachedMaxScroll = 0;

  function resetPlaybackGlide() {
    glideTargetLeft = null;
    glideLastTs = 0;
    lastProgrammaticScrollLeft = -1;
  }

  function updatePlaybackGlideTargetByX(noteCenterX: number) {
    const el = canvasContainerRef.value;
    const vw = viewportWidth.value || el?.clientWidth || 0;
    const sw = containerScrollWidth.value || el?.scrollWidth || 0;
    if (!el || sw <= vw) return;
    cachedMaxScroll = Math.max(0, sw - vw);

    const targetLeft = Math.max(0, Math.min(cachedMaxScroll, noteCenterX - vw * 0.38));
    if (glideTargetLeft === null) {
      glideCurrentLeft = el.scrollLeft;
      glideLastTs = 0;
    }
    glideTargetLeft = targetLeft;
  }

  function updatePlaybackGlideTarget(noteId: string) {
    const item = noteLayoutMap.value.get(noteId);
    if (!item) return;
    updatePlaybackGlideTargetByX(item.x + zoomMetrics.value.noteSize / 2);
  }

  function scrollNoteIntoView(noteId: string, immediateSeek = false) {
    const el = canvasContainerRef.value;
    const vw = viewportWidth.value || el?.clientWidth || 0;
    const sw = containerScrollWidth.value || el?.scrollWidth || 0;
    if (!el || sw <= vw) return;
    cachedMaxScroll = Math.max(0, sw - vw);
    const item = noteLayoutMap.value.get(noteId);
    if (!item) return;

    const noteCenterX = item.x + zoomMetrics.value.noteSize / 2;
    const targetLeft = Math.max(0, Math.min(cachedMaxScroll, noteCenterX - vw * 0.38));
    if (immediateSeek) {
      resetPlaybackGlide();
      el.scrollTo({ left: targetLeft, behavior: 'smooth' });
      return;
    }
    updatePlaybackGlideTarget(noteId);
  }

  function flushViewportMetrics() {
    viewportSyncRaf = null;
    const el = canvasContainerRef.value;
    if (!el) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const sw = el.scrollWidth;
    const sl = el.scrollLeft;
    viewportWidth.value = vw;
    viewportHeight.value = vh;
    containerScrollWidth.value = sw;
    cachedMaxScroll = Math.max(0, sw - vw);
    scrollLeft.value = sl;
    cullScrollLeft.value = sl;
    glideCurrentLeft = sl;
    minimapCompRef.value?.updateScrollLeft?.(sl);
  }

  function syncViewportMetrics() {
    if (viewportSyncRaf !== null) return;
    viewportSyncRaf = window.requestAnimationFrame(flushViewportMetrics);
  }

  function handleCanvasScroll() {
    const el = canvasContainerRef.value;
    if (
      el &&
      lastProgrammaticScrollLeft >= 0 &&
      Math.abs(el.scrollLeft - lastProgrammaticScrollLeft) <= 1.5
    ) {
      return;
    }
    lastProgrammaticScrollLeft = -1;
    if (viewportSyncRaf !== null) return;
    viewportSyncRaf = window.requestAnimationFrame(() => {
      viewportSyncRaf = null;
      const node = canvasContainerRef.value;
      if (!node) return;
      const sl = node.scrollLeft;
      glideCurrentLeft = sl;
      minimapCompRef.value?.updateScrollLeft?.(sl);
      if (Math.abs(sl - cullScrollLeft.value) >= CULL_STEP_PX) {
        cullScrollLeft.value = sl;
      }
    });
  }

  /**
   * 在写入 scrollLeft 之前先读取滚动坐标（消除 60fps 强制布局回流），
   * 推进镜头平滑插值，并返回经 overscroll 钳制后的 WebGL 逻辑视口矩形。
   */
  function stepGlideAndReadShaderViewport(
    ts: number,
    fallbackLeft: number,
    fallbackWidth: number,
    canvasDisplayHeightVal: number,
  ): { left: number; top: number; width: number; height: number } {
    const containerEl = canvasContainerRef.value;
    let svLeft = containerEl ? containerEl.scrollLeft : fallbackLeft;
    const rawScrollTop = containerEl ? containerEl.scrollTop : 0;

    if (glideTargetLeft !== null && !store.autoFollowPaused) {
      if (containerEl && cachedMaxScroll > 0) {
        const dt = glideLastTs > 0 ? Math.min(50, ts - glideLastTs) : 16.67;
        glideLastTs = ts;
        const clampedTarget = Math.max(0, Math.min(cachedMaxScroll, glideTargetLeft));
        const diff = clampedTarget - glideCurrentLeft;
        if (Math.abs(diff) > 0.4) {
          const alpha = 1 - Math.exp(-dt / 120);
          glideCurrentLeft =
            Math.abs(diff) <= 0.6 ? clampedTarget : glideCurrentLeft + diff * alpha;
          lastProgrammaticScrollLeft = glideCurrentLeft;
          containerEl.scrollLeft = glideCurrentLeft;
          svLeft = glideCurrentLeft;
          minimapCompRef.value?.updateScrollLeft?.(glideCurrentLeft);
          if (Math.abs(glideCurrentLeft - cullScrollLeft.value) >= CULL_STEP_PX) {
            cullScrollLeft.value = glideCurrentLeft;
          }
        }
      }
    }

    const svW = viewportWidth.value || fallbackWidth;
    const svH = viewportHeight.value || canvasDisplayHeightVal;
    const maxSvLeft = Math.max(0, cachedMaxScroll);
    const maxSvTop = Math.max(0, canvasDisplayHeightVal - svH);
    return {
      left: Math.max(0, Math.min(maxSvLeft, svLeft)),
      top: Math.max(0, Math.min(maxSvTop, rawScrollTop)),
      width: svW,
      height: svH,
    };
  }

  watch(
    () => store.isPlaying,
    (playing) => {
      if (playing) {
        store.autoFollowPaused = false;
        if (store.activePlayNoteId) updatePlaybackGlideTarget(store.activePlayNoteId);
      } else {
        store.autoFollowPaused = false;
        resetPlaybackGlide();
      }
    },
  );

  watch(
    () => store.scrollRequest,
    (req) => {
      if (!req?.noteId) return;
      store.autoFollowPaused = false;
      void nextTick(() => scrollNoteIntoView(req.noteId, true));
    },
  );

  watch(
    () => store.primaryNoteId,
    (noteId) => {
      if (!noteId || store.isPlaying || dragging.value) return;
      const el = canvasContainerRef.value;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const item = noteLayoutMap.value.get(noteId);
      if (!item) return;
      const noteCenterX = item.x + zoomMetrics.value.noteSize / 2;
      const leftBound = el.scrollLeft + 64;
      const rightBound = el.scrollLeft + el.clientWidth - 96;
      if (noteCenterX < leftBound || noteCenterX > rightBound) {
        const targetLeft = Math.max(
          0,
          Math.min(el.scrollWidth - el.clientWidth, noteCenterX - el.clientWidth * 0.4),
        );
        el.scrollTo({ left: targetLeft, behavior: 'smooth' });
      }
    },
  );

  watch(hideGrid, (recording) => {
    if (recording && canvasContainerRef.value) canvasContainerRef.value.scrollTop = 0;
    void nextTick(syncViewportMetrics);
  });

  watch(
    () => store.scrollToStartNonce,
    () => {
      const el = canvasContainerRef.value;
      if (!el) return;
      resetPlaybackGlide();
      el.scrollLeft = 0;
      el.scrollTop = 0;
      glideCurrentLeft = 0;
      scrollLeft.value = 0;
      cullScrollLeft.value = 0;
      minimapCompRef.value?.updateScrollLeft?.(0);
    },
  );

  watch(
    [
      () => layout.value.totalWidth,
      () => layout.value.totalHeight,
      () => store.overlayTracks.length,
      () => store.overlayLayout,
      () => store.minimalMode,
      () => store.canvasZoom,
    ],
    () => void nextTick(syncViewportMetrics),
    { flush: 'post' },
  );

  onMounted(() => {
    flushViewportMetrics();
    if (canvasContainerRef.value && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncViewportMetrics);
      resizeObserver.observe(canvasContainerRef.value);
    }
  });

  onUnmounted(() => {
    resetPlaybackGlide();
    if (viewportSyncRaf !== null) {
      window.cancelAnimationFrame(viewportSyncRaf);
      viewportSyncRaf = null;
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
  });

  return {
    handleCanvasScroll,
    resetPlaybackGlide,
    updatePlaybackGlideTarget,
    updatePlaybackGlideTargetByX,
    stepGlideAndReadShaderViewport,
  };
}
