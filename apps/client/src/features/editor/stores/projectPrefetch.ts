/**
 * 跨页视图过渡与悬停预取模块：
 * 独立于 editorStore，避免曲目列表首页冷启动引入 Tone.js 与 Smplr 音频依赖。
 */
import { ref } from 'vue';
import type { Motif, PhraseNode, PhraseViewSettings, Project } from '@music-analysis/shared';
import { editorApi, type ProjectImageAsset } from '../api/editorApi';

export interface PrefetchedProjectEntry {
  project: Project;
  phraseTree: PhraseNode[];
  phraseSettings?: Record<string, PhraseViewSettings>;
  images?: ProjectImageAsset[];
  firstLeafId: string | null;
  firstMotifs: Motif[] | null;
  ts: number;
}

/** 跨页视图过渡共享曲目 ID：独立于 editorStore，避免首页列表冷启动引入 Tone.js 与采样器 */
export const transitionProjectId = ref<string | null>(null);

export const projectPrefetchCache = new Map<string, PrefetchedProjectEntry>();
export const prefetchPromises = new Map<string, Promise<void>>();

export function invalidateProjectPrefetch(projectId?: string | null) {
  if (projectId) {
    projectPrefetchCache.delete(projectId);
  }
}

export function prefetchProject(projectId: string) {
  if (!projectId) return;
  const existing = projectPrefetchCache.get(projectId);
  if (existing && Date.now() - existing.ts < 30_000) return;
  if (prefetchPromises.has(projectId)) return;

  const p = (async () => {
    try {
      const ws = await editorApi.getWorkspace(projectId);
      projectPrefetchCache.set(projectId, {
        project: ws.project,
        phraseTree: ws.tree,
        phraseSettings: ws.phraseSettings ?? {},
        images: ws.images,
        firstLeafId: ws.firstLeafId,
        firstMotifs: ws.firstMotifs,
        ts: Date.now(),
      });
    } catch {
      // 忽略瞬时悬停预取失败，进入详情页时 loadProject 会正常重试加载
    } finally {
      prefetchPromises.delete(projectId);
    }
  })();

  prefetchPromises.set(projectId, p);
}
