/**
 * MIDI 双向编解码与智能分析模块：
 * - 解析多轨 .mid 文件信息、BPM/拍号与通道鼓轨识别
 * - 基于 Krumhansl-Schmuckler 轮廓权重自动判调
 * - 支持首调（1=X）/ 固定调（1=C）显示音高与精确八度点数换算
 * - 将复音鼓轨或旋律轨（主旋律高音优先）转换为 Motive/Note 乐句结构
 * - 将乐句动机重新导出为 DAW 可读的标准 .mid 文件
 */
import * as toneMidiPkg from '@tonejs/midi';
import type { DrumPart, Motif, Note, NoteDuration, VoiceRole } from '../schemas/music.js';
import { computeTimeline } from './theory.js';
import { DEFAULT_DRUM_BASE_COLOR, DRUM_PART_META, mapMidiToDrumHit } from './drums.js';
import { MAJOR_KEY_OPTIONS } from '../constants.js';

const Midi =
  (toneMidiPkg as unknown as { Midi?: typeof toneMidiPkg.Midi; default?: { Midi: typeof toneMidiPkg.Midi } }).Midi ??
  (toneMidiPkg as unknown as { default: { Midi: typeof toneMidiPkg.Midi } }).default.Midi;

const MIDI_PC_TO_FIXED_DO: ReadonlyArray<{ melody: number; accidental: Note['accidental'] }> = [
  { melody: 1, accidental: 'default' }, // C
  { melody: 1, accidental: 'sharp' },   // C#
  { melody: 2, accidental: 'default' }, // D
  { melody: 2, accidental: 'sharp' },   // D#
  { melody: 3, accidental: 'default' }, // E
  { melody: 4, accidental: 'default' }, // F
  { melody: 4, accidental: 'sharp' },   // F#
  { melody: 5, accidental: 'default' }, // G
  { melody: 5, accidental: 'sharp' },   // G#
  { melody: 6, accidental: 'default' }, // A
  { melody: 6, accidental: 'sharp' },   // A#
  { melody: 7, accidental: 'default' }, // B
];

const KEY_NAME_TO_PC: Record<string, number> = Object.fromEntries(
  MAJOR_KEY_OPTIONS.map((k) => [k.value, k.pc]),
);

// Krumhansl-Schmuckler 大调音级轮廓权重（相对主音 0..11 半音），用于自动判调
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88] as const;

/** 使用皮尔逊相关系数匹配 12 个大调轮廓权重，从 MIDI 音高集合自动推断最可能的主调 */
export function detectMajorKeyFromMidis(midis: number[]): string {
  if (midis.length === 0) return 'C';
  const hist = new Array<number>(12).fill(0);
  for (const m of midis) {
    if (Number.isFinite(m)) {
      hist[((Math.round(m) % 12) + 12) % 12] += 1;
    }
  }
  const meanHist = hist.reduce((a, b) => a + b, 0) / 12;
  const meanProf = MAJOR_PROFILE.reduce((a, b) => a + b, 0) / 12;

  let bestKey = 'C';
  let bestScore = -Infinity;
  for (const candidate of MAJOR_KEY_OPTIONS) {
    let num = 0;
    let denH = 0;
    let denP = 0;
    for (let i = 0; i < 12; i++) {
      const h = hist[(candidate.pc + i) % 12] - meanHist;
      const p = MAJOR_PROFILE[i] - meanProf;
      num += h * p;
      denH += h * h;
      denP += p * p;
    }
    const denom = Math.sqrt(denH * denP);
    const score = denom > 0 ? num / denom : 0;
    if (score > bestScore) {
      bestScore = score;
      bestKey = candidate.value;
    }
  }
  return bestKey;
}

/** 简谱展示用音高解析结果（用于画布渲染，不改动底层事实数据） */
export interface DisplayPitchInfo {
  label: string;
  octave: Note['octave'];
  /** 简谱精确带符号八度点数：-3..+3（0=中音，-1=下1点，+1=上1点，以此类推） */
  octaveOffset: number;
  melody: number;
  accidental: Note['accidental'];
}

