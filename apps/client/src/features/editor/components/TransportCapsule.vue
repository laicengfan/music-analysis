<script setup lang="ts">
/**
 * 底部悬浮 DAW 播控胶囊组件：
 * 整合播放/停止/重播/从头播、可点击定位的播放进度条、倍速调节、节拍器、主轨乐器音色选择、
 * 声部叠加开关、显示设置入口及全屏禅模式/录屏触发按钮。
 */
import { computed, ref } from 'vue';
import { Check, KeyboardMusic, Play, RotateCcw, SkipBack, Square } from 'lucide-vue-next';
import { useEditorStore } from '../stores/editorStore';
import { INSTRUMENT_OPTIONS } from '../audio/AudioEngine';

const SPEED_OPTIONS = [
  { label: '0.5x', desc: '半速', value: 0.5 },
  { label: '0.75x', desc: '慢速', value: 0.75 },
  { label: '1.0x', desc: '原速', value: 1 },
  { label: '1.25x', desc: '偏快', value: 1.25 },
  { label: '1.5x', desc: '加速', value: 1.5 },
];

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const store = useEditorStore();
const trackRef = ref<HTMLElement | null>(null);
const hoverPct = ref<number | null>(null);
const isDragging = ref(false);
const dragPct = ref<number | null>(null);
const speedOpen = ref(false);
const instrumentOpen = ref(false);

const formattedSpeed = computed(() =>
  Number.isInteger(store.speed) ? `${store.speed.toFixed(1)}x` : `${store.speed}x`,
);

const currentInstrumentLabel = computed(
  () => INSTRUMENT_OPTIONS.find((o) => o.id === store.instrument)?.label ?? '音色',
);

function selectSpeed(val: number) {
  store.speed = val;
  speedOpen.value = false;
  (document.activeElement as HTMLElement | null)?.blur?.();
}

function selectInstrument(id: (typeof INSTRUMENT_OPTIONS)[number]['id']) {
  store.setInstrument(id);
  instrumentOpen.value = false;
  (document.activeElement as HTMLElement | null)?.blur?.();
}

function blurTarget(e: MouseEvent) {
  (e.currentTarget as HTMLElement | null)?.blur?.();
}

const idlePlayNoteCount = computed(
  () =>
    store.timeline.notes.filter(
      (n) => store.isEditing || (!n.isSustain && Boolean(n.pitch || n.drumPart)),
    ).length,
);

const selectedPlayIndex = computed(() => {
  const id = store.primaryNoteId;
  if (!id) return -1;
  return store.visiblePlayNoteIndexMap.get(id) ?? -1;
});

const selectedProgressPct = computed(() => {
  const total = store.visiblePlayNoteIds.length;
  const idx = selectedPlayIndex.value;
  if (idx < 0 || total <= 0) return 0;
  return Math.max(0, Math.min(100, ((idx + 1) / total) * 100));
});

const playProgressPct = computed(() => {
  if (isDragging.value && dragPct.value !== null) return dragPct.value;
  if (!store.isPlaying || !store.playProgressText) {
    return selectedProgressPct.value;
  }
  const parts = store.playProgressText.split('/').map((s) => Number(s.trim()));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1]) || parts[1] <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, (parts[0] / parts[1]) * 100));
});

const idleCounterText = computed(() => {
  const total = store.visiblePlayNoteIds.length || idlePlayNoteCount.value;
  if (selectedPlayIndex.value >= 0 && total > 0) {
    return `${selectedPlayIndex.value + 1} / ${total}`;
  }
  return `0 / ${idlePlayNoteCount.value}`;
});

const previewPct = computed(() => (isDragging.value ? dragPct.value : hoverPct.value));

const activePlayAccentColor = computed(() => {
  const activeId = store.activePlayNoteId;
  if (store.isPlaying && activeId) {
    const mapped = store.noteColorMap.get(activeId);
    if (mapped) return mapped;
  }
  return store.motifs[0]?.group_color || '#3b82f6';
});

