/**
 * 单曲 / 整库工程文件导出与合并导入工具（.music-analysis.json）：
 * 支持跨电脑完整迁移曲目元信息、乐句目录树、全部动机与音符、视图动效设置及 DataURL 音符头像。
 * 导入时采用安全合并策略（自动重新生成全部曲目/乐句/动机 ID），绝不覆盖或破坏已有数据。
 */
import {
  TIME_SIGNATURE_REGEX,
  type Motif,
  type PhraseNode,
  type PhraseViewSettings,
  type Project,
} from '@music-analysis/shared';
import { projectsApi } from '@/api/projects';
import { flushDemoDatabase, IS_DEMO_MODE } from '@/demo/demoBackend';
import { editorApi, type ProjectImageAsset } from '@/features/editor/api/editorApi';

const ARCHIVE_FORMAT = 'music-analysis-archive';
const ARCHIVE_VERSION = 1;

interface ProjectArchiveItem {
  project: Pick<Project, 'name' | 'bpm' | 'time_signature' | 'author' | 'key_signature' | 'canvas_bg'>;
  tree: PhraseNode[];
  motifs: Record<string, Motif[]>;
  phraseSettings: Record<string, PhraseViewSettings>;
  images?: ProjectImageAsset[];
}

interface MusicAnalysisArchive {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  exportedAt: string;
  scope: 'single' | 'workspace';
  items: ProjectArchiveItem[];
}

function collectLeafIds(nodes: PhraseNode[]): string[] {
  const ids: string[] = [];
  for (const n of nodes) {
    if (n.is_category) {
      ids.push(...collectLeafIds(n.children || []));
    } else {
      ids.push(n.id);
    }
  }
  return ids;
}

function genId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function remapTreeIds(nodes: PhraseNode[], idMap: Map<string, string>): PhraseNode[] {
  return nodes.map((node) => {
    const isCategory = Boolean(node.is_category);
    const nextId = genId(isCategory ? 'cat' : 'phr');
    if (node.id) {
      idMap.set(node.id, nextId);
    }
    return {
      id: nextId,
      title: String(node.title || '').trim() || (isCategory ? '未命名分类' : '未命名乐句'),
      is_category: isCategory,
      children: Array.isArray(node.children) && node.children.length > 0
        ? remapTreeIds(node.children, idMap)
        : [],
    };
  });
}

function remapMotifs(list: Motif[], imageUrlMap: Map<string, string>): Motif[] {
  return list.map((m) => ({
    ...m,
    id: genId('mot'),
    name: typeof m.name === 'string' ? m.name : '',
    group_name: typeof m.group_name === 'string' ? m.group_name : '',
    group_color: typeof m.group_color === 'string' && m.group_color ? m.group_color : '#3b82f6',
    group_image_url:
      m.group_image_url && imageUrlMap.has(m.group_image_url)
        ? imageUrlMap.get(m.group_image_url)
        : m.group_image_url,
    notes: Array.isArray(m.notes)
      ? m.notes.map((n) => ({
          ...n,
          id: genId('n'),
          image_url:
            n.image_url && imageUrlMap.has(n.image_url)
              ? imageUrlMap.get(n.image_url)
              : n.image_url,
        }))
      : [],
  }));
}

async function resolveImageToDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;
  if (typeof fetch !== 'function' || typeof FileReader === 'undefined') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === 'string' && reader.result.startsWith('data:image/')
          ? reader.result
          : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function buildArchiveItem(projectId: string): Promise<ProjectArchiveItem> {
  const ws = await editorApi.getWorkspace(projectId);
  const leafIds = collectLeafIds(ws.tree);
  const motifs: Record<string, Motif[]> = {};
  const phraseSettings: Record<string, PhraseViewSettings> = {};

  await Promise.all(
    leafIds.map(async (leafId) => {
      if (leafId === ws.firstLeafId) {
        motifs[leafId] = ws.firstMotifs;
      } else {
        motifs[leafId] = await editorApi.getMotifs(leafId);
      }
      const setting = ws.phraseSettings?.[leafId];
      if (setting) {
        phraseSettings[leafId] = setting;
      }
    }),
  );

  // 本地全栈模式下将 /api/uploads/... 图片转为内嵌 DataURL，确保跨电脑/静态模式导入不丢头像
  const rawImages = ws.images ?? [];
  const exportUrlMap = new Map<string, string>();
  const images: ProjectImageAsset[] = [];
  for (const img of rawImages) {
    if (!img?.url) continue;
    const dataUrl = await resolveImageToDataUrl(img.url);
    if (dataUrl) {
      exportUrlMap.set(img.url, dataUrl);
      images.push({ ...img, url: dataUrl });
    } else {
      images.push({ ...img });
    }
  }

  const normalizedMotifs: Record<string, Motif[]> = {};
  for (const [leafId, list] of Object.entries(motifs)) {
    normalizedMotifs[leafId] = list.map((m) => ({
      ...m,
      group_image_url:
        m.group_image_url && exportUrlMap.has(m.group_image_url)
          ? exportUrlMap.get(m.group_image_url)
          : m.group_image_url,
      notes: m.notes.map((n) => ({
        ...n,
        image_url:
          n.image_url && exportUrlMap.has(n.image_url)
            ? exportUrlMap.get(n.image_url)
            : n.image_url,
      })),
    }));
  }

  return {
    project: {
      name: ws.project.name,
      bpm: ws.project.bpm,
      time_signature: ws.project.time_signature,
      author: ws.project.author,
      key_signature: ws.project.key_signature || 'C',
      canvas_bg: ws.project.canvas_bg || '',
    },
    tree: ws.tree,
    motifs: normalizedMotifs,
    phraseSettings,
    images,
  };
}

