/**
 * 曲目列表全局状态 Store：管理首页曲目搜索关键词、分页状态、列表拉取乱序防护与增删改操作。
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { projectsApi } from '@/api/projects';
import { invalidateProjectPrefetch } from '@/features/editor/stores/projectPrefetch';
import type { Project, ProjectPayload } from '@/types/project';

export const useProjectStore = defineStore('project', () => {
  const projects = ref<Project[]>([]);
  const total = ref(0);
  const page = ref(1);
  const size = ref(10);
  const keyword = ref('');
  const loading = ref(false);
  const errorMessage = ref<string | null>(null);
  /** 列表请求递增序号，防止快速搜索/翻页时先发后至的旧响应覆盖新列表 */
  let fetchGen = 0;

  /** 拉取当前搜索词与页码下的曲目列表 */
  async function fetchProjects() {
    const myGen = ++fetchGen;
    loading.value = true;
    errorMessage.value = null;
    try {
      const res = await projectsApi.list({
        keyword: keyword.value,
        page: page.value,
        size: size.value,
      });
      if (myGen !== fetchGen) return;
      projects.value = res.list;
      total.value = res.total;
    } catch (err) {
      if (myGen !== fetchGen) return;
      errorMessage.value =
        err instanceof Error ? err.message : '加载曲目列表失败';
    } finally {
      if (myGen === fetchGen) {
        loading.value = false;
      }
    }
  }

  /** 更新搜索关键词并重置到第一页重新查询 */
  function setKeyword(val: string) {
    keyword.value = val;
    page.value = 1;
    return fetchProjects();
  }

  /** 切换分页页码并刷新列表 */
  function setPage(nextPage: number) {
    page.value = nextPage;
    return fetchProjects();
  }

  /** 新建曲目后回到第一页刷新列表 */
  async function createProject(payload: ProjectPayload): Promise<Project> {
    const created = await projectsApi.create(payload);
    page.value = 1;
    await fetchProjects();
    return created;
  }

  /** 更新曲目并同步失效该曲目的悬停预取缓存 */
  async function updateProject(id: string, payload: ProjectPayload) {
    await projectsApi.update(id, payload);
    invalidateProjectPrefetch(id);
    await fetchProjects();
  }

  /** 删除曲目并清理预取缓存；若当前页仅剩一条则自动回退上一页 */
  async function deleteProject(id: string) {
    await projectsApi.remove(id);
    invalidateProjectPrefetch(id);
    if (projects.value.length === 1 && page.value > 1) {
      page.value -= 1;
    }
    await fetchProjects();
  }

  return {
    projects,
    total,
    page,
    size,
    keyword,
    loading,
    errorMessage,
    fetchProjects,
    setKeyword,
    setPage,
    createProject,
    updateProject,
    deleteProject,
  };
});
