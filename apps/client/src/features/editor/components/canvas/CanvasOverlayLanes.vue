<script setup lang="ts">
/**
 * 多声部叠加/分轨对比泳道渲染子组件：
 * 渲染各叠加轨的标题条、动机胶囊与带 v-memo 的视口裁剪音符球，支持命令式播放高亮注册。
 */
import { ref, watch } from 'vue';
import type { Motif } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import {
  canFitMotifGroupName,
  formatMotifHeaderTooltip,
  isMotifTitleOverflowing,
} from '../../utils/motifHeader';
import type { VisibleOverlayLane, ZoomMetrics } from './canvasTypes';

defineProps<{
  visibleOverlayLanes: VisibleOverlayLane[];
  svgWindow: { left: number; width: number };
  zoomMetrics: ZoomMetrics;
  longNoteKeySet: Set<string>;
  headerIsLight: boolean;
  headerTextColor: string;
  registerNoteEl: (key: string, el: unknown) => void;
}>();

const store = useEditorStore();
const truncatedHeaderMap = ref<Record<string, boolean>>({});

watch(
  [() => store.activePhraseId, () => store.canvasZoom],
  () => {
    truncatedHeaderMap.value = {};
  },
);

function checkOverlayHeaderTruncated(key: string, event: MouseEvent) {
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
  truncatedHeaderMap.value[key] = isTruncated;
}

function getOverlayTooltipTitle(phraseId: string, hdr: { motif: Motif; width: number }): string {
  const key = `${phraseId}:${hdr.motif.id}`;
  const groupHidden =
    Boolean(hdr.motif.group_name) && !canFitMotifGroupName(hdr.width, hdr.motif.name, false);
  const titleLikelyTruncated = isMotifTitleOverflowing(hdr.width, hdr.motif.name, false);
  if (truncatedHeaderMap.value[key] || groupHidden || titleLikelyTruncated) {
    return formatMotifHeaderTooltip(hdr.motif.name, hdr.motif.group_name);
  }
  return '';
}
</script>

