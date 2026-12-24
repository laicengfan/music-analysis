/** 后端服务启动入口：加载 Hono 应用并监听本地 HTTP 端口 */
import { serve } from '@hono/node-server';
import { app } from './app.js';

const port = Number(process.env.PORT || 8080);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Music Analysis v2 Hono server listening on http://localhost:${info.port}`);
});
