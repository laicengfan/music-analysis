/**
 * 纯前端静态演示模式种子数据模块：
 * 仅包含精选教学示例曲目（含《多声部对比示例》6 声部纯色音符球演示，不含任何个人图片资产），
 * 每次调用返回全新深拷贝，便于访客在 GitHub Pages 上零门槛体验多声部叠加、鼓谱、歌词与 12 种播放动效。
 */
import type {
  Motif,
  Note,
  PhraseNode,
  PhraseViewSettings,
  Project,
} from '@music-analysis/shared';
import type { ProjectImageAsset } from '@/features/editor/api/editorApi';
import {
  FEATURED_MULTI_VOICE_MOTIFS,
  FEATURED_MULTI_VOICE_PHRASES,
  FEATURED_MULTI_VOICE_PROJECT,
  FEATURED_MULTI_VOICE_SETTINGS,
} from './demoMultiVoiceSeed';

/** 演示模式浏览器端内存/IndexedDB 数据库结构 */
export interface DemoDatabase {
  projects: Project[];
  phrases: Record<string, PhraseNode[]>;
  motifs: Record<string, Motif[]>;
  phraseSettings: Record<string, PhraseViewSettings>;
  images: Record<string, ProjectImageAsset[]>;
}

/** 构造旋律示例音符的简洁辅助函数 */
function n(
  id: string,
  melody: number,
  duration: Note['duration'],
  height: number,
  overrides: Partial<Note> = {},
): Note {
  return {
    id,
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

function buildSeedDatabase(): DemoDatabase {
  const projects: Project[] = [
    FEATURED_MULTI_VOICE_PROJECT,
    {
      id: 'demo-mc',
      name: 'Merry Christmas Mr. Lawrence',
      bpm: 80,
      time_signature: '4/4',
      author: '坂本龙一',
      key_signature: 'C',
      canvas_bg: '',
      create_time: '2026-12-01',
      update_time: '2026-12-25',
    },
    {
      id: 'demo-autumn',
      name: '秋日小调叙事曲',
      bpm: 76,
      time_signature: '3/4',
      author: '原创分析谱',
      key_signature: 'Am',
      canvas_bg: '#0f172a',
      create_time: '2026-12-05',
      update_time: '2026-12-24',
    },
    {
      id: 'demo-etude',
      name: '星光大调练习曲',
      bpm: 120,
      time_signature: '4/4',
      author: '原创分析谱',
      key_signature: 'C',
      canvas_bg: '',
      create_time: '2026-12-10',
      update_time: '2026-12-23',
    },
  ];

  const phrases: Record<string, PhraseNode[]> = {
    'demo-haruhikage': FEATURED_MULTI_VOICE_PHRASES,
    'demo-mc': [
      {
        id: 'cat-demo-mc-a',
        title: 'A 段',
        is_category: true,
        children: [
          {
            id: 'demo-mc-a1',
            title: '乐句 A1',
            is_category: false,
            children: [],
          },
        ],
      },
    ],
    'demo-autumn': [
      {
        id: 'cat-demo-autumn',
        title: '小调抒情片段',
        is_category: true,
        children: [
          {
            id: 'demo-autumn-lead',
            title: '主旋律 · 抒情小调',
            is_category: false,
            children: [],
          },
          {
            id: 'demo-autumn-pad',
            title: '弦乐铺底 · 叠加声部',
            is_category: false,
            children: [],
          },
        ],
      },
    ],
    'demo-etude': [
      {
        id: 'demo-etude-main',
        title: '主旋律 · 歌词与音程',
        is_category: false,
        children: [],
      },
    ],
  };

  const motifs: Record<string, Motif[]> = {
    ...FEATURED_MULTI_VOICE_MOTIFS,
    // 1. Merry Christmas Mr. Lawrence（乐句 A1 原始旋律，共 4 组动机 22 音）
    'demo-mc-a1': [
      {
        id: 'mot-mc-1',
        name: '动机1',
        group_name: '上行推进',
        group_height: 1,
        group_color: '#3b82f6',
        notes: [
          n('mc1-1', 2, 8, 7),
          n('mc1-2', 3, 8, 10),
          n('mc1-3', 2, 8, 7),
          n('mc1-4', 6, 8, 4, { octave: 'low' }),
          n('note-cyqlmvk', 2, 2, 7),
        ],
      },
      {
        id: 'mot-pu6ehy3',
        name: '动机2',
        group_name: '上行推进',
        group_height: 1,
        group_color: '#3b82f6',
        notes: [
          n('note-v1cepwa', 2, 4, 7, { is_rest: true }),
          n('note-8iotofo', 2, 8, 7),
          n('note-jjh0j25', 3, 8, 9),
          n('note-59pz48n', 2, 8, 7),
          n('note-t81j30c', 3, 8, 9),
          n('note-k5cthcs', 5, 8, 11),
          n('note-2xtfutf', 3, 8, 9),
        ],
      },
      {
        id: 'mot-jezwtze',
        name: '动机3',
        group_name: '上行推进',
        group_height: 1,
        group_color: '#3b82f6',
        notes: [
          n('note-og533zv', 2, 8, 7),
          n('note-tmy5pdd', 3, 8, 10),
          n('note-yba2wmg', 2, 8, 7),
          n('note-gjerd4c', 6, 8, 4, { octave: 'low' }),
          n('note-70bbeg7', 1, 2, 7),
        ],
      },
      {
        id: 'mot-7sxeelx',
        name: '动机4',
        group_name: '上行推进',
        group_height: 1,
        group_color: '#3b82f6',
        notes: [
          n('note-11filbn', 1, 4, 10, { is_rest: true }),
          n('note-53opth8', 1, 4, 10, { octave: 'high' }),
          n('note-kc8z3w1', 7, 8, 7),
          n('note-yebxc0x', 5, 8, 4),
          n('note-okonqbw', 3, 4, 1),
        ],
      },
    ],

    // 2. 秋日小调叙事曲（深色背景 + Apple 液态玻璃）
    'demo-autumn-lead': [
      {
        id: 'au-m1',
        name: '小调倾诉',
        group_name: '主歌动机',
        group_height: 2,
        group_color: '#60a5fa',
        annotation: '深色画布下体验「液玻 · 折射流光 / 霜玉空间 / 虹彩棱镜」动效',
        notes: [
          n('au-1', 6, 4, 8, { octave: 'low', is_dotted: true }),
          n('au-2', 1, 8, 10),
          n('au-3', 3, 4, 12),
          n('au-4', 2, 2, 11),
        ],
      },
      {
        id: 'au-m2',
        name: '回响留白',
        group_name: '尾音延伸',
        group_height: 1,
        group_color: '#a78bfa',
        annotation: '长时值音符展现液态玻璃曲面张力与呼吸光晕',
        notes: [
          n('au-5', 7, 4, 9, { octave: 'low' }),
          n('au-6', 1, 4, 10),
          n('au-7', 6, 2, 8, { octave: 'low', is_dotted: true }),
        ],
      },
    ],
    'demo-autumn-pad': [
      {
        id: 'au-p1',
        name: '长音铺底 Am-F',
        group_name: '弦乐声部',
        group_height: 1,
        group_color: '#34d399',
        notes: [
          n('aup-1', 6, 2, 4, { octave: 'low', is_dotted: true }),
          n('aup-2', 4, 2, 3, { octave: 'low', is_dotted: true }),
          n('aup-3', 5, 2, 4, { octave: 'low', is_dotted: true }),
        ],
      },
    ],

    // 3. 星光大调练习曲（歌词与光珠跳跃）
    'demo-etude-main': [
      {
        id: 'et-m1',
        name: '上行跃动句',
        group_name: '大调乐句 A',
        group_height: 2,
        group_color: '#f59e0b',
        annotation: '明快大调旋律搭配「光珠跳跃」动效与中文歌词',
        notes: [
          n('et-1', 1, 4, 6, { lyric: '星' }),
          n('et-2', 3, 4, 8, { lyric: '光' }),
          n('et-3', 5, 4, 10, { lyric: '落' }),
          n('et-4', 6, 4, 11, { lyric: '在' }),
          n('et-5', 5, 4, 10, { lyric: '琴' }),
          n('et-6', 3, 4, 8, { lyric: '键' }),
          n('et-7', 2, 2, 7, { lyric: '上' }),
        ],
      },
      {
        id: 'et-m2',
        name: '闪烁落句',
        group_name: '大调乐句 B',
        group_height: 2,
        group_color: '#06b6d4',
        notes: [
          n('et-8', 3, 4, 8, { lyric: '轻' }),
          n('et-9', 4, 4, 9, { lyric: '轻' }),
          n('et-10', 5, 4, 10, { lyric: '跳' }),
          n('et-11', 1, 4, 13, { octave: 'high', lyric: '跃' }),
          n('et-12', 7, 4, 12, { lyric: '闪' }),
          n('et-13', 1, 2, 13, { octave: 'high', lyric: '亮', is_dotted: true }),
        ],
      },
    ],
  };

  const phraseSettings: Record<string, PhraseViewSettings> = {
    ...FEATURED_MULTI_VOICE_SETTINGS,
    'demo-mc-a1': {
      play_effect: 'waterRipple',
      instrument: 'grand_piano',
      show_contour: true,
      show_intervals: false,
      show_annotations: true,
      minimal_mode: false,
      canvas_bg: '',
      canvas_zoom: 1,
      voice_role: 'melody',
      notation_mode: 'movable',
      key_signature: 'C',
    },
    'demo-autumn-lead': {
      play_effect: 'liquidGlass',
      instrument: 'electric_piano_1',
      canvas_bg: '#0f172a',
      show_contour: true,
      show_annotations: true,
      voice_role: 'melody',
      notation_mode: 'movable',
      key_signature: 'Am',
    },
    'demo-autumn-pad': {
      play_effect: 'shaderField',
      instrument: 'violin',
      canvas_bg: '#0f172a',
      show_contour: true,
      voice_role: 'melody',
      notation_mode: 'movable',
      key_signature: 'Am',
    },
    'demo-etude-main': {
      play_effect: 'orb',
      instrument: 'marimba',
      show_contour: true,
      show_intervals: true,
      show_annotations: true,
      voice_role: 'melody',
      notation_mode: 'fixed',
      key_signature: 'C',
    },
  };

  return {
    projects,
    phrases,
    motifs,
    phraseSettings,
    images: {},
  };
}

/** 每次调用都返回一个独立的深拷贝演示库实例，避免引用污染 */
export function createDemoSeedData(): DemoDatabase {
  return JSON.parse(JSON.stringify(buildSeedDatabase())) as DemoDatabase;
}
