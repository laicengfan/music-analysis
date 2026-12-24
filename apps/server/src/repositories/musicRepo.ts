/**
 * 编辑器持久化仓储实例化模块：
 * 集中声明乐句树（phrases.json）、按乐句分片曲谱（motifs/<id>.json）与视图设置（phrase_settings.json），
 * 并在空工作区首次启动时写入内置示例曲谱种子数据。
 */
import type { Motif, Note, PhraseNode, PhraseViewSettings } from '@music-analysis/shared';
import { JsonFileRepository } from './jsonFileRepo.js';
import { ShardedMotifRepository } from './shardedMotifRepo.js';

type PhraseMap = Record<string, PhraseNode[]>;
type MotifMap = Record<string, Motif[]>;
type PhraseSettingsMap = Record<string, PhraseViewSettings>;

/** 构造示例种子音符的简洁辅助函数 */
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

const SEED_PHRASES: PhraseMap = {
  '100002': [
    {
      id: 'cat-intro',
      title: 'A 段（主主题）',
      is_category: true,
      children: [
        { id: 'phr-mc-a1', title: '乐句 A1：核心四音动机', is_category: false, children: [] },
        { id: 'phr-mc-a2', title: '乐句 A2：下行模进呼应', is_category: false, children: [] },
      ],
    },
    {
      id: 'cat-bridge',
      title: 'B 段（展开）',
      is_category: true,
      children: [
        { id: 'phr-mc-b1', title: '乐句 B1：高音区推进', is_category: false, children: [] },
      ],
    },
  ],
  '100001': [
    { id: 'phr-tg-1', title: '前奏主旋律', is_category: false, children: [] },
  ],
};

const SEED_MOTIFS: MotifMap = {
  'phr-mc-a1': [
    {
      id: 'mot-mc-1',
      name: '核心动机 α',
      group_name: '上行推进',
      group_height: 2,
      group_color: '#3b82f6',
      notes: [
        n('mc1-1', 5, 4, 8, { is_dotted: true }),
        n('mc1-2', 6, 8, 9),
        n('mc1-3', 5, 4, 8),
        n('mc1-4', 3, 4, 6),
      ],
    },
    {
      id: 'mot-mc-2',
      name: '收束动机 β',
      group_name: '下行收束',
      group_height: 1,
      group_color: '#ef4444',
      notes: [
        n('mc2-1', 2, 4, 5),
        n('mc2-2', 1, 2, 4),
        n('mc2-3', 5, 4, 2, { octave: 'low' }),
      ],
    },
  ],
  'phr-mc-a2': [
    {
      id: 'mot-mc-3',
      name: '模进动机 α′',
      group_name: '平行模进',
      group_height: 1,
      group_color: '#10b981',
      notes: [
        n('mc3-1', 4, 4, 7),
        n('mc3-2', 5, 8, 8),
        n('mc3-3', 4, 8, 7),
        n('mc3-4', 2, 2, 5),
      ],
    },
  ],
  'phr-tg-1': [
    {
      id: 'mot-tg-1',
      name: '主题切分动机',
      group_name: '主旋律',
      group_height: 2,
      group_color: '#8b5cf6',
      notes: [
        n('tg1-1', 1, 8, 6),
        n('tg1-2', 3, 8, 8),
        n('tg1-3', 5, 4, 10),
        n('tg1-4', 6, 4, 11),
      ],
    },
  ],
};

/** 乐句树 JSON 仓储单例 */
export const phraseRepo = new JsonFileRepository<PhraseMap>('data/phrases.json', () => SEED_PHRASES);
/** 按乐句分片的曲谱 JSON 仓储单例 */
export const shardedMotifRepo = new ShardedMotifRepository(
  'data/motifs',
  'data/motifs.json',
  () => SEED_MOTIFS,
);
/** 单乐句视图与动效设置 JSON 仓储单例 */
export const phraseSettingsRepo = new JsonFileRepository<PhraseSettingsMap>(
  'data/phrase_settings.json',
  () => ({}),
);
