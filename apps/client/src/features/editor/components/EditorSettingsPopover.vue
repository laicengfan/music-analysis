<script setup lang="ts">
/**
 * 显示与播控设置浮层组件：
 * 提供 12 种播放动效下拉选择（支持播放中热切换即时预览）、画布比例缩放、轮廓线/音程/讲解气泡/极简模式开关、
 * 首调/固定调切换与主音设置、以及自定义画布底色选择器（带防抖自动保存与切乐句取消保护）。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { InfoCircleOutlined } from '@ant-design/icons-vue';
import { MAJOR_KEY_OPTIONS } from '@music-analysis/shared';
import {
  Activity,
  Eye,
  GitCompare,
  MessageSquare,
  Music2,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-vue-next';
import { useEditorStore } from '../stores/editorStore';

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const store = useEditorStore();
const popoverOpen = ref(false);
const hasActivePhrase = computed(() => Boolean(store.activePhraseId));
const isButtonDisabled = computed(() => props.disabled || !hasActivePhrase.value);
const tooltipTitle = computed(() =>
  !hasActivePhrase.value ? '请先选择或新建一个乐句' : '',
);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSavePhraseId: string | null = null;

async function persistSettingsNow(targetPhraseId?: string | null) {
  const phraseId = targetPhraseId ?? pendingSavePhraseId ?? store.activePhraseId;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingSavePhraseId = null;
  if (!phraseId || store.activePhraseId !== phraseId) return;
  try {
    await store.saveCurrentPhraseSettings(phraseId);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存显示设置失败');
  }
}

function scheduleAutoSave(delayMs = 140) {
  const phraseId = store.activePhraseId;
  if (!phraseId) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  pendingSavePhraseId = phraseId;
  if (delayMs <= 0) {
    void persistSettingsNow(phraseId);
    return;
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void persistSettingsNow(phraseId);
  }, delayMs);
}

watch(
  () => store.activePhraseId,
  (nextId, prevId) => {
    if (nextId !== prevId && saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
      pendingSavePhraseId = null;
    }
  },
);

function handleOpenChange(open: boolean) {
  popoverOpen.value = open;
  if (!open && saveTimer !== null) {
    void persistSettingsNow(pendingSavePhraseId);
  }
}

function normalizeHexColor(raw: string, allowShort = true): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
    return withHash.toLowerCase();
  }
  if (allowShort && /^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function hslTokenToHex(token: string): string | null {
  const match = token.trim().match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  if (!match) return null;
  const h = Number(match[1]) % 360;
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function readThemeCanvasBgHex(): string {
  if (typeof window === 'undefined') return '#0c0d12';
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--canvas-bg');
  return hslTokenToHex(raw) ?? '#0c0d12';
}

const defaultCanvasBgHex = ref(readThemeCanvasBgHex());
let themeObserver: MutationObserver | null = null;

onMounted(() => {
  defaultCanvasBgHex.value = readThemeCanvasBgHex();
  themeObserver = new MutationObserver(() => {
    defaultCanvasBgHex.value = readThemeCanvasBgHex();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });
});

onUnmounted(() => {
  themeObserver?.disconnect();
  themeObserver = null;
  if (saveTimer !== null) {
    void persistSettingsNow(pendingSavePhraseId);
  }
});

const hexInput = ref(store.canvasBg || '');

watch(
  () => store.canvasBg,
  (val) => {
    hexInput.value = val || '';
  },
);

const pickerColor = computed(() => normalizeHexColor(store.canvasBg) ?? defaultCanvasBgHex.value);
const displayedHexValue = computed(() => hexInput.value || defaultCanvasBgHex.value);

function handlePickerColorInput(val: string) {
  store.setCanvasBg(val);
  scheduleAutoSave(260);
}

function handleHexInput(val: string) {
  hexInput.value = val;
  const normalized = normalizeHexColor(val, false);
  if (normalized) {
    store.setCanvasBg(normalized);
    scheduleAutoSave(260);
  }
}

function commitHexInput() {
  const trimmed = hexInput.value.trim();
  if (!trimmed) {
    store.setCanvasBg('');
    hexInput.value = '';
    scheduleAutoSave(0);
    return;
  }
  const normalized = normalizeHexColor(trimmed, true);
  if (normalized) {
    store.setCanvasBg(normalized);
    hexInput.value = normalized;
    scheduleAutoSave(0);
  } else {
    hexInput.value = store.canvasBg || '';
  }
}

function clearCanvasBg() {
  store.setCanvasBg('');
  scheduleAutoSave(0);
}

const playEffectOptions = [
  {
    label: '简约基础',
    options: [
      { label: '水波 · 涟漪散开', value: 'waterRipple' },
      { label: '流光 · 基础丝带', value: 'ribbon' },
      { label: '音盒 · 悬浮弹簧', value: 'chime' },
    ],
  },
  {
    label: '灵动轨迹',
    options: [
      { label: '光珠 · 轻快弹跳', value: 'orb' },
      { label: '纸鸢 · 气流双丝', value: 'kite' },
      { label: '萤火 · 失重曳光', value: 'firefly' },
    ],
  },
  {
    label: '光影氛围',
    options: [
      { label: '绘谱 · 落笔勾勒', value: 'sketch' },
      { label: '星轨 · 极简轻唤', value: 'constellation' },
      { label: '光雾 · 柔融晕染', value: 'shaderField' },
      { label: '液玻 · 折射流光', value: 'liquidGlass' },
      { label: '液玻 · 霜玉空间', value: 'frostedGlass' },
      { label: '液玻 · 虹彩棱镜', value: 'prismGlass' },
    ],
  },
];

const zoomOptions = [
  { label: '75% · 多轨全景', value: 0.75 },
  { label: '85% · 紧凑视野', value: 0.85 },
  { label: '100% · 标准', value: 1 },
  { label: '125% · 剪辑放大', value: 1.25 },
  { label: '150% · 特写高清', value: 1.5 },
];

const notationModeOptions = [
  { label: '固定调', value: 'fixed' },
  { label: '首调', value: 'movable' },
];

const keySelectOptions = MAJOR_KEY_OPTIONS.map((k) => ({
  label: k.label,
  value: k.value,
}));

const defaultProjectKey = computed(() => store.project?.key_signature || 'C');

const hasCustomDisplay = computed(
  () =>
    store.showIntervals ||
    store.minimalMode ||
    !store.showContour ||
    store.playEffect !== 'waterRipple' ||
    store.canvasZoom !== 1 ||
    !store.showAnnotations ||
    store.notationMode !== 'movable' ||
    store.keySignature !== defaultProjectKey.value ||
    Boolean(store.canvasBg) ||
    Object.keys(store.motifGhosts).length > 0,
);

function toggleContour() {
  store.showContour = !store.showContour;
  scheduleAutoSave();
}

function toggleIntervals() {
  store.showIntervals = !store.showIntervals;
  scheduleAutoSave();
}

function toggleAnnotations() {
  store.showAnnotations = !store.showAnnotations;
  scheduleAutoSave();
}

function toggleMinimalMode() {
  store.minimalMode = !store.minimalMode;
  scheduleAutoSave();
}

function resetDefaults() {
  store.showContour = true;
  store.playEffect = 'waterRipple';
  store.canvasZoom = 1;
  store.showIntervals = false;
  store.showAnnotations = true;
  store.minimalMode = false;
  store.notationMode = 'movable';
  store.keySignature = defaultProjectKey.value;
  store.setCanvasBg('');
  if (Object.keys(store.motifGhosts).length > 0) {
    store.clearMotifGhost();
  }
  scheduleAutoSave(0);
}
</script>

<template>
  <a-popover
    :open="isButtonDisabled ? false : popoverOpen"
    placement="bottomRight"
    trigger="click"
    @open-change="(next: boolean) => !isButtonDisabled && handleOpenChange(next)"
  >
    <template #content>
      <div class="w-[292px] space-y-2 py-0.5 text-[13px]">
        <!-- 分组 1：显示开关项 -->
        <div class="space-y-0.5">
          <button
            type="button"
            class="flex h-8 w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 text-left text-[13px] text-foreground transition-colors hover:bg-accent/60"
            @click="toggleContour"
          >
            <span class="flex items-center gap-2">
              <Activity class="h-3.5 w-3.5 text-primary" />
              <span>旋律轮廓</span>
              <a-tooltip title="在音符球之间绘制旋律起伏连线，直观呈现音高走势">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-switch :checked="store.showContour" class="pointer-events-none" />
          </button>

          <button
            type="button"
            class="flex h-8 w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 text-left text-[13px] text-foreground transition-colors hover:bg-accent/60"
            @click="toggleIntervals"
          >
            <span class="flex items-center gap-2">
              <TrendingUp class="h-3.5 w-3.5 text-amber-500" />
              <span>音程跨度</span>
              <a-tooltip title="在连线中点标注半音差值，并以虚线和琥珀色高亮大跳音程">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-switch :checked="store.showIntervals" class="pointer-events-none" />
          </button>

          <button
            type="button"
            class="flex h-8 w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 text-left text-[13px] text-foreground transition-colors hover:bg-accent/60"
            @click="toggleAnnotations"
          >
            <span class="flex items-center gap-2">
              <MessageSquare class="h-3.5 w-3.5 text-primary" />
              <span>讲解气泡</span>
              <a-tooltip title="播放进入对应动机时，自动浮现该动机的文字讲解提示">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-switch :checked="store.showAnnotations" class="pointer-events-none" />
          </button>

          <button
            type="button"
            class="flex h-8 w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 text-left text-[13px] text-foreground transition-colors hover:bg-accent/60"
            @click="toggleMinimalMode"
          >
            <span class="flex items-center gap-2">
              <Sparkles class="h-3.5 w-3.5 text-primary" />
              <span>极简模式</span>
              <a-tooltip title="隐藏所有声部与动机文字标题，并压缩纵向留白以纯净展示音形">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-switch :checked="store.minimalMode" class="pointer-events-none" />
          </button>

          <template v-if="Object.keys(store.motifGhosts).length > 0">
            <div class="mx-1 my-1 border-t border-border/50" />
            <div class="flex items-center justify-between gap-1.5 rounded-md px-1 hover:bg-accent/60">
              <button
                type="button"
                class="flex h-8 flex-1 cursor-pointer items-center justify-between border-0 bg-transparent px-1 text-left text-[13px] text-foreground"
                @click="store.showGhostOverlay = !store.showGhostOverlay"
              >
                <span class="flex items-center gap-2">
                  <GitCompare class="h-3.5 w-3.5 text-primary" />
                  <span>幽灵对比</span>
                  <a-tooltip title="保留上下翻转或左右翻转前的原形虚线轮廓，便于对比形态变化">
                    <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
                  </a-tooltip>
                </span>
                <a-switch :checked="store.showGhostOverlay" class="pointer-events-none" />
              </button>
              <a-button size="small" type="link" danger class="h-auto px-1 text-xs" @click="store.clearMotifGhost()">
                清除
              </a-button>
            </div>
          </template>
        </div>

        <!-- 分组 2：下拉与选择器控件组合 -->
        <div class="space-y-0.5 border-t border-border/50 pt-1.5">
          <div class="flex h-8 items-center justify-between gap-2 rounded-md px-2 transition-colors hover:bg-accent/60">
            <span class="flex shrink-0 items-center gap-2 text-[13px] text-foreground">
              <Zap class="h-3.5 w-3.5 text-amber-500" />
              <span>播放动效</span>
              <a-tooltip title="按视觉风格分为三组：简约基础、灵动轨迹、光影氛围">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-select
              v-model:value="store.playEffect"
              :options="playEffectOptions"
              size="small"
              class="w-[164px]"
              :dropdown-match-select-width="210"
              :list-height="400"
              @change="scheduleAutoSave()"
            />
          </div>

          <div class="flex h-8 items-center justify-between gap-2 rounded-md px-2 transition-colors hover:bg-accent/60">
            <span class="flex shrink-0 items-center gap-2 text-[13px] text-foreground">
              <Search class="h-3.5 w-3.5 text-primary" />
              <span>画布缩放</span>
              <a-tooltip title="画布等比例矢量高清缩放，不改变旋律线条比例与音符间距">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <a-select
              v-model:value="store.canvasZoom"
              :options="zoomOptions"
              size="small"
              class="w-[164px]"
              @change="scheduleAutoSave()"
            />
          </div>

          <div v-if="store.voiceRole !== 'drums'" class="flex h-8 items-center justify-between gap-2 rounded-md px-2 transition-colors hover:bg-accent/60">
            <span class="flex shrink-0 items-center gap-2 text-[13px] text-foreground">
              <Music2 class="h-3.5 w-3.5 text-primary" />
              <span>记谱调性</span>
              <a-tooltip title="默认继承本曲主调（首调）；仅在转调段落或需查看固定调时在此覆盖">
                <InfoCircleOutlined class="text-xs text-muted-foreground/60 hover:text-foreground" @click.stop />
              </a-tooltip>
            </span>
            <div class="flex items-center gap-1.5">
              <a-segmented
                v-model:value="store.notationMode"
                :options="notationModeOptions"
                size="small"
                @change="scheduleAutoSave()"
              />
              <a-select
                v-if="store.notationMode === 'movable'"
                v-model:value="store.keySignature"
                :options="keySelectOptions"
                size="small"
                class="w-[68px]"
                @change="scheduleAutoSave()"
              />
            </div>
          </div>
        </div>

        <!-- 分组 3：画布背景色 -->
        <div class="border-t border-border/50 pt-1.5">
          <div class="flex h-8 items-center justify-between gap-2 rounded-md px-2 transition-colors hover:bg-accent/60">
            <span class="flex shrink-0 items-center gap-2 text-[13px] text-foreground">
              <Palette class="h-3.5 w-3.5 text-primary" />
              <span>背景颜色</span>
            </span>
            <div class="flex items-center gap-1.5">
              <button
                v-if="store.canvasBg"
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 text-[11px] text-primary hover:underline"
                @click="clearCanvasBg"
              >
                默认
              </button>
              <div
                class="inline-flex h-6 items-center gap-1.5 rounded-[4px] border border-border bg-background px-1.5 transition-all hover:border-primary/70 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15"
              >
                <label
                  class="relative block h-3.5 w-3.5 shrink-0 cursor-pointer overflow-hidden rounded-[3px] border border-black/15 dark:border-white/20"
                  :style="{ backgroundColor: pickerColor }"
                  aria-label="选择背景颜色"
                >
                  <input
                    type="color"
                    :value="pickerColor"
                    class="absolute -inset-1 h-6 w-6 cursor-pointer opacity-0"
                    @input="handlePickerColorInput(($event.target as HTMLInputElement).value)"
                  />
                </label>
                <input
                  type="text"
                  :value="displayedHexValue"
                  maxlength="7"
                  aria-label="十六进制颜色码"
                  class="w-[58px] border-0 bg-transparent p-0 font-mono text-[11px] uppercase leading-none text-foreground outline-none"
                  @input="handleHexInput(($event.target as HTMLInputElement).value)"
                  @blur="commitHexInput"
                  @keydown.enter.prevent="commitHexInput"
                />
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="hasCustomDisplay"
          class="flex items-center justify-end border-t border-border/50 pt-1.5"
        >
          <button
            type="button"
            class="inline-flex h-6 cursor-pointer items-center gap-1 rounded border-0 bg-transparent px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            @click="resetDefaults"
          >
            <RotateCcw class="h-3 w-3" />
            <span>恢复默认设置</span>
          </button>
        </div>
      </div>
    </template>

    <a-tooltip :title="tooltipTitle || undefined" placement="bottomRight">
      <span class="inline-flex" data-onboarding="settings-btn">
        <a-button size="small" :disabled="isButtonDisabled">
          <template #icon><Eye class="h-3.5 w-3.5" /></template>
          显示设置
        </a-button>
      </span>
    </a-tooltip>
  </a-popover>
</template>
