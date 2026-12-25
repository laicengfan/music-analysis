# 全栈演进与性能优化总日志（v0.1.0 ~ v1.1）

本文档完整整合了 Music Analysis 自项目启动以来的 **全部 11 个里程碑版本** 的性能优化、架构解耦、死代码清理、并发安全加固与量化基准数据。

---

## 版本演进总览

| 版本 | 日期 | 核心主题 | 关键量化收益 |
| --- | --- | --- | --- |
| **v0.1.0** | 2026-12-20 | 首版按需树摇、基础分包与原生区域录屏链路 | Ant Design Vue 按需注册 16 组件，避免离屏重绘掉帧 |
| **v0.2.0** | 2026-12-21 | 乐句树组件化去重与画布 FLIP 拖拽抽象 | `PhraseTreePanel` -232 行，统一音符/动机横向换位算法 |
| **v0.3.0** | 2026-12-22 | `/workspace` 聚合、Gzip/ETag 协商缓存、视口裁剪与缩略图独立 | 首开请求 4→1（-75%），传输体积 -91.2%，入口包 -54.7% |
| **v0.4.0** | 2026-12-22 | 路由级懒加载恢复与播放/画布热路径 $O(1)$ 化 | 入口主包 `288.68 kB → 103.80 kB`（-64.0%），消除逐音符分配 |
| **v0.5.0** | 2026-12-22 | 后端 `mtimeMs+size` 缓存、图片 LRU 缓存与外观卡片复用 | 首屏 2→1 请求，读盘命中 0 次，图片读取 -33%，面板 -208 行 |
| **v0.6.0** | 2026-12-23 | 零拷贝 Range 音频流、任务目录滚动清理与弹窗/MIDI 懒加载 | 主包 -28.9%，临时音频目录 `1.5 GB → 316 MB`（-79.4%） |
| **v0.7.0** | 2026-12-23 | 5,000 音符 60fps 播放引擎 $O(\log N)$ 升级与后端单飞原子写 | 水波 4.1×、光雾 7.1×、星轨 11.7×、裁剪 30.5× 提速，`querySelector` 归零 |
| **v0.8.0** | 2026-12-24 | 3 轨并发卡顿彻底根治（0-Vue-Reactivity 播放总线）与交互精进 | 消除 25Hz Vue 响应式刷新，纵向滚动保留自动跟随，录屏首尾缓冲 |
| **v0.9.0** | 2026-12-24 | `/workspace` 极限瘦身、首页剥离音频/MIDI 依赖、Apple 液态玻璃 WebGL 管线 | `/workspace` `1,083 KB → 38.4 KB`（-96.5%），首页剥离 315 KB 重包 |
| **v0.10.0** | 2026-12-25 | 三专家全仓对抗收口、7 处异步并发竞态修复与前后端大文件深度解耦 | 后端最大 `966→514` 行，前端最大 `919→785` 行，36/36 单测全绿 |
| **v1.1** | 2026-12-25 | IndexedDB 事务提交加固、跨模式内嵌头像、首页零重包、6 声部液态玻璃修复与四文件解耦 | 备份体积 -35%~50%，首页 0 重型依赖，6 声部零截断，单测 36→54 全绿 |

---

## v1.1 (Round 11) — 2026-12-25：静态在线存储性能、备份原子性与前端模块二次解耦

### 优化与修复内容
1. **静态在线存储升级为 IndexedDB + 微任务合并防抖 + 事务 `oncomplete` 落盘保障**：
   - 新增 `demoIndexedDb.ts`（`music_analysis_studio_db` v1），突破 5MB 容量瓶颈；`persistDb` 通过微任务合并高频写入，且 `idbSet`/`idbDelete` 严格等待 `tx.oncomplete` 提交后才返回，配合 `flushDemoDatabase()` 杜绝静默丢数据与配额超限漏降级。
2. **曲目备份协议瘦身、跨模式内嵌头像与原子导入**：
   - 导出文件由带缩进 Pretty JSON 切换为紧凑 JSON（体积减少约 **35%~50%**）；导出时自动将非 `data:` 路径（如本地服务端 `/api/uploads/...`）转为内嵌 DataURL 并替换引用，实现本地全栈版与纯前端静态版跨电脑无损互导头像。
   - 导入阶段增加格式校验与 50MB 上限防护，单曲导入失败触发原子回滚，确保既有曲库不受半截数据污染。
