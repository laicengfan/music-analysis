<script setup lang="ts">
/**
 * 旋律与鼓组交互主画布组件：
 * 组装背景窗口化 SVG/WebGL 层、空状态引导、多声部叠加泳道、主轨动机标题胶囊（含双击重命名）、
 * 带 v-memo 的视口裁剪音符球、教学讲解气泡、前景动效 SVG 层、框选矩形与底部停靠缩略图。
 */
import { computed, nextTick, ref } from 'vue';
import { useDark } from '@vueuse/core';
import { PlusOutlined } from '@ant-design/icons-vue';
import type { Motif, VoiceRole } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';
import MelodyMinimap from './MelodyMinimap.vue';
import CanvasBackdropSvg from './canvas/CanvasBackdropSvg.vue';
import CanvasEmptyState from './canvas/CanvasEmptyState.vue';
import CanvasForegroundSvg from './canvas/CanvasForegroundSvg.vue';
import CanvasOverlayLanes from './canvas/CanvasOverlayLanes.vue';
import { MAX_HEIGHT, useCanvasLayout } from './canvas/useCanvasLayout';
import { useCanvasDrag } from './canvas/useCanvasDrag';
import { usePlaybackEffects } from './canvas/usePlaybackEffects';
import type { DraggingState } from './canvas/canvasTypes';

const props = withDefaults(
  defineProps<{
    hideGrid?: boolean;
    frameless?: boolean;
  }>(),
  {
    hideGrid: false,
    frameless: false,
  },
);

const emit = defineEmits<{
  requestImportMidi: [];
  requestCreatePhrase: [];
}>();

const store = useEditorStore();
const canvasContainerRef = ref<HTMLElement | null>(null);
const minimapCompRef = ref<{ updateScrollLeft?: (sl: number) => void } | null>(null);
const dragging = ref<DraggingState | null>(null);
const editingMotifId = ref<string | null>(null);
const editingMotifName = ref('');
const motifInputRef = ref<HTMLInputElement[] | null>(null);

const layoutCtx = useCanvasLayout({
  hideGrid: () => props.hideGrid,
  dragging,
  editingMotifId,
});

const {
  scrollLeft,
  cullScrollLeft,
  viewportWidth,
  viewportHeight,
  containerScrollWidth,
  zoomMetrics,
  layout,
  noteLayoutMap,
  selectedNoteIdSet,
  longNoteKeySet,
  canvasDisplayWidth,
  canvasDisplayHeight,
  mainRegionBounds,
  horizontalGridYs,
  svgWindow,
  visibleItems,
  visibleMotifHeaders,
  visibleMotifContours,
  visibleDrumAxes,
  visibleDrumStems,
  visibleIntervalSegments,
  visibleOverlayLanes,
  showMinimap,
} = layoutCtx;

