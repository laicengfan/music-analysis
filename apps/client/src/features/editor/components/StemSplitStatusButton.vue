<script setup lang="ts">
/**
 * 顶部导航栏全局 AI 音轨拆分任务状态胶囊按钮：实时渲染环形进度条、完成/失败角标并点击唤回弹窗。
 */
import { computed } from 'vue';
import { AlertCircle, AudioLines, CheckCircle2 } from 'lucide-vue-next';
import { useStemSplitStore } from '@/stores/stemSplitStore';

const props = withDefaults(
  defineProps<{
    projectId?: string | null;
    disabled?: boolean;
    onlyWhenActive?: boolean;
    block?: boolean;
    tooltipPlacement?: 'top' | 'bottomRight';
  }>(),
  {
    projectId: null,
    disabled: false,
    onlyWhenActive: false,
    block: false,
    tooltipPlacement: 'bottomRight',
  },
);

const stemStore = useStemSplitStore();

const visible = computed(() =>
  props.onlyWhenActive ? stemStore.hasVisibleGlobalTask : true,
);

// SVG 环形进度条几何周长（r = 5.5 -> 周长 ≈ 34.56）
const RING_R = 5.5;
const RING_C = 2 * Math.PI * RING_R;
const ringOffset = computed(() => {
  const pct = Math.max(4, Math.min(100, stemStore.activePercent));
  return RING_C * (1 - pct / 100);
});

const tooltipText = computed(() => {
  if (stemStore.pillState === 'running') {
    const name = stemStore.job?.originalName ? `${stemStore.job.originalName} · ` : '';
    return `${name}${stemStore.activeStatusMessage}（点击查看）`;
  }
  if (stemStore.pillState === 'completed') {
    return `${stemStore.activeStatusMessage}（点击下载 MP3）`;
  }
  if (stemStore.pillState === 'failed') {
    return `${stemStore.activeStatusMessage}（点击查看详情）`;
  }
  return '上传音频拆分为 MP3 音轨与主唱/和声';
});

const buttonLabel = computed(() => {
  if (stemStore.pillState === 'running') {
    return `${stemStore.activePhaseLabel} ${stemStore.activePercent}%`;
  }
  if (stemStore.pillState === 'completed') {
    return '音轨就绪';
  }
  if (stemStore.pillState === 'failed') {
    return '拆分失败';
  }
  return '音轨拆分';
});
</script>

<template>
  <a-tooltip v-if="visible" :title="tooltipText" :placement="tooltipPlacement">
    <a-button
      size="small"
      :block="block"
      :disabled="disabled && !stemStore.hasVisibleGlobalTask"
      :class="[
        'transition-colors',
        block ? '!inline-flex !items-center !justify-center' : '',
        stemStore.pillState === 'running'
          ? '!border-primary/50 !bg-primary/10 !text-primary'
          : stemStore.pillState === 'completed'
            ? '!border-emerald-500/50 !bg-emerald-500/10 !text-emerald-600 dark:!text-emerald-400'
            : stemStore.pillState === 'failed'
              ? '!border-rose-500/50 !bg-rose-500/10 !text-rose-600 dark:!text-rose-400'
              : '',
      ]"
      @click="stemStore.openModal(projectId)"
    >
      <template #icon>
        <!-- 类 Apple Final Cut / Chrome 风格的实时 SVG 环形进度环 -->
        <svg
          v-if="stemStore.pillState === 'running'"
          viewBox="0 0 16 16"
          class="inline h-3.5 w-3.5 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            :r="RING_R"
            fill="none"
            stroke="currentColor"
            stroke-opacity="0.22"
            stroke-width="2"
          />
          <circle
            cx="8"
            cy="8"
            :r="RING_R"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            :stroke-dasharray="RING_C"
            :stroke-dashoffset="ringOffset"
            class="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <CheckCircle2
          v-else-if="stemStore.pillState === 'completed'"
          class="inline h-3.5 w-3.5"
        />
        <AlertCircle
          v-else-if="stemStore.pillState === 'failed'"
          class="inline h-3.5 w-3.5"
        />
        <AudioLines v-else class="inline h-3.5 w-3.5" />
      </template>
      <span
        v-if="stemStore.pillState === 'running'"
        class="inline-flex items-center gap-1 whitespace-nowrap"
      >
        <span>{{ stemStore.activePhaseLabel }}</span>
        <span class="inline-grid justify-items-end font-mono text-[12px] tabular-nums">
          <span class="invisible col-start-1 row-start-1 select-none" aria-hidden="true">99%</span>
          <span class="col-start-1 row-start-1">{{ stemStore.activePercent }}%</span>
        </span>
      </span>
      <span v-else>{{ buttonLabel }}</span>
    </a-button>
  </a-tooltip>
</template>
