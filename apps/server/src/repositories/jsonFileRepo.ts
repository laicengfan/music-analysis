import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { resolveServerPath } from '../config/paths.js';

export interface JsonRepoOptions {
  /** 是否使用紧凑 JSON 序列化（降低大体积曲谱的磁盘 I/O 与解析耗时） */
  compact?: boolean;
  /** 热读缓存期间跳过重复 fs.stat() 校验的 TTL 窗口（毫秒） */
  statTtlMs?: number;
}

/** 通用本地 JSON 文件仓储：提供单飞并发读合并、mtime 缓存与临时文件原子替换写入 */
export class JsonFileRepository<T> {
  private readonly filePath: string;
  private readonly seedFactory: () => T;
  private readonly compact: boolean;
  private readonly statTtlMs: number;
  private writeQueue: Promise<void> = Promise.resolve();
  private inflightRead: Promise<T> | null = null;
  private fileEnsured = false;
  private cache: { mtimeMs: number; size: number; checkedAt: number; data: T } | null = null;

  constructor(relativePath: string, seedFactory: () => T, options: JsonRepoOptions = {}) {
    this.filePath = resolveServerPath(relativePath);
    this.seedFactory = seedFactory;
    this.compact = options.compact ?? false;
    this.statTtlMs = options.statTtlMs ?? 120;
  }

  private serialize(data: T): string {
    return this.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  }

  private async atomicWrite(raw: string): Promise<{ mtimeMs: number; size: number }> {
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpPath, raw, 'utf-8');
    await rename(tmpPath, this.filePath);
    const info = await stat(this.filePath);
    return { mtimeMs: info.mtimeMs, size: info.size };
  }

  private async ensureFile(): Promise<void> {
    if (this.fileEnsured && this.cache) return;
    if (!existsSync(this.filePath)) {
      await mkdir(dirname(this.filePath), { recursive: true });
      const seed = this.seedFactory();
      const info = await this.atomicWrite(this.serialize(seed));
      this.cache = { ...info, checkedAt: Date.now(), data: seed };
    }
    this.fileEnsured = true;
  }

  async read(): Promise<T> {
    const now = Date.now();
    if (this.cache && now - this.cache.checkedAt < this.statTtlMs) {
      return this.cache.data;
    }
    if (this.inflightRead) {
      return this.inflightRead;
    }
    const loader = (async () => {
      await this.ensureFile();
      if (this.cache) {
        const info = await stat(this.filePath);
        if (info.mtimeMs === this.cache.mtimeMs && info.size === this.cache.size) {
          this.cache.checkedAt = Date.now();
          return this.cache.data;
        }
      }
      const [raw, info] = await Promise.all([
        readFile(this.filePath, 'utf-8'),
        stat(this.filePath),
      ]);
      const parsed = JSON.parse(raw) as T;
      this.cache = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        checkedAt: Date.now(),
        data: parsed,
      };
      return parsed;
    })();
    this.inflightRead = loader;
    try {
      return await loader;
    } finally {
      if (this.inflightRead === loader) {
        this.inflightRead = null;
      }
    }
  }

  async mutate<R>(fn: (data: T) => { next: T; result: R }): Promise<R> {
    const task = async () => {
      const current = await this.read();
      const { next, result } = fn(current);
      const info = await this.atomicWrite(this.serialize(next));
      this.cache = { ...info, checkedAt: Date.now(), data: next };
      return result;
    };
    const run = this.writeQueue.then(task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
