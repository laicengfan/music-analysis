/**
 * 纯前端静态演示模式虚拟后端：
 * 当构建环境变量 VITE_DEMO_MODE === 'true' 时启用，使用 localStorage（无存储环境自动降级内存）
 * 完整模拟曲目管理、乐句树、动机分片、视图设置与音符头像接口，无需启动后端即可在线体验。
 */
import type {
  Motif,
  PhraseNode,
  PhraseViewSettings,
  Project,
} from '@music-analysis/shared';
import { ApiError } from '@/api/http';
import type {
  ProjectListQuery,
  ProjectListResponse,
  ProjectPayload,
  UpdateProjectPayload,
} from '@/types/project';
import type {
  LibraryMotifItem,
  ProjectImageAsset,
  ProjectWorkspaceData,
} from '@/features/editor/api/editorApi';
import type { AudioEnvStatus, AudioSeparationJob } from '@/features/editor/api/audioApi';
import { createDemoSeedData, type DemoDatabase } from './demoSeed';

/** 是否运行于 GitHub Pages 纯前端静态演示模式 */
export const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

const DEMO_STORAGE_KEY = 'music_analysis_demo_db_v1';
const DEMO_AUDIO_UNSUPPORTED_MSG =
  '当前为 GitHub Pages 纯前端静态演示版，AI 音轨分离需克隆仓库后在本地启动后端运行';

export const DEMO_LOCAL_SETUP_COMMAND =
  'git clone https://github.com/laicengfan/music-analysis.git && cd music-analysis && pnpm install && bash apps/server/audio-worker/setup.sh';

let memoryDb: DemoDatabase | null = null;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function todayString(): string {
  return new Date().toISOString().slice(0, 10);
}

function readDb(): DemoDatabase {
  if (memoryDb) return memoryDb;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DemoDatabase>;
        if (Array.isArray(parsed.projects) && parsed.phrases && parsed.motifs) {
          memoryDb = {
            projects: parsed.projects,
            phrases: parsed.phrases,
            motifs: parsed.motifs,
            phraseSettings: parsed.phraseSettings ?? {},
            images: parsed.images ?? {},
          };
          return memoryDb;
        }
      }
    }
  } catch {
    // localStorage 不可用或内容损坏时平滑回退到内置种子数据
  }
  memoryDb = createDemoSeedData();
  writeDb(memoryDb);
  return memoryDb;
}

function writeDb(db: DemoDatabase): void {
  memoryDb = db;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
    }
  } catch {
    // 隐私模式或配额超限时仅保留内存态，不阻断编辑操作
  }
}

/** 清除浏览器端缓存并恢复为初始 3 首教学示例曲目 */
export function resetDemoDatabase(): void {
  memoryDb = createDemoSeedData();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(DEMO_STORAGE_KEY);
    }
  } catch {
    // 忽略存储清理异常
  }
  writeDb(memoryDb);
}

/** 递归收集乐句树中的全部叶子节点（按展示顺序） */
function collectLeafNodes(nodes: PhraseNode[]): PhraseNode[] {
  const result: PhraseNode[] = [];
  for (const node of nodes) {
    if (node.is_category) {
      result.push(...collectLeafNodes(node.children || []));
    } else {
      result.push(node);
    }
  }
  return result;
}

