# Music Analysis v1.1 · 系统架构与技术详设文档

本文档描述 **Music Analysis 当前最终态（v1.1）** 的完整系统架构、分层边界、核心数据模型、60fps 混合渲染管线、音频与录屏链路、后端缓存与持久化机制、纯前端静态演示运行时、本地 AI 音频流水线以及完整 API 契约。

---

## 一、系统总体架构与 Monorepo 依赖拓扑

系统采用 **pnpm Monorepo** 全栈本地架构，零外部云依赖，所有曲谱数据、图片素材与 AI 音频推理均在用户本机闭环运行。

```mermaid
flowchart TB
    subgraph Client["前端应用 @music-analysis/client (Vue 3 + Pinia + Vite)"]
        Router["Vue Router 懒加载 + View Transitions"]
        Stores["Pinia 状态层<br/>projectStore / onboardingStore / stemSplitStore / editorStore (4 Slices)"]
        Canvas["60fps 混合画布引擎<br/>纯 TS 布局 + 二分视口裁剪 + SVG 窗口化 + WebGL 液态玻璃"]
        AudioRec["音频与录屏引擎<br/>Tone.js + Smplr LRU + NativeDrumSynth + Region Capture"]
    end

    subgraph Shared["共享领域包 @music-analysis/shared"]
        Schemas["Zod Schema 与唯一类型源"]
        Theory["乐理引擎（首调/固定调/时间轴/移调/倒影/逆行）"]
        Drums["5 鼓件元数据与 GM 打击乐映射"]
        Midi["MIDI 解析 / 自动判调 / 导出编解码"]
    end

    subgraph Server["后端服务 @music-analysis/server (Hono + Node.js)"]
        Middleware["中间件流水线（条件 Gzip / 条件 ETag / CORS / 错误兜底）"]
        Routes["REST 路由（projects / editor / audio）"]
        Services["领域服务（musicService / audioSeparationService / audioPostProcess）"]
        Repos["存储与缓存（JsonFileRepository / ShardedMotifRepository / LRU）"]
    end

    subgraph Worker["本地 Python AI 音频引擎 (audio-worker/.venv)"]
        PyCLI["worker.py（CLI 调度 / Demucs 6 轨 / RoFormer 去和声）"]
        PyMIDI["transcribe_tasks.py（Basic Pitch / TorchCREPE / MDX23C 识鼓）"]
        FFmpeg["系统工具（ffmpeg 混音转码 / zip 打包）"]
    end

    subgraph Disk["本地持久化磁盘 (apps/server/data/)"]
        D1["projects.json / phrases.json / phrase_settings.json"]
        D2["motifs/<phraseId>.json（按乐句分片原子写）"]
        D3["uploads/<projectId>/*.webp（裁剪头像）"]
        D4["audio-jobs/<jobId>/（临时分轨与打包目录）"]
    end

    Client -->|HTTP JSON / Range 206| Server
    Client -.->|静态导入| Shared
    Server -.->|静态导入| Shared
    Services -->|spawn 流式 JSON stdout| Worker
    Repos --> Disk
    Worker --> D4
```

### 包依赖单向原则
- `@music-analysis/shared` 零运行时框架依赖（仅依赖 `zod` 与 MIDI 解析库），是前后端共同依赖的 **唯一事实源**。
- `@music-analysis/client` 与 `@music-analysis/server` 均单向依赖 `shared`，两者之间只通过标准 HTTP/JSON 与二进制流接口通信。
- `audio-worker` 通过标准输入参数 + `stdout` 逐行 JSON 事件协议与 Node 后端解耦，不强绑定进程内 FFI。

---

## 二、核心数据模型与存储设计

### 2.1 领域实体关系

```mermaid
erDiagram
    PROJECT ||--o{ PHRASE_NODE : "包含乐句树"
    PROJECT ||--o{ IMAGE_ASSET : "拥有图片资产"
    PHRASE_NODE ||--o{ MOTIF : "拥有动机列表 (独立分片)"
    PHRASE_NODE ||--o| PHRASE_VIEW_SETTINGS : "独立视图配置"
    MOTIF ||--|{ NOTE : "包含音符序列"
```

### 2.2 双层音高与时间模型（事实层 vs 呈现层）
每个 `Note`（定义于 [packages/shared/src/schemas/music.ts](../packages/shared/src/schemas/music.ts)）同时维护两层信息：

