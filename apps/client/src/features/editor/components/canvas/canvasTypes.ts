/**
 * 画布引擎共享类型定义：
 * 集中约束缩放度量、主轨/叠加轨定位音符、鼓轴脉冲杆、音程标注、幽灵轮廓、
 * 60fps 播放关键帧、拖拽状态机与 DOM 句柄注册表结构。
 */
import type { DrumPart, Motif, Note, VoiceRole } from '@music-analysis/shared';

/** 随 canvasZoom 等比缩放后的全局画布几何像素度量 */
export interface ZoomMetrics {
  z: number;
  noteSize: number;
  noteStepX: number;
  motifGapX: number;
  startPaddingX: number;
  heightStepPx: number;
  baseTopOffset: number;
  rippleSafeTop: number;
  rippleSafeBottom: number;
  strokeWidth: number;
  stemAnchorR: number;
  labelFontPx: number;
  ovLabelFontPx: number;
  octaveDotPx: number;
  ovOctaveDotPx: number;
  drumPxPerBeat: number;
}

export interface PositionedNote {
  note: Note;
  motif: Motif;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  imageUrl: string;
  displayLabel: string;
  displayOctave: Note['octave'];
  displayOctaveOffset: number;
  voiceRole: VoiceRole;
  drumPart?: DrumPart;
  labelAbove: boolean;
}

export interface DrumAxisLine {
  motifId: string;
  x1: number;
  x2: number;
  y: number;
  color: string;
}

export interface DrumPulseStem {
  id: string;
  noteId: string;
  motifId: string;
  x: number;
  y1: number;
  y2: number;
  color: string;
}

export interface IntervalSegment {
  id: string;
  motifId: string;
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  label: string;
  isLeap: boolean;
}

export interface OverlayPositionedNote {
  note: Note;
  motifId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  size: number;
  color: string;
  motifColor: string;
  imageUrl: string;
  displayLabel: string;
  displayOctave: Note['octave'];
  displayOctaveOffset: number;
  voiceRole: VoiceRole;
  drumPart?: DrumPart;
  labelAbove: boolean;
}

export interface OverlayContour {
  motifId: string;
  points: string;
  color: string;
  minX: number;
  maxX: number;
}

export interface OverlayMotifHeader {
  motif: Motif;
  x: number;
  width: number;
}

export interface OverlayLaneLayout {
  phraseId: string;
  title: string;
  color: string;
  voiceRole: VoiceRole;
  laneTop: number;
  contours: OverlayContour[];
  drumAxes: DrumAxisLine[];
  drumStems: DrumPulseStem[];
  headers: OverlayMotifHeader[];
  notes: OverlayPositionedNote[];
}

export interface VisibleOverlayLane extends OverlayLaneLayout {
  visibleNotes: OverlayPositionedNote[];
  visibleHeaders: OverlayMotifHeader[];
  visibleContours: OverlayContour[];
  visibleDrumAxes: DrumAxisLine[];
  visibleDrumStems: DrumPulseStem[];
}

export interface GhostContour {
  motifId: string;
  color: string;
  points: string;
  label: string;
  dots: Array<{ x: number; y: number }>;
}

export interface LineProgressInfo {
  lineKey: string;
  frac: number;
  x: number;
  y: number;
}

export interface FluidKeyframe {
  t: number;
  frac: number;
  x: number;
  y: number;
}

export interface FluidLineTrack {
  key: string;
  kind: 'contour' | 'axis';
  keyframes: FluidKeyframe[];
}

export interface ConstellationArcSegment {
  color: string;
  t2: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  nx: number;
  ny: number;
  len: number;
  isLast: boolean;
}

export interface OrbKeyframe {
  noteKey: string;
  t: number;
  endT: number;
  x: number;
  y: number;
  centerY: number;
  radius: number;
  color: string;
}

export interface OrbTrack {
  id: string;
  color: string;
  keyframes: OrbKeyframe[];
  maxNoteDurSec: number;
}

export interface OrbMeltHandle {
  group: SVGElement;
  glazePath: Element | null;
  rimPath: Element | null;
}

export interface FireflyHandle {
  group: SVGElement;
  glowTrail: Element | null;
  ribbonTrail: Element | null;
  filamentTrail: Element | null;
  headG: SVGElement | null;
  motes: [SVGCircleElement | null, SVGCircleElement | null, SVGCircleElement | null];
}

export interface ConstellationArcSlotHandle {
  group: SVGElement;
  glow: Element | null;
  core: Element | null;
}

export interface DraggingState {
  type: 'note' | 'motif' | 'motif-height';
  id: string;
  motifId?: string;
  clickedNoteId?: string;
  startX?: number;
  grabOffsetX?: number;
  dragVisualOffsetX?: number;
  dragVisualOffsetY?: number;
  pendingHeightDelta?: number;
  liveHeightMutated?: boolean;
  startY: number;
  startHeight: number;
  noteAxis?: 'pending' | 'vertical' | 'horizontal';
  noteStartHeights?: Map<string, number>;
  moved: boolean;
  wasAlreadySelected?: boolean;
}

export interface SettlingItem {
  id: string;
  offsetX: number;
  active: boolean;
}
