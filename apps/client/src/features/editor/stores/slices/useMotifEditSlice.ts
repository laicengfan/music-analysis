/**
 * 动机与音符编辑领域切片：
 * 承载单音/多选、邻音导航、批量填词、音符/动机增删改、鼓件切换、色阶与头像外观、
 * 四大乐理变换（移调/倒影/逆行/缩放，附幽灵对比层）、跨乐句复制以及事实层时间戳重排。
 */
import type { ComputedRef, Ref } from 'vue';
import {
  DRUM_PART_META,
  getNoteDisplayPitch,
  invertMotif,
  midiToFixedDo,
  notationPitchToMidi,
  noteDurationInBeats,
  retrogradeMotif,
  scaleMotifDuration,
  transposeMotif,
  type DrumPart,
  type Motif,
  type Note,
  type PhraseViewSettings,
  type VoiceRole,
} from '@music-analysis/shared';
import { editorApi } from '../../api/editorApi';
import { audioEngine, type InstrumentId } from '../../audio/AudioEngine';
import {
  clone,
  createDefaultDrumNote,
  createDefaultMotif,
  createDefaultNote,
  uid,
  type MotifGhost,
} from './editorHelpers';

export interface MotifEditSliceDeps {
  activePhraseId: Ref<string | null>;
  motifs: Ref<Motif[]>;
  isEditing: Ref<boolean>;
  selectedNoteIds: Ref<string[]>;
  selectedMotifId: Ref<string | null>;
  inspectorTab: Ref<'note' | 'motif'>;
  primaryNoteId: ComputedRef<string | null>;
  selectedContext: ComputedRef<{ motif: Motif; note: Note } | null>;
  activeMotif: ComputedRef<Motif | null>;
  motifGhosts: Ref<Record<string, MotifGhost>>;
  showGhostOverlay: Ref<boolean>;
  instrument: Ref<InstrumentId>;
  notationMode: Ref<'fixed' | 'movable'>;
  keySignature: Ref<string>;
  voiceRole: Ref<VoiceRole>;
  phraseSettingsMap: Ref<Record<string, PhraseViewSettings>>;
  getBpm: () => number;
}

