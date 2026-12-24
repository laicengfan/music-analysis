/** 音频后处理服务：基于 ffmpeg 的纯伴奏混音与带并发合并的音轨 ZIP 打包缓存 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  JOBS_ROOT,
  SAFE_JOB_ID_RE,
  STEM_LABELS,
  jobs,
  toPublicJob,
  type AudioSeparationJob,
  type AudioStemInfo,
} from './audioWorkerRuntime.js';

/** 同任务并发 ZIP 打包请求合并表，避免重复点击同时踩踏临时目录 zip_stage */
const inflightZips = new Map<
  string,
  Promise<{ path: string; size: number; downloadName: string } | null>
>();

/** 使用 ffmpeg 将全部器乐轨（及和声轨）通过 amix + alimiter 混音为无主唱 320kbps 纯伴奏 MP3 */
export async function mixInstrumentalStems(jobId: string): Promise<AudioSeparationJob> {
  if (!SAFE_JOB_ID_RE.test(jobId)) {
    throw new Error('无效的任务 ID');
  }
  const job = jobs.get(jobId);
  if (!job || job.status !== 'completed') {
    throw new Error('请先完成音轨分离');
  }
  const inputNames = ['piano', 'guitar', 'bass', 'drums', 'other'];
  const backingPath =
    job.stemPaths['backing_vocals.mp3'] ||
    job.stemPaths['backing_vocals.flac'] ||
    job.stemPaths['backing_vocals.wav'];
  const inputs: string[] = [];
  for (const name of inputNames) {
    const p =
      job.stemPaths[`${name}.mp3`] ||
      job.stemPaths[`${name}.flac`] ||
      job.stemPaths[`${name}.wav`];
    if (p) inputs.push(p);
  }
  if (backingPath) inputs.push(backingPath);
  if (inputs.length === 0) {
    throw new Error('没有可用于混音的伴奏音轨');
  }

  const outDir = join(JOBS_ROOT, jobId, 'mix');
  await mkdir(outDir, { recursive: true });
  const outPath = join(outDir, 'instrumental.mp3');

  const ffmpegArgs = ['-y', '-loglevel', 'error'];
  for (const inp of inputs) {
    ffmpegArgs.push('-i', inp);
  }
  ffmpegArgs.push(
    '-filter_complex',
    `amix=inputs=${inputs.length}:duration=longest:normalize=0,alimiter=limit=0.98`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '320k',
    outPath,
  );

  await new Promise<void>((resolvePromise, reject) => {
    const proc = spawn('ffmpeg', ffmpegArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (c) => {
      stderr += String(c);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(stderr.trim() || `ffmpeg 混音失败 (code=${code})`));
    });
  });

  const info = await stat(outPath);
  job.stemPaths['instrumental.mp3'] = outPath;
  const instItem: Omit<AudioStemInfo, 'path'> = {
    name: 'instrumental',
    label: backingPath ? '伴奏（去主唱·含和声）' : STEM_LABELS['instrumental'],
    filename: 'instrumental.mp3',
    url: `/api/audio/jobs/${jobId}/stems/instrumental.mp3`,
    size: info.size,
    recommendedEngine: 'basic-pitch',
  };
  const rest = job.stems.filter((s) => s.name !== 'instrumental');
  const insertIdx = rest.findIndex(
    (s) => !['lead_vocals', 'backing_vocals', 'vocals'].includes(s.name),
  );
  if (insertIdx === -1) {
    job.stems = [...rest, instItem];
  } else {
    job.stems = [...rest.slice(0, insertIdx), instItem, ...rest.slice(insertIdx)];
  }
  return toPublicJob(job);
}

/** 打包任务全部音轨为无压缩 stems.zip（按文件名+大小签名复用缓存，并发请求自动单飞合并） */
export async function createStemsZipArchive(
  jobId: string,
): Promise<{ path: string; size: number; downloadName: string } | null> {
  if (!SAFE_JOB_ID_RE.test(jobId)) return null;
  const pending = inflightZips.get(jobId);
  if (pending) return pending;

  const job = jobs.get(jobId);
  if (!job || job.status !== 'completed' || job.stems.length === 0) return null;

  const task = (async () => {
    const baseName =
      job.originalName.replace(/\.[^.]+$/, '').replace(/[/\\:*?"<>|]/g, '_') || 'stems';
    const stageDir = join(JOBS_ROOT, jobId, 'zip_stage');
    const zipPath = join(JOBS_ROOT, jobId, 'stems.zip');
    const cacheKey = job.stems.map((s) => `${s.filename}:${s.size}`).join('|');
    if (job.zipCacheKey === cacheKey && existsSync(zipPath)) {
      try {
        const cachedInfo = await stat(zipPath);
        if (cachedInfo.isFile() && cachedInfo.size > 0) {
          return {
            path: zipPath,
            size: cachedInfo.size,
            downloadName: `${baseName} - 音轨包.zip`,
          };
        }
      } catch {
        // 缓存文件校验失败时重新打包生成
      }
    }
    await rm(stageDir, { recursive: true, force: true });
    await rm(zipPath, { force: true });
    await mkdir(stageDir, { recursive: true });

    const stagedFiles: string[] = [];
    for (const s of job.stems) {
      const src = job.stemPaths[s.filename];
      if (!src || !existsSync(src)) continue;
      const ext = s.filename.split('.').pop() || 'mp3';
      const safeLabel = s.label.replace(/[/\\:*?"<>|]/g, '_');
      const dst = join(stageDir, `${baseName} - ${safeLabel}.${ext}`);
      await copyFile(src, dst);
      stagedFiles.push(dst);
    }
    if (stagedFiles.length === 0) {
      await rm(stageDir, { recursive: true, force: true });
      return null;
    }

    try {
      await new Promise<void>((resolvePromise, reject) => {
        const proc = spawn('zip', ['-0', '-j', '-q', zipPath, ...stagedFiles], {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let stderr = '';
        proc.stderr.on('data', (c) => {
          stderr += String(c);
        });
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code === 0) resolvePromise();
          else reject(new Error(stderr.trim() || `zip failed (code=${code})`));
        });
      });
      const info = await stat(zipPath);
      job.zipCacheKey = cacheKey;
      return { path: zipPath, size: info.size, downloadName: `${baseName} - 音轨包.zip` };
    } finally {
      await rm(stageDir, { recursive: true, force: true });
    }
  })();

  inflightZips.set(jobId, task);
  try {
    return await task;
  } finally {
    if (inflightZips.get(jobId) === task) {
      inflightZips.delete(jobId);
    }
  }
}
