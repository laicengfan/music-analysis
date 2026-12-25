<script setup lang="ts">
/**
 * 舞台极简播控条组件（用于全屏禅模式与录屏态）：提供播放控制、进度显示、实时录制计时与退出全屏按钮。
 */
import { ref } from 'vue';
import {
  ChevronDown,
  CircleDot,
  Minimize2,
  Play,
  SkipBack,
  Square,
  Video,
} from 'lucide-vue-next';
import { useEditorStore } from '../stores/editorStore';
import TransportCapsule from './TransportCapsule.vue';
import EditorSettingsPopover from './EditorSettingsPopover.vue';
import VoiceOverlayButton from './VoiceOverlayButton.vue';
import VoiceOverlayBar from './VoiceOverlayBar.vue';

interface Props {
  activePhraseTitle: string;
  isRecording: boolean;
  formattedTime: string;
}

defineProps<Props>();

const emit = defineEmits<{
  startRecord: [mode: 'beginning' | 'selection'];
  stopRecord: [];
  requestClose: [];
}>();

const store = useEditorStore();
const recordModeMenuOpen = ref(false);

function triggerRecord(mode: 'beginning' | 'selection') {
  recordModeMenuOpen.value = false;
  emit('startRecord', mode);
}
</script>

<template>
  <header class="shrink-0 border-b border-border/70 bg-card/95">
    <div class="grid h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4">
      <!-- 左侧：项目名称 + 等宽元信息胶囊 + 乐句徽标 -->
      <div class="flex w-full min-w-0 items-center gap-2.5 overflow-hidden">
        <span
          class="block min-w-0 max-w-[150px] xl:max-w-[200px] 2xl:max-w-[240px] truncate text-sm font-semibold text-foreground"
          :title="store.project?.name || ''"
        >
          {{ store.project?.name }}
        </span>
        <span
          v-if="store.project"
          class="inline-flex h-7 shrink-0 items-center gap-2 rounded-full bg-secondary/60 px-3 font-mono text-[11px] font-medium tabular-nums text-muted-foreground select-none shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
        >
          <span>{{ store.project.bpm }} BPM</span>
          <span class="h-3 w-px shrink-0 bg-border/70" aria-hidden="true" />
          <span>{{ store.project.time_signature }}</span>
          <span class="h-3 w-px shrink-0 bg-border/70" aria-hidden="true" />
          <span>1={{ store.project.key_signature || 'C' }}</span>
        </span>
        <span
          v-if="activePhraseTitle"
          class="hidden max-w-[180px] truncate rounded-full bg-secondary/45 px-2.5 py-1 text-[11px] text-muted-foreground lg:inline-flex"
          :title="activePhraseTitle"
        >
          {{ activePhraseTitle }}
        </span>
      </div>

      <!-- 中央：共享轻平精确播控胶囊 -->
      <TransportCapsule :disabled="isRecording" />

      <!-- 右侧：录屏状态/操作 + 舞台控制项 + 退出 -->
      <div class="flex shrink-0 items-center justify-self-end gap-1.5">
        <div
          v-if="isRecording"
          class="mr-1 inline-flex h-6 items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-2.5 font-mono text-[11px] font-semibold tabular-nums text-red-400"
        >
          <CircleDot class="h-3 w-3 animate-pulse" />
          <span>REC {{ formattedTime }}</span>
        </div>

        <div
          :class="[
            'flex items-center gap-1.5 transition-opacity duration-200',
            isRecording ? 'pointer-events-none opacity-40' : '',
          ]"
        >
          <EditorSettingsPopover :disabled="isRecording" />
          <VoiceOverlayButton :disabled="isRecording" />
        </div>

        <div class="mx-0.5 h-4 w-px bg-border" />

        <div v-if="!isRecording" class="inline-flex items-center">
          <a-tooltip title="从头开始录制整段乐句并导出（自动预留首尾剪辑缓冲）">
            <a-button
              size="small"
              type="primary"
              ghost
              :class="store.primaryNoteId ? '!rounded-r-none' : ''"
              @click="triggerRecord('beginning')"
            >
              <template #icon><Video class="h-3.5 w-3.5" /></template>
              录制并导出
            </a-button>
          </a-tooltip>
          <a-popover
            v-if="store.primaryNoteId"
            v-model:open="recordModeMenuOpen"
            trigger="click"
            placement="bottomRight"
            :overlay-inner-style="{ padding: '4px' }"
          >
            <template #content>
              <div class="w-44 space-y-0.5 text-xs">
                <button
                  type="button"
                  class="flex h-8 w-full cursor-pointer items-center gap-2 rounded border-0 bg-transparent px-2 text-left text-foreground transition-colors hover:bg-accent"
                  @click="triggerRecord('beginning')"
                >
                  <SkipBack class="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>从头录制（默认）</span>
                </button>
                <button
                  type="button"
                  class="flex h-8 w-full cursor-pointer items-center gap-2 rounded border-0 bg-transparent px-2 text-left text-foreground transition-colors hover:bg-accent"
                  @click="triggerRecord('selection')"
                >
                  <Play class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span>从选中音符开始录</span>
                </button>
              </div>
            </template>
            <a-tooltip title="选择录制起点">
              <a-button
                size="small"
                type="primary"
                ghost
                aria-label="选择录制起点"
                class="!-ml-px !rounded-l-none !px-1.5"
                @mousedown.prevent
              >
                <ChevronDown class="h-3.5 w-3.5" />
              </a-button>
            </a-tooltip>
          </a-popover>
        </div>
        <a-button
          v-else
          size="small"
          type="primary"
          danger
          @click="emit('stopRecord')"
        >
          <template #icon><Square class="h-3.5 w-3.5" /></template>
          停止并导出
        </a-button>

        <a-tooltip title="退出全屏 (Esc)">
          <a-button size="small" @click="emit('requestClose')">
            <template #icon><Minimize2 class="h-3.5 w-3.5" /></template>
            退出
          </a-button>
        </a-tooltip>
      </div>
    </div>

    <VoiceOverlayBar embedded :disabled="isRecording" class="px-4" />
  </header>
</template>