| 层次 | 关键字段 | 职责 |
| --- | --- | --- |
| **事实层（Fact Layer）** | `midi`、`start_sec`、`end_sec`、`drum_part` | 保存 DAW MIDI 导入或精密编辑后的绝对音高与精确物理时间戳；播放、多轨对齐与调号切换始终以事实层为准，永不因切换显示模式失真 |
| **符号/呈现层（Display Layer）** | `melody (0..7)`、`octave`、`accidental`、`duration`、`is_dotted`、`is_triplet`、`is_rest`、`is_sustain`、`height (0..20)`、`color`、`image_url`、`lyric` | 承载简谱显示、画布纵坐标高度、自定义色彩/头像与歌词标注；首调/固定调切换由 `getNoteDisplayPitch()` 实时从 `midi` 派生展示字符与精确八度点数（`-3..+3`） |

### 2.3 本地磁盘分片存储结构
数据根目录位于 `apps/server/data/`：

| 路径 | 仓储类 | 写入与缓存策略 |
| --- | --- | --- |
| `projects.json` | `ProjectStore`（复用 `JsonFileRepository`） | 串行写队列 + `tmp -> rename` 原子写 + `mtimeMs + size` 内存缓存（120ms stat TTL）+ 并发读单飞合并 |
| `phrases.json` | `JsonFileRepository` | 同上，存储 `Record<projectId, PhraseNode[]>` |
| `phrase_settings.json` | `JsonFileRepository` | 同上，存储 `Record<phraseId, PhraseViewSettings>` |
| `motifs/<phraseId>.json` | `ShardedMotifRepository` | **按乐句独立分片**、紧凑 JSON、单乐句写队列串行化、`tmp -> rename` 原子落盘、160 项 LRU 缓存、单乐句内存递增版本号（支撑 $O(1)$ `ETag/304`）；首次启动自动迁移旧版单文件 `motifs.json` 并留存 `.legacy.json.bak` |
| `uploads/<projectId>/*.webp` | `musicService` | 校验 MIME 与 2MB 体积上限，配合 64 项有界 LRU 缓冲与 `immutable` 长缓存响应头 |
| `audio-jobs/<jobId>/` | `audioWorkerRuntime` | 存放上传原音、6 轨 MP3、去和声、识鼓 MIDI 与缓存的 `stems.zip`；启动及每次分轨后自动保留最近 4 组任务与所有运行中任务，清理过期目录 |

---

## 三、前端核心架构详设

### 3.1 路由懒加载与冷启动瘦身
- 首页（`/` → `ProjectListView`）与工作台（`/detail/:id` → `MusicEditorView`）均为路由级动态懒加载。
- 跨页视图过渡共享变量 `transitionProjectId` 与悬停预取函数 `prefetchProject()` 独立放在 [projectPrefetch.ts](../apps/client/src/features/editor/stores/projectPrefetch.ts)，并在 `router.beforeResolve` 中按需动态 `import('editorStore')`。
- **结果**：首页冷启动完全不加载 `vendor-audio`（Tone.js + Smplr）与 `vendor-midi`（@tonejs/midi + midi-file）；重型弹窗（`StemSplitModal`、`MidiImportModal` 等）通过 `defineAsyncComponent` 按需挂载。

### 3.2 Pinia 领域切片状态架构
核心 `useEditorStore`（[editorStore.ts](../apps/client/src/features/editor/stores/editorStore.ts)）将状态与业务逻辑拆解为 **4 个内聚 Slice** 与 1 个公共工具模块，首页另设 `onboardingStore` 管理 15 秒实时演示与 8 步新手引导状态：

