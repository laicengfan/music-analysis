<script setup lang="ts">
/**
 * DAW MIDI 智能导入弹窗组件：
 * 支持拖入 .mid 文件、自动检测 BPM/拍号/主调/鼓轨角色、区间裁剪、动机分桶与同步曲目元信息。
 */
import { computed, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { FileMusic } from 'lucide-vue-next';
import {
  MAJOR_KEY_OPTIONS,
  inspectMidiBuffer,
  midiTrackToMotifs,
  type MidiInspection,
  type Motif,
  type VoiceRole,
} from '@music-analysis/shared';

export interface ImportedMelodyPayload {
  phraseName: string;
  stemName: string;
  stemLabel: string;
  audioUrl: string;
  midiUrl?: string;
  engine: 'basic-pitch' | 'torchcrepe' | 'midi';
  bpm: number;
  timeSignature?: string;
  key: string;
  voiceRole?: VoiceRole;
  notationMode?: 'fixed' | 'movable';
  keySignature?: string;
  syncProjectKey?: boolean;
  syncProjectTempo?: boolean;
  noteCount: number;
  motifs: Motif[];
}

const props = defineProps<{
  open: boolean;
  projectKey?: string;
  projectBpm?: number;
  projectTimeSignature?: string;
}>();

const emit = defineEmits<{
  cancel: [];
  imported: [payload: ImportedMelodyPayload];
}>();

const midiFileInputRef = ref<HTMLInputElement | null>(null);
const isDragOver = ref(false);
const midiFileName = ref('');
const midiBytes = ref<Uint8Array | null>(null);
const midiInfo = ref<MidiInspection | null>(null);
const midiTrackIndex = ref<number>(0);
const midiBarsPerMotif = ref<number>(2);
const midiIncludeRests = ref<boolean>(true);
const midiStartSec = ref<number | undefined>(undefined);
const midiEndSec = ref<number | undefined>(undefined);
const midiPhraseName = ref('');
const midiNotationMode = ref<'fixed' | 'movable'>('movable');
const midiKeySignature = ref<string>('C');
const midiDetectedKey = ref<string>('C');
const midiSyncProjectKey = ref<boolean>(false);
const midiSyncProjectTempo = ref<boolean>(false);
const midiVoiceRole = ref<VoiceRole>('melody');

const midiRoleOptions = [
  { label: '旋律球', value: 'melody' },
  { label: '架子鼓 咚次哒次', value: 'drums' },
];

const midiRoleBadgeMap: Record<VoiceRole, string> = {
  melody: '旋律',
  drums: '架子鼓',
};

const selectedTrack = computed(
  () => midiInfo.value?.tracks.find((t) => t.index === midiTrackIndex.value) ?? null,
);

const isSinglePitchDrumWarning = computed(
  () =>
    midiVoiceRole.value === 'drums' &&
    Boolean(selectedTrack.value) &&
    selectedTrack.value!.noteCount > 1 &&
    selectedTrack.value!.pitchMin === selectedTrack.value!.pitchMax,
);

const midiTempoDiffers = computed(() => {
  if (!midiInfo.value) return false;
  // 仅当 MIDI 文件自带速度/拍号轨时才对比项目元信息差异，避免无速度轨片段误弹同步提示
  const bpmDiff =
    midiInfo.value.hasEmbeddedTempo &&
    typeof props.projectBpm === 'number' &&
    Math.abs(Math.round(midiInfo.value.bpm) - Math.round(props.projectBpm)) >= 1;
  const sigDiff =
    midiInfo.value.hasEmbeddedTimeSignature &&
    Boolean(props.projectTimeSignature) &&
    midiInfo.value.timeSignature !== props.projectTimeSignature;
  return bpmDiff || sigDiff;
});

const midiNotationOptions = [
  { label: '首调', value: 'movable' },
  { label: '固定调', value: 'fixed' },
];

const midiKeyOptions = MAJOR_KEY_OPTIONS.map((k) => ({
  label: k.label,
  value: k.value,
}));

function applyDetectedKeyForTrack(trackIdx: number) {
  const track = midiInfo.value?.tracks.find((t) => t.index === trackIdx);
  midiVoiceRole.value = track?.suggestedRole ?? 'melody';
  const detected = track?.detectedKey || midiInfo.value?.detectedKey || 'C';
  midiDetectedKey.value = detected;
  midiNotationMode.value = 'movable';
  const curProjKey = props.projectKey || 'C';
  if (midiVoiceRole.value === 'drums') {
    midiKeySignature.value = curProjKey;
    midiSyncProjectKey.value = false;
  } else if (curProjKey !== 'C') {
    midiKeySignature.value = curProjKey;
    midiSyncProjectKey.value = false;
  } else {
    midiKeySignature.value = detected;
    midiSyncProjectKey.value = detected !== 'C';
  }
}

watch(midiTrackIndex, (idx) => {
  if (midiInfo.value) {
    applyDetectedKeyForTrack(idx);
  }
});

function loadMidiFile(file: File) {
  void file.arrayBuffer().then((buf) => {
    try {
      const bytes = new Uint8Array(buf);
      const info = inspectMidiBuffer(bytes, {
        fallbackBpm: props.projectBpm,
        fallbackTimeSignature: props.projectTimeSignature,
      });
      if (info.tracks.length === 0) {
        message.warning('该 MIDI 文件没有包含有效音符的轨道');
        return;
      }
      midiFileName.value = file.name;
      midiBytes.value = bytes;
      midiInfo.value = info;
      const firstTrack = info.tracks[0];
      midiTrackIndex.value = firstTrack.index;
      const base = file.name.replace(/\.(mid|midi)$/i, '');
      midiPhraseName.value =
        info.tracks.length > 1 ? `${base} - ${firstTrack.name}` : base;
      midiStartSec.value = undefined;
      midiEndSec.value = undefined;
      applyDetectedKeyForTrack(firstTrack.index);
      midiSyncProjectTempo.value = midiTempoDiffers.value;
    } catch (err) {
      message.error(err instanceof Error ? `解析 MIDI 失败: ${err.message}` : '无法解析 MIDI 文件');
    }
  });
}

function handleMidiFileSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  loadMidiFile(file);
}

