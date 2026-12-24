/**
 * 曲目项目（Project）共享 Zod 校验模型与前后端唯一类型源。
 * 统一规范曲目创建、局部更新及列表分页搜索的请求参数与返回值结构。
 */
import { z } from 'zod';

/** 拍号格式正则（例如 4/4、3/4、6/8、12/8） */
export const TIME_SIGNATURE_REGEX = /^\d{1,2}\/\d{1,2}$/;

/** 完整曲目实体 Schema（含曲速、拍号、默认调号、画布背景色与时间戳） */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, '曲目名称不能为空').max(100),
  bpm: z.coerce.number().int().min(1, '拍速至少为 1').max(1000, '拍速不能超过 1000'),
  time_signature: z
    .string()
    .trim()
    .regex(TIME_SIGNATURE_REGEX, '拍号格式应为 分子/分母，例如 4/4 或 12/8'),
  author: z.string().trim().min(1, '作者不能为空').max(60),
  key_signature: z.string().trim().max(8).optional().default('C'),
  canvas_bg: z.string().max(32).optional().default(''),
  create_time: z.string(),
  update_time: z.string(),
});

/** 新建曲目入参 Schema（忽略服务端自动生成的 id 与时间字段） */
export const CreateProjectSchema = ProjectSchema.pick({
  name: true,
  bpm: true,
  time_signature: true,
  author: true,
  key_signature: true,
});

/** 局部更新曲目入参 Schema（至少包含一个待更新字段，支持同步画布默认底色） */
export const UpdateProjectSchema = ProjectSchema.pick({
  name: true,
  bpm: true,
  time_signature: true,
  author: true,
  key_signature: true,
  canvas_bg: true,
})
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: '至少需要提供一个要更新的字段',
  });

/** 曲目列表关键词搜索与分页查询 Schema */
export const ProjectListQuerySchema = z.object({
  keyword: z.string().optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  size: z.coerce.number().int().min(1).max(100).optional().default(10),
});

export type Project = z.infer<typeof ProjectSchema>;
export type ProjectPayload = z.input<typeof CreateProjectSchema>;
export type UpdateProjectPayload = z.input<typeof UpdateProjectSchema>;
export type ProjectListQuery = z.infer<typeof ProjectListQuerySchema>;
export type ProjectListQueryInput = z.input<typeof ProjectListQuerySchema>;

/** 曲目列表分页响应结构 */
export interface ProjectListResult {
  list: Project[];
  total: number;
  page: number;
  size: number;
}
