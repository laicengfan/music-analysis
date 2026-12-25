/**
 * 服务端路径锚点模块：
 * 基于模块自身位置定位 `apps/server` 根目录，确保从任意工作目录启动服务或运行单元测试时，
 * 数据文件、上传资源与 AI Worker 均严格读写 `apps/server` 下，避免污染仓库根目录。
 */
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));

/** `apps/server` 根目录绝对路径 */
export const SERVER_ROOT = resolve(currentDir, '../..');

/** 将相对服务端根目录的路径解析为绝对路径（绝对路径原样保留） */
export function resolveServerPath(targetPath: string): string {
  return isAbsolute(targetPath) ? targetPath : resolve(SERVER_ROOT, targetPath);
}