- **`useProjectSyncSlice.ts`**：曲目/工作区加载（带 `loadProjectGen` / `selectPhraseGen` 防乱序）、`phraseMotifsCache` 内存缓存、编辑态快照与回滚、乐句树保存与级联清理、视图设置持久化（含 `savePhraseSettings()`）。
- **`useProjectAssetsSlice.ts`**：独立承载曲目图片头像资产上传/删除管理与编辑态按需懒加载 `motifLibrary`（`shallowRef` 跳过 400+ 只读动机的深层 Proxy 包装）。
- **`useMotifEditSlice.ts`**：单音/动机增删改、批量操作、移调/倒影/逆行/时值缩放、幽灵对比层管理、`repackMotifFactTimings` / `retimeMotifFromSymbolicDurations` 事实层时间戳同步。
- **`useOverlayAndPlaybackSlice.ts`**：多声部叠加轨管理（带双击去重与切乐句中止守卫）、静音/独奏/聚焦混音状态、播放会话代数 `playbackGeneration` 控制、以及 **零 Vue 响应式播放节拍总线 `onPlaybackBeat`**。
- **零开销编辑态脏检查与撤销栈**：
  - `motifsDirty` 的深层 `watch` 仅在 `isEditing && !motifsDirty && !suppressDirty` 时同步挂载，一旦变脏或退出编辑立即卸载所有 Proxy 订阅。
  - `useRefHistory` 采用 `toRaw` 极速深拷贝，容量上限 25 步，并暴露 `beginHistoryBatch` / `endHistoryBatch` 将连续拖拽合并为单条撤销记录。

### 3.3 60fps 混合渲染与播放动效管线
为了在 **3 轨并发、2,000~5,000 音符** 下仍稳住 60fps，画布渲染采用“**静态几何 Vue 响应 + 播放热路径纯命令式**”双轨架构：

```mermaid
flowchart LR
    Store["editorStore 响应式状态"] --> Builder["canvasLayoutBuilder.ts<br/>纯 TS 几何计算（无 Vue 依赖）"]
    Builder --> Anchor["overlayAnchorMetrics<br/>标量锚点隔离，编辑主轨不重算叠加轨"]
    Anchor --> Virt["useCanvasVirtualization.ts<br/>宽步长分桶 + O(log N) sliceRangeByX"]
    Virt --> DOM["MelodyCanvas / CanvasOverlayLanes<br/>仅挂载视口内音符 + 精准 v-memo"]

    Audio["AudioEngine (Tone.js 100ms lookahead)"] -->|onPlaybackBeat 0 Vue diff| Reg["usePlaybackEffects.ts<br/>直接增删 DOM classList"]
    Audio -->|getCurrentPlaybackSec 连续时钟| RAF["单一 60fps rAF 主循环"]
    RAF --> Glide["useCanvasViewportGlide.ts<br/>先读后写零回流 + overscroll 钳制"]
    RAF --> SVG["canvasEffectStepper + playEffectsEngine<br/>窗口化 SVG + 预缓存句柄 0 querySelector"]
    RAF --> GL["paradigmEffectsEngine + shaderFieldRenderer<br/>WebGL 2-Sample SDF / Apple 液态玻璃"]
```

关键工程设计：
1. **命令式零 Vue 刷新播放总线**：`AudioEngine` 触发节拍事件时，不写入任何会引发整张画布重渲染的响应式 Map，而是通过 `onPlaybackBeat` 直接操作预缓存的 `HTMLElement` / `SVGElement` 引用（增删 `.note-node-playing`、`.note-node-lit`、`.drum-stem-playing`），同样驱动 `MelodyMinimap` 播放头光点。
2. **窗口化 SVG 与固定视口 WebGL 画布**：
   - 背景/前景 SVG 并非拉满 70,000px 整曲宽，而是只保持视口 + 缓冲宽度并随滚动分桶平移，控制浏览器栅格化显存。
   - WebGL 液态玻璃画布固定为当前视口尺寸，每帧仅通过 GPU `translate3d` 贴合滚动偏移（不触发布局重排），内部统一使用 CSS 逻辑像素坐标并支持最高 2x Retina 亚像素光栅化；着色器按 `shaderField / liquidGlass / frostedGlass / prismGlass` 懒编译，并监听 `webglcontextlost / webglcontextrestored` 实现上下文自动恢复。
3. **拖拽性能分级**：400 音符以内纵向拖拽实时修改高度保持轮廓线联动；超过 400 音符自动切换为纯 GPU `translate3d` 拖拽预览，松手落盘一次性提交布局重算。

