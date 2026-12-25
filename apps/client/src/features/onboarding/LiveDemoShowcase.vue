<script setup lang="ts">
/**
 * 方案 A：轻磨砂全屏开场幕布 + 15 秒实时有声导演剪辑版现场演出组件（零录屏素材）。
 * 1) 首次进入时呈现轻磨砂玻璃幕布（透出背后真实界面），点击主按钮瞬间解锁浏览器音频权限；
 * 2) 演出期间直接驱动真实的 editorStore、Tone.js 音色引擎与 WebGL 液态玻璃画布，无痕演示 4 幕精华流程；
 * 3) 全部视觉改动仅停留在内存临时态（绝不触发后端保存接口），结束或按 Esc 中断后干净还原用户原先的视图。
 */
import { computed, nextTick, onUnmounted, watch } from 'vue';
import { isNavigationFailure, useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import {
  Compass,
  Layers,
  Music2,
  Play,
  RotateCcw,
  Sparkles,
  Video,
  X,
} from 'lucide-vue-next';
import type { PhraseNode, PlayEffectMode } from '@music-analysis/shared';
import { useOnboardingStore } from '@/stores/onboardingStore';
import { useProjectStore } from '@/stores/project';
import { useEditorStore } from '@/features/editor/stores/editorStore';
import { audioEngine } from '@/features/editor/audio/AudioEngine';

interface ShowcaseScene {
  tag: string;
  caption: string;
}

const SHOWCASE_SCENES: ShowcaseScene[] = [
  {
    tag: '01 / 04 · 声画同步',
    caption: '按下播放，旋律自己会呼吸。',
  },
  {
    tag: '02 / 04 · 12 款播放动效',
    caption: '放着歌就能换动效，试试液态玻璃光影。',
  },
  {
    tag: '03 / 04 · 多声部合奏',
    caption: '主旋律、低音、鼓点，合在一起听、分轨对照看。',
  },
  {
    tag: '04 / 04 · 全屏录制',
    caption: '收起全部按钮，一键纯净演示与录屏。',
  },
];

const SHOWCASE_TOTAL_MS = 15_500;
const SCENE_TIMESTAMPS = [0, 4_000, 8_000, 12_000];

const route = useRoute();
const router = useRouter();
const onboarding = useOnboardingStore();
const projectStore = useProjectStore();
const editorStore = useEditorStore();

interface ViewSnapshot {
  playEffect: PlayEffectMode;
  showOverlayBar: boolean;
  overlayLayout: 'overlay' | 'split';
  overlayIds: string[];
}

let runGen = 0;
let progressRafId: number | null = null;
const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
let savedSnapshot: ViewSnapshot | null = null;
let didMutateView = false;
let showcaseEnteredDetail = false;

const currentScene = computed<ShowcaseScene>(
  () => SHOWCASE_SCENES[Math.min(onboarding.showcaseSceneIndex, SHOWCASE_SCENES.length - 1)],
);

function clearTimers() {
  for (const timer of pendingTimers) {
    clearTimeout(timer);
  }
  pendingTimers.clear();
  if (progressRafId !== null) {
    window.cancelAnimationFrame(progressRafId);
    progressRafId = null;
  }
}

function waitMs(ms: number, myGen: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      resolve(myGen === runGen && onboarding.showcaseActive);
    }, ms);
    pendingTimers.add(timer);
  });
}

function collectLeafPhrases(nodes: PhraseNode[]): Array<{ id: string; title: string }> {
  const result: Array<{ id: string; title: string }> = [];
  for (const n of nodes) {
    if (!n.is_category) {
      result.push({ id: n.id, title: n.title });
    }
    if (n.children?.length) {
      result.push(...collectLeafPhrases(n.children));
    }
  }
  return result;
}

function captureSnapshot(): ViewSnapshot {
  return {
    playEffect: editorStore.playEffect,
    showOverlayBar: editorStore.showOverlayBar,
    overlayLayout: editorStore.overlayLayout,
    overlayIds: editorStore.overlayTracks.map((t) => t.phraseId),
  };
}

function restoreSnapshot() {
  if (!didMutateView || !savedSnapshot) return;
  const snap = savedSnapshot;
  savedSnapshot = null;
  didMutateView = false;

  editorStore.playEffect = snap.playEffect;
  editorStore.showOverlayBar = snap.showOverlayBar;
  editorStore.overlayLayout = snap.overlayLayout;

  // 若演示前没有叠加声部，退出时干净清空临时叠加轨
  if (snap.overlayIds.length === 0) {
    editorStore.clearOverlayTracks();
  } else {
    const keep = new Set(snap.overlayIds);
    for (const track of [...editorStore.overlayTracks]) {
      if (!keep.has(track.phraseId)) {
        editorStore.removeOverlayTrack(track.phraseId);
      }
    }
  }
}

