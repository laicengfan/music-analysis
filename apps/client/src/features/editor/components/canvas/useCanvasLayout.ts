/**
 * 画布响应式布局编排 Composable：
 * 将 store 状态映射为 ZoomMetrics、统一拍轴比例、隔离标量锚点的主/叠加轨布局，
 * 并接入视口虚拟化裁剪（useCanvasVirtualization）。
 */
import { computed, ref, type Ref } from 'vue';
import { noteDurationInBeats, type Motif, type Note } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import {
  MAX_HEIGHT,
  computeMainLayout,
  computeOverlayLanesLayout,
} from './canvasLayoutBuilder';
import { useCanvasVirtualization } from './useCanvasVirtualization';
import type {
  DraggingState,
  LineProgressInfo,
  OverlayLaneLayout,
  PositionedNote,
  ZoomMetrics,
} from './canvasTypes';

export { MAX_HEIGHT };

export const BASE_NOTE_SIZE = 40;
export const BASE_NOTE_STEP_X = 62;
export const BASE_MOTIF_GAP_X = 24;
export const BASE_START_PADDING_X = 36;
export const BASE_HEIGHT_STEP_PX = 16;
export const BASE_TOP_OFFSET = 72;
export const BASE_RIPPLE_SAFE_TOP = 42;
export const BASE_RIPPLE_SAFE_BOTTOM = 44;