### 3.4 音频调度与 60fps 区域录屏链路
- **音频引擎（[AudioEngine.ts](../apps/client/src/features/editor/audio/AudioEngine.ts) + [drumSynth.ts](../apps/client/src/features/editor/audio/drumSynth.ts)）**：
  - 统一使用 `Tone.getTransport()` 同步主轨、`extraPartMap` 叠加轨与单个 `Tone.Loop` 节拍器，支持播放中热插拔叠加轨（`attachExtraTrack` / `detachExtraTrack`）。
  - `Smplr` 采样乐器（`SplendidGrandPiano` / `Soundfont`）使用容量 6 的 LRU 缓存与后台 `requestIdleCallback` 预热；架子鼓使用无 Tone 封装的原生 Web Audio `NativeDrumSynth` 保证高密滚奏零掉音。
  - 通过 `AnalyserNode` 与复用对象 `energyScratch` 提供每帧零分配 RMS 能量采样，耦合 WebGL 光雾/液态玻璃呼吸起伏。
- **区域录屏（[useStageRecorder.ts](../apps/client/src/features/editor/composables/useStageRecorder.ts)）**：
  - 启动前并行 `ensureInstrumentsLoaded()` 预加载全部声部采样；
  - 调用 `getDisplayMedia({ preferCurrentTab: true })` + `CropTarget.fromElement()` 将捕获区域精确裁剪至画布舞台，并将舞台尺寸对齐偶数像素以兼容 H.264 编码器；
  - 若共享流无音轨，自动混入 `audioEngine.getExportAudioStream()`；
  - 自动执行 `450ms` 开场静帧缓冲 → 播放 → 播毕 `950ms` 尾缓冲 → 自动停止并下载 `.mp4` / `.webm`。

### 3.5 纯前端静态演示运行时（IndexedDB + 曲目备份协议）
当使用 `VITE_DEMO_MODE=true` 构建时（如 GitHub Pages 部署），API 层无感切换至内存 + 浏览器持久化运行时：
- **存储引擎（`demo/demoIndexedDb.ts` + `demo/demoBackend.ts`）**：优先写入浏览器 IndexedDB（`music_analysis_studio_db` v1），高频修改通过微任务合并防抖写盘；`idbSet`/`idbDelete` 严格等待事务 `tx.oncomplete` 提交后才返回，并暴露 `flushDemoDatabase()` 供关键节点与测试显式刷盘。
- **内置精选示例（`demo/demoSeed.ts` + `demo/demoMultiVoiceSeed.ts`）**：预置 4 首曲目，含 6 声部《多声部对比示例》（作者：来蹭饭，纯色音符球）、《Merry Christmas Mr. Lawrence》（乐句 A1 旋律，80 BPM，4/4，C 大调）、《秋日小调叙事曲》与《星光大调练习曲》。
- **跨设备备份与迁移（`utils/projectArchive.ts`）**：支持单曲与全库紧凑 JSON 备份（导出时自动将本地 `/api/uploads/...` 等非 `data:` 头像转为内嵌 DataURL 并同步替换引用，实现本地/静态双模式跨电脑互导）；导入执行严格 Schema 校验与 50MB 体积拦截，按合并策略重映射全部内部 ID（不覆盖现有曲目），单曲导入异常自动原子回滚。
- **两级模板引擎（`utils/projectTemplates.ts`）**：首页 4 种初始乐谱模板与工作台乐句拍号自适应示例模板统一复用同一套拍号生成逻辑，支持 `4/4`、`3/4`、`2/4`、`6/8`、`12/8` 及自定义拍号。

---

## 四、后端服务与本地 AI 音频架构

### 4.1 Hono 中间件流水线（[app.ts](../apps/server/src/app.ts)）
请求进入 `/api/*` 依次经过：
1. **二进制资源旁路**：`/api/uploads/*` 以及 `/api/audio/jobs/*/stems/*`、`/midi/*`、`/stems.zip` 直接跳过 gzip 压缩与 ETag 哈希，减少大二进制流 CPU 拷贝。
2. **条件压缩与条件 ETag**：JSON 响应启用 `hono/compress`；仅 `GET/HEAD` 且非自定义版本 ETag 路由（`/phrases/:id/motifs` 由分片版本号直接 $O(1)$ 处理）启用 `hono/etag`。
3. **协商缓存头与 CORS**：`GET` 默认附加 `Cache-Control: no-cache`（配合 ETag 命中 `304`）；允许 `GET/POST/PUT/PATCH/DELETE/OPTIONS`。
4. **全局异常兜底**：未捕获异常统一返回结构化 `{ code: 500, message: '服务器内部错误' }`。

### 4.2 后端多级缓存与精确失效矩阵

