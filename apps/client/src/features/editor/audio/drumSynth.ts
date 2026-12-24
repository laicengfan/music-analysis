import type { DrumPart } from '@music-analysis/shared';

/**
 * 超轻量原生 Web Audio API 流行架子鼓合成器：
 * 零 Tone.js 封装开销，高密滚奏不限复音，直接输出至调用方主增益/录屏混流节点。
 */
export class NativeDrumSynth {
  private noiseBuffer: AudioBuffer | null = null;
  private lastTriggerTime: Partial<Record<DrumPart, number>> = {};

  reset(): void {
    this.lastTriggerTime = {};
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  trigger(
    ctx: AudioContext,
    dest: AudioNode,
    part: DrumPart,
    offsetFromNow = 0,
    height = 7,
  ): void {
    const rawT = ctx.currentTime + Math.max(0, offsetFromNow);
    const prevT = this.lastTriggerTime[part] ?? -1;
    const t = Math.max(rawT, prevT + 0.012);
    this.lastTriggerTime[part] = t;

    if (part === 'kick') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.065);
      gain.gain.setValueAtTime(0.85, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.25);
      return;
    }

    if (part === 'snare') {
      // 清脆军鼓腔体基频
      const osc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, t);
      osc.frequency.exponentialRampToValueAtTime(115, t + 0.07);
      bodyGain.gain.setValueAtTime(0.36, t);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(bodyGain);
      bodyGain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);

      // 军鼓响弦高频噪声脉冲
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1600, t);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.45, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(dest);
      src.start(t);
      src.stop(t + 0.17);
      return;
    }

    if (part === 'hihat') {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(7200, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(dest);
      src.start(t);
      src.stop(t + 0.055);
      return;
    }

    if (part === 'crash') {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4200, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.36, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(dest);
      src.start(t);
      src.stop(t + 0.88);
      return;
    }

    // 桶鼓（按视觉高度区分高/中/低桶鼓基频）
    const baseFreq = height >= 10 ? 155 : height >= 7 ? 115 : 82;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, t + 0.09);
    gain.gain.setValueAtTime(0.58, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + 0.25);
  }
}
