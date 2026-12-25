/**
 * 多声部叠加与播放调度领域切片：
 * 维护叠加轨增删/全选、静音/独奏/聚焦混音状态、播放会话代数防竞态，
 * 并暴露零 Vue 响应式的命令式节拍总线 `onPlaybackBeat` 驱动 60fps 画布与缩略图高亮。
 */
import { computed, markRaw, watch, type ComputedRef, type Ref } from 'vue';
import {
  computeTimeline,
  inferVoiceRoleFromMotifs,
  type Motif,
  type PhraseViewSettings,
  type Project,
  type VoiceRole,
} from '@music-analysis/shared';
import { audioEngine, type InstrumentId } from '../../audio/AudioEngine';
import { inferInstrumentFromTitle, OVERLAY_COLORS, type OverlayTrack } from './editorHelpers';

export type PlaybackBeatListener = (
  trackKey: string,
  primaryNoteId: string | null,
  simultaneousIds: string[],
) => void;

export interface OverlayPlaybackDeps {
  project: Ref<Project | null>;
  activePhraseId: Ref<string | null>;
  motifs: Ref<Motif[]>;
  isEditing: Ref<boolean>;
  isPlaying: Ref<boolean>;
  playStartNoteId: Ref<string | null>;
  activePlayNoteId: Ref<string | null>;
  autoFollowPaused: Ref<boolean>;
  scrollRequest: Ref<{ noteId: string; nonce: number } | null>;
  scrollToStartNonce: Ref<number>;
  primaryNoteId: ComputedRef<string | null>;
  timeline: ComputedRef<ReturnType<typeof computeTimeline>>;
  timeSigInfo: ComputedRef<{ beatsPerMeasure: number }>;
  metronome: Ref<boolean>;
  speed: Ref<number>;
  instrument: Ref<InstrumentId>;
  phraseSettingsMap: Ref<Record<string, PhraseViewSettings>>;
  overlayTracks: Ref<OverlayTrack[]>;
  mainTrackMuted: Ref<boolean>;
  focusedTrackId: Ref<string | null>;
  soloTrackId: Ref<string | null>;
  getMotifsCached: (phraseId: string) => Promise<Motif[]>;
  selectNote: (noteId: string | null, opts?: { shift?: boolean; audition?: boolean }) => void;
}

function resolveTrackColor(motifsList: Motif[], fallbackIndex: number): string {
  const firstColor = motifsList.find((m) => m.group_color)?.group_color;
  return firstColor || OVERLAY_COLORS[fallbackIndex % OVERLAY_COLORS.length];
}

