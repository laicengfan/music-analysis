/**
 * 乐理与时间轴计算核心模块：
 * 负责音高转 Tone.js 音名、时值折算拍数、多轨时间轴展开（优先采用事实层时间戳）
 * 以及动机级四大乐理变换（移调、倒影、逆行、时值扩充/紧缩）。
 */
import type { DrumPart, Motif, Note, NoteDuration } from '../schemas/music.js';

const PITCH_NAMES = ['', 'C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const OCTAVE_NUM = {
  low: 3,
  default: 4,
  high: 5,
} as const;

const ACCIDENTAL_SYMBOL = {
  default: '',
  sharp: '#',
  flat: 'b',
} as const;

export const VALID_DURATIONS: readonly NoteDuration[] = [1, 2, 4, 8, 16, 32, 64];

const CHROMATIC_PITCH_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

/** 将 MIDI 音高编号（0..127）转换为 Tone.js 音名字符串（如 61 -> "C#4"） */
export function midiToTonePitch(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const name = CHROMATIC_PITCH_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${name}${octave}`;
}

/** 将音符对象转换为 Tone.js 音名：优先采用事实层 midi，缺失时回退到简谱字段计算 */
export function noteToTonePitch(
  note: Pick<Note, 'melody' | 'accidental' | 'octave' | 'is_rest' | 'midi'>,
): string | null {
  if (note.is_rest) return null;
  if (typeof note.midi === 'number' && Number.isFinite(note.midi)) {
    return midiToTonePitch(note.midi);
  }
  if (note.melody === 0) return null;
  const base = PITCH_NAMES[note.melody];
  if (!base) return null;
  return `${base}${ACCIDENTAL_SYMBOL[note.accidental]}${OCTAVE_NUM[note.octave]}`;
}

/** 计算音符以四分音符为基准的拍数（含附点与三连音折算） */
export function noteDurationInBeats(
  duration: NoteDuration,
  isDotted: boolean,
  isTriplet: boolean,
): number {
  let beats = 4 / duration;
  if (isDotted) beats *= 1.5;
  if (isTriplet) beats *= 2 / 3;
  return beats;
}

/** 解析拍号字符串（如 "6/8"），返回分子、分母及以四分音符计的每小节拍数 */
export function parseTimeSignature(sig: string): { numerator: number; denominator: number; beatsPerMeasure: number } {
  const [rawNum, rawDen] = sig.split('/');
  const numerator = Math.max(1, Number(rawNum) || 4);
  const denominator = Math.max(1, Number(rawDen) || 4);
  const beatsPerMeasure = numerator * (4 / denominator);
  return { numerator, denominator, beatsPerMeasure };
}

/** 时间轴展开后的单音播放调度项（供 AudioEngine 与 60fps 动效关键帧共用） */
export interface TimelineNote {
  noteId: string;
  motifId: string;
  pitch: string | null;
  drumPart?: DrumPart;
  drumHeight?: number;
  startBeat: number;
  durationBeats: number;
  startSec: number;
  durationSec: number;
  soundDurationSec: number;
  shouldTrigger: boolean;
  isSustain: boolean;
}

/**
 * 将动机列表展开为可播放的线性时间轴：
 * - 存在事实层 start_sec/end_sec 时按真实秒数排布（保留 DAW 摇摆/抢拍手感）
 * - 延音线（is_sustain）音符不重复触发发声，而是累加到前一个发声音符的 soundDurationSec 上
 */
export function computeTimeline(
  motifs: Motif[],
  bpm: number,
  speedMultiplier = 1,
): { notes: TimelineNote[]; totalBeats: number; totalSec: number } {
  const safeBpm = Math.max(1, bpm * speedMultiplier);
  const rawBpm = Math.max(1, bpm);
  const secPerBeat = 60 / safeBpm;
  const notes: TimelineNote[] = [];
  let cursorBeat = 0;
  let maxBeat = 0;
  let totalSec = 0;
  let lastSounding: TimelineNote | null = null;
  const invSpeed = 1 / Math.max(0.05, speedMultiplier);

  for (const motif of motifs) {
    for (const note of motif.notes) {
      const durationBeats = noteDurationInBeats(note.duration, note.is_dotted, note.is_triplet);
      const hasFactTime =
        typeof note.start_sec === 'number' &&
        typeof note.end_sec === 'number' &&
        note.end_sec > note.start_sec;
      const startSec = hasFactTime ? note.start_sec! * invSpeed : cursorBeat * secPerBeat;
      const durationSec = hasFactTime
        ? Math.max(0.03, (note.end_sec! - note.start_sec!) * invSpeed)
        : durationBeats * secPerBeat;
      const startBeat = hasFactTime ? note.start_sec! * (rawBpm / 60) : cursorBeat;
      const pitch = note.drum_part ? null : noteToTonePitch(note);

      const isTiedContinuation = Boolean(note.is_sustain && lastSounding && !note.is_rest && !note.drum_part);
      const shouldTrigger = note.drum_part
        ? !note.is_rest
        : Boolean(pitch && !isTiedContinuation);

      const item: TimelineNote = {
        noteId: note.id,
        motifId: motif.id,
        pitch,
        drumPart: note.drum_part,
        drumHeight: note.drum_part ? note.height : undefined,
        startBeat,
        durationBeats,
        startSec,
        durationSec,
        soundDurationSec: shouldTrigger ? durationSec : 0,
        shouldTrigger,
        isSustain: note.is_sustain,
      };

      if (isTiedContinuation && lastSounding) {
        lastSounding.soundDurationSec += durationSec;
      } else if (shouldTrigger && !note.drum_part) {
        lastSounding = item;
      } else if (!note.drum_part) {
        lastSounding = null;
      }

      notes.push(item);
      if (!hasFactTime) {
        cursorBeat += durationBeats;
        maxBeat = Math.max(maxBeat, cursorBeat);
      } else {
        const factEndBeat = note.end_sec! * (rawBpm / 60);
        maxBeat = Math.max(maxBeat, factEndBeat, startBeat + durationBeats);
        cursorBeat = maxBeat;
      }
      totalSec = Math.max(totalSec, startSec + durationSec);
    }
  }

  return {
    notes,
    totalBeats: maxBeat,
    totalSec,
  };
}

const MAJOR_SCALE_SEMITONES = [0, 0, 2, 4, 5, 7, 9, 11] as const;

function noteToScaleDegreeIndex(note: Note): number {
  const octOffset = note.octave === 'low' ? -7 : note.octave === 'high' ? 7 : 0;
  return note.melody - 1 + octOffset;
}

function applyScaleDegreeIndex(note: Note, degreeIdx: number): Note {
  // 钳制在低音 1（-7）至高音 7（+13）的自然音阶范围内
  const clamped = Math.max(-7, Math.min(13, degreeIdx));
  let octave: Note['octave'] = 'default';
  let local = clamped;
  if (clamped < 0) {
    octave = 'low';
    local = clamped + 7;
  } else if (clamped >= 7) {
    octave = 'high';
    local = clamped - 7;
  }
  const melody = local + 1;
  const height = Math.max(0, Math.min(20, clamped + 7));
  if (typeof note.midi === 'number' && Number.isFinite(note.midi)) {
    const octNum = octave === 'low' ? 3 : octave === 'high' ? 5 : 4;
    const accDelta = note.accidental === 'sharp' ? 1 : note.accidental === 'flat' ? -1 : 0;
    const nextMidi = Math.max(0, Math.min(127, (octNum + 1) * 12 + MAJOR_SCALE_SEMITONES[melody] + accDelta));
    return { ...note, melody, octave, height, midi: nextMidi };
  }
  return { ...note, melody, octave, height };
}

/** 将动机内全部有音高音符按自然音阶步数移调（如 +1 / -1 / +2） */
export function transposeMotif(motif: Motif, steps: number): Motif {
  return {
    ...motif,
    notes: motif.notes.map((n) => {
      if (n.is_rest || n.drum_part || n.melody === 0) return n;
      return applyScaleDegreeIndex(n, noteToScaleDegreeIndex(n) + steps);
    }),
  };
}

/** 以动机首个有音高音符为镜像轴执行倒影变换（Inversion） */
export function invertMotif(motif: Motif): Motif {
  const anchor = motif.notes.find((n) => !n.is_rest && !n.drum_part && n.melody > 0);
  if (!anchor) return motif;
  const anchorDeg = noteToScaleDegreeIndex(anchor);

  return {
    ...motif,
    notes: motif.notes.map((n) => {
      if (n.is_rest || n.drum_part || n.melody === 0) return n;
      const deg = noteToScaleDegreeIndex(n);
      const invertedDeg = anchorDeg - (deg - anchorDeg);
      return applyScaleDegreeIndex(n, invertedDeg);
    }),
  };
}

/** 将动机内音符顺序逆行翻转（Retrograde），存在事实层时间戳时在动机跨度内同步镜像翻转 */
export function retrogradeMotif(motif: Motif): Motif {
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = Number.NEGATIVE_INFINITY;
  for (const n of motif.notes) {
    if (typeof n.start_sec === 'number' && typeof n.end_sec === 'number' && n.end_sec > n.start_sec) {
      if (n.start_sec < minStart) minStart = n.start_sec;
      if (n.end_sec > maxEnd) maxEnd = n.end_sec;
    }
  }
  const hasSpan = Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart;
  return {
    ...motif,
    notes: [...motif.notes].reverse().map((n) => {
      if (
        hasSpan &&
        typeof n.start_sec === 'number' &&
        typeof n.end_sec === 'number' &&
        n.end_sec > n.start_sec
      ) {
        const nextStart = Math.round((minStart + (maxEnd - n.end_sec)) * 1000) / 1000;
        const nextEnd = Math.round((minStart + (maxEnd - n.start_sec)) * 1000) / 1000;
        return { ...n, start_sec: nextStart, end_sec: Math.max(nextStart + 0.03, nextEnd) };
      }
      return n;
    }),
  };
}

/** 动机时值扩充（factor=2 变慢/拉长）或紧缩（factor=0.5 变快/缩短），围绕动机起点同步缩放事实层时间 */
export function scaleMotifDuration(motif: Motif, factor: 2 | 0.5): Motif {
  let minStart = Number.POSITIVE_INFINITY;
  for (const n of motif.notes) {
    if (typeof n.start_sec === 'number' && typeof n.end_sec === 'number' && n.end_sec > n.start_sec) {
      if (n.start_sec < minStart) minStart = n.start_sec;
    }
  }
  const hasFact = Number.isFinite(minStart);

  return {
    ...motif,
    notes: motif.notes.map((n) => {
      const idx = VALID_DURATIONS.indexOf(n.duration);
      const nextDuration =
        idx === -1
          ? n.duration
          : VALID_DURATIONS[
              factor === 2 ? Math.max(0, idx - 1) : Math.min(VALID_DURATIONS.length - 1, idx + 1)
            ];
      if (
        hasFact &&
        typeof n.start_sec === 'number' &&
        typeof n.end_sec === 'number' &&
        n.end_sec > n.start_sec
      ) {
        const nextStart = Math.round((minStart + (n.start_sec - minStart) * factor) * 1000) / 1000;
        const nextEnd = Math.round((minStart + (n.end_sec - minStart) * factor) * 1000) / 1000;
        return {
          ...n,
          duration: nextDuration,
          start_sec: nextStart,
          end_sec: Math.max(nextStart + 0.03, nextEnd),
        };
      }
      return { ...n, duration: nextDuration };
    }),
  };
}

/** 按 BPM 变更比例等比缩放动机内全部事实层时间戳（start_sec / end_sec），保留 DAW 摇摆微时值 */
export function scaleMotifsFactTimings(
  motifs: Motif[],
  factor: number,
): { motifs: Motif[]; changed: boolean } {
  if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6) {
    return { motifs, changed: false };
  }
  let changed = false;
  const nextMotifs = motifs.map((motif) => {
    let motifChanged = false;
    const nextNotes = motif.notes.map((n) => {
      if (
        typeof n.start_sec === 'number' &&
        typeof n.end_sec === 'number' &&
        n.end_sec > n.start_sec
      ) {
        const nextStart = Math.round(n.start_sec * factor * 1000) / 1000;
        const nextEnd = Math.max(
          nextStart + 0.03,
          Math.round(n.end_sec * factor * 1000) / 1000,
        );
        if (nextStart !== n.start_sec || nextEnd !== n.end_sec) {
          motifChanged = true;
          changed = true;
          return { ...n, start_sec: nextStart, end_sec: nextEnd };
        }
      }
      return n;
    });
    return motifChanged ? { ...motif, notes: nextNotes } : motif;
  });
  return { motifs: changed ? nextMotifs : motifs, changed };
}
