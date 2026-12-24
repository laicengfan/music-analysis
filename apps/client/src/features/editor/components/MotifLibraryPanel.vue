<script setup lang="ts">
/**
 * 编辑态左侧「本曲动机库」面板：展示懒加载的跨乐句全部动机列表，支持一键复用插入当前乐句。
 */
import { CopyPlus, Layers } from 'lucide-vue-next';
import { useEditorStore } from '../stores/editorStore';

const store = useEditorStore();
</script>

<template>
  <div class="flex flex-col border-t border-border">
    <div class="flex items-center justify-between px-4 py-2.5">
      <span class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Layers class="h-3.5 w-3.5" />
        跨乐句动机库
      </span>
      <span class="text-[11px] text-muted-foreground">{{ store.motifLibrary.length }}</span>
    </div>

    <div class="max-h-60 space-y-1.5 overflow-y-auto px-2 pb-3">
      <div
        v-if="store.motifLibraryLoading && store.motifLibrary.length === 0"
        class="flex items-center justify-center gap-2 px-2 py-4 text-xs text-muted-foreground"
      >
        <a-spin size="small" />
        <span>加载动机库...</span>
      </div>
      <p v-else-if="store.motifLibrary.length === 0" class="px-2 py-4 text-center text-xs text-muted-foreground">
        保存乐句后，动机将自动收录于此供跨段复用
      </p>

      <div
        v-for="item in store.motifLibrary"
        :key="`${item.phraseId}-${item.motif.id}`"
        class="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/30 px-2.5 py-2"
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-full"
              :style="{ backgroundColor: item.motif.group_color || '#3b82f6' }"
            />
            <span class="truncate text-xs font-medium text-foreground">{{ item.motif.name || '未命名动机' }}</span>
          </div>
          <p class="mb-0 mt-0.5 truncate text-[11px] text-muted-foreground">
            来自：{{ item.phraseTitle }}（{{ item.motif.notes.length }} 音）
          </p>
        </div>

        <a-tooltip title="复用到当前乐句">
          <a-button
            type="text"
            size="small"
            :disabled="!store.activePhraseId"
            @click="store.importMotifFromLibrary(item.motif)"
          >
            <template #icon>
              <CopyPlus class="inline h-3.5 w-3.5 text-primary" />
            </template>
          </a-button>
        </a-tooltip>
      </div>
    </div>
  </div>
</template>