export function useMotifEditSlice(deps: MotifEditSliceDeps) {
  const {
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
    getBpm,
  } = deps;

  function hasFactTime(n: Note): boolean {
    return typeof n.start_sec === 'number' && typeof n.end_sec === 'number' && n.end_sec > n.start_sec;
  }

  function motifFactSpan(m: Motif): { minStart: number; maxEnd: number } | null {
    let minStart = Number.POSITIVE_INFINITY;
    let maxEnd = Number.NEGATIVE_INFINITY;
    for (const n of m.notes) {
      if (hasFactTime(n)) {
        if (n.start_sec! < minStart) minStart = n.start_sec!;
        if (n.end_sec! > maxEnd) maxEnd = n.end_sec!;
      }
    }
    return Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart
      ? { minStart, maxEnd }
      : null;
  }

  /**
   * 按动机顺序重排事实层时间戳（完整保留动机内部偏移与鼓组并发敲击），
   * 确保复制、换序或时值缩放后的 MIDI 动机播放时不发生时间重叠。
   */
  function repackMotifFactTimings() {
    if (!motifs.value.some((m) => m.notes.some(hasFactTime))) return;
    const secPerBeat = 60 / Math.max(1, getBpm());
    let cursorSec = 0;
    for (const m of motifs.value) {
      const span = motifFactSpan(m);
      if (span) {
        const shift = cursorSec - span.minStart;
        if (Math.abs(shift) > 0.001) {
          for (const n of m.notes) {
            if (hasFactTime(n)) {
              n.start_sec = Math.max(0, Math.round((n.start_sec! + shift) * 1000) / 1000);
              n.end_sec = Math.max(n.start_sec + 0.03, Math.round((n.end_sec! + shift) * 1000) / 1000);
            }
          }
        }
        cursorSec += Math.max(0.05, span.maxEnd - span.minStart);
      } else {
        for (const n of m.notes) {
          cursorSec += noteDurationInBeats(n.duration, n.is_dotted, n.is_triplet) * secPerBeat;
        }
      }
    }
  }

  /**
   * 当用户在 MIDI 导入的动机内修改单音顺序或时值时，按符号拍数重新推算该动机内部时间戳，
   * 并顺延下游动机起止时间保持全局连续。
   */
  function retimeMotifFromSymbolicDurations(motif: Motif) {
    if (!motif.notes.some(hasFactTime)) return;
    const secPerBeat = 60 / Math.max(1, getBpm());
    const span = motifFactSpan(motif);
    let t = span ? span.minStart : 0;
    for (const n of motif.notes) {
      const durSec = Math.max(0.03, noteDurationInBeats(n.duration, n.is_dotted, n.is_triplet) * secPerBeat);
      n.start_sec = Math.round(t * 1000) / 1000;
      n.end_sec = Math.round((t + durSec) * 1000) / 1000;
      t += durSec;
    }
    repackMotifFactTimings();
  }

  /** 选中音符（支持 Shift 连续多选与即时试听发声） */
  function selectNote(noteId: string | null, opts: { shift?: boolean; audition?: boolean } = {}) {
    if (!noteId) {
      selectedNoteIds.value = [];
      selectedMotifId.value = null;
      return;
    }
    selectedMotifId.value = null;
    if (opts.shift && primaryNoteId.value) {
      const allIds = motifs.value.flatMap((m) => m.notes.map((n) => n.id));
      const a = allIds.indexOf(primaryNoteId.value);
      const b = allIds.indexOf(noteId);
      if (a !== -1 && b !== -1) {
        const [start, end] = a < b ? [a, b] : [b, a];
        selectedNoteIds.value = allIds.slice(start, end + 1);
      } else {
        selectedNoteIds.value = [noteId];
      }
    } else {
      selectedNoteIds.value = [noteId];
    }

    if (opts.audition) {
      for (const m of motifs.value) {
        const found = m.notes.find((n) => n.id === noteId);
        if (found) {
          audioEngine.auditionNote(found, instrument.value);
          break;
        }
      }
    }
  }

  /** 跨动机导航到上一个或下一个可见音符（浏览态自动跳过休止与延音） */
  function selectAdjacentNote(delta: -1 | 1) {
    const ctx = selectedContext.value;
    if (!ctx) return;
    const candidates = motifs.value.flatMap((m) =>
      isEditing.value ? m.notes : m.notes.filter((n) => !n.is_rest && !n.is_sustain),
    );
    const idx = candidates.findIndex((n) => n.id === ctx.note.id);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= candidates.length) return;
    selectNote(candidates[nextIdx].id, { audition: true });
  }

  function selectMotif(motifId: string) {
    selectedNoteIds.value = [];
    selectedMotifId.value = motifId;
    inspectorTab.value = 'motif';
  }

  function selectAllInActiveMotif() {
    const target = activeMotif.value ?? motifs.value.find((m) => m.notes.length > 0) ?? null;
    if (!target || target.notes.length === 0) return;
    selectedMotifId.value = null;
    selectedNoteIds.value = target.notes.map((n) => n.id);
    inspectorTab.value = 'note';
  }

  function extendNoteSelection(delta: -1 | 1) {
    const ctx = selectedContext.value;
    if (!ctx) return;
    const notes = ctx.motif.notes;
    if (notes.length <= 1) return;
    const indices = selectedNoteIds.value
      .map((id) => notes.findIndex((n) => n.id === id))
      .filter((i) => i >= 0);
    if (indices.length === 0) return;
    const minIdx = Math.min(...indices);
    const maxIdx = Math.max(...indices);
    const nextIdx = delta < 0 ? Math.max(0, minIdx - 1) : Math.min(notes.length - 1, maxIdx + 1);
    const nextId = notes[nextIdx]?.id;
    if (nextId && !selectedNoteIds.value.includes(nextId)) {
      selectedNoteIds.value = [...selectedNoteIds.value, nextId];
    }
  }

  function setSelectedNotes(noteIds: string[]) {
    selectedMotifId.value = null;
    selectedNoteIds.value = noteIds;
  }

  /** 将分词后的歌词按指定范围依次填入音符 */
  function batchFillLyrics(opts: {
    tokens: string[];
    scope: 'fromSelection' | 'activeMotif' | 'wholePhrase';
    skipRestsAndSustains?: boolean;
  }): number {
    const { tokens, scope, skipRestsAndSustains = true } = opts;
    if (tokens.length === 0 || motifs.value.length === 0) return 0;

    const nextMotifs = clone(motifs.value);
    const targets: Note[] = [];

    if (scope === 'fromSelection' && primaryNoteId.value) {
      let started = false;
      for (const m of nextMotifs) {
        for (const n of m.notes) {
          if (n.id === primaryNoteId.value) started = true;
          if (!started) continue;
          if (skipRestsAndSustains && (n.is_rest || n.is_sustain)) continue;
          targets.push(n);
        }
      }
    } else if (scope === 'activeMotif') {
      const targetMotifId = activeMotif.value?.id ?? nextMotifs[0]?.id;
      const m = nextMotifs.find((it) => it.id === targetMotifId);
      if (m) {
        for (const n of m.notes) {
          if (skipRestsAndSustains && (n.is_rest || n.is_sustain)) continue;
          targets.push(n);
        }
      }
    } else {
      for (const m of nextMotifs) {
        for (const n of m.notes) {
          if (skipRestsAndSustains && (n.is_rest || n.is_sustain)) continue;
          targets.push(n);
        }
      }
    }

    const fillCount = Math.min(targets.length, tokens.length);
    if (fillCount === 0) return 0;
    for (let i = 0; i < fillCount; i++) {
      targets[i].lyric = tokens[i].slice(0, 40);
    }
    motifs.value = nextMotifs;
    return fillCount;
  }

  function clearLyrics(scope: 'activeMotif' | 'wholePhrase'): number {
    if (motifs.value.length === 0) return 0;
    const nextMotifs = clone(motifs.value);
    let cleared = 0;
    const targetMotifId =
      scope === 'activeMotif' ? (activeMotif.value?.id ?? nextMotifs[0]?.id) : null;
    for (const m of nextMotifs) {
      if (targetMotifId && m.id !== targetMotifId) continue;
      for (const n of m.notes) {
        if (n.lyric) {
          n.lyric = '';
          cleared++;
        }
      }
    }
    if (cleared > 0) {
      motifs.value = nextMotifs;
    }
    return cleared;
  }

  function addMotif(role?: VoiceRole) {
    const targetRole: VoiceRole = role ?? voiceRole.value;
    if (role && role !== voiceRole.value) {
      voiceRole.value = role;
      const nextInst: InstrumentId =
        role === 'drums'
          ? 'drum_kit'
          : instrument.value === 'drum_kit'
            ? 'grand_piano'
            : instrument.value;
      instrument.value = nextInst;
      void audioEngine.loadInstrument(nextInst);
      if (activePhraseId.value) {
        const patch: Partial<PhraseViewSettings> = {
          voice_role: role,
          instrument: nextInst,
        };
        phraseSettingsMap.value = {
          ...phraseSettingsMap.value,
          [activePhraseId.value]: {
            ...(phraseSettingsMap.value[activePhraseId.value] ?? {}),
            ...patch,
          },
        };
        void editorApi.updatePhraseSettings(activePhraseId.value, patch).catch(() => {});
      }
    }
    const m =
      targetRole === 'drums'
        ? createDefaultMotif({
            name: '鼓组节奏',
            group_name: '架子鼓',
            group_color: DRUM_PART_META.snare.color,
            notes: [createDefaultDrumNote('kick', 8)],
          })
        : createDefaultMotif();
    motifs.value.push(m);
    selectedNoteIds.value = [m.notes[0].id];
    audioEngine.auditionNote(m.notes[0], targetRole === 'drums' ? 'drum_kit' : instrument.value);
  }

  function deleteMotif(motifId: string) {
    motifs.value = motifs.value.filter((m) => m.id !== motifId);
    repackMotifFactTimings();
    selectedNoteIds.value = [];
  }

  /** 在当前选区前/后插入音符（自动继承鼓轨/旋律角色与时值） */
  function insertNoteAroundSelection(position: 'before' | 'after') {
    const isDrumMode =
      voiceRole.value === 'drums' || Boolean(selectedContext.value?.note.drum_part);
    const inheritedPart: DrumPart = selectedContext.value?.note.drum_part ?? 'kick';
    const newNote = isDrumMode
      ? createDefaultDrumNote(inheritedPart, selectedContext.value?.note.duration ?? 8)
      : createDefaultNote();
    if (selectedContext.value) {
      const { motif, note } = selectedContext.value;
      const idx = motif.notes.findIndex((n) => n.id === note.id);
      if (!isDrumMode) {
        newNote.height = note.height;
        newNote.melody = note.melody;
      } else if (note.drum_part) {
        newNote.height = note.height;
      }
      newNote.duration = note.duration;
      motif.notes.splice(position === 'before' ? idx : idx + 1, 0, newNote);
      retimeMotifFromSymbolicDurations(motif);
    } else if (motifs.value.length > 0) {
      const targetMotif = activeMotif.value ?? motifs.value[motifs.value.length - 1];
      if (position === 'before') {
        targetMotif.notes.unshift(newNote);
      } else {
        targetMotif.notes.push(newNote);
      }
      retimeMotifFromSymbolicDurations(targetMotif);
    } else {
      const m = isDrumMode
        ? createDefaultMotif({
            name: '鼓组节奏',
            group_name: '架子鼓',
            group_color: DRUM_PART_META.snare.color,
            notes: [newNote],
          })
        : createDefaultMotif({ notes: [newNote] });
      motifs.value.push(m);
    }
    selectedNoteIds.value = [newNote.id];
    audioEngine.auditionNote(newNote, isDrumMode ? 'drum_kit' : instrument.value);
  }

  function addNoteAfterSelection() {
    insertNoteAroundSelection('after');
  }

  function addNoteBeforeSelection() {
    insertNoteAroundSelection('before');
  }

  function deleteSelectedNotes() {
    if (selectedNoteIds.value.length === 0) return;
    const toRemove = new Set(selectedNoteIds.value);
    for (const m of motifs.value) {
      m.notes = m.notes.filter((n) => !toRemove.has(n.id));
    }
    motifs.value = motifs.value.filter((m) => m.notes.length > 0);
    selectedNoteIds.value = [];
  }

  /** 批量更新选中音符属性（改音高时自动同步事实层 midi，改时值时重排时间戳） */
  function batchUpdateSelectedNotes(patch: Partial<Note>, audition = false) {
    if (selectedNoteIds.value.length === 0) return;
    const targets = new Set(selectedNoteIds.value);
    const hasPitchEdit =
      patch.melody !== undefined ||
      patch.octave !== undefined ||
      patch.accidental !== undefined ||
      patch.is_rest !== undefined;
    const hasDurationEdit =
      patch.duration !== undefined ||
      patch.is_dotted !== undefined ||
      patch.is_triplet !== undefined;
    const touchedDurationMotifs = new Set<Motif>();
    let firstUpdated: Note | null = null;
    for (const m of motifs.value) {
      for (const n of m.notes) {
        if (!targets.has(n.id)) continue;
        if (hasDurationEdit && hasFactTime(n)) {
          touchedDurationMotifs.add(m);
        }
        if (hasPitchEdit) {
          const { melody: pMel, octave: pOct, accidental: pAcc, is_rest: pRest, ...restPatch } = patch;
          Object.assign(n, restPatch);
          if (pRest === true || pMel === 0) {
            n.is_rest = true;
            n.melody = 0;
            delete n.midi;
            delete n.drum_part;
          } else if (pMel !== undefined || pOct !== undefined || pAcc !== undefined || pRest === false) {
            const cur = getNoteDisplayPitch(n, notationMode.value, keySignature.value);
            const nextMelody = pMel !== undefined ? pMel : cur.melody || 1;
            const nextOctave: Note['octave'] | number =
              pOct !== undefined ? pOct : cur.octaveOffset;
            const nextAcc =
              pAcc !== undefined ? pAcc : pMel !== undefined ? 'default' : cur.accidental;
            const nextMidi = notationPitchToMidi(
              nextMelody,
              nextOctave,
              nextAcc,
              notationMode.value,
              keySignature.value,
            );
            const fixed = midiToFixedDo(nextMidi);
            n.midi = nextMidi;
            n.melody = fixed.melody;
            n.octave = fixed.octave;
            n.accidental = fixed.accidental;
            n.is_rest = false;
          }
        } else {
          Object.assign(n, patch);
        }
        if (!firstUpdated) firstUpdated = n;
      }
    }
    if (touchedDurationMotifs.size > 0) {
      for (const m of touchedDurationMotifs) {
        retimeMotifFromSymbolicDurations(m);
      }
    }
    if (audition && firstUpdated) {
      audioEngine.auditionNote(firstUpdated, instrument.value);
    }
  }

  /** 批量升降选中旋律音符的八度（限制在 -3..+3 范围内） */
  function batchShiftSelectedNoteOctaves(delta: number) {
    if (selectedNoteIds.value.length === 0 || delta === 0) return;
    const targets = new Set(selectedNoteIds.value);
    let firstUpdated: Note | null = null;
    for (const m of motifs.value) {
      for (const n of m.notes) {
        if (!targets.has(n.id) || n.is_rest || n.drum_part) continue;
        const cur = getNoteDisplayPitch(n, notationMode.value, keySignature.value);
        const nextOct = Math.max(-3, Math.min(3, cur.octaveOffset + delta));
        if (nextOct === cur.octaveOffset) continue;
        const nextMidi = notationPitchToMidi(
          cur.melody || 1,
          nextOct,
          cur.accidental,
          notationMode.value,
          keySignature.value,
        );
        const fixed = midiToFixedDo(nextMidi);
        n.midi = nextMidi;
        n.melody = fixed.melody;
        n.octave = fixed.octave;
        n.accidental = fixed.accidental;
        if (!firstUpdated) firstUpdated = n;
      }
    }
    if (firstUpdated) {
      audioEngine.auditionNote(firstUpdated, instrument.value);
    }
  }

  /** 批量微调选中音符视觉高度（若选中整个动机全部音符，则整体平移 group_height） */
  function batchShiftSelectedNoteHeights(delta: number) {
    if (selectedNoteIds.value.length === 0 || delta === 0) return;
    const targets = new Set(selectedNoteIds.value);
    const selectedNotes: Note[] = [];
    let matchedMotif: Motif | null = null;
    let isWholeMotifSelected = false;

    for (const m of motifs.value) {
      const hits = m.notes.filter((n) => targets.has(n.id));
      if (hits.length > 0) {
        selectedNotes.push(...hits);
        if (hits.length === m.notes.length && selectedNotes.length === hits.length && m.notes.length > 1) {
          matchedMotif = m;
          isWholeMotifSelected = true;
        } else {
          isWholeMotifSelected = false;
        }
      }
    }
    if (selectedNotes.length === 0) return;

    if (isWholeMotifSelected && matchedMotif) {
      matchedMotif.group_height = Math.max(0, Math.min(20, matchedMotif.group_height + delta));
      return;
    }

    const minH = Math.min(...selectedNotes.map((n) => n.height));
    const maxH = Math.max(...selectedNotes.map((n) => n.height));
    const clampedDelta = Math.max(-minH, Math.min(20 - maxH, delta));
    if (clampedDelta === 0) return;

    for (const n of selectedNotes) {
      n.height += clampedDelta;
    }
  }

  function batchUpdateSelectedDrumPart(part: DrumPart) {
    const targets = new Set(selectedNoteIds.value);
    if (targets.size === 0) return;
    const meta = DRUM_PART_META[part];
    let firstUpdated: Note | null = null;
    for (const m of motifs.value) {
      for (const n of m.notes) {
        if (!targets.has(n.id)) continue;
        n.drum_part = part;
        n.is_rest = false;
        n.melody = 0;
        n.color = '';
        n.height = meta.defaultHeight;
        n.midi = meta.gmMidi;
        if (!firstUpdated) firstUpdated = n;
      }
    }
    if (firstUpdated) {
      audioEngine.auditionNote(firstUpdated, 'drum_kit');
    }
  }

  function setMotifGroupColor(motifId: string, color: string, clearNoteOverrides = true) {
    const target = motifs.value.find((m) => m.id === motifId);
    if (!target) return;
    target.group_color = color;
    if (clearNoteOverrides) {
      for (const n of target.notes) {
        n.color = '';
      }
    }
  }

  function setMotifGroupImage(motifId: string, imageUrl: string, clearNoteOverrides = false) {
    const target = motifs.value.find((m) => m.id === motifId);
    if (!target) return;
    target.group_image_url = imageUrl;
    if (clearNoteOverrides) {
      for (const n of target.notes) {
        n.image_url = '';
      }
    }
  }

  function applyDrumTonalColorForSelection(baseColor: string) {
    const targets = new Set(selectedNoteIds.value);
    if (targets.size === 0) {
      if (activeMotif.value) {
        setMotifGroupColor(activeMotif.value.id, baseColor, true);
      }
      return;
    }
    for (const m of motifs.value) {
      if (m.notes.some((n) => targets.has(n.id))) {
        m.group_color = baseColor;
        for (const n of m.notes) {
          n.color = '';
        }
      }
    }
  }

  function clearMotifGhost(motifId?: string) {
    if (motifId) {
      const next = { ...motifGhosts.value };
      delete next[motifId];
      motifGhosts.value = next;
    } else {
      motifGhosts.value = {};
    }
  }

  /** 执行动机乐理变换（倒影/逆行前自动记录幽灵轮廓以便教学对比） */
  function transformMotifById(
    motifId: string,
    op: 'up' | 'down' | 'invert' | 'retrograde' | 'double' | 'half',
  ) {
    const idx = motifs.value.findIndex((m) => m.id === motifId);
    if (idx === -1) return;
    const current = motifs.value[idx];
    if (op === 'invert' || op === 'retrograde') {
      motifGhosts.value = {
        ...motifGhosts.value,
        [motifId]: {
          notes: clone(current.notes),
          group_height: current.group_height,
          group_color: current.group_color,
          op,
          label: op === 'invert' ? '倒影前原形' : '逆行前原形',
        },
      };
      showGhostOverlay.value = true;
    }
    let next = current;
    if (op === 'up') next = transposeMotif(current, 1);
    if (op === 'down') next = transposeMotif(current, -1);
    if (op === 'invert') next = invertMotif(current);
    if (op === 'retrograde') next = retrogradeMotif(current);
    if (op === 'double') next = scaleMotifDuration(current, 2);
    if (op === 'half') next = scaleMotifDuration(current, 0.5);
    motifs.value[idx] = next;
    if (op === 'double' || op === 'half') {
      repackMotifFactTimings();
    }
  }

  function importMotifFromLibrary(sourceMotif: Motif, insertAfterMotifId?: string) {
    const copy: Motif = {
      ...clone(sourceMotif),
      id: uid('mot'),
      name: `${sourceMotif.name || '动机'} (复制)`,
      notes: sourceMotif.notes.map((n) => ({ ...n, id: uid('note') })),
    };
    if (insertAfterMotifId) {
      const idx = motifs.value.findIndex((m) => m.id === insertAfterMotifId);
      if (idx !== -1) {
        motifs.value.splice(idx + 1, 0, copy);
      } else {
        motifs.value.push(copy);
      }
    } else {
      motifs.value.push(copy);
    }
    repackMotifFactTimings();
    if (copy.notes[0]) {
      selectedNoteIds.value = [copy.notes[0].id];
    }
  }

  function duplicateMotif(sourceMotifId: string, insertAfterMotifId?: string) {
    const source = motifs.value.find((m) => m.id === sourceMotifId);
    if (!source) return;
    importMotifFromLibrary(source, insertAfterMotifId);
  }

  function appendMotifNotes(
    sourceMotifId: string,
    targetMotifId?: string,
    anchorNoteId?: string,
    position: 'before' | 'after' = 'after',
  ): number {
    const source = motifs.value.find((m) => m.id === sourceMotifId);
    if (!source || source.notes.length === 0) return 0;

    const target =
      (targetMotifId ? motifs.value.find((m) => m.id === targetMotifId) : null) ??
      activeMotif.value;
    if (!target) return 0;

    const clonedNotes = source.notes.map((n) => ({
      ...clone(n),
      id: uid('note'),
    }));

    const anchorIdx = anchorNoteId
      ? target.notes.findIndex((n) => n.id === anchorNoteId)
      : -1;
    if (anchorIdx !== -1) {
      target.notes.splice(position === 'before' ? anchorIdx : anchorIdx + 1, 0, ...clonedNotes);
    } else if (position === 'before') {
      target.notes.unshift(...clonedNotes);
    } else {
      target.notes.push(...clonedNotes);
    }
    retimeMotifFromSymbolicDurations(target);

    selectedMotifId.value = null;
    selectedNoteIds.value = clonedNotes.map((n) => n.id);
    inspectorTab.value = 'note';
    return clonedNotes.length;
  }

  /** 从本曲其他乐句异步复制全部动机到当前乐句（返回后校验乐句与编辑态避免串写） */
  async function copyMotifsFromPhrase(sourcePhraseId: string) {
    const targetPhraseId = activePhraseId.value;
    if (!targetPhraseId || !sourcePhraseId) return;
    const sourceMotifs = await editorApi.getMotifs(sourcePhraseId);
    if (sourceMotifs.length === 0) return;
    if (activePhraseId.value !== targetPhraseId || !isEditing.value) return;

    const copies = sourceMotifs.map((m) => ({
      ...clone(m),
      id: uid('mot'),
      notes: m.notes.map((n) => ({ ...n, id: uid('note') })),
    }));
    motifs.value.push(...copies);
    repackMotifFactTimings();
    if (copies[0]?.notes[0]) {
      selectedNoteIds.value = [copies[0].notes[0].id];
    }
  }

  function shiftMotifVisualHeight(motifId: string, delta: number) {
    const target = motifs.value.find((m) => m.id === motifId);
    if (!target) return;
    target.group_height = Math.max(0, Math.min(20, target.group_height + delta));
  }

  /** 调整动机横向排列顺序并顺延重排事实层时间 */
  function reorderMotif(motifId: string, targetIndex: number) {
    const fromIdx = motifs.value.findIndex((m) => m.id === motifId);
    const toIdx = Math.max(0, Math.min(motifs.value.length - 1, targetIndex));
    if (fromIdx === -1 || fromIdx === toIdx) return;
    const [moved] = motifs.value.splice(fromIdx, 1);
    motifs.value.splice(toIdx, 0, moved);
    repackMotifFactTimings();
  }

  /** 调整动机内部单音顺序并重算符号时值时间戳 */
  function reorderNoteInMotif(motifId: string, noteId: string, targetIndex: number) {
    const motif = motifs.value.find((m) => m.id === motifId);
    if (!motif) return;
    const fromIdx = motif.notes.findIndex((n) => n.id === noteId);
    const toIdx = Math.max(0, Math.min(motif.notes.length - 1, targetIndex));
    if (fromIdx === -1 || fromIdx === toIdx) return;
    const [moved] = motif.notes.splice(fromIdx, 1);
    motif.notes.splice(toIdx, 0, moved);
    retimeMotifFromSymbolicDurations(motif);
  }

  return {
    selectNote,
    selectAdjacentNote,
    selectMotif,
    selectAllInActiveMotif,
    extendNoteSelection,
    setSelectedNotes,
    batchFillLyrics,
    clearLyrics,
    addMotif,
    deleteMotif,
    addNoteAfterSelection,
    addNoteBeforeSelection,
    deleteSelectedNotes,
    batchUpdateSelectedNotes,
    batchShiftSelectedNoteOctaves,
    batchShiftSelectedNoteHeights,
    batchUpdateSelectedDrumPart,
    applyDrumTonalColorForSelection,
    clearMotifGhost,
    transformMotifById,
    importMotifFromLibrary,
    duplicateMotif,
    appendMotifNotes,
    copyMotifsFromPhrase,
    shiftMotifVisualHeight,
    reorderMotif,
    reorderNoteInMotif,
    setMotifGroupColor,
    setMotifGroupImage,
  };
}
