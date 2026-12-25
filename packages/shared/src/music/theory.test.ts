import { describe, expect, it } from 'vitest';
import {
  computeTimeline,
  invertMotif,
  noteDurationInBeats,
  noteToTonePitch,
  retrogradeMotif,
  scaleMotifDuration,
  scaleMotifsFactTimings,
  transposeMotif,
} from './theory.js';
import type { Motif, Note } from '../schemas/music.js';

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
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
    ...overrides,
  };
}

describe('music theory helpers', () => {
  it('converts numbered notation to Tone.js pitches', () => {
    expect(noteToTonePitch(makeNote({ melody: 1, octave: 'default' }))).toBe('C4');
    expect(noteToTonePitch(makeNote({ melody: 4, accidental: 'sharp', octave: 'high' }))).toBe('F#5');
    expect(noteToTonePitch(makeNote({ melody: 7, accidental: 'flat', octave: 'low' }))).toBe('Bb3');
    expect(noteToTonePitch(makeNote({ is_rest: true, melody: 3 }))).toBeNull();
  });

  it('computes beat durations and timeline accurately', () => {
    expect(noteDurationInBeats(4, false, false)).toBe(1);
    expect(noteDurationInBeats(4, true, false)).toBe(1.5);
    expect(noteDurationInBeats(8, false, true)).toBeCloseTo(1 / 3, 5);

    const motif: Motif = {
      id: 'm1',
      name: '主题',
      group_name: '',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        makeNote({ id: 'a', melody: 1, duration: 4 }),
        makeNote({ id: 'b', melody: 5, duration: 8 }),
      ],
    };

    const timeline = computeTimeline([motif], 120, 1);
    expect(timeline.totalBeats).toBe(1.5);
    expect(timeline.totalSec).toBeCloseTo(0.75, 5);
    expect(timeline.notes[1].startBeat).toBe(1);
  });

  it('supports motif transpose, inversion, retrograde, and duration scaling', () => {
    const motif: Motif = {
      id: 'm1',
      name: '主题',
      group_name: '',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        makeNote({ id: 'n1', melody: 1, duration: 4 }),
        makeNote({ id: 'n2', melody: 3, duration: 8 }),
        makeNote({ id: 'n3', melody: 7, duration: 4 }),
      ],
    };

    const transposed = transposeMotif(motif, 2);
    expect(transposed.notes.map((n) => `${n.melody}:${n.octave}`)).toEqual([
      '3:default',
      '5:default',
      '2:high',
    ]);

    const inverted = invertMotif(motif);
    expect(inverted.notes.map((n) => `${n.melody}:${n.octave}`)).toEqual([
      '1:default',
      '6:low',
      '2:low',
    ]);

    const retro = retrogradeMotif(motif);
    expect(retro.notes.map((n) => n.id)).toEqual(['n3', 'n2', 'n1']);

    const augmented = scaleMotifDuration(motif, 2);
    expect(augmented.notes.map((n) => n.duration)).toEqual([2, 4, 2]);
  });

  it('merges tied sustain note B duration into A and skips re-triggering B', () => {
    const motif: Motif = {
      id: 'm-tie',
      name: '延音测试',
      group_name: '',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        makeNote({ id: 'a', melody: 1, duration: 4 }),
        makeNote({ id: 'b', melody: 1, duration: 4, is_sustain: true }),
        makeNote({ id: 'c', melody: 2, duration: 4 }),
      ],
    };

    const timeline = computeTimeline([motif], 120, 1);
    expect(timeline.notes[0].shouldTrigger).toBe(true);
    expect(timeline.notes[0].soundDurationSec).toBeCloseTo(1.0, 5);
    expect(timeline.notes[1].shouldTrigger).toBe(false);
    expect(timeline.notes[1].soundDurationSec).toBe(0);
    expect(timeline.notes[2].shouldTrigger).toBe(true);
    expect(timeline.notes[2].soundDurationSec).toBeCloseTo(0.5, 5);
  });

  it('keeps MIDI fact-layer pitch and timestamps synchronized across motif transforms', () => {
    const midiMotif: Motif = {
      id: 'm-midi',
      name: 'MIDI 主题',
      group_name: 'MIDI 导入',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        makeNote({ id: 'a', melody: 1, octave: 'default', midi: 60, duration: 4, start_sec: 0, end_sec: 0.5 }),
        makeNote({ id: 'b', melody: 3, octave: 'default', midi: 64, duration: 8, start_sec: 0.5, end_sec: 0.75 }),
      ],
    };

    const transposed = transposeMotif(midiMotif, 1);
    expect(transposed.notes.map((n) => n.midi)).toEqual([62, 65]);
    expect(transposed.notes.map((n) => noteToTonePitch(n))).toEqual(['D4', 'F4']);

    const inverted = invertMotif(midiMotif);
    expect(inverted.notes.map((n) => n.midi)).toEqual([60, 57]);
    expect(inverted.notes.map((n) => noteToTonePitch(n))).toEqual(['C4', 'A3']);

    const retro = retrogradeMotif(midiMotif);
    expect(retro.notes.map((n) => n.id)).toEqual(['b', 'a']);
    expect(retro.notes[0].start_sec).toBeCloseTo(0, 3);
    expect(retro.notes[0].end_sec).toBeCloseTo(0.25, 3);
    expect(retro.notes[1].start_sec).toBeCloseTo(0.25, 3);
    expect(retro.notes[1].end_sec).toBeCloseTo(0.75, 3);

    const doubled = scaleMotifDuration(midiMotif, 2);
    expect(doubled.notes[0].end_sec).toBeCloseTo(1.0, 3);
    expect(doubled.notes[1].start_sec).toBeCloseTo(1.0, 3);
    expect(doubled.notes[1].end_sec).toBeCloseTo(1.5, 3);
  });

  it('scales fact-layer timestamps proportionally on BPM change while preserving totalBeats', () => {
    const midiMotif: Motif = {
      id: 'm-bpm',
      name: 'MIDI BPM 联动',
      group_name: '',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [
        makeNote({ id: 'a', melody: 1, midi: 60, duration: 4, start_sec: 0, end_sec: 0.5 }),
        makeNote({ id: 'b', melody: 3, midi: 64, duration: 4, start_sec: 0.5, end_sec: 1.0 }),
      ],
    };

    const before = computeTimeline([midiMotif], 120, 1);
    const { motifs: scaled, changed } = scaleMotifsFactTimings([midiMotif], 120 / 60);
    expect(changed).toBe(true);
    const after = computeTimeline(scaled, 60, 1);
    expect(after.totalSec).toBeCloseTo(before.totalSec * 2, 3);
    expect(after.totalBeats).toBeCloseTo(before.totalBeats, 3);

    const symbolicMotif: Motif = {
      id: 'm-sym',
      name: '手写音符',
      group_name: '',
      group_height: 0,
      group_color: '#3b82f6',
      notes: [makeNote({ id: 's1', melody: 1, duration: 4 })],
    };
    const noop = scaleMotifsFactTimings([symbolicMotif], 120 / 60);
    expect(noop.changed).toBe(false);
    expect(noop.motifs).toBeDefined();
  });
});
