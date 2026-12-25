/**
 * 项目资产与动机库懒加载领域切片：
 * 负责本曲全量动机库按需加载、单乐句局部更新与合并去重，
 * 以及音符/动机头像图片资产的拉取兜底、上传与删除引用清理。
 */
import type { Ref, ShallowRef } from 'vue';
import type { Motif, PhraseNode, Project } from '@music-analysis/shared';
import { editorApi, type LibraryMotifItem, type ProjectImageAsset } from '../../api/editorApi';
import { invalidateProjectPrefetch } from '../projectPrefetch';
import { clone, findPhraseTitle } from './editorHelpers';

interface ProjectAssetsSliceDeps {
  project: Ref<Project | null>;
  phraseTree: Ref<PhraseNode[]>;
  motifs: Ref<Motif[]>;
  motifLibrary: ShallowRef<LibraryMotifItem[]>;
  motifLibraryLoading: Ref<boolean>;
  projectImages: Ref<ProjectImageAsset[]>;
  imageUploading: Ref<boolean>;
}

export function useProjectAssetsSlice(deps: ProjectAssetsSliceDeps) {
  const {
    project,
    phraseTree,
    motifs,
    motifLibrary,
    motifLibraryLoading,
    projectImages,
    imageUploading,
  } = deps;

  let motifLibraryLoadedForProjectId: string | null = null;
  let motifLibraryInflight: { projectId: string; promise: Promise<void> } | null = null;
  let motifLibraryGen = 0;

  function resetMotifLibrary() {
    motifLibraryGen += 1;
    motifLibraryInflight = null;
    motifLibraryLoading.value = false;
    motifLibrary.value = [];
    motifLibraryLoadedForProjectId = null;
  }

  /** 按需懒加载本曲全量动机库（仅进入编辑态时请求一次） */
  async function ensureMotifLibraryLoaded(force = false): Promise<void> {
    const projId = project.value?.id;
    if (!projId) return;
    if (!force && motifLibraryLoadedForProjectId === projId) return;
    if (!force && motifLibraryInflight?.projectId === projId) return motifLibraryInflight.promise;

    const myGen = ++motifLibraryGen;
    motifLibraryLoading.value = true;
    const task = (async () => {
      try {
        const items = await editorApi.getMotifLibrary(projId);
        if (myGen === motifLibraryGen && project.value?.id === projId) {
          motifLibrary.value = items;
          motifLibraryLoadedForProjectId = projId;
        }
      } catch {
        // 非致命错误：下次进入编辑态可自动重试加载动机库
      } finally {
        if (myGen === motifLibraryGen) {
          motifLibraryLoading.value = false;
          motifLibraryInflight = null;
        }
      }
    })();
    motifLibraryInflight = { projectId: projId, promise: task };
    return task;
  }

  function patchMotifLibraryForPhrase(phraseId: string, updatedMotifs: Motif[]) {
    if (!project.value?.id || motifLibraryLoadedForProjectId !== project.value.id) return;
    const title = findPhraseTitle(phraseTree.value, phraseId) || '未命名乐句';
    const nextItems = motifLibrary.value.filter((it) => it.phraseId !== phraseId);
    for (const m of updatedMotifs) {
      nextItems.push({ phraseId, phraseTitle: title, motif: m });
    }
    motifLibrary.value = nextItems;
  }

  async function refreshMotifLibraryIfLoaded(): Promise<void> {
    if (!project.value?.id || motifLibraryLoadedForProjectId !== project.value.id) return;
    await ensureMotifLibraryLoaded(true);
  }

  function setProjectImages(images: ProjectImageAsset[]) {
    projectImages.value = clone(images);
  }

  function loadProjectImagesFallback(projectId: string, isStillCurrent: () => boolean) {
    void editorApi
      .listImages(projectId)
      .then((items) => {
        if (isStillCurrent() && project.value?.id === projectId) {
          projectImages.value = items;
        }
      })
      .catch(() => {
        if (isStillCurrent()) projectImages.value = [];
      });
  }

  async function uploadProjectImageDataUrl(dataUrl: string): Promise<ProjectImageAsset> {
    if (!project.value) {
      throw new Error('当前未加载曲目');
    }
    const targetProjectId = project.value.id;
    imageUploading.value = true;
    try {
      const asset = await editorApi.uploadImage(targetProjectId, dataUrl);
      invalidateProjectPrefetch(targetProjectId);
      if (project.value?.id === targetProjectId) {
        projectImages.value = [asset, ...projectImages.value.filter((a) => a.url !== asset.url)];
      }
      return asset;
    } finally {
      if (project.value?.id === targetProjectId || !project.value) {
        imageUploading.value = false;
      }
    }
  }

  async function deleteProjectImage(asset: ProjectImageAsset): Promise<void> {
    if (!project.value) return;
    const targetProjectId = project.value.id;
    await editorApi.deleteImage(targetProjectId, asset.filename);
    invalidateProjectPrefetch(targetProjectId);
    if (project.value?.id !== targetProjectId) return;
    projectImages.value = projectImages.value.filter((a) => a.url !== asset.url);
    for (const m of motifs.value) {
      if (m.group_image_url === asset.url) {
        m.group_image_url = '';
      }
      for (const n of m.notes) {
        if (n.image_url === asset.url) {
          n.image_url = '';
        }
      }
    }
  }

  return {
    resetMotifLibrary,
    ensureMotifLibraryLoaded,
    patchMotifLibraryForPhrase,
    refreshMotifLibraryIfLoaded,
    setProjectImages,
    loadProjectImagesFallback,
    uploadProjectImageDataUrl,
    deleteProjectImage,
  };
}
