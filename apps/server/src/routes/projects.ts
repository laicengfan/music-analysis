/**
 * 曲目管理 REST 路由模块：提供曲目列表搜索分页、详情查询、创建、局部更新及级联删除接口。
 */
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  CreateProjectSchema,
  ProjectListQuerySchema,
  UpdateProjectSchema,
} from '@music-analysis/shared';
import { projectStore } from '../store/projectStore.js';
import { musicService } from '../services/musicService.js';

export const projectsRouter = new Hono();

/** 获取曲目分页列表（支持按名称/作者关键词搜索） */
projectsRouter.get('/', zValidator('query', ProjectListQuerySchema), async (c) => {
  const query = c.req.valid('query');
  const data = await projectStore.list(query);
  return c.json({ code: 200, message: '请求成功', data });
});

/** 查询单个曲目元信息 */
projectsRouter.get('/:id', async (c) => {
  const project = await projectStore.getById(c.req.param('id'));
  if (!project) {
    return c.json({ code: 404, message: '项目不存在' }, 404);
  }
  return c.json({ code: 200, message: '请求成功', data: project });
});

/** 新建曲目记录 */
projectsRouter.post('/', zValidator('json', CreateProjectSchema), async (c) => {
  const body = c.req.valid('json');
  const created = await projectStore.create(body);
  return c.json({ code: 201, message: '添加项目成功', data: created }, 201);
});

/** 更新曲目元信息（支持局部字段更新与画布默认底色；修改 BPM 时默认等比缩放全曲事实层时间戳） */
projectsRouter.put('/:id', zValidator('json', UpdateProjectSchema), async (c) => {
  const id = c.req.param('id');
  const body = c.req.valid('json');
  const existing = await projectStore.getById(id);
  if (!existing) {
    return c.json({ code: 404, message: '项目不存在' }, 404);
  }
  const updated = await projectStore.update(id, body);
  if (!updated) {
    return c.json({ code: 404, message: '项目不存在' }, 404);
  }
  if (
    body.bpm !== undefined &&
    existing.bpm > 0 &&
    updated.bpm > 0 &&
    updated.bpm !== existing.bpm &&
    c.req.query('scaleFactTimings') !== '0'
  ) {
    await musicService.scaleProjectFactTimings(id, existing.bpm / updated.bpm);
  }
  return c.json({ code: 200, message: '编辑项目成功', data: updated });
});

/** 删除曲目并级联清理其乐句树、分片曲谱、视图设置与上传图片 */
projectsRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const removed = await projectStore.remove(id);
  if (!removed) {
    return c.json({ code: 404, message: '项目不存在' }, 404);
  }
  await musicService.deleteProjectData(id);
  return c.json({ code: 200, message: '删除成功' });
});