3. **首页冷启动重包彻底剥离（`constants.ts` + `sideEffects: false` + 异步引导条件挂载）**：
   - 抽离零外部依赖的 `packages/shared/src/constants.ts` 并标记 `sideEffects: false`，配合 `App.vue` 对 `OnboardingGuide` / `LiveDemoShowcase` 启用 `v-if` 按需挂载与 `AppHeader` 懒加载预热 `AudioEngine`，实测首页静态闭包 0 引用 `AudioEngine` / `vendor-audio` / `vendor-midi` / `midi`。
   - `useProjectAssetsSlice` 补齐切曲目在途请求代数取消与上传/删除回写归属校验；`OnboardingGuide` 的窗口 `scroll` / `resize` 监听按需启停。
   - WebGL 液态玻璃与光雾着色器 `MAX_SHADER_NODES` 从 `16` 提升至 `48`（优化主液滴 > 音符球 > 拖尾液颈优先级），4 套着色器全面改用逐像素局部权重包络 `localEnvW`，彻底修复多声部全开时残留液玻被截断或锁死闪灭的问题。
   - 全前端扫描修复所有 Tailwind v3 非法透明度修饰符（`/8`、`/12`、`/72`、`/82` → 标准 5 的倍数）与 `preflight: false` 下原生 `<button>` 3D 默认边框问题；动机标题溢出判定改为同步计算 `isMotifTitleOverflowing`，消除首次悬浮 Tooltip 竞争闪烁并在切换乐句/缩放时自动重置缓存。
4. **4 个前端核心模块高内聚解耦（按去除注释后的有效代码行统计）**：
   - `PhraseTreePanel.vue`（673 → **419 行**）：抽离 `PhraseCreatePopover.vue`（191 行）与 `usePhraseTreeDrag.ts`（123 行）。
   - `OnboardingGuide.vue`（608 → **314 行**）：抽离 `useOnboardingSpotlight.ts`（179 行）与 `useOnboardingAutoAdvance.ts`（162 行）。
   - `MelodyCanvas.vue`（730 → **596 行**）：抽离 `CanvasMotifHeaders.vue`（168 行）。
   - `useProjectSyncSlice.ts`（751 → **661 行**）：抽离 `useProjectAssetsSlice.ts`（125 行）。
5. **严格静态检查与测试扩充**：
   - 明确使用 `vue-tsc -p tsconfig.app.json --noEmit --noUnusedLocals --noUnusedParameters` 对真实应用源码执行全量严格校验（修复根目录 project references 跳过源码的盲区），清理 `stemSplitStore`、`motifHeader`、`onboardingSteps`、`projectTemplates` 冗余导出。
   - 自动化测试由 36 用例扩充至 **54/54 全部通过**（`shared` 14 + `server` 6 + `client` 34）。

---

## v0.10.0 (Round 10) — 2026-12-25：全仓对抗收口、异步竞态加固与前后端大文件最优解耦

### 优化与修复内容
1. **动效体系精简**：彻底删除 `液玻 · 晶透透镜`（`glassLens`）全栈代码（Schema、GLSL 着色器、物理分支、CSS、设置选项、画布绑定与单测），保留 3 套 Apple 液态玻璃（折射流光 / 霜玉空间 / 虹彩棱镜），全站共 3 大类 12 种动效。
2. **全仓死代码与重复逻辑清零**：
   - 将前端 5 处重复的递归查找乐句标题函数收口为 `editorHelpers.ts` 的 `findPhraseTitle` 与 `editorStore.activePhraseTitle`。
   - 将 `apps/client/src/types/project.ts` 改为直接从 `@music-analysis/shared` 重导出，删除手工双维护类型与未用类型 `ApiEnvelope` / `OctaveType` / `AccidentalType`，同时修正 `projectsApi.update()` 缺失 `canvas_bg` 字段的问题。
   - 删除前端未使用的 `audioApi.convertStemToMidi` 与 `MidiConvertResult`。
