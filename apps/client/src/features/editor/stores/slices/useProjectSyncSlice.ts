/**
 * 项目同步与持久化领域切片：
 * 负责工作区/曲目加载、乐句切换（带缓存与防乱序代数）、编辑态快照与回滚、
 * 乐句树保存/复制、视图设置持久化、本曲动机库懒加载与图片资产上传删除。
 */
import type { Ref, ShallowRef } from 'vue';
import {
  PLAY_EFFECT_MODES,
  inferVoiceRoleFromMotifs,
  type Motif,
  type PhraseNode,
  type PhraseViewSettings,
  type PlayEffectMode,
  type Project,
  type VoiceRole,
} from '@music-analysis/shared';
import { projectsApi } from '@/api/projects';
import { editorApi, type LibraryMotifItem, type ProjectImageAsset } from '../../api/editorApi';
import { audioEngine, type InstrumentId } from '../../audio/AudioEngine';
import {
  invalidateProjectPrefetch,
  prefetchProject,
  prefetchPromises,
  projectPrefetchCache,
  type PrefetchedProjectEntry,
} from '../projectPrefetch';
import { clone, findPhraseTitle, inferInstrumentFromTitle, uid, type MotifGhost, type OverlayTrack } from './editorHelpers';

const VALID_PLAY_EFFECTS = new Set<string>(PLAY_EFFECT_MODES);

export interface ProjectSyncSliceDeps {
  project: Ref<Project | null>;
  phraseTree: Ref<PhraseNode[]>;
  activePhraseId: Ref<string | null>;
  motifs: Ref<Motif[]>;
  motifLibrary: ShallowRef<LibraryMotifItem[]>;
  motifLibraryLoading: Ref<boolean>;
  projectImages: Ref<ProjectImageAsset[]>;
  imageUploading: Ref<boolean>;
  selectedNoteIds: Ref<string[]>;
  selectedMotifId: Ref<string | null>;
  loading: Ref<boolean>;
  saving: Ref<boolean>;
  isEditing: Ref<boolean>;
  motifsDirty: Ref<boolean>;
  phraseTreeDirty: Ref<boolean>;
  showContour: Ref<boolean>;
  playEffect: Ref<PlayEffectMode>;
  showIntervals: Ref<boolean>;
  showAnnotations: Ref<boolean>;
  minimalMode: Ref<boolean>;
  canvasZoom: Ref<number>;
  canvasBgOverride: Ref<string | null>;
  notationMode: Ref<'fixed' | 'movable'>;
  keySignature: Ref<string>;
  voiceRole: Ref<VoiceRole>;
  instrument: Ref<InstrumentId>;
  phraseSettingsMap: Ref<Record<string, PhraseViewSettings>>;
  motifGhosts: Ref<Record<string, MotifGhost>>;
  overlayTracks: Ref<OverlayTrack[]>;
  showOverlayBar: Ref<boolean>;
  mainTrackMuted: Ref<boolean>;
  focusedTrackId: Ref<string | null>;
  soloTrackId: Ref<string | null>;
  setSuppressDirty: (val: boolean) => void;
  clearHistory: () => void;
  stopPlayback: () => void;
}

