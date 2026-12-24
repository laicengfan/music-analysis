/**
 * 本地 AI 音频引擎 REST 路由模块：
 * 提供环境自检、6 轨音频分离任务创建与轮询、零拷贝 HTTP 206 Range 音轨流式试听、
 * 主唱去和声、6 鼓件识别转 MIDI、纯伴奏混音及 ZIP 打包下载。
 */
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { audioSeparationService } from '../services/audioSeparationService.js';

export const audioRouter = new Hono();

/** 检测本地 Python / ffmpeg / PyTorch MPS / Demucs 等音频 AI 依赖状态 */
audioRouter.get('/audio/env', async (c) => {
  const refresh = c.req.query('refresh') === '1';
  const status = await audioSeparationService.checkEnv(refresh);
  return c.json({ code: 200, message: 'ok', data: status });
});

/** 上传原始音频文件（<=200MB）并异步启动 Demucs v4 6 轨分离任务 */
audioRouter.post('/projects/:projectId/audio/separate', async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body['file'];
    if (!(file instanceof File)) {
      return c.json({ code: 400, message: '请上传音频文件 (file)' }, 400);
    }
    if (file.size === 0 || file.size > 200 * 1024 * 1024) {
      return c.json({ code: 400, message: '音频文件大小需在 200MB 以内' }, 400);
    }
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const job = await audioSeparationService.createSeparationJob(
      c.req.param('projectId'),
      file.name || 'audio.mp3',
      buffer,
    );
    return c.json({ code: 201, message: '分轨任务已创建', data: { job } }, 201);
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '创建任务失败' }, 400);
  }
});

/** 查询分轨、去和声与鼓件识别任务的实时进度与产物列表 */
audioRouter.get('/audio/jobs/:jobId', (c) => {
  const job = audioSeparationService.getJob(c.req.param('jobId'));
  if (!job) {
    return c.json({ code: 404, message: '任务不存在' }, 404);
  }
  return c.json({ code: 200, message: 'ok', data: { job } });
});

/** 零拷贝流式返回分轨音频，支持 Range 字节区间请求（206 Partial Content）供播放器拖动进度 */
audioRouter.get('/audio/jobs/:jobId/stems/:filename', async (c) => {
  const filename = c.req.param('filename');
  const meta = await audioSeparationService.getStemFileMeta(c.req.param('jobId'), filename);
  if (!meta) {
    return c.text('Not Found', 404);
  }
  const contentType = filename.endsWith('.mp3')
    ? 'audio/mpeg'
    : filename.endsWith('.flac')
      ? 'audio/flac'
      : 'audio/wav';

  const total = meta.size;
  const rangeHeader = c.req.header('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Number.parseInt(match[2], 10) : total - 1;
    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start < 0 ||
      end >= total ||
      start > end
    ) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }
    const stream = Readable.toWeb(
      createReadStream(meta.path, { start, end }),
    ) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': String(end - start + 1),
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(meta.path)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Cache-Control': 'public, max-age=3600',
    },
  });
});

/** 下载音频转写生成的标准 .mid 文件 */
audioRouter.get('/audio/jobs/:jobId/midi/:filename', async (c) => {
  const filename = c.req.param('filename');
  const buffer = await audioSeparationService.readMidiFile(c.req.param('jobId'), filename);
  if (!buffer) {
    return c.text('Not Found', 404);
  }
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'audio/midi',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buffer.byteLength),
      'Cache-Control': 'no-cache',
    },
  });
});

/** 将指定分轨音频转写为标准 MIDI 文件（Basic Pitch / TorchCREPE） */
audioRouter.post('/audio/jobs/:jobId/to-midi', async (c) => {
  try {
    const body = (await c.req.json()) as {
      stem?: string;
      engine?: 'auto' | 'basic-pitch' | 'torchcrepe';
      trackName?: string;
      bpm?: number | null;
      startSec?: number | null;
      endSec?: number | null;
    };
    if (!body?.stem || typeof body.stem !== 'string') {
      return c.json({ code: 400, message: '缺少目标音轨 stem' }, 400);
    }
    const result = await audioSeparationService.convertStemToMidi(c.req.param('jobId'), body.stem, {
      engine: body.engine,
      trackName: body.trackName,
      bpm: body.bpm,
      startSec: body.startSec,
      endSec: body.endSec,
    });
    return c.json({ code: 200, message: 'MIDI 文件已生成', data: result });
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '生成 MIDI 失败' }, 400);
  }
});

/** 对人声音轨执行 Mel-Band RoFormer 主唱与和声二次分离 */
audioRouter.post('/audio/jobs/:jobId/deharmonize', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as { model?: string };
    const job = await audioSeparationService.deharmonizeVocals(c.req.param('jobId'), body.model);
    return c.json({ code: 200, message: '主唱与和声已分离', data: { job } });
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '去和声失败' }, 400);
  }
});

/** 对鼓组音轨启动 MDX23C-DrumSep 6 鼓件分离与精准鼓点 MIDI 识别 */
audioRouter.post('/audio/jobs/:jobId/drums-to-midi', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as { bpm?: number | null };
    const job = await audioSeparationService.transcribeDrums(c.req.param('jobId'), {
      bpm: body.bpm,
    });
    return c.json({ code: 200, message: '鼓件识别任务已启动', data: { job } });
  } catch (err) {
    return c.json({ code: 400, message: err instanceof Error ? err.message : '鼓件识别失败' }, 400);
  }
});

/** 使用 ffmpeg 将器乐轨（与和声轨）合成为无主唱纯伴奏 MP3 */
audioRouter.post('/audio/jobs/:jobId/instrumental', async (c) => {
  try {
    const job = await audioSeparationService.mixInstrumental(c.req.param('jobId'));
    return c.json({ code: 200, message: '无主唱纯伴奏已生成', data: { job } });
  } catch (err) {
    return c.json(
      { code: 400, message: err instanceof Error ? err.message : '生成纯伴奏失败' },
      400,
    );
  }
});

/** 流式打包下载当前任务全部音轨 ZIP（服务端支持缓存复用与并发合并） */
audioRouter.get('/audio/jobs/:jobId/stems.zip', async (c) => {
  try {
    const zipMeta = await audioSeparationService.createStemsZip(c.req.param('jobId'));
    if (!zipMeta) {
      return c.text('Not Found', 404);
    }
    const stream = Readable.toWeb(createReadStream(zipMeta.path)) as ReadableStream<Uint8Array>;
    const encodedName = encodeURIComponent(zipMeta.downloadName);
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="stems.zip"; filename*=UTF-8''${encodedName}`,
        'Content-Length': String(zipMeta.size),
        'Cache-Control': 'no-cache',
      },
    });
  } catch (err) {
    return c.text(err instanceof Error ? err.message : '打包失败', 500);
  }
});