3. **浅色模式对比度与 8 处真实异步并发竞态修复**：
   - 修复浅色模式下默认画布底色时动机标题胶囊 `headerIsLight` 硬编码 `false` 导致的“黑字黑底”对比度缺陷。
   - `useOverlayAndPlaybackSlice.ts`：为叠加轨 `onActiveNoteChange` 补上 `playbackGeneration` 与轨道存活双校验，杜绝停止或移除叠加轨后 100ms `Tone.getDraw` 延迟回调残留高亮；为 `toggleOverlayPhrase` 与 `selectAllOverlayPhrases` 增加并发双击去重与切乐句中止守卫。
   - `AudioEngine.ts`：新增 `playSessionId`，在 `await Tone.start()` 恢复后校验会话号，防止首播快按空格停止后出现“幽灵出声”。
   - `usePlaybackEffects.ts`：播放中热切动效的 `nextTick` 改为调用 `startFluidRibbonLoop()`，杜绝快速连切泄漏双份 rAF 链。
   - `stemSplitStore.ts`：为分轨、去和声、识鼓 3 套轮询增加代数取消令牌，且新上传前强制 `stopAllPolling()`，防止重置后在途请求诈尸覆盖。
   - `audioSeparationService.ts`：`cleanupStaleJobs()` 补上 `drumTranscribe.status === 'running'` 保护；`createStemsZip()` 引入 `inflightZips` 合并同任务并发打包请求。
   - `project.ts` 与 `useMotifEditSlice.ts`：分别为 `fetchProjects()` 与 `copyMotifsFromPhrase()` 增加请求序号/乐句态守卫。
   - `useCanvasPanMarquee.ts`：中键平移补充 `window.blur` 失焦收尾监听。
4. **前后端大文件按最优内聚边界解耦**（全仓单文件 ≤ 785 行）：
   - **后端 TS**：`audioSeparationService.ts`（966 → **514 行**）拆出 `audio/audioWorkerRuntime.ts`（290 行，统一去重 3 处 `spawnStreamingWorker`）与 `audio/audioPostProcess.ts`（179 行）。
   - **后端 Python**：`audio-worker/worker.py`（824 → **303 行**）拆出 `worker_utils.py`（111 行，统一去重 `progress_pulse`）与 `transcribe_tasks.py`（459 行）。
   - **前端 6 大文件**：
     - `main.css`（807 → **189 行**）+ `play-effects.css`（623 行）
     - `AudioEngine.ts`（798 → **683 行**）+ `drumSynth.ts`（123 行）
     - `MelodyCanvas.vue`（919 → **720 行**）+ `CanvasEmptyState.vue`（86 行）+ `CanvasOverlayLanes.vue`（226 行）
     - `usePlaybackEffects.ts`（860 → **666 行**）+ `useCanvasViewportGlide.ts`（264 行）
     - `useCanvasDrag.ts`（844 → **639 行**）+ `useCanvasPanMarquee.ts`（232 行）
     - `useCanvasLayout.ts`（807 → **221 行**）+ `canvasLayoutBuilder.ts`（698 行，纯 TS 零 Vue 依赖）

### 量化与校验结果
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| 前端最大单文件行数 | `919 行` | **`785 行`** | **-14.6%**（全仓 < 800 行） |
| 后端 TS 最大单文件行数 | `966 行` | **`514 行`** | **-46.8%** |
| Python Worker 最大单文件行数 | `824 行` | **`459 行`** | **-44.3%** |
| 严格类型检查 (`--noUnusedLocals --noUnusedParameters`) | — | 3 包均 **0 报错** | 全仓零未使用变量/参数 |
| 全栈自动化测试 | 4 用例 | **36/36 通过** | `shared` 14 + `server` 6 + `client` 16 |

---

## v0.9.0 (Round 9) — 2026-12-24：冷启动极限瘦身、编辑态隔离与 Apple 液态玻璃 WebGL 渲染管线

### 优化与新增内容
1. **工作区接口极限瘦身与动机库懒加载**：
   - `GET /api/projects/:id/workspace` 移除默认全量 `motifLibrary` 字段，改为仅在进入编辑态（`enterEditMode`）时按需请求 `GET /api/projects/:id/motif-library`，并以 `shallowRef` 承载 400+ 只读动机跳过 Vue 深层 Proxy 包装。
2. **首页冷启动彻底剥离重型音频与 MIDI 依赖**：
   - 拆出轻量 `projectPrefetch.ts`，并在 `router/index.ts` 中对 `editorStore` 改为动态 `import()`，使首页列表完全不加载 `vendor-audio`（283 KB）与 `vendor-midi`（32 KB）。
