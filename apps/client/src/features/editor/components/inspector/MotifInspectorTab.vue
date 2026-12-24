<script setup lang="ts">
/**
 * 检查器「动机」属性页组件：
 * 承载动机命名/分组/讲解气泡编辑、四大乐理变换（移调/倒影/逆行/缩放）与幽灵轮廓开关、
 * 跨乐句复制动机、复制/合并动机、批量填词弹窗入口与动机级外观设置。
 */
import { computed, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Copy,
  CopyPlus,
  FlipHorizontal,
  FlipVertical,
  MoveVertical,
  Trash2,
  Type,
  Wand2,
} from 'lucide-vue-next';
import {
  DEFAULT_DRUM_BASE_COLOR,
  DRUM_PART_META,
  DRUM_TONAL_ORDER,
  deriveDrumPartColor,
  type PhraseNode,
} from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import type { ProjectImageAsset } from '../../api/editorApi';
import NoteAppearanceCard from '../NoteAppearanceCard.vue';

defineProps<{
  colorPresets: Array<{ label: string; color: string }>;
}>();

const emit = defineEmits<{
  openBatchLyric: [];
  imageFileSelected: [event: Event];
  deleteImage: [asset: ProjectImageAsset];
}>();

const store = useEditorStore();
const activeMotif = computed(() => store.activeMotif);
const isDrumMotifSelected = computed(
  () =>
    store.voiceRole === 'drums' ||
    Boolean(activeMotif.value?.notes.some((n) => Boolean(n.drum_part))),
);
const motifDrumTonalPreviewItems = computed(() => {
  const base = activeMotif.value?.group_color || DEFAULT_DRUM_BASE_COLOR;
  return DRUM_TONAL_ORDER.map((part) => ({
    part,
    label: DRUM_PART_META[part].label,
    name: DRUM_PART_META[part].name,
    color: deriveDrumPartColor(base, part),
  }));
});

const motifImageInputRef = ref<HTMLInputElement | null>(null);
const motifNameDraft = ref('');
const motifGroupDraft = ref('');
const motifAnnotationDraft = ref('');

watch(
  () => [
    activeMotif.value?.id,
    activeMotif.value?.name,
    activeMotif.value?.group_name,
    activeMotif.value?.annotation,
  ] as const,
  ([, name, groupName, annotation]) => {
    motifNameDraft.value = name ?? '';
    motifGroupDraft.value = groupName ?? '';
    motifAnnotationDraft.value = annotation ?? '';
  },
  { immediate: true },
);

function commitMotifField(field: 'name' | 'group_name' | 'annotation') {
  if (!activeMotif.value) return;
  const nextVal =
    field === 'name'
      ? motifNameDraft.value
      : field === 'group_name'
        ? motifGroupDraft.value
        : motifAnnotationDraft.value;
  if ((activeMotif.value[field] ?? '') !== nextVal) {
    activeMotif.value[field] = nextVal;
  }
}

const selectedCopyMotifId = ref<string | undefined>(undefined);
const selectedCopyPhraseId = ref<string | undefined>(undefined);