const MAJOR_DEGREE_SEMITONES = [0, 0, 2, 4, 5, 7, 9, 11] as const;

/** 根据当前简谱记谱模式（固定调/首调）与主音，将简谱音级反算为绝对 MIDI 键号 */
export function notationPitchToMidi(
  melody: number,
  octave: Note['octave'] | number,
  accidental: Note['accidental'],
  notationMode: 'fixed' | 'movable' = 'fixed',
  keySignature = 'C',
): number {
  const deg = Math.max(1, Math.min(7, Math.round(melody) || 1));
  const degreeOffset = MAJOR_DEGREE_SEMITONES[deg];
  const accOffset = accidental === 'sharp' ? 1 : accidental === 'flat' ? -1 : 0;
  const octNum =
    typeof octave === 'number'
      ? Math.max(-3, Math.min(3, Math.round(octave)))
      : octave === 'low'
        ? -1
        : octave === 'high'
          ? 1
          : 0;
  const octOffset = octNum * 12;
  let baseTonicMidi = 60;
  if (notationMode === 'movable') {
    const tonicPc = KEY_NAME_TO_PC[keySignature] ?? 0;
    const offset = ((tonicPc + 6) % 12) - 6;
    baseTonicMidi = 60 + offset;
  }
  return Math.max(0, Math.min(127, baseTonicMidi + degreeOffset + accOffset + octOffset));
}

/**
 * 计算音符在画布上的展示标签与精确八度点数：
 * - 鼓组音符直接返回拟声词（咚/哒/次/哐/通）
 * - 存在事实层 midi 时严格按当前首调/固定调模式动态派生，零数据破坏
 */
export function getNoteDisplayPitch(
  note: Pick<Note, 'melody' | 'octave' | 'accidental' | 'is_rest' | 'midi' | 'drum_part'>,
  notationMode: 'fixed' | 'movable' = 'fixed',
  keySignature = 'C',
): DisplayPitchInfo {
  if (note.drum_part) {
    const meta = DRUM_PART_META[note.drum_part];
    return {
      label: meta?.label ?? '咚',
      octave: 'default',
      octaveOffset: 0,
      melody: 0,
      accidental: 'default',
    };
  }
  if (note.is_rest || note.melody === 0) {
    return { label: '0', octave: 'default', octaveOffset: 0, melody: 0, accidental: 'default' };
  }
  if (typeof note.midi === 'number' && Number.isFinite(note.midi)) {
    const rounded = Math.round(note.midi);
    if (notationMode === 'movable') {
      const tonicPc = KEY_NAME_TO_PC[keySignature] ?? 0;
      const rel = (((rounded - tonicPc) % 12) + 12) % 12;
      const entry = MIDI_PC_TO_FIXED_DO[rel];
      // 将首调中音 "1" 锚定在最接近中央 C（C4=60）的主音八度（如 B3=59, C4=60, D4=62, G3=55）
      const offset = ((tonicPc + 6) % 12) - 6;
      const baseTonicMidi = 60 + offset;
      const rawOctDiff = Math.floor((rounded - baseTonicMidi) / 12);
      const octaveOffset = Math.max(-3, Math.min(3, rawOctDiff));
      const octave: Note['octave'] =
        octaveOffset < 0 ? 'low' : octaveOffset > 0 ? 'high' : 'default';
      const acc = entry.accidental === 'sharp' ? '#' : entry.accidental === 'flat' ? 'b' : '';
      return {
        label: `${acc}${entry.melody}`,
        octave,
        octaveOffset,
        melody: entry.melody,
        accidental: entry.accidental,
      };
    }
    // 固定调模式：相对中央 C 八度（MIDI 60..71 为 0 点）精确计算上下八度点数
    const entry = MIDI_PC_TO_FIXED_DO[((rounded % 12) + 12) % 12];
    const rawOctDiff = Math.floor(rounded / 12) - 5; // MIDI 60..71 对应八度差 5 - 5 = 0（中央八度 C4..B4）
    const octaveOffset = Math.max(-3, Math.min(3, rawOctDiff));
    const octave: Note['octave'] =
      octaveOffset < 0 ? 'low' : octaveOffset > 0 ? 'high' : 'default';
    const acc = entry.accidental === 'sharp' ? '#' : entry.accidental === 'flat' ? 'b' : '';
    return {
      label: `${acc}${entry.melody}`,
      octave,
      octaveOffset,
      melody: entry.melody,
      accidental: entry.accidental,
    };
  }
  const acc = note.accidental === 'sharp' ? '#' : note.accidental === 'flat' ? 'b' : '';
  const octaveOffset = note.octave === 'low' ? -1 : note.octave === 'high' ? 1 : 0;
  return {
    label: `${acc}${note.melody}`,
    octave: note.octave,
    octaveOffset,
    melody: note.melody,
    accidental: note.accidental,
  };
}

