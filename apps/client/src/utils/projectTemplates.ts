/**
 * 新建曲目初始乐谱模板与拍号自适应乐句示例配置：
 * 让新建曲目一进入工作台就能直接播放、拖拽与编排，无需面对空白画布。
 */
import type { DrumPart, Motif, Note, PhraseNode, PhraseViewSettings } from '@music-analysis/shared';
import { editorApi } from '@/features/editor/api/editorApi';

export type ProjectTemplateId = 'blank' | 'pop_44' | 'ballad_68' | 'drums_groove';

interface ProjectTemplateOption {
  id: ProjectTemplateId;
  name: string;
  desc: string;
  bpm: number;
  numerator: number;
  denominator: number;
  keySignature: string;
}

export const PROJECT_TEMPLATE_OPTIONS: ProjectTemplateOption[] = [
  {
    id: 'blank',
    name: '空白乐谱',
    desc: '从空白开始，或稍后导入 MIDI',
    bpm: 120,
    numerator: 4,
    denominator: 4,
    keySignature: 'C',
  },
  {
    id: 'pop_44',
    name: '流行 4/4 旋律',
    desc: '自带 2 段轻快大调主旋律',
    bpm: 120,
    numerator: 4,
    denominator: 4,
    keySignature: 'C',
  },
  {
    id: 'ballad_68',
    name: '抒情 6/8 前奏',
    desc: '自带摇曳三拍感分解旋律',
    bpm: 92,
    numerator: 6,
    denominator: 8,
    keySignature: 'G',
  },
  {
    id: 'drums_groove',
    name: '架子鼓律动',
    desc: '自带 4/4 咚哒鼓点节奏',
    bpm: 110,
    numerator: 4,
    denominator: 4,
    keySignature: 'C',
  },
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function note(
  melody: number,
  duration: Note['duration'],
  height: number,
  overrides: Partial<Note> = {},
): Note {
  return {
    id: uid('n'),
    melody,
    duration,
    octave: 'default',
    accidental: 'default',
    is_rest: melody === 0,
    is_dotted: false,
    is_triplet: false,
    is_sustain: false,
    height,
    lyric: '',
    color: '',
    ...overrides,
  };
}

function drum(drumPart: DrumPart, duration: Note['duration'], height: number): Note {
  return note(1, duration, height, { drum_part: drumPart, is_rest: false });
}

interface TemplateSeedBundle {
  tree: PhraseNode[];
  motifs: Record<string, Motif[]>;
  settings: Record<string, PhraseViewSettings>;
}

/** 按模板 ID 生成独立的初始乐句树、动机与视图设置（复用声部自适应模板，确保拍数严格对齐） */
export function buildTemplateSeed(templateId: ProjectTemplateId): TemplateSeedBundle | null {
  if (templateId === 'blank') return null;

  const phraseId = uid('phr');
  const seed =
    templateId === 'pop_44'
      ? buildVoicePhraseTemplateSeed('melody', { timeSignature: '4/4', keySignature: 'C' })
      : templateId === 'ballad_68'
        ? buildVoicePhraseTemplateSeed('melody', { timeSignature: '6/8', keySignature: 'G' })
        : buildVoicePhraseTemplateSeed('drums', { timeSignature: '4/4', keySignature: 'C' });

  if (!seed) return null;

  const title =
    templateId === 'ballad_68'
      ? '抒情前奏'
      : templateId === 'drums_groove'
        ? '架子鼓律动'
        : seed.title;
  const settings: PhraseViewSettings =
    templateId === 'ballad_68'
      ? { ...seed.settings, instrument: 'electric_piano_1' }
      : seed.settings;

  return {
    tree: [{ id: phraseId, title, is_category: false, children: [] }],
    motifs: {
      [phraseId]: seed.motifs,
    },
    settings: {
      [phraseId]: settings,
    },
  };
}

export type PhraseVoiceTemplateId = 'blank' | 'melody' | 'bass' | 'drums';

interface PhraseVoiceTemplateOption {
  id: Exclude<PhraseVoiceTemplateId, 'blank'>;
  name: string;
  desc: string;
}

export const PHRASE_VOICE_TEMPLATE_OPTIONS: PhraseVoiceTemplateOption[] = [
  { id: 'melody', name: '主旋律示例', desc: '钢琴主旋律，2 组规范乐句' },
  { id: 'bass', name: '低音伴奏示例', desc: '电贝斯根音线，适合叠听和声' },
  { id: 'drums', name: '架子鼓节奏示例', desc: '鼓谱拟声词 + 架子鼓音色' },
];

interface PhraseTemplateSeed {
  title: string;
  motifs: Motif[];
  settings: PhraseViewSettings;
}

const VALID_DURATIONS: Note['duration'][] = [1, 2, 4, 8, 16, 32];
const DEGREE_TO_HEIGHT = [0, 6, 7, 8, 9, 10, 11, 12];

function parseTimeSignature(raw?: string): { num: number; den: number } {
  const match = String(raw || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return { num: 4, den: 4 };
  const num = Math.min(32, Math.max(1, Number(match[1])));
  const den = Math.min(32, Math.max(1, Number(match[2])));
  return { num, den };
}

function toValidDuration(den: number): Note['duration'] {
  if (VALID_DURATIONS.includes(den as Note['duration'])) {
    return den as Note['duration'];
  }
  return 4;
}

/** 按当前曲目拍号与所选声部生成严丝合缝对齐小节线的 2 组示例动机（不改动全曲拍速/拍号/调性） */
export function buildVoicePhraseTemplateSeed(
  voiceId: PhraseVoiceTemplateId,
  options: { timeSignature?: string; keySignature?: string } = {},
): PhraseTemplateSeed | null {
  if (voiceId === 'blank') return null;
  const { num, den } = parseTimeSignature(options.timeSignature);
  const keySig = options.keySignature || 'C';
  const sig = `${num}/${den}`;

  if (voiceId === 'melody') {
    let motifs: Motif[];
    if (sig === '4/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '起句动机',
          group_name: '主歌起手',
          group_height: 1,
          group_color: '#3b82f6',
          notes: [note(1, 4, 6), note(3, 4, 8), note(5, 4, 10), note(3, 4, 8)],
        },
        {
          id: uid('mot'),
          name: '应句动机',
          group_name: '主歌收束',
          group_height: 1,
          group_color: '#10b981',
          notes: [note(4, 4, 9), note(3, 4, 8), note(2, 4, 7), note(1, 4, 6)],
        },
      ];
    } else if (sig === '3/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '起句动机',
          group_name: '三拍起伏',
          group_height: 1,
          group_color: '#3b82f6',
          notes: [note(1, 4, 6), note(3, 4, 8), note(5, 4, 10)],
        },
        {
          id: uid('mot'),
          name: '应句动机',
          group_name: '三拍回落',
          group_height: 1,
          group_color: '#10b981',
          notes: [note(6, 4, 11), note(5, 4, 10), note(3, 4, 8)],
        },
      ];
    } else if (sig === '6/8' || sig === '12/8') {
      motifs = [
        {
          id: uid('mot'),
          name: '上行分解',
          group_name: '摇曳起手',
          group_height: 1,
          group_color: '#6366f1',
          notes: [
            note(1, 8, 6),
            note(3, 8, 8),
            note(5, 8, 10),
            note(1, 8, 13, { octave: 'high' }),
            note(5, 8, 10),
            note(3, 8, 8),
          ],
        },
        {
          id: uid('mot'),
          name: '温柔落句',
          group_name: '摇曳收束',
          group_height: 1,
          group_color: '#ec4899',
          notes: [note(6, 8, 11), note(5, 8, 10), note(3, 8, 8), note(2, 4, 7, { is_dotted: true })],
        },
      ];
    } else if (sig === '2/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '起句动机',
          group_name: '轻快起手',
          group_height: 1,
          group_color: '#3b82f6',
          notes: [note(1, 4, 6), note(3, 4, 8)],
        },
        {
          id: uid('mot'),
          name: '应句动机',
          group_name: '轻快收束',
          group_height: 1,
          group_color: '#10b981',
          notes: [note(5, 4, 10), note(3, 4, 8)],
        },
      ];
    } else {
      const unitDur = toValidDuration(den);
      const patternA = [1, 3, 5, 3, 4, 5, 3, 2];
      const patternB = [6, 5, 3, 2, 1, 2, 3, 1];
      motifs = [
        {
          id: uid('mot'),
          name: '起句动机',
          group_name: `${sig} 示例`,
          group_height: 1,
          group_color: '#3b82f6',
          notes: Array.from({ length: num }, (_, i) => {
            const deg = patternA[i % patternA.length];
            return note(deg, unitDur, DEGREE_TO_HEIGHT[deg]);
          }),
        },
        {
          id: uid('mot'),
          name: '应句动机',
          group_name: `${sig} 示例`,
          group_height: 1,
          group_color: '#10b981',
          notes: Array.from({ length: num }, (_, i) => {
            const deg = patternB[i % patternB.length];
            return note(deg, unitDur, DEGREE_TO_HEIGHT[deg]);
          }),
        },
      ];
    }
    return {
      title: '主旋律',
      motifs,
      settings: {
        show_contour: true,
        play_effect: 'waterRipple',
        instrument: 'grand_piano',
        voice_role: 'melody',
        notation_mode: 'movable',
        key_signature: keySig,
      },
    };
  }

  if (voiceId === 'bass') {
    let motifs: Motif[];
    if (sig === '4/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '根音走向 A',
          group_name: '低音铺底',
          group_height: 1,
          group_color: '#0ea5e9',
          notes: [
            note(1, 2, 3, { octave: 'low' }),
            note(5, 2, 6, { octave: 'low' }),
          ],
        },
        {
          id: uid('mot'),
          name: '根音走向 B',
          group_name: '低音铺底',
          group_height: 1,
          group_color: '#0284c7',
          notes: [
            note(6, 2, 7, { octave: 'low' }),
            note(5, 2, 6, { octave: 'low' }),
          ],
        },
      ];
    } else if (sig === '3/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '根音走向 A',
          group_name: '三拍低音',
          group_height: 1,
          group_color: '#0ea5e9',
          notes: [
            note(1, 4, 3, { octave: 'low' }),
            note(5, 4, 6, { octave: 'low' }),
            note(5, 4, 6, { octave: 'low' }),
          ],
        },
        {
          id: uid('mot'),
          name: '根音走向 B',
          group_name: '三拍低音',
          group_height: 1,
          group_color: '#0284c7',
          notes: [
            note(4, 4, 5, { octave: 'low' }),
            note(5, 4, 6, { octave: 'low' }),
            note(1, 4, 3, { octave: 'low' }),
          ],
        },
      ];
    } else if (sig === '6/8' || sig === '12/8') {
      motifs = [
        {
          id: uid('mot'),
          name: '根音走向 A',
          group_name: '摇曳低音',
          group_height: 1,
          group_color: '#0ea5e9',
          notes: [
            note(1, 4, 3, { octave: 'low', is_dotted: true }),
            note(5, 4, 6, { octave: 'low', is_dotted: true }),
          ],
        },
        {
          id: uid('mot'),
          name: '根音走向 B',
          group_name: '摇曳低音',
          group_height: 1,
          group_color: '#0284c7',
          notes: [
            note(6, 4, 7, { octave: 'low', is_dotted: true }),
            note(5, 4, 6, { octave: 'low', is_dotted: true }),
          ],
        },
      ];
    } else if (sig === '2/4') {
      motifs = [
        {
          id: uid('mot'),
          name: '根音走向 A',
          group_name: '二拍低音',
          group_height: 1,
          group_color: '#0ea5e9',
          notes: [
            note(1, 4, 3, { octave: 'low' }),
            note(5, 4, 6, { octave: 'low' }),
          ],
        },
        {
          id: uid('mot'),
          name: '根音走向 B',
          group_name: '二拍低音',
          group_height: 1,
          group_color: '#0284c7',
          notes: [
            note(6, 4, 7, { octave: 'low' }),
            note(5, 4, 6, { octave: 'low' }),
          ],
        },
      ];
    } else {
      const unitDur = toValidDuration(den);
      const degA = [1, 5, 1, 5, 4];
      const degB = [6, 5, 4, 5, 1];
      motifs = [
        {
          id: uid('mot'),
          name: '根音走向 A',
          group_name: `${sig} 低音`,
          group_height: 1,
          group_color: '#0ea5e9',
          notes: Array.from({ length: num }, (_, i) => {
            const deg = degA[i % degA.length];
            return note(deg, unitDur, Math.max(1, DEGREE_TO_HEIGHT[deg] - 3), { octave: 'low' });
          }),
        },
        {
          id: uid('mot'),
          name: '根音走向 B',
          group_name: `${sig} 低音`,
          group_height: 1,
          group_color: '#0284c7',
          notes: Array.from({ length: num }, (_, i) => {
            const deg = degB[i % degB.length];
            return note(deg, unitDur, Math.max(1, DEGREE_TO_HEIGHT[deg] - 3), { octave: 'low' });
          }),
        },
      ];
    }
    return {
      title: '低音伴奏',
      motifs,
      settings: {
        show_contour: true,
        play_effect: 'waterRipple',
        instrument: 'electric_bass_finger',
        voice_role: 'melody',
        notation_mode: 'movable',
        key_signature: keySig,
      },
    };
  }

  // 架子鼓节奏（按拍号自动匹配律动）
  let motifs: Motif[];
  if (sig === '4/4') {
    motifs = [
      {
        id: uid('mot'),
        name: '基础律动 A',
        group_name: '主节奏',
        group_height: 1,
        group_color: '#f59e0b',
        notes: [drum('kick', 4, 5), drum('hihat', 4, 10), drum('snare', 4, 8), drum('hihat', 4, 10)],
      },
      {
        id: uid('mot'),
        name: '加花过渡 B',
        group_name: '主节奏',
        group_height: 1,
        group_color: '#8b5cf6',
        notes: [
          drum('kick', 8, 5),
          drum('kick', 8, 5),
          drum('hihat', 4, 10),
          drum('snare', 4, 8),
          drum('crash', 4, 12),
        ],
      },
    ];
  } else if (sig === '3/4') {
    motifs = [
      {
        id: uid('mot'),
        name: '基础律动 A',
        group_name: '三拍律动',
        group_height: 1,
        group_color: '#f59e0b',
        notes: [drum('kick', 4, 5), drum('hihat', 4, 10), drum('hihat', 4, 10)],
      },
      {
        id: uid('mot'),
        name: '基础律动 B',
        group_name: '三拍律动',
        group_height: 1,
        group_color: '#8b5cf6',
        notes: [drum('kick', 4, 5), drum('snare', 4, 8), drum('hihat', 4, 10)],
      },
    ];
  } else if (sig === '6/8' || sig === '12/8') {
    motifs = [
      {
        id: uid('mot'),
        name: '摇曳律动 A',
        group_name: '六拍律动',
        group_height: 1,
        group_color: '#f59e0b',
        notes: [
          drum('kick', 8, 5),
          drum('hihat', 8, 10),
          drum('hihat', 8, 10),
          drum('snare', 8, 8),
          drum('hihat', 8, 10),
          drum('hihat', 8, 10),
        ],
      },
      {
        id: uid('mot'),
        name: '摇曳律动 B',
        group_name: '六拍律动',
        group_height: 1,
        group_color: '#8b5cf6',
        notes: [
          drum('kick', 8, 5),
          drum('hihat', 8, 10),
          drum('hihat', 8, 10),
          drum('snare', 8, 8),
          drum('hihat', 8, 10),
          drum('crash', 8, 12),
        ],
      },
    ];
  } else if (sig === '2/4') {
    motifs = [
      {
        id: uid('mot'),
        name: '基础律动 A',
        group_name: '二拍律动',
        group_height: 1,
        group_color: '#f59e0b',
        notes: [drum('kick', 4, 5), drum('snare', 4, 8)],
      },
      {
        id: uid('mot'),
        name: '加花过渡 B',
        group_name: '二拍律动',
        group_height: 1,
        group_color: '#8b5cf6',
        notes: [drum('kick', 8, 5), drum('kick', 8, 5), drum('snare', 4, 8)],
      },
    ];
  } else {
    const unitDur = toValidDuration(den);
    const makeBar = (endWithCrash: boolean): Note[] =>
      Array.from({ length: num }, (_, i) => {
        if (i === 0) return drum('kick', unitDur, 5);
        if (i === Math.floor(num / 2)) return drum('snare', unitDur, 8);
        if (endWithCrash && i === num - 1) return drum('crash', unitDur, 12);
        return drum('hihat', unitDur, 10);
      });
    motifs = [
      {
        id: uid('mot'),
        name: '基础律动 A',
        group_name: `${sig} 律动`,
        group_height: 1,
        group_color: '#f59e0b',
        notes: makeBar(false),
      },
      {
        id: uid('mot'),
        name: '加花过渡 B',
        group_name: `${sig} 律动`,
        group_height: 1,
        group_color: '#8b5cf6',
        notes: makeBar(true),
      },
    ];
  }
  return {
    title: '架子鼓节奏',
    motifs,
    settings: {
      show_contour: true,
      play_effect: 'chime',
      instrument: 'drum_kit',
      voice_role: 'drums',
      notation_mode: 'movable',
      key_signature: keySig,
    },
  };
}

/** 将所选模板写入新建曲目 */
export async function applyProjectTemplate(
  projectId: string,
  templateId: ProjectTemplateId,
): Promise<void> {
  const bundle = buildTemplateSeed(templateId);
  if (!bundle) return;

  await editorApi.savePhraseTree(projectId, bundle.tree);
  for (const [phraseId, list] of Object.entries(bundle.motifs)) {
    await editorApi.saveMotifs(phraseId, list);
  }
  for (const [phraseId, setting] of Object.entries(bundle.settings)) {
    await editorApi.updatePhraseSettings(phraseId, setting);
  }
}
