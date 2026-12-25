import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { isReactive, markRaw, nextTick } from 'vue';
import type { Motif, Project } from '@music-analysis/shared';

const savePhraseSettingsMock = vi.fn(async (_phraseId: string, patch: Record<string, unknown>) => patch);

vi.mock('../audio/AudioEngine', () => ({
  audioEngine: {
    stop: vi.fn(),
    play: vi.fn(),
    auditionNote: vi.fn(),
    playNote: vi.fn(),
    playChord: vi.fn(),
    playTimeline: vi.fn(),
    playMultiTimeline: vi.fn(),
    attachExtraTrack: vi.fn(),
    detachExtraTrack: vi.fn(),
    loadInstrument: vi.fn(async () => null),
    ensureInstrumentsLoaded: vi.fn(async () => undefined),
    preloadInstrument: vi.fn(),
    setInstrument: vi.fn(),
    setSpeed: vi.fn(),
    setMetronome: vi.fn(),
    getCurrentTimeSec: vi.fn(() => 0),
    getAudioLevel: vi.fn(() => ({ rms: 0, low: 0, mid: 0, high: 0 })),
  },
}));

vi.mock('../api/editorApi', () => ({
  editorApi: {
    getWorkspace: vi.fn(),
    getMotifs: vi.fn(async () => []),
    saveMotifs: vi.fn(async (_id: string, motifs: Motif[]) => motifs),
    savePhraseTree: vi.fn(async (_id: string, tree: unknown[]) => tree),
    getMotifLibrary: vi.fn(async () => []),
    updatePhraseSettings: (...args: [string, Record<string, unknown>]) =>
      savePhraseSettingsMock(...args),
    uploadProjectImage: vi.fn(),
    deleteProjectImage: vi.fn(),
  },
}));

vi.mock('@/api/projects', () => ({
  projectsApi: {
    update: vi.fn(async (_id: string, data: Record<string, unknown>) => data),
  },
}));

import { projectsApi } from '@/api/projects';
import { editorApi } from '../api/editorApi';
import { audioEngine } from '../audio/AudioEngine';
import { useEditorStore } from './editorStore';
import { inferInstrumentFromTitle } from './slices/editorHelpers';

