/**
 * 前端统一 HTTP 请求封装模块：
 * 集中处理 API 基础路径、超时 AbortController 取消、服务端错误封包提取与网络异常归一化。
 */
export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
const DEFAULT_TIMEOUT_MS = 10_000;

export interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

/** 发送带超时保护的 JSON HTTP 请求并自动解包 { code, message, data } */
export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...fetchOptions.headers,
      },
    });

    const json = await response.json().catch(() => null);

    if (!response.ok) {
      const msg =
        (json && typeof json.message === 'string' && json.message) ||
        `请求失败 (${response.status})`;
      throw new ApiError(msg, response.status);
    }

    return (json?.data ?? json) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('请求超时，请检查后端服务是否正常运行', 408);
    }
    throw new ApiError('网络异常，无法连接到服务器', 0);
  } finally {
    window.clearTimeout(timer);
  }
}