/** 打包导出单首完整曲目工程 */
export async function exportProjectArchive(projectId: string): Promise<MusicAnalysisArchive> {
  const item = await buildArchiveItem(projectId);
  return {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    scope: 'single',
    items: [item],
  };
}

/** 分页拉取全部曲目并打包导出整库工程归档 */
export async function exportWorkspaceArchive(): Promise<MusicAnalysisArchive> {
  const allProjects: Project[] = [];
  let page = 1;
  const size = 100;
  while (true) {
    const res = await projectsApi.list({ page, size });
    allProjects.push(...res.list);
    if (allProjects.length >= res.total || res.list.length === 0) break;
    page += 1;
  }

  const items: ProjectArchiveItem[] = [];
  for (const project of allProjects) {
    items.push(await buildArchiveItem(project.id));
  }

  return {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    scope: 'workspace',
    items,
  };
}

/** 触发浏览器下载紧凑 JSON 曲目备份文件 */
export function downloadArchiveFile(archive: MusicAnalysisArchive, fileBaseName: string): void {
  const safeBase = fileBaseName.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'music-analysis-backup';
  // 去掉缩进换行，体积可缩减约 35%~50% 且序列化/解析显著更快
  const blob = new Blob([JSON.stringify(archive)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.music-analysis.json`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 解析并校验导入的曲目备份文件内容 */
export function parseArchiveFileText(raw: string): MusicAnalysisArchive {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('无法读取这个文件，请选择本应用导出的曲目备份文件');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('文件内容格式不正确，请选择本应用导出的曲目备份文件');
  }
  const obj = parsed as Partial<MusicAnalysisArchive>;
  if (obj.format !== ARCHIVE_FORMAT) {
    throw new Error('无法识别该文件，请选择本应用导出的曲目备份文件');
  }
  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    throw new Error('备份文件中没有包含任何曲目');
  }
  for (const item of obj.items) {
    if (
      !item ||
      typeof item !== 'object' ||
      !item.project ||
      typeof item.project.name !== 'string' ||
      !item.project.name.trim() ||
      !Array.isArray(item.tree) ||
      !item.motifs ||
      typeof item.motifs !== 'object' ||
      Array.isArray(item.motifs)
    ) {
      throw new Error('备份文件中有曲目数据不完整或已损坏');
    }
  }
  return obj as MusicAnalysisArchive;
}

/** 安全合并导入曲目备份：全部 ID 重新分配、单曲失败原子回滚、保留原曲库顺序 */
export async function importArchive(archive: MusicAnalysisArchive): Promise<Project[]> {
  const createdProjects: Project[] = [];

  // 倒序创建以抵消头插顺序，保证导入后的曲库展示顺序与备份一致
  for (const item of [...archive.items].reverse()) {
    const rawBpm = Number(item.project.bpm);
    const safeBpm = Number.isFinite(rawBpm) ? Math.min(1000, Math.max(1, Math.round(rawBpm))) : 120;
    const rawSig = String(item.project.time_signature || '').trim();
    const safeSig = TIME_SIGNATURE_REGEX.test(rawSig) ? rawSig : '4/4';
    const created = await projectsApi.create({
      name: String(item.project.name).trim() || '未命名曲目',
      bpm: safeBpm,
      time_signature: safeSig,
      author: String(item.project.author || '').trim() || '未署名',
      key_signature: String(item.project.key_signature || '').trim() || 'C',
    });

    try {
      if (item.project.canvas_bg) {
        await projectsApi.update(created.id, { canvas_bg: item.project.canvas_bg });
        created.canvas_bg = item.project.canvas_bg;
      }

      // 上传内嵌的 DataURL 头像资产并建立新旧 URL 映射
      const imageUrlMap = new Map<string, string>();
      if (Array.isArray(item.images)) {
        for (const img of item.images) {
          if (img?.url && img.url.startsWith('data:image/')) {
            try {
              const uploaded = await editorApi.uploadImage(created.id, img.url);
              imageUrlMap.set(img.url, uploaded.url);
            } catch {
              // 单张头像上传失败时不阻断整曲导入
            }
          }
        }
      }

      const idMap = new Map<string, string>();
      const remappedTree = remapTreeIds(item.tree, idMap);
      await editorApi.savePhraseTree(created.id, remappedTree);

      for (const [oldLeafId, newLeafId] of idMap.entries()) {
        const oldMotifs = item.motifs[oldLeafId];
        if (Array.isArray(oldMotifs) && oldMotifs.length > 0) {
          await editorApi.saveMotifs(newLeafId, remapMotifs(oldMotifs, imageUrlMap));
        }
        const oldSetting = item.phraseSettings?.[oldLeafId];
        if (oldSetting) {
          await editorApi.updatePhraseSettings(newLeafId, oldSetting);
        }
      }

      createdProjects.unshift(created);
    } catch (err) {
      // 单曲写入失败时自动清理半成品曲目，避免在曲库留下空壳记录
      await projectsApi.remove(created.id).catch(() => {});
      throw err;
    }
  }

  if (IS_DEMO_MODE) {
    await flushDemoDatabase();
  }

  return createdProjects;
}
