import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  JOBS_ROOT,
  MAX_UPLOAD_BYTES,
  SAFE_JOB_ID_RE,
  SAFE_MIDI_FILE_RE,
  SAFE_STEM_FILE_RE,
  STEM_LABELS,
  WORKER_DIR,
  assertMlCapacity,
  assertSafeModelName,
  cleanupStaleJobs,
  jobs,
  resolvePythonBin,
  runWorkerJson,
  spawnStreamingWorker,
  toPublicJob,
  type AudioEnvStatus,
  type AudioSeparationJob,
  type AudioStemInfo,
  type DeharmonizeState,
  type DrumTranscribeState,
  type InternalAudioJob,
  type MidiConvertResult,
} from './audio/audioWorkerRuntime.js';
import { createStemsZipArchive, mixInstrumentalStems } from './audio/audioPostProcess.js';

export type {
  AudioEnvStatus,
  AudioSeparationJob,
  AudioStemInfo,
  DeharmonizeState,
  DrumTranscribeState,
  MidiConvertResult,
};

/** 音频分离与转写环境检测短期缓存（10 秒内复用避免反复拉起 Python 进程） */
let envCache: { ts: number; data: AudioEnvStatus } | null = null;

/** 本地 AI 音频分离与转写服务门面：统一编排环境检测、6 轨分轨、去和声、6 鼓件识别与纯伴奏/打包导出 */
export const audioSeparationService = {
  /** 检测本机 Python / ffmpeg / PyTorch MPS / 各模型依赖是否就绪 */
  async checkEnv(forceRefresh = false): Promise<AudioEnvStatus> {
    if (!forceRefresh && envCache && Date.now() - envCache.ts < 10_000) {
      return envCache.data;
    }
    const setupCommand = `bash ${join(WORKER_DIR, 'setup.sh')}`;
    try {
      const raw = await runWorkerJson<Omit<AudioEnvStatus, 'setupCommand'>>(['check']);
      const data: AudioEnvStatus = { ...raw, setupCommand };
      envCache = { ts: Date.now(), data };
      return data;
    } catch {
      const data: AudioEnvStatus = {
        python: resolvePythonBin(),
        pythonVersion: 'unknown',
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
        setupCommand,
      };
      envCache = { ts: Date.now(), data };
      return data;
    }
  },

  /** 保存上传音频并异步拉起 Demucs v4 (htdemucs_6s) 6 轨分离任务，立即返回 jobId 供轮询 */
  async createSeparationJob(
    projectId: string,
    originalName: string,
    fileBuffer: Buffer,
  ): Promise<AudioSeparationJob> {
    if (fileBuffer.length === 0 || fileBuffer.length > MAX_UPLOAD_BYTES) {
      throw new Error('音频文件大小需在 200MB 以内');
    }
    assertMlCapacity();
    const extMatch = originalName.toLowerCase().match(/\.(mp3|wav|m4a|flac|ogg)$/);
    const ext = extMatch ? extMatch[1] : 'mp3';

    const jobId = `sep-${randomUUID().slice(0, 12)}`;
    const jobDir = join(JOBS_ROOT, jobId);
    await mkdir(jobDir, { recursive: true });
    const inputPath = join(jobDir, `input.${ext}`);
    await writeFile(inputPath, fileBuffer);

    const job: InternalAudioJob = {
      id: jobId,
      projectId,
      originalName,
      status: 'running',
      stage: 'loading',
      percent: 5,
      message: '正在启动 Demucs v4 分轨任务...',
      stems: [],
      stemPaths: {},
      midiPaths: {},
      inputPath,
      createdAt: Date.now(),
    };
    jobs.set(jobId, job);

    const outDir = join(jobDir, 'stems');
    spawnStreamingWorker<{
      event: string;
      stage?: string;
      percent?: number;
      message?: string;
      device?: string;
      model?: string;
      stems?: Array<{ name: string; filename: string; path: string; size: number }>;
    }>(['separate', '--input', inputPath, '--output-dir', outDir, '--model', 'htdemucs_6s'], {
      onEvent: (evt) => {
        if (evt.event === 'progress') {
          if (evt.stage) job.stage = evt.stage;
          if (typeof evt.percent === 'number') job.percent = evt.percent;
          if (evt.message) job.message = evt.message;
        } else if (evt.event === 'done' && evt.stems) {
          job.status = 'completed';
          job.stage = 'done';
          job.percent = 100;
          job.message = '6 轨分离完成，可试听并选择目标声部';
          job.device = evt.device;
          job.model = evt.model;
          job.stems = evt.stems.map((s) => {
            job.stemPaths[s.filename] = s.path;
            return {
              name: s.name,
              label: STEM_LABELS[s.name] || s.name,
              filename: s.filename,
              url: `/api/audio/jobs/${jobId}/stems/${s.filename}`,
              size: s.size,
              recommendedEngine: 'basic-pitch',
            };
          });
          void cleanupStaleJobs();
        } else if (evt.event === 'error') {
          job.status = 'failed';
          job.stage = 'error';
          job.error = evt.message || '音频分离失败';
          job.message = job.error;
        }
      },
      onSpawnError: (err) => {
        job.status = 'failed';
        job.stage = 'error';
        job.error = `无法启动 Python Worker: ${err.message}`;
        job.message = job.error;
      },
      onClose: (code, stderrTail) => {
        if (job.status === 'running') {
          job.status = 'failed';
          job.stage = 'error';
          job.error = stderrTail || `分离进程异常退出 (code=${code})`;
          job.message = job.error;
        }
      },
    });

    return toPublicJob(job);
  },

  /** 查询任务公开状态（剥离磁盘绝对路径等内部字段） */
  getJob(jobId: string): AudioSeparationJob | null {
    if (!SAFE_JOB_ID_RE.test(jobId)) return null;
    const job = jobs.get(jobId);
    return job ? toPublicJob(job) : null;
  },

  /** 获取音轨文件磁盘路径与字节大小，供路由执行零拷贝 Range 流式读取 */
  async getStemFileMeta(
    jobId: string,
    filename: string,
  ): Promise<{ path: string; size: number } | null> {
    if (!SAFE_JOB_ID_RE.test(jobId) || !SAFE_STEM_FILE_RE.test(filename)) {
      return null;
    }
    const job = jobs.get(jobId);
    const stemPath = job?.stemPaths[filename];
    if (!stemPath) return null;
    try {
      const info = await stat(stemPath);
      return info.isFile() ? { path: stemPath, size: info.size } : null;
    } catch {
      return null;
    }
  },

  /** 读取任务生成的标准 MIDI 文件二进制内容 */
  async readMidiFile(jobId: string, filename: string): Promise<Buffer | null> {
    if (!SAFE_JOB_ID_RE.test(jobId) || !SAFE_MIDI_FILE_RE.test(filename)) {
      return null;
    }
    const job = jobs.get(jobId);
    const midiPath = job?.midiPaths[filename];
    if (!midiPath) return null;
    try {
      return await readFile(midiPath);
    } catch {
      return null;
    }
  },

  /** 调用 Python Worker 将指定分轨音频转写为标准 MIDI 文件 */
  async convertStemToMidi(
    jobId: string,
    stemName: string,
    options: {
      engine?: 'auto' | 'basic-pitch' | 'torchcrepe';
      trackName?: string;
      bpm?: number | null;
      startSec?: number | null;
      endSec?: number | null;
    },
  ): Promise<MidiConvertResult> {
    if (!SAFE_JOB_ID_RE.test(jobId)) {
      throw new Error('无效的任务 ID');
    }
    const job = jobs.get(jobId);
    if (!job || job.status !== 'completed') {
      throw new Error('分轨任务尚未完成或不存在');
    }
    const safeStem = stemName.replace(/[^a-zA-Z0-9_-]/g, '');
    const stemPath =
      job.stemPaths[`${safeStem}.mp3`] ||
      job.stemPaths[`${safeStem}.flac`] ||
      job.stemPaths[`${safeStem}.wav`];
    if (!stemPath) {
      throw new Error(`未找到音轨: ${stemName}`);
    }
    const midiDir = join(JOBS_ROOT, jobId, 'midi');
    await mkdir(midiDir, { recursive: true });
    const filename = `${safeStem}.mid`;
    const outMidiPath = join(midiDir, filename);

    const bpmSource =
      job.stemPaths['drums.mp3'] ||
      job.stemPaths['drums.flac'] ||
      job.stemPaths['drums.wav'] ||
      job.inputPath ||
      '';
    const args = [
      'to-midi',
      '--input',
      stemPath,
      '--output-midi',
      outMidiPath,
      '--stem',
      safeStem,
      '--track-name',
      options.trackName || STEM_LABELS[safeStem] || safeStem,
      '--engine',
      options.engine || 'auto',
    ];
    if (bpmSource) args.push('--bpm-source', bpmSource);
    if (typeof options.bpm === 'number' && Number.isFinite(options.bpm) && options.bpm > 0) {
      args.push('--bpm', String(options.bpm));
    }
    if (
      typeof options.startSec === 'number' &&
      Number.isFinite(options.startSec) &&
      options.startSec >= 0
    ) {
      args.push('--start-sec', String(options.startSec));
    }
    if (typeof options.endSec === 'number' && Number.isFinite(options.endSec) && options.endSec > 0) {
      args.push('--end-sec', String(options.endSec));
    }
    assertMlCapacity();
    const res = await runWorkerJson<{
      event: string;
      engine: 'basic-pitch' | 'torchcrepe';
      bpm: number;
      noteCount: number;
      filename: string;
      midiPath: string;
    }>(args, true);
    job.midiPaths[filename] = res.midiPath || outMidiPath;
    return {
      engine: res.engine,
      bpm: res.bpm,
      noteCount: res.noteCount,
      filename,
      url: `/api/audio/jobs/${jobId}/midi/${filename}`,
    };
  },

  /** 启动 Mel-Band RoFormer Karaoke 去和声任务，将 vocals 拆为主唱与和声两条 MP3 */
  async deharmonizeVocals(
    jobId: string,
    model = 'mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt',
  ): Promise<AudioSeparationJob> {
    if (!SAFE_JOB_ID_RE.test(jobId)) {
      throw new Error('无效的任务 ID');
    }
    assertSafeModelName(model);
    const job = jobs.get(jobId);
    if (!job || job.status !== 'completed') {
      throw new Error('请先完成基础分轨');
    }
    if (job.deharmonize?.status === 'running') {
      return toPublicJob(job);
    }
    assertMlCapacity();
    const vocalsPath =
      job.stemPaths['vocals.mp3'] || job.stemPaths['vocals.flac'] || job.stemPaths['vocals.wav'];
    if (!vocalsPath) {
      throw new Error('未找到人声音轨 (vocals)');
    }

    const outDir = join(JOBS_ROOT, jobId, 'karaoke');
    job.deharmonize = {
      status: 'running',
      percent: 5,
      message: '正在启动主唱/和声分离任务...',
      model,
    };

    spawnStreamingWorker<{
      event: string;
      percent?: number;
      message?: string;
      model?: string;
      stems?: Array<{ name: string; filename: string; path: string; size: number }>;
    }>(['deharmonize', '--input', vocalsPath, '--output-dir', outDir, '--model', model], {
      onEvent: (evt) => {
        if (!job.deharmonize) return;
        if (evt.event === 'progress') {
          if (typeof evt.percent === 'number') job.deharmonize.percent = evt.percent;
          if (evt.message) job.deharmonize.message = evt.message;
        } else if (evt.event === 'done' && evt.stems) {
          const newStems = evt.stems.map((s) => {
            job.stemPaths[s.filename] = s.path;
            return {
              name: s.name,
              label: STEM_LABELS[s.name] || s.name,
              filename: s.filename,
              url: `/api/audio/jobs/${jobId}/stems/${s.filename}`,
              size: s.size,
              recommendedEngine: 'basic-pitch' as const,
            };
          });
          const rest = job.stems.filter(
            (s) => s.name !== 'lead_vocals' && s.name !== 'backing_vocals',
          );
          job.stems = [...newStems, ...rest];
          job.deharmonize = {
            status: 'completed',
            percent: 100,
            message: '已拆出「人声 · 主唱」与「人声 · 和声」两条独立音轨',
            model: evt.model || model,
          };
        } else if (evt.event === 'error') {
          job.deharmonize = {
            status: 'failed',
            percent: 0,
            message: evt.message || '主唱/和声分离失败',
            error: evt.message || '主唱/和声分离失败',
            model,
          };
        }
      },
      onSpawnError: (err) => {
        job.deharmonize = {
          status: 'failed',
          percent: 0,
          message: `无法启动 Python Worker: ${err.message}`,
          error: `无法启动 Python Worker: ${err.message}`,
          model,
        };
      },
      onClose: (code, stderrTail) => {
        if (job.deharmonize?.status === 'running') {
          const msg = stderrTail || `去和声进程异常退出 (code=${code})`;
          job.deharmonize = {
            status: 'failed',
            percent: 0,
            message: msg,
            error: msg,
            model,
          };
        }
      },
    });

    return toPublicJob(job);
  },

  /** 启动 MDX23C-DrumSep 6 鼓件分离与鼓点瞬态检测任务，生成多鼓件标准 GM MIDI */
  async transcribeDrums(
    jobId: string,
    options: { bpm?: number | null } = {},
  ): Promise<AudioSeparationJob> {
    if (!SAFE_JOB_ID_RE.test(jobId)) {
      throw new Error('无效的任务 ID');
    }
    const job = jobs.get(jobId);
    if (!job || job.status !== 'completed') {
      throw new Error('请先完成音轨分离');
    }
    if (job.drumTranscribe?.status === 'running') {
      return toPublicJob(job);
    }
    assertMlCapacity();

    const drumsPath =
      job.stemPaths['drums.mp3'] ||
      job.stemPaths['drums.flac'] ||
      job.stemPaths['drums.wav'];
    if (!drumsPath) {
      throw new Error('未找到鼓组音轨 (drums)');
    }

    const midiDir = join(JOBS_ROOT, jobId, 'midi');
    await mkdir(midiDir, { recursive: true });
    const midiFilename = 'drums_multikit.mid';
    const outMidiPath = join(midiDir, midiFilename);
    const workDir = join(JOBS_ROOT, jobId, 'drumsep_tmp');

    job.drumTranscribe = {
      status: 'running',
      percent: 5,
      message: '正在启动 6 鼓件分离与精准鼓点识别...',
    };

    const args = [
      'drums-to-midi',
      '--input',
      drumsPath,
      '--output-midi',
      outMidiPath,
      '--work-dir',
      workDir,
      '--track-name',
      'Drums',
    ];
    if (job.inputPath) {
      args.push('--bpm-source', job.inputPath);
    }
    if (
      typeof options.bpm === 'number' &&
      Number.isFinite(options.bpm) &&
      options.bpm >= 40 &&
      options.bpm <= 260
    ) {
      args.push('--bpm', String(options.bpm));
    }

    spawnStreamingWorker<{
      event: string;
      percent?: number;
      message?: string;
      model?: string;
      bpm?: number;
      noteCount?: number;
      partCounts?: Record<'kick' | 'snare' | 'hihat' | 'crash' | 'tom', number>;
      filename?: string;
      midiPath?: string;
    }>(args, {
      onEvent: (evt) => {
        if (!job.drumTranscribe) return;
        if (evt.event === 'progress') {
          if (typeof evt.percent === 'number') job.drumTranscribe.percent = evt.percent;
          if (evt.message) job.drumTranscribe.message = evt.message;
        } else if (evt.event === 'done' && evt.filename && evt.midiPath) {
          job.midiPaths[evt.filename] = evt.midiPath;
          job.drumTranscribe = {
            status: 'completed',
            percent: 100,
            message: `已识别 ${evt.noteCount ?? 0} 个多鼓件敲击点`,
            model: evt.model,
            bpm: evt.bpm,
            noteCount: evt.noteCount ?? 0,
            partCounts: evt.partCounts,
            midiFilename: evt.filename,
            midiUrl: `/api/audio/jobs/${jobId}/midi/${evt.filename}`,
          };
        } else if (evt.event === 'error') {
          job.drumTranscribe = {
            status: 'failed',
            percent: 0,
            message: evt.message || '鼓件识别失败',
            error: evt.message || '鼓件识别失败',
          };
        }
      },
      onSpawnError: (err) => {
        job.drumTranscribe = {
          status: 'failed',
          percent: 0,
          message: `无法启动 Python Worker: ${err.message}`,
          error: `无法启动 Python Worker: ${err.message}`,
        };
      },
      onClose: (code, stderrTail) => {
        if (job.drumTranscribe?.status === 'running') {
          const msg = stderrTail || `鼓件识别进程异常退出 (code=${code})`;
          job.drumTranscribe = {
            status: 'failed',
            percent: 0,
            message: msg,
            error: msg,
          };
        }
      },
    });

    return toPublicJob(job);
  },

  mixInstrumental: mixInstrumentalStems,
  createStemsZip: createStemsZipArchive,
};