function handleMidiDrop(e: DragEvent) {
  isDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.(mid|midi)$/i.test(file.name)) {
    message.warning('请拖入标准 .mid / .midi 文件');
    return;
  }
  loadMidiFile(file);
}

function handleDirectMidiImport() {
  if (!midiBytes.value || !midiInfo.value) return;
  try {
    const name =
      midiPhraseName.value.trim() ||
      midiFileName.value.replace(/\.(mid|midi)$/i, '') ||
      'MIDI 导入';
    const converted = midiTrackToMotifs(midiBytes.value, midiTrackIndex.value, {
      phraseName: name,
      barsPerMotif: midiBarsPerMotif.value || 2,
      includeRests: midiVoiceRole.value === 'drums' ? false : midiIncludeRests.value,
      startSec: midiStartSec.value,
      endSec: midiEndSec.value,
      voiceRole: midiVoiceRole.value,
      fallbackBpm: props.projectBpm,
      fallbackTimeSignature: props.projectTimeSignature,
    });
    if (converted.noteCount === 0) {
      message.warning('所选时间范围内没有可导入的音符');
      return;
    }
    if (converted.truncated && converted.truncatedAtSec !== null) {
      message.warning(
        `音符数超过上限（2000 音），已导入前 ${converted.importedSoundNoteCount} 音（截至约 ${converted.truncatedAtSec}s）`,
        5,
      );
    }
    const track = midiInfo.value.tracks.find((t) => t.index === midiTrackIndex.value);
    emit('imported', {
      phraseName: name,
      stemName: 'midi',
      stemLabel: track ? `MIDI · ${track.name}` : 'MIDI 文件',
      audioUrl: '',
      engine: 'midi',
      bpm: converted.bpm,
      timeSignature: converted.timeSignature,
      key: midiKeySignature.value,
      voiceRole: midiVoiceRole.value,
      notationMode: midiNotationMode.value,
      keySignature: midiKeySignature.value,
      syncProjectKey:
        midiVoiceRole.value !== 'drums' &&
        midiNotationMode.value === 'movable' &&
        midiSyncProjectKey.value,
      syncProjectTempo: midiTempoDiffers.value && midiSyncProjectTempo.value,
      noteCount: converted.noteCount,
      motifs: converted.motifs,
    });
    resetMidiImport();
  } catch (err) {
    message.error(err instanceof Error ? err.message : 'MIDI 导入失败');
  }
}

