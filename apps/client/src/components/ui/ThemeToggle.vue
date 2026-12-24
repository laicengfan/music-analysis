<script setup lang="ts">
/**
 * 明暗主题切换按钮组件：持久化存储用户主题偏好到 localStorage (ma_v2_theme) 并联动 html.dark 类名。
 */
import { useDark, useToggle } from '@vueuse/core';
import { Moon, Sun } from 'lucide-vue-next';

const isDark = useDark({
  selector: 'html',
  attribute: 'class',
  valueDark: 'dark',
  valueLight: '',
  storageKey: 'ma_v2_theme',
});
const toggleTheme = useToggle(isDark);
</script>

<template>
  <a-tooltip :title="isDark ? '切换为白天模式' : '切换为黑夜模式'">
    <a-button shape="default" class="inline-flex items-center justify-center px-2" @click="toggleTheme()">
      <template #icon>
        <Sun v-if="isDark" class="h-4 w-4 text-amber-400" />
        <Moon v-else class="h-4 w-4 text-slate-700" />
      </template>
    </a-button>
  </a-tooltip>
</template>