const otherPhrases = computed(() => {
  const leaves: Array<{ id: string; title: string }> = [];
  const walk = (nodes: PhraseNode[]) => {
    for (const n of nodes) {
      if (!n.is_category && n.id !== store.activePhraseId) {
        leaves.push({ id: n.id, title: n.title });
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(store.phraseTree);
  return leaves;
});

function handleDuplicateMotif() {
  const targetId = selectedCopyMotifId.value || activeMotif.value?.id;
  if (!targetId) return;
  store.duplicateMotif(targetId, activeMotif.value?.id);
}

function handleInsertMotifNotes(position: 'before' | 'after') {
  const sourceId = selectedCopyMotifId.value || activeMotif.value?.id;
  const targetMotif = activeMotif.value;
  if (!sourceId || !targetMotif) return;
  const anchorNoteId =
    store.selectedContext?.motif.id === targetMotif.id
      ? store.selectedContext.note.id
      : undefined;
  const count = store.appendMotifNotes(sourceId, targetMotif.id, anchorNoteId, position);
  if (count > 0) {
    message.success(
      `已${position === 'before' ? '在前面插入' : '在后面追加'} ${count} 个音符到「${targetMotif.name || '当前动机'}」`,
    );
  }
}

async function handleCopyPhrase() {
  if (!selectedCopyPhraseId.value) return;
  await store.copyMotifsFromPhrase(selectedCopyPhraseId.value);
}
</script>

<template>
  <div class="space-y-3.5">
    <!-- 当前选中动机配置 -->
    <template v-if="activeMotif">
      <!-- 卡片 1：动机名称与标签 -->
      <section class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
        <div class="flex items-center justify-between">
          <span class="text-sm font-semibold text-foreground">{{ activeMotif.name || '未命名动机' }}</span>
          <div class="flex items-center gap-1">
            <a-tooltip title="批量粘贴整句歌词并自动逐字填入音符" placement="top">
              <a-button
                type="text"
                size="small"
                class="!px-1.5 text-[11px] text-primary"
                @click="emit('openBatchLyric')"
              >
                <template #icon><Type class="h-3 w-3" /></template>
                批量填词
              </a-button>
            </a-tooltip>
            <a-tooltip title="删除当前动机" placement="left">
              <a-popconfirm
                title="确认删除动机"
                :description="`确定删除「${activeMotif.name || '未命名动机'}」及全部 ${activeMotif.notes.length} 个音符？`"
                ok-text="删除"
                cancel-text="取消"
                ok-type="danger"
                @confirm="store.deleteMotif(activeMotif.id)"
              >
                <a-button type="text" size="small" danger>
                  <template #icon><Trash2 class="h-3.5 w-3.5" /></template>
                </a-button>
              </a-popconfirm>
            </a-tooltip>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <a-input
            v-model:value="motifNameDraft"
            size="small"
            placeholder="动机名称"
            @blur="commitMotifField('name')"
            @pressEnter="commitMotifField('name')"
          />
          <a-input
            v-model:value="motifGroupDraft"
            size="small"
            placeholder="分析标签"
            @blur="commitMotifField('group_name')"
            @pressEnter="commitMotifField('group_name')"
          />
        </div>
        <a-input
          v-model:value="motifAnnotationDraft"
          size="small"
          placeholder="讲解气泡（播放到此动机时自动浮现）"
          :maxlength="120"
          allow-clear
          @blur="commitMotifField('annotation')"
          @pressEnter="commitMotifField('annotation')"
          @change="!motifAnnotationDraft && commitMotifField('annotation')"
        />
      </section>

      <!-- 卡片 2：整组动机视觉高度 -->
      <section class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
        <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <MoveVertical class="h-3.5 w-3.5" />
          </span>
          <span>整组视觉高度</span>
        </label>
        <div class="flex items-center gap-1.5">
          <a-tooltip title="整体下移（不改音高）">
            <a-button
              size="small"
              :disabled="activeMotif.group_height <= 0"
              @click="store.shiftMotifVisualHeight(activeMotif.id, -1)"
            >
              <template #icon><ArrowDown class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
          <span class="flex-1 text-center font-mono text-xs font-semibold text-foreground">
            {{ activeMotif.group_height }}
          </span>
          <a-tooltip title="整体上移（不改音高）">
            <a-button
              size="small"
              :disabled="activeMotif.group_height >= 20"
              @click="store.shiftMotifVisualHeight(activeMotif.id, 1)"
            >
              <template #icon><ArrowUp class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
        </div>
      </section>

      <!-- 卡片 3：整组动机统一外观（分组配色 + 分组图片） -->
      <input
        ref="motifImageInputRef"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        class="hidden"
        @change="emit('imageFileSelected', $event)"
      />
      <NoteAppearanceCard
        :presets="colorPresets"
        :color="activeMotif.group_color"
        :fallback-color="isDrumMotifSelected ? DEFAULT_DRUM_BASE_COLOR : '#3b82f6'"
        :image-url="activeMotif.group_image_url || ''"
        :images="store.projectImages"
        :uploading="store.imageUploading"
        key-prefix="motif"
        :color-picker-title="isDrumMotifSelected ? '选择鼓组主色（自动分配整组层次色）' : '自定义整组颜色'"
        image-reset-title="清除动机图片，恢复纯色音符球"
        delete-description="删除后将从素材库移除，正在使用的动机/音符会恢复默认。"
        empty-hint="点击右上角上传图标添加图片，自动裁去透明留白并可在所有动机与单音中复用。"
        @update:color="store.setMotifGroupColor(activeMotif.id, $event)"
        @upload-click="motifImageInputRef?.click()"
        @select-image="store.setMotifGroupImage(activeMotif.id, $event)"
        @clear-image="store.setMotifGroupImage(activeMotif.id, '')"
        @delete-image="emit('deleteImage', $event)"
      >
        <template v-if="isDrumMotifSelected" #color-footer>
          <div class="rounded-md bg-secondary/45 px-2 py-1.5">
            <div class="mb-1 text-[10.5px] text-muted-foreground">
              整组自动层次色（深→浅）
            </div>
            <div class="flex items-center justify-between gap-1">
              <span
                v-for="item in motifDrumTonalPreviewItems"
                :key="`mt-tone-${item.part}`"
                class="inline-flex items-center gap-1 text-[11px] font-medium text-foreground/85"
                :title="`${item.name} (${item.label}) ${item.color}`"
              >
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15"
                  :style="{ backgroundColor: item.color }"
                />
                <span>{{ item.label }}</span>
              </span>
            </div>
          </div>
        </template>
      </NoteAppearanceCard>

      <!-- 卡片 4：动机旋律变换 -->
      <section class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
        <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Wand2 class="h-3.5 w-3.5" />
          </span>
          <span>形态变换</span>
        </label>
        <div class="grid grid-cols-3 gap-1.5">
          <div class="flex flex-col gap-1.5">
            <a-tooltip title="全体移调 +1 级">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'up')">
                <template #icon><ArrowUp class="h-3 w-3" /></template>
                +1
              </a-button>
            </a-tooltip>
            <a-tooltip title="全体移调 -1 级">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'down')">
                <template #icon><ArrowDown class="h-3 w-3" /></template>
                -1
              </a-button>
            </a-tooltip>
          </div>
          <div class="flex flex-col gap-1.5">
            <a-tooltip title="音高上下翻转">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'invert')">
                <template #icon><FlipVertical class="h-3 w-3" /></template>
                上下翻转
              </a-button>
            </a-tooltip>
            <a-tooltip title="音符顺序左右翻转">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'retrograde')">
                <template #icon><FlipHorizontal class="h-3 w-3" /></template>
                左右翻转
              </a-button>
            </a-tooltip>
          </div>
          <div class="flex flex-col gap-1.5">
            <a-tooltip title="时值翻倍">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'double')">
                ×2
              </a-button>
            </a-tooltip>
            <a-tooltip title="时值减半">
              <a-button size="small" @click="store.transformMotifById(activeMotif.id, 'half')">
                ÷2
              </a-button>
            </a-tooltip>
          </div>
        </div>
      </section>
    </template>

    <div
      v-else
      class="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground"
    >
      点击动机标题条或音符即可调整
    </div>

    <!-- 卡片 5：快速复制乐句/动机 -->
    <section v-if="store.activePhraseId" class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
      <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
        <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
          <CopyPlus class="h-3.5 w-3.5" />
        </span>
        <span>复制导入</span>
      </label>

      <div v-if="otherPhrases.length > 0" class="flex items-center gap-1.5">
        <a-select
          v-model:value="selectedCopyPhraseId"
          size="small"
          placeholder="导入前面乐句..."
          class="min-w-0 flex-1"
          :options="otherPhrases.map((p) => ({ label: p.title, value: p.id }))"
        />
        <a-tooltip title="复制所选乐句到当前位置" placement="left">
          <a-button
            size="small"
            :disabled="!selectedCopyPhraseId"
            @click="handleCopyPhrase"
          >
            <template #icon><CopyPlus class="h-3.5 w-3.5" /></template>
          </a-button>
        </a-tooltip>
      </div>

      <div v-if="store.motifs.length > 0" class="flex items-center gap-1.5">
        <a-select
          v-model:value="selectedCopyMotifId"
          size="small"
          allow-clear
          :placeholder="activeMotif ? `当前：${activeMotif.name || '未命名'}` : '选择动机...'"
          class="min-w-0 flex-1"
          :options="
            store.motifs.map((m) => ({
              label: `${m.name || '未命名'}（${m.notes.length}音）`,
              value: m.id,
            }))
          "
        />
        <a-space-compact size="small">
          <a-tooltip title="将所选动机音符插入到当前音符之前" placement="top">
            <a-button
              size="small"
              :disabled="!activeMotif || (!selectedCopyMotifId && !activeMotif)"
              @click="handleInsertMotifNotes('before')"
            >
              <template #icon><ArrowLeftToLine class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
          <a-tooltip title="将所选动机音符追加到当前音符之后" placement="top">
            <a-button
              size="small"
              :disabled="!activeMotif || (!selectedCopyMotifId && !activeMotif)"
              @click="handleInsertMotifNotes('after')"
            >
              <template #icon><ArrowRightToLine class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
        </a-space-compact>
        <a-tooltip title="复制为独立新动机" placement="left">
          <a-button
            size="small"
            :disabled="!selectedCopyMotifId && !activeMotif"
            @click="handleDuplicateMotif"
          >
            <template #icon><Copy class="h-3.5 w-3.5" /></template>
          </a-button>
        </a-tooltip>
      </div>
    </section>
  </div>
</template>