function isLightHexColor(color: string): boolean | null {
  const hex = color.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

const isDarkTheme = useDark({
  selector: 'html',
  attribute: 'class',
  valueDark: 'dark',
  valueLight: '',
  storageKey: 'ma_v2_theme',
});

const isLightCanvasBg = computed(() => {
  if (store.canvasBg) {
    const light = isLightHexColor(store.canvasBg);
    if (light !== null) return light;
  }
  return !isDarkTheme.value;
});

const effects = usePlaybackEffects({
  canvasContainerRef,
  minimapCompRef,
  hideGrid: () => props.hideGrid,
  dragging,
  scrollLeft,
  cullScrollLeft,
  viewportWidth,
  viewportHeight,
  containerScrollWidth,
  canvasDisplayHeight,
  isLightBg: isLightCanvasBg,
  svgWindow,
  zoomMetrics,
  noteLayoutMap,
  layout,
});

const drag = useCanvasDrag({
  canvasContainerRef,
  dragging,
  zoomMetrics,
  selectedNoteIdSet,
  getItems: () => layout.value.items,
  getMotifHeaders: () => layout.value.motifHeaders,
  onResetPlaybackGlide: effects.resetPlaybackGlide,
});

async function startRenameMotif(motif: Motif) {
  if (!store.isEditing) return;
  editingMotifId.value = motif.id;
  editingMotifName.value = motif.name;
  await nextTick();
  motifInputRef.value?.[0]?.focus();
  motifInputRef.value?.[0]?.select();
}

function commitRenameMotif(motif: Motif) {
  if (editingMotifId.value !== motif.id) return;
  const trimmed = editingMotifName.value.trim();
  if (trimmed) motif.name = trimmed;
  editingMotifId.value = null;
}

function cancelRenameMotif() {
  editingMotifId.value = null;
}

const headerIsLight = isLightCanvasBg;
const activePhraseTitle = computed(() => store.activePhraseTitle || '主声部');

const headerTextColor = computed(() => {
  if (store.canvasBg) {
    const light = isLightHexColor(store.canvasBg);
    if (light === true) return '#111827';
    if (light === false) return '#f8fafc';
  }
  return 'hsl(var(--foreground))';
});

const hasAnyAnnotations = computed(
  () => !store.minimalMode && store.showAnnotations && store.motifs.some((m) => Boolean(m.annotation?.trim())),
);
const activePlayMotifId = computed(() => {
  if (!hasAnyAnnotations.value || !store.isPlaying || !store.activePlayNoteId) return null;
  return layout.value.noteToMotifMap.get(store.activePlayNoteId) ?? null;
});

function handleEmptyAddMotif(role?: VoiceRole) {
  if (!store.isEditing) store.enterEditMode();
  store.addMotif(role);
}
</script>

<template>
  <div
    :class="[
      'relative flex min-h-0 flex-1 flex-col overflow-hidden select-none transition-colors duration-200 [contain:layout_style]',
      frameless ? '' : 'rounded-xl border border-border',
    ]"
    :style="{ backgroundColor: store.canvasBg || 'hsl(var(--canvas-bg))' }"
  >
    <div
      ref="canvasContainerRef"
      :class="[
        'canvas-scroll-hidden relative min-h-0 flex-1 overflow-auto',
        drag.isPanning.value ? 'cursor-grabbing' : '',
      ]"
      @pointerdown="drag.onCanvasPointerDown"
      @wheel="drag.onCanvasWheel"
      @scroll.passive="effects.handleCanvasScroll"
    >
      <!-- 空乐句 / 空动机占位状态 -->
      <CanvasEmptyState
        v-if="!store.activePhraseId"
        mode="no-phrase"
        :has-phrase-tree="store.phraseTree.length > 0"
        :voice-role="store.voiceRole"
        :hide-grid="hideGrid"
        @request-import-midi="emit('requestImportMidi')"
        @request-create-phrase="emit('requestCreatePhrase')"
      />

      <CanvasEmptyState
        v-else-if="store.motifs.length === 0 && store.overlayTracks.length === 0"
        mode="no-motifs"
        :has-phrase-tree="store.phraseTree.length > 0"
        :voice-role="store.voiceRole"
        :hide-grid="hideGrid"
        @request-import-midi="emit('requestImportMidi')"
        @add-motif="handleEmptyAddMotif"
      />

      <!-- 交互式 SVG 与圆形音符画布 -->
      <div
        v-else
        :class="[
          'relative [contain:layout_style]',
          store.isPlaying && store.playEffect === 'ribbon' ? 'canvas-flow-playing' : '',
          store.isPlaying && store.playEffect === 'orb' ? 'canvas-orb-playing' : '',
          store.isPlaying && store.playEffect === 'firefly' ? 'canvas-firefly-playing' : '',
          store.isPlaying && store.playEffect === 'sketch' ? 'canvas-sketch-playing' : '',
          store.isPlaying && store.playEffect === 'constellation' ? 'canvas-constellation-playing' : '',
          store.isPlaying && store.playEffect === 'chime' ? 'canvas-chime-playing' : '',
          store.isPlaying && store.playEffect === 'kite' ? 'canvas-kite-playing' : '',
          store.isPlaying && store.playEffect === 'shaderField' ? 'canvas-shaderfield-playing' : '',
          store.isPlaying && store.playEffect === 'liquidGlass' ? 'canvas-liquidglass-playing' : '',
          store.isPlaying && store.playEffect === 'frostedGlass' ? 'canvas-frostedglass-playing' : '',
          store.isPlaying && store.playEffect === 'prismGlass' ? 'canvas-prismglass-playing' : '',
          store.isPlaying && store.playEffect === 'waterRipple' ? 'canvas-waterripple-playing' : '',
        ]"
        :style="{ width: `${canvasDisplayWidth}px`, height: `${canvasDisplayHeight}px` }"
      >
        <!-- 编辑模式可交互动机区域背景块 -->
        <template v-if="store.isEditing">
          <div
            v-for="hdr in visibleMotifHeaders"
            v-show="!(dragging?.type === 'motif' && dragging.moved && dragging.id === hdr.motif.id)"
            :key="`region-${hdr.motif.id}`"
            class="absolute z-0 cursor-default rounded-2xl border transition-[background-color,border-color,opacity] duration-150"
            :style="{
              left: `${hdr.x - 6}px`,
              width: `${hdr.width + 12}px`,
              top: `${mainRegionBounds.top}px`,
              height: `${mainRegionBounds.height}px`,
              borderColor: drag.hoveredMotifId.value === hdr.motif.id ? `${hdr.motif.group_color}55` : 'transparent',
              backgroundColor: drag.hoveredMotifId.value === hdr.motif.id ? `${hdr.motif.group_color}0e` : 'transparent',
            }"
            title="轻点编辑动机 · 拖动框选音符 · 长按拖动调整顺序"
            @pointerenter="drag.hoveredMotifId.value = hdr.motif.id"
            @pointerleave="drag.hoveredMotifId.value = drag.hoveredMotifId.value === hdr.motif.id ? null : drag.hoveredMotifId.value"
            @pointerdown="drag.onMotifRegionPointerDown($event, hdr.motif)"
          />
        </template>

        <!-- 背景 WebGL 着色器 + 视口窗口化 SVG 图层 -->
        <CanvasBackdropSvg
          :hide-grid="props.hideGrid"
          :svg-window="svgWindow"
          :canvas-display-height="canvasDisplayHeight"
          :zoom-metrics="zoomMetrics"
          :horizontal-grid-ys="horizontalGridYs"
          :motif-headers="layout.motifHeaders"
          :ghost-contours="layout.ghostContours"
          :visible-overlay-lanes="visibleOverlayLanes"
          :visible-drum-axes="visibleDrumAxes"
          :visible-drum-stems="visibleDrumStems"
          :visible-motif-contours="visibleMotifContours"
          :visible-interval-segments="visibleIntervalSegments"
          :orb-tracks="effects.orbTracks.value"
          :uses-lit-contour="effects.usesLitContour.value"
          :dragging="dragging"
          :settling-motif="drag.settlingMotif.value"
          :flip-offsets="drag.flipOffsets.value"
          :flip-active="drag.flipActive.value"
          :get-motif-motion-style="drag.getMotifMotionStyle"
          :register-shader-canvas="effects.registerShaderCanvas"
          :register-contour-lit-el="effects.registerContourLitEl"
          :register-axis-lit-el="effects.registerAxisLitEl"
          :register-spark-el="effects.registerSparkEl"
          :register-sketch-nib-el="effects.registerSketchNibEl"
          :register-stem-el="effects.registerStemEl"
          :register-constellation-arc-slot-el="effects.registerConstellationArcSlotEl"
          :register-water-ripple-slot-el="effects.registerWaterRippleSlotEl"
        />

        <!-- 拖拽动机时的凹槽目标插槽与浮起实体卡片 -->
        <template v-if="(dragging?.type === 'motif' && dragging.moved) || drag.settlingMotif.value">
          <template v-for="(hdr, hdrIdx) in layout.motifHeaders" :key="`drag-bg-${hdr.motif.id}`">
            <div
              v-if="dragging?.type === 'motif' && dragging.moved && dragging.id === hdr.motif.id"
              class="pointer-events-none absolute z-0 rounded-2xl border-2 border-dashed transition-all duration-150"
              :style="{
                left: `${hdr.x - 10}px`,
                width: `${hdr.width + 20}px`,
                top: `${mainRegionBounds.top}px`,
                height: `${mainRegionBounds.height}px`,
                borderColor: `${hdr.motif.group_color}88`,
                backgroundColor: `${hdr.motif.group_color}0f`,
                boxShadow: 'inset 0 2px 10px rgba(0, 0, 0, 0.18)',
              }"
            >
              <span
                class="absolute -bottom-0.5 left-1/2 -translate-x-1/2 translate-y-1/2 rounded-full px-2.5 py-0.5 text-[10px] font-semibold text-white shadow-sm"
                :style="{ backgroundColor: hdr.motif.group_color }"
              >
                落位：第 {{ hdrIdx + 1 }} 位 / 共 {{ layout.motifHeaders.length }} 组
              </span>
            </div>

            <div
              v-if="
                (dragging?.type === 'motif' && dragging.moved && dragging.id === hdr.motif.id) ||
                drag.settlingMotif.value?.id === hdr.motif.id
              "
              class="pointer-events-none absolute z-15 rounded-2xl border backdrop-blur-sm"
              :style="{
                left: `${hdr.x - 10}px`,
                width: `${hdr.width + 20}px`,
                top: `${mainRegionBounds.top}px`,
                height: `${mainRegionBounds.height}px`,
                borderColor: `${hdr.motif.group_color}aa`,
                backgroundColor: `${hdr.motif.group_color}14`,
                boxShadow:
                  drag.settlingMotif.value?.id === hdr.motif.id && drag.settlingMotif.value.active
                    ? '0 0 0 rgba(0, 0, 0, 0)'
                    : `0 22px 44px rgba(0, 0, 0, 0.36), 0 0 0 1px ${hdr.motif.group_color}44`,
                opacity: drag.settlingMotif.value?.id === hdr.motif.id && drag.settlingMotif.value.active ? 0 : 1,
                transform:
                  drag.settlingMotif.value?.id === hdr.motif.id
                    ? drag.settlingMotif.value.active
                      ? 'translate3d(0px, 0px, 0) scale(1)'
                      : `translate3d(${drag.settlingMotif.value.offsetX}px, -10px, 0) scale(1.02)`
                    : `translate3d(${dragging?.dragVisualOffsetX ?? 0}px, -10px, 0) scale(1.02)`,
                transition:
                  drag.settlingMotif.value?.id === hdr.motif.id && drag.settlingMotif.value.active
                    ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out, box-shadow 200ms ease-out'
                    : 'none',
                transformOrigin: 'center center',
              }"
            />
          </template>
        </template>

        <!-- 主音轨标题条 -->
        <div
          v-if="!store.minimalMode && store.overlayLayout === 'split' && store.overlayTracks.length > 0"
          class="pointer-events-none absolute top-0 z-10 flex h-6 items-center gap-2 border-b px-4 text-[11px] font-medium"
          :style="{
            left: `${svgWindow.left}px`,
            width: `${svgWindow.width}px`,
            borderColor: headerIsLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)',
            backgroundColor: headerIsLight ? 'rgba(15, 23, 42, 0.03)' : 'rgba(255, 255, 255, 0.03)',
            color: headerTextColor,
          }"
        >
          <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: store.motifs[0]?.group_color || '#3b82f6' }" />
          <span class="opacity-80">{{ activePhraseTitle }}</span>
          <span class="rounded bg-primary/15 px-1 text-[9.5px] font-medium text-primary">主</span>
        </div>

        <!-- 动机分组标题栏 -->
        <div
          v-for="hdr in store.minimalMode ? [] : visibleMotifHeaders"
          :key="`hdr-${hdr.motif.id}`"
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
          :title="store.isEditing ? '双击修改名称 · 左右拖拽调换动机顺序' : hdr.motif.name"
          :style="{
            left: `${hdr.x}px`,
            width: `${hdr.width}px`,
            ...drag.getMotifMotionStyle(hdr.motif.id, 'color 150ms, opacity 150ms, filter 150ms'),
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
          @pointerdown="drag.onMotifHeaderPointerDown($event, hdr.motif)"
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
            <span class="truncate text-[12.5px] font-medium leading-none tracking-[-0.01em]" :style="{ color: headerTextColor }">
              {{ hdr.motif.name || '未命名动机' }}
            </span>
            <span v-if="hdr.motif.group_name" class="shrink-0 truncate text-[11px] font-normal leading-none opacity-55" :style="{ color: headerTextColor }">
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

        <!-- 水平拖拽音符时的圆形凹槽占位指示 -->
        <template v-if="dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal'">
          <template v-for="item in visibleItems" :key="`note-socket-${item.note.id}`">
            <div
              v-if="dragging.id === item.note.id"
              class="pointer-events-none absolute z-0 rounded-full border-2 border-dashed"
              :style="{
                left: `${item.x}px`,
                top: `${item.y}px`,
                width: `${item.width}px`,
                height: `${item.height}px`,
                borderColor: `${item.color}99`,
                backgroundColor: `${item.color}14`,
                boxShadow: 'inset 0 2px 8px rgba(0, 0, 0, 0.22)',
              }"
            />
          </template>
        </template>

        <!-- 叠加/分屏对比音轨标签与音符节点（v-memo + 视口裁剪） -->
        <CanvasOverlayLanes
          :visible-overlay-lanes="visibleOverlayLanes"
          :svg-window="svgWindow"
          :zoom-metrics="zoomMetrics"
          :long-note-key-set="longNoteKeySet"
          :header-is-light="headerIsLight"
          :header-text-color="headerTextColor"
          :register-note-el="effects.registerNoteEl"
        />

        <!-- 主旋律圆形音符节点 / 鼓组拟声球体（v-memo + 视口裁剪） -->
        <div
          v-for="item in visibleItems"
          :key="item.note.id"
          v-memo="[
            item,
            item.note.lyric,
            longNoteKeySet.has(`m:${item.note.id}`),
            store.isEditing,
            selectedNoteIdSet.has(item.note.id),
            store.selectedNoteIds.length === 1 && store.selectedNoteIds[0] === item.note.id,
            store.isTrackDimmed('main'),
            headerTextColor,
            zoomMetrics.z,
            dragging?.type === 'motif' && dragging.moved && dragging.id !== item.motif.id,
            dragging?.type === 'motif' && dragging.moved && dragging.id === item.motif.id
              ? dragging.dragVisualOffsetX
              : dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal' && dragging.id === item.note.id
                ? dragging.dragVisualOffsetX
                : 0,
            dragging?.type === 'motif-height' && dragging.id === item.motif.id
              ? dragging.dragVisualOffsetY
              : dragging?.type === 'note' &&
                  dragging.noteAxis !== 'horizontal' &&
                  dragging.noteStartHeights?.has(item.note.id)
                ? dragging.dragVisualOffsetY
                : 0,
            drag.settlingMotif.value?.id === item.motif.id ? (drag.settlingMotif.value.active ? 2 : 1) : 0,
            drag.settlingNote.value?.id === item.note.id ? (drag.settlingNote.value.active ? 2 : 1) : 0,
            drag.flipOffsets.value[item.motif.id],
            drag.flipActive.value[item.motif.id],
            drag.noteFlipOffsets.value[item.note.id],
            drag.noteFlipActive.value[item.note.id],
          ]"
          :ref="(el) => effects.registerNoteEl(`m:${item.note.id}`, el)"
          :style="{
            left: `${item.x}px`,
            top: `${item.y}px`,
            width: `${item.width}px`,
            height: `${item.height}px`,
            '--note-ripple-color': item.color,
            '--note-base-opacity':
              dragging?.type === 'motif' && dragging.moved && dragging.id !== item.motif.id
                ? 0.45
                : store.isTrackDimmed('main')
                  ? 0.2
                  : item.drumPart === 'hihat'
                    ? 0.9
                    : 1,
            backgroundColor: item.note.is_rest ? 'hsl(var(--secondary))' : item.imageUrl ? 'transparent' : item.color,
            transform:
              dragging?.type === 'motif' && dragging.moved && dragging.id === item.motif.id
                ? `translate3d(${dragging.dragVisualOffsetX ?? 0}px, -10px, 0)`
                : dragging?.type === 'motif-height' && dragging.id === item.motif.id && dragging.dragVisualOffsetY
                  ? `translate3d(0px, ${dragging.dragVisualOffsetY}px, 0)`
                  : dragging?.type === 'note' &&
                      dragging.noteAxis !== 'horizontal' &&
                      dragging.dragVisualOffsetY &&
                      dragging.noteStartHeights?.has(item.note.id)
                    ? `translate3d(0px, ${dragging.dragVisualOffsetY}px, 0)`
                    : dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal' && dragging.id === item.note.id
                      ? `translate3d(${dragging.dragVisualOffsetX ?? 0}px, -8px, 0) scale(1.08)`
                      : drag.settlingMotif.value?.id === item.motif.id
                        ? drag.settlingMotif.value.active
                          ? 'translate3d(0px, 0px, 0)'
                          : `translate3d(${drag.settlingMotif.value.offsetX}px, -10px, 0)`
                        : drag.settlingNote.value?.id === item.note.id
                          ? drag.settlingNote.value.active
                            ? 'translate3d(0px, 0px, 0) scale(1)'
                            : `translate3d(${drag.settlingNote.value.offsetX}px, -8px, 0) scale(1.08)`
                          : drag.flipOffsets.value[item.motif.id]
                            ? `translate3d(${drag.flipOffsets.value[item.motif.id]}px, 0, 0)`
                            : drag.noteFlipOffsets.value[item.note.id]
                              ? `translate3d(${drag.noteFlipOffsets.value[item.note.id]}px, 0, 0)`
                              : undefined,
            transition:
              drag.settlingMotif.value?.id === item.motif.id && drag.settlingMotif.value.active
                ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
                : drag.settlingNote.value?.id === item.note.id && drag.settlingNote.value.active
                  ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : drag.flipActive.value[item.motif.id] || drag.noteFlipActive.value[item.note.id]
                    ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                    : (dragging?.type === 'motif' && dragging.moved && dragging.id === item.motif.id) ||
                        (dragging?.type === 'motif-height' && dragging.id === item.motif.id) ||
                        (dragging?.type === 'note' && dragging.noteStartHeights?.has(item.note.id)) ||
                        (dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal' && dragging.id === item.note.id)
                      ? 'none'
                      : undefined,
          }"
          :class="[
            'canvas-note-node group absolute flex flex-col items-center justify-center rounded-full text-white',
            item.voiceRole === 'drums' ? 'note-role-drums' : '',
            item.drumPart ? `note-drum-${item.drumPart}` : '',
            longNoteKeySet.has(`m:${item.note.id}`) ? 'note-node-long' : '',
            item.imageUrl ? 'note-has-image' : 'shadow-md',
            dragging?.type === 'motif' && dragging.moved && dragging.id === item.motif.id
              ? item.imageUrl ? 'z-20' : 'z-20 shadow-xl'
              : dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal' && dragging.id === item.note.id
                ? item.imageUrl ? 'z-30 cursor-grabbing' : 'z-30 cursor-grabbing shadow-2xl'
                : '',
            store.isEditing ? 'cursor-ns-resize' : 'cursor-pointer',
            selectedNoteIdSet.has(item.note.id)
              ? 'z-20 ring-2 ring-primary ring-offset-2 ring-offset-background'
              : 'hover:scale-105 hover:brightness-110',
            item.note.is_rest ? 'border border-dashed border-border text-muted-foreground' : '',
          ]"
          @pointerdown="drag.onNotePointerDown($event, item)"
          @click.stop
        >
          <template v-if="item.imageUrl">
            <img :src="item.imageUrl" alt="" aria-hidden="true" draggable="false" decoding="async" class="note-img-echo pointer-events-none absolute inset-0 h-full w-full rounded-full object-cover" />
            <img :src="item.imageUrl" alt="" draggable="false" decoding="async" class="pointer-events-none absolute inset-0 h-full w-full rounded-full object-cover" />
          </template>

          <div
            :class="[
              'pointer-events-none absolute left-1/2 z-10 flex w-9 -translate-x-1/2 flex-col items-center font-mono leading-none',
              item.labelAbove ? 'bottom-[calc(100%+4px)]' : 'top-[calc(100%+4px)]',
            ]"
            :style="{ color: headerTextColor }"
          >
            <div class="mb-[1.5px] flex flex-col items-center justify-end gap-[1.5px]" :style="{ minHeight: `${zoomMetrics.octaveDotPx}px` }">
              <template v-if="item.displayOctaveOffset > 0 && !item.note.is_rest">
                <span v-for="dotIdx in item.displayOctaveOffset" :key="`hi-${dotIdx}`" class="shrink-0 rounded-full bg-current opacity-85" :style="{ width: `${zoomMetrics.octaveDotPx}px`, height: `${zoomMetrics.octaveDotPx}px` }" />
              </template>
            </div>
            <div class="flex items-center justify-center whitespace-nowrap font-bold leading-none opacity-90" :style="{ fontSize: `${zoomMetrics.labelFontPx}px`, height: `${zoomMetrics.labelFontPx + 1}px` }">
              <span>{{ item.displayLabel }}</span>
            </div>
            <div class="mt-[1.5px] flex flex-col items-center justify-start gap-[1.5px]" :style="{ minHeight: `${zoomMetrics.octaveDotPx}px` }">
              <template v-if="item.displayOctaveOffset < 0 && !item.note.is_rest">
                <span v-for="dotIdx in -item.displayOctaveOffset" :key="`lo-${dotIdx}`" class="shrink-0 rounded-full bg-current opacity-85" :style="{ width: `${zoomMetrics.octaveDotPx}px`, height: `${zoomMetrics.octaveDotPx}px` }" />
              </template>
            </div>
          </div>

          <template
            v-if="
              store.isEditing &&
              store.selectedNoteIds.length === 1 &&
              store.selectedNoteIds[0] === item.note.id &&
              !(dragging?.type === 'note' && dragging.moved && dragging.noteAxis === 'horizontal')
            "
          >
            <a-tooltip title="在前面插入音符 (Shift+Enter)" placement="top">
              <a-button size="small" shape="circle" aria-label="在前面插入音符" class="!absolute -left-[38px] top-1/2 z-30 -translate-y-1/2 shadow-md" @pointerdown.stop @click.stop="store.addNoteBeforeSelection()">
                <template #icon><PlusOutlined class="text-[11px]" /></template>
              </a-button>
            </a-tooltip>
            <a-tooltip title="在后面追加音符 (Enter)" placement="top">
              <a-button size="small" shape="circle" aria-label="在后面追加音符" class="!absolute -right-[38px] top-1/2 z-30 -translate-y-1/2 shadow-md" @pointerdown.stop @click.stop="store.addNoteAfterSelection()">
                <template #icon><PlusOutlined class="text-[11px]" /></template>
              </a-button>
            </a-tooltip>
          </template>

          <span
            v-if="item.note.lyric"
            class="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-muted-foreground"
            :style="{ top: `calc(100% + ${28 + Math.max(0, -item.displayOctaveOffset - 1) * 5}px)` }"
          >
            {{ item.note.lyric }}
          </span>
        </div>

        <!-- 动机教学/舞台批注气泡 -->
        <template v-for="hdr in store.minimalMode ? [] : visibleMotifHeaders" :key="`ann-${hdr.motif.id}`">
          <Transition name="panel-fade-up">
            <div
              v-if="store.showAnnotations && hdr.motif.annotation?.trim() && activePlayMotifId === hdr.motif.id"
              :class="[
                'pointer-events-none absolute z-40 max-w-[260px] rounded-xl border px-3 py-1.5 text-xs font-medium shadow-xl',
                store.overlayLayout === 'split' && store.overlayTracks.length > 0 ? 'top-[62px]' : 'top-12',
                dragging?.type === 'motif' && dragging.moved && dragging.id !== hdr.motif.id ? 'opacity-55' : '',
              ]"
              :style="{
                left: `${hdr.x}px`,
                borderColor: hdr.motif.group_color || 'hsl(var(--primary))',
                backgroundColor: headerIsLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.94)',
                color: headerIsLight ? '#0f172a' : '#f8fafc',
                boxShadow: `0 10px 28px rgba(0, 0, 0, 0.25), 0 0 0 1px ${hdr.motif.group_color}44`,
                ...drag.getMotifMotionStyle(hdr.motif.id),
              }"
            >
              <div class="flex items-center gap-1.5">
                <span class="h-2 w-2 shrink-0 animate-pulse rounded-full" :style="{ backgroundColor: hdr.motif.group_color }" />
                <span class="leading-snug">{{ hdr.motif.annotation }}</span>
              </div>
            </div>
          </Transition>
          <div
            v-if="store.showAnnotations && hdr.motif.annotation?.trim() && activePlayMotifId !== hdr.motif.id"
            :class="[
              'pointer-events-none absolute z-30 max-w-[220px] truncate rounded-md border border-border/50 bg-card/85 px-2 py-0.5 text-[10.5px] text-muted-foreground',
              store.overlayLayout === 'split' && store.overlayTracks.length > 0 ? 'top-[62px]' : 'top-12',
              dragging?.type === 'motif' && dragging.moved && dragging.id === hdr.motif.id ? 'z-40' : '',
              dragging?.type === 'motif' && dragging.moved && dragging.id !== hdr.motif.id ? 'opacity-55' : '',
            ]"
            :style="{ left: `${hdr.x}px`, ...drag.getMotifMotionStyle(hdr.motif.id) }"
          >
            💬 {{ hdr.motif.annotation }}
          </div>
        </template>

        <!-- 前景窗口化 SVG 图层（z-30 严格高于播放态音符球） -->
        <CanvasForegroundSvg
          :svg-window="svgWindow"
          :canvas-display-height="canvasDisplayHeight"
          :zoom-metrics="zoomMetrics"
          :orb-tracks="effects.orbTracks.value"
          :register-orb-el="effects.registerOrbEl"
          :register-orb-trail-el="effects.registerOrbTrailEl"
          :register-orb-melt-el="effects.registerOrbMeltEl"
          :register-orb-melt-clip-el="effects.registerOrbMeltClipEl"
          :register-firefly-el="effects.registerFireflyEl"
          :register-constellation-star-el="effects.registerConstellationStarEl"
          :register-chime-pin-el="effects.registerChimePinEl"
          :register-kite-el="effects.registerKiteEl"
        />

        <!-- 框选矩形选框 -->
        <div
          v-if="drag.marqueeRect.value && (drag.marqueeRect.value.width >= 4 || drag.marqueeRect.value.height >= 4)"
          class="pointer-events-none absolute z-30 rounded border border-primary bg-primary/15"
          :style="{
            left: `${drag.marqueeRect.value.x}px`,
            top: `${drag.marqueeRect.value.y}px`,
            width: `${drag.marqueeRect.value.width}px`,
            height: `${drag.marqueeRect.value.height}px`,
          }"
        />
      </div>
    </div>

    <!-- 底部停靠长乐句缩略图导航栏 -->
    <MelodyMinimap
      v-if="showMinimap"
      ref="minimapCompRef"
      :items="layout.items"
      :motif-headers="layout.motifHeaders"
      :overlay-lanes="layout.overlayLanes"
      :total-width="layout.totalWidth"
      :total-height="layout.totalHeight"
      :scroll-left="scrollLeft"
      :viewport-width="viewportWidth"
      :container-scroll-width="containerScrollWidth"
      :note-size="zoomMetrics.noteSize"
      :motif-gap-x="zoomMetrics.motifGapX"
      :base-top-offset="zoomMetrics.baseTopOffset"
      :max-height="MAX_HEIGHT"
      :height-step-px="zoomMetrics.heightStepPx"
      @scrub="drag.handleMinimapScrub"
    />
  </div>
</template>

<style scoped>
.canvas-scroll-hidden {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.canvas-scroll-hidden::-webkit-scrollbar {
  display: none;
}
</style>