function makeProject(): Project {
  return {
    id: 'proj-test',
    name: 'Test Song',
    author: 'Tester',
    bpm: 120,
    time_signature: '4/4',
    key_signature: 'C',
    canvas_bg: '#ffffff',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function makeMotifs(): Motif[] {
  return [
    {
      id: 'm1',
      name: 'Motif 1',
      group_name: 'A',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        {
          id: 'n1',
          melody: 1,
          duration: 4,
          octave: 'default',
          accidental: 'default',
          is_rest: false,
          is_dotted: false,
          is_triplet: false,
          is_sustain: false,
          height: 8,
          lyric: '春',
          color: '',
        },
      ],
    },
  ];
}

describe('editorStore core state & regression guards', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    savePhraseSettingsMock.mockClear();
  });

  it('batches rapid drag height mutations into a single undo step and resumes cleanly on cancel', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.activePhraseId = 'phr-a';
    store.motifs = makeMotifs();
    await nextTick();
    store.enterEditMode();
    await nextTick();

    // 拖拽手势：暂停历史记录 -> 连续多次修改 -> 抬手一次性提交
    store.beginHistoryBatch();
    store.motifs[0].notes[0].height = 10;
    store.motifs[0].notes[0].height = 12;
    store.motifs[0].notes[0].height = 15;
    store.endHistoryBatch(true);
    await nextTick();

    expect(store.motifs[0].notes[0].height).toBe(15);
    expect(store.canUndo).toBe(true);

    // 单次撤销应直接回到 8（而非中间态 12 或 10）
    store.undo();
    await nextTick();
    expect(store.motifs[0].notes[0].height).toBe(8);

    // 取消批处理（changed = false）后，后续编辑应恢复正常历史记录
    store.beginHistoryBatch();
    store.endHistoryBatch(false);
    store.motifs[0].notes[0].height = 11;
    await nextTick();
    expect(store.canUndo).toBe(true);
    store.undo();
    await nextTick();
    expect(store.motifs[0].notes[0].height).toBe(8);
  });

  it('rolls back motif mutations and clears dirty state on cancelEditMode', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.activePhraseId = 'phr-a';
    store.phraseTree = [{ id: 'phr-a', title: '主旋律', is_category: false, children: [] }];
    store.motifs = makeMotifs();
    await nextTick();

    store.enterEditMode();
    expect(store.isEditing).toBe(true);

    store.motifs[0].notes[0].lyric = '改掉的歌词';
    store.motifs[0].notes[0].height = 20;
    await nextTick();
    expect(store.dirty).toBe(true);

    store.cancelEditMode();
    await nextTick();

    expect(store.isEditing).toBe(false);
    expect(store.dirty).toBe(false);
    expect(store.motifs[0].notes[0].lyric).toBe('春');
    expect(store.motifs[0].notes[0].height).toBe(8);
  });

  it('aborts stale debounced saveCurrentPhraseSettings when activePhraseId has changed', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.activePhraseId = 'phr-b';

    // 原本为 phr-a 排期的过期定时器在用户切到 phr-b 后才触发
    await store.saveCurrentPhraseSettings('phr-a');
    expect(savePhraseSettingsMock).not.toHaveBeenCalled();

    // 乐句 ID 匹配时正常持久化
    await store.saveCurrentPhraseSettings('phr-b');
    expect(savePhraseSettingsMock).toHaveBeenCalledTimes(1);
    expect(savePhraseSettingsMock.mock.calls[0][0]).toBe('phr-b');
  });

  it('keeps user on newly selected phrase when cancelling edit mode after save-and-switch', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.phraseTree = [
      { id: 'phr-a', title: '乐句 A', is_category: false, children: [] },
      { id: 'phr-b', title: '乐句 B', is_category: false, children: [] },
    ];
    store.activePhraseId = 'phr-a';
    store.motifs = makeMotifs();
    await nextTick();

    store.enterEditMode();
    await store.saveCurrentMotifs({ exitEditMode: false });
    await store.selectPhrase('phr-b');
    expect(store.activePhraseId).toBe('phr-b');
    expect(store.isEditing).toBe(true);

    // 在 phr-b 取消编辑模式时绝不能跳回 phr-a
    store.cancelEditMode();
    await nextTick();
    expect(store.isEditing).toBe(false);
    expect(store.activePhraseId).toBe('phr-b');
  });

  it('navigates across motif boundaries with selectAdjacentNote and repacks MIDI timings on duplicate', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.activePhraseId = 'phr-a';
    store.motifs = [
      {
        id: 'm1',
        name: 'M1',
        group_name: '',
        group_height: 0,
        group_color: '#3b82f6',
        notes: [
          {
            id: 'n1',
            melody: 1,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 8,
            lyric: '',
            color: '',
            midi: 60,
            start_sec: 0,
            end_sec: 0.5,
          },
        ],
      },
      {
        id: 'm2',
        name: 'M2',
        group_name: '',
        group_height: 0,
        group_color: '#10b981',
        notes: [
          {
            id: 'n2',
            melody: 3,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 10,
            lyric: '',
            color: '',
            midi: 64,
            start_sec: 0.5,
            end_sec: 1.0,
          },
        ],
      },
    ];
    await nextTick();
    store.selectNote('n1');
    store.selectAdjacentNote(1);
    expect(store.primaryNoteId).toBe('n2');
    store.selectAdjacentNote(-1);
    expect(store.primaryNoteId).toBe('n1');

    // 复制 MIDI 动机时应顺延时间戳，而非在 0..0.5s 处重叠
    store.duplicateMotif('m1', 'm1');
    expect(store.motifs).toHaveLength(3);
    expect(store.motifs[0].notes[0].start_sec).toBeCloseTo(0, 3);
    expect(store.motifs[1].notes[0].start_sec).toBeCloseTo(0.5, 3);
    expect(store.motifs[2].notes[0].start_sec).toBeCloseTo(1.0, 3);
  });

  it('registers and unsubscribes imperative onPlaybackBeat listeners without leaks', () => {
    const store = useEditorStore();
    const events: Array<{ key: string; primary: string | null }> = [];
    const unsubscribe = store.onPlaybackBeat((key, primary) => {
      events.push({ key, primary });
    });

    expect(store.getActiveNoteSetsSnapshot().size).toBe(0);
    unsubscribe();
    expect(events).toEqual([]);
  });

  it('resolves nested activePhraseTitle and ignores stale overlay playback callbacks after stop', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.phraseTree = [
      {
        id: 'cat-1',
        title: '副歌',
        is_category: true,
        children: [
          { id: 'phr-main', title: '主唱旋律', is_category: false, children: [] },
          { id: 'phr-ov', title: '钢琴伴奏', is_category: false, children: [] },
        ],
      },
    ];
    store.activePhraseId = 'phr-main';
    expect(store.activePhraseTitle).toBe('主唱旋律');

    store.motifs = makeMotifs();
    store.overlayTracks = [
      {
        phraseId: 'phr-ov',
        title: '钢琴伴奏',
        motifs: makeMotifs(),
        instrument: 'grand_piano',
        voiceRole: 'melody',
        muted: false,
        color: '#f59e0b',
      },
    ];

    let capturedOverlayCb: ((noteId: string | null, simultaneousIds?: string[]) => void) | undefined;
    vi.mocked(audioEngine.playTimeline).mockImplementationOnce(async (_notes, opts) => {
      capturedOverlayCb = opts.extraTracks?.[0]?.onActiveNoteChange;
    });

    const received: Array<{ key: string; primary: string | null }> = [];
    const unsub = store.onPlaybackBeat((key, primary) => {
      received.push({ key, primary });
    });

    await store.togglePlayback(false);
    expect(capturedOverlayCb).toBeDefined();

    // 活跃播放会话应正常接收叠加音轨节拍
    capturedOverlayCb?.('n1', ['n1']);
    expect(store.getActiveNoteSetsSnapshot().get('phr-ov')).toEqual(['n1']);

    // 调用 stopPlayback() 后，队列中残留的旧 Tone.getDraw 回调必须被忽略
    store.stopPlayback();
    expect(store.getActiveNoteSetsSnapshot().size).toBe(0);
    received.length = 0;

    capturedOverlayCb?.('n1', ['n1']);
    expect(store.getActiveNoteSetsSnapshot().size).toBe(0);
    expect(received).toEqual([]);
    unsub();
  });

  it('guards toggleOverlayPhrase against concurrent double-clicks and phrase switching', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.activePhraseId = 'phr-main';

    const resolvers: Array<(val: Motif[]) => void> = [];
    vi.mocked(editorApi.getMotifs).mockImplementation(
      () =>
        new Promise<Motif[]>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    // 并发双击同一叠加乐句时最多只允许添加 1 条音轨
    const p1 = store.toggleOverlayPhrase('phr-ov', '钢琴');
    const p2 = store.toggleOverlayPhrase('phr-ov', '钢琴');
    for (const r of resolvers) r(makeMotifs());
    await Promise.all([p1, p2]);
    expect(store.overlayTracks).toHaveLength(1);
    expect(store.overlayTracks[0].phraseId).toBe('phr-ov');

    // 叠加乐句请求在途时切换当前乐句应干净中止请求
    let resolveStale!: (val: Motif[]) => void;
    vi.mocked(editorApi.getMotifs).mockImplementationOnce(
      () =>
        new Promise<Motif[]>((resolve) => {
          resolveStale = resolve;
        }),
    );
    const pendingOverlay = store.toggleOverlayPhrase('phr-drums', '鼓组');
    store.activePhraseId = 'phr-other';
    store.overlayTracks = [];
    resolveStale(makeMotifs());
    await pendingOverlay;
    expect(store.overlayTracks).toHaveLength(0);
  });

  it('scales active and overlay MIDI fact-layer timestamps when updateProjectMeta changes BPM', async () => {
    const store = useEditorStore();
    store.project = { ...makeProject(), bpm: 120 };
    store.phraseTree = [
      { id: 'phr-main', title: '主旋律', is_category: false, children: [] },
      { id: 'phr-ov', title: '伴奏', is_category: false, children: [] },
    ];
    store.activePhraseId = 'phr-main';
    const makeMidiMotifs = (): Motif[] => [
      {
        id: 'm1',
        name: 'M1',
        group_name: '',
        group_height: 0,
        group_color: '#3b82f6',
        notes: [
          {
            id: 'n1',
            melody: 1,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 7,
            lyric: '',
            color: '',
            midi: 60,
            start_sec: 0,
            end_sec: 0.5,
          },
        ],
      },
    ];
    store.motifs = makeMidiMotifs();
    store.overlayTracks = [
      {
        phraseId: 'phr-ov',
        title: '伴奏',
        motifs: makeMidiMotifs(),
        instrument: 'grand_piano',
        voiceRole: 'melody',
        muted: false,
      },
    ];
    vi.mocked(projectsApi.update).mockResolvedValueOnce({ ...makeProject(), bpm: 60 });

    await store.updateProjectMeta({ bpm: 60 });
    expect(store.project?.bpm).toBe(60);
    expect(store.motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
    expect(store.overlayTracks[0].motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
    expect(store.timeline.totalSec).toBeCloseTo(1.0, 3);
    expect(store.timeline.totalBeats).toBeCloseTo(1.0, 3);
  });

  it('persists phrase tree changes immediately without marking canvas dirty and prevents resurrection on cancelEditMode', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.phraseTree = [
      { id: 'phr-a', title: '乐句 A', is_category: false, children: [] },
      { id: 'phr-b', title: '乐句 B', is_category: false, children: [] },
    ];
    store.activePhraseId = 'phr-a';
    store.motifs = makeMotifs();
    await nextTick();

    store.enterEditMode();
    expect(store.isEditing).toBe(true);
    expect(store.dirty).toBe(false);

    vi.mocked(editorApi.savePhraseTree).mockClear();
    const afterDelete = [{ id: 'phr-b', title: '乐句 B', is_category: false, children: [] }];
    await store.savePhraseTree(afterDelete);

    expect(editorApi.savePhraseTree).toHaveBeenCalledTimes(1);
    expect(editorApi.savePhraseTree).toHaveBeenCalledWith('proj-test', afterDelete);
    expect(store.dirty).toBe(false);

    // 取消编辑不应把已删除的乐句 A 复活
    store.cancelEditMode();
    await nextTick();
    expect(store.phraseTree).toEqual(afterDelete);
  });

  it('clears active phrase cleanly on deleting last phrase without triggering dirty state', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.phraseTree = [{ id: 'phr-only', title: '唯一乐句', is_category: false, children: [] }];
    store.activePhraseId = 'phr-only';
    store.motifs = makeMotifs();
    await nextTick();

    store.enterEditMode();
    await store.savePhraseTree([]);
    store.clearActivePhrase();
    await nextTick();

    expect(store.activePhraseId).toBeNull();
    expect(store.motifs).toEqual([]);
    expect(store.dirty).toBe(false);
    expect(store.isEditing).toBe(true);
  });

  it('defaults untagged phrases to grand_piano while preserving explicit instrument keywords', () => {
    expect(inferInstrumentFromTitle('')).toBe('grand_piano');
    expect(inferInstrumentFromTitle('M36')).toBe('grand_piano');
    expect(inferInstrumentFromTitle('主旋律')).toBe('grand_piano');
    expect(inferInstrumentFromTitle('电钢琴铺底')).toBe('electric_piano_1');
    expect(inferInstrumentFromTitle('Bass Line')).toBe('electric_bass_finger');
    expect(inferInstrumentFromTitle('架子鼓')).toBe('drum_kit');
    expect(inferInstrumentFromTitle('未知轨道', 'drums')).toBe('drum_kit');
  });

  it('keeps undo/redo history aligned and overlay motifs raw after BPM change in edit mode', async () => {
    const store = useEditorStore();
    store.project = { ...makeProject(), bpm: 120 };
    store.activePhraseId = 'phr-a';
    const makeTimed = (): Motif[] => [
      {
        id: 'm1',
        name: 'M1',
        group_name: '',
        group_height: 0,
        group_color: '#3b82f6',
        notes: [
          {
            id: 'n1',
            melody: 1,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 7,
            lyric: '',
            color: '',
            midi: 60,
            start_sec: 0,
            end_sec: 0.5,
          },
        ],
      },
    ];
    store.motifs = makeTimed();
    store.overlayTracks = [
      {
        phraseId: 'phr-ov',
        title: '副声部',
        motifs: markRaw(makeTimed()),
        instrument: 'grand_piano',
        voiceRole: 'melody',
        muted: false,
        color: '#10b981',
      },
    ];
    await nextTick();

    store.enterEditMode();
    store.motifs[0].notes[0].height = 12;
    await nextTick();
    expect(store.canUndo).toBe(true);

    vi.mocked(projectsApi.update).mockResolvedValueOnce({ ...makeProject(), bpm: 60 });
    await store.updateProjectMeta({ bpm: 60 });
    await nextTick();

    expect(store.motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
    expect(store.overlayTracks[0].motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
    // 叠加轨缩放后仍保持 markRaw 非响应式代理
    expect(isReactive(store.overlayTracks[0].motifs)).toBe(false);

    // 一次撤销应直接恢复音高 7，同时保留新 BPM 60 的 1.0s 秒数（未产生多余 BPM 撤销记录）
    store.undo();
    await nextTick();
    expect(store.motifs[0].notes[0].height).toBe(7);
    expect(store.motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
  });

  it('detaches overlay audio track when a playing overlay phrase is deleted', async () => {
    const store = useEditorStore();
    store.project = makeProject();
    store.phraseTree = [
      { id: 'phr-main', title: '主轨', is_category: false, children: [] },
      { id: 'phr-ov', title: '副轨', is_category: false, children: [] },
    ];
    store.activePhraseId = 'phr-main';
    store.motifs = makeMotifs();
    store.overlayTracks = [
      {
        phraseId: 'phr-ov',
        title: '副轨',
        motifs: markRaw(makeMotifs()),
        instrument: 'grand_piano',
        voiceRole: 'melody',
        muted: false,
        color: '#f59e0b',
      },
    ];
    store.isPlaying = true;
    vi.mocked(audioEngine.detachExtraTrack).mockClear();

    await store.savePhraseTree([{ id: 'phr-main', title: '主轨', is_category: false, children: [] }]);

    expect(store.overlayTracks).toHaveLength(0);
    expect(audioEngine.detachExtraTrack).toHaveBeenCalledTimes(1);
    expect(audioEngine.detachExtraTrack).toHaveBeenCalledWith('phr-ov');
  });
});
