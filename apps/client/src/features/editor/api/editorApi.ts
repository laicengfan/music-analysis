/**
 * 编辑器核心前端 API 客户端：对接工作区聚合、乐句树、分片曲谱、动机库、视图设置及图片资产接口。
 */
import { request } from '@/api/http';
import { IS_DEMO_MODE, demoEditorApi } from '@/demo/demoBackend';
import type { Motif, PhraseNode, PhraseViewSettings, Project } from '@music-analysis/shared';

export interface LibraryMotifItem {
  phraseId: string;
  phraseTitle: string;
  motif: Motif;
}

export interface ProjectImageAsset {
  id: string;
  filename: string;
  url: string;
}

export interface ProjectWorkspaceData {
  project: Project;
  tree: PhraseNode[];
  phraseSettings?: Record<string, PhraseViewSettings>;
  images?: ProjectImageAsset[];
  firstLeafId: string | null;
  firstMotifs: Motif[];
}

export const editorApi = {
  /** 获取工作台首屏聚合数据（曲目 + 乐句树 + 设置 + 图片列表 + 首乐句曲谱） */
  getWorkspace(projectId: string): Promise<ProjectWorkspaceData> {
    if (IS_DEMO_MODE) return demoEditorApi.getWorkspace(projectId);
    return request<ProjectWorkspaceData>(
      `/projects/${encodeURIComponent(projectId)}/workspace`,
    );
  },

  /** 保存曲目乐句树结构 */
  async savePhraseTree(projectId: string, tree: PhraseNode[]): Promise<PhraseNode[]> {
    if (IS_DEMO_MODE) return demoEditorApi.savePhraseTree(projectId, tree);
    const res = await request<{ tree: PhraseNode[] }>(
      `/projects/${encodeURIComponent(projectId)}/phrases`,
      {
        method: 'PUT',
        body: JSON.stringify({ tree }),
      },
    );
    return res.tree;
  },

  /** 懒加载本曲全量动机库（进入编辑态时触发） */
  async getMotifLibrary(projectId: string): Promise<LibraryMotifItem[]> {
    if (IS_DEMO_MODE) return demoEditorApi.getMotifLibrary(projectId);
    const res = await request<{ items: LibraryMotifItem[] }>(
      `/projects/${encodeURIComponent(projectId)}/motif-library`,
    );
    return res.items;
  },

  /** 读取单乐句动机与音符数组（后端支持 O(1) ETag/304） */
  async getMotifs(phraseId: string): Promise<Motif[]> {
    if (IS_DEMO_MODE) return demoEditorApi.getMotifs(phraseId);
    const res = await request<{ motifs: Motif[] }>(
      `/phrases/${encodeURIComponent(phraseId)}/motifs`,
    );
    return res.motifs;
  },

  /** 保存单乐句动机与音符数组 */
  async saveMotifs(phraseId: string, motifs: Motif[]): Promise<Motif[]> {
    if (IS_DEMO_MODE) return demoEditorApi.saveMotifs(phraseId, motifs);
    const res = await request<{ motifs: Motif[] }>(
      `/phrases/${encodeURIComponent(phraseId)}/motifs`,
      {
        method: 'PUT',
        body: JSON.stringify({ motifs }),
      },
    );
    return res.motifs;
  },

  /** 局部更新单乐句视图与动效设置 */
  async updatePhraseSettings(
    phraseId: string,
    patch: PhraseViewSettings,
  ): Promise<PhraseViewSettings> {
    if (IS_DEMO_MODE) return demoEditorApi.updatePhraseSettings(phraseId, patch);
    const res = await request<{ settings: PhraseViewSettings }>(
      `/phrases/${encodeURIComponent(phraseId)}/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
    return res.settings;
  },

  /** 获取曲目已上传的音符头像列表 */
  async listImages(projectId: string): Promise<ProjectImageAsset[]> {
    if (IS_DEMO_MODE) return demoEditorApi.listImages(projectId);
    const res = await request<{ items: ProjectImageAsset[] }>(
      `/projects/${encodeURIComponent(projectId)}/assets/images`,
    );
    return res.items;
  },

  /** 上传裁剪后的音符圆形头像（Base64 WebP/PNG） */
  async uploadImage(projectId: string, dataUrl: string): Promise<ProjectImageAsset> {
    if (IS_DEMO_MODE) return demoEditorApi.uploadImage(projectId, dataUrl);
    return request<ProjectImageAsset>(
      `/projects/${encodeURIComponent(projectId)}/assets/image`,
      {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      },
    );
  },

  /** 删除指定音符头像资产 */
  async deleteImage(projectId: string, filename: string): Promise<void> {
    if (IS_DEMO_MODE) return demoEditorApi.deleteImage(projectId, filename);
    await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/assets/images/${encodeURIComponent(filename)}`,
      {
        method: 'DELETE',
      },
    );
  },
};
