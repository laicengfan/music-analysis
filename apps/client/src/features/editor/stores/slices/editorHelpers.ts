/**
 * 编辑器共享纯工具模块：
 * 提供支持 Vue Proxy `toRaw` 的快速深拷贝、默认音符/动机/鼓点工厂函数、
 * 根据乐句标题推断默认音色，以及统一的乐句树递归标题查找函数。
 */
import { toRaw } from 'vue';
import { DRUM_PART_META, type DrumPart, type Motif, type Note, type PhraseNode, type VoiceRole } from '@music-analysis/shared';
import type { InstrumentId } from '../../audio/AudioEngine';

/** 剥离 Vue Proxy 后递归深拷贝数据结构（显著快于 JSON 序列化往返） */
export function clone<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  const raw = toRaw(val);
  if (Array.isArray(raw)) {
    const len = raw.length;
    const arr = new Array(len);
    for (let i = 0; i < len; i++) {
      arr[i] = clone(raw[i]);
    }
    return arr as unknown as T;
  }
  const src = raw as Record<string, unknown>;
  const keys = Object.keys(src);
  const out: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = clone(src[k]);
  }
  return out as T;
}

/** 生成带业务前缀的短随机唯一 ID */
export function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

/** 创建默认四分音符（中央 1） */
export function createDefaultNote(overrides: Partial<Note> = {}): Note {
  return {
    id: uid('note'),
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

/** 创建包含一个默认音符的新动机 */
export function createDefaultMotif(overrides: Partial<Motif> = {}): Motif {
  return {
    id: uid('mot'),
    name: '新动机',
    group_name: '',
    group_height: 1,
    group_color: '#3b82f6',
    notes: [createDefaultNote()],
    ...overrides,
  };
}

/** 创建指定鼓件的默认鼓点音符（自动填充 GM MIDI 键号与标准高度） */
export function createDefaultDrumNote(part: DrumPart = 'kick', duration: Note['duration'] = 8): Note {
  const meta = DRUM_PART_META[part];
  return createDefaultNote({
    melody: 0,
    is_rest: false,
    drum_part: part,
    color: '',
    height: meta.defaultHeight,
    midi: meta.gmMidi,
    duration,
  });
}

/** 多声部叠加轨默认循环色板 */
export const OVERLAY_COLORS = ['#f59e0b', '#10b981', '#ec4899', '#06b6d4'] as const;

/** 已挂载的叠加声部轨道数据结构 */
export interface OverlayTrack {
  phraseId: string;
  title: string;
  motifs: Motif[];
  instrument: InstrumentId;
  voiceRole: VoiceRole;
  muted: boolean;
  color: string;
}

/** 倒影/逆行变换前留存的幽灵轮廓对比数据 */
export interface MotifGhost {
  notes: Note[];
  group_height: number;
  group_color: string;
  op: 'invert' | 'retrograde';
  label: string;
}

/** 根据声部角色或乐句标题关键词自动推断最匹配的默认音色 */
export function inferInstrumentFromTitle(title: string, role?: VoiceRole): InstrumentId {
  if (role === 'drums' || /drum|perc|kit|架子鼓|鼓组|打击乐/i.test(title)) return 'drum_kit';
  if (/贝斯|贝司|bass/i.test(title)) return 'electric_bass_finger';
  if (/吉他|guitar/i.test(title)) return 'electric_guitar_clean';
  if (/小提琴|弦乐|violin/i.test(title)) return 'violin';
  if (/大提琴|cello/i.test(title)) return 'cello';
  if (/电钢|electric\s*piano/i.test(title)) return 'electric_piano_1';
  return 'grand_piano';
}

/** 递归遍历乐句树按 ID 查找乐句标题（未找到返回空字符串） */
export function findPhraseTitle(nodes: PhraseNode[], id: string | null): string {
  if (!id) return '';
  for (const n of nodes) {
    if (n.id === id) return n.title;
    if (n.children?.length) {
      const found = findPhraseTitle(n.children, id);
      if (found) return found;
    }
  }
  return '';
}