const MOTIF_PALETTE = ['#3b82f6', '#10b981', '#8b5cf6', '#06b6d4', '#f59e0b', '#ef4444'] as const;

const DURATION_CANDIDATES: ReadonlyArray<{ beats: number; duration: NoteDuration; dotted: boolean }> = [
  { beats: 4, duration: 1, dotted: false },
  { beats: 3, duration: 2, dotted: true },
  { beats: 2, duration: 2, dotted: false },
  { beats: 1.5, duration: 4, dotted: true },
  { beats: 1, duration: 4, dotted: false },
  { beats: 0.75, duration: 8, dotted: true },
  { beats: 0.5, duration: 8, dotted: false },
  { beats: 0.375, duration: 16, dotted: true },
  { beats: 0.25, duration: 16, dotted: false },
];

/** 单条 MIDI 轨道摘要信息（供导入弹窗展示与角色推荐） */
export interface MidiTrackSummary {
  index: number;
  name: string;
  instrument: string;
  channel: number;
  noteCount: number;
  pitchMin: number;
  pitchMax: number;
  detectedKey: string;
  suggestedRole: VoiceRole;
}

/** MIDI 文件体检选项（支持在文件缺失速度/拍号轨时按指定值回退换算） */
export interface MidiInspectOptions {
  /** 当 MIDI 文件本身未包含速度轨时，回退使用的 BPM（如当前项目 BPM） */
  fallbackBpm?: number;
  /** 当 MIDI 文件本身未包含拍号轨时，回退使用的拍号（如当前项目拍号） */
  fallbackTimeSignature?: string;
}

/** MIDI 文件整体体检结果（曲速、拍号、时长、推荐调号及有效轨道清单） */
export interface MidiInspection {
  name: string;
  bpm: number;
  timeSignature: string;
  /** 文件本身是否内嵌了速度轨（Tempo 事件） */
  hasEmbeddedTempo: boolean;
  /** 文件本身是否内嵌了拍号轨（TimeSignature 事件） */
  hasEmbeddedTimeSignature: boolean;
  durationSec: number;
  detectedKey: string;
  tracks: MidiTrackSummary[];
}

/** MIDI 轨道转乐句动机时的裁剪与切分参数 */
export interface MidiConvertOptions {
  phraseName?: string;
  maxNotes?: number;
  barsPerMotif?: number;
  includeRests?: boolean;
  startSec?: number;
  endSec?: number;
  voiceRole?: VoiceRole;
  /** 当 MIDI 文件本身未包含速度轨时，回退使用的 BPM（如当前项目 BPM） */
  fallbackBpm?: number;
  /** 当 MIDI 文件本身未包含拍号轨时，回退使用的拍号（如当前项目拍号） */
  fallbackTimeSignature?: string;
}