| 缓存层 | 作用域 / 容量 | 失效触发时机 |
| --- | --- | --- |
| `JsonFileRepository` 内存缓存 | 单文件（120ms stat TTL + `mtimeMs/size` 校验） | `mutate()` 原子写盘后直通更新，外部改盘自动失效 |
| `ShardedMotifRepository` LRU | 最多 160 条乐句分片 + 递增 `version` | `save()` / `deleteMany()` 同步更新缓存与版本号 |
| `musicService.workspaceCache` | 最多 24 个曲目工作区聚合对象 | 通过 `phraseToProjectIndex` 反向索引，在乐句树/曲谱/设置/图片变更时精准失效对应项目（无映射时安全全清） |
| `musicService.motifLibraryCache` | 最多 24 个曲目动机库列表 | 同上 |
| `musicService.imageBufferCache` | 最多 64 张上传图片 Buffer | 图片上传/删除/删曲目时同步增删 |
| `audioPostProcess` ZIP 缓存 + `inflightZips` | 按 `jobId` + `stems` 文件名与大小签名复用 | 同任务并发下载合并单飞；新增音轨（如去和声/纯伴奏）导致签名变化时自动重建 |

### 4.3 本地 Python AI 音频引擎流水线
后端 [audioSeparationService.ts](../apps/server/src/services/audioSeparationService.ts) 通过 [audioWorkerRuntime.ts](../apps/server/src/services/audio/audioWorkerRuntime.ts) 管理 Python 子进程：

1. **进程隔离与并发治理**：优先调用 `apps/server/audio-worker/.venv/bin/python`；通过 `activeMlWorkers` 限制同时运行 **最多 1 个** 重型 ML 推理进程防止本机显存/内存爆满；注册 `SIGINT/SIGTERM` 钩子确保 Node 退出时连带终止子进程。
2. **流式进度通信**：Python 侧通过 `worker_utils.emit(event, ...)` 向 `stdout` 逐行输出 JSON（`progress` / `done` / `error`），Node 侧由 `spawnStreamingWorker()` 统一按行解析更新内存任务状态，前端 `stemSplitStore` 按 1.5s 间隔轮询（带代数取消令牌与 5 次断连重试上限）。
3. **四大音频流水线**：
   - `separate`（Demucs v4 `htdemucs_6s`，MPS 加速）→ 转 320kbps MP3 6 轨；
   - `deharmonize`（`audio-separator` + Mel-Band RoFormer Karaoke）→ 拆主唱/和声 MP3；
   - `drums-to-midi`（MDX23C-DrumSep 6 鼓件分离 + Librosa 峰值门控瞬态检测 + 桶鼓频谱质心高/中/低分类）→ 输出 GM 标准多鼓件 `.mid`；
   - `mixInstrumental`（`ffmpeg amix + alimiter`）→ 合成无主唱纯伴奏 320kbps MP3。
4. **零拷贝音频流式试听**：`GET /api/audio/jobs/:jobId/stems/:filename` 直接 `stat` + `createReadStream(path, { start, end })` + `Readable.toWeb()` 响应 `206 Partial Content`，浏览器拖动进度条不整文件载入 Node 内存。

---

## 五、完整 REST API 契约清单

所有 JSON 接口统一返回 `{ code, message, data? }` 封包，基础前缀为 `/api`。

### 5.1 系统与曲目管理（`routes/projects.ts` + `app.ts`）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，返回 `{ status: "healthy" }` |
| `GET` | `/api/projects` | 分页与关键词搜索曲目列表（`?keyword=&page=&size=`） |
| `GET` | `/api/projects/:id` | 获取单个曲目元信息 |
| `POST` | `/api/projects` | 创建新曲目（Zod 校验名称、BPM、拍号、作者、调号） |
| `PUT` | `/api/projects/:id` | 更新曲目元信息（支持局部更新含 `canvas_bg`） |
| `DELETE` | `/api/projects/:id` | 删除曲目并级联删除乐句树、分片曲谱、设置与上传图片 |