export function useProjectSyncSlice(deps: ProjectSyncSliceDeps) {
  const {
    project,
    phraseTree,
    activePhraseId,
    motifs,
    motifLibrary,
    motifLibraryLoading,
    projectImages,
    imageUploading,
    selectedNoteIds,
    selectedMotifId,
    loading,
    saving,
    isEditing,
    motifsDirty,
    phraseTreeDirty,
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
    setSuppressDirty,
    clearHistory,
    stopPlayback,
  } = deps;

  // 乐句级曲谱内存缓存，减少切换乐句与叠加声部的重复请求
  const phraseMotifsCache = new Map<string, Motif[]>();
  // 动机库懒加载项目标记、在途请求合并与防乱序代数
  let motifLibraryLoadedForProjectId: string | null = null;
  let motifLibraryInflight: { projectId: string; promise: Promise<void> } | null = null;
  let motifLibraryGen = 0;

  // 进入编辑态时留存的回滚快照（cancelEditMode 时恢复）
  let editSnapshot: Motif[] | null = null;
  let editPhraseTreeSnapshot: PhraseNode[] | null = null;
  let editActivePhraseIdSnapshot: string | null = null;
  let editCanvasBgSnapshot = '';
  let loadProjectGen = 0;
  let selectPhraseGen = 0;

  function invalidateCurrentProjectPrefetch() {
    invalidateProjectPrefetch(project.value?.id);
  }

  /** 按需懒加载本曲全量动机库（仅进入编辑态时请求一次） */
  async function ensureMotifLibraryLoaded(force = false): Promise<void> {
    const projId = project.value?.id;
    if (!projId) return;
    if (!force && motifLibraryLoadedForProjectId === projId) return;
    if (!force && motifLibraryInflight?.projectId === projId) return motifLibraryInflight.promise;

    const myGen = ++motifLibraryGen;
    motifLibraryLoading.value = true;
    const task = (async () => {
      try {
        const items = await editorApi.getMotifLibrary(projId);
        if (myGen === motifLibraryGen && project.value?.id === projId) {
          motifLibrary.value = items;
          motifLibraryLoadedForProjectId = projId;
        }
      } catch {
        // 非致命错误：下次进入编辑态可自动重试加载动机库
      } finally {
        if (myGen === motifLibraryGen) {
          motifLibraryLoading.value = false;
          motifLibraryInflight = null;
        }
      }
    })();
    motifLibraryInflight = { projectId: projId, promise: task };
    return task;
  }

  function patchMotifLibraryForPhrase(phraseId: string, updatedMotifs: Motif[]) {
    if (!project.value?.id || motifLibraryLoadedForProjectId !== project.value.id) return;
    const title = findPhraseTitle(phraseTree.value, phraseId) || '未命名乐句';
    const nextItems = motifLibrary.value.filter((it) => it.phraseId !== phraseId);
    for (const m of updatedMotifs) {
      nextItems.push({ phraseId, phraseTitle: title, motif: m });
    }
    motifLibrary.value = nextItems;
  }

  async function refreshMotifLibraryIfLoaded(): Promise<void> {
    if (!project.value?.id || motifLibraryLoadedForProjectId !== project.value.id) return;
    await ensureMotifLibraryLoaded(true);
  }

  function applyPhraseSettings(phraseId: string | null, loadedMotifs?: Motif[]) {
    const saved = phraseId ? phraseSettingsMap.value[phraseId] : undefined;
    showContour.value = saved?.show_contour ?? true;
    const savedEffect = saved?.play_effect as string | undefined;
    playEffect.value =
      savedEffect && VALID_PLAY_EFFECTS.has(savedEffect)
        ? (savedEffect as PlayEffectMode)
        : 'waterRipple';
    showIntervals.value = saved?.show_intervals ?? false;
    showAnnotations.value = saved?.show_annotations ?? true;
    minimalMode.value = saved?.minimal_mode ?? false;
    canvasBgOverride.value = saved?.canvas_bg !== undefined ? saved.canvas_bg : null;
    canvasZoom.value = saved?.canvas_zoom ?? 1;
    notationMode.value = saved?.notation_mode ?? 'movable';
    keySignature.value = saved?.key_signature || project.value?.key_signature || 'C';
    const phraseTitle = findPhraseTitle(phraseTree.value, phraseId);
    const inferredRole = inferVoiceRoleFromMotifs(
      loadedMotifs ?? motifs.value,
      phraseTitle,
    );
    const rawSavedRole = saved?.voice_role;
    voiceRole.value =
      rawSavedRole === 'drums' || rawSavedRole === 'melody' ? rawSavedRole : inferredRole;
    const defaultInst =
      voiceRole.value === 'drums'
        ? 'drum_kit'
        : inferInstrumentFromTitle(phraseTitle);
    const nextInst = (saved?.instrument as InstrumentId | undefined) ?? defaultInst;
    instrument.value = nextInst;
    void audioEngine.loadInstrument(nextInst);
  }

  async function updateProjectMeta(patch: {
    bpm?: number;
    time_signature?: string;
    key_signature?: string;
  }): Promise<void> {
    if (!project.value) return;
    const cleanKey = patch.key_signature?.trim() || undefined;
    const payload: { bpm?: number; time_signature?: string; key_signature?: string } = {};
    if (patch.bpm !== undefined) payload.bpm = patch.bpm;
    if (patch.time_signature !== undefined) payload.time_signature = patch.time_signature;
    if (cleanKey !== undefined) payload.key_signature = cleanKey;
    const updated = await projectsApi.update(project.value.id, payload);
    invalidateCurrentProjectPrefetch();
    project.value = {
      ...updated,
      key_signature: updated.key_signature || cleanKey || project.value.key_signature || 'C',
    };
    if (cleanKey) {
      const currentPhraseSaved = activePhraseId.value
        ? phraseSettingsMap.value[activePhraseId.value]
        : undefined;
      if (!currentPhraseSaved?.key_signature) {
        keySignature.value = cleanKey;
      }
    }
  }

  function getCurrentPhraseSettings(): PhraseViewSettings {
    return {
      show_contour: showContour.value,
      play_effect: playEffect.value,
      show_intervals: showIntervals.value,
      show_annotations: showAnnotations.value,
      minimal_mode: minimalMode.value,
      canvas_bg: canvasBgOverride.value !== null ? canvasBgOverride.value : '',
      canvas_zoom: canvasZoom.value,
      notation_mode: notationMode.value,
      key_signature: keySignature.value,
      voice_role: voiceRole.value,
    };
  }

  async function savePhraseNotationSettings(
    phraseId: string,
    mode: 'fixed' | 'movable',
    key: string,
    role?: VoiceRole,
  ): Promise<void> {
    const patch: Partial<PhraseViewSettings> = {
      notation_mode: mode,
      key_signature: key,
    };
    if (role) {
      patch.voice_role = role;
      if (role === 'drums') patch.instrument = 'drum_kit';
    }
    const saved = await editorApi.updatePhraseSettings(phraseId, patch);
    invalidateCurrentProjectPrefetch();
    phraseSettingsMap.value = {
      ...phraseSettingsMap.value,
      [phraseId]: {
        ...(phraseSettingsMap.value[phraseId] ?? {}),
        ...saved,
      },
    };
    if (activePhraseId.value === phraseId) {
      notationMode.value = mode;
      keySignature.value = key;
      if (role) voiceRole.value = role;
      if (patch.instrument) {
        instrument.value = patch.instrument as InstrumentId;
        void audioEngine.loadInstrument(instrument.value);
      }
    }
  }

  async function saveCurrentPhraseSettings(expectedPhraseId?: string): Promise<void> {
    const phraseId = expectedPhraseId ?? activePhraseId.value;
    if (!phraseId) return;
    // 防止切换乐句后延迟防抖保存误写入旧乐句设置
    if (expectedPhraseId && activePhraseId.value !== expectedPhraseId) return;
    const payload = getCurrentPhraseSettings();
    if (payload.voice_role === 'drums') {
      payload.instrument = 'drum_kit';
      if (instrument.value !== 'drum_kit') {
        instrument.value = 'drum_kit';
        void audioEngine.loadInstrument('drum_kit');
      }
    }
    const saved = await editorApi.updatePhraseSettings(phraseId, payload);
    invalidateCurrentProjectPrefetch();
    phraseSettingsMap.value = {
      ...phraseSettingsMap.value,
      [phraseId]: saved,
    };
  }

  async function setInstrument(nextId: InstrumentId) {
    instrument.value = nextId;
    const nextRole: VoiceRole = nextId === 'drum_kit' ? 'drums' : 'melody';
    voiceRole.value = nextRole;
    const phraseId = activePhraseId.value;
    if (phraseId) {
      const patch: Partial<PhraseViewSettings> = {
        instrument: nextId,
        voice_role: nextRole,
      };
      phraseSettingsMap.value = {
        ...phraseSettingsMap.value,
        [phraseId]: { ...(phraseSettingsMap.value[phraseId] ?? {}), ...patch },
      };
      void editorApi.updatePhraseSettings(phraseId, patch).catch(() => {});
    }
    await audioEngine.loadInstrument(nextId);
  }

  function prewarmProjectInstruments(tree: PhraseNode[]) {
    const instruments = new Set<InstrumentId>();
    instruments.add(instrument.value);
    const walk = (nodes: PhraseNode[]) => {
      for (const n of nodes) {
        if (!n.is_category) {
          instruments.add(inferInstrumentFromTitle(n.title));
        } else if (n.children?.length) {
          walk(n.children);
        }
      }
    };
    walk(tree);

    const runPrewarm = () => {
      for (const inst of instruments) {
        void audioEngine.loadInstrument(inst);
      }
    };
    const idleApi = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
    if (typeof idleApi === 'function') {
      idleApi(runPrewarm, { timeout: 1200 });
    } else {
      window.setTimeout(runPrewarm, 250);
    }
  }

  /** 读取乐句曲谱（命中缓存返回深拷贝，避免调用方误改缓存对象） */
  async function getMotifsCached(phraseId: string): Promise<Motif[]> {
    const cached = phraseMotifsCache.get(phraseId);
    if (cached) {
      return clone(cached);
    }
    const fetched = await editorApi.getMotifs(phraseId);
    phraseMotifsCache.set(phraseId, clone(fetched));
    return fetched;
  }

  function applyPrefetchedProject(cached: Omit<PrefetchedProjectEntry, 'ts'>) {
    project.value = clone(cached.project);
    phraseTree.value = clone(cached.phraseTree);
    motifLibrary.value = [];
    motifLibraryLoadedForProjectId = null;
    phraseSettingsMap.value = clone(cached.phraseSettings ?? {});
    if (cached.images) {
      projectImages.value = clone(cached.images);
    }
    prewarmProjectInstruments(cached.phraseTree);
    if (cached.firstLeafId && cached.firstMotifs) {
      phraseMotifsCache.set(cached.firstLeafId, clone(cached.firstMotifs));
      activePhraseId.value = cached.firstLeafId;
      applyPhraseSettings(cached.firstLeafId, cached.firstMotifs);
      setSuppressDirty(true);
      motifs.value = clone(cached.firstMotifs);
      clearHistory();
      motifsDirty.value = false;
      phraseTreeDirty.value = false;
      queueMicrotask(() => setSuppressDirty(false));
    } else {
      activePhraseId.value = null;
      applyPhraseSettings(null);
      motifs.value = [];
      clearHistory();
      motifsDirty.value = false;
      phraseTreeDirty.value = false;
    }
  }

  /** 加载目标曲目工作区（优先消费悬停预取缓存或合并在途预取请求） */
  async function loadProject(projectId: string) {
    const myLoadGen = ++loadProjectGen;
    const cached = projectPrefetchCache.get(projectId);
    const hasFreshPrefetch = Boolean(cached && Date.now() - cached.ts < 30_000);
    if (!hasFreshPrefetch) {
      loading.value = true;
      if (project.value?.id !== projectId) {
        project.value = null;
        phraseTree.value = [];
        motifLibrary.value = [];
        activePhraseId.value = null;
        motifs.value = [];
        phraseMotifsCache.clear();
      }
    } else {
      phraseMotifsCache.clear();
    }
    stopPlayback();
    isEditing.value = false;
    editSnapshot = null;
    editCanvasBgSnapshot = '';
    motifsDirty.value = false;
    phraseTreeDirty.value = false;
    selectedNoteIds.value = [];
    selectedMotifId.value = null;
    motifGhosts.value = {};
    overlayTracks.value = [];
    showOverlayBar.value = false;
    mainTrackMuted.value = false;
    focusedTrackId.value = null;
    soloTrackId.value = null;
    void audioEngine.loadInstrument(instrument.value);

    if (hasFreshPrefetch && cached) {
      applyPrefetchedProject(cached);
      if (!cached.images) {
        void editorApi
          .listImages(projectId)
          .then((items) => {
            if (myLoadGen === loadProjectGen && project.value?.id === projectId) {
              projectImages.value = items;
            }
          })
          .catch(() => {
            if (myLoadGen === loadProjectGen) projectImages.value = [];
          });
      }
      loading.value = false;
      return;
    }

    const inFlight = prefetchPromises.get(projectId);
    if (inFlight) {
      try {
        await inFlight;
        if (myLoadGen !== loadProjectGen) return;
        const resolved = projectPrefetchCache.get(projectId);
        if (resolved) {
          applyPrefetchedProject(resolved);
          return;
        }
      } finally {
        if (myLoadGen === loadProjectGen) loading.value = false;
      }
    }

    try {
      const ws = await editorApi.getWorkspace(projectId);
      if (myLoadGen !== loadProjectGen) return;
      applyPrefetchedProject({
        project: ws.project,
        phraseTree: ws.tree,
        phraseSettings: ws.phraseSettings ?? {},
        images: ws.images,
        firstLeafId: ws.firstLeafId,
        firstMotifs: ws.firstMotifs,
      });
      if (!ws.images) {
        void editorApi
          .listImages(projectId)
          .then((items) => {
            if (myLoadGen === loadProjectGen && project.value?.id === projectId) {
              projectImages.value = items;
            }
          })
          .catch(() => {
            if (myLoadGen === loadProjectGen) projectImages.value = [];
          });
      }
    } finally {
      if (myLoadGen === loadProjectGen) loading.value = false;
    }
  }

  /** 切换当前活动乐句（先展示缓存再后台校验最新分片，带 selectPhraseGen 防止快切串轨） */
  async function selectPhrase(phraseId: string) {
    const mySelectGen = ++selectPhraseGen;
    stopPlayback();
    const keepEditing = isEditing.value;
    editSnapshot = null;
    activePhraseId.value = phraseId;
    if (keepEditing && !phraseTreeDirty.value) {
      editActivePhraseIdSnapshot = phraseId;
    }
    applyPhraseSettings(phraseId);
    selectedNoteIds.value = [];
    selectedMotifId.value = null;
    motifGhosts.value = {};
    overlayTracks.value = [];
    showOverlayBar.value = false;
    mainTrackMuted.value = false;
    focusedTrackId.value = null;
    soloTrackId.value = null;

    const cached = phraseMotifsCache.get(phraseId);
    if (cached) {
      applyPhraseSettings(phraseId, cached);
      setSuppressDirty(true);
      motifs.value = clone(cached);
      if (keepEditing) {
        editSnapshot = clone(cached);
        editCanvasBgSnapshot = project.value?.canvas_bg ?? '';
      }
      clearHistory();
      motifsDirty.value = false;
      queueMicrotask(() => setSuppressDirty(false));
    }

    const remote = await editorApi.getMotifs(phraseId);
    phraseMotifsCache.set(phraseId, clone(remote));
    if (mySelectGen !== selectPhraseGen || activePhraseId.value !== phraseId) return;
    if (cached && isEditing.value && motifsDirty.value) return;
    applyPhraseSettings(phraseId, remote);

    setSuppressDirty(true);
    motifs.value = remote;
    if (keepEditing) {
      editSnapshot = clone(remote);
      editCanvasBgSnapshot = project.value?.canvas_bg ?? '';
    }
    clearHistory();
    motifsDirty.value = false;
    queueMicrotask(() => setSuppressDirty(false));
  }

  async function savePhraseTree(nextTree: PhraseNode[], opts: { forcePersist?: boolean } = {}) {
    if (!project.value) return;
    phraseTree.value = nextTree;
    if (isEditing.value && !opts.forcePersist) {
      phraseTreeDirty.value = true;
      return;
    }
    await editorApi.savePhraseTree(project.value.id, nextTree);
    invalidateCurrentProjectPrefetch();
    if (opts.forcePersist && editPhraseTreeSnapshot) {
      editPhraseTreeSnapshot = clone(nextTree);
    }
  }

  /** 深拷贝指定乐句并插入到乐句树的指定目标位置（当前段落或跨段落） */
  async function duplicatePhrase(
    sourcePhraseId: string,
    placement?: { targetId: string; position: 'before' | 'inside' | 'after' },
  ): Promise<PhraseNode | null> {
    if (!project.value) return null;

    const existingTitles = new Set<string>();
    let sourceTitle = '';
    const collect = (nodes: PhraseNode[]) => {
      for (const n of nodes) {
        existingTitles.add(n.title);
        if (n.id === sourcePhraseId && !n.is_category) {
          sourceTitle = n.title;
        }
        if (n.children?.length) collect(n.children);
      }
    };
    collect(phraseTree.value);
    if (!sourceTitle) return null;

    let copyTitle = `${sourceTitle} (副本)`;
    let idx = 2;
    while (existingTitles.has(copyTitle)) {
      copyTitle = `${sourceTitle} (副本 ${idx++})`;
    }

    const newNode: PhraseNode = {
      id: uid('phr'),
      title: copyTitle,
      is_category: false,
      children: [],
    };

    const sourceMotifs =
      sourcePhraseId === activePhraseId.value
        ? clone(motifs.value)
        : await editorApi.getMotifs(sourcePhraseId);

    const clonedMotifs: Motif[] = sourceMotifs.map((m) => ({
      ...clone(m),
      id: uid('mot'),
      notes: m.notes.map((n) => ({ ...n, id: uid('note') })),
    }));

    const nextTree = clone(phraseTree.value);
    const targetId = placement?.targetId ?? sourcePhraseId;
    const position = placement?.position ?? 'after';

    const insertAtTarget = (list: PhraseNode[]): boolean => {
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item.id === targetId) {
          if (position === 'inside' && item.is_category) {
            item.children = item.children || [];
            item.children.push(newNode);
            return true;
          }
          const insertIdx = position === 'after' ? i + 1 : i;
          list.splice(insertIdx, 0, newNode);
          return true;
        }
        if (item.children?.length && insertAtTarget(item.children)) {
          return true;
        }
      }
      return false;
    };
    if (!insertAtTarget(nextTree)) {
      nextTree.push(newNode);
    }

    await editorApi.saveMotifs(newNode.id, clonedMotifs);
    await savePhraseTree(nextTree, { forcePersist: true });
    patchMotifLibraryForPhrase(newNode.id, clonedMotifs);
    return newNode;
  }

  /** 进入编辑态：拍摄回滚快照、清空历史栈并触发动机库懒加载 */
  function enterEditMode() {
    if (!project.value) return;
    editSnapshot = clone(motifs.value);
    editPhraseTreeSnapshot = clone(phraseTree.value);
    editActivePhraseIdSnapshot = activePhraseId.value;
    motifsDirty.value = false;
    phraseTreeDirty.value = false;
    editCanvasBgSnapshot = project.value.canvas_bg ?? '';
    isEditing.value = true;
    clearHistory();
    void ensureMotifLibraryLoaded();
  }

  /** 取消编辑态：回滚曲谱/乐句树/底色快照并清除脏状态 */
  function cancelEditMode() {
    stopPlayback();
    const prevActiveId = activePhraseId.value;
    const restoredActiveId = editPhraseTreeSnapshot ? editActivePhraseIdSnapshot : prevActiveId;
    const switchedDuringEdit = restoredActiveId !== prevActiveId;
    const snapMotifs = editSnapshot;

    if (editPhraseTreeSnapshot) {
      phraseTree.value = clone(editPhraseTreeSnapshot);
      activePhraseId.value = restoredActiveId;
    }
    if (project.value) {
      project.value.canvas_bg = editCanvasBgSnapshot;
    }
    motifsDirty.value = false;
    phraseTreeDirty.value = false;
    isEditing.value = false;
    editSnapshot = null;
    editPhraseTreeSnapshot = null;
    editActivePhraseIdSnapshot = null;
    selectedNoteIds.value = [];
    selectedMotifId.value = null;
    motifGhosts.value = {};
    clearHistory();

    if (switchedDuringEdit && restoredActiveId) {
      void selectPhrase(restoredActiveId);
    } else if (snapMotifs) {
      setSuppressDirty(true);
      motifs.value = clone(snapMotifs);
      queueMicrotask(() => setSuppressDirty(false));
    }
  }

  /** 保存当前乐句曲谱与曲目底色（有乐句树变动时并行落盘），可选是否退出编辑态 */
  async function saveCurrentMotifs(opts: { exitEditMode?: boolean } = {}) {
    const { exitEditMode = true } = opts;
    if (!project.value) return;
    if (!activePhraseId.value) {
      if (phraseTreeDirty.value) {
        saving.value = true;
        try {
          await editorApi.savePhraseTree(project.value.id, phraseTree.value);
          projectPrefetchCache.delete(project.value.id);
        } finally {
          saving.value = false;
        }
      }
      phraseTreeDirty.value = false;
      motifsDirty.value = false;
      if (exitEditMode) {
        isEditing.value = false;
        editSnapshot = null;
        editPhraseTreeSnapshot = null;
        editActivePhraseIdSnapshot = null;
      } else {
        editPhraseTreeSnapshot = clone(phraseTree.value);
      }
      return;
    }
    saving.value = true;
    try {
      const hadTreeChange = phraseTreeDirty.value;
      const tasks: Array<Promise<unknown>> = [
        editorApi.saveMotifs(activePhraseId.value, motifs.value),
        projectsApi.update(project.value.id, { canvas_bg: project.value.canvas_bg ?? '' }),
      ];
      if (hadTreeChange) {
        tasks.push(editorApi.savePhraseTree(project.value.id, phraseTree.value));
      }
      const [saved] = (await Promise.all(tasks)) as [Motif[], ...unknown[]];
      setSuppressDirty(true);
      motifs.value = saved;
      phraseMotifsCache.set(activePhraseId.value, clone(saved));
      projectPrefetchCache.delete(project.value.id);
      queueMicrotask(() => setSuppressDirty(false));
      phraseTreeDirty.value = false;
      motifsDirty.value = false;
      if (exitEditMode) {
        isEditing.value = false;
        editSnapshot = null;
        editPhraseTreeSnapshot = null;
        editActivePhraseIdSnapshot = null;
      } else {
        editSnapshot = clone(saved);
        editPhraseTreeSnapshot = clone(phraseTree.value);
        editActivePhraseIdSnapshot = activePhraseId.value;
        editCanvasBgSnapshot = project.value.canvas_bg ?? '';
      }
      if (hadTreeChange) {
        void refreshMotifLibraryIfLoaded();
      } else {
        patchMotifLibraryForPhrase(activePhraseId.value, saved);
      }
    } finally {
      saving.value = false;
    }
  }

  async function discardAndSelectPhrase(phraseId: string) {
    if (project.value) {
      project.value.canvas_bg = editCanvasBgSnapshot;
    }
    motifsDirty.value = false;
    await selectPhrase(phraseId);
  }

  async function uploadProjectImageDataUrl(dataUrl: string): Promise<ProjectImageAsset> {
    if (!project.value) {
      throw new Error('当前未加载曲目');
    }
    imageUploading.value = true;
    try {
      const asset = await editorApi.uploadImage(project.value.id, dataUrl);
      invalidateCurrentProjectPrefetch();
      projectImages.value = [asset, ...projectImages.value.filter((a) => a.url !== asset.url)];
      return asset;
    } finally {
      imageUploading.value = false;
    }
  }

  async function deleteProjectImage(asset: ProjectImageAsset): Promise<void> {
    if (!project.value) return;
    await editorApi.deleteImage(project.value.id, asset.filename);
    invalidateCurrentProjectPrefetch();
    projectImages.value = projectImages.value.filter((a) => a.url !== asset.url);
    for (const m of motifs.value) {
      if (m.group_image_url === asset.url) {
        m.group_image_url = '';
      }
      for (const n of m.notes) {
        if (n.image_url === asset.url) {
          n.image_url = '';
        }
      }
    }
  }

  return {
    getMotifsCached,
    ensureMotifLibraryLoaded,
    refreshMotifLibraryIfLoaded,
    prefetchProject,
    loadProject,
    selectPhrase,
    discardAndSelectPhrase,
    savePhraseTree,
    duplicatePhrase,
    enterEditMode,
    cancelEditMode,
    saveCurrentMotifs,
    updateProjectMeta,
    savePhraseNotationSettings,
    saveCurrentPhraseSettings,
    setInstrument,
    uploadProjectImageDataUrl,
    deleteProjectImage,
  };
}