<template>
  <template v-for="lane in visibleOverlayLanes" :key="`ov-dom-${lane.phraseId}`">
    <template v-if="!store.minimalMode && store.overlayLayout === 'split'">
      <div
        class="pointer-events-none absolute z-10 flex h-6 items-center gap-2 border-y px-4 text-[11px] font-medium"
        :style="{
          top: `${lane.laneTop}px`,
          left: `${svgWindow.left}px`,
          width: `${svgWindow.width}px`,
          borderColor: headerIsLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)',
          backgroundColor: headerIsLight ? 'rgba(15, 23, 42, 0.03)' : 'rgba(255, 255, 255, 0.03)',
          color: headerTextColor,
          opacity: store.isTrackDimmed(lane.phraseId) ? 0.32 : store.isEditing ? 0.52 : 1,
          transition: 'opacity 200ms ease',
        }"
      >
        <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: lane.color }" />
        <span class="opacity-80">{{ lane.title }}</span>
        <span
          v-if="lane.voiceRole === 'drums'"
          class="rounded bg-orange-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-orange-500"
        >
          咚次哒次
        </span>
      </div>

      <a-tooltip
        v-for="hdr in lane.visibleHeaders"
        :key="`ov-hdr-${lane.phraseId}-${hdr.motif.id}`"
        :title="getOverlayTooltipTitle(lane.phraseId, hdr)"
        placement="top"
      >
      <div
        :class="[
          'absolute z-10 flex h-7 items-center gap-2 overflow-hidden rounded-lg px-2.5',
          store.isEditing ? 'pointer-events-none' : 'pointer-events-auto cursor-default',
        ]"
        :style="{
          left: `${hdr.x}px`,
          top: `${lane.laneTop + 32}px`,
          width: `${hdr.width}px`,
          backgroundColor: `color-mix(in srgb, ${hdr.motif.group_color || lane.color} 12%, ${headerIsLight ? 'rgba(255,255,255,0.75)' : 'rgba(24,24,27,0.65)'})`,
          border: headerIsLight ? '1px solid rgba(15, 23, 42, 0.08)' : '1px solid rgba(255, 255, 255, 0.10)',
          boxShadow: headerIsLight
            ? '0 1px 2px rgba(15, 23, 42, 0.05)'
            : 'inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 1px 3px rgba(0, 0, 0, 0.18)',
          opacity: store.isTrackDimmed(lane.phraseId) ? 0.25 : store.isEditing ? 0.44 : 1,
          transition: 'opacity 200ms ease',
        }"
        @mouseenter="checkOverlayHeaderTruncated(`${lane.phraseId}:${hdr.motif.id}`, $event)"
      >
        <span
          class="h-2 w-2 shrink-0 rounded-full"
          :style="{ backgroundColor: hdr.motif.group_color || lane.color }"
        />
        <span
          data-motif-text
          :class="[
            'text-[12.5px] font-medium leading-none tracking-[-0.01em]',
            hdr.motif.group_name && canFitMotifGroupName(hdr.width, hdr.motif.name, false)
              ? 'shrink-0'
              : 'min-w-0 flex-1 truncate',
          ]"
          :style="{ color: headerTextColor }"
        >
          {{ hdr.motif.name || '未命名动机' }}
        </span>
        <span
          v-if="hdr.motif.group_name && canFitMotifGroupName(hdr.width, hdr.motif.name, false)"
          data-motif-text
          class="min-w-0 flex-1 truncate text-[11px] font-normal leading-none opacity-55"
          :style="{ color: headerTextColor }"
        >
          · {{ hdr.motif.group_name }}
        </span>
      </div>
      </a-tooltip>
    </template>

    <div
      v-for="ovNote in lane.visibleNotes"
      :key="`ov-note-${lane.phraseId}-${ovNote.note.id}`"
      v-memo="[
        ovNote,
        ovNote.note.lyric,
        longNoteKeySet.has(`o:${lane.phraseId}:${ovNote.note.id}`),
        store.minimalMode,
        store.overlayLayout,
        store.isEditing,
        store.isTrackDimmed(lane.phraseId),
        headerTextColor,
        zoomMetrics.z,
      ]"
      :ref="(el) => registerNoteEl(`o:${lane.phraseId}:${ovNote.note.id}`, el)"
      :class="[
        'canvas-note-node pointer-events-none absolute flex flex-col items-center justify-center rounded-full font-bold transition-transform duration-150',
        ovNote.voiceRole === 'drums' ? 'note-role-drums' : '',
        ovNote.drumPart ? `note-drum-${ovNote.drumPart}` : '',
        longNoteKeySet.has(`o:${lane.phraseId}:${ovNote.note.id}`) ? 'note-node-long' : '',
        ovNote.imageUrl ? 'note-has-image' : '',
        (store.overlayLayout === 'split' || ovNote.voiceRole === 'drums') && !ovNote.imageUrl ? 'shadow-md' : '',
        store.overlayLayout === 'split' && ovNote.note.is_rest
          ? 'border border-dashed border-border text-muted-foreground'
          : '',
      ]"
      :style="{
        left: `${ovNote.x}px`,
        top: `${ovNote.y}px`,
        width: `${ovNote.width}px`,
        height: `${ovNote.height}px`,
        '--note-ripple-color': ovNote.color,
        '--note-base-opacity': store.isTrackDimmed(lane.phraseId)
          ? 0.18
          : store.isEditing
            ? 0.42
            : ovNote.drumPart === 'hihat'
              ? 0.88
              : 1,
        backgroundColor: ovNote.imageUrl
          ? 'transparent'
          : store.overlayLayout === 'split' || ovNote.voiceRole === 'drums'
            ? ovNote.note.is_rest
              ? 'hsl(var(--secondary))'
              : ovNote.color
            : `${ovNote.color}2e`,
        border:
          ovNote.imageUrl || store.overlayLayout === 'split' || ovNote.voiceRole === 'drums'
            ? undefined
            : `2px solid ${ovNote.color}`,
        color:
          store.overlayLayout === 'split' || ovNote.voiceRole === 'drums'
            ? ovNote.note.is_rest
              ? undefined
              : '#ffffff'
            : ovNote.color,
        zIndex: 8,
      }"
    >
      <template v-if="ovNote.imageUrl">
        <img
          :src="ovNote.imageUrl"
          alt=""
          aria-hidden="true"
          draggable="false"
          decoding="async"
          class="note-img-echo pointer-events-none absolute inset-0 h-full w-full rounded-full object-cover"
        />
        <img
          :src="ovNote.imageUrl"
          alt=""
          draggable="false"
          decoding="async"
          class="pointer-events-none absolute inset-0 h-full w-full rounded-full object-cover"
        />
      </template>

      <template v-if="!store.minimalMode && store.overlayLayout === 'split'">
        <div
          :class="[
            'pointer-events-none absolute left-1/2 z-10 flex w-8 -translate-x-1/2 flex-col items-center font-mono leading-none',
            ovNote.labelAbove ? 'bottom-[calc(100%+3px)]' : 'top-[calc(100%+3px)]',
          ]"
          :style="{ color: headerTextColor }"
        >
          <div
            class="mb-[1px] flex flex-col items-center justify-end gap-[1px]"
            :style="{ minHeight: `${zoomMetrics.ovOctaveDotPx}px` }"
          >
            <template v-if="ovNote.displayOctaveOffset > 0 && !ovNote.note.is_rest">
              <span
                v-for="dotIdx in ovNote.displayOctaveOffset"
                :key="`ov-hi-${dotIdx}`"
                class="shrink-0 rounded-full bg-current opacity-85"
                :style="{ width: `${zoomMetrics.ovOctaveDotPx}px`, height: `${zoomMetrics.ovOctaveDotPx}px` }"
              />
            </template>
          </div>
          <div
            class="flex items-center justify-center whitespace-nowrap font-bold leading-none opacity-85"
            :style="{ fontSize: `${zoomMetrics.ovLabelFontPx}px`, height: `${zoomMetrics.ovLabelFontPx + 1}px` }"
          >
            <span>{{ ovNote.displayLabel }}</span>
          </div>
          <div
            class="mt-[1px] flex flex-col items-center justify-start gap-[1px]"
            :style="{ minHeight: `${zoomMetrics.ovOctaveDotPx}px` }"
          >
            <template v-if="ovNote.displayOctaveOffset < 0 && !ovNote.note.is_rest">
              <span
                v-for="dotIdx in -ovNote.displayOctaveOffset"
                :key="`ov-lo-${dotIdx}`"
                class="shrink-0 rounded-full bg-current opacity-85"
                :style="{ width: `${zoomMetrics.ovOctaveDotPx}px`, height: `${zoomMetrics.ovOctaveDotPx}px` }"
              />
            </template>
          </div>
        </div>
        <span
          v-if="ovNote.note.lyric"
          class="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-normal text-muted-foreground"
          :style="{ top: `calc(100% + ${23 + Math.max(0, -ovNote.displayOctaveOffset - 1) * 4}px)` }"
        >
          {{ ovNote.note.lyric }}
        </span>
      </template>
      <div
        v-else
        :class="[
          'pointer-events-none absolute left-1/2 z-10 flex w-7 -translate-x-1/2 flex-col items-center font-mono leading-none',
          ovNote.labelAbove ? 'bottom-[calc(100%+2px)]' : 'top-[calc(100%+2px)]',
        ]"
        :style="{ color: ovNote.color }"
      >
        <div class="mb-[1px] flex min-h-[2.5px] flex-col items-center justify-end gap-[1px]">
          <template v-if="ovNote.displayOctaveOffset > 0 && !ovNote.note.is_rest">
            <span
              v-for="dotIdx in ovNote.displayOctaveOffset"
              :key="`ovm-hi-${dotIdx}`"
              class="h-[2.5px] w-[2.5px] shrink-0 rounded-full bg-current"
            />
          </template>
        </div>
        <span class="flex h-[10px] items-center justify-center whitespace-nowrap text-[9.5px] font-bold leading-none">
          {{ ovNote.displayLabel }}
        </span>
        <div class="mt-[1px] flex min-h-[2.5px] flex-col items-center justify-start gap-[1px]">
          <template v-if="ovNote.displayOctaveOffset < 0 && !ovNote.note.is_rest">
            <span
              v-for="dotIdx in -ovNote.displayOctaveOffset"
              :key="`ovm-lo-${dotIdx}`"
              class="h-[2.5px] w-[2.5px] shrink-0 rounded-full bg-current"
            />
          </template>
        </div>
      </div>
    </div>
  </template>
</template>
