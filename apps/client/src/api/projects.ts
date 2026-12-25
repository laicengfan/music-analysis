/**
 * 曲目库前端 API 客户端：封装曲目列表查询、详情获取、创建、局部更新（含画布底色）与删除请求。
 */
import { request } from './http';
import { IS_DEMO_MODE, demoProjectsApi } from '@/demo/demoBackend';
import type {
  Project,
  ProjectListQuery,
  ProjectListResponse,
  ProjectPayload,
  UpdateProjectPayload,
} from '@/types/project';

export const projectsApi = {
  /** 分页与关键词查询曲目列表 */
  list(query: ProjectListQuery = {}): Promise<ProjectListResponse> {
    if (IS_DEMO_MODE) return demoProjectsApi.list(query);
    const params = new URLSearchParams();
    if (query.keyword) params.set('keyword', query.keyword);
    if (query.page) params.set('page', String(query.page));
    if (query.size) params.set('size', String(query.size));
    const qs = params.toString();
    return request<ProjectListResponse>(`/projects${qs ? `?${qs}` : ''}`);
  },

  /** 查询单个曲目元信息 */
  getById(id: string): Promise<Project> {
    if (IS_DEMO_MODE) return demoProjectsApi.getById(id);
    return request<Project>(`/projects/${encodeURIComponent(id)}`);
  },

  /** 创建新曲目 */
  create(payload: ProjectPayload): Promise<Project> {
    if (IS_DEMO_MODE) return demoProjectsApi.create(payload);
    return request<Project>('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** 局部更新曲目元信息（含 BPM、拍号、调号与画布默认底色；默认随 BPM 等比缩放事实层时间） */
  update(
    id: string,
    payload: UpdateProjectPayload,
    opts?: { scaleFactTimings?: boolean },
  ): Promise<Project> {
    if (IS_DEMO_MODE) return demoProjectsApi.update(id, payload, opts);
    const qs = opts?.scaleFactTimings === false ? '?scaleFactTimings=0' : '';
    return request<Project>(`/projects/${encodeURIComponent(id)}${qs}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  /** 删除曲目及关联数据 */
  remove(id: string): Promise<void> {
    if (IS_DEMO_MODE) return demoProjectsApi.remove(id);
    return request<void>(`/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
