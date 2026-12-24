/**
 * 画布纯数学几何布局构建器（零 Vue 响应式依赖）：
 * 负责计算主声部与各叠加/分轨泳道的音符球坐标、鼓组中轴线与脉冲杆、
 * 旋律轮廓线进度映射、音程跨度标签与倒影/逆行幽灵轮廓。
 */
import {
  DEFAULT_DRUM_BASE_COLOR,
  DRUM_AXIS_LEVEL,
  DRUM_PART_META,
  getNoteDisplayPitch,
  noteDurationInBeats,
  resolveDrumNoteColor,
  type Motif,
  type Note,
  type VoiceRole,
} from '@music-analysis/shared';
import type { MotifGhost, OverlayTrack } from '../../stores/slices/editorHelpers';
import type {
  DrumAxisLine,
  DrumPulseStem,
  GhostContour,
  IntervalSegment,
  LineProgressInfo,
  OverlayContour,
  OverlayLaneLayout,
  OverlayMotifHeader,
  OverlayPositionedNote,
  PositionedNote,
  ZoomMetrics,
} from './canvasTypes';

/** 画布纵向高度档位上限（0..20） */
export const MAX_HEIGHT = 20;

const SEMITONE_BY_DEGREE = [0, 0, 2, 4, 5, 7, 9, 11] as const;

function noteToSemitone(note: Note): number | null {
  if (note.is_rest || note.melody === 0) return null;
  const base = SEMITONE_BY_DEGREE[note.melody] ?? 0;
  const octOffset = note.octave === 'low' ? -12 : note.octave === 'high' ? 12 : 0;
  const accOffset = note.accidental === 'sharp' ? 1 : note.accidental === 'flat' ? -1 : 0;
  return base + octOffset + accOffset;
}

function getMotifsLevelRange(
  motifsList: Motif[],
  includeAll: boolean,
  includeAxisLevel?: number,
): { min: number; max: number } {
  let min = MAX_HEIGHT;
  let max = 0;
  let count = 0;
  for (const m of motifsList) {
    for (const n of m.notes) {
      if (!includeAll && (n.is_rest || n.is_sustain)) continue;
      const lvl = Math.min(MAX_HEIGHT, n.height + m.group_height);
      if (lvl < min) min = lvl;
      if (lvl > max) max = lvl;
      count++;
    }
    if (includeAxisLevel !== undefined && m.notes.length > 0) {
      const axisLvl = Math.min(MAX_HEIGHT, includeAxisLevel + m.group_height);
      if (axisLvl < min) min = axisLvl;
      if (axisLvl > max) max = axisLvl;
    }
  }
  return count > 0 ? { min, max } : { min: 0, max: 0 };
}

export interface MainLayoutParams {
  motifs: Motif[];
  motifGhosts: Record<string, MotifGhost>;
  zoomMetrics: ZoomMetrics;
  unified: { pxPerBeat: number } | null;
  mainRole: VoiceRole;
  bpm: number;
  isEditing: boolean;
  isSplitMode: boolean;
  isMinimal: boolean;
  showAnnotations: boolean;
  isRecordingStage: boolean;
  viewportHeight: number;
  notationMode: 'fixed' | 'movable';
  keySignature: string;
}

