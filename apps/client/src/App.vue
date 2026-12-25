<script setup lang="ts">
/**
 * 根应用壳组件：提供 Ant Design Vue 全局明暗主题算法配置、路由视图容器与按需异步挂载的全局音轨拆分弹窗。
 */
import { computed, defineAsyncComponent, onMounted } from 'vue';
import { useDark } from '@vueuse/core';
import { theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import { useStemSplitStore } from '@/stores/stemSplitStore';
import { useOnboardingStore } from '@/stores/onboardingStore';

const StemSplitModal = defineAsyncComponent(
  () => import('@/features/editor/components/StemSplitModal.vue'),
);
const OnboardingGuide = defineAsyncComponent(
  () => import('@/features/onboarding/OnboardingGuide.vue'),
);
const LiveDemoShowcase = defineAsyncComponent(
  () => import('@/features/onboarding/LiveDemoShowcase.vue'),
);
const stemSplitStore = useStemSplitStore();
const onboardingStore = useOnboardingStore();

onMounted(() => {
  onboardingStore.initForRoute();
});

const isDark = useDark({
  selector: 'html',
  attribute: 'class',
  valueDark: 'dark',
  valueLight: '',
  storageKey: 'ma_v2_theme',
});

const themeConfig = computed(() => ({
  algorithm: isDark.value ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    colorPrimary: '#3b82f6',
    borderRadius: 6,
    fontSize: 13,
    fontSizeSM: 12,
    controlHeight: 30,
    controlHeightSM: 26,
  },
}));
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="themeConfig">
    <div class="min-h-screen bg-background text-foreground">
      <RouterView />
      <StemSplitModal v-if="stemSplitStore.modalOpen || stemSplitStore.job" />
      <OnboardingGuide v-if="onboardingStore.active || onboardingStore.finishedBanner" />
      <LiveDemoShowcase
        v-if="
          onboardingStore.introOpen ||
          onboardingStore.showcaseActive ||
          onboardingStore.showcaseFinished
        "
      />
    </div>
  </a-config-provider>
</template>
