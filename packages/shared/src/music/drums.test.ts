import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DRUM_BASE_COLOR,
  deriveDrumPartColor,
  getDrumTonalPalette,
  inferVoiceRoleFromMotifs,
  mapMidiToDrumHit,
  resolveDrumNoteColor,
} from './drums.js';
import type { Motif } from '../schemas/music.js';

function relativeLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

describe('drums helpers', () => {
  it('derives a valid 5-tier luminance progression from deep kick to airy hihat', () => {
    const palette = getDrumTonalPalette('#3b82f6');
    for (const hex of Object.values(palette)) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(relativeLuminance(palette.kick)).toBeLessThan(relativeLuminance(palette.tom));
    expect(relativeLuminance(palette.tom)).toBeLessThan(relativeLuminance(palette.snare));
    expect(relativeLuminance(palette.snare)).toBeLessThan(relativeLuminance(palette.crash));
    expect(relativeLuminance(palette.crash)).toBeLessThan(relativeLuminance(palette.hihat));
  });

  it('normalizes 3-digit hex and falls back safely on invalid colors', () => {
    expect(deriveDrumPartColor('#f00', 'snare')).toMatch(/^#[0-9a-f]{6}$/);
    expect(deriveDrumPartColor('not-a-hex', 'kick')).toBe(
      deriveDrumPartColor(DEFAULT_DRUM_BASE_COLOR, 'kick'),
    );
  });

  it('prefers explicit per-note color over motif tonal derivation', () => {
    expect(resolveDrumNoteColor('kick', '#3b82f6', '#ff00aa')).toBe('#ff00aa');
    expect(resolveDrumNoteColor('kick', '#3b82f6', '')).toBe(deriveDrumPartColor('#3b82f6', 'kick'));
  });

  it('maps GM Channel 10 MIDI numbers to expected drum parts', () => {
    expect(mapMidiToDrumHit(36).part).toBe('kick');
    expect(mapMidiToDrumHit(38).part).toBe('snare');
    expect(mapMidiToDrumHit(42).part).toBe('hihat');
    expect(mapMidiToDrumHit(49).part).toBe('crash');
    expect(mapMidiToDrumHit(47).part).toBe('tom');
  });

  it('infers drums voice role from drum_part notes or track titles', () => {
    const drumMotif: Motif[] = [
      {
        id: 'm1',
        name: 'beat',
        group_name: '',
        group_height: 0,
        group_color: '#f97316',
        notes: [
          {
            id: 'n1',
            melody: 0,
            duration: 8,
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
        ],
      },
    ];
    expect(inferVoiceRoleFromMotifs(drumMotif)).toBe('drums');
    expect(inferVoiceRoleFromMotifs([], '架子鼓主节奏')).toBe('drums');
    expect(inferVoiceRoleFromMotifs([], 'Drum Kit')).toBe('drums');
    expect(inferVoiceRoleFromMotifs([], 'Lead Vocals Piano')).toBe('melody');
  });
});
