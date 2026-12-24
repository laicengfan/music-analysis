import { randomUUID } from 'node:crypto';
import { JsonFileRepository } from '../repositories/jsonFileRepo.js';
import type {
  CreateProjectInput,
  Project,
  ProjectListQuery,
  ProjectListResult,
  UpdateProjectInput,
} from '../types/project.js';

const SEED_PROJECTS: Project[] = [
  {
    id: '100001',
    name: '天国大魔境',
    bpm: 190,
    time_signature: '4/4',
    author: '二农戏猪',
    create_time: '2026-10-12',
    update_time: '2026-12-18',
  },
  {
    id: '100002',
    name: 'Merry Christmas Mr. Lawrence',
    bpm: 80,
    time_signature: '3/4',
    author: '坂本龙一 / 分析示例',
    create_time: '2026-11-02',
    update_time: '2026-12-19',
  },
  {
    id: '100003',
    name: '流浪地球主题变奏',
    bpm: 90,
    time_signature: '6/8',
    author: '二农戏猪',
    create_time: '2026-11-15',
    update_time: '2026-12-20',
  },
  {
    id: '100004',
    name: '再回首',
    bpm: 90,
    time_signature: '4/4',
    author: '二农戏猪',
    create_time: '2026-12-01',
    update_time: '2026-12-20',
  },
];

function todayString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * 基于 JSON 文件的曲目元信息仓储：复用 JsonFileRepository 的串行写队列与 mtime 内存缓存，
 * 后续可平滑替换为数据库实现而无需改动路由层。
 */
class ProjectStore {
  private readonly repo = new JsonFileRepository<Project[]>(
    'data/projects.json',
    () => SEED_PROJECTS,
  );

  async list(query: ProjectListQuery): Promise<ProjectListResult> {
    const projects = await this.repo.read();
    const kw = query.keyword.trim().toLowerCase();
    const filtered = kw
      ? projects.filter(
          (p) =>
            p.name.toLowerCase().includes(kw) ||
            p.author.toLowerCase().includes(kw),
        )
      : projects;

    const sorted = [...filtered].sort((a, b) =>
      b.update_time.localeCompare(a.update_time),
    );

    const start = (query.page - 1) * query.size;
    return {
      list: sorted.slice(start, start + query.size),
      total: sorted.length,
      page: query.page,
      size: query.size,
    };
  }

  async getById(id: string): Promise<Project | null> {
    const projects = await this.repo.read();
    return projects.find((p) => p.id === id) ?? null;
  }

  async create(input: CreateProjectInput): Promise<Project> {
    return this.repo.mutate((projects) => {
      const today = todayString();
      const created: Project = {
        id: randomUUID().slice(0, 8),
        name: input.name.trim(),
        bpm: input.bpm,
        time_signature: input.time_signature.trim(),
        author: input.author.trim(),
        key_signature: input.key_signature?.trim() || 'C',
        create_time: today,
        update_time: today,
      };
      return { next: [created, ...projects], result: created };
    });
  }

  async update(id: string, input: UpdateProjectInput): Promise<Project | null> {
    return this.repo.mutate((projects) => {
      const index = projects.findIndex((p) => p.id === id);
      if (index === -1) return { next: projects, result: null };

      const current = projects[index];
      const updated: Project = {
        ...current,
        name: input.name !== undefined ? input.name.trim() : current.name,
        bpm: input.bpm !== undefined ? input.bpm : current.bpm,
        time_signature:
          input.time_signature !== undefined
            ? input.time_signature.trim()
            : current.time_signature,
        author: input.author !== undefined ? input.author.trim() : current.author,
        key_signature:
          input.key_signature !== undefined
            ? input.key_signature.trim() || 'C'
            : current.key_signature ?? 'C',
        canvas_bg: input.canvas_bg !== undefined ? input.canvas_bg.trim() : current.canvas_bg ?? '',
        update_time: todayString(),
      };
      const next = [...projects];
      next[index] = updated;
      return { next, result: updated };
    });
  }

  async remove(id: string): Promise<boolean> {
    return this.repo.mutate((projects) => {
      const next = projects.filter((p) => p.id !== id);
      return { next, result: next.length !== projects.length };
    });
  }
}

export const projectStore = new ProjectStore();
