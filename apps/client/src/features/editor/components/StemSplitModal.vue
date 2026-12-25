<script setup lang="ts">
/**
 * 本地 AI 音轨拆分弹窗组件：
 * 展示依赖环境自检状态、上传/拖拽触发 Demucs 6 轨分离、单轨互斥试听、主唱去和声、纯伴奏混音、
 * ZIP 打包下载以及 6 鼓件识别结果一键导入为架子鼓音形图（含未保存修改保护确认）。
 */
import { computed, onUnmounted, ref, watch } from 'vue';
import { Modal, message } from 'ant-design-vue';
import {
  AlertCircle,
  Copy,
  Disc3,
  Download,
  FileMusic,
  FolderArchive,
  RefreshCw,
  Scissors,
  Sparkles,
  Upload,
} from 'lucide-vue-next';
import { midiTrackToMotifs, type PhraseNode } from '@music-analysis/shared';
import { useStemSplitStore } from '@/stores/stemSplitStore';
import { useEditorStore } from '../stores/editorStore';
import { editorApi } from '../api/editorApi';
import type { AudioStemItem } from '../api/audioApi';
import { DEMO_LOCAL_SETUP_COMMAND, IS_DEMO_MODE } from '@/demo/demoBackend';

const stemStore = useStemSplitStore();
const editorStore = useEditorStore();
const fileInputRef = ref<HTMLInputElement | null>(null);
const stemListRef = ref<HTMLElement | null>(null);
const isDragOver = ref(false);
const importingDrums = ref(false);

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|flac|ogg)$/i;

function pauseAllStemAudios() {
  if (!stemListRef.value) return;
  const audios = stemListRef.value.querySelectorAll('audio');
  for (const audio of audios) {
    if (!audio.paused) {
      audio.pause();
    }
  }
}

watch(
  () => stemStore.modalOpen,
  (open) => {
    if (!open) {
      pauseAllStemAudios();
    }
  },
);

onUnmounted(() => {
  pauseAllStemAudios();
});

function handleStemAudioPlay(e: Event) {
  const current = e.target as HTMLAudioElement | null;
  if (!current || !stemListRef.value) return;
  const audios = stemListRef.value.querySelectorAll('audio');
  for (const audio of audios) {
    if (audio !== current && !audio.paused) {
      audio.pause();
    }
  }
}

function handleAudioDrop(e: DragEvent) {
  isDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!AUDIO_EXT_RE.test(file.name) && !file.type.startsWith('audio/')) {
    message.warning('请拖入 MP3 / WAV / M4A / FLAC / OGG 格式的音频文件');
    return;
  }
  void stemStore.startSeparation(file);
}

const missingDeps = computed(() => {
  if (!stemStore.env) return [];
  const items: string[] = [];
  if (!stemStore.env.ffmpeg) items.push('ffmpeg');
  if (!stemStore.env.torch) items.push('PyTorch');
  if (!stemStore.env.demucs) items.push('Demucs v4');
  if (!stemStore.env.prettyMidi) items.push('pretty-midi');
  return items;
});

const hasSplitVocals = computed(() =>
  Boolean(
    stemStore.job?.stems.some(
      (s) => s.name === 'lead_vocals' || s.name === 'backing_vocals',
    ),
  ),
);

const hasInstrumental = computed(() =>
  Boolean(stemStore.job?.stems.some((s) => s.name === 'instrumental')),
);

const hasDrumsStem = computed(() =>
  Boolean(stemStore.job?.stems.some((s) => s.name === 'drums')),
);

const drumState = computed(() => stemStore.job?.drumTranscribe);

const zipDownloadUrl = computed(() =>
  stemStore.job ? `/api/audio/jobs/${encodeURIComponent(stemStore.job.id)}/stems.zip` : '',
);

const canDeharmonize = computed(() => Boolean(stemStore.env?.audioSeparator));

function getDrumMidiDownloadName(): string {
  const base = (stemStore.job?.originalName || 'audio').replace(/\.[^.]+$/, '');
  return `${base} - 架子鼓多件.mid`;
}