/** 计算主声部全部动机/音符坐标、轮廓线进度映射、鼓轴脉冲杆与音程标签 */
export function computeMainLayout(params: MainLayoutParams) {
  const {
    motifs,
    motifGhosts,
    zoomMetrics,
    unified,
    mainRole,
    bpm,
    isEditing,
    isSplitMode,
    isMinimal,
    showAnnotations,
    isRecordingStage,
    viewportHeight: vh,
    notationMode,
    keySignature,
  } = params;
  const {
    z,
    noteSize,
    noteStepX,
    motifGapX,
    startPaddingX,
    heightStepPx,
    baseTopOffset,
    rippleSafeTop,
    rippleSafeBottom,
    drumPxPerBeat,
  } = zoomMetrics;
  const isDrumMain = mainRole === 'drums';
  const hasVisibleAnnotations =
    !isMinimal && showAnnotations && motifs.some((m) => Boolean(m.annotation?.trim()));

  const splitMainTop = isMinimal
    ? rippleSafeTop
    : hasVisibleAnnotations
      ? Math.max(92, Math.round(92 * z))
      : Math.max(72, baseTopOffset);
  const splitLaneTop = isMinimal ? Math.max(36, Math.round(40 * z)) : Math.max(66, Math.round(66 * z));
  const splitInnerBottomPad = isMinimal
    ? noteSize + Math.round(12 * z)
    : noteSize + Math.round(18 * z);
  const splitFinalBottomPad = noteSize + rippleSafeBottom;

  const splitStepPx = heightStepPx;
  const mainStepPx = heightStepPx;

  const mainTopOffset = isSplitMode
    ? splitMainTop
    : isMinimal
      ? rippleSafeTop
      : hasVisibleAnnotations
        ? Math.max(92, Math.round(92 * z))
        : Math.max(72, baseTopOffset);
  const mainBottomPad = noteSize + rippleSafeBottom;

  const fullNaturalHeight = mainTopOffset + MAX_HEIGHT * heightStepPx + mainBottomPad;
  const shouldTrimSingleBounds =
    !isSplitMode && !isEditing && isRecordingStage && vh > 180 && fullNaturalHeight > vh;
  const mainRange =
    isSplitMode || shouldTrimSingleBounds
      ? getMotifsLevelRange(motifs, isEditing, isDrumMain ? DRUM_AXIS_LEVEL : undefined)
      : { min: 0, max: MAX_HEIGHT };

  const items: PositionedNote[] = [];
  const noteToMotifMap = new Map<string, string>();
  const motifContours: Array<{ motifId: string; color: string; points: string; minX: number; maxX: number }> = [];
  const drumAxes: DrumAxisLine[] = [];
  const drumStems: DrumPulseStem[] = [];
  const mainContourProgress = new Map<string, LineProgressInfo>();
  const mainAxisProgress = new Map<string, LineProgressInfo>();
  const motifHeaders: Array<{ motif: Motif; x: number; width: number }> = [];
  const intervalSegments: IntervalSegment[] = [];
  const ghostContours: GhostContour[] = [];
  const mainBeatPoints: Array<{ beat: number; x: number }> = [];

  let beatCursor = 0;
  let cursorX = startPaddingX;

  for (const motif of motifs) {
    const motifStartBeat = beatCursor;
    let motifMinX = Infinity;
    let motifMaxX = -Infinity;
    let drumFirstCx = Infinity;
    let drumLastCx = -Infinity;
    const contourPoints: string[] = [];
    const contourCoords: Array<{ noteId: string; cx: number; cy: number }> = [];
    const drumNoteCxs: Array<{ noteId: string; cx: number }> = [];
    let prevPositioned: PositionedNote | null = null;
    let visibleCount = 0;
    const motifAxisLevel = Math.min(MAX_HEIGHT, DRUM_AXIS_LEVEL + motif.group_height);
    const motifAxisY = mainTopOffset + (mainRange.max - motifAxisLevel) * mainStepPx + noteSize / 2;

    for (const note of motif.notes) {
      const noteBeats = noteDurationInBeats(note.duration, note.is_dotted, note.is_triplet);
      const hasFactTime = typeof note.start_sec === 'number' && Number.isFinite(note.start_sec);
      const noteBeat = hasFactTime ? note.start_sec! * (bpm / 60) : beatCursor;
      const isVisible = isEditing || (!note.is_rest && !note.is_sustain);
      if (isVisible) {
        const effectiveDrumPart = note.drum_part;
        const noteRole: VoiceRole = effectiveDrumPart ? 'drums' : mainRole;

        let width = noteSize;
        let height = noteSize;
        const baseX = unified
          ? startPaddingX + noteBeat * unified.pxPerBeat
          : isDrumMain && hasFactTime
            ? startPaddingX + noteBeat * drumPxPerBeat
            : cursorX;

        if (noteRole === 'drums' && !note.is_rest) {
          const meta = effectiveDrumPart ? DRUM_PART_META[effectiveDrumPart] : DRUM_PART_META.kick;
          const size = Math.round(noteSize * meta.sizeScale);
          width = size;
          height = size;
        }

        const visualLevel = Math.min(MAX_HEIGHT, note.height + motif.group_height);
        const rawY = mainTopOffset + (mainRange.max - visualLevel) * mainStepPx;
        const x = noteRole === 'drums' ? baseX + (noteSize - width) / 2 : baseX;
        const y = rawY + (noteSize - height) / 2;

        const color =
          noteRole === 'drums'
            ? resolveDrumNoteColor(effectiveDrumPart, motif.group_color, note.color)
            : note.color || motif.group_color || '#3b82f6';
        const imageUrl = !note.is_rest ? (note.image_url || motif.group_image_url || '') : '';
        const dp = getNoteDisplayPitch(note, notationMode, keySignature);

        mainBeatPoints.push({ beat: noteBeat, x: baseX });
        const cx = x + width / 2;
        const cy = y + height / 2;
        const labelAbove = noteRole === 'drums' && !note.is_rest && cy < motifAxisY - 2;
        const positioned: PositionedNote = {
          note,
          motif,
          x,
          y,
          width,
          height,
          color,
          imageUrl,
          displayLabel: dp.label,
          displayOctave: dp.octave,
          displayOctaveOffset: dp.octaveOffset,
          voiceRole: noteRole,
          drumPart: effectiveDrumPart,
          labelAbove,
        };
        items.push(positioned);
        noteToMotifMap.set(note.id, motif.id);
        motifMinX = Math.min(motifMinX, x);
        motifMaxX = Math.max(motifMaxX, x + width);

        if (noteRole === 'drums') {
          drumFirstCx = Math.min(drumFirstCx, cx);
          drumLastCx = Math.max(drumLastCx, cx);
          drumNoteCxs.push({ noteId: note.id, cx });
          if (!note.is_rest && Math.abs(cy - motifAxisY) > 4) {
            drumStems.push({
              id: `stem-${note.id}`,
              noteId: note.id,
              motifId: motif.id,
              x: cx,
              y1: motifAxisY,
              y2: cy,
              color,
            });
          }
        } else {
          contourPoints.push(`${cx},${cy}`);
          contourCoords.push({ noteId: note.id, cx, cy });

          if (prevPositioned && prevPositioned.voiceRole !== 'drums') {
            const prevSemi = noteToSemitone(prevPositioned.note);
            const currSemi = noteToSemitone(note);
            if (prevSemi !== null && currSemi !== null) {
              const delta = currSemi - prevSemi;
              const x1 = prevPositioned.x + prevPositioned.width / 2;
              const y1 = prevPositioned.y + prevPositioned.height / 2;
              const x2 = x + width / 2;
              const y2 = y + height / 2;
              intervalSegments.push({
                id: `${prevPositioned.note.id}-${note.id}`,
                motifId: motif.id,
                color: motif.group_color || '#3b82f6',
                x1,
                y1,
                x2,
                y2,
                mx: (x1 + x2) / 2,
                my: (y1 + y2) / 2,
                label: delta > 0 ? `+${delta}` : `${delta}`,
                isLeap: Math.abs(delta) >= 3,
              });
            }
          }
        }
        prevPositioned = positioned;
        visibleCount++;
        if (unified || (isDrumMain && hasFactTime)) {
          cursorX = Math.max(cursorX, x + width + Math.round(22 * z));
        } else {
          cursorX += noteStepX;
        }
      }
      beatCursor = hasFactTime ? Math.max(beatCursor, noteBeat + noteBeats) : beatCursor + noteBeats;
    }

    if (visibleCount === 0) continue;

    const startX =
      motifMinX < Infinity
        ? motifMinX
        : unified
          ? startPaddingX + motifStartBeat * unified.pxPerBeat
          : cursorX;
    const endX =
      motifMaxX > -Infinity
        ? motifMaxX
        : unified
          ? startPaddingX + beatCursor * unified.pxPerBeat
          : cursorX;
    if (unified) {
      cursorX = Math.max(cursorX, endX + Math.round(16 * z));
    }
    motifHeaders.push({ motif, x: startX, width: Math.max(80, endX - startX) });

    if (!isDrumMain && contourPoints.length > 1) {
      const lineKey = `m:${motif.id}`;
      let totalLen = 0;
      const cumLens: number[] = [0];
      for (let i = 1; i < contourCoords.length; i++) {
        totalLen += Math.hypot(
          contourCoords[i].cx - contourCoords[i - 1].cx,
          contourCoords[i].cy - contourCoords[i - 1].cy,
        );
        cumLens.push(totalLen);
      }
      const denom = Math.max(1e-6, totalLen);
      for (let i = 0; i < contourCoords.length; i++) {
        mainContourProgress.set(`m:${contourCoords[i].noteId}`, {
          lineKey,
          frac: Math.max(0, Math.min(1, cumLens[i] / denom)),
          x: contourCoords[i].cx,
          y: contourCoords[i].cy,
        });
      }
      motifContours.push({
        motifId: motif.id,
        color: motif.group_color || '#3b82f6',
        points: contourPoints.join(' '),
        minX: startX,
        maxX: endX,
      });
    }

    if (drumFirstCx < Infinity) {
      const spanTooShort = drumLastCx - drumFirstCx < 16;
      const ax1 = spanTooShort ? drumFirstCx - 24 : drumFirstCx;
      const ax2 = spanTooShort ? drumLastCx + 24 : drumLastCx;
      const lineKey = `m:${motif.id}`;
      const axSpan = Math.max(1e-6, ax2 - ax1);
      for (const dn of drumNoteCxs) {
        mainAxisProgress.set(`m:${dn.noteId}`, {
          lineKey,
          frac: Math.max(0, Math.min(1, (dn.cx - ax1) / axSpan)),
          x: dn.cx,
          y: motifAxisY,
        });
      }
      drumAxes.push({
        motifId: motif.id,
        x1: ax1,
        x2: ax2,
        y: motifAxisY,
        color: motif.group_color || DEFAULT_DRUM_BASE_COLOR,
      });
    }

    const ghost = motifGhosts[motif.id];
    if (ghost) {
      const ghostNotes = isEditing
        ? ghost.notes
        : ghost.notes.filter((n) => !n.is_rest && !n.is_sustain);
      if (ghostNotes.length > 0) {
        const gPoints: string[] = [];
        const gDots: Array<{ x: number; y: number }> = [];
        let gxCursor = startX;
        for (const gn of ghostNotes) {
          const gLevel = Math.min(MAX_HEIGHT, gn.height + ghost.group_height);
          const gy = mainTopOffset + (MAX_HEIGHT - gLevel) * mainStepPx;
          const cx = gxCursor + noteSize / 2;
          const cy = gy + noteSize / 2;
          gPoints.push(`${cx},${cy}`);
          gDots.push({ x: cx, y: cy });
          gxCursor += noteStepX;
        }
        ghostContours.push({
          motifId: motif.id,
          color: ghost.group_color || motif.group_color || '#3b82f6',
          points: gPoints.join(' '),
          label: ghost.label,
          dots: gDots,
        });
      }
    }

    cursorX += unified || isDrumMain ? 0 : motifGapX;
  }

  const mainBaseHeight = isSplitMode
    ? mainTopOffset + Math.max(0, mainRange.max - mainRange.min) * mainStepPx + splitInnerBottomPad
    : mainTopOffset + Math.max(0, mainRange.max - mainRange.min) * mainStepPx + mainBottomPad;

  return {
    isSplitMode,
    mainTopOffset,
    mainStepPx,
    splitStepPx,
    splitLaneTop,
    splitInnerBottomPad,
    splitFinalBottomPad,
    cursorX,
    mainBaseHeight,
    mainBeatPoints,
    items,
    noteToMotifMap,
    motifContours,
    drumAxes,
    drumStems,
    mainContourProgress,
    mainAxisProgress,
    motifHeaders,
    intervalSegments,
    ghostContours,
  };
}