### 5.2 工作台、乐句、曲谱与图片资产（`routes/editor.ts`）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/projects/:projectId/workspace` | 工作台首屏聚合（曲目 + 乐句树 + 视图设置 + 图片列表 + 首乐句曲谱，不含重型动机库） |
| `GET` | `/api/projects/:projectId/phrases` | 获取曲目乐句树 |
| `PUT` | `/api/projects/:projectId/phrases` | 保存乐句树，并自动清理被删除乐句的分片文件与视图设置 |
| `GET` | `/api/projects/:projectId/motif-library` | 按需懒加载本曲全部动机列表（仅进入编辑态请求） |
| `GET` | `/api/phrases/:phraseId/motifs` | 获取单乐句动机与音符数组（支持 $O(1)$ 分片版本号 `ETag / 304`） |
| `PUT` | `/api/phrases/:phraseId/motifs` | 原子保存单乐句动机与音符数组 |
| `GET` | `/api/phrases/:phraseId/settings` | 获取单乐句视图与动效设置 |
| `PATCH` | `/api/phrases/:phraseId/settings` | 局部更新单乐句视图设置（动效、缩放、调号、首/固定调、音色、底色等） |
| `GET` | `/api/projects/:projectId/assets/images` | 获取曲目已上传音符头像列表 |
| `POST` | `/api/projects/:projectId/assets/image` | 上传 Base64 图片（PNG/JPG/WebP，≤ 2MB） |
| `DELETE` | `/api/projects/:projectId/assets/images/:filename` | 删除指定音符头像文件 |
| `GET` | `/api/uploads/:projectId/:filename` | 读取已上传图片二进制（`Cache-Control: public, max-age=31536000, immutable`） |

### 5.3 本地 AI 音频分轨、混音与识鼓（`routes/audio.ts`）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/audio/env` | 检测本机 Python / ffmpeg / PyTorch MPS / Demucs 等依赖（`?refresh=1` 强制刷新） |
| `POST` | `/api/projects/:projectId/audio/separate` | 上传音频（`multipart/form-data`，`file` ≤ 200MB）创建异步 6 轨分离任务 |
| `GET` | `/api/audio/jobs/:jobId` | 查询分轨 / 去和声 / 识鼓任务实时进度与产物列表 |
| `GET` | `/api/audio/jobs/:jobId/stems/:filename` | 零拷贝流式读取音轨（支持 `Range` 字节区间 `206 Partial Content`） |
| `GET` | `/api/audio/jobs/:jobId/midi/:filename` | 下载生成的 `.mid` 文件 |
| `POST` | `/api/audio/jobs/:jobId/to-midi` | 将指定音轨转为标准 MIDI（Basic Pitch / TorchCREPE） |
| `POST` | `/api/audio/jobs/:jobId/deharmonize` | 对人声音轨执行 Mel-Band RoFormer 主唱/和声分离 |
| `POST` | `/api/audio/jobs/:jobId/drums-to-midi` | 对鼓组音轨执行 MDX23C-DrumSep 6 鼓件分离并识别输出 GM 鼓 MIDI |
| `POST` | `/api/audio/jobs/:jobId/instrumental` | 使用 `ffmpeg` 将器乐与和声轨混音生成无主唱纯伴奏 MP3 |
| `GET` | `/api/audio/jobs/:jobId/stems.zip` | 打包流式下载该任务全部音轨 ZIP（带服务端缓存与并发单飞合并） |

---

## 六、并发安全、防呆与边界兜底总览

| 维度 | 实现机制 |
| --- | --- |
| **防路径穿越与命令注入** | 后端路由全部校验 `SAFE_ID_RE` / `SAFE_JOB_ID_RE` / `SAFE_STEM_FILE_RE` / `SAFE_MIDI_FILE_RE` / `SAFE_MODEL_FILE_RE`；子进程全部使用 `spawn(bin, args[])` 参数数组，绝不拼接 shell 字符串 |
| **异步竞态与乱序覆盖守卫** | 所有前端异步状态写入均具备单调代数/会话号校验：`AudioEngine.playSessionId`、`playbackGeneration`、分轨 3 组轮询 `Gen`、`projectStore.fetchGen`、`loadProjectGen` / `selectPhraseGen`、叠加轨双击/切乐句守卫、`copyMotifsFromPhrase` 编辑态校验 |
| **交互中断与资源回收** | 所有拖拽、框选、中键平移均监听 `window.blur` 防止切窗口卡死；所有 `ResizeObserver`、`MutationObserver`、rAF、定时器与 WebGL 上下文均在 `onUnmounted` 严格释放；后端 `SIGINT/SIGTERM` 自动清理残留 Python Worker |
| **未保存数据保护** | 路由离开、切换曲目、切换乐句、导入 MIDI 与导入识鼓前均检测 `store.dirty`，提供「保存并继续 / 放弃并继续 / 取消」防呆确认 |