function abortShowcase(showFinished = false) {
  runGen += 1;
  showcaseEnteredDetail = false;
  clearTimers();
  editorStore.stopPlayback();
  onboarding.setShowcaseZenRequested(false);
  restoreSnapshot();
  onboarding.stopShowcase(showFinished);
}

async function resolveShowcaseProjectId(): Promise<string | null> {
  if (route.name === 'detail' && editorStore.project?.id && editorStore.motifs.length > 0) {
    return editorStore.project.id;
  }
  if (projectStore.projects.length === 0) {
    await projectStore.fetchProjects().catch(() => {});
  }
  const preferred =
    projectStore.projects.find((p) => p.id === 'demo-haruhikage') ??
    projectStore.projects.find((p) => p.id === 'demo-mc') ??
    projectStore.projects[0];
  return preferred?.id ?? null;
}

function startProgressClock(myGen: number) {
  const startedAt = performance.now();
  const tick = () => {
    if (myGen !== runGen || !onboarding.showcaseActive) return;
    const elapsed = performance.now() - startedAt;
    const progress = Math.min(100, (elapsed / SHOWCASE_TOTAL_MS) * 100);
    let sceneIdx = 0;
    for (let i = SCENE_TIMESTAMPS.length - 1; i >= 0; i--) {
      if (elapsed >= SCENE_TIMESTAMPS[i]) {
        sceneIdx = i;
        break;
      }
    }
    onboarding.setShowcaseScene(sceneIdx, progress);
    if (elapsed < SHOWCASE_TOTAL_MS) {
      progressRafId = window.requestAnimationFrame(tick);
    }
  };
  progressRafId = window.requestAnimationFrame(tick);
}

/** 驱动 4 幕共 15.5 秒的实时有声 15 秒演示 */
async function runShowcaseSequence() {
  const myGen = ++runGen;
  clearTimers();

  if (editorStore.isEditing && editorStore.dirty) {
    message.info('检测到未保存修改，请先保存或取消编辑后再观看演示');
    onboarding.stopShowcase(false);
    return;
  }

  const targetProjectId = await resolveShowcaseProjectId();
  if (myGen !== runGen || !onboarding.showcaseActive) return;
  if (!targetProjectId) {
    message.info('暂无可演示的曲目，请先新建一首曲目');
    onboarding.stopShowcase(false);
    return;
  }

  if (route.name !== 'detail' || String(route.params.id || '') !== targetProjectId) {
    await router.push({ name: 'detail', params: { id: targetProjectId } });
    if (myGen !== runGen || !onboarding.showcaseActive) return;
  }

  if (editorStore.project?.id !== targetProjectId || editorStore.loading) {
    await editorStore.loadProject(targetProjectId);
    if (myGen !== runGen || !onboarding.showcaseActive) return;
  }

  if (editorStore.isEditing) {
    editorStore.cancelEditMode();
  }

  showcaseEnteredDetail = true;
  await nextTick();
  if (myGen !== runGen || !onboarding.showcaseActive) return;

  savedSnapshot = captureSnapshot();
  didMutateView = true;

  // 第 1 幕（0–4s）：水波涟漪 + 真实钢琴发声
  onboarding.setShowcaseScene(0, 0);
  editorStore.clearOverlayTracks();
  editorStore.showOverlayBar = false;
  editorStore.playEffect = 'waterRipple';
  editorStore.playFromBeginning();
  startProgressClock(myGen);

  if (!(await waitMs(4_000, myGen))) return;

  // 第 2 幕（4–8s）：不断音热切换 Apple 液态玻璃动效（保持当前画布背景色不跳变）
  editorStore.playEffect = 'liquidGlass';
  if (!(await waitMs(2_200, myGen))) return;

  // 2b：顺滑切换至虹彩棱镜玻璃展示差异
  editorStore.playEffect = 'prismGlass';
  if (!(await waitMs(1_800, myGen))) return;

  // 第 3 幕（8–12s）：展开多声部叠加并演示「叠置 → 分轨」
  const candidates = collectLeafPhrases(editorStore.phraseTree)
    .filter((p) => p.id !== editorStore.activePhraseId)
    .slice(0, 2);

  if (candidates.length > 0) {
    editorStore.showOverlayBar = true;
    editorStore.overlayLayout = 'overlay';
    await Promise.all(
      candidates.map((cand) => editorStore.toggleOverlayPhrase(cand.id, cand.title)),
    );
    if (myGen !== runGen || !onboarding.showcaseActive) return;
    // 重启一次播放让新叠加的声部同时合奏发声
    editorStore.playFromBeginning();
  }
  if (!(await waitMs(2_000, myGen))) return;

  if (candidates.length > 0) {
    editorStore.overlayLayout = 'split';
  }
  if (!(await waitMs(2_000, myGen))) return;

  // 第 4 幕（12–15.5s）：切入纯净全屏禅意舞台收尾
  editorStore.playEffect = 'liquidGlass';
  onboarding.setShowcaseZenRequested(true);
  if (!(await waitMs(3_500, myGen))) return;

  // 圆满收尾：停止播放、退出临时禅意舞台、无痕还原视图快照
  runGen += 1;
  showcaseEnteredDetail = false;
  clearTimers();
  editorStore.stopPlayback();
  onboarding.setShowcaseZenRequested(false);
  restoreSnapshot();
  onboarding.finishShowcase();
}

