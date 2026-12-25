import { describe, expect, it } from 'vitest';
import * as toneMidiPkg from '@tonejs/midi';
import {
  detectMajorKeyFromMidis,
  exportMotifsToMidi,
  getNoteDisplayPitch,
  inspectMidiBuffer,
  midiTrackToMotifs,
  notationPitchToMidi,
} from './midi.js';
import type { Motif } from '../schemas/music.js';

const Midi =
  (toneMidiPkg as unknown as { Midi?: typeof toneMidiPkg.Midi; default?: { Midi: typeof toneMidiPkg.Midi } }).Midi ??
  (toneMidiPkg as unknown as { default: { Midi: typeof toneMidiPkg.Midi } }).default.Midi;

/** 构造不含任何内嵌 Tempo / TimeSignature meta 事件的裸 MIDI 字节流 */
function createTempoLessMidiBytes(options: { channel?: number; notes: Array<{ midi: number; ticks: number; durationTicks: number }> }): Uint8Array {
  const midi = new Midi();
  const track = midi.addTrack();
  track.name = 'RawClip';
  if (options.channel !== undefined) {
    track.channel = options.channel;
  }
  for (const n of options.notes) {
    track.addNote({
      midi: n.midi,
      ticks: n.ticks,
      durationTicks: n.durationTicks,
      velocity: 0.8,
    });
  }
  const bytes = midi.toArray();
  const reparsed = new Midi(bytes);
  expect(reparsed.header.tempos.length).toBe(0);
  expect(reparsed.header.timeSignatures.length).toBe(0);
  return bytes;
}