/** MIDI 转换输出结果（含超上限截断提示信息） */
export interface MidiConvertResult {
  bpm: number;
  timeSignature: string;
  /** 文件本身是否内嵌了速度轨（Tempo 事件） */
  hasEmbeddedTempo: boolean;
  /** 文件本身是否内嵌了拍号轨（TimeSignature 事件） */
  hasEmbeddedTimeSignature: boolean;
  noteCount: number;
  importedSoundNoteCount: number;
  truncated: boolean;
  truncatedAtSec: number | null;
  motifs: Motif[];
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function quantizeBeats(beats: number): { duration: NoteDuration; isDotted: boolean } {
  const safe = Math.max(0.2, beats);
  const logSafe = Math.log2(safe);
  let best = DURATION_CANDIDATES[4];
  let bestErr = Infinity;
  for (const cand of DURATION_CANDIDATES) {
    const err = Math.abs(Math.log2(cand.beats) - logSafe);
    if (err < bestErr) {
      bestErr = err;
      best = cand;
    }
  }
  return { duration: best.duration, isDotted: best.dotted };
}

export function midiToFixedDo(midi: number): Pick<Note, 'melody' | 'octave' | 'accidental'> {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const entry = MIDI_PC_TO_FIXED_DO[clamped % 12];
  const octNum = Math.floor(clamped / 12) - 1;
  const octave: Note['octave'] = octNum <= 3 ? 'low' : octNum >= 5 ? 'high' : 'default';
  return { melody: entry.melody, accidental: entry.accidental, octave };
}

const NOTE_NAME_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function tonePitchToMidi(pitch: string): number | null {
  const m = /^([A-G])([#b]?)(-?\d+)$/.exec(pitch.trim());
  if (!m) return null;
  const base = NOTE_NAME_SEMITONE[m[1]];
  if (base === undefined) return null;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const oct = Number.parseInt(m[3], 10);
  const midi = (oct + 1) * 12 + base + acc;
  return Math.max(0, Math.min(127, midi));
}

/** 将拍号字符串（如 "4/4"、"6/8"）解析为 [分子, 分母] 元组，非法输入返回 null */
function parseTimeSignatureTuple(raw?: string): [number, number] | null {
  if (!raw) return null;
  const match = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(raw);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  const den = Number.parseInt(match[2], 10);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    return null;
  }
  return [num, den];
}

/** 限幅并保留一位小数的曲速值 */
function clampMidiBpm(raw: number): number {
  return Math.round(Math.max(40, Math.min(260, raw)) * 10) / 10;
}

/**
 * 解析并规范化 MIDI 的速度与拍号信息：
 * - 若文件自带速度轨，严格保留内嵌 BPM（不覆盖多段变速）
 * - 若文件缺失速度轨，则优先使用回退 BPM（如当前项目 BPM），并通过 header.setTempo 重算所有音符秒数
 * - 拍号同理，缺失时优先使用回退拍号，否则回退 4/4
 */
function resolveMidiTiming(
  midi: InstanceType<typeof Midi>,
  options?: MidiInspectOptions,
): {
  bpm: number;
  timeSignature: string;
  timeSignatureTuple: [number, number];
  hasEmbeddedTempo: boolean;
  hasEmbeddedTimeSignature: boolean;
} {
  const hasEmbeddedTempo = midi.header.tempos.length > 0;
  let bpm: number;
  if (hasEmbeddedTempo) {
    bpm = clampMidiBpm(midi.header.tempos[0].bpm);
  } else {
    const fallback =
      typeof options?.fallbackBpm === 'number' && Number.isFinite(options.fallbackBpm) && options.fallbackBpm > 0
        ? options.fallbackBpm
        : 120;
    bpm = clampMidiBpm(fallback);
    // 让 @tonejs/midi 按回退 BPM 重新换算后续读取的 midi.duration / note.time / note.duration
    midi.header.setTempo(bpm);
  }

  const hasEmbeddedTimeSignature = midi.header.timeSignatures.length > 0;
  let timeSignatureTuple: [number, number];
  if (hasEmbeddedTimeSignature) {
    const embedded = midi.header.timeSignatures[0].timeSignature;
    timeSignatureTuple = [embedded[0] || 4, embedded[1] || 4];
  } else {
    timeSignatureTuple = parseTimeSignatureTuple(options?.fallbackTimeSignature) ?? [4, 4];
  }
  const timeSignature = `${timeSignatureTuple[0]}/${timeSignatureTuple[1]}`;

  return {
    bpm,
    timeSignature,
    timeSignatureTuple,
    hasEmbeddedTempo,
    hasEmbeddedTimeSignature,
  };
}

/** 检查并解析 MIDI 二进制流，过滤空轨并自动识别鼓轨与主调 */
export function inspectMidiBuffer(
  input: ArrayBuffer | Uint8Array,
  options?: MidiInspectOptions,
): MidiInspection {
  const midi = new Midi(toUint8Array(input));
  const { bpm, timeSignature, hasEmbeddedTempo, hasEmbeddedTimeSignature } = resolveMidiTiming(
    midi,
    options,
  );

  const tracks: MidiTrackSummary[] = midi.tracks
    .map((track, index) => {
      let pitchMin = 127;
      let pitchMax = 0;
      for (const n of track.notes) {
        if (n.midi < pitchMin) pitchMin = n.midi;
        if (n.midi > pitchMax) pitchMax = n.midi;
      }
      const trackLabel = `${track.name || ''} ${track.instrument?.name || ''} ${track.instrument?.family || ''}`;
      let suggestedRole: VoiceRole = 'melody';
      if (
        track.channel === 9 ||
        /drum|perc|kit|beat|rhythm|架子鼓|鼓组|打击乐/i.test(trackLabel)
      ) {
        suggestedRole = 'drums';
      }
      return {
        index,
        name: track.name?.trim() || `轨道 ${index + 1}`,
        instrument: track.instrument?.name || '',
        channel: track.channel,
        noteCount: track.notes.length,
        pitchMin: track.notes.length ? pitchMin : 0,
        pitchMax: track.notes.length ? pitchMax : 0,
        detectedKey:
          suggestedRole === 'drums'
            ? 'C'
            : detectMajorKeyFromMidis(track.notes.map((n) => n.midi)),
        suggestedRole,
      };
    })
    .filter((t) => t.noteCount > 0);

  return {
    name: midi.name || '',
    bpm,
    timeSignature,
    hasEmbeddedTempo,
    hasEmbeddedTimeSignature,
    durationSec: Math.round(midi.duration * 100) / 100,
    detectedKey: tracks[0]?.detectedKey ?? 'C',
    tracks,
  };
}

/**
 * 将指定 MIDI 轨道转换为本项目可编辑的 Motif[] 乐句数据：
 * - 鼓轨模式保留同拍并发多鼓件敲击并过滤 35ms 内重复误触
 * - 旋律模式对同拍和弦自动保留最高音主旋律线条，并按每动机小节数分桶切分
 * - 超过 maxNotes（默认 2000 音）时安全截断并标记 truncatedAtSec 供界面提醒
 */
export function midiTrackToMotifs(
  input: ArrayBuffer | Uint8Array,
  trackIndex: number,
  options: MidiConvertOptions = {},
): MidiConvertResult {
  const midi = new Midi(toUint8Array(input));
  const {
    bpm,
    timeSignature,
    timeSignatureTuple: ts,
    hasEmbeddedTempo,
    hasEmbeddedTimeSignature,
  } = resolveMidiTiming(midi, options);
  const track = midi.tracks[trackIndex] ?? midi.tracks.find((t) => t.notes.length > 0);
  const beatsPerMeasure = Math.max(1, ts[0] * (4 / Math.max(1, ts[1])));

  if (!track || track.notes.length === 0) {
    return {
      bpm,
      timeSignature,
      hasEmbeddedTempo,
      hasEmbeddedTimeSignature,
      noteCount: 0,
      importedSoundNoteCount: 0,
      truncated: false,
      truncatedAtSec: null,
      motifs: [],
    };
  }

  const maxNotes = options.maxNotes ?? 2000;
  const barsPerMotif = Math.max(1, options.barsPerMotif ?? 2);
  const includeRests = options.includeRests ?? true;
  const voiceRole: VoiceRole = options.voiceRole ?? (track.channel === 9 ? 'drums' : 'melody');
  const phraseName = options.phraseName?.trim() || track.name?.trim() || 'MIDI 旋律';
  const tMin = typeof options.startSec === 'number' && options.startSec >= 0 ? options.startSec : 0;
  const tMax =
    typeof options.endSec === 'number' && options.endSec > tMin ? options.endSec : Infinity;

  // 复音鼓轨导入：保留同一时刻并行的底鼓 + 军鼓 + 踩镲敲击点
  if (voiceRole === 'drums') {
    const rawHits = [...track.notes]
      .filter((n) => n.time >= tMin && n.time <= tMax)
      .sort((a, b) => a.time - b.time || a.midi - b.midi);

    if (rawHits.length === 0) {
      return {
        bpm,
        timeSignature,
        hasEmbeddedTempo,
        hasEmbeddedTimeSignature,
        noteCount: 0,
        importedSoundNoteCount: 0,
        truncated: false,
        truncatedAtSec: null,
        motifs: [],
      };
    }

    const baseStartSec = rawHits[0].time - tMin;
    const secPerBeat = 60 / bpm;
    const groupBeats = beatsPerMeasure * barsPerMotif;
    const motifBuckets = new Map<number, Note[]>();
    const lastPartTime = new Map<DrumPart, number>();
    let importedCount = 0;
    let truncated = false;
    let lastEndSec = 0;

    for (const hit of rawHits) {
      const startSec = hit.time - tMin;
      const mapped = mapMidiToDrumHit(hit.midi);
      const prevSamePart = lastPartTime.get(mapped.part);
      // 对 35ms 内重复触发的同一鼓件敲击做去重过滤
      if (prevSamePart !== undefined && startSec - prevSamePart < 0.035) {
        continue;
      }
      if (importedCount >= maxNotes) {
        truncated = true;
        break;
      }
      lastPartTime.set(mapped.part, startSec);

      const relStartSec = Math.max(0, startSec - baseStartSec);
      const durSec = Math.max(0.08, Math.min(0.45, hit.duration || 0.15));
      const relEndSec = relStartSec + durSec;
      const startBeat = relStartSec / secPerBeat;
      const barGroup = Math.floor(startBeat / groupBeats);
      let bucket = motifBuckets.get(barGroup);
      if (!bucket) {
        bucket = [];
        motifBuckets.set(barGroup, bucket);
      }

      bucket.push({
        id: makeId('d'),
        melody: 0,
        duration: 8,
        octave: 'default',
        accidental: 'default',
        is_rest: false,
        is_dotted: false,
        is_triplet: false,
        is_sustain: false,
        height: mapped.height,
        lyric: '',
        color: '',
        midi: hit.midi,
        start_sec: Math.round(relStartSec * 1000) / 1000,
        end_sec: Math.round(relEndSec * 1000) / 1000,
        confidence: 1,
        drum_part: mapped.part,
      });
      importedCount += 1;
      lastEndSec = Math.max(lastEndSec, startSec + durSec);
    }

    const sortedKeys = [...motifBuckets.keys()].sort((a, b) => a - b);
    const motifs: Motif[] = sortedKeys.map((key, idx) => ({
      id: makeId('m'),
      name: `${phraseName} #${idx + 1}`,
      group_name: '架子鼓律动',
      group_height: 0,
      group_color: DEFAULT_DRUM_BASE_COLOR,
      notes: motifBuckets.get(key)!,
    }));

    return {
      bpm,
      timeSignature,
      hasEmbeddedTempo,
      hasEmbeddedTimeSignature,
      noteCount: importedCount,
      importedSoundNoteCount: importedCount,
      truncated,
      truncatedAtSec: truncated ? Math.round((tMin + lastEndSec) * 10) / 10 : null,
      motifs,
    };
  }

  // 旋律轨按时间排序：若出现和弦或重叠音，优先保留最高音作为主旋律线条
  const sorted = [...track.notes]
    .filter((n) => n.time >= tMin && n.time <= tMax && n.duration > 0.03)
    .sort((a, b) => a.time - b.time || b.midi - a.midi);

  const monophonic: Array<{ midi: number; startSec: number; endSec: number }> = [];
  let truncated = false;
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const startSec = n.time - tMin;
    const endSec = Math.min(tMax - tMin, n.time + n.duration - tMin);
    if (monophonic.length > 0) {
      const prev = monophonic[monophonic.length - 1];
      if (startSec < prev.startSec + 0.04) {
        // 同拍和弦碰撞时保留高音主旋律
        if (n.midi > prev.midi) {
          prev.midi = n.midi;
          prev.endSec = Math.max(prev.endSec, endSec);
        }
        continue;
      }
      if (prev.endSec > startSec) {
        prev.endSec = startSec;
      }
    }
    if (monophonic.length >= maxNotes) {
      truncated = true;
      break;
    }
    monophonic.push({ midi: n.midi, startSec, endSec: Math.max(startSec + 0.04, endSec) });
  }

  if (monophonic.length === 0) {
    return {
      bpm,
      timeSignature,
      hasEmbeddedTempo,
      hasEmbeddedTimeSignature,
      noteCount: 0,
      importedSoundNoteCount: 0,
      truncated: false,
      truncatedAtSec: null,
      motifs: [],
    };
  }

  const secPerBeat = 60 / bpm;
  const firstStartSec = monophonic[0].startSec;
  const firstBeat = firstStartSec / secPerBeat;
  // 按整小节对齐裁剪前置整空小节：开启保留休止符时保留进场小节内的弱起/片头休止符，并过滤微小抢拍/延迟抖动
  let baseStartSec = firstStartSec;
  let leadingGapBeats = 0;
  if (includeRests && firstBeat > 0) {
    const leadingFullMeasures = Math.floor(firstBeat / beatsPerMeasure);
    const measureAlignedBaseSec = leadingFullMeasures * beatsPerMeasure * secPerBeat;
    const gapInEntryMeasure = (firstStartSec - measureAlignedBaseSec) / secPerBeat;
    if (gapInEntryMeasure >= 0.25 && beatsPerMeasure - gapInEntryMeasure >= 0.12) {
      baseStartSec = measureAlignedBaseSec;
      leadingGapBeats = gapInEntryMeasure;
    }
  }

  let minMidi = 127;
  let maxMidi = 0;
  for (const n of monophonic) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }
  const midiSpan = Math.max(1, maxMidi - minMidi);
  const pitchToHeight = (m: number): number =>
    maxMidi === minMidi ? 10 : Math.max(0, Math.min(20, Math.round(1 + ((m - minMidi) / midiSpan) * 18)));

