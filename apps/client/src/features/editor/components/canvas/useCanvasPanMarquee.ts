/**
 * 画布中键平移、空白处框选（Marquee）、滚轮自动跟随意图判别与缩略图拖拽跳转 Composable。
 */
import { computed, onUnmounted, ref, type ComputedRef, type Ref } from 'vue';
import { useEditorStore } from '../../stores/editorStore';
import type { PositionedNote, ZoomMetrics } from './canvasTypes';

/**
 * 纯函数滚轮意图判别器：
 * - 画布存在纵向溢出时的纵向触控板滚动：保留横向播放自动跟随不中断
 * - 明确横向滑动（|dx| > |dy| 且 |dx| >= 3）或纵向映射横向滚动（单轨 / Shift+滚轮）：暂停自动跟随
 */
export function shouldPauseAutoFollowOnWheel(params: {
  deltaX: number;
  deltaY: number;
  shiftKey: boolean;
  hasHorizontalOverflow: boolean;
  hasVerticalOverflow: boolean;
}): { mapsVerticalToHorizontal: boolean; shouldPauseFollow: boolean } {
  if (!params.hasHorizontalOverflow) {
    return { mapsVerticalToHorizontal: false, shouldPauseFollow: false };
  }
  const absX = Math.abs(params.deltaX);
  const absY = Math.abs(params.deltaY);
  const mapsVerticalToHorizontal = (!params.hasVerticalOverflow || params.shiftKey) && absY > absX;
  const isExplicitHorizontalScroll = absX > absY && absX >= 3;
  return {
    mapsVerticalToHorizontal,
    shouldPauseFollow: mapsVerticalToHorizontal || isExplicitHorizontalScroll,
  };
}

