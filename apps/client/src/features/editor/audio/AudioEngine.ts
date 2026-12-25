import * as Tone from 'tone';
import { Reverb, Soundfont, SplendidGrandPiano } from 'smplr';
import { noteToTonePitch, type DrumPart, type Note, type TimelineNote } from '@music-analysis/shared';
import { NativeDrumSynth } from './drumSynth';

export type InstrumentId =
  | 'grand_piano'
  | 'electric_piano_1'
  | 'acoustic_guitar_nylon'
  | 'acoustic_guitar_steel'
  | 'electric_guitar_clean'
  | 'electric_bass_finger'
  | 'drum_kit'
  | 'violin'
  | 'cello'
  | 'flute'
  | 'marimba'
  | 'synth';

export interface InstrumentOption {
  id: InstrumentId;
  label: string;
}

export const INSTRUMENT_OPTIONS: InstrumentOption[] = [
  { id: 'grand_piano', label: '🎹 三角钢琴' },
  { id: 'electric_piano_1', label: '🎹 电钢琴' },
  { id: 'acoustic_guitar_nylon', label: '🎸 古典尼龙吉他' },
  { id: 'acoustic_guitar_steel', label: '🎸 民谣钢弦吉他' },
  { id: 'electric_guitar_clean', label: '🎸 清音电吉他' },
  { id: 'electric_bass_finger', label: '🎸 指弹电贝斯' },
  { id: 'drum_kit', label: '🥁 流行架子鼓' },
  { id: 'violin', label: '🎻 小提琴' },
  { id: 'cello', label: '🎻 大提琴' },
  { id: 'flute', label: '🎶 长笛' },
  { id: 'marimba', label: '🪘 马林巴' },
  { id: 'synth', label: '🎛️ 轻量合成器 (离线)' },
];

export interface ExtraPlayTrack {
  id: string;
  notes: TimelineNote[];
  instrument: InstrumentId;
  isMuted?: () => boolean;
  onActiveNoteChange: (noteId: string | null, simultaneousIds?: string[]) => void;
}

export interface PlayOptions {
  bpm: number;
  beatsPerMeasure: number;
  speed: number;
  metronome: boolean;
  instrument: InstrumentId;
  isMainMuted?: () => boolean;
  extraTracks?: ExtraPlayTrack[];
  startFromNoteId?: string | null;
  onActiveNoteChange: (noteId: string | null, simultaneousIds?: string[]) => void;
  onFinish: () => void;
}

type SmplrPlayable = {
  load: Promise<unknown>;
  start: (event: { note: string; velocity?: number; time?: number; duration?: number }) => unknown;
  stop: () => void;
  output?: {
    addEffect?: (name: string, effect: AudioNode | { input: AudioNode }, mixValue: number) => void;
  };
};

/**
 * 多轨音频播放引擎：整合 Tone.js 时间轴调度、Smplr 真实乐器采样缓存（LRU）、
 * 原生 Web Audio 鼓组合成器、实时能量采样及录屏音频混流导出。
 */
class AudioEngine {
  private fallbackSynth: Tone.PolySynth | null = null;
  private metroHigh: Tone.MembraneSynth | null = null;
  private metroLow: Tone.MembraneSynth | null = null;
  private readonly drumSynth = new NativeDrumSynth();
  private reverb: Reverb | null = null;
  private instrumentCache = new Map<InstrumentId, SmplrPlayable>();
  private loadingPromises = new Map<InstrumentId, Promise<SmplrPlayable | null>>();
  private readonly maxCachedInstruments = 6;

  private touchAndCacheInstrument(id: InstrumentId, instance: SmplrPlayable): void {
    if (this.instrumentCache.has(id)) {
      this.instrumentCache.delete(id);
    }
    this.instrumentCache.set(id, instance);
    while (this.instrumentCache.size > this.maxCachedInstruments) {
      const oldestKey = this.instrumentCache.keys().next().value as InstrumentId | undefined;
      if (!oldestKey) break;
      if (oldestKey === this.currentInstrumentId && this.instrumentCache.size > 1) {
        // 保留当前正在使用的乐器，将其移至最近使用位并淘汰下一最久未用乐器
        const currentInst = this.instrumentCache.get(oldestKey)!;
        this.instrumentCache.delete(oldestKey);
        this.instrumentCache.set(oldestKey, currentInst);
        continue;
      }
      const evicted = this.instrumentCache.get(oldestKey);
      this.instrumentCache.delete(oldestKey);
      try {
        evicted?.stop();
      } catch {
        // 忽略采样释放时的非致命异常
      }
    }
  }

