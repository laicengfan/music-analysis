<script setup lang="ts">
/**
 * 检查器「单音」属性页组件：
 * 根据声部角色自适应旋律编辑（音级 1~7/休止/升降/八度/时值/附点/三连音/延音/歌词）或鼓件快切（咚/哒/次/哐/通），
 * 支持批量修改多选音符与外观卡片配置。
 */
import { computed, nextTick, ref, watch } from 'vue';
import {
  ArrowUpDown,
  Clock,
  Hash,
  Minus,
  MoveVertical,
  Music2,
  Plus,
  Trash2,
  Type,
} from 'lucide-vue-next';
import {
  DEFAULT_DRUM_BASE_COLOR,
  DRUM_PART_META,
  DRUM_PART_OPTIONS,
  DRUM_TONAL_ORDER,
  deriveDrumPartColor,
  getNoteDisplayPitch,
  noteToTonePitch,
  type NoteDuration,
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

const DURATION_ITEMS: Array<{ value: NoteDuration; symbol: string; label: string }> = [
  { value: 1, symbol: '1', label: '全音符' },
  { value: 2, symbol: '1/2', label: '二分音符' },
  { value: 4, symbol: '1/4', label: '四分音符' },
  { value: 8, symbol: '1/8', label: '八分音符' },
  { value: 16, symbol: '1/16', label: '十六分音符' },
  { value: 32, symbol: '1/32', label: '三十二分音符' },
  { value: 64, symbol: '1/64', label: '六十四分音符' },
];

const ctx = computed(() => store.selectedContext);
const multiCount = computed(() => store.selectedNoteIds.length);
const displayPitch = computed(() =>
  ctx.value
    ? getNoteDisplayPitch(ctx.value.note, store.notationMode, store.keySignature)
    : null,
);
const isDrumNoteSelected = computed(
  () => Boolean(ctx.value?.note.drum_part) || store.voiceRole === 'drums',
);
const activeDrumBaseColor = computed(
  () =>
    ctx.value?.motif.group_color ||
    store.activeMotif?.group_color ||
    DEFAULT_DRUM_BASE_COLOR,
);
const drumTonalPreviewItems = computed(() =>
  DRUM_TONAL_ORDER.map((part) => ({
    part,
    label: DRUM_PART_META[part].label,
    name: DRUM_PART_META[part].name,
    color: deriveDrumPartColor(activeDrumBaseColor.value, part),
  })),
);
const absolutePitchName = computed(() =>
  ctx.value ? noteToTonePitch(ctx.value.note) : null,
);
const notationBadgeText = computed(() => {
  if (!ctx.value || ctx.value.note.is_rest) return '';
  const modeTag =
    store.notationMode === 'movable' ? `1=${store.keySignature || 'C'} 首调` : '固定调';
  return absolutePitchName.value ? `${modeTag} · ${absolutePitchName.value}` : modeTag;
});

const noteImageInputRef = ref<HTMLInputElement | null>(null);
const lyricInputRef = ref<{ focus?: () => void; select?: () => void } | null>(null);
const lyricDraft = ref('');

watch(
  () => [ctx.value?.note.id, ctx.value?.note.lyric] as const,
  ([, lyric]) => {
    lyricDraft.value = lyric ?? '';
  },
  { immediate: true },
);

function commitLyric() {
  if (!ctx.value) return;
  const nextVal = lyricDraft.value;
  if ((ctx.value.note.lyric ?? '') !== nextVal) {
    ctx.value.note.lyric = nextVal;
  }
}

function handleLyricStepKeydown(event: KeyboardEvent, dir: 1 | -1) {
  if (event.isComposing) return;
  event.preventDefault();
  commitLyric();
  const prevId = store.primaryNoteId;
  store.selectAdjacentNote(dir);
  if (store.primaryNoteId !== prevId) {
    void nextTick(() => {
      lyricInputRef.value?.focus?.();
      lyricInputRef.value?.select?.();
    });
  }
}
</script>

<template>
  <div
    v-if="!ctx"
    class="flex h-full min-h-[280px] flex-col items-center justify-center text-center text-xs text-muted-foreground"
  >
    <Music2 class="mb-2 h-6 w-6 opacity-40" />
    <p class="m-0 font-medium text-foreground">未选中音符</p>
    <p class="mt-1 text-[11px] opacity-80">点击画布音符编辑 · Shift 多选</p>
  </div>

  <div v-else class="space-y-3.5">
    <!-- 上下文标题栏 -->
    <div class="flex items-center justify-between rounded-lg border border-border/80 bg-background/70 px-3 py-2">
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="truncate text-sm font-semibold text-foreground">
          {{ multiCount > 1 ? `已选 ${multiCount} 音` : ctx.motif.name || '未命名动机' }}
        </span>
      </div>

      <a-tooltip title="删除选中音符 (Delete)" placement="left">
        <a-popconfirm
          title="确认删除音符"
          :description="multiCount > 1 ? `确定删除选中的 ${multiCount} 个音符吗？` : '确定删除当前选中的音符吗？'"
          ok-text="删除"
          cancel-text="取消"
          ok-type="danger"
          @confirm="store.deleteSelectedNotes()"
        >
          <a-button type="text" size="small" danger>
            <template #icon><Trash2 class="h-3.5 w-3.5" /></template>
          </a-button>
        </a-popconfirm>
      </a-tooltip>
    </div>

    <!-- 卡片 1：鼓件选择器（仅编辑鼓组音轨时显示） -->
    <section
      v-if="isDrumNoteSelected"
      class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm"
    >
      <div class="flex items-center justify-between gap-2">
        <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-orange-500/15 text-orange-500">
            <Music2 class="h-3.5 w-3.5" />
          </span>
          <span>鼓件（拟声词）</span>
        </label>
        <span class="rounded bg-secondary/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
          1-5 / 0 快捷切换
        </span>
      </div>
      <div class="grid grid-cols-3 gap-1.5">
        <a-tooltip
          v-for="(item, idx) in DRUM_PART_OPTIONS"
          :key="item.part"
          :title="`${item.name} (${item.label}) · 快捷键 ${idx + 1}`"
        >
          <a-button
            size="small"
            :type="!ctx.note.is_rest && ctx.note.drum_part === item.part ? 'primary' : 'default'"
            class="px-0 font-bold"
            @click="store.batchUpdateSelectedDrumPart(item.part)"
          >
            {{ item.label }}
          </a-button>
        </a-tooltip>
        <a-tooltip title="休止 / 空拍 · 快捷键 0">
          <a-button
            size="small"
            :type="ctx.note.is_rest ? 'primary' : 'default'"
            class="px-0 font-mono"
            @click="store.batchUpdateSelectedNotes({ melody: 0, is_rest: true })"
          >
            0
          </a-button>
        </a-tooltip>
      </div>
    </section>

    <!-- 卡片 1：音高选择 -->
    <section v-else class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
      <div class="flex items-center justify-between gap-2">
        <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Music2 class="h-3.5 w-3.5" />
          </span>
          <span>音高</span>
        </label>
        <span
          v-if="notationBadgeText"
          class="rounded bg-secondary/70 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
        >
          {{ notationBadgeText }}
        </span>
      </div>
      <div class="grid grid-cols-4 gap-1.5">
        <a-button
          v-for="deg in [1, 2, 3, 4, 5, 6, 7]"
          :key="deg"
          size="small"
          :type="!ctx.note.is_rest && displayPitch?.melody === deg ? 'primary' : 'default'"
          @click="store.batchUpdateSelectedNotes({ melody: deg, is_rest: false }, true)"
        >
          {{ deg }}
        </a-button>
        <a-tooltip title="休止符 (快捷键 0)">
          <a-button
            size="small"
            :type="ctx.note.is_rest ? 'primary' : 'default'"
            @click="store.batchUpdateSelectedNotes({ melody: 0, is_rest: true })"
          >
            0
          </a-button>
        </a-tooltip>
      </div>
    </section>

    <!-- 卡片 2：八度与临时升降号（仅旋律轨） -->
    <section v-if="!isDrumNoteSelected" class="grid grid-cols-2 gap-3 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
      <div class="space-y-2.5">
        <label class="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <ArrowUpDown class="h-3.5 w-3.5" />
          </span>
          <span>八度</span>
        </label>
        <div class="grid grid-cols-3 gap-1">
          <a-tooltip title="降一个八度（最低至下三点）">
            <a-button
              size="small"
              :disabled="ctx.note.is_rest || (displayPitch?.octaveOffset ?? 0) <= -3"
              class="px-0"
              @click="store.batchShiftSelectedNoteOctaves(-1)"
            >
              ↓
            </a-button>
          </a-tooltip>
          <a-tooltip title="重置为中音区（无点）">
            <a-button
              size="small"
              :type="!ctx.note.is_rest && displayPitch?.octaveOffset === 0 ? 'primary' : 'default'"
              class="px-0 font-mono text-[11px]"
              @click="store.batchUpdateSelectedNotes({ octave: 'default' }, true)"
            >
              {{
                ctx.note.is_rest
                  ? '•'
                  : (displayPitch?.octaveOffset ?? 0) > 0
                    ? `+${displayPitch?.octaveOffset}`
                    : `${displayPitch?.octaveOffset ?? 0}`
              }}
            </a-button>
          </a-tooltip>
          <a-tooltip title="升一个八度（最高至上三点）">
            <a-button
              size="small"
              :disabled="ctx.note.is_rest || (displayPitch?.octaveOffset ?? 0) >= 3"
              class="px-0"
              @click="store.batchShiftSelectedNoteOctaves(1)"
            >
              ↑
            </a-button>
          </a-tooltip>
        </div>
      </div>

      <div class="space-y-2.5">
        <label class="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Hash class="h-3.5 w-3.5" />
          </span>
          <span>升降</span>
        </label>
        <div class="grid grid-cols-3 gap-1">
          <a-tooltip title="还原">
            <a-button
              size="small"
              :type="!ctx.note.is_rest && displayPitch?.accidental === 'default' ? 'primary' : 'default'"
              class="px-0"
              @click="store.batchUpdateSelectedNotes({ accidental: 'default' }, true)"
            >
              ♮
            </a-button>
          </a-tooltip>
          <a-tooltip title="升半音">
            <a-button
              size="small"
              :type="!ctx.note.is_rest && displayPitch?.accidental === 'sharp' ? 'primary' : 'default'"
              class="px-0"
              @click="store.batchUpdateSelectedNotes({ accidental: 'sharp' }, true)"
            >
              #
            </a-button>
          </a-tooltip>
          <a-tooltip title="降半音">
            <a-button
              size="small"
              :type="!ctx.note.is_rest && displayPitch?.accidental === 'flat' ? 'primary' : 'default'"
              class="px-0"
              @click="store.batchUpdateSelectedNotes({ accidental: 'flat' }, true)"
            >
              b
            </a-button>
          </a-tooltip>
        </div>
      </div>
    </section>

    <!-- 卡片 3：时值与附点/三连音修饰 -->
    <section class="space-y-2.5 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
      <label class="flex items-center gap-2 text-[13px] font-semibold text-foreground">
        <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Clock class="h-3.5 w-3.5" />
        </span>
        <span>时值与记号</span>
      </label>
      <div class="grid grid-cols-4 gap-1.5">
        <a-tooltip v-for="item in DURATION_ITEMS" :key="item.value" :title="item.label">
          <a-button
            size="small"
            :type="ctx.note.duration === item.value ? 'primary' : 'default'"
            class="px-0 font-mono text-[11px]"
            @click="store.batchUpdateSelectedNotes({ duration: item.value })"
          >
            {{ item.symbol }}
          </a-button>
        </a-tooltip>
        <a-tooltip title="附点音符">
          <a-button
            size="small"
            :type="ctx.note.is_dotted ? 'primary' : 'default'"
            class="px-0 font-bold"
            @click="store.batchUpdateSelectedNotes({ is_dotted: !ctx.note.is_dotted })"
          >
            •
          </a-button>
        </a-tooltip>
      </div>

      <div class="grid grid-cols-3 gap-1.5 pt-0.5">
        <a-tooltip title="延音线（向前延长前一个音符，自身不发声）">
          <a-button
            size="small"
            :type="ctx.note.is_sustain ? 'primary' : 'default'"
            @click="store.batchUpdateSelectedNotes({ is_sustain: !ctx.note.is_sustain })"
          >
            <template #icon>
              <svg viewBox="0 0 16 10" class="h-3 w-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                <path d="M2 7.5 Q8 1.5 14 7.5" />
              </svg>
            </template>
            延音
          </a-button>
        </a-tooltip>
        <a-tooltip title="三连音节奏">
          <a-button
            size="small"
            :type="ctx.note.is_triplet ? 'primary' : 'default'"
            @click="store.batchUpdateSelectedNotes({ is_triplet: !ctx.note.is_triplet })"
          >
            <template #icon>
              <svg viewBox="0 0 16 12" class="h-3 w-3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">
                <path d="M1.5 5.5 V2.5 H5 M11 2.5 H14.5 V5.5" />
                <text x="8" y="10" text-anchor="middle" fill="currentColor" stroke="none" font-size="8" font-weight="700">3</text>
              </svg>
            </template>
            连音
          </a-button>
        </a-tooltip>
        <a-tooltip title="休止符（仅在编辑模式下展示，预览模式下隐藏）">
          <a-button
            size="small"
            :type="ctx.note.is_rest ? 'primary' : 'default'"
            @click="store.batchUpdateSelectedNotes({ is_rest: !ctx.note.is_rest })"
          >
            <template #icon>
              <svg viewBox="0 0 12 14" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 2 L8 5.5 L4.5 8.5 L8.5 11.5 C6.5 11 5 12 6 13" />
              </svg>
            </template>
            休止符
          </a-button>
        </a-tooltip>
      </div>
    </section>

    <!-- 卡片 4：视觉高度步进器与歌词 -->
    <section class="grid grid-cols-2 gap-3 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
      <div class="space-y-2.5">
        <label class="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <MoveVertical class="h-3.5 w-3.5" />
          </span>
          <span>高度</span>
        </label>
        <div class="flex items-center gap-1">
          <a-tooltip title="下移">
            <a-button
              size="small"
              :disabled="ctx.note.height <= 0"
              @click="store.batchShiftSelectedNoteHeights(-1)"
            >
              <template #icon><Minus class="h-3 w-3" /></template>
            </a-button>
          </a-tooltip>
          <span class="flex-1 text-center font-mono text-xs font-semibold text-foreground">
            {{ ctx.note.height }}
          </span>
          <a-tooltip title="上移">
            <a-button
              size="small"
              :disabled="ctx.note.height >= 20"
              @click="store.batchShiftSelectedNoteHeights(1)"
            >
              <template #icon><Plus class="h-3 w-3" /></template>
            </a-button>
          </a-tooltip>
        </div>
      </div>

      <div v-if="multiCount === 1" class="space-y-2.5">
        <label class="flex items-center justify-between gap-1 text-[13px] font-semibold text-foreground">
          <span class="flex items-center gap-1.5">
            <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Type class="h-3.5 w-3.5" />
            </span>
            <span>歌词</span>
          </span>
          <button
            type="button"
            class="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-primary hover:underline"
            @click="emit('openBatchLyric')"
          >
            批量填词
          </button>
        </label>
        <a-input
          ref="lyricInputRef"
          v-model:value="lyricDraft"
          size="small"
          placeholder="单字 · Tab 下一音"
          @blur="commitLyric"
          @keydown.enter="handleLyricStepKeydown($event, 1)"
          @keydown.tab="handleLyricStepKeydown($event, $event.shiftKey ? -1 : 1)"
        />
      </div>
    </section>

    <!-- 卡片 5：音符统一外观（配色 + 图片） -->
    <input
      ref="noteImageInputRef"
      type="file"
      accept="image/png,image/jpeg,image/webp"
      class="hidden"
      @change="emit('imageFileSelected', $event)"
    />
    <NoteAppearanceCard
      :presets="colorPresets"
      :color="isDrumNoteSelected ? (ctx.motif.group_color || DEFAULT_DRUM_BASE_COLOR) : ctx.note.color"
      :fallback-color="ctx.motif.group_color || (isDrumNoteSelected ? DEFAULT_DRUM_BASE_COLOR : '#3b82f6')"
      :image-url="ctx.note.image_url || ''"
      :images="store.projectImages"
      :uploading="store.imageUploading"
      key-prefix="note"
      :color-picker-title="isDrumNoteSelected ? '选择鼓组主色（自动分配整组层次色）' : '自定义单音颜色'"
      show-color-reset
      :color-reset-title="isDrumNoteSelected ? '恢复鼓组默认琥珀层次色' : '清除单音颜色，恢复跟随所属动机组色'"
      image-reset-title="清除单音图片，恢复跟随所属动机图片"
      delete-description="删除后将从素材库移除，正在使用的音符会恢复默认。"
      empty-hint="点击右上角上传图标添加图片，可自动裁去透明留白并居中填充。"
      @update:color="
        isDrumNoteSelected
          ? store.applyDrumTonalColorForSelection($event)
          : store.batchUpdateSelectedNotes({ color: $event })
      "
      @clear-color="
        isDrumNoteSelected
          ? store.applyDrumTonalColorForSelection(DEFAULT_DRUM_BASE_COLOR)
          : store.batchUpdateSelectedNotes({ color: '' })
      "
      @upload-click="noteImageInputRef?.click()"
      @select-image="store.batchUpdateSelectedNotes({ image_url: $event })"
      @clear-image="store.batchUpdateSelectedNotes({ image_url: '' })"
      @delete-image="emit('deleteImage', $event)"
    >
      <template v-if="isDrumNoteSelected" #color-footer>
        <div class="rounded-md bg-secondary/45 px-2 py-1.5">
          <div class="mb-1 text-[10.5px] text-muted-foreground">
            整组自动层次色（深→浅）
          </div>
          <div class="flex items-center justify-between gap-1">
            <span
              v-for="item in drumTonalPreviewItems"
              :key="`nt-tone-${item.part}`"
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
  </div>
</template>
