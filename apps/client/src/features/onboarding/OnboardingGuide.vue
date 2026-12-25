<script setup lang="ts">
/**
 * 全链路互动新手导览浮层组件（无黑幕聚光灯 + 右下角可折叠毛玻璃步进卡片）：
 * 聚光灯定位与自动感应推进已解耦至 useOnboardingSpotlight / useOnboardingAutoAdvance，
 * 本组件专注步骤导航、卡片避让与界面渲染。
 */
import { computed, nextTick } from 'vue';
import { isNavigationFailure, useRoute, useRouter } from 'vue-router';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Minimize2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-vue-next';
import { useOnboardingStore } from '@/stores/onboardingStore';
import { useProjectStore } from '@/stores/project';
import { useEditorStore } from '@/features/editor/stores/editorStore';
import {
  ONBOARDING_SHORTCUTS_SUMMARY,
  ONBOARDING_STEPS,
} from './onboardingSteps';
import { useOnboardingAutoAdvance } from './useOnboardingAutoAdvance';
import { useOnboardingSpotlight } from './useOnboardingSpotlight';

const route = useRoute();
const router = useRouter();
const onboarding = useOnboardingStore();
const projectStore = useProjectStore();
const editorStore = useEditorStore();

const shouldShowSpotlight = computed(
  () =>
    onboarding.active &&
    !onboarding.minimized &&
    !onboarding.finishedBanner &&
    !onboarding.zenActive &&
    onboarding.currentStep.route === route.name,
);

let scheduleMeasureRef: (withTransitionDelay?: boolean) => void = () => {};

const { resolvedActionHint, captureStepBaseline } = useOnboardingAutoAdvance(route, () => {
  void nextTick(() => scheduleMeasureRef(true));
});

const { primaryRect, secondaryRects, badgeStyle, scheduleMeasure } = useOnboardingSpotlight({
  route,
  shouldShowSpotlight,
  onBeforeAttach: captureStepBaseline,
});
scheduleMeasureRef = scheduleMeasure;

const cardPositionClass = computed(() => {
  // 工作台打开右侧属性检查器（w = 312px）时自动平滑左移避让
  if (route.name === 'detail' && editorStore.isEditing && !onboarding.minimized) {
    return 'right-[336px]';
  }
  return 'right-5';
});

const isJustCompletedCurrent = computed(
  () => onboarding.justCompletedStepId === onboarding.currentStep.id,
);

const isCurrentStepDone = computed(() =>
  onboarding.isStepCompleted(onboarding.currentStep.id),
);

async function handleRestartFromHome() {
  if (route.name !== 'projects') {
    const navResult = await router.push({ name: 'projects' });
    if (isNavigationFailure(navResult)) return;
  }
  onboarding.startGuide();
}

async function handleNextStep() {
  // 在首页第 1 步直接点「下一步」时，自动进入首选示例曲目衔接第 2 步
  if (onboarding.currentStep.id === 'pick-project' && route.name === 'projects') {
    if (projectStore.projects.length === 0) {
      await projectStore.fetchProjects().catch(() => {});
    }
    const preferred =
      projectStore.projects.find((p) => p.id === 'demo-haruhikage') ??
      projectStore.projects.find((p) => p.id === 'demo-mc') ??
      projectStore.projects[0];
    if (preferred) {
      onboarding.markStepCompleted('pick-project', false);
      const navResult = await router.push({ name: 'detail', params: { id: preferred.id } });
      if (isNavigationFailure(navResult)) return;
      onboarding.goTo(1);
      return;
    }
  }
  onboarding.next();
}

function handleGoToRouteIfNeeded() {
  const targetRoute = onboarding.currentStep.route;
  if (targetRoute === 'projects' && route.name !== 'projects') {
    void router.push({ name: 'projects' });
  }
}
</script>