function handleStartShowcase() {
  // 在用户点击手势栈内同步解锁浏览器音频上下文，确保跨路由加载后仍能正常发声
  audioEngine.unlockAudio();
  onboarding.startShowcase();
}

/** 统一从首页第 1 步开启 8 步引导（先安全导航回首页，避免未保存守卫冲突） */
async function launchGuideFromHome() {
  onboarding.dismissIntro();
  onboarding.closeShowcaseFinished();
  if (route.name !== 'projects') {
    const navResult = await router.push({ name: 'projects' });
    if (isNavigationFailure(navResult)) return;
  }
  onboarding.startGuide();
}

function handleStartGuideFromIntro() {
  void launchGuideFromHome();
}

function handleStartGuideAfterShowcase() {
  void launchGuideFromHome();
}

let keydownAttached = false;

function handleKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  if (onboarding.showcaseActive) {
    e.preventDefault();
    abortShowcase(false);
  } else if (onboarding.introOpen) {
    e.preventDefault();
    onboarding.dismissIntro();
  }
}

function syncKeydownListener(needed: boolean) {
  if (needed && !keydownAttached) {
    keydownAttached = true;
    window.addEventListener('keydown', handleKeydown);
  } else if (!needed && keydownAttached) {
    keydownAttached = false;
    window.removeEventListener('keydown', handleKeydown);
  }
}

watch(
  () => onboarding.introOpen || onboarding.showcaseActive,
  (needed) => {
    syncKeydownListener(needed);
  },
  { immediate: true },
);

// 演示中途若用户主动后退或切回首页，立刻停音并清理后台定时器
watch(
  () => route.name,
  (name) => {
    if (onboarding.showcaseActive && showcaseEnteredDetail && name !== 'detail') {
      abortShowcase(false);
    }
  },
);