export function useCanvasLayout(opts: {
  hideGrid: () => boolean;
  dragging: Ref<DraggingState | null>;
  editingMotifId: Ref<string | null>;
}) {
  const store = useEditorStore();
  const viewportWidth = ref(0);
  const viewportHeight = ref(0);

  /** 当前画布缩放倍数对应的全套像素度量 */
  const zoomMetrics = computed<ZoomMetrics>(() => {
    const z = store.canvasZoom;
    return {
      z,
      noteSize: Math.round(BASE_NOTE_SIZE * z),
      noteStepX: Math.round(BASE_NOTE_STEP_X * z),
      motifGapX: Math.round(BASE_MOTIF_GAP_X * z),
      startPaddingX: Math.round(BASE_START_PADDING_X * z),
      heightStepPx: Math.round(BASE_HEIGHT_STEP_PX * z),
      baseTopOffset: Math.round(BASE_TOP_OFFSET * z),
      rippleSafeTop: Math.round(BASE_RIPPLE_SAFE_TOP * z),
      rippleSafeBottom: Math.round(BASE_RIPPLE_SAFE_BOTTOM * z),
      strokeWidth: +(2 * z).toFixed(2),
      stemAnchorR: +(2.5 * z).toFixed(2),
      labelFontPx: +(11.5 * z).toFixed(1),
      ovLabelFontPx: +(10.5 * z).toFixed(1),
      octaveDotPx: +(3.5 * z).toFixed(1),
      ovOctaveDotPx: +(2.5 * z).toFixed(1),
      drumPxPerBeat: Math.round(112 * z),
    };
  });

  /** 多轨按节拍对齐时共享的统一横向拍宽比例（px/beat） */
  const unifiedTimeline = computed(() => {
    if (store.overlayTracks.length === 0 || store.overlayAlign !== 'beat') {
      return null;
    }
    let minStep = Infinity;
    const scanMotifs = (list: Motif[]) => {
      for (const m of list) {
        for (const n of m.notes) {
          const isVisible = store.isEditing || (!n.is_rest && !n.is_sustain);
          if (!isVisible) continue;
          const b = noteDurationInBeats(n.duration, n.is_dotted, n.is_triplet);
          if (b > 0 && b < minStep) minStep = b;
        }
      }
    };
    scanMotifs(store.motifs);
    for (const t of store.overlayTracks) scanMotifs(t.motifs);
    const { noteStepX, z } = zoomMetrics.value;
    const safeMinStep = Number.isFinite(minStep) ? Math.max(0.25, minStep) : 1;
    const pxPerBeat = Math.min(Math.round(140 * z), Math.max(noteStepX, noteStepX / safeMinStep));
    return { pxPerBeat };
  });

  const mainLayout = computed(() =>
    computeMainLayout({
      motifs: store.motifs,
      motifGhosts: store.motifGhosts,
      zoomMetrics: zoomMetrics.value,
      unified: unifiedTimeline.value,
      mainRole: store.voiceRole,
      bpm: Math.max(1, store.project?.bpm ?? 120),
      isEditing: store.isEditing,
      isSplitMode: store.overlayLayout === 'split' && store.overlayTracks.length > 0,
      isMinimal: store.minimalMode,
      showAnnotations: store.showAnnotations,
      isRecordingStage: opts.hideGrid(),
      viewportHeight: viewportHeight.value,
      notationMode: store.notationMode,
      keySignature: store.keySignature,
    }),
  );

  // 仅提取主轨标量锚点字符串，确保统一节拍对齐下编辑主轨音符时不会误触发 1,500+ 叠加轨音符全量重算
  const overlayAnchorMetrics = computed(() => {
    const m = mainLayout.value;
    return `${m.mainBaseHeight}|${m.mainTopOffset}|${m.mainStepPx}|${m.splitStepPx}|${m.splitLaneTop}|${m.splitInnerBottomPad}|${m.splitFinalBottomPad}`;
  });

  const overlayLanesLayout = computed(() => {
    if (store.overlayTracks.length === 0) {
      return {
        overlayLanes: [] as OverlayLaneLayout[],
        overlayContourProgress: new Map<string, LineProgressInfo>(),
        overlayAxisProgress: new Map<string, LineProgressInfo>(),
        maxOverlayX: 0,
        currentSplitTop: mainLayout.value.mainBaseHeight,
      };
    }
    const [
      mainBaseHeight,
      mainTopOffset,
      mainStepPx,
      splitStepPx,
      splitLaneTop,
      splitInnerBottomPad,
      splitFinalBottomPad,
    ] = overlayAnchorMetrics.value.split('|').map(Number);
    const unified = unifiedTimeline.value;
    const needsMainBeatMap = store.overlayAlign === 'beat' && !unified;
    const needsMainIndexMap = store.overlayAlign !== 'beat';

    return computeOverlayLanesLayout({
      overlayTracks: store.overlayTracks,
      overlayLayout: store.overlayLayout,
      overlayAlign: store.overlayAlign,
      isEditing: store.isEditing,
      notationMode: store.notationMode,
      keySignature: store.keySignature,
      bpm: Math.max(1, store.project?.bpm ?? 120),
      zoomMetrics: zoomMetrics.value,
      unified,
      anchors: {
        mainBaseHeight,
        mainTopOffset,
        mainStepPx,
        splitStepPx,
        splitLaneTop,
        splitInnerBottomPad,
        splitFinalBottomPad,
      },
      mainBeatPoints: needsMainBeatMap ? mainLayout.value.mainBeatPoints : [],
      mainItems: needsMainIndexMap ? mainLayout.value.items : [],
    });
  });

  const layout = computed(() => {
    const main = mainLayout.value;
    const ov = overlayLanesLayout.value;
    const totalWidth = Math.max(760, main.cursorX + 80, ov.maxOverlayX + 80);
    const totalHeight =
      main.isSplitMode && ov.overlayLanes.length > 0 ? ov.currentSplitTop : main.mainBaseHeight;

    return {
      items: main.items,
      noteToMotifMap: main.noteToMotifMap,
      motifContours: main.motifContours,
      drumAxes: main.drumAxes,
      drumStems: main.drumStems,
      mainContourProgress: main.mainContourProgress,
      mainAxisProgress: main.mainAxisProgress,
      overlayContourProgress: ov.overlayContourProgress,
      overlayAxisProgress: ov.overlayAxisProgress,
      motifHeaders: main.motifHeaders,
      intervalSegments: main.intervalSegments,
      ghostContours: main.ghostContours,
      overlayLanes: ov.overlayLanes,
      mainBaseHeight: main.mainBaseHeight,
      totalWidth,
      totalHeight,
    };
  });

  const noteLayoutMap = computed(() => {
    const map = new Map<string, PositionedNote>();
    const items = layout.value.items;
    for (let i = 0; i < items.length; i++) {
      map.set(items[i].note.id, items[i]);
    }
    return map;
  });

  const selectedNoteIdSet = computed(() => new Set(store.selectedNoteIds));

  /** 预计算总时值 >= 1.45 拍的长音/延音键集合，供呼吸光环与水波寿命自适应使用 */
  const longNoteKeySet = computed(() => {
    const set = new Set<string>();
    const scanMotifs = (motifsList: Motif[], prefix: string) => {
      const flat: Note[] = [];
      for (const m of motifsList) {
        for (const n of m.notes) flat.push(n);
      }
      for (let i = 0; i < flat.length; i++) {
        const n = flat[i];
        if (n.is_rest || n.is_sustain || n.drum_part) continue;
        let totalBeats = noteDurationInBeats(n.duration, n.is_dotted, n.is_triplet);
        let j = i + 1;
        while (j < flat.length && flat[j].is_sustain) {
          totalBeats += noteDurationInBeats(flat[j].duration, flat[j].is_dotted, flat[j].is_triplet);
          j++;
        }
        if (totalBeats >= 1.45) set.add(`${prefix}${n.id}`);
      }
    };
    scanMotifs(store.motifs, 'm:');
    for (const t of store.overlayTracks) scanMotifs(t.motifs, `o:${t.phraseId}:`);
    return set;
  });

  const virtualization = useCanvasVirtualization({
    hideGrid: opts.hideGrid,
    dragging: opts.dragging,
    editingMotifId: opts.editingMotifId,
    viewportWidth,
    viewportHeight,
    zoomMetrics,
    selectedNoteIdSet,
    noteLayoutMap,
    layout,
  });

  return {
    viewportWidth,
    viewportHeight,
    zoomMetrics,
    layout,
    noteLayoutMap,
    selectedNoteIdSet,
    longNoteKeySet,
    ...virtualization,
  };
}
