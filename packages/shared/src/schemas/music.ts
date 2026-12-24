/**
 * 乐句树、动机、音符及视图动效配置的共享 Zod Schema 与类型定义。
 * 音符采用“事实层（midi/start_sec/end_sec/drum_part）+ 符号呈现层（melody/octave/height）”双层模型。
 */
import { z } from 'zod';

/** 1=全音符, 2=二分, 4=四分, 8=八分, 16=十六分, 32=三十二分, 64=六十四分 */
export const NoteDurationSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(4),
  z.literal(8),
  z.literal(16),
  z.literal(32),
  z.literal(64),
]);

/** 八度枚举（低/中/高，仅用于符号层兜底，事实层存在 midi 时可精确表达 -3..+3 八度） */
export const OctaveSchema = z.enum(['low', 'default', 'high']);
/** 升降号枚举（自然/升/降） */
export const AccidentalSchema = z.enum(['default', 'sharp', 'flat']);
/** 声部呈现角色：melody=旋律球，drums=架子鼓拟声词球 */
export const VoiceRoleSchema = z.enum(['melody', 'drums']);
/** 流行架子鼓 5 鼓件枚举 */
export const DrumPartSchema = z.enum(['kick', 'snare', 'hihat', 'crash', 'tom']);

/** 单个音符 Schema（同时承载符号简谱字段与可选的事实层绝对音高/时间戳） */
export const NoteSchema = z.object({
  id: z.string().min(1),
  /** 简谱音高 0=空/休止, 1..7=C..B */
  melody: z.number().int().min(0).max(7),
  duration: NoteDurationSchema,
  octave: OctaveSchema,
  accidental: AccidentalSchema,
  is_rest: z.boolean(),
  is_dotted: z.boolean(),
  is_triplet: z.boolean(),
  is_sustain: z.boolean(),
  /** 纵向视觉高度 (0..20) */
  height: z.number().int().min(0).max(20),
  lyric: z.string().max(40),
  /** 空字符串表示继承所属动机的颜色 */
  color: z.string(),
  /** 可选单音图片 URL，空字符串表示继承所属动机图片 */
  image_url: z.string().max(300).optional(),
  /** 事实层（可选，向后兼容）：绝对 MIDI 音高（如 60=C4） */
  midi: z.number().int().min(0).max(127).optional(),
  /** 事实层（可选）：相对音频片段起点的真实开始秒数 */
  start_sec: z.number().min(0).optional(),
  /** 事实层（可选）：相对音频片段起点的真实结束秒数 */
  end_sec: z.number().min(0).optional(),
  /** 事实层（可选）：音频识别置信度 (0..1) */
  confidence: z.number().min(0).max(1).optional(),
  /** 架子鼓鼓件类型（仅鼓组声部使用）：kick=咚, snare=哒, hihat=次, crash=哐, tom=通 */
  drum_part: DrumPartSchema.optional(),
});

/** 动机 Schema（包含名称、分组、基准高度/颜色、讲解气泡文案与音符列表） */
export const MotifSchema = z.object({
  id: z.string().min(1),
  name: z.string().max(60),
  group_name: z.string().max(40),
  group_height: z.number().int().min(0).max(20),
  group_color: z.string(),
  /** 可选动机/声部级默认图片 URL */
  group_image_url: z.string().max(300).optional(),
  annotation: z.string().max(120).optional(),
  notes: z.array(NoteSchema),
});

/** 乐句树节点（is_category=true 为段落分类目录，false 为具体声部乐句叶子节点） */
export interface PhraseNode {
  id: string;
  title: string;
  is_category: boolean;
  children: PhraseNode[];
}

/** 递归校验乐句树结构 */
export const PhraseNodeSchema: z.ZodType<PhraseNode> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    title: z.string().trim().min(1, '节点名称不能为空').max(60),
    is_category: z.boolean(),
    children: z.array(PhraseNodeSchema),
  }),
);

/** 保存乐句树接口请求体 */
export const SavePhrasesSchema = z.object({
  tree: z.array(PhraseNodeSchema),
});

/** 保存单乐句动机列表接口请求体 */
export const SaveMotifsSchema = z.object({
  motifs: z.array(MotifSchema),
});

/** 全部可用播放动效模式（3 大分组共 12 种，前后端唯一合法枚举源） */
export const PLAY_EFFECT_MODES = [
  // 简约基础
  'waterRipple',
  'ribbon',
  'chime',
  // 灵动轨迹
  'orb',
  'kite',
  'firefly',
  // 光影氛围
  'sketch',
  'constellation',
  'shaderField',
  'liquidGlass',
  'frostedGlass',
  'prismGlass',
] as const;

export type PlayEffectMode = (typeof PLAY_EFFECT_MODES)[number];

/** 单乐句持久化视图与播控设置 Schema（含动效、画布缩放、首/固定调、音色与声部角色） */
export const PhraseViewSettingsSchema = z.object({
  show_contour: z.boolean().optional(),
  play_effect: z.enum(PLAY_EFFECT_MODES).optional(),
  show_intervals: z.boolean().optional(),
  show_annotations: z.boolean().optional(),
  minimal_mode: z.boolean().optional(),
  canvas_bg: z.string().max(32).optional(),
  canvas_zoom: z.number().min(0.5).max(2).optional(),
  metronome: z.boolean().optional(),
  speed: z.number().min(0.25).max(4).optional(),
  instrument: z.string().max(64).optional(),
  /** 简谱显示模式：fixed=C大调固定调，movable=首调显示（不改动底层 midi / 固定调数据） */
  notation_mode: z.enum(['fixed', 'movable']).optional(),
  /** 首调主音名称，如 C / B / Eb / F# */
  key_signature: z.string().max(8).optional(),
  /** 声部呈现角色：melody=旋律球, drums=架子鼓咚次哒次球 */
  voice_role: VoiceRoleSchema.optional(),
});

export type NoteDuration = z.infer<typeof NoteDurationSchema>;
export type VoiceRole = z.infer<typeof VoiceRoleSchema>;
export type DrumPart = z.infer<typeof DrumPartSchema>;
export type Note = z.infer<typeof NoteSchema>;
export type Motif = z.infer<typeof MotifSchema>;
export type PhraseViewSettings = z.infer<typeof PhraseViewSettingsSchema>;
