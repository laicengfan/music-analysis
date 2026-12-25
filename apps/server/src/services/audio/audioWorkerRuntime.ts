/** 音频 AI Worker 运行时管理：安全校验、并发锁、过期任务清理与流式子进程启动器 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveServerPath } from '../../config/paths.js';

export const WORKER_DIR = resolveServerPath('audio-worker');
const WORKER_SCRIPT = join(WORKER_DIR, 'worker.py');
const VENV_PYTHON = join(WORKER_DIR, '.venv/bin/python');
export const JOBS_ROOT = resolveServerPath('data/audio-jobs');

export const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const SAFE_STEM_FILE_RE =
  /^(lead_vocals|backing_vocals|instrumental|vocals|piano|guitar|bass|drums|other)\.(mp3|flac|wav)$/;
export const SAFE_MIDI_FILE_RE = /^[a-zA-Z0-9_-]{1,80}\.mid$/;
const SAFE_MODEL_FILE_RE = /^[a-zA-Z0-9._-]{1,128}\.(ckpt|onnx|pth|yaml)$/;

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const JOB_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_RETAINED_JOB_DIRS = 4;
const MAX_CONCURRENT_ML_JOBS = 1;

export const STEM_LABELS: Record<string, string> = {
  lead_vocals: '人声 · 主唱',
  backing_vocals: '人声 · 和声',
  instrumental: '伴奏（无主唱）',
  vocals: '人声（含和声）',
  piano: '钢琴',
  guitar: '吉他',
  bass: '贝斯',
  drums: '鼓组',
  other: '其他乐器',
};

export interface AudioEnvStatus {
  python: string;
  pythonVersion: string;
  ffmpeg: boolean;
  ffmpegPath: string | null;
  torch: boolean;
  torchVersion: string | null;
  mps: boolean;
  demucs: boolean;
  basicPitch: boolean;
  librosa: boolean;
  soundfile: boolean;
  audioSeparator: boolean;
  torchcrepe?: boolean;
  prettyMidi?: boolean;
  ready: boolean;
  setupCommand: string;
}

export interface AudioStemInfo {
  name: string;
  label: string;
  filename: string;
  url: string;
  size: number;
  recommendedEngine: 'basic-pitch' | 'torchcrepe';
  path: string;
}

export interface DeharmonizeState {
  status: 'running' | 'completed' | 'failed';
  percent: number;
  message: string;
  model?: string;
  error?: string;
}

export interface DrumTranscribeState {
  status: 'running' | 'completed' | 'failed';
  percent: number;
  message: string;
  model?: string;
  bpm?: number;
  noteCount?: number;
  partCounts?: Record<'kick' | 'snare' | 'hihat' | 'crash' | 'tom', number>;
  midiFilename?: string;
  midiUrl?: string;
  error?: string;
}

export interface AudioSeparationJob {
  id: string;
  projectId: string;
  originalName: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: string;
  percent: number;
  message: string;
  device?: string;
  model?: string;
  stems: Array<Omit<AudioStemInfo, 'path'>>;
  deharmonize?: DeharmonizeState;
  drumTranscribe?: DrumTranscribeState;
  error?: string;
  createdAt: number;
}

export interface MidiConvertResult {
  engine: 'basic-pitch' | 'torchcrepe';
  bpm: number;
  noteCount: number;
  filename: string;
  url: string;
}

export interface InternalAudioJob extends AudioSeparationJob {
  stemPaths: Record<string, string>;
  midiPaths: Record<string, string>;
  inputPath?: string;
  zipCacheKey?: string;
}

/** 内存任务注册表（含各音轨/MIDI 磁盘路径与打包缓存签名） */
export const jobs = new Map<string, InternalAudioJob>();
/** 当前正在运行的重型 ML 子进程集合，用于并发上限控制与进程退出清理 */
const activeMlWorkers = new Set<ChildProcess>();

/** 校验模型文件名安全合法性，防止参数注入与路径穿越 */
export function assertSafeModelName(model: string): void {
  if (!model || model.startsWith('-') || model.includes('..') || !SAFE_MODEL_FILE_RE.test(model)) {
    throw new Error('无效的模型名称');
  }
}

/** 检查 ML 任务并发槽位（默认同时仅允许 1 个重型推理任务防止显存/内存溢出） */
export function assertMlCapacity(): void {
  if (activeMlWorkers.size >= MAX_CONCURRENT_ML_JOBS) {
    throw new Error('当前已有音频 AI 任务正在运行，请等待完成后再试');
  }
}