---

## 七、核心目录与关键文件职责速查

```text
packages/shared/src/
├── constants.ts                        # 零外部依赖共享基础常量（供首页 tree-shake 剥离重包）
├── schemas/{project,music}.ts          # 前后端共享 Zod Schema 与类型
└── music/{theory,drums,midi}.ts        # 乐理时间轴、5 鼓件映射、MIDI 编解码与自动判调

apps/server/
├── src/
│   ├── index.ts / app.ts               # 服务入口与 Hono 中间件装配
│   ├── routes/{projects,editor,audio}.ts # REST API 路由定义
│   ├── store/projectStore.ts           # 曲目元信息仓储
│   ├── repositories/{jsonFileRepo,shardedMotifRepo,musicRepo}.ts # 原子文件与分片仓储
│   └── services/
│       ├── musicService.ts             # 工作区聚合、乐句树、动机库与图片资产缓存服务
│       ├── audioSeparationService.ts   # AI 音频分离与转写服务门面
│       └── audio/{audioWorkerRuntime,audioPostProcess}.ts # Worker 运行时管理与混音/打包后处理
└── audio-worker/
    ├── setup.sh / requirements.txt     # 一键 Python 3.11 + MPS 虚拟环境安装脚本
    ├── worker.py                       # CLI 入口（环境检测 / Demucs 分轨 / RoFormer 去和声）
    ├── transcribe_tasks.py             # 旋律转 MIDI 与 6 鼓件识别核心算法
    └── worker_utils.py                 # JSON 事件、MP3 转码、BPM 估算与进度心跳工具

apps/client/src/
├── main.ts / router/index.ts           # 应用入口、按需组件注册与路由懒加载/视图过渡
├── assets/{main,play-effects}.css      # 主题变量/基础样式 与 12 套播放动效样式分离
├── api/{http,projects}.ts              # 超时控制 Fetch 封装与曲目 API
├── demo/{demoBackend,demoIndexedDb,demoSeed,demoMultiVoiceSeed}.ts # 纯前端静态演示运行时（IndexedDB + 4 首精选示例）
├── utils/{projectArchive,projectTemplates}.ts # 单曲/全库紧凑备份导入导出与两级初始乐谱/拍号自适应模板
├── stores/{project,stemSplitStore,onboardingStore}.ts # 曲目列表、全局分轨后台任务与新手引导状态 Store
├── views/projects/                     # 曲目库首页与表单弹窗（含 4 张初始乐谱模板卡片）
└── features/
    ├── onboarding/                     # 首次体验：15 秒实时演示、8 步引导（OnboardingGuide / onboardingSteps）及聚焦/自动推进 composables
    └── editor/
        ├── audio/{AudioEngine,drumSynth}.ts # Tone.js/Smplr 多轨引擎与原生鼓合成器
        ├── stores/{editorStore,projectPrefetch}.ts & slices/ # 编辑器 4 领域切片（含 useProjectAssetsSlice）与悬停预取
        ├── composables/{useStageRecorder,useEditorShortcuts,usePhraseTreeDrag}.ts # 60fps 录屏、全局快捷键与乐句树拖拽
        ├── utils/{playEffectsEngine,paradigmEffectsEngine,shaderFieldRenderer,liquidGlassShaders,lyrics,noteImage,motifHeader}.ts # 动效物理引擎、WebGL 着色器、标题溢出判断与工具
        ├── views/MusicEditorView.vue   # 工作台主页面与禅模式编排
        └── components/
            ├── MelodyCanvas.vue / MelodyMinimap.vue # 主画布与底部缩略图
            ├── canvas/                 # 画布子模块（纯布局、视口裁剪、镜头跟随、拖拽/框选、空态、叠加泳道、动机标题栏 CanvasMotifHeaders、SVG 层、动效步进器）
            ├── TransportCapsule.vue / StageControlBar.vue / EditorSettingsPopover.vue # 播控与动效设置
            ├── PhraseTreePanel.vue / PhraseCreatePopover.vue / MotifLibraryPanel.vue / VoiceOverlayBar.vue # 乐句树、拍号自适应新建菜单、动机库与多声部对比栏
            └── InspectorPanel.vue / StemSplitModal.vue / MidiImportModal.vue # 属性检查器与导入/分轨弹窗
```
