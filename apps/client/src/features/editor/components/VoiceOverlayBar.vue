<script setup lang="ts">
/**
 * 多声部叠加对比控制栏组件：
 * 支持勾选/全选本曲其他乐句叠加对比、切换分轨/叠合视图与节拍/序号对齐方式，
 * 并提供每条轨道（含主轨）独立的音色切换、静音（M）、独奏（S）与视觉聚焦控制。
 */
import { computed, ref } from 'vue';
import { CheckOutlined, DeleteOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons-vue';
import { Focus, Volume2, VolumeX, X } from 'lucide-vue-next';
import type { PhraseNode } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';

withDefaults(
  defineProps<{
    disabled?: boolean;
    embedded?: boolean;
  }>(),
  {
    disabled: false,
    embedded: false,
  },
);

const store = useEditorStore();
const truncatedMap = ref<Record<string, boolean>>({});

function checkTruncated(key: string, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  truncatedMap.value[key] = el.scrollWidth > el.clientWidth;
}

const activePhraseTitle = computed(() => store.activePhraseTitle || '主声部');

const overlayCandidates = computed(() => {
  const result: Array<{ id: string; title: string; group?: string }> = [];
  const walk = (nodes: PhraseNode[], group?: string) => {
    for (const n of nodes) {
      if (n.is_category) {
        walk(n.children || [], n.title);
      } else if (n.id !== store.activePhraseId) {
        result.push({ id: n.id, title: n.title, group });
      }
    }
  };
  walk(store.phraseTree);
  return result;
});

function getOverlayTrack(phraseId: string) {
  return store.overlayTracks.find((t) => t.phraseId === phraseId);
}

const groupedOverlayCandidates = computed(() => {
  const groups: Array<{ title: string; items: Array<{ id: string; title: string }> }> = [];
  const map = new Map<string, Array<{ id: string; title: string }>>();
  for (const cand of overlayCandidates.value) {
    const key = cand.group || '顶层乐句';
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
      groups.push({ title: key, items: list });
    }
    list.push({ id: cand.id, title: cand.title });
  }
  return groups;
});

const allOverlaySelected = computed(
  () =>
    overlayCandidates.value.length > 0 &&
    overlayCandidates.value.every((c) => store.overlayTracks.some((t) => t.phraseId === c.id)),
);

const someOverlaySelected = computed(
  () => store.overlayTracks.length > 0 && !allOverlaySelected.value,
);
</script>