<template>
  <Teleport to="body">
    <!-- 无黑幕呼吸聚光灯框（完全不阻塞鼠标点击目标控件） -->
    <template v-if="shouldShowSpotlight">
      <div
        v-for="(sec, idx) in secondaryRects"
        :key="`sec-${idx}`"
        class="pointer-events-none fixed z-[1095] rounded-lg border border-dashed border-primary/60 bg-primary/[0.04] transition-all duration-200 ease-out"
        :style="{
          top: `${sec.top}px`,
          left: `${sec.left}px`,
          width: `${sec.width}px`,
          height: `${sec.height}px`,
        }"
      />

      <div
        v-if="primaryRect"
        class="onboarding-spotlight-ring pointer-events-none fixed z-[1100] rounded-lg transition-all duration-200 ease-out"
        :style="{
          top: `${primaryRect.top}px`,
          left: `${primaryRect.left}px`,
          width: `${primaryRect.width}px`,
          height: `${primaryRect.height}px`,
        }"
      >
        <span
          class="absolute inline-flex whitespace-nowrap items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground shadow-sm"
          :style="badgeStyle"
        >
          步骤 {{ onboarding.currentStep.stepNumber }}
        </span>
      </div>
    </template>

    <!-- 最小化紧凑胶囊 -->
    <Transition name="fade-fast">
      <button
        v-if="onboarding.active && onboarding.minimized && !onboarding.zenActive"
        type="button"
        class="fixed bottom-5 right-5 z-[1110] inline-flex cursor-pointer items-center gap-2 rounded-full border border-solid border-primary/40 bg-card/95 px-3.5 py-2 text-xs font-medium text-foreground shadow-lg backdrop-blur-md transition-all hover:border-primary hover:bg-accent"
        @click="onboarding.toggleMinimize()"
      >
        <Compass class="h-3.5 w-3.5 text-primary" />
        <span>新手引导</span>
        <span class="rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
          {{ onboarding.currentIndex + 1 }}/{{ onboarding.totalSteps }}
        </span>
      </button>
    </Transition>

    <!-- 右下角毛玻璃全链路导览卡片（禅意舞台模式下自动隐藏） -->
    <Transition name="fade-fast">
      <div
        v-if="onboarding.active && !onboarding.minimized && !onboarding.zenActive"
        :class="[
          'fixed bottom-5 z-[1110] w-[360px] max-w-[calc(100vw-24px)] rounded-xl border border-border/90 bg-card/95 p-4 text-card-foreground shadow-2xl backdrop-blur-xl transition-[right,transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
          cardPositionClass,
        ]"
      >
        <!-- 收官祝贺视图 -->
        <template v-if="onboarding.finishedBanner">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2">
              <div class="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                <Sparkles class="h-4 w-4" />
              </div>
              <div>
                <p class="m-0 text-sm font-semibold text-foreground">新手引导完成！</p>
                <p class="m-0 text-[11px] text-muted-foreground">
                  记住这 4 个常用快捷键，随时可从首页搜索框旁的小书本图标重看
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭导览"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              @click="onboarding.closeFinishedBanner()"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-2">
            <div
              v-for="item in ONBOARDING_SHORTCUTS_SUMMARY"
              :key="item.key"
              class="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/45 px-2.5 py-1.5 text-[11px]"
            >
              <span class="text-muted-foreground">{{ item.label }}</span>
              <kbd class="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground">
                {{ item.key }}
              </kbd>
            </div>
          </div>

          <div class="mt-3.5 flex items-center justify-between gap-2">
            <a-button size="small" @click="handleRestartFromHome">
              <template #icon><RotateCcw class="h-3 w-3" /></template>
              重新看一遍
            </a-button>
            <a-button size="small" type="primary" @click="onboarding.closeFinishedBanner()">
              开始使用
            </a-button>
          </div>
        </template>

        <!-- 常规分步导览视图 -->
        <template v-else>
          <div class="mb-2.5 flex items-center gap-1">
            <button
              v-for="(s, idx) in ONBOARDING_STEPS"
              :key="s.id"
              type="button"
              :title="`步骤 ${s.stepNumber}：${s.title}`"
              :class="[
                'h-1.5 flex-1 cursor-pointer rounded-full border-0 p-0 transition-all',
                idx === onboarding.currentIndex
                  ? 'bg-primary'
                  : onboarding.isStepCompleted(s.id)
                    ? 'bg-emerald-500/80'
                    : 'bg-border hover:bg-muted-foreground/40',
              ]"
              @click="onboarding.goTo(idx); handleGoToRouteIfNeeded()"
            />
          </div>

          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span class="inline-flex items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                <Compass class="h-3 w-3" />
                {{ onboarding.currentStep.stageTag }}
              </span>
              <span class="font-mono text-[11px] font-medium text-muted-foreground">
                {{ onboarding.currentStep.stepNumber }} / {{ onboarding.totalSteps }}
              </span>
            </div>

            <div class="flex items-center gap-0.5">
              <a-tooltip title="先收起来">
                <button
                  type="button"
                  aria-label="收起导览"
                  class="flex h-6 w-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  @click="onboarding.toggleMinimize()"
                >
                  <Minimize2 class="h-3.5 w-3.5" />
                </button>
              </a-tooltip>
              <a-tooltip title="关闭新手引导">
                <button
                  type="button"
                  aria-label="关闭导览"
                  class="flex h-6 w-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  @click="onboarding.dismiss()"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </a-tooltip>
            </div>
          </div>

          <h3 class="mb-1 mt-2 text-[14px] font-semibold leading-snug text-foreground">
            {{ onboarding.currentStep.title }}
          </h3>
          <p class="m-0 text-[12px] leading-relaxed text-muted-foreground">
            {{ onboarding.currentStep.description }}
          </p>

          <!-- 灰色详细说明区：纵向圆点列表，标题与正文严格左对齐 -->
          <div class="mt-2.5 space-y-2 rounded-lg border border-border/70 bg-secondary/40 px-3 py-2.5">
            <div class="text-[11px] font-semibold text-foreground/85">
              顺手了解几个小技巧
            </div>
            <ul class="m-0 list-none space-y-2 p-0">
              <li
                v-for="tip in onboarding.currentStep.tips"
                :key="tip.label"
                class="flex items-start gap-2 text-[11.5px] leading-[1.55]"
              >
                <span class="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary/80" />
                <div class="min-w-0 flex-1">
                  <div class="font-semibold text-foreground">{{ tip.label }}</div>
                  <div class="mt-0.5 text-muted-foreground">{{ tip.text }}</div>
                </div>
              </li>
            </ul>
          </div>

          <!-- 动态互动状态提示条 -->
          <div
            :class="[
              'mt-2.5 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] transition-colors',
              isJustCompletedCurrent || isCurrentStepDone
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-primary/25 bg-primary/[0.06] text-primary',
            ]"
          >
            <CheckCircle2 v-if="isJustCompletedCurrent || isCurrentStepDone" class="h-3.5 w-3.5 shrink-0" />
            <span v-else class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary" />
            <span class="leading-snug">
              {{
                isJustCompletedCurrent
                  ? '已完成，马上进入下一步...'
                  : isCurrentStepDone
                    ? '这一步已完成，点下一步继续'
                    : resolvedActionHint
              }}
            </span>
          </div>

          <div class="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              class="cursor-pointer border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              @click="onboarding.dismiss()"
            >
              跳过引导
            </button>
            <div class="flex items-center gap-1.5">
              <a-button
                v-if="onboarding.currentIndex > 0"
                size="small"
                @click="onboarding.prev(); handleGoToRouteIfNeeded()"
              >
                <template #icon><ChevronLeft class="h-3.5 w-3.5" /></template>
                上一步
              </a-button>
              <a-button size="small" type="primary" @click="handleNextStep">
                {{ onboarding.currentIndex >= onboarding.totalSteps - 1 ? '完成引导' : '下一步' }}
                <template v-if="onboarding.currentIndex < onboarding.totalSteps - 1" #icon>
                  <ChevronRight class="h-3.5 w-3.5" />
                </template>
              </a-button>
            </div>
          </div>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>