export interface OverlayLayoutParams {
  overlayTracks: OverlayTrack[];
  overlayLayout: 'overlay' | 'split';
  overlayAlign: 'beat' | 'index';
  isEditing: boolean;
  notationMode: 'fixed' | 'movable';
  keySignature: string;
  bpm: number;
  zoomMetrics: ZoomMetrics;
  unified: { pxPerBeat: number } | null;
  anchors: {
    mainBaseHeight: number;
    mainTopOffset: number;
    mainStepPx: number;
    splitStepPx: number;
    splitLaneTop: number;
    splitInnerBottomPad: number;
    splitFinalBottomPad: number;
  };
  mainBeatPoints: Array<{ beat: number; x: number }>;
  mainItems: PositionedNote[];
}

/** 计算全部叠加/分轨对比泳道的音符坐标、轮廓线与拍点对齐映射（使用二分 mapBeatToX） */
export function computeOverlayLanesLayout(params: OverlayLayoutParams) {
  const {
    overlayTracks,
    overlayLayout,
    overlayAlign,
    isEditing,
    notationMode,
    keySignature,
    bpm,
    zoomMetrics,
    unified,
    anchors,
    mainBeatPoints,
    mainItems,
  } = params;

  const { z, noteSize, noteStepX, startPaddingX } = zoomMetrics;
  const {
    mainBaseHeight,
    mainTopOffset,
    mainStepPx,
    splitStepPx,
    splitLaneTop,
    splitInnerBottomPad,
    splitFinalBottomPad,
  } = anchors;

  const mapBeatToX = (beat: number): number => {
    const n = mainBeatPoints.length;
    if (n === 0) return startPaddingX + beat * noteStepX;
    if (beat <= mainBeatPoints[0].beat) {
      return mainBeatPoints[0].x + (beat - mainBeatPoints[0].beat) * noteStepX;
    }
    const last = mainBeatPoints[n - 1];
    if (beat >= last.beat) {
      return last.x + (beat - last.beat) * noteStepX;
    }
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (mainBeatPoints[mid].beat <= beat) lo = mid;
      else hi = mid - 1;
    }
    const p0 = mainBeatPoints[lo];
    const p1 = mainBeatPoints[lo + 1];
    const span = Math.max(1e-6, p1.beat - p0.beat);
    return p0.x + ((beat - p0.beat) / span) * (p1.x - p0.x);
  };

  const overlayLanes: OverlayLaneLayout[] = [];
  const overlayContourProgress = new Map<string, LineProgressInfo>();
  const overlayAxisProgress = new Map<string, LineProgressInfo>();
  let maxOverlayX = 0;
  let currentSplitTop = mainBaseHeight;

  overlayTracks.forEach((track, trackIdx) => {
    const laneTop = currentSplitTop;
    const trackRole: VoiceRole = track.voiceRole ?? 'melody';
    const isDrumTrack = trackRole === 'drums';
    const isSplit = overlayLayout === 'split';
    const baseNoteSize = isSplit ? noteSize : Math.round(28 * z);
    const trackRange = isSplit
      ? getMotifsLevelRange(track.motifs, isEditing, isDrumTrack ? DRUM_AXIS_LEVEL : undefined)
      : { min: 0, max: MAX_HEIGHT };
    const laneNotes: OverlayPositionedNote[] = [];
    const contours: OverlayContour[] = [];
    const laneDrumAxes: DrumAxisLine[] = [];
    const laneDrumStems: DrumPulseStem[] = [];
    const headers: OverlayMotifHeader[] = [];
    let tBeat = 0;
    let visIdx = 0;

    for (const motif of track.motifs) {
      const motifPts: string[] = [];
      const motifCoords: Array<{ noteId: string; cx: number; cy: number }> = [];
      const laneDrumNoteCxs: Array<{ noteId: string; cx: number }> = [];
      let motifMinX = Infinity;
      let motifMaxX = -Infinity;
      let drumFirstCx = Infinity;
      let drumLastCx = -Infinity;
      const motifAxisLevel = Math.min(MAX_HEIGHT, DRUM_AXIS_LEVEL + motif.group_height);
      const motifAxisY = isSplit
        ? laneTop + splitLaneTop + (trackRange.max - motifAxisLevel) * splitStepPx + noteSize / 2
        : mainTopOffset + (MAX_HEIGHT - motifAxisLevel) * mainStepPx + noteSize / 2;

      for (const note of motif.notes) {
        const noteBeats = noteDurationInBeats(note.duration, note.is_dotted, note.is_triplet);
        const hasFactTime = typeof note.start_sec === 'number' && Number.isFinite(note.start_sec);
        const noteBeat = hasFactTime ? note.start_sec! * (bpm / 60) : tBeat;
        const isVisible = isEditing || (!note.is_rest && !note.is_sustain);
        if (isVisible) {
          const effDrumPart = note.drum_part;
          const noteRole: VoiceRole = effDrumPart ? 'drums' : trackRole;

          const baseX =
            overlayAlign === 'beat'
              ? unified
                ? startPaddingX + noteBeat * unified.pxPerBeat
                : mapBeatToX(noteBeat)
              : (mainItems[visIdx]?.x ?? startPaddingX + visIdx * noteStepX);

          let width = baseNoteSize;
          let height = baseNoteSize;
          if (noteRole === 'drums') {
            const meta = effDrumPart ? DRUM_PART_META[effDrumPart] : DRUM_PART_META.kick;
            const sz = Math.round(baseNoteSize * meta.sizeScale);
            width = sz;
            height = sz;
          }

          const x = baseX + (noteSize - width) / 2;
          const visualLevel = Math.min(MAX_HEIGHT, note.height + motif.group_height);
          const y = isSplit
            ? laneTop + splitLaneTop + (trackRange.max - visualLevel) * splitStepPx + (noteSize - height) / 2
            : mainTopOffset + (MAX_HEIGHT - visualLevel) * mainStepPx + (noteSize - height) / 2;

          const noteColor =
            noteRole === 'drums'
              ? resolveDrumNoteColor(effDrumPart, motif.group_color || track.color, note.color)
              : isSplit
                ? (note.color || motif.group_color || track.color)
                : track.color;

          const dp = getNoteDisplayPitch(note, notationMode, keySignature);
          const cx = x + width / 2;
          const cy = y + height / 2;
          const labelAbove = noteRole === 'drums' && !note.is_rest && cy < motifAxisY - 2;
          laneNotes.push({
            note,
            motifId: motif.id,
            x,
            y,
            width,
            height,
            size: height,
            color: noteColor,
            motifColor: isSplit ? (motif.group_color || track.color) : track.color,
            imageUrl: !note.is_rest ? (note.image_url || motif.group_image_url || '') : '',
            displayLabel: dp.label,
            displayOctave: dp.octave,
            displayOctaveOffset: dp.octaveOffset,
            voiceRole: noteRole,
            drumPart: effDrumPart,
            labelAbove,
          });
          if (noteRole === 'drums') {
            drumFirstCx = Math.min(drumFirstCx, cx);
            drumLastCx = Math.max(drumLastCx, cx);
            laneDrumNoteCxs.push({ noteId: note.id, cx });
            if (!note.is_rest && Math.abs(cy - motifAxisY) > 4) {
              laneDrumStems.push({
                id: `ov-stem-${track.phraseId}-${note.id}`,
                noteId: note.id,
                motifId: motif.id,
                x: cx,
                y1: motifAxisY,
                y2: cy,
                color: noteColor,
              });
            }
          } else {
            motifPts.push(`${cx},${cy}`);
            motifCoords.push({ noteId: note.id, cx, cy });
          }
          motifMinX = Math.min(motifMinX, x);
          motifMaxX = Math.max(motifMaxX, x + width);
          maxOverlayX = Math.max(maxOverlayX, x + width);
          visIdx++;
        }
        tBeat = hasFactTime ? Math.max(tBeat, noteBeat + noteBeats) : tBeat + noteBeats;
      }

      if (unified && motifMinX < Infinity) {
        motifMaxX = Math.max(
          motifMaxX,
          startPaddingX + tBeat * unified.pxPerBeat - (noteStepX - noteSize),
        );
      }
      if (!isDrumTrack && motifPts.length > 1) {
        const lineKey = `o:${track.phraseId}:${motif.id}`;
        let totalLen = 0;
        const cumLens: number[] = [0];
        for (let i = 1; i < motifCoords.length; i++) {
          totalLen += Math.hypot(
            motifCoords[i].cx - motifCoords[i - 1].cx,
            motifCoords[i].cy - motifCoords[i - 1].cy,
          );
          cumLens.push(totalLen);
        }
        const denom = Math.max(1e-6, totalLen);
        for (let i = 0; i < motifCoords.length; i++) {
          overlayContourProgress.set(`o:${track.phraseId}:${motifCoords[i].noteId}`, {
            lineKey,
            frac: Math.max(0, Math.min(1, cumLens[i] / denom)),
            x: motifCoords[i].cx,
            y: motifCoords[i].cy,
          });
        }
        contours.push({
          motifId: motif.id,
          points: motifPts.join(' '),
          color: isSplit ? (motif.group_color || track.color) : track.color,
          minX: motifMinX < Infinity ? motifMinX : 0,
          maxX: motifMaxX > -Infinity ? motifMaxX : 0,
        });
      }
      if (drumFirstCx < Infinity) {
        const spanTooShort = drumLastCx - drumFirstCx < 16;
        const ax1 = spanTooShort ? drumFirstCx - 24 : drumFirstCx;
        const ax2 = spanTooShort ? drumLastCx + 24 : drumLastCx;
        const lineKey = `o:${track.phraseId}:${motif.id}`;
        const axSpan = Math.max(1e-6, ax2 - ax1);
        for (const dn of laneDrumNoteCxs) {
          overlayAxisProgress.set(`o:${track.phraseId}:${dn.noteId}`, {
            lineKey,
            frac: Math.max(0, Math.min(1, (dn.cx - ax1) / axSpan)),
            x: dn.cx,
            y: motifAxisY,
          });
        }
        laneDrumAxes.push({
          motifId: motif.id,
          x1: ax1,
          x2: ax2,
          y: motifAxisY,
          color: isSplit ? (motif.group_color || track.color || DEFAULT_DRUM_BASE_COLOR) : track.color,
        });
      }
      if (isSplit && motifMinX < Infinity) {
        headers.push({ motif, x: motifMinX, width: Math.max(80, motifMaxX - motifMinX) });
      }
    }

    if (isSplit) {
      const laneSpan = Math.max(0, trackRange.max - trackRange.min) * splitStepPx;
      const isLastLane = trackIdx === overlayTracks.length - 1;
      currentSplitTop += splitLaneTop + laneSpan + (isLastLane ? splitFinalBottomPad : splitInnerBottomPad);
    }

    overlayLanes.push({
      phraseId: track.phraseId,
      title: track.title,
      color: track.color,
      voiceRole: trackRole,
      laneTop,
      contours,
      drumAxes: laneDrumAxes,
      drumStems: laneDrumStems,
      headers,
      notes: laneNotes,
    });
  });

  return { overlayLanes, overlayContourProgress, overlayAxisProgress, maxOverlayX, currentSplitTop };
}
