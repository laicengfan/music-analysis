<script setup lang="ts">
/**
 * 声部叠加对比条折叠开关按钮：基于 phraseTree 叶子节点数判断是否可叠加并显示当前已叠加轨数角标。
 */
import { computed } from 'vue';
import { ChevronDown, Layers } from 'lucide-vue-next';
import type { PhraseNode } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const store = useEditorStore();

const leafPhraseCount = computed(() => {
  let count = 0;
  const walk = (nodes: PhraseNode[]) => {
    for (const n of nodes) {
      if (!n.is_category) count += 1;
      if (n.children?.length) walk(n.children);
    }
  };
  walk(store.phraseTree);
  return count;
});

const canOpenOverlay = computed(() => leafPhraseCount.value >= 2);
const isButtonDisabled = computed(() => props.disabled || !canOpenOverlay.value);
const tooltipTitle = computed(() =>
  !canOpenOverlay.value ? '需要至少 2 段乐句才能叠加对比' : '',
);
</script>

<template>
  <a-tooltip :title="tooltipTitle || undefined" placement="bottomRight">
    <span class="inline-flex" data-onboarding="overlay-btn">
      <a-button
        size="small"
        :disabled="isButtonDisabled"
        :type="store.showOverlayBar || store.overlayTracks.length > 0 ? 'primary' : 'default'"
        :ghost="store.showOverlayBar || store.overlayTracks.length > 0"
        @click="store.showOverlayBar = !store.showOverlayBar"
      >
        <template #icon><Layers class="h-3.5 w-3.5" /></template>
        声部叠加{{ store.overlayTracks.length > 0 ? ` (${store.overlayTracks.length})` : '' }}
        <ChevronDown
          :class="[
            'h-3 w-3 shrink-0 transition-transform duration-150',
            store.showOverlayBar ? 'rotate-180' : 'opacity-65',
          ]"
        />
      </a-button>
    </span>
  </a-tooltip>
</template>
