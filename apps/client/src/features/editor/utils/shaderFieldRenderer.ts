/**
 * 实时 WebGL 片段着色器渲染器：驱动光雾与全部 Apple 液态玻璃 GPU 动效。
 * 特性：每帧零 GC 分配、按动效模式懒编译着色器、自动适配明暗画布底色、支持上下文丢失恢复。
 */

import {
  FROSTED_GLASS_FRAG_SRC,
  LIQUID_GLASS_FRAG_SRC,
  MAX_SHADER_NODES,
  OPTICAL_FIELD_FRAG_SRC,
  PRISM_GLASS_FRAG_SRC,
  VERT_SRC,
  type ShaderProgramMode,
} from './liquidGlassShaders';

export type { ShaderProgramMode };

export interface ShaderFieldNodeInput {
  x: number;
  y: number;
  r: number;
  weight: number;
  colorHex: string;
  /** 超过 MAX_SHADER_NODES 上限时的截断保留优先级（保障行进中的主液滴与音符球不被拖尾液颈挤掉） */
  priority?: number;
}

const FRAG_SRC_BY_MODE: Record<ShaderProgramMode, string> = {
  shaderField: OPTICAL_FIELD_FRAG_SRC,
  liquidGlass: LIQUID_GLASS_FRAG_SRC,
  frostedGlass: FROSTED_GLASS_FRAG_SRC,
  prismGlass: PRISM_GLASS_FRAG_SRC,
};

function parseHexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [isNaN(r) ? 0.23 : r, isNaN(g) ? 0.51 : g, isNaN(b) ? 0.96 : b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [isNaN(r) ? 0.23 : r, isNaN(g) ? 0.51 : g, isNaN(b) ? 0.96 : b];
  }
  return [0.23, 0.51, 0.96];
}

interface CompiledShaderProgram {
  program: WebGLProgram;
  locPos: number;
  locRes: WebGLUniformLocation | null;
  locTime: WebGLUniformLocation | null;
  locAudio: WebGLUniformLocation | null;
  locIsLightBg: WebGLUniformLocation | null;
  locCount: WebGLUniformLocation | null;
  locNodes: WebGLUniformLocation | null;
  locColors: WebGLUniformLocation | null;
}