function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export const demoProjectsApi = {
  async list(query: ProjectListQuery = {}): Promise<ProjectListResponse> {
    const db = readDb();
    const kw = (query.keyword ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(query.page) || 1);
    const size = Math.max(1, Number(query.size) || 10);

    const filtered = kw
      ? db.projects.filter(
          (p) =>
            p.name.toLowerCase().includes(kw) ||
            p.author.toLowerCase().includes(kw),
        )
      : db.projects;

    const sorted = [...filtered].sort((a, b) =>
      b.update_time.localeCompare(a.update_time),
    );
    const start = (page - 1) * size;
    return {
      list: clone(sorted.slice(start, start + size)),
      total: sorted.length,
      page,
      size,
    };
  },

  async getById(id: string): Promise<Project> {
    const db = readDb();
    const found = db.projects.find((p) => p.id === id);
    if (!found) {
      throw new ApiError('项目不存在', 404);
    }
    return clone(found);
  },

  async create(payload: ProjectPayload): Promise<Project> {
    const db = readDb();
    const today = todayString();
    const project: Project = {
      id: createId('demo'),
      name: payload.name.trim(),
      bpm: Number(payload.bpm) || 120,
      time_signature: payload.time_signature.trim() || '4/4',
      author: payload.author.trim() || '演示用户',
      key_signature: payload.key_signature?.trim() || 'C',
      canvas_bg: '',
      create_time: today,
      update_time: today,
    };
    db.projects = [project, ...db.projects];
    db.phrases[project.id] = [];
    db.images[project.id] = [];
    writeDb(db);
    return clone(project);
  },

  async update(id: string, payload: UpdateProjectPayload): Promise<Project> {
    const db = readDb();
    const idx = db.projects.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new ApiError('项目不存在', 404);
    }
    const current = db.projects[idx];
    const updated: Project = {
      ...current,
      name: payload.name !== undefined ? payload.name.trim() : current.name,
      bpm: payload.bpm !== undefined ? Number(payload.bpm) : current.bpm,
      time_signature:
        payload.time_signature !== undefined
          ? payload.time_signature.trim()
          : current.time_signature,
      author: payload.author !== undefined ? payload.author.trim() : current.author,
      key_signature:
        payload.key_signature !== undefined
          ? payload.key_signature.trim()
          : current.key_signature,
      canvas_bg:
        payload.canvas_bg !== undefined ? payload.canvas_bg : current.canvas_bg,
      update_time: todayString(),
    };
    db.projects[idx] = updated;
    writeDb(db);
    return clone(updated);
  },

  async remove(id: string): Promise<void> {
    const db = readDb();
    const leaves = collectLeafNodes(db.phrases[id] ?? []);
    db.projects = db.projects.filter((p) => p.id !== id);
    for (const leaf of leaves) {
      delete db.motifs[leaf.id];
      delete db.phraseSettings[leaf.id];
    }
    delete db.phrases[id];
    delete db.images[id];
    writeDb(db);
  },
};