  const groupBeats = beatsPerMeasure * barsPerMotif;
  const motifBuckets = new Map<number, Note[]>();
  let prevEndBeat: number | null = null;
  let prevRelEndSec: number | null = null;

  // 若进场小节存在有效片头空白，提前在首个动机开头插入对应休止符（带精确起止秒数）
  if (includeRests && leadingGapBeats >= 0.25) {
    const firstRelStartSec = Math.max(0.04, firstStartSec - baseStartSec);
    const rq = quantizeBeats(leadingGapBeats);
    motifBuckets.set(0, [
      {
        id: makeId('n'),
        melody: 0,
        duration: rq.duration,
        octave: 'default',
        accidental: 'default',
        is_rest: true,
        is_dotted: rq.isDotted,
        is_triplet: false,
        is_sustain: false,
        height: 7,
        lyric: '',
        color: '',
        start_sec: 0,
        end_sec: Math.round(firstRelStartSec * 1000) / 1000,
      },
    ]);
  }

  for (const ev of monophonic) {
    const relStartSec = Math.max(0, ev.startSec - baseStartSec);
    const relEndSec = Math.max(relStartSec + 0.04, ev.endSec - baseStartSec);
    const startBeat = relStartSec / secPerBeat;
    const durBeats = (relEndSec - relStartSec) / secPerBeat;
    const barGroup = Math.floor(startBeat / groupBeats);

    let bucket = motifBuckets.get(barGroup);
    if (!bucket) {
      bucket = [];
      motifBuckets.set(barGroup, bucket);
    }

    if (includeRests && prevEndBeat !== null) {
      const gapBeats = startBeat - prevEndBeat;
      if (gapBeats >= 0.5 && gapBeats <= 8) {
        const rq = quantizeBeats(gapBeats);
        const restTiming =
          prevRelEndSec !== null && relStartSec > prevRelEndSec + 0.03
            ? {
                start_sec: Math.round(prevRelEndSec * 1000) / 1000,
                end_sec: Math.round(relStartSec * 1000) / 1000,
              }
            : {};
        bucket.push({
          id: makeId('n'),
          melody: 0,
          duration: rq.duration,
          octave: 'default',
          accidental: 'default',
          is_rest: true,
          is_dotted: rq.isDotted,
          is_triplet: false,
          is_sustain: false,
          height: 7,
          lyric: '',
          color: '',
          ...restTiming,
        });
      }
    }

    const fixed = midiToFixedDo(ev.midi);
    const q = quantizeBeats(durBeats);
    bucket.push({
      id: makeId('n'),
      melody: fixed.melody,
      duration: q.duration,
      octave: fixed.octave,
      accidental: fixed.accidental,
      is_rest: false,
      is_dotted: q.isDotted,
      is_triplet: false,
      is_sustain: false,
      height: pitchToHeight(ev.midi),
      lyric: '',
      color: '',
      midi: ev.midi,
      start_sec: Math.round(relStartSec * 1000) / 1000,
      end_sec: Math.round(relEndSec * 1000) / 1000,
      confidence: 1,
    });
    prevEndBeat = startBeat + durBeats;
    prevRelEndSec = relEndSec;
  }

