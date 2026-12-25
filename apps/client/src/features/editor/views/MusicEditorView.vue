<script setup lang="ts">
/**
 * 音形分析工作台主页面：
 * 编排顶部栏、乐句树/动机库侧边栏、多声部叠加对比条、主画布、右侧属性检查器、底部播控胶囊、
 * 原地退场全屏禅模式与 60fps 区域录屏流程，并提供路由离开/切曲时的未保存脏数据防呆确认。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { message } from 'ant-design-vue';
import {
  Archive,
  ArrowLeftRight,
  Download,
  FileMusic,
  LocateFixed,
  Plus,
} from 'lucide-vue-next';
import { exportMotifsToMidi } from '@music-analysis/shared';
import { downloadArchiveFile, exportProjectArchive } from '@/utils/projectArchive';
import { useEditorStore } from '../stores/editorStore';
import { useStemSplitStore } from '@/stores/stemSplitStore';
import { useOnboardingStore } from '@/stores/onboardingStore';
import type { Project } from '@/types/project';
import { useStageRecorder } from '../composables/useStageRecorder';
import { useEditorShortcuts } from '../composables/useEditorShortcuts';
import EditorHeaderBar from '../components/EditorHeaderBar.vue';
import ShortcutsPopover from '../components/ShortcutsPopover.vue';
import PhraseTreePanel from '../components/PhraseTreePanel.vue';
import MotifLibraryPanel from '../components/MotifLibraryPanel.vue';
import MelodyCanvas from '../components/MelodyCanvas.vue';
import InspectorPanel from '../components/InspectorPanel.vue';
import StageControlBar from '../components/StageControlBar.vue';
import EditorSettingsPopover from '../components/EditorSettingsPopover.vue';
import StemSplitStatusButton from '../components/StemSplitStatusButton.vue';
import VoiceOverlayButton from '../components/VoiceOverlayButton.vue';
import VoiceOverlayBar from '../components/VoiceOverlayBar.vue';

const route = useRoute();
const router = useRouter();
const store = useEditorStore();
const stemSplitStore = useStemSplitStore();
const onboardingStore = useOnboardingStore();

const fullscreenOpen = ref(false);
const shortcutsOpen = ref(false);
const ioMenuOpen = ref(false);
const exportingArchive = ref(false);
const projectList = ref<Project[]>([]);
const phraseTreeRef = ref<InstanceType<typeof PhraseTreePanel> | null>(null);
const editorCanvasStageRef = ref<HTMLElement | null>(null);
const zenExitConfirmOpen = ref(false);
const recordPromptOpen = ref(false);
const leavePromptOpen = ref(false);
const pendingLeaveTarget = ref<RouteLocationRaw | null>(null);
const leaveActionType = ref<'back' | 'switch'>('back');
const pendingTargetName = ref('');
let allowLeaveOnce = false;

const zenRecorder = useStageRecorder(editorCanvasStageRef);
const zenActive = computed(() => fullscreenOpen.value);
const canExportMidi = computed(
  () => Boolean(store.activePhraseId) && store.motifs.length > 0,
);

function trimNumber(val: number, maxDecimals = 2): string {
  return Number(val.toFixed(maxDecimals)).toString();
}

const timeSigParts = computed(() => {
  const sig = store.project?.time_signature || '4/4';
  const [numStr, denStr] = sig.split('/');
  const num = Number.parseInt(numStr || '4', 10);
  const den = Number.parseInt(denStr || '4', 10);
  const numerator = Number.isFinite(num) && num > 0 ? num : 4;
  const denominator = Number.isFinite(den) && den > 0 ? den : 4;
  return {
    sig,
    numerator,
    denominator,
    quarterBeatsPerBar: numerator * (4 / denominator),
  };
});

const formattedTotalBeats = computed(() => trimNumber(store.timeline.totalBeats, 2));
const formattedTotalSec = computed(() => store.timeline.totalSec.toFixed(1));
const formattedTotalBars = computed(() =>
  trimNumber(store.timeline.totalBeats / timeSigParts.value.quarterBeatsPerBar, 1),
);
const phraseStatsTooltip = computed(() => {
  const { sig, quarterBeatsPerBar } = timeSigParts.value;
  const bpm = store.project?.bpm ?? 120;
  return `当前乐句：${formattedTotalBars.value} 小节（${sig}，每小节 ${trimNumber(quarterBeatsPerBar, 2)} 拍）· ${formattedTotalBeats.value} 拍 · 按 ${bpm} BPM 约 ${formattedTotalSec.value}s`;
});

function handleExportMidi() {
  if (!store.activePhraseId || store.motifs.length === 0) return;
  try {
    const rawTitle = store.activePhraseTitle || store.project?.name || 'melody';
    const safeTitle = rawTitle.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'melody';
    const bytes = exportMotifsToMidi(store.motifs, {
      name: rawTitle,
      bpm: store.project?.bpm ?? 120,
      timeSignature: store.project?.time_signature ?? '4/4',
    });
    const blob = new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
      { type: 'audio/midi' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}.mid`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    message.success(`已导出 MIDI：${safeTitle}.mid`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导出 MIDI 失败');
  }
}

function handleToolMidiImport() {
  ioMenuOpen.value = false;
  phraseTreeRef.value?.openMidiImport();
}

function handleEmptyCreatePhrase() {
  if (!store.isEditing) {
    store.enterEditMode();
  }
  phraseTreeRef.value?.createNewPhrase();
}

function handleToolMidiExport() {
  if (!canExportMidi.value) return;
  ioMenuOpen.value = false;
  handleExportMidi();
}

async function handleToolArchiveExport() {
  ioMenuOpen.value = false;
  if (!store.project?.id || exportingArchive.value) return;
  if (store.isEditing && store.dirty) {
    message.warning('当前有未保存的修改，请先点击右上角「保存」后再备份整首曲目');
    return;
  }
  exportingArchive.value = true;
  try {
    const archive = await exportProjectArchive(store.project.id);
    downloadArchiveFile(archive, store.project.name || 'project');
    message.success(`已导出「${store.project.name}」曲目备份`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导出曲目备份失败');
  } finally {
    exportingArchive.value = false;
  }
}

function goBackToList() {
  void router.push({ name: 'projects' });
}

function switchToProject(projectId: string) {
  if (projectId === store.project?.id) return;
  void router.push({ name: 'detail', params: { id: projectId } });
}

function guardUnsavedLeave(to: { fullPath: string; name?: unknown; params?: Record<string, unknown> }) {
  if (allowLeaveOnce) {
    allowLeaveOnce = false;
    return true;
  }
  if (store.isEditing && store.dirty) {
    pendingLeaveTarget.value = to.fullPath;
    if (to.name === 'detail') {
      leaveActionType.value = 'switch';
      const targetId = String(to.params?.id || '');
      pendingTargetName.value = projectList.value.find((p) => p.id === targetId)?.name || '';
    } else {
      leaveActionType.value = 'back';
      pendingTargetName.value = '';
    }
    leavePromptOpen.value = true;
    return false;
  }
  return true;
}

onBeforeRouteLeave((to) => guardUnsavedLeave(to));
onBeforeRouteUpdate((to) => guardUnsavedLeave(to));

watch(
  () => route.params.id,
  (nextId, prevId) => {
    if (nextId && nextId !== prevId) {
      void store.loadProject(String(nextId));
    }
  },
);

async function handleSave() {
  try {
    await store.saveCurrentMotifs();
    onboardingStore.notifySaved();
    message.success('已保存当前乐句分析');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存失败');
  }
}

async function handleSaveAndLeave() {
  try {
    await store.saveCurrentMotifs();
    message.success('已保存当前乐句分析');
    leavePromptOpen.value = false;
    allowLeaveOnce = true;
    const target = pendingLeaveTarget.value || { name: 'projects' };
    pendingLeaveTarget.value = null;
    await router.push(target);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存失败');
  }
}

async function handleDiscardAndLeave() {
  store.cancelEditMode();
  leavePromptOpen.value = false;
  allowLeaveOnce = true;
  const target = pendingLeaveTarget.value || { name: 'projects' };
  pendingLeaveTarget.value = null;
  await router.push(target);
}

function openFullscreenStage() {
  store.selectNote(null);
  fullscreenOpen.value = true;
}

function handleOpenRecord() {
  if (store.isEditing) {
    if (!store.dirty) {
      store.cancelEditMode();
      openFullscreenStage();
      return;
    }
    recordPromptOpen.value = true;
    return;
  }
  openFullscreenStage();
}

function handleDiscardAndRecord() {
  store.cancelEditMode();
  recordPromptOpen.value = false;
  openFullscreenStage();
}

async function handleSaveAndRecord() {
  await handleSave();
  recordPromptOpen.value = false;
  openFullscreenStage();
}

function handleZenRequestClose() {
  if (zenRecorder.isRecording.value) {
    zenExitConfirmOpen.value = true;
    return;
  }
  fullscreenOpen.value = false;
}

function confirmZenStopAndExit() {
  zenRecorder.stopRecording();
  zenExitConfirmOpen.value = false;
  fullscreenOpen.value = false;
}

function confirmZenDiscardAndExit() {
  store.stopPlayback();
  zenRecorder.cleanupRecording(false);
  zenExitConfirmOpen.value = false;
  fullscreenOpen.value = false;
}

let zenOpenedByShowcase = false;

watch(
  () => onboardingStore.showcaseZenRequested,
  (requested) => {
    if (requested) {
      if (!fullscreenOpen.value) {
        zenOpenedByShowcase = true;
        openFullscreenStage();
      }
    } else if (zenOpenedByShowcase) {
      zenOpenedByShowcase = false;
      fullscreenOpen.value = false;
    }
  },
);

watch(
  () => stemSplitStore.midiImportRequestNonce,
  (nonce) => {
    if (nonce > 0) {
      phraseTreeRef.value?.openMidiImport();
    }
  },
);

watch(zenActive, (active, prev) => {
  stemSplitStore.setZenActive(active);
  onboardingStore.setZenActive(active);
  if (!active && prev) {
    // 演示第 4 幕期间用户手动退出全屏舞台时，同步中止演示定时器避免后台继续运行
    if (zenOpenedByShowcase) {
      zenOpenedByShowcase = false;
      if (onboardingStore.showcaseActive && onboardingStore.showcaseZenRequested) {
        onboardingStore.stopShowcase(false);
      }
    }
    zenExitConfirmOpen.value = false;
    zenRecorder.cleanupRecording(false);
    store.stopPlayback();
  }
});

useEditorShortcuts({
  zenActive,
  zenExitConfirmOpen,
  recordPromptOpen,
  leavePromptOpen,
  shortcutsOpen,
  onZenRequestClose: handleZenRequestClose,
  onSave: handleSave,
});

onMounted(() => {
  const id = String(route.params.id || '');
  if (id && store.project?.id !== id) {
    void store.loadProject(id);
  }
});

onUnmounted(() => {
  stemSplitStore.setZenActive(false);
  onboardingStore.setZenActive(false);
  onboardingStore.setShowcaseZenRequested(false);
  store.stopPlayback();
});
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden">
    <!-- 项目数据就绪前的全屏加载遮罩 -->
    <div
      v-if="store.loading && !store.project"
      class="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95 backdrop-blur-sm"
    >
      <a-spin size="large" />
      <span class="mt-3 text-xs text-muted-foreground">正在加载曲目...</span>
    </div>

    <template v-else>
      <!-- 顶部沉浸式栏（禅意模式下切换为舞台控制条） -->
      <StageControlBar
        v-if="zenActive"
        :active-phrase-title="zenRecorder.activePhraseTitle.value"
        :is-recording="zenRecorder.isRecording.value"
        :formatted-time="zenRecorder.formattedTime.value"
        @start-record="zenRecorder.startRecordAndPlay($event)"
        @stop-record="zenRecorder.stopRecording"
        @request-close="handleZenRequestClose"
      />
      <EditorHeaderBar
        v-else
        v-model:project-list="projectList"
        @go-back="goBackToList"
        @switch-project="switchToProject"
        @save="handleSave"
        @open-record="handleOpenRecord"
      />

      <!-- 主工作室工作区 -->
      <div class="flex min-h-0 flex-1">
        <!-- 左侧边栏：乐句目录树（常驻）+ 动机库（编辑模式渐显） -->
        <aside
          :class="[
            'flex shrink-0 flex-col justify-between overflow-y-auto bg-card/40 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
            zenActive
              ? 'pointer-events-none w-0 overflow-hidden border-r-0 opacity-0'
              : 'w-64 border-r border-border opacity-100',
          ]"
        >
          <PhraseTreePanel ref="phraseTreeRef" />
          <Transition name="panel-fade-up">
            <MotifLibraryPanel v-if="store.isEditing" />
          </Transition>
        </aside>

        <!-- 中央三段式主区（1. 操作栏、2. 旋律画布与缩略图、3. 底部状态栏） -->
        <div
          :class="[
            'flex min-w-0 flex-1 flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
            zenActive ? 'p-4' : 'p-3',
          ]"
        >
          <!-- 区块 1：主操作栏与动效叠加音轨子栏 -->
          <div
            :class="[
              'shrink-0 overflow-hidden rounded-lg border border-border bg-card/70 transition-all duration-200',
              zenActive ? 'mb-0 max-h-0 border-0' : 'mb-2.5',
            ]"
          >
            <div
              :class="[
                'flex flex-wrap items-center justify-between gap-2 px-3 transition-all duration-200',
                zenActive
                  ? 'pointer-events-none max-h-0 overflow-hidden py-0 opacity-0'
                  : 'max-h-24 py-1.5 opacity-100',
              ]"
            >
              <div class="flex items-center gap-2">
                <Transition name="fade-fast" mode="out-in">
                  <div v-if="store.isEditing" key="edit-actions" data-onboarding="edit-add-btns" class="flex items-center gap-2">
                    <a-button
                      size="small"
                      :disabled="!store.activePhraseId"
                      @click="store.addMotif()"
                    >
                      <template #icon><Plus class="h-3.5 w-3.5" /></template>
                      添加动机
                    </a-button>
                    <a-button
                      size="small"
                      :disabled="!store.activePhraseId"
                      @click="store.addNoteAfterSelection()"
                    >
                      <template #icon><Plus class="h-3.5 w-3.5" /></template>
                      添加音符
                    </a-button>
                  </div>
                  <span v-else key="browse-hint" class="text-xs text-muted-foreground">
                    浏览与播放模式 · 按 <kbd class="rounded border border-border/80 bg-secondary px-1 py-0.5 font-mono text-[10px] text-foreground">E</kbd> 进入编辑
                  </span>
                </Transition>

                <span class="inline-flex" data-onboarding="shortcuts-btn">
                  <ShortcutsPopover v-model:open="shortcutsOpen" />
                </span>
              </div>

              <div class="flex items-center gap-2">
                <span class="inline-flex" data-onboarding="stem-split-btn">
                  <StemSplitStatusButton
                    :project-id="store.project?.id ?? null"
                    :disabled="!store.project"
                  />
                </span>
                <a-popover
                  v-model:open="ioMenuOpen"
                  trigger="click"
                  placement="bottomRight"
                  :overlay-inner-style="{ padding: '6px' }"
                >
                  <template #content>
                    <div class="w-44 space-y-0.5 text-xs">
                      <button
                        type="button"
                        class="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent hover:text-primary"
                        @click="handleToolMidiImport"
                      >
                        <FileMusic class="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span>导入 MIDI (.mid)</span>
                      </button>

                      <button
                        type="button"
                        :disabled="!canExportMidi"
                        class="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground"
                        @click="handleToolMidiExport"
                      >
                        <Download class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>导出当前乐句(.mid)</span>
                      </button>

                      <div class="my-1 h-px bg-border/60" />

                      <button
                        type="button"
                        :disabled="!store.project"
                        class="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground"
                        @click="handleToolArchiveExport"
                      >
                        <Archive class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>备份整首曲目</span>
                      </button>
                    </div>
                  </template>
                  <a-button size="small" data-onboarding="io-btn" :disabled="!store.project">
                    <template #icon><ArrowLeftRight class="h-3.5 w-3.5" /></template>
                    导入导出
                  </a-button>
                </a-popover>
                <EditorSettingsPopover />
                <VoiceOverlayButton />
              </div>
            </div>

            <VoiceOverlayBar
              v-if="!zenActive"
              embedded
              :disabled="zenRecorder.isRecording.value"
            />
          </div>

          <!-- 区块 2：视觉旋律画布与内嵌缩略图滚动条 -->
          <div ref="editorCanvasStageRef" class="flex min-h-0 flex-1 flex-col">
            <MelodyCanvas
              :hide-grid="zenActive"
              @request-import-midi="handleToolMidiImport"
              @request-create-phrase="handleEmptyCreatePhrase"
            />
          </div>

          <!-- 区块 3：底部独立状态栏 -->
          <div
            :class="[
              'flex shrink-0 items-center justify-between gap-3 px-1 text-[11px] transition-all duration-200',
              zenActive
                ? 'pointer-events-none mt-0 h-0 overflow-hidden opacity-0'
                : 'mt-1.5 h-6 opacity-100',
            ]"
          >
            <div
              v-if="store.isEditing"
              class="flex min-w-0 flex-1 items-center gap-x-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">1–7</kbd><span class="text-muted-foreground">音高</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">0</kbd><span class="text-muted-foreground">休止</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">←→</kbd><span class="text-muted-foreground">切音符</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">↑↓</kbd><span class="text-muted-foreground">高度</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">Enter</kbd><span class="text-muted-foreground">后插</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">Shift+Enter</kbd><span class="text-muted-foreground">前插</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">Del</kbd><span class="text-muted-foreground">删除</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">Space</kbd><span class="text-muted-foreground">播放</span></span>
              <span class="hidden h-3 w-px shrink-0 bg-border xl:inline-block" />
              <span class="hidden shrink-0 items-center gap-1 xl:inline-flex"><kbd class="font-mono font-semibold text-primary">拉框</kbd><span class="text-muted-foreground">多选</span></span>
              <span class="hidden h-3 w-px shrink-0 bg-border xl:inline-block" />
              <span class="hidden shrink-0 items-center gap-1 xl:inline-flex"><kbd class="font-mono font-semibold text-primary">Esc</kbd><span class="text-muted-foreground">取消选中</span></span>
            </div>

            <div
              v-else
              class="flex min-w-0 flex-1 items-center gap-x-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">Space</kbd><span class="text-muted-foreground">播放 / 停止</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">E</kbd><span class="text-muted-foreground">进入编辑</span></span>
              <span class="h-3 w-px shrink-0 bg-border" />
              <span class="inline-flex shrink-0 items-center gap-1"><kbd class="font-mono font-semibold text-primary">点击音符</kbd><span class="text-muted-foreground">单音试听</span></span>
            </div>

            <Transition
              enter-active-class="transition duration-150 ease-out"
              enter-from-class="opacity-0"
              enter-to-class="opacity-100"
              leave-active-class="transition duration-100 ease-in"
              leave-from-class="opacity-100"
              leave-to-class="opacity-0"
            >
              <a-tooltip
                v-if="store.isPlaying && store.autoFollowPaused"
                title="将缩略窗口定位到当前播放音符并恢复自动跟随"
                placement="top"
                :overlay-style="{ maxWidth: 'none', whiteSpace: 'nowrap' }"
              >
                <button
                  type="button"
                  class="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded border-0 bg-transparent px-1.5 text-[11px] font-medium leading-none text-primary transition-colors hover:bg-primary/10"
                  @click="store.resumeAutoFollow()"
                >
                  <LocateFixed class="h-3 w-3" />
                  <span>恢复跟随</span>
                </button>
              </a-tooltip>
            </Transition>

            <div class="flex shrink-0 items-center border-l border-border/80 pl-3 whitespace-nowrap">
              <a-tooltip :title="phraseStatsTooltip" placement="topRight">
                <div class="inline-flex items-center gap-x-2">
                  <span class="inline-flex items-center gap-1">
                    <span class="font-mono font-semibold tabular-nums text-primary">{{ formattedTotalBars }}</span>
                    <span class="text-muted-foreground">小节</span>
                  </span>
                  <span class="h-3 w-px bg-border" />
                  <span class="inline-flex items-center gap-1">
                    <span class="font-mono font-semibold tabular-nums text-primary">{{ formattedTotalBeats }}</span>
                    <span class="text-muted-foreground">拍</span>
                  </span>
                  <span class="h-3 w-px bg-border" />
                  <span class="inline-flex items-center gap-1">
                    <span class="font-mono font-semibold tabular-nums text-primary">{{ formattedTotalSec }}s</span>
                  </span>
                </div>
              </a-tooltip>
            </div>
          </div>
        </div>

        <!-- 右侧边栏：进入编辑模式时平滑滑入 -->
        <Transition name="inspector-slide">
          <div v-if="store.isEditing" class="h-full shrink-0 overflow-hidden">
            <InspectorPanel />
          </div>
        </Transition>
      </div>

      <a-modal
        v-model:open="zenExitConfirmOpen"
        title="正在录制中"
        :mask-closable="false"
        :width="420"
        centered
      >
        <p class="text-sm text-muted-foreground">
          直接退出将丢弃当前尚未导出的录制内容。您可以选择先停止并导出视频，或放弃本次录制直接退出。
        </p>
        <template #footer>
          <div class="flex items-center justify-end gap-2">
            <a-button @click="zenExitConfirmOpen = false">继续录制</a-button>
            <a-button danger @click="confirmZenDiscardAndExit">放弃并退出</a-button>
            <a-button type="primary" @click="confirmZenStopAndExit">停止并导出</a-button>
          </div>
        </template>
      </a-modal>

      <a-modal
        v-model:open="recordPromptOpen"
        title="保存提示"
        centered
        :footer="null"
        :width="420"
      >
        <p class="mb-5 mt-2 text-sm text-muted-foreground">
          当前正处于编辑模式且有未保存的修改，是否保存后再进入录制？
        </p>
        <div class="flex justify-end gap-2">
          <a-button @click="recordPromptOpen = false">取消</a-button>
          <a-button danger :disabled="store.saving" @click="handleDiscardAndRecord">
            放弃并录制
          </a-button>
          <a-button type="primary" :loading="store.saving" @click="handleSaveAndRecord">
            保存并录制
          </a-button>
        </div>
      </a-modal>

      <a-modal
        v-model:open="leavePromptOpen"
        :title="leaveActionType === 'switch' ? '切换曲目前是否保存修改？' : '返回曲库前是否保存修改？'"
        centered
        :footer="null"
        :width="420"
        @cancel="pendingLeaveTarget = null"
      >
        <p class="mb-5 mt-2 text-sm text-muted-foreground">
          {{
            leaveActionType === 'switch'
              ? `检测到当前曲目有未保存的编辑内容，是否保存后再切换到${pendingTargetName ? `「${pendingTargetName}」` : '目标曲目'}？`
              : '检测到本次在编辑模式下有未保存的修改，是否保存后再返回曲库列表页？'
          }}
        </p>
        <div class="flex justify-end gap-2">
          <a-button @click="leavePromptOpen = false; pendingLeaveTarget = null">取消</a-button>
          <a-button danger @click="handleDiscardAndLeave">
            {{ leaveActionType === 'switch' ? '放弃并切换' : '放弃并返回' }}
          </a-button>
          <a-button type="primary" :loading="store.saving" @click="handleSaveAndLeave">
            {{ leaveActionType === 'switch' ? '保存并切换' : '保存并返回' }}
          </a-button>
        </div>
      </a-modal>
    </template>
  </div>
</template>
