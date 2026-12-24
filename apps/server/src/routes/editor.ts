/**
 * 编辑器核心 REST 路由模块：承载工作区聚合、乐句树、分片动机曲谱（O(1) ETag）、
 * 单乐句视图设置及音符自定义头像图片资产的上传/读取/删除。
 */
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  PhraseViewSettingsSchema,
  SaveMotifsSchema,
  SavePhrasesSchema,
} from '@music-analysis/shared';
import { projectStore } from '../store/projectStore.js';
import { musicService } from '../services/musicService.js';
import { shardedMotifRepo } from '../repositories/musicRepo.js';

export const editorRouter = new Hono();

/** 路由参数 ID 安全白名单正则，防止路径穿越 */
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;

/** 校验曲目或乐句 ID 是否合法 */
function isValidId(id: string): boolean {
  return SAFE_ID_RE.test(id);
}

/** 获取工作台首屏聚合数据（曲目 + 乐句树 + 设置 + 图片列表 + 首乐句曲谱，不含重型动机库） */
editorRouter.get('/projects/:projectId/workspace', async (c) => {
  const projectId = c.req.param('projectId');
  if (!isValidId(projectId)) {
    return c.json({ code: 400, message: '无效的项目 ID' }, 400);
  }
  const project = await projectStore.getById(projectId);
  if (!project) {
    return c.json({ code: 404, message: '项目不存在' }, 404);
  }
  const workspace = await musicService.getWorkspaceData(projectId);
  return c.json({
    code: 200,
    message: '请求成功',
    data: {
      project,
      ...workspace,
    },
  });
});

/** 获取曲目乐句树结构 */
editorRouter.get('/projects/:projectId/phrases', async (c) => {
  const projectId = c.req.param('projectId');
  if (!isValidId(projectId)) {
    return c.json({ code: 400, message: '无效的项目 ID' }, 400);
  }
  const tree = await musicService.getPhraseTree(projectId);
  return c.json({ code: 200, message: '请求成功', data: { tree } });
});

/** 保存乐句树，后端自动清理被删除乐句的曲谱分片与视图设置 */
editorRouter.put(
  '/projects/:projectId/phrases',
  zValidator('json', SavePhrasesSchema),
  async (c) => {
    const projectId = c.req.param('projectId');
    if (!isValidId(projectId)) {
      return c.json({ code: 400, message: '无效的项目 ID' }, 400);
    }
    const { tree } = c.req.valid('json');
    const saved = await musicService.savePhraseTree(projectId, tree);
    return c.json({ code: 200, message: '乐句树保存成功', data: { tree: saved } });
  },
);

/** 按需获取本曲全部动机库（仅前端进入编辑态时懒加载） */
editorRouter.get('/projects/:projectId/motif-library', async (c) => {
  const projectId = c.req.param('projectId');
  if (!isValidId(projectId)) {
    return c.json({ code: 400, message: '无效的项目 ID' }, 400);
  }
  const items = await musicService.getProjectMotifLibrary(projectId);
  return c.json({ code: 200, message: '请求成功', data: { items } });
});

/** 读取单乐句动机曲谱：优先基于内存分片版本号 O(1) 返回弱 ETag/304 */
editorRouter.get('/phrases/:phraseId/motifs', async (c) => {
  const phraseId = c.req.param('phraseId');
  if (!isValidId(phraseId)) {
    return c.json({ code: 400, message: '无效的乐句 ID' }, 400);
  }
  const warmVer = shardedMotifRepo.getVersion(phraseId);
  if (warmVer > 0) {
    const tag = `W/"m-${phraseId}-${warmVer}"`;
    if (c.req.header('if-none-match') === tag) {
      return c.body(null, 304, { ETag: tag, 'Cache-Control': 'no-cache' });
    }
  }
  const motifs = await musicService.getMotifs(phraseId);
  const ver = shardedMotifRepo.getVersion(phraseId);
  if (ver > 0) {
    c.header('ETag', `W/"m-${phraseId}-${ver}"`);
  }
  return c.json({ code: 200, message: '请求成功', data: { motifs } });
});

/** 原子保存单乐句动机与音符数组 */
editorRouter.put(
  '/phrases/:phraseId/motifs',
  zValidator('json', SaveMotifsSchema),
  async (c) => {
    const phraseId = c.req.param('phraseId');
    if (!isValidId(phraseId)) {
      return c.json({ code: 400, message: '无效的乐句 ID' }, 400);
    }
    const { motifs } = c.req.valid('json');
    const saved = await musicService.saveMotifs(phraseId, motifs);
    return c.json({ code: 200, message: '动机与音符保存成功', data: { motifs: saved } });
  },
);

/** 获取单乐句视图与播放动效设置 */
editorRouter.get('/phrases/:phraseId/settings', async (c) => {
  const phraseId = c.req.param('phraseId');
  if (!isValidId(phraseId)) {
    return c.json({ code: 400, message: '无效的乐句 ID' }, 400);
  }
  const settings = await musicService.getPhraseSettings(phraseId);
  return c.json({ code: 200, message: '请求成功', data: { settings } });
});

/** 局部更新单乐句视图与播放动效设置 */
editorRouter.patch(
  '/phrases/:phraseId/settings',
  zValidator('json', PhraseViewSettingsSchema),
  async (c) => {
    const phraseId = c.req.param('phraseId');
    if (!isValidId(phraseId)) {
      return c.json({ code: 400, message: '无效的乐句 ID' }, 400);
    }
    const patch = c.req.valid('json');
    const saved = await musicService.savePhraseSettings(phraseId, patch);
    return c.json({ code: 200, message: '视图设置已保存', data: { settings: saved } });
  },
);

/** 获取曲目已上传的音符头像图片列表 */
editorRouter.get('/projects/:projectId/assets/images', async (c) => {
  try {
    const items = await musicService.listProjectImages(c.req.param('projectId'));
    return c.json({ code: 200, message: '请求成功', data: { items } });
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '请求失败' }, 400);
  }
});

/** 上传裁剪后的 Base64 音符头像（仅支持 PNG/JPG/WebP，上限 2MB） */
editorRouter.post('/projects/:projectId/assets/image', async (c) => {
  try {
    const body = (await c.req.json()) as { dataUrl?: unknown };
    if (typeof body?.dataUrl !== 'string') {
      return c.json({ code: 400, message: '缺少图片数据 dataUrl' }, 400);
    }
    const created = await musicService.saveProjectImage(c.req.param('projectId'), body.dataUrl);
    return c.json({ code: 201, message: '图片上传成功', data: created }, 201);
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '上传失败' }, 400);
  }
});

/** 删除指定音符头像文件并淘汰内存缓存 */
editorRouter.delete('/projects/:projectId/assets/images/:filename', async (c) => {
  const ok = await musicService.deleteProjectImage(
    c.req.param('projectId'),
    c.req.param('filename'),
  );
  if (!ok) {
    return c.json({ code: 400, message: '无效的图片文件' }, 400);
  }
  return c.json({ code: 200, message: '图片已删除' });
});

/** 读取音符头像二进制内容（设置 immutable 强缓存响应头） */
editorRouter.get('/uploads/:projectId/:filename', async (c) => {
  const result = await musicService.readProjectImage(
    c.req.param('projectId'),
    c.req.param('filename'),
  );
  if (!result) {
    return c.text('Not Found', 404);
  }
  return new Response(new Uint8Array(result.buffer), {
    status: 200,
    headers: {
      'Content-Type': result.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});
