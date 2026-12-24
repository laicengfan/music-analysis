/**
 * 本地 AI 音频引擎前端 API 客户端：封装环境检测、6 轨分轨上传、任务轮询、去和声、6 鼓件识别与纯伴奏混音。
 */
import { request } from '@/api/http';
import { IS_DEMO_MODE, demoAudioApi } from '@/demo/demoBackend';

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
  audioSeparator?: boolean;
  torchcrepe?: boolean;
  prettyMidi?: boolean;
  ready: boolean;
  setupCommand: string;
}

export interface AudioStemItem {
  name: string;
  label: string;
  filename: string;
  url: string;
  size: number;
  recommendedEngine: 'basic-pitch' | 'torchcrepe';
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
  stems: AudioStemItem[];
  deharmonize?: DeharmonizeState;
  drumTranscribe?: DrumTranscribeState;
  error?: string;
  createdAt: number;
}

export const audioApi = {
  /** 检测本地 Python / ffmpeg / PyTorch MPS 与 AI 模型依赖状态 */
  checkEnv(refresh = false): Promise<AudioEnvStatus> {
    if (IS_DEMO_MODE) return demoAudioApi.checkEnv();
    return request<AudioEnvStatus>(`/audio/env${refresh ? '?refresh=1' : ''}`, {
      timeoutMs: 30_000,
    });
  },

  /** 上传音频文件并创建异步 6 轨分离任务 */
  async startSeparation(projectId: string, file: File): Promise<AudioSeparationJob> {
    if (IS_DEMO_MODE) return demoAudioApi.startSeparation(projectId, file);
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/audio/separate`, {
      method: 'POST',
      body: form,
    });
    const json = (await res.json()) as {
      code: number;
      message: string;
      data?: { job: AudioSeparationJob };
    };
    if (!res.ok || !json.data?.job) {
      throw new Error(json.message || '创建分轨任务失败');
    }
    return json.data.job;
  },

  /** 轮询分轨/去和声/识鼓任务实时进度 */
  async getJob(jobId: string): Promise<AudioSeparationJob> {
    if (IS_DEMO_MODE) return demoAudioApi.getJob(jobId);
    const res = await request<{ job: AudioSeparationJob }>(
      `/audio/jobs/${encodeURIComponent(jobId)}`,
    );
    return res.job;
  },

  /** 触发 Mel-Band RoFormer 主唱与和声二次分离 */
  async deharmonizeVocals(jobId: string, model: string): Promise<AudioSeparationJob> {
    if (IS_DEMO_MODE) return demoAudioApi.deharmonizeVocals(jobId, model);
    const res = await request<{ job: AudioSeparationJob }>(
      `/audio/jobs/${encodeURIComponent(jobId)}/deharmonize`,
      {
        method: 'POST',
        body: JSON.stringify({ model }),
        timeoutMs: 30_000,
      },
    );
    return res.job;
  },

  /** 触发 MDX23C-DrumSep 6 鼓件分离与鼓点 MIDI 识别 */
  async transcribeDrums(jobId: string, bpm?: number | null): Promise<AudioSeparationJob> {
    if (IS_DEMO_MODE) return demoAudioApi.transcribeDrums(jobId, bpm);
    const res = await request<{ job: AudioSeparationJob }>(
      `/audio/jobs/${encodeURIComponent(jobId)}/drums-to-midi`,
      {
        method: 'POST',
        body: JSON.stringify({ bpm: bpm ?? null }),
        timeoutMs: 30_000,
      },
    );
    return res.job;
  },

  /** 合成无主唱 320kbps 纯伴奏 MP3 */
  async mixInstrumental(jobId: string): Promise<AudioSeparationJob> {
    if (IS_DEMO_MODE) return demoAudioApi.mixInstrumental(jobId);
    const res = await request<{ job: AudioSeparationJob }>(
      `/audio/jobs/${encodeURIComponent(jobId)}/instrumental`,
      {
        method: 'POST',
        timeoutMs: 60_000,
      },
    );
    return res.job;
  },
};