function resetMidiImport() {
  midiFileName.value = '';
  midiBytes.value = null;
  midiInfo.value = null;
  midiTrackIndex.value = 0;
  midiPhraseName.value = '';
  midiStartSec.value = undefined;
  midiEndSec.value = undefined;
  midiNotationMode.value = 'movable';
  midiKeySignature.value = props.projectKey || 'C';
  midiDetectedKey.value = 'C';
  midiSyncProjectKey.value = false;
  midiSyncProjectTempo.value = false;
  midiVoiceRole.value = 'melody';
}

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiNumToName(m: number): string {
  return `${MIDI_NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
}
</script>

<template>
  <a-modal
    :open="open"
    title="导入 MIDI (.mid)"
    :width="560"
    :footer="null"
    centered
    @cancel="emit('cancel')"
  >
    <div class="space-y-4 py-1">
      <div
        v-if="!midiInfo"
        :class="[
          'rounded-lg border border-dashed p-8 text-center transition-colors',
          isDragOver
            ? 'border-primary bg-primary/10'
            : 'border-border hover:border-primary/50',
        ]"
        @dragenter.prevent="isDragOver = true"
        @dragover.prevent="isDragOver = true"
        @dragleave.prevent="isDragOver = false"
        @drop.prevent="handleMidiDrop"
      >
        <input
          ref="midiFileInputRef"
          type="file"
          accept=".mid,.midi,audio/midi,audio/x-midi"
          class="hidden"
          @change="handleMidiFileSelected"
        />
        <FileMusic class="mx-auto mb-2.5 h-6 w-6 text-primary" />
        <p class="m-0 text-[13px] font-medium text-foreground">
          {{ isDragOver ? '松开鼠标即可解析 MIDI' : '拖拽 .mid 文件到这里，或点击选择' }}
        </p>
        <p class="mt-1 text-[11.5px] text-muted-foreground">
          本地秒级解析并自动按小节拆分动机 · 导入后自动进入编辑态以便微调
        </p>
        <a-button type="primary" class="mt-4" @click="midiFileInputRef?.click()">
          选择 MIDI 文件
        </a-button>
      </div>

      <div v-else class="space-y-3">
        <div class="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-xs">
          <div class="min-w-0">
            <div class="truncate font-semibold text-foreground">{{ midiFileName }}</div>
            <div class="text-[11px] text-muted-foreground">
              BPM {{ midiInfo.bpm }} · {{ midiInfo.timeSignature }} · 时长 {{ midiInfo.durationSec }}s · 识别调性 1={{ midiDetectedKey }}
            </div>
          </div>
          <a-button size="small" type="text" @click="resetMidiImport">重选文件</a-button>
        </div>

        <div class="max-h-[180px] space-y-1.5 overflow-y-auto pr-1">
          <label
            v-for="t in midiInfo.tracks"
            :key="t.index"
            :class="[
              'flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors',
              midiTrackIndex === t.index
                ? 'border-primary bg-primary/5'
                : 'border-border/80 hover:border-primary/40',
            ]"
          >
            <div class="flex items-center gap-2">
              <input
                v-model="midiTrackIndex"
                type="radio"
                :value="t.index"
                class="accent-primary"
              />
              <span class="font-medium text-foreground">{{ t.name }}</span>
              <span
                :class="[
                  'rounded px-1.5 py-0.5 text-[10px] font-medium',
                  t.suggestedRole === 'drums'
                    ? 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                    : 'bg-secondary text-muted-foreground',
                ]"
              >
                {{ midiRoleBadgeMap[t.suggestedRole] }}
              </span>
              <span v-if="t.instrument" class="text-[10.5px] text-muted-foreground">
                {{ t.instrument }}
              </span>
            </div>
            <span class="font-mono text-[10.5px] text-muted-foreground">
              {{ t.noteCount }} 音<template v-if="t.suggestedRole !== 'drums'"> · {{ midiNumToName(t.pitchMin) }}–{{ midiNumToName(t.pitchMax) }}</template>
            </span>
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs">
          <span class="text-muted-foreground">呈现方式</span>
          <a-segmented
            v-model:value="midiVoiceRole"
            :options="midiRoleOptions"
            size="small"
          />
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div class="space-y-1">
            <span class="text-[11px] text-muted-foreground">每组动机小节数</span>
            <a-input-number v-model:value="midiBarsPerMotif" :min="1" :max="8" size="small" class="w-full" />
          </div>
          <div class="space-y-1">
            <span class="text-[11px] text-muted-foreground">起始秒（可选）</span>
            <a-input-number v-model:value="midiStartSec" :min="0" size="small" placeholder="0" class="w-full" />
          </div>
          <div class="space-y-1">
            <span class="text-[11px] text-muted-foreground">结束秒（可选）</span>
            <a-input-number v-model:value="midiEndSec" :min="1" size="small" placeholder="全部" class="w-full" />
          </div>
        </div>

        <div
          v-if="midiVoiceRole === 'drums'"
          class="space-y-1.5 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-[11.5px] text-foreground/90"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>🥁 保留同拍多鼓件 · 自动映射 <strong>咚</strong>(底鼓) / <strong>哒</strong>(军鼓) / <strong>次</strong>(踩镲) / <strong>哐</strong>(吊镲) / <strong>通</strong>(桶鼓)</span>
            <label
              v-if="midiTempoDiffers"
              class="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-primary"
            >
              <input v-model="midiSyncProjectTempo" type="checkbox" class="accent-primary" />
              <span>同步 {{ Math.round(midiInfo.bpm) }} BPM · {{ midiInfo.timeSignature }}</span>
            </label>
          </div>
          <p
            v-if="isSinglePitchDrumWarning && selectedTrack"
            class="m-0 rounded bg-amber-500/15 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300"
          >
            提示：该鼓轨全部 {{ selectedTrack.noteCount }} 个音符都是同一音高（{{ midiNumToName(selectedTrack.pitchMin) }}），可能来自 DAW 单轨瞬态替换，导入后将只显示单一鼓件。建议在「音轨拆分」里用「识别多件鼓」自动生成 6 鼓件 MIDI。
          </p>
        </div>

        <div
          v-else
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2"
        >
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="text-muted-foreground">简谱记谱</span>
            <a-segmented
              v-model:value="midiNotationMode"
              :options="midiNotationOptions"
              size="small"
            />
            <a-select
              v-if="midiNotationMode === 'movable'"
              v-model:value="midiKeySignature"
              :options="midiKeyOptions"
              size="small"
              class="w-[70px]"
            />
            <button
              v-if="midiNotationMode === 'movable' && midiDetectedKey !== midiKeySignature"
              type="button"
              class="cursor-pointer rounded border-0 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary outline-none transition-colors hover:bg-primary/20"
              @click="midiKeySignature = midiDetectedKey"
            >
              改用识别调 1={{ midiDetectedKey }}
            </button>
            <label
              v-if="midiNotationMode === 'movable' && midiKeySignature !== (props.projectKey || 'C')"
              class="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-primary"
            >
              <input v-model="midiSyncProjectKey" type="checkbox" class="accent-primary" />
              <span>设为本曲主调</span>
            </label>
            <label
              v-if="midiTempoDiffers"
              class="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-primary"
            >
              <input v-model="midiSyncProjectTempo" type="checkbox" class="accent-primary" />
              <span>同步 {{ Math.round(midiInfo.bpm) }} BPM · {{ midiInfo.timeSignature }}</span>
            </label>
          </div>
          <label class="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-foreground">
            <input v-model="midiIncludeRests" type="checkbox" class="accent-primary" />
            <span>保留休止符</span>
          </label>
        </div>

        <div class="space-y-1">
          <span class="text-[11px] text-muted-foreground">导入乐句名称</span>
          <a-input v-model:value="midiPhraseName" size="small" placeholder="输入新乐句名称" />
        </div>

        <div class="flex justify-end gap-2 pt-1">
          <a-button @click="emit('cancel')">关闭</a-button>
          <a-button type="primary" @click="handleDirectMidiImport">导入为新乐句</a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>