describe('midi & notation roundtrip', () => {
  it('detects major keys accurately from pitch histograms', () => {
    // C 大调音阶与 C 大三和弦主音强调
    expect(detectMajorKeyFromMidis([60, 60, 64, 67, 60, 62, 64, 65, 67, 69, 71, 72])).toBe('C');
    // G 大调音阶（含 F# = 66）
    expect(detectMajorKeyFromMidis([67, 67, 71, 74, 67, 69, 71, 72, 74, 76, 78, 79])).toBe('G');
    expect(detectMajorKeyFromMidis([])).toBe('C');
  });

  it('converts notation pitches to MIDI and back across Fixed-Do, Movable-Do, and Bass octaves', () => {
    // 1=G 首调唱名：中音区 1 级对应 G3（MIDI 55）
    const gTonic = notationPitchToMidi(1, 0, 'default', 'movable', 'G');
    expect(gTonic).toBe(55);
    const dispG = getNoteDisplayPitch(
      { melody: 5, octave: 'low', accidental: 'default', is_rest: false, midi: gTonic },
      'movable',
      'G',
    );
    expect(dispG.label).toBe('1');
    expect(dispG.octaveOffset).toBe(0);

    // 固定调低音 C2（MIDI 36）对应下方 2 个八度点（-2）
    const bassC2 = getNoteDisplayPitch(
      { melody: 1, octave: 'low', accidental: 'default', is_rest: false, midi: 36 },
      'fixed',
      'C',
    );
    expect(bassC2.label).toBe('1');
    expect(bassC2.octaveOffset).toBe(-2);

    // 鼓组音符使用中文拟声词显示
    const drumDisp = getNoteDisplayPitch({
      melody: 0,
      octave: 'default',
      accidental: 'default',
      is_rest: false,
      drum_part: 'snare',
    });
    expect(drumDisp.label).toBe('哒');
  });

  it('exports melody motifs to MIDI and parses them back preserving BPM, time signature, and notes', () => {
    const source: Motif[] = [
      {
        id: 'mot-1',
        name: 'Theme',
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
            lyric: '',
            color: '',
            midi: 60,
          },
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
          },
          {
            id: 'n3',
            melody: 5,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 12,
            lyric: '',
            color: '',
            midi: 67,
          },
        ],
      },
    ];

    const bytes = exportMotifsToMidi(source, { name: 'Theme', bpm: 128, timeSignature: '3/4' });
    expect(bytes.byteLength).toBeGreaterThan(32);

    const inspection = inspectMidiBuffer(bytes);
    expect(inspection.bpm).toBe(128);
    expect(inspection.timeSignature).toBe('3/4');
    expect(inspection.tracks.length).toBe(1);
    expect(inspection.tracks[0].noteCount).toBe(3);

    const parsed = midiTrackToMotifs(bytes, 0);
    expect(parsed.bpm).toBe(128);
    expect(parsed.importedSoundNoteCount).toBe(3);
    const soundNotes = parsed.motifs.flatMap((m) => m.notes).filter((n) => !n.is_rest && !n.is_sustain);
    expect(soundNotes.map((n) => n.midi)).toEqual([60, 64, 67]);
  });

  it('exports drum motifs on MIDI Channel 10 and parses them back as drum_part hits', () => {
    const drumSource: Motif[] = [
      {
        id: 'mot-d1',
        name: 'Groove',
        group_name: 'Drums',
        group_height: 0,
        group_color: '#f97316',
        notes: [
          {
            id: 'd1',
            melody: 0,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 6,
            lyric: '',
            color: '',
            drum_part: 'kick',
          },
          {
            id: 'd2',
            melody: 0,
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
            drum_part: 'snare',
          },
        ],
      },
    ];

    const bytes = exportMotifsToMidi(drumSource, { name: 'Drums', bpm: 120 });
    const inspection = inspectMidiBuffer(bytes);
    expect(inspection.tracks[0].channel).toBe(9);
    expect(inspection.tracks[0].suggestedRole).toBe('drums');

    const parsed = midiTrackToMotifs(bytes, 0);
    const hits = parsed.motifs.flatMap((m) => m.notes).filter((n) => Boolean(n.drum_part));
    expect(hits.map((h) => h.drum_part)).toEqual(['kick', 'snare']);
  });

  it('uses fallback BPM and time signature for MIDI without embedded tempo/timeSignature events', () => {
    const ppq = 480;
    const rawBytes = createTempoLessMidiBytes({
      notes: [
        { midi: 60, ticks: 0, durationTicks: ppq },
        { midi: 64, ticks: ppq, durationTicks: ppq },
        { midi: 67, ticks: ppq * 2, durationTicks: ppq * 2 },
      ],
    });

    // 不传回退参数时保持 120 BPM 与 4/4 默认行为
    const defaultInfo = inspectMidiBuffer(rawBytes);
    expect(defaultInfo.hasEmbeddedTempo).toBe(false);
    expect(defaultInfo.hasEmbeddedTimeSignature).toBe(false);
    expect(defaultInfo.bpm).toBe(120);
    expect(defaultInfo.timeSignature).toBe('4/4');
    expect(defaultInfo.durationSec).toBe(2);

    const defaultParsed = midiTrackToMotifs(rawBytes, 0);
    expect(defaultParsed.hasEmbeddedTempo).toBe(false);
    expect(defaultParsed.hasEmbeddedTimeSignature).toBe(false);
    expect(defaultParsed.bpm).toBe(120);
    expect(defaultParsed.timeSignature).toBe('4/4');
    const defaultNotes = defaultParsed.motifs.flatMap((m) => m.notes).filter((n) => !n.is_rest);
    expect(defaultNotes[2].start_sec).toBeCloseTo(1, 3);
    expect(defaultNotes[2].end_sec).toBeCloseTo(2, 3);

    // 传入项目回退 BPM 93 与 6/8 拍时，秒数严格按 120 / 93 等比换算且量化拍值不变
    const fallbackInfo = inspectMidiBuffer(rawBytes, {
      fallbackBpm: 93,
      fallbackTimeSignature: '6/8',
    });
    expect(fallbackInfo.hasEmbeddedTempo).toBe(false);
    expect(fallbackInfo.hasEmbeddedTimeSignature).toBe(false);
    expect(fallbackInfo.bpm).toBe(93);
    expect(fallbackInfo.timeSignature).toBe('6/8');
    expect(fallbackInfo.durationSec).toBeCloseTo((2 * 120) / 93, 2);

    const fallbackParsed = midiTrackToMotifs(rawBytes, 0, {
      fallbackBpm: 93,
      fallbackTimeSignature: '6/8',
    });
    expect(fallbackParsed.hasEmbeddedTempo).toBe(false);
    expect(fallbackParsed.hasEmbeddedTimeSignature).toBe(false);
    expect(fallbackParsed.bpm).toBe(93);
    expect(fallbackParsed.timeSignature).toBe('6/8');
    const fallbackNotes = fallbackParsed.motifs.flatMap((m) => m.notes).filter((n) => !n.is_rest);
    expect(fallbackNotes.map((n) => n.duration)).toEqual(defaultNotes.map((n) => n.duration));
    expect(fallbackNotes[2].start_sec).toBeCloseTo((1 * 120) / 93, 3);
    expect(fallbackNotes[2].end_sec).toBeCloseTo((2 * 120) / 93, 3);
  });

  it('scales drum hit timings with fallback BPM when MIDI lacks embedded tempo', () => {
    const ppq = 480;
    const drumBytes = createTempoLessMidiBytes({
      channel: 9,
      notes: [
        { midi: 36, ticks: 0, durationTicks: ppq / 2 },
        { midi: 38, ticks: ppq * 2, durationTicks: ppq / 2 },
      ],
    });

    const parsed = midiTrackToMotifs(drumBytes, 0, {
      voiceRole: 'drums',
      fallbackBpm: 80,
    });
    expect(parsed.hasEmbeddedTempo).toBe(false);
    expect(parsed.bpm).toBe(80);
    const hits = parsed.motifs.flatMap((m) => m.notes);
    expect(hits.length).toBe(2);
    expect(hits[0].start_sec).toBeCloseTo(0, 3);
    // 2 拍在 80 BPM 下等于 1.5s
    expect(hits[1].start_sec).toBeCloseTo(1.5, 3);
  });

  it('preserves embedded tempo and time signature even when fallback options are provided', () => {
    const source: Motif[] = [
      {
        id: 'mot-emb',
        name: 'Embedded',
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
            lyric: '',
            color: '',
            midi: 60,
          },
        ],
      },
    ];
    const bytes = exportMotifsToMidi(source, { name: 'Embedded', bpm: 128, timeSignature: '3/4' });

    const inspection = inspectMidiBuffer(bytes, {
      fallbackBpm: 93,
      fallbackTimeSignature: '6/8',
    });
    expect(inspection.hasEmbeddedTempo).toBe(true);
    expect(inspection.hasEmbeddedTimeSignature).toBe(true);
    expect(inspection.bpm).toBe(128);
    expect(inspection.timeSignature).toBe('3/4');

    const parsed = midiTrackToMotifs(bytes, 0, {
      fallbackBpm: 93,
      fallbackTimeSignature: '6/8',
    });
    expect(parsed.hasEmbeddedTempo).toBe(true);
    expect(parsed.hasEmbeddedTimeSignature).toBe(true);
    expect(parsed.bpm).toBe(128);
    expect(parsed.timeSignature).toBe('3/4');
  });

  it('preserves leading measure rest when includeRests is enabled and trims full empty leading measures', () => {
    const ppq = 480;
    // 1. 模拟 M36.mid：tick 900（1.875 拍）进场，在 93 BPM / 4/4 下应识别为二分休止符
    const m36Like = createTempoLessMidiBytes({
      notes: [
        { midi: 59, ticks: 900, durationTicks: 420 },
        { midi: 64, ticks: 1320, durationTicks: 420 },
      ],
    });
    const withRest = midiTrackToMotifs(m36Like, 0, {
      fallbackBpm: 93,
      fallbackTimeSignature: '4/4',
      includeRests: true,
    });
    const firstNotes = withRest.motifs[0].notes;
    expect(withRest.importedSoundNoteCount).toBe(2);
    expect(firstNotes[0].is_rest).toBe(true);
    expect(firstNotes[0].duration).toBe(2);
    expect(firstNotes[0].is_dotted).toBe(false);
    expect(firstNotes[0].start_sec).toBe(0);
    const expectedGapSec = (1.875 * 60) / 93;
    expect(firstNotes[0].end_sec).toBeCloseTo(expectedGapSec, 2);
    expect(firstNotes[1].is_rest).toBe(false);
    expect(firstNotes[1].start_sec).toBeCloseTo(firstNotes[0].end_sec!, 3);

    // 关闭保留休止符时维持原归零裁剪逻辑
    const withoutRest = midiTrackToMotifs(m36Like, 0, {
      fallbackBpm: 93,
      fallbackTimeSignature: '4/4',
      includeRests: false,
    });
    expect(withoutRest.motifs[0].notes[0].is_rest).toBe(false);
    expect(withoutRest.motifs[0].notes[0].start_sec).toBe(0);

    // 2. 第 4 小节第 3 拍进场（14 拍）：裁掉前 3 个整空小节，仅保留进场小节内 2 拍二分休止符
    const lateEntry = createTempoLessMidiBytes({
      notes: [{ midi: 64, ticks: ppq * 14, durationTicks: ppq }],
    });
    const lateParsed = midiTrackToMotifs(lateEntry, 0, {
      fallbackBpm: 120,
      fallbackTimeSignature: '4/4',
      includeRests: true,
    });
    const lateNotes = lateParsed.motifs[0].notes;
    expect(lateNotes[0].is_rest).toBe(true);
    expect(lateNotes[0].duration).toBe(2);
    expect(lateNotes[0].start_sec).toBe(0);
    expect(lateNotes[0].end_sec).toBeCloseTo(1.0, 3);
    expect(lateNotes[1].start_sec).toBeCloseTo(1.0, 3);

    // 3. 过滤人类微小演奏误差：第 1 拍晚 0.05 拍、第 2 小节第 1 拍抢拍 0.05 拍（3.95 拍）均不生成多余休止符
    const slightLate = createTempoLessMidiBytes({
      notes: [{ midi: 60, ticks: Math.round(ppq * 0.05), durationTicks: ppq }],
    });
    const slightLateParsed = midiTrackToMotifs(slightLate, 0, { includeRests: true });
    expect(slightLateParsed.motifs[0].notes[0].is_rest).toBe(false);
    expect(slightLateParsed.motifs[0].notes[0].start_sec).toBe(0);

    const slightEarlyBar2 = createTempoLessMidiBytes({
      notes: [{ midi: 60, ticks: Math.round(ppq * 3.95), durationTicks: ppq }],
    });
    const slightEarlyParsed = midiTrackToMotifs(slightEarlyBar2, 0, { includeRests: true });
    expect(slightEarlyParsed.motifs[0].notes[0].is_rest).toBe(false);
    expect(slightEarlyParsed.motifs[0].notes[0].start_sec).toBe(0);
  });
});
