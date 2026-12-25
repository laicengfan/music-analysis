import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { useRefHistory } from '@vueuse/core';
import {
  computeTimeline,
  parseTimeSignature,
  scaleMotifsFactTimings,
  type Motif,
  type PhraseNode,
  type PhraseViewSettings,
  type PlayEffectMode,
  type Project,
  type VoiceRole,
} from '@music-analysis/shared';
import type { LibraryMotifItem, ProjectImageAsset } from '../api/editorApi';
import type { InstrumentId } from '../audio/AudioEngine';
import { transitionProjectId } from './projectPrefetch';
import {
  clone,
  createDefaultMotif,
  createDefaultNote,
  findPhraseTitle,
  type MotifGhost,
  type OverlayTrack,
} from './slices/editorHelpers';
import { useMotifEditSlice } from './slices/useMotifEditSlice';
import { useOverlayAndPlaybackSlice } from './slices/useOverlayAndPlaybackSlice';
import { useProjectAssetsSlice } from './slices/useProjectAssetsSlice';
import { useProjectSyncSlice } from './slices/useProjectSyncSlice';

export { createDefaultMotif, createDefaultNote, type OverlayTrack };

/** 编辑器核心状态仓库：组合动机编辑、多轨叠加播放与项目数据同步三个领域切片 */
export const useEditorStore = defineStore('editor', () => {
  const project = ref<Project | null>(null);
  const phraseTree = ref<PhraseNode[]>([]);
  const activePhraseId = ref<string | null>(null);
  const motifs = ref<Motif[]>([]);

  const {
    undo,
    redo,
    canUndo,
    canRedo,
    last: lastHistoryRecord,
    undoStack,
    redoStack,
    clear: clearHistory,
    pause: pauseHistory,
    resume: resumeHistory,
    commit: commitHistory,
    batch: batchHistory,
  } = useRefHistory(motifs, {
    deep: true,
    capacity: 25,
    clone,
  });

  function beginHistoryBatch() {
    pauseHistory();
  }

  function endHistoryBatch(changed = true) {
    resumeHistory();
    if (changed) {
      commitHistory();
    }
  }

  /**
   * 同步更新 BPM 缩放后的曲谱与撤销/重做历史快照：
   * - 更新 motifs.value 时抑制生成新的撤销记录
   * - 对 last/undoStack/redoStack 内全部历史快照按同一比例缩放，防止 Ctrl+Z 回退到旧 BPM 秒数
   */
  function applyScaledMotifsWithoutHistory(nextMotifs: Motif[], factor: number) {
    if (nextMotifs !== motifs.value) {
      batchHistory((cancel) => {
        motifs.value = nextMotifs;
        cancel();
      });
    }
    const scaleSnapshot = (snap: unknown): Motif[] | unknown => {
      if (!Array.isArray(snap)) return snap;
      const { motifs: scaled, changed } = scaleMotifsFactTimings(snap as Motif[], factor);
      return changed ? scaled : snap;
    };
    const nextLast = scaleSnapshot(lastHistoryRecord.value.snapshot);
    if (nextLast !== lastHistoryRecord.value.snapshot) {
      lastHistoryRecord.value = { ...lastHistoryRecord.value, snapshot: nextLast };
    }
    let undoChanged = false;
    const nextUndo = undoStack.value.map((rec) => {
      const scaled = scaleSnapshot(rec.snapshot);
      if (scaled !== rec.snapshot) {
        undoChanged = true;
        return { ...rec, snapshot: scaled };
      }
      return rec;
    });
    if (undoChanged) undoStack.value = nextUndo;

    let redoChanged = false;
    const nextRedo = redoStack.value.map((rec) => {
      const scaled = scaleSnapshot(rec.snapshot);
      if (scaled !== rec.snapshot) {
        redoChanged = true;
        return { ...rec, snapshot: scaled };
      }
      return rec;
    });
    if (redoChanged) redoStack.value = nextRedo;
  }

  // 浅层响应：本曲动机库为只读数据且可达 400+ 条，跳过 Vue 深层 Proxy 包装
  const motifLibrary = shallowRef<LibraryMotifItem[]>([]);
  const motifLibraryLoading = ref(false);
  const projectImages = ref<ProjectImageAsset[]>([]);
  const imageUploading = ref(false);
  const selectedNoteIds = ref<string[]>([]);
  const selectedMotifId = ref<string | null>(null);
  const inspectorTab = ref<'note' | 'motif'>('note');
  const activePlayNoteId = ref<string | null>(null);

  const loading = ref(false);
  const saving = ref(false);
  const isEditing = ref(false);
  const motifsDirty = ref(false);
  // 脏状态仅追踪画布上的曲谱/动机草稿；左侧乐句树目录操作即时生效
  const dirty = computed(() => motifsDirty.value);

  const isPlaying = ref(false);
  const playStartNoteId = ref<string | null>(null);
  const canvasZoom = ref<number>(1);
  const autoFollowPaused = ref(false);
  const scrollRequest = ref<{ noteId: string; nonce: number } | null>(null);
  const scrollToStartNonce = ref(0);

  const showContour = ref(true);
  const playEffect = ref<PlayEffectMode>('waterRipple');
  const showIntervals = ref(false);
  const showGhostOverlay = ref(true);
  const showAnnotations = ref(true);
  const minimalMode = ref(false);

  const overlayTracks = ref<OverlayTrack[]>([]);
  const showOverlayBar = ref(false);
  const overlayLayout = ref<'overlay' | 'split'>('split');
  const overlayAlign = ref<'beat' | 'index'>('beat');
  const mainTrackMuted = ref(false);
  const focusedTrackId = ref<string | null>(null);
  const soloTrackId = ref<string | null>(null);

  const motifGhosts = ref<Record<string, MotifGhost>>({});
  const metronome = ref(false);
  const speed = ref(1);
  const instrument = ref<InstrumentId>('grand_piano');
  const canvasBgOverride = ref<string | null>(null);
  const notationMode = ref<'fixed' | 'movable'>('movable');
  const keySignature = ref<string>('C');
  const voiceRole = ref<VoiceRole>('melody');
  const phraseSettingsMap = ref<Record<string, PhraseViewSettings>>({});

  const suppressDirty = ref(false);
  // 零开销脏检查：仅在进入编辑态且尚未变脏时同步挂载深层监听，一旦变脏或退出编辑立即卸载订阅
  let stopDirtyWatch: (() => void) | null = null;
  watch(
    [isEditing, motifsDirty, suppressDirty],
    ([editing, isDirty, suppressed]) => {
      if (editing && !isDirty && !suppressed) {
        if (!stopDirtyWatch) {
          stopDirtyWatch = watch(
            motifs,
            () => {
              if (!suppressDirty.value) motifsDirty.value = true;
            },
            { deep: true },
          );
        }
      } else if (stopDirtyWatch) {
        stopDirtyWatch();
        stopDirtyWatch = null;
      }
    },
    { immediate: true, flush: 'sync' },
  );

  const primaryNoteId = computed(() => selectedNoteIds.value[0] ?? null);
  const activePhraseTitle = computed(() => findPhraseTitle(phraseTree.value, activePhraseId.value));

  const selectedContext = computed(() => {
    const targetId = primaryNoteId.value;
    if (!targetId) return null;
    for (const motif of motifs.value) {
      const note = motif.notes.find((n) => n.id === targetId);
      if (note) return { motif, note };
    }
    return null;
  });

  const activeMotif = computed(() => {
    if (selectedContext.value) return selectedContext.value.motif;
    if (selectedMotifId.value) {
      return motifs.value.find((m) => m.id === selectedMotifId.value) ?? null;
    }
    return null;
  });

  const timeline = computed(() =>
    computeTimeline(motifs.value, project.value?.bpm ?? 120, speed.value),
  );

  const timeSigInfo = computed(() =>
    parseTimeSignature(project.value?.time_signature ?? '4/4'),
  );

  const canvasBg = computed(() => canvasBgOverride.value ?? project.value?.canvas_bg ?? '');

  function setCanvasBg(color: string) {
    if (!project.value) return;
    canvasBgOverride.value = color || null;
  }

  const editSlice = useMotifEditSlice({
    activePhraseId,
    motifs,
    isEditing,
    selectedNoteIds,
    selectedMotifId,
    inspectorTab,
    primaryNoteId,
    selectedContext,
    activeMotif,
    motifGhosts,
    showGhostOverlay,
    instrument,
    notationMode,
    keySignature,
    voiceRole,
    phraseSettingsMap,
    getBpm: () => project.value?.bpm ?? 120,
  });

  // 延迟绑定桥接函数，便于项目同步切片与播放切片解耦协作
  let stopPlaybackBridge = () => {};
  let reschedulePlaybackBridge = () => {};
  let pruneOverlayTracksBridge = (_remainingIds: Set<string>) => {};
  let getMotifsCachedBridge = async (_phraseId: string): Promise<Motif[]> => [];

  const playbackSlice = useOverlayAndPlaybackSlice({
    project,
    activePhraseId,
    motifs,
    isEditing,
    isPlaying,
    playStartNoteId,
    activePlayNoteId,
    autoFollowPaused,
    scrollRequest,
    scrollToStartNonce,
    primaryNoteId,
    timeline,
    timeSigInfo,
    metronome,
    speed,
    instrument,
    phraseSettingsMap,
    overlayTracks,
    mainTrackMuted,
    focusedTrackId,
    soloTrackId,
    getMotifsCached: (id) => getMotifsCachedBridge(id),
    selectNote: editSlice.selectNote,
  });
  stopPlaybackBridge = playbackSlice.stopPlayback;
  reschedulePlaybackBridge = playbackSlice.reschedulePlaybackIfPlaying;
  pruneOverlayTracksBridge = playbackSlice.pruneOverlayTracks;

  const projectAssetsSlice = useProjectAssetsSlice({
    project,
    phraseTree,
    motifs,
    motifLibrary,
    motifLibraryLoading,
    projectImages,
    imageUploading,
  });

  const projectSyncSlice = useProjectSyncSlice({
    project,
    phraseTree,
    activePhraseId,
    motifs,
    selectedNoteIds,
    selectedMotifId,
    loading,
    saving,
    isEditing,
    motifsDirty,
    showContour,
    playEffect,
    showIntervals,
    showAnnotations,
    minimalMode,
    canvasZoom,
    canvasBgOverride,
    notationMode,
    keySignature,
    voiceRole,
    instrument,
    phraseSettingsMap,
    motifGhosts,
    overlayTracks,
    showOverlayBar,
    mainTrackMuted,
    focusedTrackId,
    soloTrackId,
    resetMotifLibrary: projectAssetsSlice.resetMotifLibrary,
    ensureMotifLibraryLoaded: projectAssetsSlice.ensureMotifLibraryLoaded,
    patchMotifLibraryForPhrase: projectAssetsSlice.patchMotifLibraryForPhrase,
    refreshMotifLibraryIfLoaded: projectAssetsSlice.refreshMotifLibraryIfLoaded,
    setProjectImages: projectAssetsSlice.setProjectImages,
    loadProjectImagesFallback: projectAssetsSlice.loadProjectImagesFallback,
    setSuppressDirty: (val) => {
      suppressDirty.value = val;
    },
    clearHistory,
    applyScaledMotifsWithoutHistory,
    pruneOverlayTracks: (remainingIds) => pruneOverlayTracksBridge(remainingIds),
    stopPlayback: () => stopPlaybackBridge(),
    reschedulePlayback: () => reschedulePlaybackBridge(),
  });
  getMotifsCachedBridge = projectSyncSlice.getMotifsCached;

  return {
    project,
    phraseTree,
    activePhraseId,
    activePhraseTitle,
    motifs,
    motifLibrary,
    motifLibraryLoading,
    projectImages,
    imageUploading,
    selectedNoteIds,
    selectedMotifId,
    inspectorTab,
    primaryNoteId,
    selectedContext,
    activeMotif,
    activePlayNoteId,
    timeline,
    loading,
    transitionProjectId,
    saving,
    isEditing,
    isPlaying,
    playStartNoteId,
    canvasZoom,
    scrollToStartNonce,
    autoFollowPaused,
    scrollRequest,
    showContour,
    playEffect,
    showIntervals,
    showGhostOverlay,
    showAnnotations,
    minimalMode,
    overlayTracks,
    showOverlayBar,
    overlayLayout,
    overlayAlign,
    mainTrackMuted,
    focusedTrackId,
    soloTrackId,
    motifGhosts,
    metronome,
    speed,
    instrument,
    canvasBg,
    setCanvasBg,
    notationMode,
    keySignature,
    voiceRole,
    motifsDirty,
    dirty,
    canUndo,
    canRedo,
    undo,
    redo,
    beginHistoryBatch,
    endHistoryBatch,
    ...editSlice,
    ...playbackSlice,
    refreshMotifLibraryIfLoaded: projectAssetsSlice.refreshMotifLibraryIfLoaded,
    uploadProjectImageDataUrl: projectAssetsSlice.uploadProjectImageDataUrl,
    deleteProjectImage: projectAssetsSlice.deleteProjectImage,
    ...projectSyncSlice,
  };
});