<template>
  <Transition name="overlay-bar-slide">
    <div
      v-if="store.showOverlayBar"
      :class="[
        'flex items-center gap-2 px-3 py-1.5 text-xs',
        embedded
          ? 'border-t border-border/60 bg-background/40'
          : 'mb-2 rounded-lg border border-border/80 bg-card/95 shadow-sm',
      ]"
    >
    <!-- 左侧动态音轨胶囊（悬停渐显控制按钮，激活状态常驻可见） -->
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      <div
        :class="[
          'group/pill inline-flex h-6 items-center gap-0.5 rounded-md border bg-background/80 pl-2 pr-1.5 text-[11px] transition-all duration-150',
          store.focusedTrackId === 'main'
            ? 'border-primary/60 bg-primary/[0.06]'
            : store.isTrackDimmed('main')
              ? 'border-border/60 opacity-55'
              : 'border-border/80 hover:border-border',
        ]"
      >
        <span
          class="mr-0.5 h-2 w-2 shrink-0 rounded-full"
          :style="{ backgroundColor: store.motifs[0]?.group_color || '#3b82f6' }"
        />
        <a-tooltip :title="truncatedMap['bar-main'] ? activePhraseTitle : ''" placement="top">
          <span
            class="max-w-[140px] truncate font-medium text-foreground"
            @mouseenter="checkTruncated('bar-main', $event)"
          >
            {{ activePhraseTitle }}
          </span>
        </a-tooltip>
        <span class="mx-0.5 rounded bg-primary/10 px-1 text-[9.5px] font-medium text-primary">
          主
        </span>
        <template v-if="store.overlayTracks.length > 0">
          <span
            :class="[
              'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
              store.focusedTrackId === 'main'
                ? 'w-5 opacity-100'
                : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
            ]"
          >
            <a-tooltip title="聚焦声部">
              <button
                type="button"
                :class="[
                  'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 transition-colors',
                  store.focusedTrackId === 'main'
                    ? 'bg-primary/15 text-primary'
                    : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
                ]"
                @click="store.toggleFocusTrack('main')"
              >
                <Focus class="h-3 w-3" />
              </button>
            </a-tooltip>
          </span>
          <span
            :class="[
              'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
              store.soloTrackId === 'main'
                ? 'w-5 opacity-100'
                : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
            ]"
          >
            <a-tooltip title="独奏声部">
              <button
                type="button"
                :class="[
                  'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 font-mono text-[10px] font-bold leading-none transition-colors',
                  store.soloTrackId === 'main'
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                    : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
                ]"
                @click="store.toggleSoloTrack('main')"
              >
                S
              </button>
            </a-tooltip>
          </span>
        </template>
        <span
          :class="[
            'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
            store.mainTrackMuted || store.overlayTracks.length === 0
              ? 'w-5 opacity-100'
              : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
          ]"
        >
          <a-tooltip title="静音声部">
            <button
              type="button"
              :class="[
                'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent transition-all hover:bg-accent hover:text-foreground',
                store.soloTrackId && store.soloTrackId !== 'main'
                  ? 'text-muted-foreground opacity-55'
                  : 'text-muted-foreground',
              ]"
              @click="store.mainTrackMuted = !store.mainTrackMuted"
            >
              <VolumeX v-if="store.mainTrackMuted" class="h-3 w-3 text-destructive" />
              <Volume2 v-else class="h-3 w-3" />
            </button>
          </a-tooltip>
        </span>
      </div>

      <div
        v-for="track in store.overlayTracks"
        :key="track.phraseId"
        :class="[
          'group/pill inline-flex h-6 items-center gap-0.5 rounded-md border bg-background/80 pl-2 pr-1.5 text-[11px] transition-all duration-150',
          store.focusedTrackId === track.phraseId
            ? 'border-primary/60 bg-primary/[0.06]'
            : store.isTrackDimmed(track.phraseId)
              ? 'border-border/60 opacity-55'
              : 'border-border/80 hover:border-border',
        ]"
      >
        <span class="mr-0.5 h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: track.color }" />
        <a-tooltip :title="truncatedMap[`bar-${track.phraseId}`] ? track.title : ''" placement="top">
          <span
            class="max-w-[140px] truncate font-medium text-foreground"
            @mouseenter="checkTruncated(`bar-${track.phraseId}`, $event)"
          >
            {{ track.title }}
          </span>
        </a-tooltip>
        <span
          :class="[
            'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
            store.focusedTrackId === track.phraseId
              ? 'w-5 opacity-100'
              : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
          ]"
        >
          <a-tooltip title="聚焦声部">
            <button
              type="button"
              :class="[
                'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 transition-colors',
                store.focusedTrackId === track.phraseId
                  ? 'bg-primary/15 text-primary'
                  : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
              ]"
              @click="store.toggleFocusTrack(track.phraseId)"
            >
              <Focus class="h-3 w-3" />
            </button>
          </a-tooltip>
        </span>
        <span
          :class="[
            'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
            store.soloTrackId === track.phraseId
              ? 'w-5 opacity-100'
              : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
          ]"
        >
          <a-tooltip title="独奏声部">
            <button
              type="button"
              :class="[
                'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 font-mono text-[10px] font-bold leading-none transition-colors',
                store.soloTrackId === track.phraseId
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                  : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
              ]"
              @click="store.toggleSoloTrack(track.phraseId)"
            >
              S
            </button>
          </a-tooltip>
        </span>
        <span
          :class="[
            'inline-flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-200 ease-out',
            track.muted
              ? 'w-5 opacity-100'
              : 'pointer-events-none w-0 opacity-0 group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100',
          ]"
        >
          <a-tooltip title="静音声部">
            <button
              type="button"
              :class="[
                'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent transition-all hover:bg-accent hover:text-foreground',
                store.soloTrackId && store.soloTrackId !== track.phraseId
                  ? 'text-muted-foreground opacity-55'
                  : 'text-muted-foreground',
              ]"
              @click="track.muted = !track.muted"
            >
              <VolumeX v-if="track.muted" class="h-3 w-3 text-destructive" />
              <Volume2 v-else class="h-3 w-3" />
            </button>
          </a-tooltip>
        </span>
        <span
          class="pointer-events-none inline-flex w-0 shrink-0 items-center overflow-hidden opacity-0 transition-[width,opacity] duration-200 ease-out group-hover/pill:pointer-events-auto group-hover/pill:w-5 group-hover/pill:opacity-100"
        >
          <button
            type="button"
            :disabled="disabled"
            aria-label="移除对比声部"
            class="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground hover:bg-destructive/15 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
            @click="store.removeOverlayTrack(track.phraseId)"
          >
            <X class="h-3 w-3" />
          </button>
        </span>
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-1.5">
      <a-popover
        v-if="overlayCandidates.length > 0"
        placement="bottomRight"
        trigger="click"
        :overlay-inner-style="{ padding: '8px' }"
      >
        <template #content>
          <div class="w-72 space-y-2 text-xs">
            <div class="flex items-center justify-between border-b border-border/60 px-1 pb-2">
              <span class="text-[11px] font-semibold tracking-wide text-foreground">
                选择对比声部
                <span class="ml-1 font-mono text-[10px] font-normal text-muted-foreground">
                  ({{ store.overlayTracks.length }}/{{ overlayCandidates.length }})
                </span>
              </span>
              <a-checkbox
                :checked="allOverlaySelected"
                :indeterminate="someOverlaySelected"
                class="m-0 text-[11px] text-foreground"
                @change="store.selectAllOverlayPhrases(overlayCandidates)"
              >
                全选
              </a-checkbox>
            </div>

            <div class="max-h-64 space-y-2.5 overflow-y-auto pr-0.5">
              <div
                v-for="grp in groupedOverlayCandidates"
                :key="grp.title"
                class="space-y-1"
              >
                <div class="px-1 text-[10px] font-medium text-muted-foreground/75">
                  {{ grp.title }}
                </div>
                <button
                  v-for="cand in grp.items"
                  :key="`bar-${cand.id}`"
                  type="button"
                  :class="[
                    'relative flex h-8 w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-md border-0 px-2.5 text-left transition-colors',
                    getOverlayTrack(cand.id)
                      ? 'text-foreground'
                      : 'bg-transparent text-foreground/80 hover:bg-accent/70 hover:text-foreground',
                  ]"
                  :style="
                    getOverlayTrack(cand.id)
                      ? { backgroundColor: `${getOverlayTrack(cand.id)!.color}16` }
                      : undefined
                  "
                  @click="store.toggleOverlayPhrase(cand.id, cand.title)"
                >
                  <span
                    v-if="getOverlayTrack(cand.id)"
                    class="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full"
                    :style="{ backgroundColor: getOverlayTrack(cand.id)!.color }"
                  />
                  <span
                    :class="[
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded transition-colors',
                      getOverlayTrack(cand.id)
                        ? 'text-white'
                        : 'border border-border bg-background/70',
                    ]"
                    :style="
                      getOverlayTrack(cand.id)
                        ? { backgroundColor: getOverlayTrack(cand.id)!.color }
                        : undefined
                    "
                  >
                    <CheckOutlined v-if="getOverlayTrack(cand.id)" class="text-[10px]" />
                  </span>
                  <span
                    :class="[
                      'min-w-0 flex-1 truncate text-xs',
                      getOverlayTrack(cand.id) ? 'font-medium' : 'font-normal',
                    ]"
                  >
                    {{ cand.title }}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </template>
        <a-tooltip title="添加声部">
          <a-button size="small" type="primary" ghost data-onboarding="overlay-add-btn" :disabled="disabled" aria-label="添加声部">
            <template #icon><PlusOutlined /></template>
          </a-button>
        </a-tooltip>
      </a-popover>
      <span v-else class="text-[11px] text-muted-foreground">
        暂无可叠加乐句
      </span>

      <a-popover placement="bottomRight" trigger="click" :overlay-inner-style="{ padding: '10px' }">
        <template #content>
          <div class="w-48 space-y-2.5 text-xs">
            <div class="space-y-1">
              <div class="text-[10px] font-semibold tracking-wider text-muted-foreground">
                显示模式
              </div>
              <div class="grid grid-cols-2 gap-1 rounded-md border border-border/70 bg-background/60 p-0.5 text-[11px]">
                <button
                  type="button"
                  :class="[
                    'cursor-pointer rounded border-0 py-1 transition-colors',
                    store.overlayLayout === 'overlay'
                      ? 'bg-primary font-medium text-primary-foreground'
                      : 'bg-transparent text-muted-foreground hover:text-foreground',
                  ]"
                  @click="store.overlayLayout = 'overlay'"
                >
                  叠置
                </button>
                <button
                  type="button"
                  :class="[
                    'cursor-pointer rounded border-0 py-1 transition-colors',
                    store.overlayLayout === 'split'
                      ? 'bg-primary font-medium text-primary-foreground'
                      : 'bg-transparent text-muted-foreground hover:text-foreground',
                  ]"
                  @click="store.overlayLayout = 'split'"
                >
                  分轨
                </button>
              </div>
            </div>

            <div class="space-y-1">
              <div class="text-[10px] font-semibold tracking-wider text-muted-foreground">
                对齐基准
              </div>
              <div class="grid grid-cols-2 gap-1 rounded-md border border-border/70 bg-background/60 p-0.5 text-[11px]">
                <button
                  type="button"
                  :class="[
                    'cursor-pointer rounded border-0 py-1 transition-colors',
                    store.overlayAlign === 'beat'
                      ? 'bg-secondary font-medium text-foreground'
                      : 'bg-transparent text-muted-foreground hover:text-foreground',
                  ]"
                  @click="store.overlayAlign = 'beat'"
                >
                  按节拍
                </button>
                <button
                  type="button"
                  :class="[
                    'cursor-pointer rounded border-0 py-1 transition-colors',
                    store.overlayAlign === 'index'
                      ? 'bg-secondary font-medium text-foreground'
                      : 'bg-transparent text-muted-foreground hover:text-foreground',
                  ]"
                  @click="store.overlayAlign = 'index'"
                >
                  按音序
                </button>
              </div>
            </div>
          </div>
        </template>
        <a-tooltip title="声部显示设置">
          <a-button size="small" data-onboarding="overlay-layout-btn" :disabled="disabled" aria-label="声部显示设置">
            <template #icon><SettingOutlined /></template>
          </a-button>
        </a-tooltip>
      </a-popover>

      <a-tooltip title="清空叠加声部">
        <a-button
          size="small"
          danger
          :disabled="disabled || store.overlayTracks.length === 0"
          aria-label="清空叠加声部"
          @click="store.clearOverlayTracks()"
        >
          <template #icon><DeleteOutlined /></template>
        </a-button>
      </a-tooltip>
      </div>
    </div>
  </Transition>
</template>
