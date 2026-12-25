/**
 * 编辑器核心业务服务模块：
 * 统一协调工作区聚合、乐句树变更级联清理、分片曲谱读写、本曲动机库与音符头像图片资产，
 * 并维护多级 LRU 内存缓存与乐句->曲目反向索引以实现精确缓存失效。
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveServerPath } from '../config/paths.js';
import { randomUUID } from 'node:crypto';
import {
  scaleMotifsFactTimings,
  type Motif,
  type PhraseNode,
  type PhraseViewSettings,
} from '@music-analysis/shared';
import { phraseRepo, phraseSettingsRepo, shardedMotifRepo } from '../repositories/musicRepo.js';

const UPLOADS_ROOT = resolveServerPath('data/uploads');
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9_-]{1,80}\.(webp|png|jpg)$/;
const MAX_IMAGE_CACHE_ENTRIES = 64;
const MAX_WORKSPACE_CACHE_ENTRIES = 24;

/** 上传图片内存缓冲 LRU 缓存（key 为 projectId/filename） */
const imageBufferCache = new Map<string, { buffer: Buffer; contentType: string }>();
/** 各曲目图片列表缓存，避免每次打开工作区扫描目录 */
const imageListCache = new Map<string, ProjectImageAsset[]>();
/** 工作区聚合结果 LRU 缓存（最多 24 个曲目） */
const workspaceCache = new Map<string, WorkspaceData>();
/** 本曲全量动机库 LRU 缓存（仅进入编辑态时懒加载触发） */
const motifLibraryCache = new Map<string, LibraryMotifItem[]>();
/** 乐句 ID -> 所属曲目 ID 反向索引，用于写操作精准失效单个曲目缓存 */
const phraseToProjectIndex = new Map<string, string>();

export interface ProjectImageAsset {
  id: string;
  filename: string;
  url: string;
}

export interface LibraryMotifItem {
  phraseId: string;
  phraseTitle: string;
  motif: Motif;
}

export interface WorkspaceData {
  tree: PhraseNode[];
  phraseSettings: Record<string, PhraseViewSettings>;
  images: ProjectImageAsset[];
  firstLeafId: string | null;
  firstMotifs: Motif[];
}

function cacheImageBuffer(key: string, value: { buffer: Buffer; contentType: string }) {
  if (imageBufferCache.has(key)) {
    imageBufferCache.delete(key);
  } else if (imageBufferCache.size >= MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = imageBufferCache.keys().next().value;
    if (oldestKey !== undefined) imageBufferCache.delete(oldestKey);
  }
  imageBufferCache.set(key, value);
}

function cacheWorkspace(projectId: string, data: WorkspaceData) {
  if (workspaceCache.has(projectId)) {
    workspaceCache.delete(projectId);
  } else if (workspaceCache.size >= MAX_WORKSPACE_CACHE_ENTRIES) {
    const oldestKey = workspaceCache.keys().next().value;
    if (oldestKey !== undefined) workspaceCache.delete(oldestKey);
  }
  workspaceCache.set(projectId, data);
}

function invalidateProjectWorkspace(projectId: string) {
  workspaceCache.delete(projectId);
  motifLibraryCache.delete(projectId);
}

function invalidateByPhraseId(phraseId: string) {
  const mappedProjectId = phraseToProjectIndex.get(phraseId);
  if (mappedProjectId) {
    workspaceCache.delete(mappedProjectId);
    motifLibraryCache.delete(mappedProjectId);
  } else {
    // 尚未建立乐句到曲目映射（如刚导入尚未挂树）时清空缓存兜底，避免读到脏数据
    workspaceCache.clear();
    motifLibraryCache.clear();
  }
}

function evictProjectImagesFromCache(projectId: string) {
  imageListCache.delete(projectId);
  const prefix = `${projectId}/`;
  for (const key of imageBufferCache.keys()) {
    if (key.startsWith(prefix)) imageBufferCache.delete(key);
  }
}

