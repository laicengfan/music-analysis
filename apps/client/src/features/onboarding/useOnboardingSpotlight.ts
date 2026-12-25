/**
 * 新手引导聚光灯定位 Composable：
 * 按当前步骤与编辑器状态动态解析主/次高亮选择器，测算呼吸框与徽标自适应位置，
 * 仅在聚光灯实际展示时按需挂载 resize/scroll 监听以消除播放滚动开销。
 */
import { computed, nextTick, onUnmounted, ref, watch, type ComputedRef } from 'vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { useOnboardingStore } from '@/stores/onboardingStore';
import { useEditorStore } from '@/features/editor/stores/editorStore';

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface UseOnboardingSpotlightOptions {
  route: RouteLocationNormalizedLoaded;
  shouldShowSpotlight: ComputedRef<boolean>;
  onBeforeAttach?: () => void;
}

function toRect(el: Element | null, padding = 4): SpotlightRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const top = Math.max(4, r.top - padding);
  const left = Math.max(4, r.left - padding);
  const right = Math.min(vw - 4, r.right + padding);
  const bottom = Math.min(vh - 4, r.bottom + padding);
  if (right <= left || bottom <= top) return null;
  return {
    top,
    left,
    width: right - left,
    height: bottom - top,
  };
}

export function useOnboardingSpotlight(opts: UseOnboardingSpotlightOptions) {
  const { route, shouldShowSpotlight, onBeforeAttach } = opts;
  const onboarding = useOnboardingStore();
  const editorStore = useEditorStore();

  const primaryRect = ref<SpotlightRect | null>(null);
  const secondaryRects = ref<SpotlightRect[]>([]);

  let rafId: number | null = null;
  let remeasureTimer: number | null = null;
  let viewportListenersAttached = false;

  /** 运行时动态主聚光灯选择器（根据实际界面状态精确指路） */
  const resolvedTargetSelector = computed<string>(() => {
    const step = onboarding.currentStep;
    if (step.id === 'voice-overlay' && route.name === 'detail') {
      if (editorStore.showOverlayBar) {
        return '[data-onboarding="overlay-add-btn"]';
      }
    }
    if (step.id === 'create-phrase' && route.name === 'detail' && !editorStore.isEditing) {
      return '[data-onboarding="edit-btn"]';
    }
    if (step.id === 'edit-and-save' && route.name === 'detail') {
      if (!editorStore.isEditing) return '[data-onboarding="edit-btn"]';
      if (editorStore.dirty) return '[data-onboarding="save-btn"]';
    }
    return step.targetSelector;
  });

  /** 运行时关联隐性入口的次高亮选择器 */
  const resolvedSecondarySelectors = computed<string[]>(() => {
    const step = onboarding.currentStep;
    if (step.id === 'voice-overlay' && route.name === 'detail') {
      if (editorStore.showOverlayBar) {
        return ['[data-onboarding="overlay-layout-btn"]'];
      }
      return [];
    }
    if (step.id === 'edit-and-save' && route.name === 'detail' && editorStore.dirty) {
      return ['[data-onboarding="edit-add-btns"]', '[data-onboarding="shortcuts-btn"]'];
    }
    return step.secondarySelectors ?? [];
  });

  /** 聚光灯「步骤 N」徽标自适应定位：靠近顶部翻到下方，靠近右边缘则右对齐 */
  const badgeStyle = computed<Record<string, string>>(() => {
    const rect = primaryRect.value;
    if (!rect) return {};
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const placeBelow = rect.top < 32;
    const alignRight = rect.left + 88 > vw;
    return {
      ...(placeBelow ? { top: 'calc(100% + 6px)' } : { bottom: 'calc(100% + 6px)' }),
      ...(alignRight ? { right: '0' } : { left: '0' }),
    };
  });

  function measureTargets() {
    if (!shouldShowSpotlight.value) {
      primaryRect.value = null;
      secondaryRects.value = [];
      return;
    }
    const primaryEl = document.querySelector(resolvedTargetSelector.value);
    primaryRect.value = toRect(primaryEl, 5);

    const secs: SpotlightRect[] = [];
    for (const sel of resolvedSecondarySelectors.value) {
      const el = document.querySelector(sel);
      const rect = toRect(el, 4);
      if (rect) secs.push(rect);
    }
    secondaryRects.value = secs;
  }

  function scheduleMeasure(withTransitionDelay = false) {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
    }
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      measureTargets();
    });
    if (withTransitionDelay) {
      if (remeasureTimer !== null) window.clearTimeout(remeasureTimer);
      remeasureTimer = window.setTimeout(() => {
        remeasureTimer = null;
        measureTargets();
      }, 280);
    }
  }

  function onViewportChange() {
    scheduleMeasure(false);
  }

  function attachViewportListeners() {
    if (viewportListenersAttached) return;
    viewportListenersAttached = true;
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
  }

  function detachViewportListeners() {
    if (!viewportListenersAttached) return;
    viewportListenersAttached = false;
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (remeasureTimer !== null) {
      window.clearTimeout(remeasureTimer);
      remeasureTimer = null;
    }
  }

  watch(
    () => [
      onboarding.active,
      onboarding.minimized,
      onboarding.finishedBanner,
      onboarding.currentIndex,
      onboarding.zenActive,
      editorStore.isEditing,
      editorStore.showOverlayBar,
      editorStore.dirty,
      editorStore.activePhraseId,
    ],
    () => {
      void nextTick(() => scheduleMeasure(true));
    },
    { immediate: true },
  );

  watch(
    shouldShowSpotlight,
    (visible) => {
      if (visible) {
        attachViewportListeners();
        onBeforeAttach?.();
        void nextTick(() => scheduleMeasure(true));
      } else {
        detachViewportListeners();
        primaryRect.value = null;
        secondaryRects.value = [];
      }
    },
    { immediate: true },
  );

  onUnmounted(() => {
    detachViewportListeners();
  });

  return {
    primaryRect,
    secondaryRects,
    badgeStyle,
    scheduleMeasure,
  };
}
