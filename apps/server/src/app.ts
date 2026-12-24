import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import { etag } from 'hono/etag';
import { projectsRouter } from './routes/projects.js';
import { editorRouter } from './routes/editor.js';
import { audioRouter } from './routes/audio.js';

/** 创建并装配 Hono 主应用（中间件、压缩、ETag、CORS、路由挂载与全局错误处理） */
export function createApp(): Hono {
  const app = new Hono();

  const compressMiddleware = compress();
  const etagMiddleware = etag();

  app.use('/api/*', async (c, next) => {
    // 已压缩图片、音轨流与 MIDI 等二进制资源跳过 gzip 压缩与 ETag 哈希开销
    if (
      c.req.path.startsWith('/api/uploads/') ||
      (c.req.path.startsWith('/api/audio/jobs/') &&
        (c.req.path.includes('/stems/') ||
          c.req.path.includes('/midi/') ||
          c.req.path.endsWith('/stems.zip')))
    ) {
      return next();
    }
    const isReadMethod = c.req.method === 'GET' || c.req.method === 'HEAD';
    const hasCustomEtag = /^\/api\/phrases\/[^/]+\/motifs$/.test(c.req.path);
    return compressMiddleware(c, async () => {
      if (isReadMethod && !hasCustomEtag) {
        await etagMiddleware(c, next);
      } else {
        await next();
      }
    });
  });

  app.use('/api/*', async (c, next) => {
    await next();
    if (c.req.method === 'GET' && !c.res.headers.has('Cache-Control')) {
      c.res.headers.set('Cache-Control', 'no-cache');
    }
  });

  app.use(
    '/api/*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.get('/api/health', (c) => {
    return c.json({ code: 200, message: 'ok', data: { status: 'healthy' } });
  });

  app.route('/api/projects', projectsRouter);
  app.route('/api', editorRouter);
  app.route('/api', audioRouter);

  app.onError((err, c) => {
    console.error('[Server Error]', err);
    return c.json({ code: 500, message: '服务器内部错误' }, 500);
  });

  return app;
}

export const app = createApp();