export class ShaderFieldRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private maxBufferDim = 4096;
  private lastCssWidth = -1;
  private lastCssHeight = -1;
  private contextLost = false;
  private programs: Partial<Record<ShaderProgramMode, CompiledShaderProgram>> = {};
  private buf: WebGLBuffer | null = null;
  private nodesArr = new Float32Array(MAX_SHADER_NODES * 4);
  private colorsArr = new Float32Array(MAX_SHADER_NODES * 3);
  private colorCache = new Map<string, [number, number, number]>();

  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.programs = {};
    this.buf = null;
  };

  private readonly onContextRestored = () => {
    this.contextLost = false;
    if (this.gl) {
      this.initQuadBuffer(this.gl);
    }
  };

  private initQuadBuffer(gl: WebGLRenderingContext): void {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    this.buf = buf;
  }

  private buildProgram(gl: WebGLRenderingContext, fragSrc: string): CompiledShaderProgram | null {
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }

    const prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return {
      program: prog,
      locPos: gl.getAttribLocation(prog, 'aPos'),
      locRes: gl.getUniformLocation(prog, 'uResolution'),
      locTime: gl.getUniformLocation(prog, 'uTime'),
      locAudio: gl.getUniformLocation(prog, 'uAudio'),
      locIsLightBg: gl.getUniformLocation(prog, 'uIsLightBg'),
      locCount: gl.getUniformLocation(prog, 'uCount'),
      locNodes: gl.getUniformLocation(prog, 'uNodes'),
      locColors: gl.getUniformLocation(prog, 'uColors'),
    };
  }

  private getOrCompileProgram(mode: ShaderProgramMode): CompiledShaderProgram | null {
    const gl = this.gl;
    if (!gl) return null;
    const existing = this.programs[mode];
    if (existing) return existing;
    const compiled = this.buildProgram(gl, FRAG_SRC_BY_MODE[mode]);
    if (compiled) {
      this.programs[mode] = compiled;
    }
    return compiled;
  }

  /** 绑定或解绑宿主页 WebGL Canvas，并注册上下文丢失/恢复事件监听 */
  attach(canvas: HTMLCanvasElement | null): void {
    if (this.canvas === canvas) return;
    this.dispose();
    if (!canvas) return;
    this.canvas = canvas;
    this.contextLost = false;
    this.lastCssWidth = -1;
    this.lastCssHeight = -1;
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) return;
    this.gl = gl;
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    this.maxBufferDim = Math.max(1024, Math.min(maxTex, maxRb));
    this.initQuadBuffer(gl);
  }

  /** 每帧上传当前活跃光学节点列表并调用对应着色器程序完成离屏逻辑视口绘制 */
  render(
    cssWidth: number,
    cssHeight: number,
    timeSec: number,
    nodes: ShaderFieldNodeInput[],
    audioLevel = 0,
    mode: ShaderProgramMode = 'shaderField',
    isLightBg = false,
    offsetLeft = 0,
    offsetTop = 0,
  ): void {
    const gl = this.gl;
    const canvas = this.canvas;
    if (!gl || !canvas || this.contextLost || gl.isContextLost() || cssWidth <= 0 || cssHeight <= 0) {
      return;
    }
    const entry = this.getOrCompileProgram(mode);
    if (!entry || !this.buf) return;

    // 仅在视口尺寸变化时更新宽高样式，逐帧定位只改 GPU 合成层 transform 避免重排
    if (this.lastCssWidth !== cssWidth) {
      canvas.style.width = `${cssWidth}px`;
      this.lastCssWidth = cssWidth;
    }
    if (this.lastCssHeight !== cssHeight) {
      canvas.style.height = `${cssHeight}px`;
      this.lastCssHeight = cssHeight;
    }
    canvas.style.transform = `translate3d(${offsetLeft.toFixed(1)}px, ${offsetTop.toFixed(1)}px, 0)`;

    const rawDpr = Math.min(mode === 'shaderField' ? 1.5 : 2, window.devicePixelRatio || 1);
    const maxScaleX = this.maxBufferDim / Math.max(1, cssWidth);
    const maxScaleY = this.maxBufferDim / Math.max(1, cssHeight);
    const dpr = Math.min(rawDpr, maxScaleX, maxScaleY);
    const targetW = Math.max(1, Math.round(cssWidth * dpr));
    const targetH = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    gl.viewport(0, 0, targetW, targetH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const count = Math.min(MAX_SHADER_NODES, nodes.length);
    if (count === 0) return;

    // 统一传入 CSS 逻辑像素坐标与半径，确保 1x/2x/3x Retina 屏光学比例完全一致
    for (let i = 0; i < count; i++) {
      const n = nodes[i];
      const o4 = i * 4;
      this.nodesArr[o4] = n.x;
      this.nodesArr[o4 + 1] = n.y;
      this.nodesArr[o4 + 2] = n.r;
      this.nodesArr[o4 + 3] = n.weight;

      let rgb = this.colorCache.get(n.colorHex);
      if (!rgb) {
        rgb = parseHexToRgb01(n.colorHex);
        this.colorCache.set(n.colorHex, rgb);
      }
      const o3 = i * 3;
      this.colorsArr[o3] = rgb[0];
      this.colorsArr[o3 + 1] = rgb[1];
      this.colorsArr[o3 + 2] = rgb[2];
    }

    gl.useProgram(entry.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    if (entry.locPos >= 0) {
      gl.enableVertexAttribArray(entry.locPos);
      gl.vertexAttribPointer(entry.locPos, 2, gl.FLOAT, false, 0, 0);
    }

    gl.uniform2f(entry.locRes, cssWidth, cssHeight);
    gl.uniform1f(entry.locTime, timeSec);
    gl.uniform1f(entry.locAudio, audioLevel);
    if (entry.locIsLightBg) {
      gl.uniform1f(entry.locIsLightBg, isLightBg ? 1.0 : 0.0);
    }
    gl.uniform1i(entry.locCount, count);
    gl.uniform4fv(entry.locNodes, this.nodesArr);
    gl.uniform3fv(entry.locColors, this.colorsArr);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /** 清空当前 WebGL 帧缓冲画布 */
  clear(): void {
    if (!this.gl) return;
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  /** 释放全部着色器程序、顶点缓冲、事件监听及颜色解析缓存 */
  dispose(): void {
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    }
    if (this.gl && !this.gl.isContextLost()) {
      if (this.buf) this.gl.deleteBuffer(this.buf);
      for (const entry of Object.values(this.programs)) {
        if (entry) this.gl.deleteProgram(entry.program);
      }
    }
    this.programs = {};
    this.colorCache.clear();
    this.buf = null;
    this.gl = null;
    this.canvas = null;
    this.contextLost = false;
    this.lastCssWidth = -1;
    this.lastCssHeight = -1;
  }
}
