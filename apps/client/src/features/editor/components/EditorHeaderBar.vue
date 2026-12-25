<script setup lang="ts">
/**
 * 工作台顶部工具栏组件：
 * 承载返回曲目库、曲目快速切换器、BPM/拍号/调号在线编辑弹窗、快捷键速查、AI 分轨入口、
 * 导入导出菜单以及浏览/编辑模式的切换、保存与放弃回滚操作。
 */
import { computed, nextTick, reactive, ref } from 'vue';
import { message } from 'ant-design-vue';
import {
  ArrowLeft,
  ChevronDown,
  Edit3,
  ListMusic,
  Redo2,
  Save,
  Search,
  Undo2,
  Video,
  X,
} from 'lucide-vue-next';
import { MAJOR_KEY_OPTIONS } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';
import { useProjectStore } from '@/stores/project';
import { projectsApi } from '@/api/projects';
import type { Project } from '@/types/project';
import TransportCapsule from './TransportCapsule.vue';

const props = defineProps<{
  projectList: Project[];
}>();

const emit = defineEmits<{
  'update:projectList': [list: Project[]];
  goBack: [];
  switchProject: [projectId: string];
  save: [];
  openRecord: [];
}>();

const store = useEditorStore();
const projectStore = useProjectStore();

const metaPopoverOpen = ref(false);
const metaTooltipOpen = ref(false);
const metaSaving = ref(false);
const metaForm = reactive({
  bpm: 120,
  numerator: 4,
  denominator: 4,
  keySignature: 'C',
});

const META_TIME_PRESETS = [
  { label: '4/4', num: 4, den: 4 },
  { label: '3/4', num: 3, den: 4 },
  { label: '6/8', num: 6, den: 8 },
  { label: '12/8', num: 12, den: 8 },
];

const META_KEY_OPTIONS = MAJOR_KEY_OPTIONS.map((k) => ({
  label: `${k.label}（${k.value} 大调）`,
  value: k.value,
}));

function handleMetaTooltipOpenChange(open: boolean) {
  metaTooltipOpen.value = metaPopoverOpen.value ? false : open;
}

function handleMetaPopoverOpenChange(open: boolean) {
  metaPopoverOpen.value = open;
  metaTooltipOpen.value = false;
  if (!open || !store.project) return;
  const [num = '4', den = '4'] = (store.project.time_signature || '4/4').split('/');
  metaForm.bpm = store.project.bpm;
  metaForm.numerator = Number(num) || 4;
  metaForm.denominator = Number(den) || 4;
  metaForm.keySignature = store.project.key_signature || 'C';
}

async function handleSaveProjectMeta() {
  if (!store.project) return;
  const bpm = Math.max(1, Math.min(1000, Math.round(Number(metaForm.bpm) || 120)));
  const num = Math.max(1, Math.min(32, Math.round(Number(metaForm.numerator) || 4)));
  const den = Math.max(1, Math.min(32, Math.round(Number(metaForm.denominator) || 4)));
  metaSaving.value = true;
  try {
    await store.updateProjectMeta({
      bpm,
      time_signature: `${num}/${den}`,
      key_signature: metaForm.keySignature || 'C',
    });
    metaPopoverOpen.value = false;
    message.success('已更新曲目拍速、拍号与主调');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '更新曲目信息失败');
  } finally {
    metaSaving.value = false;
  }
}

const switcherOpen = ref(false);
const switcherQuery = ref('');
const switcherSearchRef = ref<{ focus?: () => void } | null>(null);
const loadingProjects = ref(false);
const truncatedMap = ref<Record<string, boolean>>({});

function checkTruncated(key: string, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  truncatedMap.value[key] = el.scrollWidth > el.clientWidth;
}

const otherProjects = computed(() =>
  props.projectList.filter((p) => p.id !== store.project?.id),
);

const filteredOtherProjects = computed(() => {
  const kw = switcherQuery.value.trim().toLowerCase();
  if (!kw) return otherProjects.value;
  return otherProjects.value.filter(
    (p) =>
      p.name.toLowerCase().includes(kw) ||
      (p.author || '').toLowerCase().includes(kw),
  );
});

