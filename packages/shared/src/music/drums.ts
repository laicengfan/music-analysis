/**
 * 架子鼓 5 鼓件领域元数据与视觉色彩工具：
 * 负责同色系 5 级明度色阶派生、鼓件中文拟声词/尺寸比例定义、
 * GM 第 10 通道 MIDI 键号映射以及声部角色自动推断。
 */
import type { DrumPart, Motif, VoiceRole } from '../schemas/music.js';

/** 鼓组默认主色（橙色系） */
export const DEFAULT_DRUM_BASE_COLOR = '#f97316';
/** 鼓组节奏水平中轴线的标准视觉高度（军鼓位于中轴线上） */
export const DRUM_AXIS_LEVEL = 10;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function normalizeHex(raw: string | undefined): string {
  const s = (raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const [, r, g, b] = s;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return DEFAULT_DRUM_BASE_COLOR;
}

function hexToHsl(hex: string): [number, number, number] {
  const clean = normalizeHex(hex);
  const r = parseInt(clean.slice(1, 3), 16) / 255;
  const g = parseInt(clean.slice(3, 5), 16) / 255;
  const b = parseInt(clean.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 100) / 100;
  const lig = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(clamp((v + m) * 255, 0, 255))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * 从单一基准主色派生 5 级同色系明度层级，区分各鼓件视觉权重：
 * - kick  (咚)：最深沉稳重的低频底座
 * - tom   (通)：中深过渡色调
 * - snare (哒)：标准锚点基准主色
 * - crash (哐)：高亮金属重音
 * - hihat (次)：轻盈通透的高频亮色
 */
export function deriveDrumPartColor(baseHex: string | undefined, part: DrumPart): string {
  const [h, s, l] = hexToHsl(baseHex || DEFAULT_DRUM_BASE_COLOR);
  const isNeutral = s < 10;
  switch (part) {
    case 'kick':
      return hslToHex(
        h - 4,
        isNeutral ? s : clamp(s + 4, 26, 92),
        clamp(l - 16, 22, 42),
      );
    case 'tom':
      return hslToHex(
        h - 2,
        isNeutral ? s : clamp(s - 6, 22, 86),
        clamp(l - 7, 30, 50),
      );
    case 'snare':
      return hslToHex(h, s, clamp(l, 40, 56));
    case 'crash':
      return hslToHex(
        h + 12,
        isNeutral ? s : clamp(s + 6, 30, 95),
        clamp(l + 11, 56, 70),
      );
    case 'hihat':
      return hslToHex(
        h + 4,
        isNeutral ? s : clamp(s - 18, 18, 72),
        clamp(l + 22, 66, 80),
      );
  }
}

/** 基于指定基准色生成 5 鼓件完整明度色阶映射表 */
export function getDrumTonalPalette(baseHex?: string): Record<DrumPart, string> {
  const base = normalizeHex(baseHex);
  return {
    kick: deriveDrumPartColor(base, 'kick'),
    tom: deriveDrumPartColor(base, 'tom'),
    snare: deriveDrumPartColor(base, 'snare'),
    crash: deriveDrumPartColor(base, 'crash'),
    hihat: deriveDrumPartColor(base, 'hihat'),
  };
}

/** 解析鼓组单音最终显示色：优先使用音符显式自定义色，否则按鼓件层级从动机主色派生 */
export function resolveDrumNoteColor(
  part: DrumPart | undefined,
  motifBaseColor: string | undefined,
  explicitNoteColor?: string,
): string {
  if (explicitNoteColor && explicitNoteColor.trim()) {
    return explicitNoteColor;
  }
  return deriveDrumPartColor(motifBaseColor || DEFAULT_DRUM_BASE_COLOR, part ?? 'kick');
}

/** 单个鼓件的视觉与 GM MIDI 映射元数据 */
export interface DrumPartMeta {
  part: DrumPart;
  label: string;
  name: string;
  color: string;
  defaultHeight: number;
  sizeScale: number;
  gmMidi: number;
}

const DEFAULT_PALETTE = getDrumTonalPalette(DEFAULT_DRUM_BASE_COLOR);

/** 5 大流行鼓件标准配置（拟声词标签、默认高度、直径缩放比例、默认 GM 键号） */
export const DRUM_PART_META: Record<DrumPart, DrumPartMeta> = {
  kick: {
    part: 'kick',
    label: '咚',
    name: '底鼓',
    color: DEFAULT_PALETTE.kick,
    defaultHeight: 6,
    sizeScale: 1.06,
    gmMidi: 36,
  },
  snare: {
    part: 'snare',
    label: '哒',
    name: '军鼓',
    color: DEFAULT_PALETTE.snare,
    defaultHeight: 10,
    sizeScale: 0.98,
    gmMidi: 38,
  },
  tom: {
    part: 'tom',
    label: '通',
    name: '桶鼓',
    color: DEFAULT_PALETTE.tom,
    defaultHeight: 7,
    sizeScale: 0.92,
    gmMidi: 47,
  },
  hihat: {
    part: 'hihat',
    label: '次',
    name: '踩镲',
    color: DEFAULT_PALETTE.hihat,
    defaultHeight: 13,
    sizeScale: 0.8,
    gmMidi: 42,
  },
  crash: {
    part: 'crash',
    label: '哐',
    name: '吊镲',
    color: DEFAULT_PALETTE.crash,
    defaultHeight: 14,
    sizeScale: 1.02,
    gmMidi: 49,
  },
};

export const DRUM_PART_OPTIONS: DrumPartMeta[] = [
  DRUM_PART_META.kick,
  DRUM_PART_META.snare,
  DRUM_PART_META.hihat,
  DRUM_PART_META.crash,
  DRUM_PART_META.tom,
];

/** 按低频至高频顺序排列，用于调色板色阶预览条 */
export const DRUM_TONAL_ORDER: DrumPart[] = ['kick', 'tom', 'snare', 'crash', 'hihat'];

/** 将通用 MIDI 第 10 通道打击乐键号映射为 5 件流行鼓组部件及相对中轴线的紧凑视觉高度 */
export function mapMidiToDrumHit(midi: number): { part: DrumPart; height: number } {
  const n = Math.round(midi);
  // 底鼓（中轴线下方低频脉冲）
  if (n === 35 || n === 36) {
    return { part: 'kick', height: 6 };
  }
  // 军鼓 / 边击 / 拍手（位于水平中轴线上）
  if (n === 37 || n === 38 || n === 39 || n === 40) {
    return { part: 'snare', height: 10 };
  }
  // 落地通鼓 / 低音桶鼓
  if (n === 41 || n === 43) {
    return { part: 'tom', height: 6 };
  }
  // 中音桶鼓
  if (n === 45 || n === 47) {
    return { part: 'tom', height: 7 };
  }
  // 高音桶鼓
  if (n === 48 || n === 50) {
    return { part: 'tom', height: 8 };
  }
  // 踩镲（闭/踩/开）与叮叮镲（中轴线上方高频脉冲）
  if (n === 42 || n === 44 || n === 46 || n === 51 || n === 53 || n === 59) {
    return { part: 'hihat', height: 13 };
  }
  // 吊镲 / 水镲 / 中国镲（中轴线顶部重音）
  if (n === 49 || n === 52 || n === 55 || n === 57) {
    return { part: 'crash', height: 14 };
  }
  // 其他辅助打击乐按音区兜底归类
  if (n < 38) return { part: 'kick', height: 6 };
  if (n <= 44) return { part: 'snare', height: 10 };
  if (n <= 50) return { part: 'tom', height: 7 };
  return { part: 'hihat', height: 13 };
}

/** 未显式配置声部角色时，根据已有音符鼓件属性或乐句标题自动推断旋律/鼓组角色 */
export function inferVoiceRoleFromMotifs(motifs: Motif[], title = ''): VoiceRole {
  for (const m of motifs) {
    for (const n of m.notes) {
      if (n.drum_part) return 'drums';
    }
  }
  if (/drum|perc|kit|架子鼓|鼓组|鼓轨|打击乐/i.test(title)) {
    return 'drums';
  }
  return 'melody';
}