  private metroLoop: Tone.Loop | null = null;
  private activePart: Tone.Part | null = null;
  private extraPartMap = new Map<string, Tone.Part>();
  private finishTimer: number | null = null;
  private playSessionId = 0;
  private currentInstrumentId: InstrumentId = 'grand_piano';
  private metronomeEnabled = false;
  private currentOffsetSec = 0;
  private currentBeatsPerMeasure = 4;
  private currentMaxPlaySec = 0;
  private currentOnFinish: (() => void) | null = null;
  private currentOnMainActiveChange:
    | ((noteId: string | null, simultaneousIds?: string[]) => void)
    | null = null;
  private extraTrackClearCallbacks = new Map<string, () => void>();

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
  }

  private smplrContext: AudioContext | null = null;
  private smplrMasterGain: GainNode | null = null;
  private exportStreamDest: MediaStreamAudioDestinationNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private analyserFreqData: Uint8Array | null = null;
  private analyserTimeData: Uint8Array | null = null;
  private readonly energyScratch = { rms: 0, low: 0, mid: 0, high: 0 };
  private toneAnalyserConnected = false;
  private toneBridgeConnected = false;

  /** 在用户点击手势内同步解锁 Web Audio 上下文，防止跨路由异步加载后被 Safari/Chrome 静音拦截 */
  unlockAudio(): void {
    try {
      void Tone.start();
      this.getNativeAudioContext();
    } catch {
      // 忽略不支持 Web Audio 的环境（如无头测试）
    }
  }

  private getNativeAudioContext(): AudioContext {
    if (!this.smplrContext) {
      const toneRaw = Tone.getContext().rawContext;
      if (toneRaw && typeof (toneRaw as AudioContext).createGain === 'function') {
        this.smplrContext = toneRaw as AudioContext;
      } else {
        const NativeCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.smplrContext = new NativeCtx();
      }
    }
    if (this.smplrContext.state === 'suspended') {
      void this.smplrContext.resume();
    }
    return this.smplrContext;
  }

  private getExportMasterNode(): GainNode {
    const ctx = this.getNativeAudioContext();
    if (!this.smplrMasterGain) {
      this.smplrMasterGain = ctx.createGain();
      this.smplrMasterGain.connect(ctx.destination);
    }
    if (!this.analyserNode && typeof ctx.createAnalyser === 'function') {
      try {
        this.analyserNode = ctx.createAnalyser();
        this.analyserNode.fftSize = 256;
        this.analyserNode.smoothingTimeConstant = 0.72;
        this.smplrMasterGain.connect(this.analyserNode);
        this.analyserFreqData = new Uint8Array(new ArrayBuffer(this.analyserNode.frequencyBinCount));
        this.analyserTimeData = new Uint8Array(new ArrayBuffer(this.analyserNode.fftSize));
      } catch {
        this.analyserNode = null;
      }
    }
    if (this.analyserNode && !this.toneAnalyserConnected) {
      try {
        const toneRawCtx = Tone.getContext().rawContext as AudioContext;
        if (toneRawCtx === ctx) {
          Tone.getDestination().connect(this.analyserNode);
          this.toneAnalyserConnected = true;
        }
      } catch {
        // 若 Tone 使用独立 AudioContext 则跳过桥接
      }
    }
    if (!this.exportStreamDest) {
      this.exportStreamDest = ctx.createMediaStreamDestination();
      this.smplrMasterGain.connect(this.exportStreamDest);
    }
    return this.smplrMasterGain;
  }

  /**
   * 实时采样音频能量（RMS 响度与可选 3 频段 FFT），复用内部缓冲对象实现每帧零 GC 分配。
   */
  getRealtimeAudioEnergy(rmsOnly = false): { rms: number; low: number; mid: number; high: number } {
    const out = this.energyScratch;
    if (!this.analyserNode && (this.smplrContext || Tone.getContext().state === 'running')) {
      this.getExportMasterNode();
    }
    if (!this.analyserNode || !this.analyserTimeData) {
      out.rms = 0;
      out.low = 0;
      out.mid = 0;
      out.high = 0;
      return out;
    }
    this.analyserNode.getByteTimeDomainData(this.analyserTimeData);

    let sumSq = 0;
    const tLen = this.analyserTimeData.length;
    for (let i = 0; i < tLen; i++) {
      const v = (this.analyserTimeData[i] - 128) / 128;
      sumSq += v * v;
    }
    out.rms = Math.min(1, Math.sqrt(sumSq / Math.max(1, tLen)) * 3.2);

    if (rmsOnly || !this.analyserFreqData) {
      out.low = 0;
      out.mid = 0;
      out.high = 0;
      return out;
    }

    this.analyserNode.getByteFrequencyData(this.analyserFreqData);
    const fLen = this.analyserFreqData.length; // 128 个频段分箱（约 0..22kHz）
    let lowSum = 0;
    let midSum = 0;
    let highSum = 0;
    const lowEnd = Math.min(fLen, 10);
    const midEnd = Math.min(fLen, 42);
    for (let i = 0; i < lowEnd; i++) lowSum += this.analyserFreqData[i];
    for (let i = lowEnd; i < midEnd; i++) midSum += this.analyserFreqData[i];
    for (let i = midEnd; i < fLen; i++) highSum += this.analyserFreqData[i];

    out.low = Math.min(1, lowSum / Math.max(1, lowEnd * 200));
    out.mid = Math.min(1, midSum / Math.max(1, (midEnd - lowEnd) * 185));
    out.high = Math.min(1, highSum / Math.max(1, (fLen - midEnd) * 145));
    return out;
  }

  getExportAudioStream(): MediaStream {
    const ctx = this.getNativeAudioContext();
    this.getExportMasterNode();
    this.ensureFallbackAndMetronome();

    if (!this.toneBridgeConnected && this.exportStreamDest) {
      try {
        const toneRawCtx = Tone.getContext().rawContext as AudioContext;
        if (typeof toneRawCtx.createMediaStreamDestination === 'function') {
          const toneDest = toneRawCtx.createMediaStreamDestination();
          Tone.getDestination().connect(toneDest);
          const toneSource = ctx.createMediaStreamSource(toneDest.stream);
          toneSource.connect(this.exportStreamDest);
          this.toneBridgeConnected = true;
        }
      } catch {
        // 底层 AudioContext 不一致时跳过 Tone 混流桥接
      }
    }

    return this.exportStreamDest!.stream;
  }

  private ensureFallbackAndMetronome() {
    if (!this.fallbackSynth) {
      this.fallbackSynth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle8' },
        envelope: {
          attack: 0.012,
          decay: 0.25,
          sustain: 0.28,
          release: 0.65,
        },
      }).toDestination();
      this.fallbackSynth.volume.value = -6;
    }

    if (!this.metroHigh) {
      this.metroHigh = new Tone.MembraneSynth({
        pitchDecay: 0.01,
        octaves: 3,
        envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.03 },
      }).toDestination();
      this.metroHigh.volume.value = -10;
    }

    if (!this.metroLow) {
      this.metroLow = new Tone.MembraneSynth({
        pitchDecay: 0.01,
        octaves: 2,
        envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 },
      }).toDestination();
      this.metroLow.volume.value = -14;
    }
  }

  private triggerDrumPart(part: DrumPart, toneTime?: number, height = 7) {
    const ctx = this.getNativeAudioContext();
    const dest = this.getExportMasterNode();
    const offsetFromNow =
      toneTime !== undefined ? Math.max(0, toneTime - Tone.getContext().currentTime) : 0;
    this.drumSynth.trigger(ctx, dest, part, offsetFromNow, height);
  }

  async loadInstrument(id: InstrumentId): Promise<SmplrPlayable | null> {
    this.currentInstrumentId = id;
    if (id === 'synth' || id === 'drum_kit') return null;

    const cached = this.instrumentCache.get(id);
    if (cached) {
      this.touchAndCacheInstrument(id, cached);
      return cached;
    }

    const inFlight = this.loadingPromises.get(id);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<SmplrPlayable | null> => {
      try {
        const ctx = this.getNativeAudioContext();
        const destination = this.getExportMasterNode();
        const instance: SmplrPlayable =
          id === 'grand_piano'
            ? new SplendidGrandPiano(ctx, { volume: 105, destination })
            : new Soundfont(ctx, {
                instrument: id,
                kit: 'MusyngKite',
                volume: 105,
                destination,
              });

        await instance.load;
        try {
          if (!this.reverb) {
            this.reverb = new Reverb(ctx);
          }
          instance.output?.addEffect?.('reverb', this.reverb, 0.22);
        } catch {
          // 混响（AudioWorkletNode）为可选增强效果，浏览器不支持时静默跳过
        }
        this.touchAndCacheInstrument(id, instance);
        return instance;
      } catch (err) {
        console.warn(`[AudioEngine] Failed to load sample instrument "${id}", falling back to synth:`, err);
        return null;
      } finally {
        this.loadingPromises.delete(id);
      }
    })();

    this.loadingPromises.set(id, promise);
    return promise;
  }

  /**
   * 等待本次所需采样乐器全部加载完成（受 timeoutMs 超时保护），
   * 防止录屏开始后中途从合成器突变为真实采样导致音色跳变。
   */
  async ensureInstrumentsLoaded(ids: InstrumentId[], timeoutMs = 4500): Promise<void> {
    const unique = Array.from(
      new Set(ids.filter((id) => id !== 'synth' && id !== 'drum_kit' && !this.instrumentCache.has(id))),
    );
    if (unique.length === 0) return;
    let timer: number | null = null;
    try {
      await Promise.race([
        Promise.allSettled(unique.map((id) => this.loadInstrument(id))),
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  auditionNote(
    note: Pick<Note, 'melody' | 'accidental' | 'octave' | 'is_rest' | 'midi' | 'drum_part' | 'height'>,
    instrumentId: InstrumentId = this.currentInstrumentId,
  ): void {
    if (note.drum_part) {
      if (note.is_rest) return;
      if (Tone.getContext().state !== 'running') {
        void Tone.start();
      }
      this.triggerDrumPart(note.drum_part, undefined, note.height);
      return;
    }

    const pitch = noteToTonePitch(note);
    if (!pitch) return;

    this.ensureFallbackAndMetronome();
    if (Tone.getContext().state !== 'running') {
      void Tone.start();
    }

    if (instrumentId !== 'synth' && instrumentId !== 'drum_kit') {
      const cached = this.instrumentCache.get(instrumentId);
      if (cached) {
        const ctx = this.getNativeAudioContext();
        if (ctx.state === 'suspended') {
          void ctx.resume().then(() => {
            cached.start({ note: pitch, velocity: 92, duration: 0.45 });
          });
        } else {
          cached.start({ note: pitch, velocity: 92, duration: 0.45 });
        }
        return;
      }
      // 采样仍在下载时后台预热，同时立即用合成器发声试听不阻塞交互
      void this.loadInstrument(instrumentId);
    }

    this.fallbackSynth?.triggerAttackRelease(pitch, '8n');
  }

  private computeHumanVelocity(startBeat: number, beatsPerMeasure: number): number {
    const beatInMeasure = startBeat % Math.max(1, beatsPerMeasure);
    const isDownbeat = beatInMeasure < 0.05 || Math.abs(beatInMeasure - beatsPerMeasure) < 0.05;
    const base = isDownbeat ? 102 : Math.abs(beatInMeasure % 1) < 0.05 ? 82 : 72;
    const jitter = Math.floor(Math.random() * 9) - 4;
    return Math.max(45, Math.min(120, base + jitter));
  }

  private scheduleTrackPart(
    trackSlice: TimelineNote[],
    offsetSec: number,
    instrumentId: InstrumentId,
    beatsPerMeasure: number,
    isMuted: () => boolean,
    onActiveNoteChange: (noteId: string | null, simultaneousIds?: string[]) => void,
  ): Tone.Part {
    // 将同拍并发音符（如底鼓 + 踩镲）合并到同一事件组，保证同步发声与视觉共振
    const grouped: Array<{ time: number; items: TimelineNote[] }> = [];
    for (const item of trackSlice) {
      const t = Math.max(0, item.startSec - offsetSec);
      const prev = grouped[grouped.length - 1];
      if (prev && Math.abs(t - prev.time) < 0.02) {
        prev.items.push(item);
      } else {
        grouped.push({ time: t, items: [item] });
      }
    }

    return new Tone.Part((time, value) => {
      const { items } = value;
      if (!isMuted()) {
        for (const item of items) {
          if (!item.shouldTrigger) continue;
          if (item.drumPart) {
            this.triggerDrumPart(item.drumPart, time, item.drumHeight);
            continue;
          }
          if (!item.pitch) continue;
          const velocity = this.computeHumanVelocity(item.startBeat, beatsPerMeasure);
          // 限制单音最长发声时长，防止多轨密集十六分音符段落复音堆积引发卡顿
          const noteDur = Math.min(2.4, Math.max(0.08, item.soundDurationSec * 0.96));
          const sampler =
            instrumentId === 'synth' || instrumentId === 'drum_kit'
              ? null
              : this.instrumentCache.get(instrumentId);
          if (sampler) {
            const nativeCtx = this.getNativeAudioContext();
            const offsetFromNow = Math.max(0, time - Tone.getContext().currentTime);
            sampler.start({
              note: item.pitch,
              velocity,
              time: nativeCtx.currentTime + offsetFromNow,
              duration: noteDur,
            });
          } else {
            this.fallbackSynth?.triggerAttackRelease(item.pitch, noteDur, time, velocity / 127);
          }
        }
      }
      const ids = items.map((it) => it.noteId);
      Tone.getDraw().schedule(() => {
        onActiveNoteChange(ids[0] ?? null, ids);
      }, time);
    }, grouped).start(0);
  }

  async playTimeline(notes: TimelineNote[], options: PlayOptions): Promise<void> {
    this.stop();
    const sessionId = ++this.playSessionId;
    const extraTracks = options.extraTracks ?? [];
    if (notes.length === 0 && extraTracks.every((t) => t.notes.length === 0)) {
      options.onFinish();
      return;
    }

    await Tone.start();
    if (sessionId !== this.playSessionId) return;
    this.ensureFallbackAndMetronome();
    // 后台触发未缓存乐器预加载，不阻塞播放立即启动
    void this.loadInstrument(options.instrument);
    for (const track of extraTracks) {
      void this.loadInstrument(track.instrument);
    }

    let startIdx = 0;
    if (options.startFromNoteId) {
      const idx = notes.findIndex((n) => n.noteId === options.startFromNoteId);
      if (idx > 0) startIdx = idx;
    }
    const slice = notes.slice(startIdx);
    const offsetSec = slice.length > 0 ? slice[0].startSec : 0;
    const offsetBeat = slice.length > 0 ? slice[0].startBeat : 0;

    const transport = Tone.getTransport();
    transport.stop();
    transport.cancel();
    transport.bpm.value = Math.max(20, options.bpm * options.speed);

    this.currentOffsetSec = offsetSec;
    this.currentBeatsPerMeasure = options.beatsPerMeasure;
    this.currentOnFinish = options.onFinish;
    this.currentOnMainActiveChange = options.onActiveNoteChange;
    this.drumSynth.reset();

    if (slice.length > 0) {
      this.activePart = this.scheduleTrackPart(
        slice,
        offsetSec,
        options.instrument,
        options.beatsPerMeasure,
        options.isMainMuted ?? (() => false),
        options.onActiveNoteChange,
      );
    }

    const mainLast = slice.length > 0 ? slice[slice.length - 1] : null;
    const mainEndSec = mainLast
      ? Math.max(mainLast.startSec + mainLast.durationSec, mainLast.startSec + 1.38)
      : offsetSec + 0.1;
    let maxPlaySec = Math.max(0.1, mainEndSec - offsetSec);

    for (const track of extraTracks) {
      const trackSlice = track.notes.filter((n) => n.startBeat >= offsetBeat - 1e-4);
      if (trackSlice.length > 0) {
        const trackLast = trackSlice[trackSlice.length - 1];
        const trackEnd = Math.max(
          trackLast.startSec + trackLast.durationSec,
          trackLast.startSec + 1.38,
        );
        maxPlaySec = Math.max(maxPlaySec, trackEnd - offsetSec);
      }
      const part = this.scheduleTrackPart(
        trackSlice,
        offsetSec,
        track.instrument,
        options.beatsPerMeasure,
        track.isMuted ?? (() => false),
        track.onActiveNoteChange,
      );
      this.extraPartMap.set(track.id, part);
      this.extraTrackClearCallbacks.set(track.id, () => track.onActiveNoteChange(null, []));
    }

    this.currentMaxPlaySec = maxPlaySec;

    // 使用单个轻量 Tone.Loop 驱动节拍器，避免长曲目注册数百个独立 schedule 回调
    this.metronomeEnabled = options.metronome;
    const secPerBeat = 60 / Math.max(1, options.bpm * options.speed);
    const beatsPerMeasure = Math.max(1, Math.round(options.beatsPerMeasure));
    const firstGridBeat = Math.ceil(offsetBeat - 1e-6);
    const firstDelaySec = Math.max(0, (firstGridBeat - offsetBeat) * secPerBeat);
    let beatIdx = firstGridBeat;
    this.metroLoop = new Tone.Loop((time) => {
      const isDownbeat = beatIdx % beatsPerMeasure === 0;
      beatIdx++;
      if (!this.metronomeEnabled) return;
      if (isDownbeat) {
        this.metroHigh?.triggerAttackRelease('C5', '32n', time);
      } else {
        this.metroLow?.triggerAttackRelease('G4', '32n', time);
      }
    }, secPerBeat).start(firstDelaySec);

    transport.start();

    this.scheduleFinishTimer(maxPlaySec, options.onActiveNoteChange);
  }

  private scheduleFinishTimer(
    targetTotalSec: number,
    onMainActiveChange: ((noteId: string | null, simultaneousIds?: string[]) => void) | undefined = this
      .currentOnMainActiveChange ?? undefined,
  ) {
    if (this.finishTimer !== null) {
      window.clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const elapsedSec = Tone.getTransport().seconds;
    const remainingMs = Math.max(120, (targetTotalSec - elapsedSec) * 1000 + 120);
    const finishCb = this.currentOnFinish;
    this.finishTimer = window.setTimeout(() => {
      const clearCbs = Array.from(this.extraTrackClearCallbacks.values());
      this.stop();
      onMainActiveChange?.(null, []);
      for (const cb of clearCbs) cb();
      finishCb?.();
    }, remainingMs);
  }

  /** 同步获取当前连续播放时钟（曲目秒数），供 60fps 动效插值驱动 */
  getCurrentPlaybackSec(): number | null {
    const transport = Tone.getTransport();
    if (transport.state !== 'started') return null;
    return this.currentOffsetSec + Math.max(0, transport.seconds);
  }

  /** 播放中热插一条叠加声部到正在运行的 Transport，并与当前播放秒数精确对齐 */
  attachExtraTrack(track: ExtraPlayTrack): void {
    const transport = Tone.getTransport();
    if (transport.state !== 'started') return;
    this.detachExtraTrack(track.id);
    void this.loadInstrument(track.instrument);

    const transportSec = Math.max(0, transport.seconds);
    const nowSongSec = this.currentOffsetSec + transportSec;
    const remainingSlice = track.notes.filter((n) => n.startSec >= nowSongSec + 0.015);
    if (remainingSlice.length === 0) return;

    const part = this.scheduleTrackPart(
      remainingSlice,
      this.currentOffsetSec,
      track.instrument,
      this.currentBeatsPerMeasure,
      track.isMuted ?? (() => false),
      track.onActiveNoteChange,
    );
    this.extraPartMap.set(track.id, part);
    this.extraTrackClearCallbacks.set(track.id, () => track.onActiveNoteChange(null, []));

    const last = remainingSlice[remainingSlice.length - 1];
    const trackEndSec =
      Math.max(last.startSec + last.durationSec, last.startSec + 1.38) - this.currentOffsetSec;
    if (trackEndSec > this.currentMaxPlaySec) {
      this.currentMaxPlaySec = trackEndSec;
      this.scheduleFinishTimer(this.currentMaxPlaySec);
    }
  }

  /** 播放中热拔一条已移除的叠加声部并释放其 Tone.Part 资源 */
  detachExtraTrack(trackId: string): void {
    const existing = this.extraPartMap.get(trackId);
    if (existing) {
      existing.dispose();
      this.extraPartMap.delete(trackId);
    }
    this.extraTrackClearCallbacks.delete(trackId);
  }

  stop(): void {
    this.playSessionId += 1;
    if (this.finishTimer !== null) {
      window.clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const transport = Tone.getTransport();
    transport.stop();
    transport.cancel();
    if (this.metroLoop) {
      this.metroLoop.dispose();
      this.metroLoop = null;
    }
    if (this.activePart) {
      this.activePart.dispose();
      this.activePart = null;
    }
    for (const part of this.extraPartMap.values()) {
      part.dispose();
    }
    this.extraPartMap.clear();
    this.extraTrackClearCallbacks.clear();
    this.currentOnFinish = null;
    this.currentOnMainActiveChange = null;
    this.drumSynth.reset();
    for (const inst of this.instrumentCache.values()) {
      inst.stop();
    }
    this.fallbackSynth?.releaseAll();
  }
}

export const audioEngine = new AudioEngine();
