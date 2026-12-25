import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resolveServerPath } from '../config/paths.js';
import type { Motif } from '@music-analysis/shared';

type MotifMap = Record<string, Motif[]>;

const SAFE_PHRASE_ID_REGEX = /^[a-zA-Z0-9_-]{1,100}$/;

export interface ShardedMotifRepoOptions {
  /** 内存中最多缓存的乐句动机数组数量（超出按 LRU 淘汰） */
  maxCacheEntries?: number;
}

/**
 * 按乐句分片的 JSON 曲谱仓储（`data/motifs/<phraseId>.json`）：
 * - 单乐句 O(1) 读写与 tmp -> rename 原子落盘（编辑单条乐句不影响其他曲目）
 * - 自动将旧版单文件 `data/motifs.json` 一次性迁移为分片目录并保留 `.legacy.json.bak` 备份
 * - 单乐句写队列串行化、并发读单飞合并与内存版本号（支撑 O(1) ETag/304）
 */
export class ShardedMotifRepository {
  private readonly dirPath: string;
  private readonly legacyFilePath: string;
  private readonly seedFactory: () => MotifMap;
  private readonly maxCacheEntries: number;
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private readonly cache = new Map<string, Motif[]>();
  private readonly versions = new Map<string, number>();
  private readonly inflightReads = new Map<string, Promise<Motif[]>>();
  private readonly writeQueues = new Map<string, Promise<void>>();
  private versionSeq = 1;

  constructor(
    relativeDir: string,
    legacyRelativePath: string,
    seedFactory: () => MotifMap,
    options: ShardedMotifRepoOptions = {},
  ) {
    this.dirPath = resolveServerPath(relativeDir);
    this.legacyFilePath = resolveServerPath(legacyRelativePath);
    this.seedFactory = seedFactory;
    this.maxCacheEntries = options.maxCacheEntries ?? 160;
  }

  private assertSafePhraseId(phraseId: string): string {
    if (!SAFE_PHRASE_ID_REGEX.test(phraseId)) {
      throw new Error(`无效的乐句 ID: ${phraseId}`);
    }
    return phraseId;
  }

  private filePathFor(phraseId: string): string {
    return join(this.dirPath, `${this.assertSafePhraseId(phraseId)}.json`);
  }

  private putCache(phraseId: string, motifs: Motif[]) {
    if (this.cache.has(phraseId)) {
      this.cache.delete(phraseId);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(phraseId, motifs);
  }

  private async atomicWriteFile(filePath: string, data: Motif[]): Promise<void> {
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
    await writeFile(tmpPath, JSON.stringify(data), 'utf-8');
    await rename(tmpPath, filePath);
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await mkdir(this.dirPath, { recursive: true });

      // 首次启动时将旧版单文件 motifs.json 自动迁移为按乐句分片的独立文件
      if (existsSync(this.legacyFilePath)) {
        const raw = await readFile(this.legacyFilePath, 'utf-8');
        const legacyMap = JSON.parse(raw) as MotifMap;
        const entries = Object.entries(legacyMap);
        await Promise.all(
          entries.map(async ([phraseId, motifs]) => {
            if (!SAFE_PHRASE_ID_REGEX.test(phraseId)) return;
            const target = join(this.dirPath, `${phraseId}.json`);
            if (!existsSync(target)) {
              await this.atomicWriteFile(target, motifs);
            }
          }),
        );
        const backupPath = `${this.legacyFilePath.replace(/\.json$/, '')}.legacy.json.bak`;
        await rename(this.legacyFilePath, backupPath).catch(() => {});
        this.initialized = true;
        return;
      }

      // 全新工作区目录为空时，写入内置示例乐句种子数据
      const existing = await readdir(this.dirPath);
      const hasJson = existing.some((f) => f.endsWith('.json'));
      if (!hasJson) {
        const seed = this.seedFactory();
        await Promise.all(
          Object.entries(seed).map(async ([phraseId, motifs]) => {
            if (!SAFE_PHRASE_ID_REGEX.test(phraseId)) return;
            await this.atomicWriteFile(join(this.dirPath, `${phraseId}.json`), motifs);
            this.putCache(phraseId, motifs);
          }),
        );
      }
      this.initialized = true;
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private enqueueWrite<R>(phraseId: string, task: () => Promise<R>): Promise<R> {
    const prev = this.writeQueues.get(phraseId) ?? Promise.resolve();
    const run = prev.then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.writeQueues.set(phraseId, tail);
    void tail.finally(() => {
      if (this.writeQueues.get(phraseId) === tail) {
        this.writeQueues.delete(phraseId);
      }
    });
    return run;
  }

  async get(phraseId: string): Promise<Motif[]> {
    const safeId = this.assertSafePhraseId(phraseId);
    await this.ensureInitialized();

    const cached = this.cache.get(safeId);
    if (cached) {
      this.putCache(safeId, cached);
      return cached;
    }

    const inflight = this.inflightReads.get(safeId);
    if (inflight) return inflight;

    const loader = (async () => {
      const target = this.filePathFor(safeId);
      try {
        const raw = await readFile(target, 'utf-8');
        const parsed = JSON.parse(raw) as Motif[];
        this.putCache(safeId, parsed);
        if (!this.versions.has(safeId)) {
          this.versions.set(safeId, ++this.versionSeq);
        }
        return parsed;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          this.putCache(safeId, []);
          return [];
        }
        throw err;
      }
    })();

    this.inflightReads.set(safeId, loader);
    try {
      return await loader;
    } finally {
      if (this.inflightReads.get(safeId) === loader) {
        this.inflightReads.delete(safeId);
      }
    }
  }

  async getMany(phraseIds: string[]): Promise<Map<string, Motif[]>> {
    await this.ensureInitialized();
    const uniqueIds = Array.from(new Set(phraseIds));
    const entries = await Promise.all(
      uniqueIds.map(async (id) => [id, await this.get(id)] as const),
    );
    return new Map(entries);
  }

  getVersion(phraseId: string): number {
    return this.versions.get(phraseId) ?? 0;
  }

  async save(phraseId: string, motifs: Motif[]): Promise<Motif[]> {
    const safeId = this.assertSafePhraseId(phraseId);
    return this.enqueueWrite(safeId, async () => {
      await this.ensureInitialized();
      const target = this.filePathFor(safeId);
      await this.atomicWriteFile(target, motifs);
      this.putCache(safeId, motifs);
      this.versions.set(safeId, ++this.versionSeq);
      return motifs;
    });
  }

  async deleteMany(phraseIds: Iterable<string>): Promise<void> {
    await this.ensureInitialized();
    const ids = Array.from(phraseIds);
    await Promise.all(
      ids.map((phraseId) => {
        if (!SAFE_PHRASE_ID_REGEX.test(phraseId)) return Promise.resolve();
        return this.enqueueWrite(phraseId, async () => {
          this.cache.delete(phraseId);
          this.versions.delete(phraseId);
          await rm(join(this.dirPath, `${phraseId}.json`), { force: true });
        });
      }),
    );
  }
}
