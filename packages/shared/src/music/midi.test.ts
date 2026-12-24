import { describe, expect, it } from 'vitest';
import {
  detectMajorKeyFromMidis,
  exportMotifsToMidi,
  getNoteDisplayPitch,
  inspectMidiBuffer,
  midiTrackToMotifs,
  notationPitchToMidi,
} from './midi.js';
import type { Motif } from '../schemas/music.js';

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
});