function trackMlWorker(proc: ChildProcess): void {
  activeMlWorkers.add(proc);
  const release = () => {
    activeMlWorkers.delete(proc);
  };
  proc.once('close', release);
  proc.once('error', release);
}

function killActiveMlWorkers(): void {
  for (const proc of activeMlWorkers) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // 忽略已退出的子进程
    }
  }
  activeMlWorkers.clear();
}

process.once('SIGINT', killActiveMlWorkers);
process.once('SIGTERM', killActiveMlWorkers);

/** 优先选用隔离虚拟环境中的 Python 3.11 解释器 */
export function resolvePythonBin(): string {
  if (existsSync(VENV_PYTHON)) return VENV_PYTHON;
  return 'python3';
}

/** 将内部任务对象转换为对外 API 安全结构（移除本地物理路径） */
export function toPublicJob(internal: InternalAudioJob): AudioSeparationJob {
  const {
    stemPaths: _ignored,
    midiPaths: _midi,
    inputPath: _input,
    zipCacheKey: _zip,
    ...pub
  } = internal;
  return pub;
}

/** 定期清理超过保留时长或数量上限的历史任务目录（自动跳过所有运行中任务） */
export async function cleanupStaleJobs(
  maxAgeMs = JOB_MAX_AGE_MS,
  maxRetained = MAX_RETAINED_JOB_DIRS,
): Promise<void> {
  try {
    if (!existsSync(JOBS_ROOT)) return;
    const entries = await readdir(JOBS_ROOT, { withFileTypes: true });
    const now = Date.now();
    const dirs = await Promise.all(
      entries
        .filter((e) => e.isDirectory() && SAFE_JOB_ID_RE.test(e.name))
        .map(async (e) => {
          const dirPath = join(JOBS_ROOT, e.name);
          const info = await stat(dirPath);
          return { name: e.name, dirPath, mtimeMs: info.mtimeMs };
        }),
    );
    // 保留最近 maxRetained 个目录及所有运行中任务，自动清理过期与超额历史目录
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    await Promise.all(
      dirs.map(async (d, idx) => {
        const active = jobs.get(d.name);
        if (
          active &&
          (active.status === 'running' ||
            active.status === 'queued' ||
            active.deharmonize?.status === 'running' ||
            active.drumTranscribe?.status === 'running')
        ) {
          return;
        }
        const expired = now - d.mtimeMs > maxAgeMs;
        const overCap = idx >= maxRetained;
        if (expired || overCap) {
          await rm(d.dirPath, { recursive: true, force: true });
          jobs.delete(d.name);
        }
      }),
    );
  } catch {
    // 磁盘清理失败不影响主流程
  }
}

void cleanupStaleJobs();

/** 执行一次性 Python Worker 命令并解析最后一行 JSON 输出 */
export function runWorkerJson<T>(args: string[], track = false): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const py = resolvePythonBin();
    const proc = spawn(py, [WORKER_SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (track) trackMlWorker(proc);
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      const lines = stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const lastLine = lines[lines.length - 1];
      if (!lastLine) {
        return reject(new Error(stderr.trim() || `worker exited with code ${code}`));
      }
      try {
        const parsed = JSON.parse(lastLine) as T & { event?: string; message?: string };
        if (parsed.event === 'error') {
          return reject(new Error(parsed.message || '音频处理失败'));
        }
        resolvePromise(parsed);
      } catch {
        reject(new Error(`无法解析 worker 输出: ${lastLine.slice(0, 200)}`));
      }
    });
  });
}

/** 启动流式 Python Worker 子进程，按行实时回调 JSON 进度/完成/错误事件 */
export function spawnStreamingWorker<TEvent>(
  args: string[],
  handlers: {
    onEvent: (evt: TEvent) => void;
    onSpawnError: (err: Error) => void;
    onClose: (code: number | null, stderrTail: string) => void;
  },
): ChildProcess {
  const py = resolvePythonBin();
  const proc = spawn(py, [WORKER_SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  trackMlWorker(proc);

  let lineBuf = '';
  proc.stdout.on('data', (chunk) => {
    lineBuf += String(chunk);
    const lines = lineBuf.split('\n');
    lineBuf = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        handlers.onEvent(JSON.parse(line) as TEvent);
      } catch {
        // 忽略底层 ML 库输出到 stdout 的非 JSON 日志行
      }
    }
  });

  let stderrBuf = '';
  proc.stderr.on('data', (chunk) => {
    stderrBuf += String(chunk);
  });

  proc.on('error', handlers.onSpawnError);
  proc.on('close', (code) => {
    handlers.onClose(code, stderrBuf.trim().slice(-400));
  });
  return proc;
}