export function useOverlayAndPlaybackSlice(deps: OverlayPlaybackDeps) {
  const {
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
    getMotifsCached,
    selectNote,
  } = deps;

  // 滚动跟随请求序号与播放会话代数（stop/重播时自增，使延迟 Tone.getDraw 回调自动失效）
  let scrollRequestNonce = 0;
  let playbackGeneration = 0;

  // 命令式零 Vue 响应式播放节拍总线（彻底消除 3 轨密集曲目 25Hz 的 Vue 视图重排）
  const playbackBeatListeners = new Set<PlaybackBeatListener>();
  const currentActiveNoteSets = new Map<string, string[]>();

  function emitPlaybackBeat(
    trackKey: string,
    primaryNoteIdVal: string | null,
    simultaneousIds?: string[],
  ) {
    const ids = simultaneousIds ?? (primaryNoteIdVal ? [primaryNoteIdVal] : []);
    if (ids.length > 0) {
      currentActiveNoteSets.set(trackKey, ids);
    } else {
      currentActiveNoteSets.delete(trackKey);
    }
    for (const fn of playbackBeatListeners) {
      fn(trackKey, primaryNoteIdVal, ids);
    }
  }

  function clearAllPlaybackBeats() {
    if (currentActiveNoteSets.size === 0) return;
    const keys = Array.from(currentActiveNoteSets.keys());
    currentActiveNoteSets.clear();
    for (const k of keys) {
      for (const fn of playbackBeatListeners) {
        fn(k, null, []);
      }
    }
  }

  function onPlaybackBeat(listener: PlaybackBeatListener): () => void {
    playbackBeatListeners.add(listener);
    return () => {
      playbackBeatListeners.delete(listener);
    };
  }

  function getActiveNoteSetsSnapshot(): ReadonlyMap<string, string[]> {
    return currentActiveNoteSets;
  }

  function toggleFocusTrack(trackId: string) {
    focusedTrackId.value = focusedTrackId.value === trackId ? null : trackId;
  }

  function toggleSoloTrack(trackId: string) {
    soloTrackId.value = soloTrackId.value === trackId ? null : trackId;
  }

  function isTrackDimmed(trackId: string): boolean {
    return focusedTrackId.value !== null && focusedTrackId.value !== trackId;
  }

  function isTrackEffectivelyMuted(trackId: string, ownMuted: boolean): boolean {
    if (soloTrackId.value !== null) {
      return soloTrackId.value !== trackId;
    }
    return ownMuted;
  }

  /** 构造传给 AudioEngine 的叠加轨调度配置（含代数与轨道存活双校验） */
  function buildExtraPlayTrack(t: OverlayTrack, bpm: number, expectedGen: number) {
    return {
      id: t.phraseId,
      notes: computeTimeline(t.motifs, bpm, speed.value).notes,
      instrument: t.instrument,
      isMuted: () => isTrackEffectivelyMuted(t.phraseId, Boolean(t.muted)),
      onActiveNoteChange: (noteId: string | null, simultaneousIds?: string[]) => {
        if (expectedGen !== playbackGeneration) return;
        if (!overlayTracks.value.some((tr) => tr.phraseId === t.phraseId)) return;
        emitPlaybackBeat(t.phraseId, noteId, simultaneousIds);
      },
    };
  }

  /** 切换单条叠加声部（支持播放中热插拔，带并发双击与切乐句守卫） */
  async function toggleOverlayPhrase(phraseId: string, title: string) {
    const expectedActiveId = activePhraseId.value;
    if (!expectedActiveId || phraseId === expectedActiveId) return;
    const existingIdx = overlayTracks.value.findIndex((t) => t.phraseId === phraseId);
    if (existingIdx !== -1) {
      overlayTracks.value.splice(existingIdx, 1);
      if (isPlaying.value) {
        audioEngine.detachExtraTrack(phraseId);
      }
      emitPlaybackBeat(phraseId, null, []);
      if (focusedTrackId.value === phraseId) focusedTrackId.value = null;
      if (soloTrackId.value === phraseId) soloTrackId.value = null;
      return;
    }
    const fetchedMotifs = await getMotifsCached(phraseId);
    // 若等待期间用户已切换当前乐句或并发双击已添加该声部，则直接中止防止重复或串轨
    if (
      activePhraseId.value !== expectedActiveId ||
      phraseId === activePhraseId.value ||
      overlayTracks.value.some((t) => t.phraseId === phraseId)
    ) {
      return;
    }
    const color = resolveTrackColor(fetchedMotifs, overlayTracks.value.length);
    const trackRole: VoiceRole =
      phraseSettingsMap.value[phraseId]?.voice_role ??
      inferVoiceRoleFromMotifs(fetchedMotifs, title);
    const trackInstrument =
      (phraseSettingsMap.value[phraseId]?.instrument as InstrumentId | undefined) ??
      inferInstrumentFromTitle(title, trackRole);
    void audioEngine.loadInstrument(trackInstrument);
    const newTrack: OverlayTrack = {
      phraseId,
      title,
      motifs: markRaw(fetchedMotifs),
      instrument: trackInstrument,
      voiceRole: trackRole,
      muted: false,
      color,
    };
    overlayTracks.value.push(newTrack);
    if (isPlaying.value) {
      audioEngine.attachExtraTrack(
        buildExtraPlayTrack(newTrack, project.value?.bpm ?? 120, playbackGeneration),
      );
    }
  }

  /** 一键全选或清空全部可叠加声部（播放中同步热插拔） */
  async function selectAllOverlayPhrases(candidates: Array<{ id: string; title: string }>) {
    const expectedActiveId = activePhraseId.value;
    if (!expectedActiveId) return;
    const missing = candidates.filter(
      (c) => c.id !== expectedActiveId && !overlayTracks.value.some((t) => t.phraseId === c.id),
    );
    if (missing.length === 0) {
      clearOverlayTracks();
      return;
    }
    const loaded = await Promise.all(
      missing.map(async (c, idx) => {
        const fetchedMotifs = await getMotifsCached(c.id);
        const color = resolveTrackColor(fetchedMotifs, overlayTracks.value.length + idx);
        const trackRole: VoiceRole =
          phraseSettingsMap.value[c.id]?.voice_role ??
          inferVoiceRoleFromMotifs(fetchedMotifs, c.title);
        const trackInstrument =
          (phraseSettingsMap.value[c.id]?.instrument as InstrumentId | undefined) ??
          inferInstrumentFromTitle(c.title, trackRole);
        void audioEngine.loadInstrument(trackInstrument);
        return {
          phraseId: c.id,
          title: c.title,
          motifs: markRaw(fetchedMotifs),
          instrument: trackInstrument,
          voiceRole: trackRole,
          muted: false,
          color,
        };
      }),
    );
    if (activePhraseId.value !== expectedActiveId) return;
    const bpm = project.value?.bpm ?? 120;
    for (const track of loaded) {
      if (
        track.phraseId !== activePhraseId.value &&
        !overlayTracks.value.some((t) => t.phraseId === track.phraseId)
      ) {
        overlayTracks.value.push(track);
        if (isPlaying.value) {
          audioEngine.attachExtraTrack(buildExtraPlayTrack(track, bpm, playbackGeneration));
        }
      }
    }
  }

  function removeOverlayTrack(phraseId: string) {
    overlayTracks.value = overlayTracks.value.filter((t) => t.phraseId !== phraseId);
    if (isPlaying.value) {
      audioEngine.detachExtraTrack(phraseId);
    }
    emitPlaybackBeat(phraseId, null, []);
    if (focusedTrackId.value === phraseId) focusedTrackId.value = null;
    if (soloTrackId.value === phraseId) soloTrackId.value = null;
  }

  /** 根据仍存在的乐句 ID 集合清理已删叠加轨，播放中同步热卸载音频与清空高亮 */
  function pruneOverlayTracks(remainingIds: Set<string>) {
    const removed = overlayTracks.value.filter((t) => !remainingIds.has(t.phraseId));
    if (removed.length === 0) return;
    if (isPlaying.value) {
      for (const t of removed) {
        audioEngine.detachExtraTrack(t.phraseId);
      }
    }
    for (const t of removed) {
      emitPlaybackBeat(t.phraseId, null, []);
    }
    overlayTracks.value = overlayTracks.value.filter((t) => remainingIds.has(t.phraseId));
    if (focusedTrackId.value && !remainingIds.has(focusedTrackId.value)) {
      focusedTrackId.value = null;
    }
    if (soloTrackId.value && !remainingIds.has(soloTrackId.value)) {
      soloTrackId.value = null;
    }
  }

  function clearOverlayTracks() {
    if (isPlaying.value) {
      for (const t of overlayTracks.value) {
        audioEngine.detachExtraTrack(t.phraseId);
      }
    }
    for (const t of overlayTracks.value) {
      emitPlaybackBeat(t.phraseId, null, []);
    }
    overlayTracks.value = [];
    mainTrackMuted.value = false;
    focusedTrackId.value = null;
    soloTrackId.value = null;
  }

  /** 从指定音符 ID 起播主轨与全部叠加轨（若为空则从头播放） */
  async function startPlaybackFrom(startId: string | null) {
    if (timeline.value.notes.length === 0 && overlayTracks.value.length === 0) return;
    const myGen = ++playbackGeneration;
    playStartNoteId.value = startId;
    isPlaying.value = true;
    const bpm = project.value?.bpm ?? 120;
    const extraTracks = overlayTracks.value.map((t) => buildExtraPlayTrack(t, bpm, myGen));

    await audioEngine.playTimeline(timeline.value.notes, {
      bpm,
      beatsPerMeasure: timeSigInfo.value.beatsPerMeasure,
      speed: speed.value,
      metronome: metronome.value,
      instrument: instrument.value,
      isMainMuted: () => isTrackEffectivelyMuted('main', Boolean(mainTrackMuted.value)),
      extraTracks,
      startFromNoteId: startId,
      onActiveNoteChange: (noteId, simultaneousIds) => {
        if (myGen !== playbackGeneration) return;
        activePlayNoteId.value = noteId;
        emitPlaybackBeat('main', noteId, simultaneousIds);
      },
      onFinish: () => {
        if (myGen !== playbackGeneration) return;
        isPlaying.value = false;
        activePlayNoteId.value = null;
        clearAllPlaybackBeats();
      },
    });
  }

  /** 立即停止播放、递增会话代数并广播清空全部轨道高亮 */
  function stopPlayback() {
    playbackGeneration += 1;
    audioEngine.stop();
    isPlaying.value = false;
    activePlayNoteId.value = null;
    clearAllPlaybackBeats();
  }

  function requestScrollToNote(noteId: string) {
    scrollRequestNonce += 1;
    scrollRequest.value = { noteId, nonce: scrollRequestNonce };
  }

  function requestScrollToStart() {
    autoFollowPaused.value = false;
    scrollToStartNonce.value += 1;
  }

  function resumeAutoFollow() {
    autoFollowPaused.value = false;
    if (activePlayNoteId.value) {
      requestScrollToNote(activePlayNoteId.value);
    }
  }

  async function togglePlayback(fromSelected = false) {
    if (isPlaying.value) {
      stopPlayback();
      return;
    }
    await startPlaybackFrom(fromSelected ? primaryNoteId.value : null);
  }

  async function playForRecording(mode: 'beginning' | 'selection' = 'beginning') {
    stopPlayback();
    if (mode === 'beginning') {
      selectNote(null);
      requestScrollToStart();
      await startPlaybackFrom(null);
      return;
    }
    await startPlaybackFrom(primaryNoteId.value);
  }

  async function replayPlayback() {
    const startId = playStartNoteId.value;
    stopPlayback();
    await startPlaybackFrom(startId);
  }

  function playFromBeginning() {
    selectNote(null);
    if (isPlaying.value) {
      stopPlayback();
    }
    void startPlaybackFrom(null);
  }

  watch(metronome, (val) => {
    audioEngine.setMetronomeEnabled(val);
  });

  function reschedulePlaybackIfPlaying() {
    if (!isPlaying.value) return;
    const resumeFromId = activePlayNoteId.value ?? playStartNoteId.value;
    audioEngine.stop();
    void startPlaybackFrom(resumeFromId);
  }

  watch(speed, () => {
    reschedulePlaybackIfPlaying();
  });

  const visiblePlayNoteIds = computed(() =>
    motifs.value.flatMap((m) =>
      (isEditing.value ? m.notes : m.notes.filter((n) => !n.is_rest && !n.is_sustain)).map(
        (n) => n.id,
      ),
    ),
  );

  const visiblePlayNoteIndexMap = computed(() => {
    const map = new Map<string, number>();
    const ids = visiblePlayNoteIds.value;
    for (let i = 0; i < ids.length; i++) {
      map.set(ids[i], i);
    }
    return map;
  });

  const timelineNoteIndexMap = computed(() => {
    const map = new Map<string, number>();
    const list = timeline.value.notes;
    for (let i = 0; i < list.length; i++) {
      map.set(list[i].noteId, i);
    }
    return map;
  });

  const noteColorMap = computed(() => {
    const map = new Map<string, string>();
    for (const m of motifs.value) {
      const motifColor = m.group_color || '#3b82f6';
      for (const n of m.notes) {
        map.set(n.id, n.color || motifColor);
      }
    }
    return map;
  });

  const hasPlayableNotes = computed(() =>
    timeline.value.notes.some((n) => !n.isSustain && Boolean(n.pitch || n.drumPart)),
  );

  const playProgressText = computed(() => {
    const ids = visiblePlayNoteIds.value;
    const total = ids.length;
    if (!isPlaying.value || total === 0) return '';

    const activeId = activePlayNoteId.value;
    if (!activeId) return `1 / ${total}`;

    const indexMap = visiblePlayNoteIndexMap.value;
    const directIdx = indexMap.get(activeId);
    if (directIdx !== undefined) {
      return `${directIdx + 1} / ${total}`;
    }

    const tlNotes = timeline.value.notes;
    const tlIdx = timelineNoteIndexMap.value.get(activeId) ?? -1;
    for (let i = tlIdx - 1; i >= 0; i--) {
      const mapped = indexMap.get(tlNotes[i].noteId);
      if (mapped !== undefined) {
        return `${mapped + 1} / ${total}`;
      }
    }
    return `1 / ${total}`;
  });

  const playProgressMaxText = computed(() => {
    const total = visiblePlayNoteIds.value.length;
    return total > 0 ? `${total} / ${total}` : '';
  });

  const replayTooltip = computed(() => {
    if (!playStartNoteId.value) return '从头重新播放';
    const idx = visiblePlayNoteIndexMap.value.get(playStartNoteId.value);
    return idx !== undefined ? `从第 ${idx + 1} 音重新播放` : '从头重新播放';
  });

  /** 跳转至指定音符并立即开始播放（同步触发画布滚动定位） */
  async function seekAndPlay(noteId: string | null) {
    if (!hasPlayableNotes.value && overlayTracks.value.length === 0) return;
    if (noteId) {
      requestScrollToNote(noteId);
    }
    if (isPlaying.value) {
      stopPlayback();
    }
    await startPlaybackFrom(noteId);
  }

  return {
    onPlaybackBeat,
    getActiveNoteSetsSnapshot,
    toggleFocusTrack,
    toggleSoloTrack,
    isTrackDimmed,
    toggleOverlayPhrase,
    selectAllOverlayPhrases,
    removeOverlayTrack,
    pruneOverlayTracks,
    clearOverlayTracks,
    togglePlayback,
    playForRecording,
    replayPlayback,
    playFromBeginning,
    stopPlayback,
    reschedulePlaybackIfPlaying,
    requestScrollToNote,
    requestScrollToStart,
    resumeAutoFollow,
    seekAndPlay,
    visiblePlayNoteIds,
    visiblePlayNoteIndexMap,
    noteColorMap,
    hasPlayableNotes,
    playProgressText,
    playProgressMaxText,
    replayTooltip,
  };
}
