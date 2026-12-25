<script setup lang="ts">
/**
 * 主轨动机分组标题胶囊渲染子组件：
 * 承担主标题优先排版、双击内联重命名、截断检测与 AntD Tooltip 提示，
 * 与 CanvasBackdropSvg / CanvasOverlayLanes / CanvasForegroundSvg 架构保持一致。
 */
import { nextTick, ref, watch } from 'vue';
import type { Motif } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import {
  canFitMotifGroupName,
  formatMotifHeaderTooltip,
  isMotifTitleOverflowing,
} from '../../utils/motifHeader';
import type { DraggingState } from './canvasTypes';

const props = defineProps<{
  editingMotifId: string | null;
  visibleMotifHeaders: Array<{ motif: Motif; x: number; width: number }>;
  dragging: DraggingState | null;
  headerIsLight: boolean;
  headerTextColor: string;
  getMotifMotionStyle: (
    motifId: string,
    idleTransition?: string,
  ) => Record<string, string | undefined>;
}>();

const emit = defineEmits<{
  'update:editingMotifId': [id: string | null];
  headerPointerDown: [event: PointerEvent, motif: Motif];
}>();

const store = useEditorStore();
const editingMotifName = ref('');
const motifInputRef = ref<HTMLInputElement[] | null>(null);
const truncatedHeaderMap = ref<Record<string, boolean>>({});

watch(
  [() => store.activePhraseId, () => store.canvasZoom],
  () => {
    truncatedHeaderMap.value = {};
  },
);

async function startRenameMotif(motif: Motif) {
  if (!store.isEditing) return;
  emit('update:editingMotifId', motif.id);
  editingMotifName.value = motif.name;
  await nextTick();
  motifInputRef.value?.[0]?.focus();
  motifInputRef.value?.[0]?.select();
}

function commitRenameMotif(motif: Motif) {
  if (props.editingMotifId !== motif.id) return;
  const trimmed = editingMotifName.value.trim();
  if (trimmed) motif.name = trimmed;
  emit('update:editingMotifId', null);
}

function cancelRenameMotif() {
  emit('update:editingMotifId', null);
}

function canShowMotifGroup(hdr: { motif: Motif; width: number }): boolean {
  if (!hdr.motif.group_name) return false;
  const hasGhostBadge = Boolean(store.showGhostOverlay && store.motifGhosts[hdr.motif.id]);
  return canFitMotifGroupName(hdr.width, hdr.motif.name, hasGhostBadge);
}

function checkMotifHeaderTruncated(motifId: string, event: MouseEvent) {
  const root = event.currentTarget as HTMLElement | null;
  if (!root) return;
  const textEls = root.querySelectorAll<HTMLElement>('[data-motif-text]');
  let isTruncated = false;
  for (const el of textEls) {
    if (el.scrollWidth > el.clientWidth + 1) {
      isTruncated = true;
      break;
    }
  }
  truncatedHeaderMap.value[motifId] = isTruncated;
}

function getMotifTooltipTitle(hdr: { motif: Motif; width: number }): string {
  if (props.editingMotifId === hdr.motif.id || props.dragging?.type === 'motif') {
    return '';
  }
  const hasGhostBadge = Boolean(store.showGhostOverlay && store.motifGhosts[hdr.motif.id]);
  const groupHidden =
    Boolean(hdr.motif.group_name) &&
    !canFitMotifGroupName(hdr.width, hdr.motif.name, hasGhostBadge);
  const titleLikelyTruncated = isMotifTitleOverflowing(hdr.width, hdr.motif.name, hasGhostBadge);
  if (truncatedHeaderMap.value[hdr.motif.id] || groupHidden || titleLikelyTruncated) {
    return formatMotifHeaderTooltip(hdr.motif.name, hdr.motif.group_name);
  }
  return '';
}
</script>

<template>
  <a-tooltip
    v-for="hdr in store.minimalMode ? [] : visibleMotifHeaders"
    :key="`hdr-${hdr.motif.id}`"
    :title="getMotifTooltipTitle(hdr)"
    placement="top"
  >
    <div
      :class="[
        'group/hdr absolute flex h-7 items-center gap-2 overflow-hidden rounded-lg px-2.5',
        store.overlayLayout === 'split' && store.overlayTracks.length > 0 ? 'top-8' : 'top-4',
        dragging?.type === 'motif' && dragging.moved && dragging.id === hdr.motif.id
          ? 'z-30 cursor-grabbing shadow-xl ring-2 ring-primary'
          : dragging?.type === 'motif' && dragging.moved
            ? 'z-20 opacity-55'
            : store.isEditing
              ? 'z-20 cursor-grab hover:brightness-110'
              : 'z-20 cursor-default',
      ]"
      :style="{
        left: `${hdr.x}px`,
        width: `${hdr.width}px`,
        ...getMotifMotionStyle(hdr.motif.id, 'color 150ms, opacity 150ms, filter 150ms'),
        backgroundColor:
          store.isEditing && store.activeMotif?.id === hdr.motif.id
            ? `color-mix(in srgb, ${hdr.motif.group_color} 22%, ${headerIsLight ? 'rgba(255,255,255,0.85)' : 'rgba(24,24,27,0.78)'})`
            : `color-mix(in srgb, ${hdr.motif.group_color} 12%, ${headerIsLight ? 'rgba(255,255,255,0.75)' : 'rgba(24,24,27,0.65)'})`,
        border:
          store.isEditing && store.activeMotif?.id === hdr.motif.id
            ? `1.5px solid ${hdr.motif.group_color}`
            : headerIsLight
              ? '1px solid rgba(15, 23, 42, 0.08)'
              : '1px solid rgba(255, 255, 255, 0.10)',
        boxShadow: headerIsLight
          ? '0 1px 2px rgba(15, 23, 42, 0.05)'
          : 'inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 1px 3px rgba(0, 0, 0, 0.18)',
      }"
      @mouseenter="checkMotifHeaderTruncated(hdr.motif.id, $event)"
      @pointerdown="emit('headerPointerDown', $event, hdr.motif)"
      @dblclick.stop="startRenameMotif(hdr.motif)"
      @click.stop
    >
      <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: hdr.motif.group_color }" />
      <input
        v-if="editingMotifId === hdr.motif.id"
        ref="motifInputRef"
        v-model="editingMotifName"
        class="h-5 w-full rounded bg-background/90 px-1.5 text-[12px] font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        @pointerdown.stop
        @click.stop
        @blur="commitRenameMotif(hdr.motif)"
        @keyup.enter="commitRenameMotif(hdr.motif)"
        @keyup.escape="cancelRenameMotif"
      />
      <template v-else>
        <span
          data-motif-text
          :class="[
            'text-[12.5px] font-medium leading-none tracking-[-0.01em]',
            canShowMotifGroup(hdr) ? 'shrink-0' : 'min-w-0 flex-1 truncate',
          ]"
          :style="{ color: headerTextColor }"
        >
          {{ hdr.motif.name || '未命名动机' }}
        </span>
        <span
          v-if="canShowMotifGroup(hdr)"
          data-motif-text
          class="min-w-0 flex-1 truncate text-[11px] font-normal leading-none opacity-55"
          :style="{ color: headerTextColor }"
        >
          · {{ hdr.motif.group_name }}
        </span>
        <span
          v-if="store.showGhostOverlay && store.motifGhosts[hdr.motif.id]"
          class="ml-auto shrink-0 rounded bg-background/60 px-1.5 py-0.5 text-[9.5px] font-semibold text-primary"
        >
          {{ store.motifGhosts[hdr.motif.id].label }}
        </span>
      </template>
    </div>
  </a-tooltip>
</template>
