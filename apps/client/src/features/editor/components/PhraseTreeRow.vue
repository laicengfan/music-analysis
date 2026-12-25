<script setup lang="ts">
/**
 * 乐句树统一行节点组件：复用渲染段落分类、顶层乐句与子乐句，包含双击/按钮重命名、截断 Tooltip、复制位置面板与删除确认。
 */
import { computed, ref, watch } from 'vue';
import {
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  GripVertical,
  Music,
  Pencil,
  Trash2,
} from 'lucide-vue-next';
import type { PhraseNode } from '@music-analysis/shared';

const props = defineProps<{
  node: PhraseNode;
  isTopLevel: boolean;
  parentCategoryTitle?: string;
  isActive: boolean;
  isExpanded: boolean;
  isRenaming: boolean;
  isDragging: boolean;
  dropClass: string;
  copyMenuOpen: boolean;
  otherCategories: PhraseNode[];
}>();

const emit = defineEmits<{
  select: [];
  toggleExpand: [];
  startRename: [];
  commitRename: [title: string];
  cancelRename: [];
  delete: [];
  duplicate: [targetCategoryId?: string];
  'update:copyMenuOpen': [open: boolean];
  dragstart: [event: DragEvent];
  dragend: [];
  dragover: [event: DragEvent];
  drop: [event: DragEvent];
}>();

const localTitle = ref(props.node.title);
const isTruncated = ref(false);
const deleteConfirmOpen = ref(false);
// 当复制菜单或删除确认气泡打开时，锁定当前行的悬停视觉态，避免鼠标移入弹窗后图标消失
const hasOpenOverlay = computed(() => props.copyMenuOpen || deleteConfirmOpen.value);

watch(
  () => props.isRenaming,
  (renaming) => {
    if (renaming) {
      localTitle.value = props.node.title;
    }
  },
);

function checkTruncated(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  isTruncated.value = el.scrollWidth > el.clientWidth;
}
</script>

<template>
  <div
    :draggable="!isRenaming"
    :class="[
      'group flex h-9 items-center justify-between rounded-md px-2 transition-colors',
      !node.is_category && isActive
        ? 'bg-primary/15 text-primary'
        : hasOpenOverlay
          ? 'bg-accent/60 text-foreground'
          : 'hover:bg-accent/60 text-foreground',
      isDragging ? 'opacity-45' : '',
      dropClass,
    ]"
    @dragstart="emit('dragstart', $event)"
    @dragend="emit('dragend')"
    @dragover="emit('dragover', $event)"
    @drop="emit('drop', $event)"
  >
    <GripVertical
      :title="node.is_category ? '拖拽调整段落顺序' : '拖拽移动位置'"
      :class="[
        'mr-1 shrink-0 cursor-grab transition-opacity',
        hasOpenOverlay
          ? 'text-muted-foreground opacity-100'
          : 'text-muted-foreground/50 opacity-0 group-hover:text-muted-foreground group-hover:opacity-100',
        isTopLevel ? 'h-3.5 w-3.5' : 'h-3 w-3',
      ]"
    />

    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit"
      @click="node.is_category ? emit('toggleExpand') : emit('select')"
      @dblclick.stop="emit('startRename')"
    >
      <ChevronRight
        v-if="node.is_category"
        :class="[
          'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out',
          isExpanded ? 'rotate-90' : 'rotate-0',
        ]"
      />
      <Music
        v-else
        :class="['shrink-0 text-primary/80', isTopLevel ? 'h-3.5 w-3.5' : 'h-3 w-3']"
      />

      <a-input
        v-if="isRenaming"
        v-model:value="localTitle"
        size="small"
        autofocus
        @blur="emit('commitRename', localTitle)"
        @pressEnter="emit('commitRename', localTitle)"
        @keyup.escape="emit('cancelRename')"
        @click.stop
      />
      <a-tooltip v-else :title="isTruncated ? node.title : ''" placement="bottom">
        <span
          :class="['truncate text-xs', isTopLevel ? 'font-medium' : '']"
          @mouseenter="checkTruncated"
        >
          {{ node.title }}
        </span>
      </a-tooltip>
    </button>

    <div
      :class="[
        'shrink-0 items-center',
        hasOpenOverlay ? 'flex' : 'hidden group-hover:flex',
      ]"
    >
      <a-tooltip title="重命名">
        <a-button type="text" size="small" @click.stop="emit('startRename')">
          <template #icon><Pencil class="inline h-3 w-3 text-muted-foreground" /></template>
        </a-button>
      </a-tooltip>

      <template v-if="!node.is_category">
        <a-popover
          v-if="otherCategories.length > 0"
          :open="copyMenuOpen"
          trigger="click"
          placement="bottomRight"
          :overlay-inner-style="{ padding: '6px' }"
          @update:open="(val: boolean) => emit('update:copyMenuOpen', val)"
        >
          <template #content>
            <div class="w-52 space-y-1.5">
              <div class="rounded-lg border border-primary/20 bg-primary/5 p-1">
                <div class="px-2 py-1 text-[10px] font-semibold tracking-wider text-primary/80">
                  当前段落
                </div>
                <button
                  type="button"
                  class="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-primary/15 hover:text-primary"
                  @click="emit('duplicate')"
                >
                  <Folder class="h-3.5 w-3.5 shrink-0 text-primary/80" />
                  <span class="truncate">{{ parentCategoryTitle ?? '顶层段落' }}</span>
                </button>
              </div>
              <div class="rounded-lg border border-border/60 bg-muted/30 p-1">
                <div class="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground">
                  其他段落
                </div>
                <button
                  v-for="cat in otherCategories"
                  :key="cat.id"
                  type="button"
                  class="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-xs text-foreground transition-colors hover:bg-accent hover:text-primary"
                  @click="emit('duplicate', cat.id)"
                >
                  <FolderInput class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span class="truncate">{{ cat.title }}</span>
                </button>
              </div>
            </div>
          </template>
          <a-tooltip title="复制乐句">
            <a-button type="text" size="small" @click.stop>
              <template #icon><Copy class="inline h-3 w-3 text-muted-foreground" /></template>
            </a-button>
          </a-tooltip>
        </a-popover>
        <a-tooltip v-else title="复制乐句">
          <a-button type="text" size="small" @click.stop="emit('duplicate')">
            <template #icon><Copy class="inline h-3 w-3 text-muted-foreground" /></template>
          </a-button>
        </a-tooltip>
      </template>

      <a-tooltip :title="deleteConfirmOpen ? '' : '删除'">
        <a-popconfirm
          v-model:open="deleteConfirmOpen"
          :title="node.is_category ? '删除分类' : '删除乐句'"
          :description="
            node.is_category
              ? `数据删除后不可恢复，确定删除「${node.title}」及其下属乐句？`
              : `数据删除后不可恢复，确定删除乐句「${node.title}」？`
          "
          ok-text="删除"
          cancel-text="取消"
          ok-type="danger"
          @confirm="emit('delete')"
        >
          <a-button type="text" size="small" danger @click.stop>
            <template #icon><Trash2 class="h-3 w-3" /></template>
          </a-button>
        </a-popconfirm>
      </a-tooltip>
    </div>
  </div>
</template>