3. **零开销编辑态脏检查与 `overlayAnchorMetrics` 隔离**：
   - `dirty` 深度监听器改为同步按需挂载，一旦 `motifsDirty === true` 或退出编辑立即销毁 Proxy 订阅；撤销历史栈 `clone` 改用 `toRaw` 避开 Proxy 开销，容量上限收敛为 25。
   - 抽取标量字符串 `overlayAnchorMetrics`，使统一拍轴模式下编辑主轨音符不再触发 1,500+ 叠加轨音符全量重算；单音 `v-memo` 精确收敛拖拽偏移依赖。
4. **后端分片版本 `ETag/304` 与 `stems.zip` 缓存复用**：
   - `GET /api/phrases/:id/motifs` 基于内存分片版本号 $O(1)$ 生成弱 `ETag` 直接返回 `304`，避免对大 JSON 重复计算哈希；`stems.zip` 按 `filename:size` 缓存键复用已有压缩包。
5. **Apple 液态玻璃 WebGL 渲染引擎与事实层时间同步**：
   - 新增 3 套 Apple 液态玻璃片段着色器（折射流光 / 霜玉空间 / 虹彩棱镜），采用视口尺寸固定 GPU 画布 + `translate3d` 定位 + CSS 逻辑像素坐标（完美适配 1x/2x/3x DPR）、2 采样前向差分 SDF 折射、先读后写零 60fps 强制回流、macOS 橡皮筋 overscroll 钳制、以及 `webglcontextlost/restored` 自动恢复。
   - 修复移调、倒影、逆行、时值缩放与复制动机时的 MIDI `start_sec/end_sec` 事实层时间同步，修复 `StemSplitModal` 导入前未保存修改保护与跨动机左右方向键切换。

### 量化对比
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| `GET /workspace` 载荷体积（《春日影》） | `1,083 KB` | **`38.4 KB`** | **-96.5%** |
| 首页冷启动剔除重型分包 | 首屏拉取 `vendor-audio` + `vendor-midi` | **0 KB**（进入编辑器才加载） | **-315 KB** 首屏 JS |
| 分片曲谱 `GET /motifs` ETag 校验 | 全量响应体哈希 | **$O(1)$ 内存版本号 `304`** | 零哈希 CPU 消耗 |

---

## v0.8.0 (Round 8) — 2026-12-24：多轨播放卡顿根治（零 Vue 响应式刷新）与交互打磨

### 优化内容
1. **彻底根治《春日影》3 轨（主唱+钢琴+架子鼓）并发播放卡顿**：
   - 将播放音符跳动状态从 Pinia 响应式对象迁移为 **命令式发布订阅总线 `onPlaybackBeat`（0 Vue Reactivity）**，直接对预缓存 DOM 句柄增删 `.note-node-playing` / `.note-node-lit` / `.drum-stem-playing`，消除 25Hz 高频触发整张画布 Vue VNode diff。
   - 音符节点 CSS 过渡收敛为纯 GPU 合成属性（`transform` / `opacity`），消除密集十六分音符下的 CPU `box-shadow` 重绘风暴。
   - 将镜头平滑跟随合并进唯一的播放 rAF 循环，消除双 rAF 竞争；为 `AudioEngine` 鼓组采用零 Tone.js 封装的原生 Web Audio 合成器，高密滚奏不卡顿；长音音符持续时长上限收敛至 `2.4s` 防止复音堆积。
2. **关键交互打磨**：
   - 播放中可直接热切换动效获得即时预览。
   - 引入 `shouldPauseAutoFollowOnWheel`：当画布存在纵向滚动溢出时，触摸板纵向浏览多轨不再误取消横向自动跟随，仅在明确横向滑动或 `Shift+滚轮` 时暂停跟随。
   - 录屏新增开场 `450ms` 静止入点与结尾 `950ms` 尾缓冲，便于下游剪辑软件卡点裁切。
   - 后端曲谱仓储升级为按乐句分片目录 `data/motifs/<phraseId>.json`（自动迁移旧版 `motifs.json` 并留存 `.bak` 备份），配合 LRU 缓存与路由安全校验。

---

## v0.7.0 (Round 7) — 2026-12-23：5,000 音符 60fps $O(\log N)$ 双窗口裁剪与后端单飞原子落盘

### 优化架构
面对 5,000 音符、3 轨多声部的极限场景，将 60fps 热路径从 $O(N)$ 全量扫描 + 每帧 DOM 查询/GC 分配彻底升级为 **$O(\log N)$ 时间/空间双窗口裁剪 + 0 次 `querySelector` + 零 GC 对象池**：

