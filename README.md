# Music Analysis v2 · 旋律音形与节奏可视化分析工作台

基于 **Vue 3 + TypeScript + Vite + Tailwind CSS + Ant Design Vue + Tone.js + WebGL** 与 **Hono + Node.js + Python ML（Demucs v4 / Mel-Band RoFormer / MDX23C-DrumSep）** 构建的全栈音乐结构可视化、多声部对比与教学/视频动效录制工作台。

---

## 核心文档导航

本项目提供四份完整中文核心文档，按受众与视角正交分工：

| 文档 | 内容定位 |
| --- | --- |
| **[产品功能与设计说明（PRODUCT_README.md）](./docs/PRODUCT_README.md)** | 产品视角：事无巨细拆解全部功能模块、交互细节、快捷键、12 种播放动效、产品设计理念与视觉语言 |
| **[系统架构与技术详设（ARCHITECTURE_README.md）](./docs/ARCHITECTURE_README.md)** | 研发架构视角：系统总体架构图、双层音高数据模型、分片存储、60fps 混合渲染/WebGL 管线、AI 音频流水线、全量 REST API 契约与目录职责索引 |
| **[环境搭建与全流程使用指南（USAGE_README.md）](./docs/USAGE_README.md)** | 上手使用视角：从代码拉取、Node/pnpm/Python/ffmpeg 环境配置，到初次完整跑通“建曲→分轨/MIDI→编排→叠加→录屏”的教程与排错 FAQ |
| **[全栈演进与性能优化总日志（OPTIMIZATION_README.md）](./docs/OPTIMIZATION_README.md)** | 演进历史视角：完整记录 `v0.1.0` 至 `v0.10.0` 共 10 个版本的架构重构、性能压测数据、并发竞态治理与模块解耦清单 |

---

## 仓库目录结构

```text
music-analysis-v2/
├── packages/shared/       # 前后端共享：Zod Schema、乐理计算、鼓组元数据、MIDI 解析与导出
├── apps/server/           # Hono REST 后端：分片 JSON 原子存储、工作区缓存、流式音轨与本地 AI 音频引擎
│   └── audio-worker/      # 本地 Python ML Worker（Demucs 6 轨分离、主唱去和声、6 鼓件转 MIDI）
├── apps/client/           # Vue 3 + Pinia 前端编辑器：SVG/DOM 虚拟化画布、WebGL 液态玻璃动效、音频播放与录屏
└── docs/                  # 产品说明、使用指南、优化历史总日志
```

---

## 30 秒快速启动（本地开发）

```bash
# 1. 安装 Node/Workspace 依赖（需 Node >= 20, pnpm >= 9）
pnpm install

# 2. （可选，使用 AI 音频分轨/去和声/识鼓功能时执行）安装 Python 3.11 + PyTorch MPS 虚拟环境
bash apps/server/audio-worker/setup.sh

# 3. 启动后端服务（默认端口 8080）
pnpm dev:server

# 4. 新开终端启动前端开发服务（默认端口 5173）
pnpm dev:client
```

启动后在浏览器访问 `http://localhost:5173` 即可使用。详细首次全流程跑通步骤请阅读 **[USAGE_README.md](./docs/USAGE_README.md)**。

---

## 常用校验命令

```bash
pnpm build   # 全仓 TypeScript 校验 + 前端生产构建
pnpm test    # 运行 shared / server / client 全套单元测试
```