export function useCanvasPanMarquee(opts: {
  canvasContainerRef: Ref<HTMLElement | null>;
  zoomMetrics: ComputedRef<ZoomMetrics>;
  getItems: () => PositionedNote[];
  onResetPlaybackGlide: () => void;
}) {
  const store = useEditorStore();
  const { canvasContainerRef, zoomMetrics, getItems, onResetPlaybackGlide } = opts;

  const isPanning = ref(false);
  const marquee = ref<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    additive: boolean;
  } | null>(null);

  const marqueeRect = computed(() => {
    if (!marquee.value) return null;
    const x = Math.min(marquee.value.startX, marquee.value.currentX);
    const y = Math.min(marquee.value.startY, marquee.value.currentY);
    const width = Math.abs(marquee.value.currentX - marquee.value.startX);
    const height = Math.abs(marquee.value.currentY - marquee.value.startY);
    return { x, y, width, height };
  });

  let panState: {
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null = null;

  function toCanvasCoords(event: PointerEvent): { x: number; y: number } {
    const el = canvasContainerRef.value;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: event.clientX - rect.left + el.scrollLeft,
      y: event.clientY - rect.top + el.scrollTop,
    };
  }

  function onPanMove(event: PointerEvent) {
    if (!panState) return;
    const el = canvasContainerRef.value;
    if (!el) return;
    el.scrollLeft = panState.startScrollLeft - (event.clientX - panState.startX);
    el.scrollTop = panState.startScrollTop - (event.clientY - panState.startY);
  }

  function stopPanning() {
    if (!panState) return;
    panState = null;
    isPanning.value = false;
    window.removeEventListener('pointermove', onPanMove);
    window.removeEventListener('pointerup', stopPanning);
    window.removeEventListener('pointercancel', stopPanning);
    window.removeEventListener('blur', stopPanning);
  }

  function onMarqueeMove(event: PointerEvent) {
    if (!marquee.value) return;
    const pos = toCanvasCoords(event);
    marquee.value.currentX = pos.x;
    marquee.value.currentY = pos.y;
  }

  function onMarqueeCancel() {
    window.removeEventListener('pointermove', onMarqueeMove);
    window.removeEventListener('pointerup', onMarqueeUp);
    window.removeEventListener('pointercancel', onMarqueeCancel);
    window.removeEventListener('blur', onMarqueeCancel);
    marquee.value = null;
  }

  function onMarqueeUp() {
    window.removeEventListener('pointermove', onMarqueeMove);
    window.removeEventListener('pointerup', onMarqueeUp);
    window.removeEventListener('pointercancel', onMarqueeCancel);
    window.removeEventListener('blur', onMarqueeCancel);
    if (!marquee.value) return;

    const box = marqueeRect.value;
    const additive = marquee.value.additive;
    marquee.value = null;

    if (!box || (box.width < 4 && box.height < 4)) {
      if (!additive) store.selectNote(null);
      return;
    }

    const hitItems = getItems().filter((item) => {
      const right = item.x + zoomMetrics.value.noteSize;
      const bottom = item.y + zoomMetrics.value.noteSize;
      return (
        item.x < box.x + box.width &&
        right > box.x &&
        item.y < box.y + box.height &&
        bottom > box.y
      );
    });

    if (hitItems.length === 0) {
      if (!additive) store.setSelectedNotes([]);
      return;
    }

    const targetMotifId =
      additive && store.selectedContext ? store.selectedContext.motif.id : hitItems[0].motif.id;

    const hitIds = hitItems
      .filter((item) => item.motif.id === targetMotifId)
      .map((item) => item.note.id);

    if (additive && store.selectedContext?.motif.id === targetMotifId) {
      store.setSelectedNotes(Array.from(new Set([...store.selectedNoteIds, ...hitIds])));
    } else {
      store.setSelectedNotes(hitIds);
    }
  }

  function beginMarquee(
    startX: number,
    startY: number,
    currentX: number,
    currentY: number,
    additive: boolean,
  ) {
    marquee.value = { startX, startY, currentX, currentY, additive };
    window.addEventListener('pointermove', onMarqueeMove);
    window.addEventListener('pointerup', onMarqueeUp);
    window.addEventListener('pointercancel', onMarqueeCancel);
    window.addEventListener('blur', onMarqueeCancel);
  }

  function onCanvasPointerDown(event: PointerEvent) {
    if (event.button === 1) {
      const el = canvasContainerRef.value;
      if (!el) return;
      event.preventDefault();
      if (store.isPlaying) {
        store.autoFollowPaused = true;
        onResetPlaybackGlide();
      }
      panState = {
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: el.scrollLeft,
        startScrollTop: el.scrollTop,
      };
      isPanning.value = true;
      window.addEventListener('pointermove', onPanMove);
      window.addEventListener('pointerup', stopPanning);
      window.addEventListener('pointercancel', stopPanning);
      window.addEventListener('blur', stopPanning);
      return;
    }
    if (event.button !== 0) return;
    if (!store.isEditing) {
      store.selectNote(null);
      return;
    }
    const pos = toCanvasCoords(event);
    beginMarquee(pos.x, pos.y, pos.x, pos.y, event.shiftKey);
  }

  function onCanvasWheel(event: WheelEvent) {
    const el = canvasContainerRef.value;
    if (!el) return;

    const { mapsVerticalToHorizontal, shouldPauseFollow } = shouldPauseAutoFollowOnWheel({
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      shiftKey: event.shiftKey,
      hasHorizontalOverflow: el.scrollWidth > el.clientWidth,
      hasVerticalOverflow: el.scrollHeight > el.clientHeight + 2,
    });

    if (store.isPlaying && shouldPauseFollow) {
      store.autoFollowPaused = true;
      onResetPlaybackGlide();
    }

    if (mapsVerticalToHorizontal) {
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? el.clientWidth * 0.8 : 1;
      el.scrollLeft += event.deltaY * unit;
      event.preventDefault();
    }
  }

  function handleMinimapScrub(targetCenterX: number) {
    const el = canvasContainerRef.value;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (store.isPlaying) {
      store.autoFollowPaused = true;
      onResetPlaybackGlide();
    }
    el.scrollLeft = Math.max(
      0,
      Math.min(el.scrollWidth - el.clientWidth, targetCenterX - el.clientWidth / 2),
    );
  }

  onUnmounted(() => {
    stopPanning();
    onMarqueeCancel();
  });

  return {
    isPanning,
    marqueeRect,
    toCanvasCoords,
    beginMarquee,
    onCanvasPointerDown,
    onCanvasWheel,
    handleMinimapScrub,
  };
}