async function handleSwitcherOpenChange(open: boolean) {
  switcherOpen.value = open;
  if (!open) {
    switcherQuery.value = '';
    return;
  }
  switcherQuery.value = '';
  if (projectStore.projects.length > 0 && props.projectList.length === 0) {
    emit('update:projectList', projectStore.projects);
  }
  void nextTick(() => switcherSearchRef.value?.focus?.());
  loadingProjects.value = props.projectList.length === 0;
  try {
    const res = await projectsApi.list({ page: 1, size: 50 });
    emit('update:projectList', res.list);
  } catch {
    // 瞬时请求失败时保留当前已缓存的曲目列表
  } finally {
    loadingProjects.value = false;
  }
}

function handleGoBack() {
  switcherOpen.value = false;
  emit('goBack');
}

function handleSwitchProject(projectId: string) {
  switcherOpen.value = false;
  emit('switchProject', projectId);
}
</script>

<template>
  <header
    class="grid h-14 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 overflow-x-auto border-b border-border bg-card/95 px-4"
  >
    <!-- 左侧：返回与快速切换胶囊 + 项目标题 + 速度/拍号 -->
    <div class="flex w-full min-w-0 items-center gap-2.5 justify-self-start overflow-hidden">
      <div class="inline-flex h-8 shrink-0 items-center overflow-hidden rounded-lg border border-border/80 bg-secondary/40 shadow-sm">
        <a-tooltip title="返回曲库列表" placement="bottom">
          <button
            type="button"
            class="flex h-full cursor-pointer items-center gap-1.5 border-0 bg-transparent px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-primary"
            @click="handleGoBack"
          >
            <ArrowLeft class="h-3.5 w-3.5 shrink-0" />
            <span>曲库</span>
          </button>
        </a-tooltip>

        <div class="h-4 w-px bg-border/80" />

        <a-popover
          :open="switcherOpen"
          trigger="click"
          placement="bottomLeft"
          :overlay-inner-style="{ padding: '8px' }"
          @update:open="handleSwitcherOpenChange"
        >
          <template #content>
            <div class="w-72 space-y-2 text-xs">
              <div class="flex items-center justify-between px-1.5">
                <span class="text-[11px] font-semibold tracking-wide text-muted-foreground">
                  快速切换曲目
                </span>
                <span class="font-mono text-[10px] text-muted-foreground/80">
                  {{ filteredOtherProjects.length }} 首可选
                </span>
              </div>

              <a-input
                v-if="otherProjects.length > 0"
                ref="switcherSearchRef"
                v-model:value="switcherQuery"
                size="small"
                allow-clear
                placeholder="搜索曲名或作者..."
              >
                <template #prefix>
                  <Search class="h-3.5 w-3.5 text-muted-foreground/70" />
                </template>
              </a-input>

              <div v-if="loadingProjects" class="px-2 py-4 text-center text-muted-foreground">
                加载中...
              </div>
              <div
                v-else-if="otherProjects.length === 0"
                class="rounded-md bg-muted/30 px-2 py-4 text-center text-muted-foreground"
              >
                暂无其他曲目
              </div>
              <div
                v-else-if="filteredOtherProjects.length === 0"
                class="rounded-md bg-muted/30 px-2 py-4 text-center text-muted-foreground"
              >
                未找到匹配的曲目
              </div>
              <div v-else class="max-h-64 space-y-1 overflow-y-auto pr-0.5">
                <button
                  v-for="item in filteredOtherProjects"
                  :key="item.id"
                  type="button"
                  class="group flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-foreground outline-none transition-colors hover:bg-primary/10"
                  @click="handleSwitchProject(item.id)"
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground transition-colors group-hover:bg-primary/15 group-hover:text-primary">
                      <ListMusic class="h-3.5 w-3.5" />
                    </span>
                    <span class="min-w-0">
                      <a-tooltip :title="truncatedMap[`sw-${item.id}`] ? item.name : ''" placement="top">
                        <span
                          class="block truncate text-xs font-medium group-hover:text-primary"
                          @mouseenter="checkTruncated(`sw-${item.id}`, $event)"
                        >
                          {{ item.name }}
                        </span>
                      </a-tooltip>
                      <span class="block truncate text-[10px] text-muted-foreground">
                        {{ item.author || '未署名' }}
                      </span>
                    </span>
                  </span>
                  <span class="inline-flex w-[68px] shrink-0 items-center justify-center rounded bg-secondary/80 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                    {{ item.bpm }} · {{ item.time_signature }}
                  </span>
                </button>
              </div>
            </div>
          </template>
          <button
            type="button"
            aria-label="切换其他曲目"
            data-onboarding="header-switcher"
            :class="[
              'flex h-full cursor-pointer items-center gap-1 border-0 px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
              switcherOpen ? 'bg-accent text-foreground' : 'bg-transparent',
            ]"
          >
            <ChevronDown
              :class="['h-3.5 w-3.5 transition-transform duration-150', switcherOpen ? 'rotate-180' : '']"
            />
          </button>
        </a-popover>
      </div>
      <div class="h-4 w-px shrink-0 bg-border" />
      <div v-if="store.project" class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        <a-tooltip :title="truncatedMap['proj-title'] ? store.project.name : ''" placement="bottom">
          <span
            class="block min-w-0 max-w-[140px] xl:max-w-[190px] 2xl:max-w-[240px] truncate text-sm font-semibold text-foreground"
            :style="
              store.transitionProjectId === store.project.id
                ? { viewTransitionName: 'hero-project-title' }
                : undefined
            "
            @mouseenter="checkTruncated('proj-title', $event)"
          >
            {{ store.project.name }}
          </span>
        </a-tooltip>
        <a-popover
          :open="metaPopoverOpen"
          trigger="click"
          placement="bottomLeft"
          :overlay-inner-style="{ padding: '14px' }"
          @update:open="handleMetaPopoverOpenChange"
        >
          <template #content>
            <div class="w-[272px] space-y-3 text-xs">
              <div class="flex items-center justify-between">
                <span class="font-semibold text-foreground">曲目基础设置</span>
                <span class="text-[11px] text-muted-foreground">实时同步全曲</span>
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div class="space-y-1">
                  <span class="text-[11px] text-muted-foreground">拍速 (BPM)</span>
                  <a-input-number v-model:value="metaForm.bpm" :min="1" :max="1000" size="small" class="w-full" />
                </div>
                <div class="space-y-1">
                  <span class="text-[11px] text-muted-foreground">主调（默认首调）</span>
                  <a-select v-model:value="metaForm.keySignature" :options="META_KEY_OPTIONS" size="small" class="w-full" />
                </div>
              </div>
              <div class="space-y-1.5">
                <span class="text-[11px] text-muted-foreground">拍号</span>
                <div class="flex items-center gap-1.5">
                  <a-input-number v-model:value="metaForm.numerator" :min="1" :max="32" size="small" class="flex-1" />
                  <span class="font-semibold text-muted-foreground">/</span>
                  <a-input-number v-model:value="metaForm.denominator" :min="1" :max="32" size="small" class="flex-1" />
                </div>
                <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    v-for="preset in META_TIME_PRESETS"
                    :key="preset.label"
                    type="button"
                    :class="[
                      'inline-flex h-6 cursor-pointer items-center rounded-full border-0 px-2.5 font-mono text-[11px] tabular-nums outline-none transition-colors',
                      metaForm.numerator === preset.num && metaForm.denominator === preset.den
                        ? 'bg-primary/15 font-semibold text-primary'
                        : 'bg-secondary/70 text-muted-foreground hover:bg-accent hover:text-foreground',
                    ]"
                    @click="metaForm.numerator = preset.num; metaForm.denominator = preset.den"
                  >
                    {{ preset.label }}
                  </button>
                </div>
              </div>
              <div class="flex justify-end gap-1.5 border-t border-border/60 pt-2.5">
                <a-button size="small" @click="metaPopoverOpen = false">取消</a-button>
                <a-button size="small" type="primary" :loading="metaSaving" @click="handleSaveProjectMeta">
                  保存
                </a-button>
              </div>
            </div>
          </template>
          <a-tooltip
            :open="metaTooltipOpen && !metaPopoverOpen"
            title="点击修改拍速、拍号与主调"
            placement="bottom"
            @update:open="handleMetaTooltipOpenChange"
          >
            <button
              type="button"
              aria-label="修改拍速、拍号与主调"
              data-onboarding="header-meta"
              :class="[
                'inline-flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-full border-0 px-3 font-mono text-[11px] font-medium tabular-nums outline-none select-none transition-all duration-150 focus:outline-none focus-visible:outline-none',
                metaPopoverOpen
                  ? 'bg-primary/15 text-primary shadow-[0_0_0_2px_hsl(var(--primary)/0.16)]'
                  : 'bg-secondary/60 text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-accent hover:text-foreground',
              ]"
              :style="
                store.transitionProjectId === store.project.id
                  ? { viewTransitionName: 'hero-project-bpm' }
                  : undefined
              "
              @mousedown.prevent
              @click="metaTooltipOpen = false"
            >
              <span>{{ store.project.bpm }} BPM</span>
              <span class="h-3 w-px shrink-0 bg-border/70" aria-hidden="true" />
              <span>{{ store.project.time_signature }}</span>
              <span class="h-3 w-px shrink-0 bg-border/70" aria-hidden="true" />
              <span>1={{ store.project.key_signature || 'C' }}</span>
            </button>
          </a-tooltip>
        </a-popover>
      </div>
    </div>

    <!-- 中央：共享轻平精确播控胶囊 -->
    <TransportCapsule />

    <!-- 右侧：浏览/编辑态切换 + 录屏 -->
    <div class="flex shrink-0 items-center justify-self-end gap-2">
      <template v-if="store.isEditing">
        <div class="flex items-center gap-1.5">
          <a-tooltip title="撤销 (Ctrl+Z)">
            <a-button size="small" :disabled="!store.canUndo" @click="store.undo()">
              <template #icon><Undo2 class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
          <a-tooltip title="恢复撤销 (Ctrl+Shift+Z)">
            <a-button size="small" :disabled="!store.canRedo" @click="store.redo()">
              <template #icon><Redo2 class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
        </div>

        <div class="flex items-center gap-1.5">
          <a-popconfirm
            v-if="store.dirty"
            title="取消编辑"
            description="确定放弃本次未保存的修改并退出编辑模式吗？"
            ok-text="放弃"
            cancel-text="继续编辑"
            ok-type="danger"
            @confirm="store.cancelEditMode()"
          >
            <a-button size="small">
              <template #icon><X class="h-3.5 w-3.5" /></template>
              取消
            </a-button>
          </a-popconfirm>
          <a-button v-else size="small" @click="store.cancelEditMode()">
            <template #icon><X class="h-3.5 w-3.5" /></template>
            取消
          </a-button>

          <a-tooltip :title="store.dirty ? '有未保存的修改 (Ctrl+S)' : '当前无未保存修改'">
            <a-button
              size="small"
              type="primary"
              data-onboarding="save-btn"
              :loading="store.saving"
              :disabled="!store.activePhraseId && !store.dirty"
              @click="emit('save')"
            >
              <template #icon><Save class="h-3.5 w-3.5" /></template>
              {{ store.saving ? '保存中...' : '保存' }}
              <span
                v-if="store.dirty && !store.saving"
                class="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300"
              />
            </a-button>
          </a-tooltip>
        </div>
      </template>

      <template v-else>
        <a-tooltip title="进入编辑模式 (快捷键 E)">
          <a-button
            size="small"
            type="primary"
            data-onboarding="edit-btn"
            :disabled="!store.project"
            @click="store.enterEditMode()"
          >
            <template #icon><Edit3 class="h-3.5 w-3.5" /></template>
            编辑
          </a-button>
        </a-tooltip>
      </template>

      <a-tooltip title="沉浸全屏播放与视频录制导出" placement="bottomRight">
        <a-button
          size="small"
          data-onboarding="record-btn"
          :disabled="!store.activePhraseId"
          @click="emit('openRecord')"
        >
          <template #icon><Video class="h-3.5 w-3.5" /></template>
          录制
        </a-button>
      </a-tooltip>
    </div>
  </header>
</template>
