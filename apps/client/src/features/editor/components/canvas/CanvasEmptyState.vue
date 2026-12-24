<script setup lang="ts">
/**
 * 画布空状态引导组件：在尚未选择乐句或当前乐句尚无动机时提供新建/导入 MIDI/添加旋律或鼓组动机快捷入口。
 */
import { Drum, FileMusic, Music2, Plus } from 'lucide-vue-next';
import type { VoiceRole } from '@music-analysis/shared';

defineProps<{
  mode: 'no-phrase' | 'no-motifs';
  hasPhraseTree: boolean;
  voiceRole: VoiceRole;
  hideGrid?: boolean;
}>();

const emit = defineEmits<{
  requestImportMidi: [];
  requestCreatePhrase: [];
  addMotif: [role?: VoiceRole];
}>();
</script>

<template>
  <!-- 未选择乐句时的空状态 -->
  <div
    v-if="mode === 'no-phrase'"
    class="flex h-full min-h-[420px] flex-col items-center justify-center px-6 text-center text-muted-foreground"
  >
    <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-secondary/70 text-muted-foreground/80">
      <Music2 class="h-5 w-5" />
    </div>
    <p class="m-0 text-sm font-semibold text-foreground">
      {{ !hasPhraseTree ? '还没有乐句内容' : '请从左侧「乐段」选择一个乐句' }}
    </p>
    <p class="mb-4 mt-1.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
      {{
        !hasPhraseTree
          ? '可直接导入 DAW 导出的 MIDI 生成音形图，或手动新建空白乐句'
          : '点击左侧任意乐句查看旋律走向，也可以直接新建或导入 MIDI'
      }}
    </p>
    <div v-if="!hideGrid" class="flex flex-wrap items-center justify-center gap-2">
      <a-button size="small" type="primary" @click="emit('requestImportMidi')">
        <template #icon><FileMusic class="h-3.5 w-3.5" /></template>
        导入 MIDI
      </a-button>
      <a-button size="small" @click="emit('requestCreatePhrase')">
        <template #icon><Plus class="h-3.5 w-3.5" /></template>
        新建乐句
      </a-button>
    </div>
  </div>

  <!-- 当前乐句无动机时的空状态 -->
  <div
    v-else
    class="flex h-full min-h-[420px] flex-col items-center justify-center px-6 text-center text-muted-foreground"
  >
    <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-secondary/70 text-muted-foreground/80">
      <Music2 class="h-5 w-5" />
    </div>
    <p class="m-0 text-sm font-semibold text-foreground">
      {{ voiceRole === 'drums' ? '当前鼓组乐句还没有节奏动机' : '当前乐句还没有动机' }}
    </p>
    <p class="mb-4 mt-1.5 text-xs text-muted-foreground">
      {{
        voiceRole === 'drums'
          ? '添加一个鼓组动机开始编排「咚 / 哒 / 次 / 哐 / 通」，或直接导入鼓轨 MIDI'
          : '添加旋律或鼓组动机开始编排音符，或直接从「导入导出」导入 MIDI'
      }}
    </p>
    <div v-if="!hideGrid" class="flex flex-wrap items-center justify-center gap-2">
      <a-button
        v-if="voiceRole === 'drums'"
        size="small"
        type="primary"
        @click="emit('addMotif', 'drums')"
      >
        <template #icon><Drum class="h-3.5 w-3.5" /></template>
        添加鼓组动机
      </a-button>
      <template v-else>
        <a-button size="small" type="primary" @click="emit('addMotif', 'melody')">
          <template #icon><Plus class="h-3.5 w-3.5" /></template>
          添加旋律动机
        </a-button>
        <a-button size="small" @click="emit('addMotif', 'drums')">
          <template #icon><Drum class="h-3.5 w-3.5" /></template>
          添加鼓组动机
        </a-button>
      </template>
      <a-button size="small" @click="emit('requestImportMidi')">
        <template #icon><FileMusic class="h-3.5 w-3.5" /></template>
        导入 MIDI
      </a-button>
    </div>
  </div>
</template>
