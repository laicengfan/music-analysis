/**
 * 画布音符与动机拖拽交互 Composable：
 * 覆盖动机长按/标题拖拽换序（边缘自动滚屏）、单音横向 FLIP 换位、纵向高度调整（大曲目自动切换 GPU 预览）
 * 以及撤销历史批次合并与 window.blur 中断安全回滚。
 */
import { nextTick, onUnmounted, ref, type ComputedRef, type Ref } from 'vue';
import type { Motif } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import { shouldPauseAutoFollowOnWheel, useCanvasPanMarquee } from './useCanvasPanMarquee';
import type { DraggingState, PositionedNote, SettlingItem, ZoomMetrics } from './canvasTypes';

export { shouldPauseAutoFollowOnWheel };

interface FlipTargetItem {
  id: string;
  x: number;
  width: number;
}

const MOTIF_LONG_PRESS_MS = 240;
/**
 * 音符数低于此阈值时，纵向拖拽音符实时写入高度以同步牵动轮廓线、鼓杆与音程标签；
 * 超过此阈值（如 2,000+ 音符大曲目）则切换为纯 GPU transform 预览，松手时一次性落盘。
 */
const GPU_NOTE_DRAG_THRESHOLD = 400;

export function useCanvasDrag(opts: {
  canvasContainerRef: Ref<HTMLElement | null>;
  dragging: Ref<DraggingState | null>;
  zoomMetrics: ComputedRef<ZoomMetrics>;
  selectedNoteIdSet: ComputedRef<Set<string>>;
  getItems: () => PositionedNote[];
  getMotifHeaders: () => Array<{ motif: Motif; x: number; width: number }>;
  onResetPlaybackGlide: () => void;
}) {
  const store = useEditorStore();
  const {
    canvasContainerRef,
    dragging,
    zoomMetrics,
    selectedNoteIdSet,
    getItems,
    getMotifHeaders,
    onResetPlaybackGlide,
  } = opts;

  const flipOffsets = ref<Record<string, number>>({});
  const flipActive = ref<Record<string, boolean>>({});
  const settlingMotif = ref<SettlingItem | null>(null);
  const noteFlipOffsets = ref<Record<string, number>>({});
  const noteFlipActive = ref<Record<string, boolean>>({});
  const settlingNote = ref<SettlingItem | null>(null);
  const hoveredMotifId = ref<string | null>(null);

  const {
    isPanning,
    marqueeRect,
    toCanvasCoords,
    beginMarquee,
    onCanvasPointerDown,
    onCanvasWheel,
    handleMinimapScrub,
  } = useCanvasPanMarquee({
    canvasContainerRef,
    zoomMetrics,
    getItems,
    onResetPlaybackGlide,
  });

  let autoScrollRaf: number | null = null;
  let lastDragClientX = 0;
  let settleTimer: number | null = null;
  let noteSettleTimer: number | null = null;

  let pendingRegionPress: {
    motif: Motif;
    startClientX: number;
    startClientY: number;
    canvasX: number;
    canvasY: number;
    shiftKey: boolean;
    timer: number;
  } | null = null;

  function stopAutoScroll() {
    if (autoScrollRaf !== null) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
  }

  async function runFlipSwap(
    activeId: string,
    getList: () => FlipTargetItem[],
    mutate: () => void,
    offsetsRef: { value: Record<string, number> },
    activeRef: { value: Record<string, boolean> },
  ) {
    const prevXMap = new Map(getList().map((item) => [item.id, item.x]));
    mutate();
    await nextTick();

    const nextOffsets: Record<string, number> = {};
    const nextActive: Record<string, boolean> = {};
    for (const item of getList()) {
      if (item.id === activeId) continue;
      const oldX = prevXMap.get(item.id);
      if (oldX !== undefined) {
        const dx = oldX - item.x;
        if (Math.abs(dx) > 0.5) {
          nextOffsets[item.id] = dx;
          nextActive[item.id] = false;
        }
      }
    }
    if (Object.keys(nextOffsets).length === 0) return;

    offsetsRef.value = { ...offsetsRef.value, ...nextOffsets };
    activeRef.value = { ...activeRef.value, ...nextActive };

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const zeroed: Record<string, number> = { ...offsetsRef.value };
        const enabled: Record<string, boolean> = { ...activeRef.value };
        for (const id of Object.keys(nextOffsets)) {
          zeroed[id] = 0;
          enabled[id] = true;
        }
        offsetsRef.value = zeroed;
        activeRef.value = enabled;
      });
    });
  }

  function updateHorizontalFlipDrag(
    clientX: number,
    activeId: string,
    getList: () => FlipTargetItem[],
    onSwap: (targetIdx: number) => Promise<void>,
  ) {
    const el = canvasContainerRef.value;
    if (!el || !dragging.value) return;
    const rect = el.getBoundingClientRect();
    const canvasX = clientX - rect.left + el.scrollLeft;

    const list = getList();
    const currentIdx = list.findIndex((item) => item.id === activeId);
    if (list.length > 1 && currentIdx !== -1) {
      let swapped = false;
      if (currentIdx > 0) {
        const prev = list[currentIdx - 1];
        if (canvasX < prev.x + prev.width * 0.6) {
          void onSwap(currentIdx - 1);
          swapped = true;
        }
      }
      if (!swapped && currentIdx < list.length - 1) {
        const next = list[currentIdx + 1];
        if (canvasX > next.x + next.width * 0.4) {
          void onSwap(currentIdx + 1);
        }
      }
    }

    const updated = getList().find((item) => item.id === activeId);
    if (updated && dragging.value) {
      const desiredX = canvasX - (dragging.value.grabOffsetX ?? 0);
      dragging.value.dragVisualOffsetX = desiredX - updated.x;
    }
  }

  function updateHorizontalMotifDrag(clientX: number) {
    if (!dragging.value || dragging.value.type !== 'motif' || !dragging.value.moved) return;
    const activeId = dragging.value.id;
    const getMotifItems = (): FlipTargetItem[] =>
      getMotifHeaders().map((h) => ({ id: h.motif.id, x: h.x, width: h.width }));

    updateHorizontalFlipDrag(clientX, activeId, getMotifItems, (targetIdx) =>
      runFlipSwap(
        activeId,
        getMotifItems,
        () => store.reorderMotif(activeId, targetIdx),
        flipOffsets,
        flipActive,
      ),
    );
  }

  function updateHorizontalNoteDrag(clientX: number) {
    if (
      !dragging.value ||
      dragging.value.type !== 'note' ||
      dragging.value.noteAxis !== 'horizontal' ||
      !dragging.value.motifId
    ) {
      return;
    }
    const activeId = dragging.value.id;
    const motifId = dragging.value.motifId;
    const getNoteItems = (): FlipTargetItem[] =>
      getItems()
        .filter((it) => it.motif.id === motifId)
        .map((it) => ({ id: it.note.id, x: it.x, width: zoomMetrics.value.noteSize }));

    updateHorizontalFlipDrag(clientX, activeId, getNoteItems, (targetIdx) =>
      runFlipSwap(
        activeId,
        getNoteItems,
        () => store.reorderNoteInMotif(motifId, activeId, targetIdx),
        noteFlipOffsets,
        noteFlipActive,
      ),
    );
  }

  function ensureAutoScrollLoop() {
    if (autoScrollRaf !== null) return;
    const step = () => {
      if (!dragging.value || dragging.value.type !== 'motif' || !dragging.value.moved) {
        autoScrollRaf = null;
        return;
      }
      const el = canvasContainerRef.value;
      if (!el) {
        autoScrollRaf = null;
        return;
      }
      const rect = el.getBoundingClientRect();
      const edgeThreshold = 56;
      let scrollDelta = 0;
      if (lastDragClientX < rect.left + edgeThreshold) {
        const ratio = Math.min(1, (rect.left + edgeThreshold - lastDragClientX) / edgeThreshold);
        scrollDelta = -Math.ceil(ratio * 10);
      } else if (lastDragClientX > rect.right - edgeThreshold) {
        const ratio = Math.min(1, (lastDragClientX - (rect.right - edgeThreshold)) / edgeThreshold);
        scrollDelta = Math.ceil(ratio * 10);
      }

      if (scrollDelta !== 0) {
        const prevScroll = el.scrollLeft;
        el.scrollLeft += scrollDelta;
        if (el.scrollLeft !== prevScroll) {
          updateHorizontalMotifDrag(lastDragClientX);
        }
      }
      autoScrollRaf = requestAnimationFrame(step);
    };
    autoScrollRaf = requestAnimationFrame(step);
  }

  function getMotifMotionStyle(
    motifId: string,
    idleTransition = 'opacity 150ms',
    includeVerticalPreview = false,
  ) {
    const isDragging =
      dragging.value?.type === 'motif' && dragging.value.moved && dragging.value.id === motifId;
    const isHeightDragging =
      includeVerticalPreview &&
      dragging.value?.type === 'motif-height' &&
      dragging.value.id === motifId;
    const isSettling = settlingMotif.value?.id === motifId;
    const settleActive = isSettling && settlingMotif.value!.active;
    return {
      transform: isDragging
        ? `translate3d(${dragging.value!.dragVisualOffsetX ?? 0}px, -10px, 0) scale(1.02)`
        : isHeightDragging
          ? `translate3d(0px, ${dragging.value!.dragVisualOffsetY ?? 0}px, 0)`
          : isSettling
            ? settleActive
              ? 'translate3d(0px, 0px, 0) scale(1)'
              : `translate3d(${settlingMotif.value!.offsetX}px, -10px, 0) scale(1.02)`
            : flipOffsets.value[motifId]
              ? `translate3d(${flipOffsets.value[motifId]}px, 0, 0)`
              : undefined,
      transition: settleActive
        ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
        : flipActive.value[motifId]
          ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
          : isDragging || isHeightDragging
            ? 'none'
            : idleTransition,
    };
  }

  function clearPendingRegionPress() {
    if (pendingRegionPress) {
      window.clearTimeout(pendingRegionPress.timer);
      pendingRegionPress = null;
    }
    window.removeEventListener('pointermove', onRegionPressMove);
    window.removeEventListener('pointerup', onRegionPressUp);
    window.removeEventListener('pointercancel', clearPendingRegionPress);
  }

  function beginMotifDrag(
    motif: Motif,
    clientX: number,
    clientY: number,
    canvasX: number,
    immediatelyLifted: boolean,
  ) {
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
      settleTimer = null;
    }
    settlingMotif.value = null;

    store.selectMotif(motif.id);
    const hdr = getMotifHeaders().find((h) => h.motif.id === motif.id);
    lastDragClientX = clientX;
    store.beginHistoryBatch();
    dragging.value = {
      type: 'motif',
      id: motif.id,
      startX: clientX,
      grabOffsetX: hdr ? canvasX - hdr.x : 0,
      dragVisualOffsetX: 0,
      dragVisualOffsetY: 0,
      pendingHeightDelta: 0,
      startY: clientY,
      startHeight: motif.group_height,
      moved: immediatelyLifted,
    };
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowPointerCancel);
    if (immediatelyLifted) ensureAutoScrollLoop();
  }

  function onRegionPressMove(event: PointerEvent) {
    if (!pendingRegionPress) return;
    const dx = event.clientX - pendingRegionPress.startClientX;
    const dy = event.clientY - pendingRegionPress.startClientY;
    if (Math.hypot(dx, dy) < 5) return;

    const { canvasX, canvasY, shiftKey } = pendingRegionPress;
    clearPendingRegionPress();
    const pos = toCanvasCoords(event);
    beginMarquee(canvasX, canvasY, pos.x, pos.y, shiftKey);
  }

  function onRegionPressUp() {
    if (!pendingRegionPress) return;
    const { motif } = pendingRegionPress;
    clearPendingRegionPress();
    store.selectMotif(motif.id);
  }

  function onMotifRegionPointerDown(event: PointerEvent, motif: Motif) {
    if (event.button !== 0 || !store.isEditing) return;
    event.stopPropagation();
    clearPendingRegionPress();

    const pos = toCanvasCoords(event);
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const shiftKey = event.shiftKey;

    const timer = window.setTimeout(() => {
      if (!pendingRegionPress) return;
      clearPendingRegionPress();
      beginMotifDrag(motif, startClientX, startClientY, pos.x, true);
    }, MOTIF_LONG_PRESS_MS);

    pendingRegionPress = { motif, startClientX, startClientY, canvasX: pos.x, canvasY: pos.y, shiftKey, timer };
    window.addEventListener('pointermove', onRegionPressMove);
    window.addEventListener('pointerup', onRegionPressUp);
    window.addEventListener('pointercancel', clearPendingRegionPress);
  }

  function onMotifHeaderPointerDown(event: PointerEvent, motif: Motif) {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (!store.isEditing) return;
    clearPendingRegionPress();
    beginMotifDrag(motif, event.clientX, event.clientY, toCanvasCoords(event).x, false);
  }

  function onNotePointerDown(event: PointerEvent, item: PositionedNote) {
    event.stopPropagation();
    const alreadySelected = selectedNoteIdSet.value.has(item.note.id);
    if (!alreadySelected || event.shiftKey) {
      store.selectNote(item.note.id, { shift: store.isEditing ? event.shiftKey : false, audition: true });
    }
    if (!store.isEditing) return;

    const noteStartHeights = new Map<string, number>();
    const targetIds = new Set(store.selectedNoteIds);
    for (const m of store.motifs) {
      for (const n of m.notes) {
        if (targetIds.has(n.id)) noteStartHeights.set(n.id, n.height);
      }
    }

    let wholeMotifId: string | null = null;
    let wholeMotifStartGroupHeight = 0;
    for (const m of store.motifs) {
      const hits = m.notes.filter((n) => targetIds.has(n.id));
      if (hits.length > 0 && hits.length === m.notes.length && targetIds.size === hits.length && m.notes.length > 1) {
        wholeMotifId = m.id;
        wholeMotifStartGroupHeight = m.group_height;
        break;
      }
    }

    if (noteSettleTimer !== null) {
      window.clearTimeout(noteSettleTimer);
      noteSettleTimer = null;
    }
    settlingNote.value = null;

    const canvasX = toCanvasCoords(event).x;
    lastDragClientX = event.clientX;
    store.beginHistoryBatch();

    dragging.value = {
      type: wholeMotifId ? 'motif-height' : 'note',
      id: wholeMotifId ?? item.note.id,
      motifId: item.motif.id,
      clickedNoteId: item.note.id,
      startX: event.clientX,
      grabOffsetX: canvasX - item.x,
      dragVisualOffsetX: 0,
      dragVisualOffsetY: 0,
      pendingHeightDelta: 0,
      startY: event.clientY,
      startHeight: wholeMotifId ? wholeMotifStartGroupHeight : item.note.height,
      noteAxis: !wholeMotifId && store.selectedNoteIds.length === 1 ? 'pending' : 'vertical',
      noteStartHeights,
      moved: false,
      wasAlreadySelected: alreadySelected && !event.shiftKey,
    };
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowPointerCancel);
  }

  function onWindowPointerMove(event: PointerEvent) {
    if (!dragging.value) return;
    lastDragClientX = event.clientX;
    const deltaX = event.clientX - (dragging.value.startX ?? event.clientX);
    const deltaY = dragging.value.startY - event.clientY;
    const stepPx = Math.max(1, zoomMetrics.value.heightStepPx);
    const deltaSteps = Math.round(deltaY / stepPx);

    if (dragging.value.type === 'motif') {
      if (Math.abs(deltaX) > 4) dragging.value.moved = true;
      if (!dragging.value.moved) return;
      updateHorizontalMotifDrag(event.clientX);
      ensureAutoScrollLoop();
      return;
    }

    if (dragging.value.type === 'motif-height') {
      if (Math.abs(deltaY) > 3) dragging.value.moved = true;
      const nextHeight = Math.max(0, Math.min(20, dragging.value.startHeight + deltaSteps));
      const clampedDelta = nextHeight - dragging.value.startHeight;
      dragging.value.pendingHeightDelta = clampedDelta;
      // 拖拽中仅用 GPU 位移预览，松手再统一提交布局重算
      dragging.value.dragVisualOffsetY = -clampedDelta * stepPx;
      return;
    }

    if (dragging.value.type === 'note') {
      if (dragging.value.noteAxis === 'pending') {
        if (Math.abs(deltaX) < 6 && Math.abs(deltaY) < 6) return;
        dragging.value.noteAxis = Math.abs(deltaX) > Math.abs(deltaY) * 1.4 ? 'horizontal' : 'vertical';
      }
      if (dragging.value.noteAxis === 'horizontal') {
        dragging.value.moved = true;
        updateHorizontalNoteDrag(event.clientX);
        return;
      }
    }

    if (Math.abs(deltaY) > 3) dragging.value.moved = true;
    const startMap = dragging.value.noteStartHeights;
    if (!startMap || startMap.size === 0) return;

    const heights = Array.from(startMap.values());
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    const clampedDelta = Math.max(-minH, Math.min(20 - maxH, deltaSteps));

    if (getItems().length <= GPU_NOTE_DRAG_THRESHOLD) {
      let changed = false;
      for (const m of store.motifs) {
        for (const n of m.notes) {
          const baseH = startMap.get(n.id);
          if (baseH !== undefined) {
            const nextH = baseH + clampedDelta;
            if (n.height !== nextH) {
              n.height = nextH;
              changed = true;
            }
          }
        }
      }
      if (changed) dragging.value.liveHeightMutated = true;
      dragging.value.pendingHeightDelta = 0;
      dragging.value.dragVisualOffsetY = 0;
      return;
    }

    dragging.value.pendingHeightDelta = clampedDelta;
    dragging.value.dragVisualOffsetY = -clampedDelta * stepPx;
  }

  function detachDragWindowListeners() {
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    window.removeEventListener('blur', onWindowPointerCancel);
  }

  function onWindowPointerCancel() {
    stopAutoScroll();
    detachDragWindowListeners();
    if (!dragging.value) return;
    dragging.value = null;
    // 即使拖拽被系统手势或切窗口中断，也必须恢复历史栈记录避免撤销失效
    store.endHistoryBatch(false);
  }

  function onWindowPointerUp() {
    stopAutoScroll();
    detachDragWindowListeners();
    const curDrag = dragging.value;
    if (!curDrag) return;

    let committedHeightChange = false;
    if (curDrag.type === 'motif-height' && curDrag.pendingHeightDelta) {
      const targetMotif = store.motifs.find((m) => m.id === curDrag.id);
      const nextHeight = Math.max(0, Math.min(20, curDrag.startHeight + curDrag.pendingHeightDelta));
      if (targetMotif && targetMotif.group_height !== nextHeight) {
        targetMotif.group_height = nextHeight;
        committedHeightChange = true;
      }
    } else if (
      curDrag.type === 'note' &&
      curDrag.noteAxis !== 'horizontal' &&
      curDrag.pendingHeightDelta &&
      curDrag.noteStartHeights
    ) {
      for (const m of store.motifs) {
        for (const n of m.notes) {
          const baseH = curDrag.noteStartHeights.get(n.id);
          if (baseH !== undefined) {
            const nextH = baseH + curDrag.pendingHeightDelta;
            if (n.height !== nextH) {
              n.height = nextH;
              committedHeightChange = true;
            }
          }
        }
      }
    }

    if (curDrag.type === 'motif' && curDrag.moved) {
      const id = curDrag.id;
      const offsetX = curDrag.dragVisualOffsetX ?? 0;
      settlingMotif.value = { id, offsetX, active: false };
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (settlingMotif.value && settlingMotif.value.id === id) {
            settlingMotif.value.active = true;
          }
        });
      });
      settleTimer = window.setTimeout(() => {
        settlingMotif.value = null;
        settleTimer = null;
      }, 220);
    }
    if (
      curDrag.type === 'note' &&
      curDrag.moved &&
      curDrag.noteAxis === 'horizontal'
    ) {
      const id = curDrag.id;
      const offsetX = curDrag.dragVisualOffsetX ?? 0;
      settlingNote.value = { id, offsetX, active: false };
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (settlingNote.value && settlingNote.value.id === id) {
            settlingNote.value.active = true;
          }
        });
      });
      noteSettleTimer = window.setTimeout(() => {
        settlingNote.value = null;
        noteSettleTimer = null;
      }, 220);
    }
    const wasMutated =
      committedHeightChange ||
      Boolean(curDrag.liveHeightMutated) ||
      (curDrag.moved && (curDrag.type === 'motif' || curDrag.noteAxis === 'horizontal'));
    if (
      !curDrag.moved &&
      curDrag.wasAlreadySelected &&
      curDrag.clickedNoteId
    ) {
      store.selectNote(curDrag.clickedNoteId, { audition: true });
    }
    dragging.value = null;
    store.endHistoryBatch(wasMutated);
  }

  onUnmounted(() => {
    clearPendingRegionPress();
    stopAutoScroll();
    detachDragWindowListeners();
    if (dragging.value) {
      dragging.value = null;
      store.endHistoryBatch(false);
    }
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    if (noteSettleTimer !== null) window.clearTimeout(noteSettleTimer);
  });

  return {
    flipOffsets,
    flipActive,
    settlingMotif,
    noteFlipOffsets,
    noteFlipActive,
    settlingNote,
    hoveredMotifId,
    isPanning,
    marqueeRect,
    getMotifMotionStyle,
    onNotePointerDown,
    onMotifRegionPointerDown,
    onMotifHeaderPointerDown,
    onCanvasPointerDown,
    onCanvasWheel,
    handleMinimapScrub,
  };
}