async function handleImportRecognizedDrums() {
  const midiUrl = drumState.value?.midiUrl;
  if (!midiUrl || !editorStore.project) return;

  if (editorStore.isEditing && editorStore.motifsDirty) {
    const confirmed = await new Promise<boolean>((resolve) => {
      Modal.confirm({
        title: '当前乐句有未保存修改',
        content: '导入识别的架子鼓会切换到新乐句，是否先保存当前修改后再导入？',
        okText: '保存并导入',
        cancelText: '取消',
        centered: true,
        onOk: async () => {
          await editorStore.saveCurrentMotifs({ exitEditMode: false });
          resolve(true);
        },
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  importingDrums.value = true;
  try {
    const res = await fetch(midiUrl);
    if (!res.ok) throw new Error('下载鼓组 MIDI 失败');
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const base = (stemStore.job?.originalName || '架子鼓').replace(/\.[^.]+$/, '');
    const phraseName = `${base} - 架子鼓`;
    const converted = midiTrackToMotifs(bytes, 0, {
      phraseName,
      barsPerMotif: 2,
      includeRests: false,
      voiceRole: 'drums',
    });
    if (converted.noteCount === 0) {
      message.warning('未识别到可导入的鼓点音符');
      return;
    }
    if (converted.truncated && converted.truncatedAtSec !== null) {
      message.warning(
        `鼓点数超过上限（2000 音），已导入前 ${converted.importedSoundNoteCount} 个鼓点（截至约 ${converted.truncatedAtSec}s）`,
        5,
      );
    }

    const newNode: PhraseNode = {
      id: `phr-${Math.random().toString(36).slice(2, 8)}`,
      title: phraseName,
      is_category: false,
      children: [],
    };
    const nextTree = JSON.parse(JSON.stringify(editorStore.phraseTree)) as PhraseNode[];
    if (nextTree.length > 0 && nextTree[0].is_category) {
      nextTree[0].children.push(newNode);
    } else {
      nextTree.push(newNode);
    }

    await editorApi.saveMotifs(newNode.id, converted.motifs);
    await editorStore.savePhraseNotationSettings(
      newNode.id,
      'movable',
      editorStore.project.key_signature || 'C',
      'drums',
    );
    await editorStore.savePhraseTree(nextTree, { skipMotifLibraryRefresh: true });
    void editorStore.refreshMotifLibraryIfLoaded();
    stemStore.closeModal();
    await editorStore.selectPhrase(newNode.id);
    message.success(`已导入架子鼓音形图「${phraseName}」（共 ${converted.noteCount} 个鼓点）`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导入架子鼓音形图失败');
  } finally {
    importingDrums.value = false;
  }
}

function getStemDownloadName(stem: AudioStemItem): string {
  const base = (stemStore.job?.originalName || 'audio').replace(/\.[^.]+$/, '');
  const ext = stem.filename.split('.').pop() || 'mp3';
  return `${base} - ${stem.label}.${ext}`;
}

async function copySetupCommand() {
  const cmd = IS_DEMO_MODE ? DEMO_LOCAL_SETUP_COMMAND : stemStore.env?.setupCommand;
  if (!cmd) return;
  try {
    await navigator.clipboard.writeText(cmd);
    message.success('已复制安装命令');
  } catch {
    message.info(`请在终端执行：${cmd}`);
  }
}

function handleFileSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  void stemStore.startSeparation(file);
}
</script>

<template>
  <a-modal
    :open="stemStore.modalOpen"
    title="音轨拆分"
    :width="560"
    :footer="null"
    centered
    @cancel="stemStore.closeModal()"
  >
    <div class="space-y-4 py-1">
      <!-- 静态演示模式专属提示：AI 音轨分离需本地运行 Python Worker -->
      <div
        v-if="IS_DEMO_MODE"
        class="space-y-3 rounded-lg border border-sky-500/35 bg-sky-500/10 p-5"
      >
        <div class="flex items-start gap-2.5">
          <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
          <div class="min-w-0 space-y-1.5 text-xs">
            <p class="m-0 font-semibold text-foreground">
              AI 音轨拆分需连接本地音频引擎
            </p>
            <p class="m-0 leading-relaxed text-foreground/80">
              AI 音轨分离、主唱去和声与 6 鼓件识别依赖本地 Python / PyTorch 推理环境。你可以克隆仓库并在本地一键安装后使用：
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 rounded bg-background/85 px-2.5 py-1.5 font-mono text-[11px]">
          <code class="flex-1 truncate">{{ DEMO_LOCAL_SETUP_COMMAND }}</code>
          <a-button size="small" type="text" @click="copySetupCommand">
            <template #icon><Copy class="h-3.5 w-3.5" /></template>
          </a-button>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <a-button size="small" @click="stemStore.closeModal()">关闭</a-button>
          <a-button
            v-if="editorStore.project"
            size="small"
            type="primary"
            @click="stemStore.requestOpenMidiImport()"
          >
            <template #icon><FileMusic class="h-3.5 w-3.5" /></template>
            已有 MIDI？直接导入分析
          </a-button>
        </div>
      </div>

      <!-- 静默环境检测加载态 -->
      <div
        v-else-if="stemStore.envLoading"
        class="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-border/70 bg-background/50 py-12"
      >
        <a-spin />
        <span class="text-xs text-muted-foreground">正在检测本地音频分离环境...</span>
      </div>

      <!-- 环境检测失败或依赖不完整时的拦截提示态 -->
      <div
        v-else-if="stemStore.envError || !stemStore.env?.ready"
        class="space-y-3 rounded-lg border border-amber-500/35 bg-amber-500/10 p-5"
      >
        <div class="flex items-start gap-2.5">
          <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div class="min-w-0 space-y-1 text-xs">
            <p class="m-0 font-semibold text-foreground">
              {{ stemStore.envError ? '本地音频引擎检测失败' : '本地音频分离环境尚未就绪' }}
            </p>
            <p v-if="stemStore.envError" class="m-0 text-foreground/80">
              {{ stemStore.envError }}
            </p>
            <p v-else class="m-0 text-foreground/80">
              缺少必要组件：<strong>{{ missingDeps.join('、') || '音频依赖' }}</strong>。完成安装后即可使用音轨拆分功能。
            </p>
          </div>
        </div>

        <div
          v-if="stemStore.env?.setupCommand"
          class="flex items-center gap-2 rounded bg-background/85 px-2.5 py-1.5 font-mono text-[11px]"
        >
          <code class="flex-1 truncate">{{ stemStore.env.setupCommand }}</code>
          <a-button size="small" type="text" @click="copySetupCommand">
            <template #icon><Copy class="h-3.5 w-3.5" /></template>
          </a-button>
        </div>

        <div class="flex items-center justify-end gap-2">
          <a-button size="small" @click="stemStore.closeModal()">关闭</a-button>
          <a-button size="small" type="primary" @click="stemStore.checkEnv(true)">
            <template #icon><RefreshCw class="h-3.5 w-3.5" /></template>
            重新检测
          </a-button>
        </div>
      </div>

      <!-- 就绪步骤 1：音频上传（支持点击与拖拽） -->
      <div
        v-else-if="!stemStore.job"
        :class="[
          'rounded-lg border border-dashed p-8 text-center transition-colors',
          isDragOver
            ? 'border-primary bg-primary/10'
            : 'border-border hover:border-primary/50',
        ]"
        @dragenter.prevent="isDragOver = true"
        @dragover.prevent="isDragOver = true"
        @dragleave.prevent="isDragOver = false"
        @drop.prevent="handleAudioDrop"
      >
        <input
          ref="fileInputRef"
          type="file"
          accept=".mp3,.wav,.m4a,.flac,.ogg,audio/*"
          class="hidden"
          @change="handleFileSelected"
        />
        <Upload class="mx-auto mb-2.5 h-6 w-6 text-primary" />
        <p class="m-0 text-[13px] font-medium text-foreground">
          {{ isDragOver ? '松开鼠标即可开始分轨' : '拖拽音频到这里，或点击选择音乐' }}
        </p>
        <p class="mt-1 text-[11.5px] text-muted-foreground">
          支持 MP3 / WAV / M4A / FLAC（200MB 以内）· 自动分离人声、钢琴、吉他、贝斯、鼓组等 6 轨
        </p>
        <a-button
          type="primary"
          class="mt-4"
          :loading="stemStore.uploading"
          @click="fileInputRef?.click()"
        >
          选择音频并开始分轨
        </a-button>
      </div>

      <!-- 就绪步骤 2：音轨分离进度展示 -->
      <div
        v-else-if="stemStore.isSeparating"
        class="space-y-3 rounded-lg border border-border/80 p-5"
      >
        <div class="flex items-center justify-between text-xs">
          <span class="truncate font-medium text-foreground">{{ stemStore.job.originalName }}</span>
          <span class="shrink-0 font-mono text-primary">{{ stemStore.job.percent }}%</span>
        </div>
        <div class="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            class="h-full rounded-full bg-primary transition-all duration-300"
            :style="{ width: `${stemStore.job.percent}%` }"
          />
        </div>
        <div class="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
          <span>{{ stemStore.job.message }}</span>
          <span class="shrink-0 text-[11px] opacity-80">可关闭窗口，任务将在后台继续</span>
        </div>
      </div>

      <!-- 就绪步骤 2b：分离失败错误提示 -->
      <div
        v-else-if="stemStore.job.status === 'failed'"
        class="space-y-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs"
      >
        <p class="m-0 font-medium text-rose-600 dark:text-rose-400">分离失败</p>
        <p class="m-0 whitespace-pre-wrap text-[11.5px] text-foreground/85">
          {{ stemStore.job.error }}
        </p>
        <a-button size="small" @click="stemStore.resetJob()">
          <template #icon><Upload class="h-3.5 w-3.5" /></template>
          重新上传
        </a-button>
      </div>

      <!-- 就绪步骤 3：分轨试听、可选人声再分离与下载 -->
      <div v-else-if="stemStore.job.status === 'completed'" class="space-y-3">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="truncate font-semibold text-foreground">
            {{ stemStore.job.originalName }} · 已分离 {{ stemStore.job.stems.length }} 条 MP3
          </span>
          <div class="flex shrink-0 items-center gap-1.5">
            <a
              :href="zipDownloadUrl"
              class="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground no-underline transition-colors hover:border-primary hover:text-primary"
            >
              <FolderArchive class="h-3 w-3" />
              下载全部
            </a>
            <a-button
              size="small"
              type="text"
              :disabled="stemStore.isDeharmonizing || stemStore.isDrumTranscribing || stemStore.mixingInstrumental"
              @click="stemStore.resetJob()"
            >
              <template #icon><Upload class="h-3 w-3" /></template>
              重新上传
            </a-button>
          </div>
        </div>

        <!-- 一键主唱/伴唱再分离与去主唱伴奏混音 -->
        <div class="space-y-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="font-medium text-foreground">
                {{ hasSplitVocals ? '已完成主唱与和声拆分' : '需要更干净的主唱人声或纯伴奏？' }}
              </div>
              <div class="text-[11px] text-muted-foreground">
                {{
                  stemStore.isDeharmonizing
                    ? '可关闭窗口，主唱与和声拆分将在后台继续'
                    : hasSplitVocals
                      ? '「人声 · 主唱」与「人声 · 和声」已加入列表，也可一键混出无主唱纯伴奏'
                      : '可继续拆出「主唱 / 和声」，或一键混出「无主唱伴奏」'
                }}
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <a-button
                size="small"
                :loading="stemStore.mixingInstrumental"
                :disabled="stemStore.isDeharmonizing"
                @click="stemStore.mixInstrumental()"
              >
                <template #icon><Disc3 class="h-3.5 w-3.5" /></template>
                {{ hasInstrumental ? '重新混纯伴奏' : '生成无主唱伴奏' }}
              </a-button>
              <a-button
                size="small"
                type="primary"
                :ghost="hasSplitVocals"
                :loading="stemStore.isDeharmonizing"
                :disabled="!canDeharmonize || stemStore.mixingInstrumental"
                @click="stemStore.startDeharmonize()"
              >
                <template #icon><Scissors class="h-3.5 w-3.5" /></template>
                {{ hasSplitVocals ? '重新拆分' : '拆分主唱与和声' }}
              </a-button>
            </div>
          </div>

          <div v-if="stemStore.job.deharmonize?.status === 'running'" class="space-y-1 pt-0.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-foreground/85">{{ stemStore.job.deharmonize.message }}</span>
              <span class="font-mono text-primary">{{ stemStore.job.deharmonize.percent }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="h-full rounded-full bg-primary transition-all duration-300"
                :style="{ width: `${stemStore.job.deharmonize.percent}%` }"
              />
            </div>
          </div>
          <p
            v-else-if="stemStore.job.deharmonize?.status === 'failed'"
            class="m-0 text-[11px] text-rose-500"
          >
            {{ stemStore.job.deharmonize.error || stemStore.job.deharmonize.message }}
          </p>
        </div>

        <!-- One-click 6-Piece Drum Recognition (MDX23C-DrumSep -> Multi-Kit GM MIDI & 咚次哒次) -->
        <div
          v-if="hasDrumsStem"
          class="space-y-2 rounded-lg border border-orange-500/25 bg-orange-500/5 px-3 py-2.5 text-xs"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="font-medium text-foreground">
                {{
                  drumState?.status === 'completed'
                    ? `已完成 6 鼓件识别（共 ${drumState.noteCount ?? 0} 个鼓点）`
                    : '把「鼓组」自动识别成多鼓件架子鼓（咚 / 哒 / 次 / 哐 / 通）？'
                }}
              </div>
              <div class="text-[11px] text-muted-foreground">
                <template v-if="stemStore.isDrumTranscribing">
                  可关闭窗口，6 鼓件识别将在后台继续
                </template>
                <template v-else-if="drumState?.status === 'completed' && drumState.partCounts">
                  咚 {{ drumState.partCounts.kick }} · 哒 {{ drumState.partCounts.snare }} · 次 {{ drumState.partCounts.hihat }} · 哐 {{ drumState.partCounts.crash }} · 通 {{ drumState.partCounts.tom }}
                </template>
                <template v-else>
                  本地 MDX23C-DrumSep 先拆 6 件独立鼓轨再抓瞬态，输出标准多鼓件 .mid 并支持一键导入
                </template>
              </div>
            </div>
            <div class="flex shrink-0 flex-wrap items-center gap-1.5">
              <template v-if="drumState?.status === 'completed' && drumState.midiUrl">
                <a
                  :href="drumState.midiUrl"
                  :download="getDrumMidiDownloadName()"
                  class="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground no-underline transition-colors hover:border-primary hover:text-primary"
                >
                  <Download class="h-3 w-3" />
                  下载鼓 .mid
                </a>
                <a-button
                  v-if="editorStore.project"
                  size="small"
                  type="primary"
                  :loading="importingDrums"
                  @click="handleImportRecognizedDrums"
                >
                  <template #icon><FileMusic class="h-3.5 w-3.5" /></template>
                  一键导入音形图
                </a-button>
              </template>
              <a-button
                size="small"
                :type="drumState?.status === 'completed' ? 'text' : 'primary'"
                :ghost="drumState?.status !== 'completed'"
                :loading="stemStore.isDrumTranscribing"
                :disabled="!canDeharmonize || stemStore.isDeharmonizing"
                @click="stemStore.startDrumTranscribe(editorStore.project?.bpm)"
              >
                <template #icon><Sparkles class="h-3.5 w-3.5" /></template>
                {{ drumState?.status === 'completed' ? '重识' : '识别多件鼓' }}
              </a-button>
            </div>
          </div>

          <div v-if="drumState?.status === 'running'" class="space-y-1 pt-0.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-foreground/85">{{ drumState.message }}</span>
              <span class="font-mono text-orange-500">{{ drumState.percent }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="h-full rounded-full bg-orange-500 transition-all duration-300"
                :style="{ width: `${drumState.percent}%` }"
              />
            </div>
          </div>
          <p
            v-else-if="drumState?.status === 'failed'"
            class="m-0 text-[11px] text-rose-500"
          >
            {{ drumState.error || drumState.message }}
          </p>
        </div>

        <!-- 分轨结果列表（互斥内联试听与 MP3 直接下载） -->
        <div ref="stemListRef" class="max-h-[280px] space-y-2 overflow-y-auto pr-1">
          <div
            v-for="stem in stemStore.job.stems"
            :key="stem.name"
            :class="[
              'flex flex-col gap-1.5 rounded-lg border p-2.5 transition-colors',
              stem.name === 'lead_vocals'
                ? 'border-primary/50 bg-primary/5'
                : 'border-border/80 bg-background/40',
            ]"
          >
            <div class="flex items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2">
                <span class="font-medium text-foreground">{{ stem.label }}</span>
                <span class="font-mono text-[10.5px] text-muted-foreground">
                  {{ (stem.size / 1024 / 1024).toFixed(1) }} MB
                </span>
              </div>
              <a
                :href="stem.url"
                :download="getStemDownloadName(stem)"
                class="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground no-underline transition-colors hover:border-primary hover:text-primary"
              >
                <Download class="h-3 w-3" />
                下载 MP3
              </a>
            </div>
            <audio
              :src="stem.url"
              controls
              preload="metadata"
              class="h-7 w-full"
              @play="handleStemAudioPlay"
            />
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-1">
          <a-button @click="stemStore.closeModal()">关闭</a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>
