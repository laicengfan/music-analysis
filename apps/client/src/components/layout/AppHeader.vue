<script setup lang="ts">
/**
 * 全局顶部导航栏组件：承载品牌标识、曲目库返回入口、全局后台 AI 分轨任务状态胶囊与明暗主题切换器。
 */
import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDebounceFn } from '@vueuse/core';
import { Music2, Search } from 'lucide-vue-next';
import { useProjectStore } from '@/stores/project';
import ThemeToggle from '@/components/ui/ThemeToggle.vue';
import StemSplitStatusButton from '@/features/editor/components/StemSplitStatusButton.vue';

const route = useRoute();
const router = useRouter();
const projectStore = useProjectStore();

const searchText = ref(projectStore.keyword);

const debouncedSearch = useDebounceFn((value: string) => {
  if (route.name !== 'projects') {
    router.push({ name: 'projects' });
  }
  projectStore.setKeyword(value);
}, 280);

watch(searchText, (val) => {
  debouncedSearch(val);
});
</script>

<template>
  <header
    class="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-md"
  >
    <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
      <button
        type="button"
        class="flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left transition-opacity hover:opacity-85"
        @click="router.push({ name: 'projects' })"
      >
        <div class="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
          <Music2 class="h-5 w-5" />
        </div>
        <div>
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold tracking-tight text-foreground">旋律分析</span>
            <a-tag color="blue" class="m-0 text-[10px] leading-4">Studio</a-tag>
          </div>
          <p class="m-0 text-xs text-muted-foreground">曲式结构 · 动机拆解 · 旋律轮廓</p>
        </div>
      </button>

      <div class="flex items-center gap-3">
        <StemSplitStatusButton only-when-active />
        <a-input
          v-model:value="searchText"
          allow-clear
          placeholder="搜索曲目名称或作者..."
          class="w-72"
        >
          <template #prefix>
            <Search class="h-4 w-4 text-muted-foreground" />
          </template>
        </a-input>

        <ThemeToggle />
      </div>
    </div>
  </header>
</template>