const motifProgressTicks = computed(() => {
  const counts: Array<{ name: string; count: number; color: string; firstNoteId: string | null }> = [];
  let total = 0;
  for (const m of store.motifs) {
    const visibleNotes = m.notes.filter((n) => store.isEditing || (!n.is_rest && !n.is_sustain));
    const c = visibleNotes.length;
    if (c > 0) {
      counts.push({
        name: m.name || '动机',
        count: c,
        color: m.group_color || '#3b82f6',
        firstNoteId: visibleNotes[0]?.id ?? null,
      });
      total += c;
    }
  }
  if (counts.length <= 1 || counts.length > 10 || total === 0) return [];
  const ticks: Array<{ pct: number; name: string; color: string; firstNoteId: string | null }> = [];
  let acc = 0;
  let prevPct = 0;
  for (let i = 0; i < counts.length - 1; i++) {
    acc += counts[i].count;
    const pct = (acc / total) * 100;
    // 紧凑进度条上若任意刻度间距过窄（约 <10px），自动隐藏刻度避免拥挤
    if (pct - prevPct < 8 || 100 - pct < 8) return [];
    prevPct = pct;
    ticks.push({
      pct,
      name: counts[i + 1].name,
      color: counts[i + 1].color,
      firstNoteId: counts[i + 1].firstNoteId,
    });
  }
  return ticks;
});

function getNoteIndexAtPct(pct: number): number {
  const ids = store.visiblePlayNoteIds;
  if (ids.length === 0) return -1;
  const clamped = Math.max(0, Math.min(1, pct / 100));
  return Math.max(0, Math.min(ids.length - 1, Math.round(clamped * (ids.length - 1))));
}

function getMotifNameForNoteId(noteId: string): string {
  for (const m of store.motifs) {
    if (m.notes.some((n) => n.id === noteId)) {
      return m.name || '动机';
    }
  }
  return '';
}

const hasPlayable = computed(() => store.hasPlayableNotes || store.overlayTracks.length > 0);
const isSeekDisabled = computed(() => props.disabled || !hasPlayable.value || store.visiblePlayNoteIds.length === 0);

const hoverTooltip = computed(() => {
  if (!hasPlayable.value) return '当前乐句暂无可播放音符';
  const pct = previewPct.value;
  if (pct === null) return '';
  const ids = store.visiblePlayNoteIds;
  if (ids.length === 0) return '';
  const idx = getNoteIndexAtPct(pct);
  if (idx < 0) return '';
  const motifName = getMotifNameForNoteId(ids[idx]);
  return motifName ? `跳至第 ${idx + 1} 音 · ${motifName}` : `跳至第 ${idx + 1} 音`;
});

function computePctFromClientX(clientX: number): number | null {
  const el = trackRef.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return null;
  return Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
}

function commitSeekAtPct(pct: number | null) {
  if (props.disabled || pct === null) return;
  const ids = store.visiblePlayNoteIds;
  if (ids.length === 0) return;
  const idx = getNoteIndexAtPct(pct);
  const targetId = idx >= 0 ? ids[idx] : null;
  if (!targetId) return;
  void store.seekAndPlay(targetId);
}

function handleTrackMove(e: MouseEvent) {
  if (isSeekDisabled.value) {
    hoverPct.value = null;
    return;
  }
  hoverPct.value = computePctFromClientX(e.clientX);
}

function handleTrackLeave() {
  if (!isDragging.value) {
    hoverPct.value = null;
  }
}

function handlePointerDown(e: PointerEvent) {
  if (e.button !== 0 || isSeekDisabled.value) return;
  const pct = computePctFromClientX(e.clientX);
  if (pct === null) return;
  isDragging.value = true;
  dragPct.value = pct;
  hoverPct.value = pct;
  const target = e.currentTarget as HTMLElement | null;
  target?.setPointerCapture?.(e.pointerId);
}

function handlePointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const pct = computePctFromClientX(e.clientX);
  if (pct === null) return;
  dragPct.value = pct;
  hoverPct.value = pct;
}