export const demoEditorApi = {
  async getWorkspace(projectId: string): Promise<ProjectWorkspaceData> {
    const db = readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) {
      throw new ApiError('项目不存在', 404);
    }
    const tree = db.phrases[projectId] ?? [];
    const leaves = collectLeafNodes(tree);
    const phraseSettings: Record<string, PhraseViewSettings> = {};
    for (const leaf of leaves) {
      if (db.phraseSettings[leaf.id]) {
        phraseSettings[leaf.id] = clone(db.phraseSettings[leaf.id]);
      }
    }
    const firstLeafId = leaves[0]?.id ?? null;
    const firstMotifs = firstLeafId ? clone(db.motifs[firstLeafId] ?? []) : [];
    return {
      project: clone(project),
      tree: clone(tree),
      phraseSettings,
      images: clone(db.images[projectId] ?? []),
      firstLeafId,
      firstMotifs,
    };
  },

  async savePhraseTree(projectId: string, tree: PhraseNode[]): Promise<PhraseNode[]> {
    const db = readDb();
    const prevLeaves = collectLeafNodes(db.phrases[projectId] ?? []);
    const nextLeaves = collectLeafNodes(tree);
    const nextIds = new Set(nextLeaves.map((n) => n.id));

    // 级联清理已从目录树移除的乐句动机与视图设置
    for (const prev of prevLeaves) {
      if (!nextIds.has(prev.id)) {
        delete db.motifs[prev.id];
        delete db.phraseSettings[prev.id];
      }
    }
    db.phrases[projectId] = clone(tree);
    const project = db.projects.find((p) => p.id === projectId);
    if (project) {
      project.update_time = todayString();
    }
    writeDb(db);
    return clone(tree);
  },

  async getMotifLibrary(projectId: string): Promise<LibraryMotifItem[]> {
    const db = readDb();
    const leaves = collectLeafNodes(db.phrases[projectId] ?? []);
    const items: LibraryMotifItem[] = [];
    for (const leaf of leaves) {
      const list = db.motifs[leaf.id] ?? [];
      for (const motif of list) {
        items.push({
          phraseId: leaf.id,
          phraseTitle: leaf.title,
          motif: clone(motif),
        });
      }
    }
    return items;
  },

  async getMotifs(phraseId: string): Promise<Motif[]> {
    const db = readDb();
    return clone(db.motifs[phraseId] ?? []);
  },

  async saveMotifs(phraseId: string, motifs: Motif[]): Promise<Motif[]> {
    const db = readDb();
    db.motifs[phraseId] = clone(motifs);
    writeDb(db);
    return clone(motifs);
  },

  async updatePhraseSettings(
    phraseId: string,
    patch: PhraseViewSettings,
  ): Promise<PhraseViewSettings> {
    const db = readDb();
    const next: PhraseViewSettings = {
      ...(db.phraseSettings[phraseId] ?? {}),
      ...patch,
    };
    db.phraseSettings[phraseId] = next;
    writeDb(db);
    return clone(next);
  },

  async listImages(projectId: string): Promise<ProjectImageAsset[]> {
    const db = readDb();
    return clone(db.images[projectId] ?? []);
  },

  async uploadImage(projectId: string, dataUrl: string): Promise<ProjectImageAsset> {
    const db = readDb();
    const id = `img-${Date.now()}`;
    const asset: ProjectImageAsset = {
      id,
      filename: id,
      url: dataUrl,
    };
    const list = db.images[projectId] ?? [];
    db.images[projectId] = [asset, ...list];
    writeDb(db);
    return clone(asset);
  },

  async deleteImage(projectId: string, filename: string): Promise<void> {
    const db = readDb();
    const list = db.images[projectId] ?? [];
    db.images[projectId] = list.filter(
      (item) => item.filename !== filename && item.id !== filename,
    );
    writeDb(db);
  },
};

export const demoAudioApi = {
  async checkEnv(): Promise<AudioEnvStatus> {
    return {
      python: 'demo',
      pythonVersion: '静态演示环境',
      ffmpeg: false,
      ffmpegPath: null,
      torch: false,
      torchVersion: null,
      mps: false,
      demucs: false,
      basicPitch: false,
      librosa: false,
      soundfile: false,
      audioSeparator: false,
      torchcrepe: false,
      prettyMidi: false,
      ready: false,
      setupCommand: DEMO_LOCAL_SETUP_COMMAND,
    };
  },

  async startSeparation(_projectId: string, _file: File): Promise<AudioSeparationJob> {
    throw new ApiError(DEMO_AUDIO_UNSUPPORTED_MSG, 501);
  },

  async getJob(_jobId: string): Promise<AudioSeparationJob> {
    throw new ApiError(DEMO_AUDIO_UNSUPPORTED_MSG, 501);
  },

  async deharmonizeVocals(_jobId: string, _model: string): Promise<AudioSeparationJob> {
    throw new ApiError(DEMO_AUDIO_UNSUPPORTED_MSG, 501);
  },

  async transcribeDrums(_jobId: string, _bpm?: number | null): Promise<AudioSeparationJob> {
    throw new ApiError(DEMO_AUDIO_UNSUPPORTED_MSG, 501);
  },

  async mixInstrumental(_jobId: string): Promise<AudioSeparationJob> {
    throw new ApiError(DEMO_AUDIO_UNSUPPORTED_MSG, 501);
  },
};