watch(
  () => onboarding.showcaseActive,
  (active) => {
    if (active) {
      void runShowcaseSequence();
    } else {
      showcaseEnteredDetail = false;
      clearTimers();
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  syncKeydownListener(false);
  if (onboarding.showcaseActive) {
    abortShowcase(false);
  } else {
    clearTimers();
  }
});
</script>

<template>
  <Teleport to="body">
    <!-- 1. 轻磨砂全屏开场幕布（透出背后真实界面，点击主按钮即解锁音频播放） -->
    <Transition name="fade-fast">
      <div
        v-if="onboarding.introOpen"
        class="fixed inset-0 z-[1200] flex items-center justify-center overflow-hidden bg-background/85 px-6 backdrop-blur-xl"
      >
        <!-- 柔和背景呼吸光雾 -->
        <div
          class="intro-aura-primary pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[96px]"
          aria-hidden="true"
        />
        <div
          class="intro-aura-secondary pointer-events-none absolute left-[36%] top-[44%] h-[340px] w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[88px]"
          aria-hidden="true"
        />

        <div class="relative z-10 flex max-w-xl flex-col items-center text-center">
          <div class="mb-5 inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/80 px-3.5 py-1 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-md">
            <Music2 class="h-3.5 w-3.5 text-primary" />
            <span>旋律分析 Studio</span>
          </div>

          <h1 class="m-0 text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
            让旋律，看得见。
          </h1>
          <p class="mb-0 mt-3.5 text-base text-muted-foreground sm:text-lg">
            听见每个声部，看见每一道光影起伏。
          </p>

          <div class="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
            <span class="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-3 py-1 backdrop-blur-sm">
              <Sparkles class="h-3.5 w-3.5 text-primary" />
              12 款播放动效
            </span>
            <span class="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-3 py-1 backdrop-blur-sm">
              <Layers class="h-3.5 w-3.5 text-primary" />
              多声部合奏对比
            </span>
            <span class="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-3 py-1 backdrop-blur-sm">
              <Video class="h-3.5 w-3.5 text-primary" />
              全屏演示与录屏
            </span>
          </div>

          <div class="mt-8 flex flex-col items-center gap-3.5">
            <button
              type="button"
              class="intro-cta-glow inline-flex h-12 cursor-pointer items-center gap-2.5 rounded-full border-0 bg-primary px-7 text-[15px] font-semibold text-primary-foreground shadow-lg transition-all duration-200 hover:scale-[1.03] hover:bg-primary/95 active:scale-[0.98]"
              @click="handleStartShowcase"
            >
              <Play class="h-4 w-4 fill-current" />
              <span>看 15 秒演示</span>
            </button>

            <div class="flex items-center gap-4 text-xs text-muted-foreground">
              <button
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 font-medium text-foreground/80 transition-colors hover:text-primary"
                @click="handleStartGuideFromIntro"
              >
                开始 8 步引导
              </button>
              <span class="h-3 w-px bg-border" aria-hidden="true" />
              <button
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 transition-colors hover:text-foreground"
                @click="onboarding.dismissIntro()"
              >
                跳过，直接进入
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 2. 15 秒实时演出底部冷调厚磨砂 HUD 字幕条 -->
    <Transition name="fade-fast">
      <div
        v-if="onboarding.showcaseActive"
        class="showcase-frosted-dock fixed bottom-6 left-1/2 z-[1220] w-[492px] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-[20px] px-4 py-3 text-card-foreground"
      >
        <div class="mb-2.5 grid grid-cols-4 gap-1.5">
          <div
            v-for="(scene, idx) in SHOWCASE_SCENES"
            :key="scene.tag"
            class="h-[3px] overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/15"
          >
            <div
              class="h-full rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.45)] transition-[width] duration-150"
              :style="{
                width:
                  idx < onboarding.showcaseSceneIndex
                    ? '100%'
                    : idx === onboarding.showcaseSceneIndex
                      ? `${Math.min(100, Math.max(0, ((onboarding.showcaseProgress - idx * 25) / 25) * 100))}%`
                      : '0%',
              }"
            />
          </div>
        </div>

        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
              <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
              <span>{{ currentScene.tag }}</span>
            </div>
            <div class="mt-0.5 truncate text-[14.5px] font-semibold tracking-tight text-foreground">
              {{ currentScene.caption }}
            </div>
          </div>

          <a-tooltip title="按 Esc 随时退出" placement="topRight">
            <button
              type="button"
              class="showcase-stop-btn shrink-0"
              @click="abortShowcase(false)"
            >
              <X class="h-3.5 w-3.5" />
              <span>退出</span>
            </button>
          </a-tooltip>
        </div>
      </div>
    </Transition>

    <!-- 3. 演完收官轻量选择卡（与演示条共享同款磨砂材质） -->
    <Transition name="fade-fast">
      <div
        v-if="onboarding.showcaseFinished"
        class="showcase-frosted-dock fixed bottom-6 left-1/2 z-[1220] w-[460px] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-[20px] p-4 text-card-foreground"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Sparkles class="h-4 w-4" />
            </div>
            <div>
              <p class="m-0 text-sm font-semibold text-foreground">
                15 秒演示看完了，轮到你上手试试
              </p>
              <p class="m-0 text-xs text-muted-foreground">
                随时可以回到首页，点搜索框旁的小书本图标重看演示或引导
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭提示"
            class="flex h-6 w-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
            @click="onboarding.closeShowcaseFinished()"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="mt-3.5 flex flex-wrap items-center justify-end gap-2">
          <a-button size="small" @click="onboarding.closeShowcaseFinished()">
            自由探索
          </a-button>
          <a-button size="small" @click="handleStartShowcase">
            <template #icon><RotateCcw class="h-3 w-3" /></template>
            再看一遍
          </a-button>
          <a-button size="small" type="primary" @click="handleStartGuideAfterShowcase">
            <template #icon><Compass class="h-3.5 w-3.5" /></template>
            开始 8 步引导
          </a-button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
