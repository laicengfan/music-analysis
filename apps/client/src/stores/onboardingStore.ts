/**
 * 新手全链路互动导览状态 Store：
 * 管理当前步骤索引、完成记录、折叠/关闭持久化（localStorage）、禅意舞台避让状态
 * 以及基于代数防抖保护的自动推进定时器（防止用户手动切换步骤时发生连跳）。
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  ONBOARDING_STEPS,
  type OnboardingStep,
  type OnboardingStepId,
} from '@/features/onboarding/onboardingSteps';

const STORAGE_KEY = 'music_analysis_onboarding_v1';

interface PersistedOnboardingState {
  completedIds: OnboardingStepId[];
  hasCompletedAll: boolean;
  dismissed: boolean;
  introSeen: boolean;
}

function readPersistedState(): PersistedOnboardingState {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedOnboardingState>;
        return {
          completedIds: Array.isArray(parsed.completedIds) ? parsed.completedIds : [],
          hasCompletedAll: Boolean(parsed.hasCompletedAll),
          dismissed: Boolean(parsed.dismissed),
          introSeen: Boolean(parsed.introSeen || parsed.dismissed || parsed.hasCompletedAll),
        };
      }
    }
  } catch {
    // 忽略无存储环境或损坏 JSON 异常，安全回退默认值
  }
  return {
    completedIds: [],
    hasCompletedAll: false,
    dismissed: false,
    introSeen: false,
  };
}

function writePersistedState(state: PersistedOnboardingState): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // 忽略隐私模式或配额限制异常
  }
}

export const useOnboardingStore = defineStore('onboarding', () => {
  const initial = readPersistedState();

  const active = ref(false);
  const minimized = ref(false);
  const currentIndex = ref(0);
  const completedIds = ref<OnboardingStepId[]>([...initial.completedIds]);
  const hasCompletedAll = ref(initial.hasCompletedAll);
  const dismissed = ref(initial.dismissed);
  const introSeen = ref(initial.introSeen);
  const introOpen = ref(false);
  const showcaseActive = ref(false);
  const showcaseFinished = ref(false);
  const showcaseSceneIndex = ref(0);
  const showcaseProgress = ref(0);
  const showcaseZenRequested = ref(false);
  const justCompletedStepId = ref<OnboardingStepId | null>(null);
  const finishedBanner = ref(false);
  const zenActive = ref(false);

  let autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  let initialized = false;

  const currentStep = computed<OnboardingStep>(
    () => ONBOARDING_STEPS[Math.min(Math.max(0, currentIndex.value), ONBOARDING_STEPS.length - 1)],
  );

  const totalSteps = computed(() => ONBOARDING_STEPS.length);

  function persist() {
    writePersistedState({
      completedIds: completedIds.value,
      hasCompletedAll: hasCompletedAll.value,
      dismissed: dismissed.value,
      introSeen: introSeen.value,
    });
  }

  function clearAutoAdvance() {
    if (autoAdvanceTimer !== null) {
      clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = null;
    }
    justCompletedStepId.value = null;
  }

  /** 首次进入应用时自动拉起轻磨砂全屏开场幕布（已看过或已完成/跳过则不再打扰） */
  function initForRoute() {
    if (initialized) return;
    initialized = true;
    if (introSeen.value || dismissed.value || hasCompletedAll.value) return;
    introOpen.value = true;
  }

  /** 关闭开场幕布并记住已看过（不再重复自动弹出） */
  function dismissIntro() {
    introOpen.value = false;
    introSeen.value = true;
    persist();
  }

  /** 启动 15 秒演示 */
  function startShowcase() {
    clearAutoAdvance();
    initialized = true;
    introOpen.value = false;
    introSeen.value = true;
    active.value = false;
    minimized.value = false;
    finishedBanner.value = false;
    showcaseFinished.value = false;
    showcaseSceneIndex.value = 0;
    showcaseProgress.value = 0;
    showcaseZenRequested.value = false;
    showcaseActive.value = true;
    persist();
  }

  /** 更新现场演出当前幕次与总体进度（0..100） */
  function setShowcaseScene(index: number, progress: number) {
    showcaseSceneIndex.value = index;
    showcaseProgress.value = Math.min(100, Math.max(0, progress));
  }

  /** 请求编辑器进入或退出演示用禅意全屏舞台 */
  function setShowcaseZenRequested(val: boolean) {
    showcaseZenRequested.value = val;
  }

  /** 15 秒演示播放完毕，弹出轻量化后续选择卡 */
  function finishShowcase() {
    showcaseActive.value = false;
    showcaseZenRequested.value = false;
    showcaseProgress.value = 100;
    showcaseFinished.value = true;
  }

  /** 中断 15 秒演示并释放舞台控制权 */
  function stopShowcase(showFinished = false) {
    showcaseActive.value = false;
    showcaseZenRequested.value = false;
    showcaseFinished.value = showFinished;
  }

  /** 关闭演示完成后的选择卡 */
  function closeShowcaseFinished() {
    showcaseFinished.value = false;
  }

  /** 统一开启或重播 8 步全链路导览（始终从首页第 1 步开始） */
  function startGuide() {
    clearAutoAdvance();
    initialized = true;
    introOpen.value = false;
    introSeen.value = true;
    showcaseActive.value = false;
    showcaseFinished.value = false;
    showcaseZenRequested.value = false;
    dismissed.value = false;
    finishedBanner.value = false;
    minimized.value = false;
    active.value = true;
    completedIds.value = [];
    hasCompletedAll.value = false;
    currentIndex.value = 0;
    persist();
  }

  function goTo(index: number) {
    clearAutoAdvance();
    const clamped = Math.min(Math.max(0, index), ONBOARDING_STEPS.length - 1);
    currentIndex.value = clamped;
    finishedBanner.value = false;
    minimized.value = false;
  }

  function next() {
    clearAutoAdvance();
    if (currentIndex.value >= ONBOARDING_STEPS.length - 1) {
      finish();
      return;
    }
    currentIndex.value += 1;
  }

  function prev() {
    clearAutoAdvance();
    if (finishedBanner.value) {
      finishedBanner.value = false;
      currentIndex.value = ONBOARDING_STEPS.length - 1;
      return;
    }
    if (currentIndex.value > 0) {
      currentIndex.value -= 1;
    }
  }

  function toggleMinimize() {
    minimized.value = !minimized.value;
  }

  /** 用户主动关闭导览并持久化不再自动弹出 */
  function dismiss() {
    clearAutoAdvance();
    active.value = false;
    minimized.value = false;
    finishedBanner.value = false;
    dismissed.value = true;
    persist();
  }

  /** 完成全部导览并展示简短快捷键收官卡片 */
  function finish() {
    clearAutoAdvance();
    hasCompletedAll.value = true;
    dismissed.value = false;
    finishedBanner.value = true;
    minimized.value = false;
    active.value = true;
    persist();
  }

  /** 关闭收官祝贺卡片 */
  function closeFinishedBanner() {
    clearAutoAdvance();
    finishedBanner.value = false;
    active.value = false;
    minimized.value = false;
  }

  /** 标记指定步骤已完成；若正是当前活跃步，则短暂停留高亮绿勾后自动推进 */
  function markStepCompleted(stepId: OnboardingStepId, autoAdvance = true) {
    if (!completedIds.value.includes(stepId)) {
      completedIds.value = [...completedIds.value, stepId];
      persist();
    }
    if (!active.value || finishedBanner.value) return;
    if (currentStep.value.id !== stepId || !autoAdvance) return;

    clearAutoAdvance();
    justCompletedStepId.value = stepId;
    autoAdvanceTimer = setTimeout(() => {
      autoAdvanceTimer = null;
      justCompletedStepId.value = null;
      if (!active.value || finishedBanner.value) return;
      if (currentStep.value.id !== stepId) return;
      if (currentIndex.value >= ONBOARDING_STEPS.length - 1) {
        finish();
      } else {
        currentIndex.value += 1;
      }
    }, 700);
  }

  /** 同步禅意舞台全屏状态，并在第 8 步自动感应完成 */
  function setZenActive(val: boolean) {
    zenActive.value = val;
    if (val && active.value && !finishedBanner.value && currentStep.value.id === 'stage-record') {
      markStepCompleted('stage-record', true);
    }
  }

  /** 由保存流程直接通知（避免 watcher 合并或状态抢跑导致第 7 步漏触发） */
  function notifySaved() {
    if (active.value && !finishedBanner.value && currentStep.value.id === 'edit-and-save') {
      markStepCompleted('edit-and-save', true);
    }
  }

  /** 清空全部持久化记录（供测试或重置入口使用） */
  function resetAll() {
    clearAutoAdvance();
    initialized = false;
    active.value = false;
    minimized.value = false;
    finishedBanner.value = false;
    currentIndex.value = 0;
    completedIds.value = [];
    hasCompletedAll.value = false;
    dismissed.value = false;
    introSeen.value = false;
    introOpen.value = false;
    showcaseActive.value = false;
    showcaseFinished.value = false;
    showcaseSceneIndex.value = 0;
    showcaseProgress.value = 0;
    showcaseZenRequested.value = false;
    zenActive.value = false;
    persist();
  }

  function isStepCompleted(stepId: OnboardingStepId): boolean {
    return completedIds.value.includes(stepId);
  }

  return {
    active,
    minimized,
    currentIndex,
    currentStep,
    totalSteps,
    hasCompletedAll,
    introSeen,
    introOpen,
    showcaseActive,
    showcaseFinished,
    showcaseSceneIndex,
    showcaseProgress,
    showcaseZenRequested,
    justCompletedStepId,
    finishedBanner,
    zenActive,
    initForRoute,
    dismissIntro,
    startShowcase,
    setShowcaseScene,
    setShowcaseZenRequested,
    finishShowcase,
    stopShowcase,
    closeShowcaseFinished,
    startGuide,
    goTo,
    next,
    prev,
    toggleMinimize,
    dismiss,
    closeFinishedBanner,
    markStepCompleted,
    setZenActive,
    notifySaved,
    resetAll,
    isStepCompleted,
  };
});