  const sortedKeys = [...motifBuckets.keys()].sort((a, b) => a - b);
  const motifs: Motif[] = sortedKeys.map((key, idx) => ({
    id: makeId('m'),
    name: `${phraseName} #${idx + 1}`,
    group_name: 'MIDI 导入',
    group_height: 0,
    group_color: MOTIF_PALETTE[idx % MOTIF_PALETTE.length],
    notes: motifBuckets.get(key)!,
  }));

  const noteCount = motifs.reduce((acc, m) => acc + m.notes.length, 0);
  const lastEnd = monophonic[monophonic.length - 1]?.endSec ?? 0;
  return {
    bpm,
    timeSignature,
    hasEmbeddedTempo,
    hasEmbeddedTimeSignature,
    noteCount,
    importedSoundNoteCount: monophonic.length,
    truncated,
    truncatedAtSec: truncated ? Math.round((tMin + lastEnd) * 10) / 10 : null,
    motifs,
  };
}

function toAsciiMidiName(raw: string | undefined, fallback = 'Melody'): string {
  const candidate = (raw ?? '').trim();
  if (candidate && /^[\x20-\x7e]+$/.test(candidate)) {
    return candidate.slice(0, 64);
  }
  return fallback;
}

/** 将当前乐句的动机列表重新编码导出为标准 MIDI 二进制数组（鼓轨自动写入第 10 通道） */
export function exportMotifsToMidi(
  motifs: Motif[],
  options: { name?: string; bpm?: number; timeSignature?: string } = {},
): Uint8Array {
  const bpm = Math.max(40, Math.min(260, options.bpm ?? 120));
  const midi = new Midi();
  const safeName = toAsciiMidiName(options.name, 'Melody');
  midi.name = safeName;
  midi.header.setTempo(bpm);
  if (options.timeSignature) {
    const [num, den] = options.timeSignature.split('/').map((v) => Number.parseInt(v, 10));
    if (num > 0 && den > 0) {
      midi.header.timeSignatures.push({ ticks: 0, timeSignature: [num, den] });
    }
  }
  const track = midi.addTrack();
  track.name = safeName;

  const timeline = computeTimeline(motifs, bpm, 1);
  const hasDrums = timeline.notes.some((it) => Boolean(it.drumPart));
  if (hasDrums) {
    track.channel = 9;
  }
  for (const item of timeline.notes) {
    if (!item.shouldTrigger) continue;
    if (item.drumPart) {
      track.addNote({
        midi: DRUM_PART_META[item.drumPart].gmMidi,
        time: Math.max(0, item.startSec),
        duration: Math.max(0.06, item.soundDurationSec || 0.15),
        velocity: 0.9,
      });
      continue;
    }
    if (!item.pitch) continue;
    const midiNum = tonePitchToMidi(item.pitch);
    if (midiNum === null) continue;
    track.addNote({
      midi: midiNum,
      time: Math.max(0, item.startSec),
      duration: Math.max(0.05, item.soundDurationSec || item.durationSec),
      velocity: 0.85,
    });
  }

  return midi.toArray();
}