```mermaid
flowchart LR
    A["5,000 音符多轨数据"] --> B["共享时间轴缓存<br/>消除重复 computeTimeline"]
    B --> C["布局层: O(log N) mapBeatToX<br/>替代 O(N*M) 线性扫描"]
    C --> D["视口滚动层: O(log N) sliceRangeByX<br/>仅挂载可视区 + 缓冲带音符"]
    D --> E["60fps 播放循环"]
    E --> F["时间窗二分查找 O(log N)<br/>仅处理当前活跃 2~12 个音符"]
    E --> G["预缓存 SVG 子节点句柄<br/>60fps 运行期 0 次 querySelector"]
    E --> H["零分配对象池 & RMS-only 采样<br/>消除 WebGL / Audio GC 抖动"]
    D --> I["缩略图按颜色合批绘制<br/>5,000 次 fill -> ~5 次 fill"]
```

### 量化对比（前端 5,000 音符 / 3 轨压测 & 后端 60 并发实测）
| 压测维度 | 优化前 | 优化后 | 提升幅度 |
| --- | :---: | :---: | :---: |
| 水波 `waterRipple` 60fps 每帧均值 | `0.0516 ms` | **`0.0126 ms`** | **4.1× 提速 (-75.6%)** |
| 水波 300 帧 `querySelector` 次数 | `2,382 次` | **`0 次`** | **-100%** |
| 光雾 `shaderField` 控制器每帧均值 | `0.1486 ms` | **`0.0210 ms`** | **7.1× 提速 (-85.9%)** |
| 星轨 `constellation` 60fps 每帧均值 | `0.0478 ms` | **`0.0041 ms`** | **11.7× 提速 (-91.4%)** |
| 星轨 300 帧 `querySelector` 次数 | `4,464 次` | **`0 次`** | **-100%** |
| 多轨节拍对齐 `mapBeatToX` (2500×2500) | `7.111 ms` | **`0.873 ms`** | **8.1× 提速 (-87.7%)** |
| 视口滚动裁剪 (5,000 音 × 100 次跳跃) | `4.050 ms` | **`0.133 ms`** | **30.5× 提速 (-96.7%)** |
| 缩略图 2D Canvas 绘制调用 | `5,000 次 fill()` | **`~5 次 fill()`** | 按色合批 (~1000×) |
| 后端 `GET /workspace` 串行均值 | `2.443 ms` | **`1.955 ms`** | **-20.0%** |
| 后端 `GET /workspace` 60 并发总耗时 | `66.91 ms` | **`58.94 ms`** | 吞吐 **+13.5%** |
| 后端写入安全性 | 直接覆盖 Pretty JSON | **原子 `tmp→rename` + 紧凑 JSON + 单飞读** | 防止中断损坏 |
| Vite / Rollup 循环分包警告 | `1 个警告` | **`0 个警告`** | 彻底消除 |

---

## v0.6.0 (Round 6) — 2026-12-23：零拷贝音轨流式传输、磁盘滚动清理与弹窗/MIDI 懒加载

### 优化内容
1. 后端曲目仓库补充 `mtimeMs + size` 内存缓存与写盘直通更新。
2. 分轨音频下载改为 `createReadStream(path, { start, end })` + `Readable.toWeb()` 零拷贝 HTTP `206 Partial Content` 流式直出，拖动进度条不再整文件载入内存。
3. 新增 `cleanupStaleJobs(24h, maxRetained = 4)` 临时目录自动滚动裁剪。
4. 前端弹窗（`StemSplitModal`、`MidiImportModal` 等）改为 `defineAsyncComponent` 按需懒加载，`@tonejs/midi` 与 `midi-file` 独立拆入 `vendor-midi`。
5. 布局阶段预计算首调/固定调简谱显示文本 `displayLabel` 与八度偏移，消除渲染期每音符 3 次对象分配。

### 量化对比
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| 入口主包 (`index-*.js`) | `166.18 kB` | **`118.07 kB`** | **-28.9%** |
| 编辑页分包 (`MusicEditorView-*.js`) | `205.02 kB` | **`192.64 kB`** | **-6.0%** |
| `GET /api/projects` 均值 | `2.55 ms` | **`2.13 ms`** | **-16.5%** |
| `data/audio-jobs/` 磁盘占用 | `1.5 GB`（15 目录） | **`316 MB`**（保留 4 组） | **-79.4%** |

