/**
 * 新手引导自动感应推进 Composable：
 * 监听路由切换、播放、显示设置变更、声部叠加、进入编辑与新建乐句等真实操作，
 * 自动标记对应步骤完成并平滑推进，同时生成贴合当前状态的动态提示语。
 */
import { computed, watch } from 'vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import type { PhraseNode } from '@music-analysis/shared';
import { useOnboardingStore } from '@/stores/onboardingStore';
import { useEditorStore } from '@/features/editor/stores/editorStore';

function countPhraseNodes(nodes: PhraseNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1;
    if (node.children?.length) {
      total += countPhraseNodes(node.children);
    }
  }
  return total;
}

export function useOnboardingAutoAdvance(
  route: RouteLocationNormalizedLoaded,
  onRouteSettled: () => void,
) {
  const onboarding = useOnboardingStore();
  const editorStore = useEditorStore();

  let displaySettingsSnapshot = '';
  let phraseNodeCountSnapshot = 0;

  function getDisplaySettingsSignature(): string {
    return [
      editorStore.playEffect,
      editorStore.showContour,
      editorStore.showIntervals,
      editorStore.showAnnotations,
      editorStore.minimalMode,
      editorStore.canvasZoom,
      editorStore.notationMode,
      editorStore.keySignature,
      editorStore.canvasBg,
    ].join('|');
  }

  function captureStepBaseline() {
    if (onboarding.currentStep.id === 'display-settings') {
      displaySettingsSnapshot = getDisplaySettingsSignature();
    }
    if (onboarding.currentStep.id === 'create-phrase') {
      phraseNodeCountSnapshot = countPhraseNodes(editorStore.phraseTree);
    }
  }

  /** 运行时动态提示（用户跳过进入编辑态时给出柔和引导） */
  const resolvedActionHint = computed(() => {
    const step = onboarding.currentStep;
    if (step.id === 'create-phrase' && !editorStore.isEditing && route.name === 'detail') {
      return '先点右上角「编辑」，左侧就会出现「+ 新建乐句」';
    }
    if (step.id === 'edit-and-save' && !editorStore.isEditing && route.name === 'detail') {
      return '先点右上角「编辑」，再添加或修改音符并保存';
    }
    if (step.id === 'edit-and-save' && editorStore.dirty && route.name === 'detail') {
      return '有改动还没保存，点亮着小黄点的「保存」按钮就完成了';
    }
    if (step.id === 'voice-overlay' && editorStore.showOverlayBar && route.name === 'detail') {
      return '点右侧「+」勾选声部，最右侧小齿轮可切叠在一起看或上下分轨';
    }
    return step.actionHint;
  });

  // 路由切换：首次拉起开场 & 第 1 步（选曲进入分析界面）自动完成
  watch(
    () => route.name,
    (name) => {
      const routeName = String(name || '');
      if (
        onboarding.active &&
        !onboarding.finishedBanner &&
        routeName === 'detail' &&
        onboarding.currentStep.id === 'pick-project'
      ) {
        onboarding.markStepCompleted('pick-project', true);
      }
      onRouteSettled();
    },
    { immediate: true },
  );

  // 仅在步骤或当前乐句切换时刷新自动感应基线
  watch(
    () => [onboarding.active, onboarding.currentIndex, editorStore.activePhraseId],
    () => {
      captureStepBaseline();
    },
    { immediate: true },
  );

  watch(
    () => editorStore.isPlaying,
    (playing) => {
      if (
        playing &&
        onboarding.active &&
        !onboarding.finishedBanner &&
        route.name === 'detail' &&
        onboarding.currentStep.id === 'play-transport'
      ) {
        onboarding.markStepCompleted('play-transport', true);
      }
    },
  );

  watch(
    getDisplaySettingsSignature,
    (sig) => {
      if (
        onboarding.active &&
        !onboarding.finishedBanner &&
        route.name === 'detail' &&
        onboarding.currentStep.id === 'display-settings' &&
        displaySettingsSnapshot &&
        sig !== displaySettingsSnapshot
      ) {
        displaySettingsSnapshot = sig;
        onboarding.markStepCompleted('display-settings', true);
      }
    },
  );

  watch(
    () => editorStore.overlayTracks.length,
    (len) => {
      if (
        len > 0 &&
        onboarding.active &&
        !onboarding.finishedBanner &&
        route.name === 'detail' &&
        onboarding.currentStep.id === 'voice-overlay'
      ) {
        onboarding.markStepCompleted('voice-overlay', true);
      }
    },
  );

  watch(
    () => editorStore.isEditing,
    (editing) => {
      if (
        editing &&
        onboarding.active &&
        !onboarding.finishedBanner &&
        route.name === 'detail' &&
        onboarding.currentStep.id === 'enter-edit'
      ) {
        onboarding.markStepCompleted('enter-edit', true);
      }
    },
  );

  watch(
    () => countPhraseNodes(editorStore.phraseTree),
    (count) => {
      if (
        onboarding.active &&
        !onboarding.finishedBanner &&
        route.name === 'detail' &&
        onboarding.currentStep.id === 'create-phrase' &&
        count > phraseNodeCountSnapshot
      ) {
        phraseNodeCountSnapshot = count;
        onboarding.markStepCompleted('create-phrase', true);
      }
    },
  );

  return {
    resolvedActionHint,
    captureStepBaseline,
  };
}