function assertSafeProjectId(projectId: string): string {
  if (!SAFE_ID_REGEX.test(projectId)) {
    throw new Error('无效的曲目 ID');
  }
  return projectId;
}

function collectLeafIds(nodes: PhraseNode[]): Array<{ id: string; title: string }> {
  const res: Array<{ id: string; title: string }> = [];
  for (const node of nodes) {
    if (!node.is_category) {
      res.push({ id: node.id, title: node.title });
    }
    if (node.children?.length) {
      res.push(...collectLeafIds(node.children));
    }
  }
  return res;
}

function findFirstLeafId(nodes: PhraseNode[]): string | null {
  for (const node of nodes) {
    if (!node.is_category) return node.id;
    if (node.children?.length) {
      const found = findFirstLeafId(node.children);
      if (found) return found;
    }
  }
  return null;
}

/** 编辑器核心领域服务：聚合工作区数据、维护乐句树/曲谱/视图设置与图片资产缓存 */
export const musicService = {
  /** 聚合工作台首屏数据（乐句树、设置、图片与首乐句曲谱），优先命中 LRU 缓存 */
  async getWorkspaceData(projectId: string): Promise<WorkspaceData> {
    const cached = workspaceCache.get(projectId);
    if (cached) {
      // 命中缓存时刷新 LRU 热度位置
      cacheWorkspace(projectId, cached);
      return cached;
    }
    const [treeMap, settingsMap, images] = await Promise.all([
      phraseRepo.read(),
      phraseSettingsRepo.read(),
      this.listProjectImages(projectId).catch(() => []),
    ]);
    const tree = treeMap[projectId] ?? [];
    const leaves = collectLeafIds(tree);
    const firstLeafId = findFirstLeafId(tree);
    const firstMotifs = firstLeafId ? await shardedMotifRepo.get(firstLeafId) : [];
    const phraseSettings: Record<string, PhraseViewSettings> = {};
    for (const leaf of leaves) {
      phraseToProjectIndex.set(leaf.id, projectId);
      if (settingsMap[leaf.id]) {
        phraseSettings[leaf.id] = settingsMap[leaf.id];
      }
    }
    const workspace: WorkspaceData = {
      tree,
      phraseSettings,
      images,
      firstLeafId,
      firstMotifs,
    };
    cacheWorkspace(projectId, workspace);
    return workspace;
  },

  async getPhraseTree(projectId: string): Promise<PhraseNode[]> {
    const map = await phraseRepo.read();
    return map[projectId] ?? [];
  },

  /** 保存乐句树并对比前后叶子节点，级联删除已移除乐句的分片曲谱与视图设置 */
  async savePhraseTree(projectId: string, tree: PhraseNode[]): Promise<PhraseNode[]> {
    const { saved, removedLeafIds } = await phraseRepo.mutate((map) => {
      const prevLeaves = collectLeafIds(map[projectId] ?? []);
      const nextLeafIdSet = new Set(collectLeafIds(tree).map((l) => l.id));
      const removed = prevLeaves
        .map((l) => l.id)
        .filter((id) => !nextLeafIdSet.has(id));
      return {
        next: { ...map, [projectId]: tree },
        result: { saved: tree, removedLeafIds: removed },
      };
    });
    for (const leaf of collectLeafIds(tree)) {
      phraseToProjectIndex.set(leaf.id, projectId);
    }
    if (removedLeafIds.length > 0) {
      for (const id of removedLeafIds) {
        phraseToProjectIndex.delete(id);
      }
      await Promise.all([
        shardedMotifRepo.deleteMany(removedLeafIds),
        phraseSettingsRepo.mutate((map) => {
          const next = { ...map };
          for (const id of removedLeafIds) delete next[id];
          return { next, result: undefined };
        }),
      ]);
    }
    invalidateProjectWorkspace(projectId);
    return saved;
  },

  async getMotifs(phraseId: string): Promise<Motif[]> {
    return shardedMotifRepo.get(phraseId);
  },

  async saveMotifs(phraseId: string, motifs: Motif[]): Promise<Motif[]> {
    const saved = await shardedMotifRepo.save(phraseId, motifs);
    invalidateByPhraseId(phraseId);
    return saved;
  },

  /** 按 BPM 变更比例等比缩放指定曲目下全部乐句分片中的事实层时间戳 */
  async scaleProjectFactTimings(projectId: string, factor: number): Promise<void> {
    if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6) return;
    const treeMap = await phraseRepo.read();
    const leaves = collectLeafIds(treeMap[projectId] ?? []);
    if (leaves.length === 0) return;
    let anyChanged = false;
    await Promise.all(
      leaves.map(async (leaf) => {
        phraseToProjectIndex.set(leaf.id, projectId);
        const list = await shardedMotifRepo.get(leaf.id);
        const { motifs: scaled, changed } = scaleMotifsFactTimings(list, factor);
        if (changed) {
          anyChanged = true;
          await shardedMotifRepo.save(leaf.id, scaled);
        }
      }),
    );
    if (anyChanged) {
      invalidateProjectWorkspace(projectId);
    }
  },

  async getPhraseSettings(phraseId: string): Promise<PhraseViewSettings> {
    const map = await phraseSettingsRepo.read();
    return map[phraseId] ?? {};
  },

  async savePhraseSettings(
    phraseId: string,
    patch: PhraseViewSettings,
  ): Promise<PhraseViewSettings> {
    const saved = await phraseSettingsRepo.mutate((map) => {
      const merged = { ...(map[phraseId] ?? {}), ...patch } as PhraseViewSettings & {
        flow_reveal?: unknown;
      };
      delete merged.flow_reveal;
      return {
        next: { ...map, [phraseId]: merged },
        result: merged,
      };
    });
    invalidateByPhraseId(phraseId);
    return saved;
  },

  /** 跨全部乐句汇总本曲动机库（仅编辑态懒加载使用），带项目级 LRU 缓存 */
  async getProjectMotifLibrary(projectId: string): Promise<LibraryMotifItem[]> {
    const cached = motifLibraryCache.get(projectId);
    if (cached) return cached;
    const treeMap = await phraseRepo.read();
    const tree = treeMap[projectId] ?? [];
    const leaves = collectLeafIds(tree);
    const motifMap = await shardedMotifRepo.getMany(leaves.map((l) => l.id));
    const items: LibraryMotifItem[] = [];
    for (const leaf of leaves) {
      phraseToProjectIndex.set(leaf.id, projectId);
      const motifs = motifMap.get(leaf.id) ?? [];
      for (const motif of motifs) {
        items.push({
          phraseId: leaf.id,
          phraseTitle: leaf.title,
          motif,
        });
      }
    }
    if (motifLibraryCache.size >= MAX_WORKSPACE_CACHE_ENTRIES) {
      const oldestKey = motifLibraryCache.keys().next().value;
      if (oldestKey !== undefined) motifLibraryCache.delete(oldestKey);
    }
    motifLibraryCache.set(projectId, items);
    return items;
  },

  /** 删除曲目时并行清理乐句树、全部乐句分片、视图设置及上传图片目录 */
  async deleteProjectData(projectId: string): Promise<void> {
    const treeMap = await phraseRepo.read();
    const tree = treeMap[projectId] ?? [];
    const leafIds = new Set(collectLeafIds(tree).map((l) => l.id));

    const tasks: Array<Promise<unknown>> = [
      phraseRepo.mutate((map) => {
        const next = { ...map };
        delete next[projectId];
        return { next, result: undefined };
      }),
    ];

    if (leafIds.size > 0) {
      tasks.push(
        shardedMotifRepo.deleteMany(leafIds),
        phraseSettingsRepo.mutate((map) => {
          const next = { ...map };
          for (const id of leafIds) delete next[id];
          return { next, result: undefined };
        }),
      );
      for (const id of leafIds) {
        phraseToProjectIndex.delete(id);
      }
    }

    if (SAFE_ID_REGEX.test(projectId)) {
      evictProjectImagesFromCache(projectId);
      tasks.push(rm(join(UPLOADS_ROOT, projectId), { recursive: true, force: true }).catch(() => {}));
    }

    invalidateProjectWorkspace(projectId);
    await Promise.all(tasks);
  },

  /** 校验并保存 Base64 裁剪图片（PNG/JPG/WebP，<=2MB），同步更新图片缓冲与目录缓存 */
  async saveProjectImage(projectId: string, dataUrl: string): Promise<ProjectImageAsset> {
    const safeProjectId = assertSafeProjectId(projectId);
    const match = dataUrl.match(/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      throw new Error('仅支持 PNG / JPG / WebP 图片');
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      throw new Error('图片大小需在 2MB 以内');
    }
    const dir = join(UPLOADS_ROOT, safeProjectId);
    await mkdir(dir, { recursive: true });
    const id = randomUUID().slice(0, 12);
    const filename = `${id}.${ext}`;
    await writeFile(join(dir, filename), buffer);
    const contentType = ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg';
    cacheImageBuffer(`${safeProjectId}/${filename}`, { buffer, contentType });
    const asset: ProjectImageAsset = {
      id,
      filename,
      url: `/api/uploads/${safeProjectId}/${filename}`,
    };
    const existingList = imageListCache.get(safeProjectId);
    if (existingList) {
      imageListCache.set(safeProjectId, [asset, ...existingList]);
    }
    invalidateProjectWorkspace(safeProjectId);
    return asset;
  },

  async listProjectImages(projectId: string): Promise<ProjectImageAsset[]> {
    const safeProjectId = assertSafeProjectId(projectId);
    const cached = imageListCache.get(safeProjectId);
    if (cached) return cached;
    const dir = join(UPLOADS_ROOT, safeProjectId);
    try {
      const files = await readdir(dir);
      const list = files
        .filter((f) => SAFE_FILENAME_REGEX.test(f))
        .map((filename) => ({
          id: filename.split('.')[0],
          filename,
          url: `/api/uploads/${safeProjectId}/${filename}`,
        }));
      imageListCache.set(safeProjectId, list);
      return list;
    } catch {
      imageListCache.set(safeProjectId, []);
      return [];
    }
  },

  async readProjectImage(
    projectId: string,
    filename: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    if (!SAFE_ID_REGEX.test(projectId) || !SAFE_FILENAME_REGEX.test(filename)) {
      return null;
    }
    const cacheKey = `${projectId}/${filename}`;
    const cached = imageBufferCache.get(cacheKey);
    if (cached) {
      cacheImageBuffer(cacheKey, cached);
      return cached;
    }
    const filePath = join(UPLOADS_ROOT, projectId, filename);
    try {
      const buffer = await readFile(filePath);
      const ext = filename.split('.').pop();
      const contentType =
        ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg';
      const entry = { buffer, contentType };
      cacheImageBuffer(cacheKey, entry);
      return entry;
    } catch {
      return null;
    }
  },

  async deleteProjectImage(projectId: string, filename: string): Promise<boolean> {
    if (!SAFE_ID_REGEX.test(projectId) || !SAFE_FILENAME_REGEX.test(filename)) {
      return false;
    }
    imageBufferCache.delete(`${projectId}/${filename}`);
    const existingList = imageListCache.get(projectId);
    if (existingList) {
      imageListCache.set(
        projectId,
        existingList.filter((a) => a.filename !== filename),
      );
    }
    invalidateProjectWorkspace(projectId);
    const filePath = join(UPLOADS_ROOT, projectId, filename);
    try {
      await rm(filePath, { force: true });
      return true;
    } catch {
      return false;
    }
  },
};