---

## v0.5.0 (Round 5) — 2026-12-22：全栈 JSON 缓存、工作区聚合图片与外观卡片复用

### 优化内容
1. `JsonFileRepository` 新增 `mtimeMs + size` 内存缓存。
2. `/workspace` 单次并行聚合并内嵌项目 `images` 素材列表，进入曲目少发 1 次请求。
3. 上传图片新增 64 项有界 LRU 缓冲，并对 `/api/uploads/*` 跳过压缩与 ETag 哈希开销。
4. 布局阶段预计算 `PositionedNote.imageUrl`，并给画布内层添加 `[contain:layout_style]`。
5. 抽离共享外观组件 `NoteAppearanceCard.vue`（`InspectorPanel.vue` 精简 208 行）与 `getMotifMotionStyle()`。

### 量化对比
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| 首屏 HTTP 请求数 | `2 次` | **`1 次`** | **-50.0%** |
| `/workspace` 均值 | `3.53 ms` | **`2.78 ms`** | **-21.2%** |
| 图片读取平均耗时 | `1.00 ms` | **`0.67 ms`** | **-33.0%** |

---

## v0.4.0 (Round 4) — 2026-12-22：路由懒加载恢复与播放/画布热路径 $O(1)$ 化

### 优化内容
1. `ProjectListView` 与 `MusicEditorView` 改为路由级动态懒加载（保留 View Transitions API 过渡）。
2. 新增 `visiblePlayNoteIndexMap`、`timelineNoteIndexMap`、`noteColorMap`、`selectedNoteIdSet`、`noteLayoutMap`，将播放进度、多选判定、跳转跟随全面降至 **$O(1)$**。
3. 叠加声部播放回调增加等值短路，避免无效重算。

### 量化对比
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| 入口主包 (`index-*.js`) | `288.68 kB` | **`103.80 kB`** | **-64.0%** |
| 播放进度/多选/跳转复杂度 | $O(N)$ / $O(V \times S)$ | **$O(1)$** | 零逐音符临时 `Set` |

---

## v0.3.0 (Round 3) — 2026-12-22：服务端聚合接口、协商缓存与画布虚拟化起步

### 优化内容
1. 新增 `GET /api/projects/:projectId/workspace` 聚合接口、启用 `hono/compress` 与 `hono/etag`。
2. 抽离 `MelodyMinimap.vue` 独立缩略图组件，将 `layout` 拆为 `mainLayout` 与 `overlayLanesLayout`，启用 `±240px` 视口裁剪与 `rAF` 滚动节流。
3. 新增乐句内存缓存 `phraseMotifsCache`、曲目列表 `120ms` 悬停预取、`requestIdleCallback` 乐器采样预热与 `maxCachedInstruments = 6` LRU 淘汰。
4. 确立“原地退场沉浸模式（Zen Mode）”录屏体验。

### 量化对比
| 指标 | 优化前 | 优化后 | 变化 |
| --- | :---: | :---: | :---: |
| 首开详情请求数 | 4 次（2 轮 RTT） | **1 次** | **-75%** |
| `/workspace` 传输体积 | `23,890 B` | **`2,113 B`（gzip）** | **-91.2%** |
| 入口业务包 | `54.38 kB` | **`24.66 kB`** | **-54.7%** |

---

## v0.2.0 (Round 2) — 2026-12-21：树行组件化与 FLIP 拖拽统一

### 优化内容
1. 抽离 `PhraseTreeRow.vue`，消除顶层乐句、分类与子乐句模板冗余（`PhraseTreePanel.vue` `600 → 368` 行）。
2. 抽取 `runFlipSwap` 与 `updateHorizontalFlipDrag`，统一动机换序与单音换位的双帧 FLIP 过渡逻辑。

---

## v0.1.0 (Round 1) — 2026-12-20：基础按需构建与原生区域录屏确立

### 优化内容
1. Ant Design Vue 按需注册 16 个核心组件，杜绝全量引入。
2. 独立拆包 `vendor-audio` 与 `vendor-antd`。
3. 确立基于浏览器原生 `getDisplayMedia` + `Region Capture (cropTo)` 的 60fps 区域录屏方案，避免前端离屏 Canvas 重绘卡顿与音画不同步。
