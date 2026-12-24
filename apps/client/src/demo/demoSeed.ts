/**
 * 纯前端静态演示模式种子数据模块：
 * 仅包含 3 首精选教学示例曲目（不含任何私人本地测试数据），每次调用返回全新深拷贝，
 * 便于访客在 GitHub Pages 上零门槛体验多声部叠加、鼓谱、歌词与 Apple 液态玻璃等 12 种播放动效。
 */
import type {
  DrumPart,
  Motif,
  Note,
  PhraseNode,
  PhraseViewSettings,
  Project,
} from '@music-analysis/shared';
import type { ProjectImageAsset } from '@/features/editor/api/editorApi';

/** 演示模式浏览器端内存/localStorage 数据库结构 */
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

/** 构造架子鼓示例音符（自动使用中文拟声词音符渲染规则） */
function d(
  id: string,
  drumPart: DrumPart,
  duration: Note['duration'],
  height: number,
): Note {
  return n(id, 1, duration, height, {
    drum_part: drumPart,
    is_rest: false,
  });
}

function buildSeedDatabase(): DemoDatabase {
  const projects: Project[] = [
    {
      id: 'demo-mc',
      name: 'Merry Christmas Mr. Lawrence（经典主题多声部示例）',
      bpm: 84,
      time_signature: '4/4',
      author: '教学示例 · 多声部叠加',
      key_signature: 'F',
      canvas_bg: '',
      create_time: '2026-12-01',
      update_time: '2026-12-25',
    },
    {
      id: 'demo-autumn',
      name: '秋日小调叙事曲（Apple 液态玻璃推荐）',
      bpm: 76,
      time_signature: '3/4',
      author: '教学示例 · 抒情小调',
      key_signature: 'Am',
      canvas_bg: '#0f172a',
      create_time: '2026-12-05',
      update_time: '2026-12-24',
    },
    {
      id: 'demo-etude',
      name: '星光大调练习曲（歌词与光珠动效示例）',
      bpm: 120,
      time_signature: '4/4',
      author: '教学示例 · 大调练习',
      key_signature: 'C',
      canvas_bg: '',
      create_time: '2026-12-10',
      update_time: '2026-12-23',
    },
  ];

  const phrases: Record<string, PhraseNode[]> = {
    'demo-mc': [
      {
        id: 'cat-demo-mc',
        title: '主题段落 · 多声部对比',
        is_category: true,
        children: [
          {
            id: 'demo-mc-lead',
            title: '主旋律 · 钢琴右手',
            is_category: false,
            children: [],
          },
          {
            id: 'demo-mc-bass',
            title: '和声低音 · 钢琴左手',
            is_category: false,
            children: [],
          },
          {
            id: 'demo-mc-drums',
            title: '轻节奏鼓组 · 鼓谱演示',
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
    // 1. 经典主题多声部示例
    'demo-mc-lead': [
      {
        id: 'mc-m1',
        name: '核心四音动机 α',
        group_name: '主题呈现',
        group_height: 2,
        group_color: '#3b82f6',
        annotation: '点击上方「声部叠加」可同时播放左手低音与轻鼓组对比',
        notes: [
          n('mc-1', 5, 4, 10, { is_dotted: true }),
          n('mc-2', 6, 8, 11),
          n('mc-3', 5, 4, 10),
          n('mc-4', 3, 4, 8),
        ],
      },
      {
        id: 'mc-m2',
        name: '下行呼应 β',
        group_name: '呼吸收束',
        group_height: 1,
        group_color: '#ef4444',
        annotation: '级进下行形成温柔的乐句停顿感',
        notes: [
          n('mc-5', 2, 4, 7),
          n('mc-6', 1, 2, 5),
          n('mc-7', 5, 4, 3, { octave: 'low' }),
        ],
      },
      {
        id: 'mc-m3',
        name: '模进推进 α′',
        group_name: '情绪上扬',
        group_height: 2,
        group_color: '#10b981',
        annotation: '整体移高一级并延伸至高音区，推动旋律向前',
        notes: [
          n('mc-8', 6, 4, 11, { is_dotted: true }),
          n('mc-9', 1, 8, 13, { octave: 'high' }),
          n('mc-10', 6, 4, 11),
          n('mc-11', 5, 4, 10),
          n('mc-12', 3, 2, 8),
        ],
      },
    ],
    'demo-mc-bass': [
      {
        id: 'mc-b1',
        name: '低音支撑Ⅰ-Ⅴ',
        group_name: '左手低音',
        group_height: 1,
        group_color: '#6366f1',
        notes: [
          n('mcb-1', 1, 2, 3, { octave: 'low' }),
          n('mcb-2', 5, 2, 2, { octave: 'low' }),
          n('mcb-3', 4, 2, 4, { octave: 'low' }),
          n('mcb-4', 1, 2, 3, { octave: 'low' }),
        ],
      },
      {
        id: 'mc-b2',
        name: '低音回落Ⅳ-Ⅰ',
        group_name: '左手低音',
        group_height: 1,
        group_color: '#8b5cf6',
        notes: [
          n('mcb-5', 2, 2, 4, { octave: 'low' }),
          n('mcb-6', 5, 2, 2, { octave: 'low' }),
          n('mcb-7', 1, 1, 3, { octave: 'low' }),
        ],
      },
    ],
    'demo-mc-drums': [
      {
        id: 'mc-d1',
        name: '基础轻律动 A',
        group_name: '鼓组循环',
        group_height: 1,
        group_color: '#f59e0b',
        notes: [
          d('mcd-1', 'crash', 4, 12),
          d('mcd-2', 'hihat', 4, 10),
          d('mcd-3', 'snare', 4, 8),
          d('mcd-4', 'hihat', 4, 10),
        ],
      },
      {
        id: 'mc-d2',
        name: '收束填充 B',
        group_name: '鼓组循环',
        group_height: 1,
        group_color: '#ec4899',
        notes: [
          d('mcd-5', 'kick', 4, 5),
          d('mcd-6', 'hihat', 8, 10),
          d('mcd-7', 'hihat', 8, 10),
          d('mcd-8', 'snare', 4, 8),
          d('mcd-9', 'kick', 4, 5),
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
    'demo-mc-lead': {
      play_effect: 'waterRipple',
      instrument: 'grand_piano',
      show_contour: true,
      show_annotations: true,
      show_intervals: false,
      voice_role: 'melody',
      notation_mode: 'fixed',
      key_signature: 'F',
    },
    'demo-mc-bass': {
      play_effect: 'waterRipple',
      instrument: 'cello',
      show_contour: true,
      voice_role: 'melody',
      notation_mode: 'fixed',
      key_signature: 'F',
    },
    'demo-mc-drums': {
      play_effect: 'chime',
      instrument: 'drum_kit',
      show_contour: false,
      voice_role: 'drums',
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
