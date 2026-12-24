/**
 * 服务端曲目领域类型定义：供 ProjectStore 与仓储层内部使用。
 */
export interface Project {
  id: string;
  name: string;
  bpm: number;
  time_signature: string;
  author: string;
  key_signature?: string;
  canvas_bg?: string;
  create_time: string;
  update_time: string;
}

export interface CreateProjectInput {
  name: string;
  bpm: number;
  time_signature: string;
  author: string;
  key_signature?: string;
}

export interface UpdateProjectInput {
  name?: string;
  bpm?: number;
  time_signature?: string;
  author?: string;
  key_signature?: string;
  canvas_bg?: string;
}

export interface ProjectListQuery {
  keyword: string;
  page: number;
  size: number;
}

export interface ProjectListResult {
  list: Project[];
  total: number;
  page: number;
  size: number;
}
