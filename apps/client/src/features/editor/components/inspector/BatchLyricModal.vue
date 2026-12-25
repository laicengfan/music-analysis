<script setup lang="ts">
/**
 * 批量填词弹窗组件：支持粘贴中/日/英混合歌词自动智能分词预览，并按选区起点/当前动机/整段乐句批量填入音符。
 */
import { computed, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { useEditorStore } from '../../stores/editorStore';
import { tokenizeLyrics } from '../../utils/lyrics';

export type LyricFillScope = 'fromSelection' | 'activeMotif' | 'wholePhrase';

const props = defineProps<{
  open: boolean;
  initialScope: LyricFillScope;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const store = useEditorStore();
const batchLyricText = ref('');
const batchLyricScope = ref<LyricFillScope>('fromSelection');
const batchLyricStripPunct = ref(true);

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    if (props.initialScope === 'fromSelection' && !store.primaryNoteId) {
      batchLyricScope.value = store.activeMotif ? 'activeMotif' : 'wholePhrase';
    } else if (props.initialScope === 'activeMotif' && !store.activeMotif) {
      batchLyricScope.value = 'wholePhrase';
    } else {
      batchLyricScope.value = props.initialScope;
    }
    batchLyricText.value = '';
  },
);

const scopeOptions = computed(() => [
  ...(store.primaryNoteId ? [{ label: '从选中音符起', value: 'fromSelection' }] : []),
  ...(store.activeMotif ? [{ label: '当前动机', value: 'activeMotif' }] : []),
  { label: '整段乐句', value: 'wholePhrase' },
]);

const parsedLyricTokens = computed(() =>
  tokenizeLyrics(batchLyricText.value, batchLyricStripPunct.value),
);

const targetCount = computed(() => {
  const scope = batchLyricScope.value;
  let count = 0;
  if (scope === 'fromSelection' && store.primaryNoteId) {
    let started = false;
    for (const m of store.motifs) {
      for (const n of m.notes) {
        if (n.id === store.primaryNoteId) started = true;
        if (started && !n.is_rest && !n.is_sustain) count++;
      }
    }
    return count;
  }
  if (scope === 'activeMotif' && store.activeMotif) {
    for (const n of store.activeMotif.notes) {
      if (!n.is_rest && !n.is_sustain) count++;
    }
    return count;
  }
  for (const m of store.motifs) {
    for (const n of m.notes) {
      if (!n.is_rest && !n.is_sustain) count++;
    }
  }
  return count;
});

function handleApply() {
  const tokens = parsedLyricTokens.value;
  if (tokens.length === 0) {
    message.warning('请先粘贴或输入歌词');
    return;
  }
  const filled = store.batchFillLyrics({
    tokens,
    scope: batchLyricScope.value,
    skipRestsAndSustains: true,
  });
  if (filled === 0) {
    message.warning('目标范围内没有可填词的有效音符');
    return;
  }
  emit('update:open', false);
  message.success(`已为 ${filled} 个音符填入歌词（按 Ctrl+Z 可一键撤销）`);
}

function handleClear() {
  const scope = batchLyricScope.value === 'activeMotif' ? 'activeMotif' : 'wholePhrase';
  const cleared = store.clearLyrics(scope);
  if (cleared === 0) {
    message.info('当前范围内没有已填歌词');
    return;
  }
  message.success(`已清空 ${cleared} 个音符的歌词`);
}
</script>

<template>
  <a-modal
    :open="open"
    title="批量粘贴歌词"
    :width="460"
    :footer="null"
    destroy-on-close
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-3.5 pt-1 text-xs">
      <div class="space-y-1.5">
        <div class="text-[11px] font-medium text-muted-foreground">填入范围</div>
        <a-segmented
          v-model:value="batchLyricScope"
          :options="scopeOptions"
          block
          size="small"
        />
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-medium text-muted-foreground">歌词文本</span>
          <span class="text-[11px] text-muted-foreground/80">自动跳过休止符与延音</span>
        </div>
        <a-textarea
          v-model:value="batchLyricText"
          :rows="4"
          placeholder="直接粘贴一整句或多行歌词，如：为什么要演奏春日影（英文多音节可用 - 拆分，如 to-ge-ther）"
        />
      </div>

      <div class="flex items-center justify-between rounded-md bg-secondary/45 px-2.5 py-2">
        <label class="flex cursor-pointer items-center gap-2 text-[12px] text-foreground">
          <a-switch v-model:checked="batchLyricStripPunct" size="small" />
          <span>自动忽略标点符号</span>
        </label>
        <span
          :class="[
            'font-mono text-[11px]',
            parsedLyricTokens.length > targetCount
              ? 'font-semibold text-amber-500'
              : 'text-muted-foreground',
          ]"
        >
          已解析 {{ parsedLyricTokens.length }} 字 / 目标 {{ targetCount }} 音
        </span>
      </div>

      <!-- 实时分词解析预览 -->
      <div
        v-if="parsedLyricTokens.length > 0"
        class="max-h-24 overflow-y-auto rounded-md border border-border/70 bg-background/60 p-2"
      >
        <div class="flex flex-wrap gap-1">
          <span
            v-for="(tok, tIdx) in parsedLyricTokens"
            :key="`tok-${tIdx}`"
            :class="[
              'inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium',
              tIdx < targetCount
                ? 'bg-primary/15 text-primary'
                : 'bg-amber-500/15 text-amber-500 line-through opacity-75',
            ]"
          >
            {{ tok }}
          </span>
        </div>
        <p
          v-if="parsedLyricTokens.length > targetCount"
          class="mb-0 mt-1.5 text-[10.5px] text-amber-500"
        >
          超出当前范围的 {{ parsedLyricTokens.length - targetCount }} 个字将自动忽略
        </p>
      </div>

      <div class="flex items-center justify-between border-t border-border/60 pt-3">
        <a-popconfirm
          title="确认清空歌词"
          :description="batchLyricScope === 'activeMotif' ? '确定清空当前动机的所有歌词？' : '确定清空当前整段乐句的所有歌词？'"
          ok-text="清空"
          cancel-text="取消"
          ok-type="danger"
          @confirm="handleClear"
        >
          <a-button size="small" type="link" danger class="!px-0">
            清空{{ batchLyricScope === 'activeMotif' ? '动机' : '整句' }}歌词
          </a-button>
        </a-popconfirm>
        <div class="flex items-center gap-2">
          <a-button size="small" @click="emit('update:open', false)">取消</a-button>
          <a-button
            size="small"
            type="primary"
            :disabled="parsedLyricTokens.length === 0 || targetCount === 0"
            @click="handleApply"
          >
            一键填入（{{ Math.min(parsedLyricTokens.length, targetCount) }} 音）
          </a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>