function handlePointerUp(e: PointerEvent) {
  if (!isDragging.value) return;
  const finalPct = computePctFromClientX(e.clientX) ?? dragPct.value;
  isDragging.value = false;
  dragPct.value = null;
  const target = e.currentTarget as HTMLElement | null;
  if (target?.hasPointerCapture?.(e.pointerId)) {
    target.releasePointerCapture(e.pointerId);
  }
  commitSeekAtPct(finalPct);
}

function handlePointerCancel() {
  isDragging.value = false;
  dragPct.value = null;
  hoverPct.value = null;
}

function handleTickClick(firstNoteId: string | null) {
  if (props.disabled || !firstNoteId) return;
  void store.seekAndPlay(firstNoteId);
}
</script>

<template>
  <!-- 轻平精确播控胶囊（平底基底 + 轻盈光晕环） -->
  <div
    data-onboarding="transport-capsule"
    :class="[
      'group/transport inline-flex h-8 shrink-0 items-center gap-2 justify-self-center rounded-full border border-border/80 bg-secondary/60 pl-1.5 pr-3 transition-all duration-200',
      disabled ? 'pointer-events-none opacity-45' : '',
    ]"
    :style="
      store.isPlaying
        ? {
            borderColor: `${activePlayAccentColor}88`,
            backgroundColor: `color-mix(in srgb, ${activePlayAccentColor} 8%, transparent)`,
            boxShadow: `0 0 0 3px ${activePlayAccentColor}14, 0 2px 10px ${activePlayAccentColor}1f`,
          }
        : {
            boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
          }
    "
  >
    <a-tooltip
      :title="
        !hasPlayable
          ? '当前乐句暂无可播放音符'
          : store.isPlaying
            ? store.replayTooltip
            : store.primaryNoteId
              ? '回到开头并从头播放'
              : '从头播放'
      "
    >
      <button
        type="button"
        :disabled="disabled || !hasPlayable"
        class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted-foreground outline-none transition-colors hover:bg-accent/80 hover:text-foreground focus:outline-none focus-visible:outline-none active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
        @mousedown.prevent
        @click="blurTarget($event); store.isPlaying ? store.replayPlayback() : store.playFromBeginning()"
      >
        <RotateCcw v-if="store.isPlaying" class="h-3.5 w-3.5" />
        <SkipBack v-else class="h-3.5 w-3.5" />
      </button>
    </a-tooltip>

    <a-tooltip
      :title="
        !hasPlayable
          ? '当前乐句暂无可播放音符'
          : store.isPlaying
            ? '停止播放 (Space)'
            : store.primaryNoteId
              ? '从当前选中音符起播 (Space)'
              : '从头播放 (Space)'
      "
    >
      <div class="relative flex shrink-0 items-center justify-center">
        <button
          type="button"
          :disabled="disabled || !hasPlayable"
          class="relative z-10 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 text-white outline-none transition-transform duration-150 hover:opacity-90 focus:outline-none focus-visible:outline-none active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:opacity-40"
          :style="{
            backgroundColor: store.isPlaying ? activePlayAccentColor : '#3b82f6',
            boxShadow: store.isPlaying
              ? `0 1px 6px ${activePlayAccentColor}48`
              : '0 1px 5px rgba(59,130,246,0.28)',
          }"
          @mousedown.prevent
          @click="blurTarget($event); store.togglePlayback(Boolean(store.primaryNoteId))"
        >
          <Square v-if="store.isPlaying" class="h-2.5 w-2.5 fill-current" />
          <Play v-else class="ml-0.5 h-3 w-3 fill-current" />
        </button>
      </div>
    </a-tooltip>

    <span class="h-3.5 w-px shrink-0 bg-border/70" />

    <div class="flex items-center gap-2.5">
      <!-- 5 柱对称实时音频频谱波形（扁平风格） -->
      <div class="flex h-3 items-center gap-[2px]" aria-hidden="true">
        <span
          v-for="(barH, idx) in [45, 78, 100, 78, 45]"
          :key="`wf-${idx}`"
          :class="[
            'w-[2px] rounded-full transition-colors duration-200',
            store.isPlaying ? 'animate-eq-bar' : 'bg-muted-foreground/35',
          ]"
          :style="
            store.isPlaying
              ? {
                  height: `${barH}%`,
                  backgroundColor: activePlayAccentColor,
                  animationDelay: `${Math.abs(idx - 2) * 120}ms`,
                }
              : { height: `${Math.round(barH * 0.45)}%` }
          "
        />
      </div>

      <!-- 支持点击/拖拽且带动机分割刻度的进度条 -->
      <a-tooltip :title="hoverTooltip" placement="bottom">
        <div
          ref="trackRef"
          :class="[
            'group/seek relative flex h-5 w-32 items-center select-none touch-none',
            isSeekDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
          ]"
          role="slider"
          aria-label="点击或拖动进度条跳转播放"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="Math.round(playProgressPct)"
          @mousemove="handleTrackMove"
          @mouseleave="handleTrackLeave"
          @pointerdown="handlePointerDown"
          @pointermove="handlePointerMove"
          @pointerup="handlePointerUp"
          @pointercancel="handlePointerCancel"
        >
          <div class="relative h-[3px] w-full rounded-full bg-border/80 transition-[height] duration-150 group-hover/seek:h-[4px]">
            <!-- 可点击跳转的动机分割刻度 -->
            <span
              v-for="(tick, tIdx) in motifProgressTicks"
              :key="`tick-${tIdx}`"
              :title="`跳至「${tick.name}」`"
              class="absolute top-1/2 z-10 h-2 w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/20 transition-colors group-hover/seek:bg-foreground/35 hover:!bg-primary"
              :style="{ left: `${tick.pct}%` }"
              @pointerdown.stop
              @click.stop="handleTickClick(tick.firstNoteId)"
            />
            <div
              class="relative z-10 h-full rounded-full"
              :class="isDragging ? '' : 'transition-[width] duration-200 ease-out'"
              :style="
                store.isPlaying || isDragging
                  ? {
                      width: `${playProgressPct}%`,
                      backgroundColor: activePlayAccentColor,
                    }
                  : selectedPlayIndex >= 0
                    ? {
                        width: `${playProgressPct}%`,
                        backgroundColor: 'rgba(148, 163, 184, 0.65)',
                      }
                    : { width: '0%' }
              "
            >
              <span
                v-if="(store.isPlaying || isDragging || selectedPlayIndex >= 0) && playProgressPct > 0"
                class="pointer-events-none absolute right-0 top-1/2 z-20 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-white transition-transform duration-150"
                :class="isDragging ? 'scale-125' : ''"
                :style="
                  store.isPlaying || isDragging
                    ? {
                        border: `1.5px solid ${activePlayAccentColor}`,
                        boxShadow: isDragging
                          ? `0 0 0 3px ${activePlayAccentColor}35`
                          : `0 0 0 2px ${activePlayAccentColor}28`,
                      }
                    : {
                        border: '1.5px solid rgba(100, 116, 139, 0.7)',
                        boxShadow: '0 0 0 2px rgba(148, 163, 184, 0.2)',
                      }
                "
              />
            </div>

            <!-- 半透明预览游标光珠（替代细竖线光标） -->
            <span
              v-if="hoverPct !== null && !isDragging"
              class="pointer-events-none absolute top-1/2 z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/75 backdrop-blur-[1px]"
              :style="{
                left: `${hoverPct}%`,
                border: `1.5px solid ${activePlayAccentColor}`,
                opacity: 0.52,
                boxShadow: `0 0 0 2px ${activePlayAccentColor}1f`,
              }"
            />
          </div>
        </div>
      </a-tooltip>

      <span
        class="inline-grid min-w-[42px] place-items-center font-mono text-[11px] font-medium tabular-nums transition-colors duration-200"
        :style="store.isPlaying ? { color: activePlayAccentColor } : undefined"
        :class="store.isPlaying ? '' : 'text-muted-foreground'"
      >
        <span class="invisible col-start-1 row-start-1 select-none" aria-hidden="true">
          {{ store.playProgressMaxText || '00 / 00' }}
        </span>
        <span class="col-start-1 row-start-1">
          {{ store.playProgressText || idleCounterText }}
        </span>
      </span>
    </div>

    <span class="h-3.5 w-px shrink-0 bg-border/70" />

    <!-- DAW 快捷音频控制项（即时生效，无需保存弹窗） -->
    <div class="flex shrink-0 items-center gap-0.5">
      <!-- 节拍器开关 -->
      <a-tooltip :title="store.metronome ? '关闭节拍提示' : '开启节拍提示'">
        <button
          type="button"
          :disabled="disabled"
          aria-label="切换节拍提示"
          :class="[
            'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 outline-none transition-colors focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35',
            store.metronome
              ? 'bg-primary/15 text-primary'
              : 'bg-transparent text-muted-foreground hover:bg-accent/80 hover:text-foreground',
          ]"
          @mousedown.prevent
          @click="blurTarget($event); store.metronome = !store.metronome"
        >
          <svg
            viewBox="0 0 24 24"
            class="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 20h14L14.5 4h-5L5 20Z" />
            <path d="M12 16l6-9" />
            <circle cx="16.5" cy="9.2" r="1.2" fill="currentColor" stroke="none" />
          </svg>
        </button>
      </a-tooltip>

      <!-- 倍速选择器 -->
      <a-popover v-model:open="speedOpen" placement="bottom" trigger="click" :overlay-inner-style="{ padding: '4px' }">
        <template #content>
          <div class="w-28 space-y-0.5 text-xs">
            <button
              v-for="opt in SPEED_OPTIONS"
              :key="opt.value"
              type="button"
              :class="[
                'flex h-7 w-full cursor-pointer items-center justify-between rounded border-0 px-2 text-left transition-colors',
                store.speed === opt.value
                  ? 'bg-primary/15 font-semibold text-primary'
                  : 'bg-transparent text-foreground hover:bg-accent',
              ]"
              @click="selectSpeed(opt.value)"
            >
              <span class="font-mono tabular-nums">{{ opt.label }}</span>
              <span class="text-[10px] text-muted-foreground">{{ opt.desc }}</span>
            </button>
          </div>
        </template>
        <a-tooltip title="播放倍速">
          <button
            type="button"
            :disabled="disabled"
            :class="[
              'flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 px-1.5 font-mono text-[11px] font-medium tabular-nums outline-none transition-colors focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35',
              store.speed !== 1
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : 'bg-transparent text-muted-foreground hover:bg-accent/80 hover:text-foreground',
            ]"
            @mousedown.prevent
          >
            {{ formattedSpeed }}
          </button>
        </a-tooltip>
      </a-popover>

      <!-- 音色乐器选择器 -->
      <a-popover v-model:open="instrumentOpen" placement="bottom" trigger="click" :overlay-inner-style="{ padding: '4px' }">
        <template #content>
          <div class="max-h-72 w-44 space-y-0.5 overflow-y-auto text-xs">
            <button
              v-for="opt in INSTRUMENT_OPTIONS"
              :key="opt.id"
              type="button"
              :class="[
                'flex h-7 w-full cursor-pointer items-center justify-between rounded border-0 px-2 text-left transition-colors',
                store.instrument === opt.id
                  ? 'bg-primary/15 font-medium text-primary'
                  : 'bg-transparent text-foreground hover:bg-accent',
              ]"
              @click="selectInstrument(opt.id)"
            >
              <span class="truncate">{{ opt.label }}</span>
              <Check v-if="store.instrument === opt.id" class="h-3 w-3 shrink-0" />
            </button>
          </div>
        </template>
        <a-tooltip :title="`播放音色：${currentInstrumentLabel}`">
          <button
            type="button"
            :disabled="disabled"
            aria-label="切换播放音色"
            :class="[
              'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 outline-none transition-colors focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35',
              store.instrument !== 'grand_piano'
                ? 'bg-primary/15 text-primary'
                : 'bg-transparent text-muted-foreground hover:bg-accent/80 hover:text-foreground',
            ]"
            @mousedown.prevent
          >
            <KeyboardMusic class="h-3.5 w-3.5" />
          </button>
        </a-tooltip>
      </a-popover>
    </div>
  </div>
</template>
