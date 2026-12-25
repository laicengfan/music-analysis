/**
 * 全局 AI 音轨拆分任务状态 Store：
 * 即使关闭分轨弹窗或在首页/编辑页间切换，后台任务轮询、进度胶囊与完成通知仍持续工作。
 * 三套轮询器各自维护代数取消令牌（*PollGen），防止重置或重传后在途响应“诈尸”覆盖新任务。
 */
import { computed, h, ref } from 'vue';
import { defineStore } from 'pinia';
import { Button, message, notification } from 'ant-design-vue';
import {
  audioApi,
  type AudioEnvStatus,
  type AudioSeparationJob,
} from '@/features/editor/api/audioApi';

/** 默认使用的主唱/和声分离模型文件名 */
const DEFAULT_KARAOKE_MODEL =
  'mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt';

type StemTaskStatus = 'idle' | 'running' | 'completed' | 'failed';

export const useStemSplitStore = defineStore('stemSplit', () => {
  const modalOpen = ref(false);
  const activeProjectId = ref<string>('global');
  const zenActive = ref(false);

  const env = ref<AudioEnvStatus | null>(null);
  const envLoading = ref(false);
  const envError = ref<string | null>(null);

  const uploading = ref(false);
  const mixingInstrumental = ref(false);
  const job = ref<AudioSeparationJob | null>(null);
  const unreadOutcome = ref<'completed' | 'failed' | null>(null);
  const midiImportRequestNonce = ref(0);

  // 三组轮询定时器及其代数取消令牌（stop 时自增使在途请求失效）
  let sepPollTimer: number | null = null;
  let deharmonizePollTimer: number | null = null;
  let drumTranscribePollTimer: number | null = null;
  let sepPollGen = 0;
  let deharmonizePollGen = 0;
  let drumTranscribePollGen = 0;

  const isSeparating = computed(
    () => job.value?.status === 'running' || job.value?.status === 'queued',
  );
  const isDeharmonizing = computed(() => job.value?.deharmonize?.status === 'running');
  const isDrumTranscribing = computed(() => job.value?.drumTranscribe?.status === 'running');
  const isRunning = computed(
    () => isSeparating.value || isDeharmonizing.value || isDrumTranscribing.value,
  );

  const activePercent = computed(() => {
    if (isDrumTranscribing.value) return job.value?.drumTranscribe?.percent ?? 0;
    if (isDeharmonizing.value) return job.value?.deharmonize?.percent ?? 0;
    if (isSeparating.value) return job.value?.percent ?? 0;
    return 0;
  });

  const activePhaseLabel = computed(() => {
    if (isDrumTranscribing.value) return '识鼓';
    if (isDeharmonizing.value) return '去和声';
    if (isSeparating.value) return '分轨';
    return '';
  });

  const activeStatusMessage = computed(() => {
    if (isDrumTranscribing.value) {
      return job.value?.drumTranscribe?.message || '正在识别 6 件鼓组...';
    }
    if (isDeharmonizing.value) {
      return job.value?.deharmonize?.message || '正在拆分主唱与和声...';
    }
    if (isSeparating.value) {
      return job.value?.message || '正在分离音轨...';
    }
    if (job.value?.status === 'failed') {
      return job.value.error || '音频分离失败';
    }
    if (job.value?.drumTranscribe?.status === 'failed') {
      return job.value.drumTranscribe.error || '鼓件识别失败';
    }
    if (job.value?.deharmonize?.status === 'failed') {
      return job.value.deharmonize.error || '主唱与和声分离失败';
    }
    if (job.value?.status === 'completed') {
      return `${job.value.originalName} · 已生成 ${job.value.stems.length} 条 MP3`;
    }
    return '上传音频拆分为 MP3 音轨与主唱/和声';
  });

  const pillState = computed<StemTaskStatus>(() => {
    if (isRunning.value) return 'running';
    if (unreadOutcome.value === 'failed') return 'failed';
    if (unreadOutcome.value === 'completed') return 'completed';
    return 'idle';
  });

  const hasVisibleGlobalTask = computed(
    () => isRunning.value || unreadOutcome.value !== null,
  );

  function stopSepPolling() {
    sepPollGen += 1;
    if (sepPollTimer !== null) {
      window.clearTimeout(sepPollTimer);
      sepPollTimer = null;
    }
  }

  function stopDeharmonizePolling() {
    deharmonizePollGen += 1;
    if (deharmonizePollTimer !== null) {
      window.clearTimeout(deharmonizePollTimer);
      deharmonizePollTimer = null;
    }
  }

  function stopDrumTranscribePolling() {
    drumTranscribePollGen += 1;
    if (drumTranscribePollTimer !== null) {
      window.clearTimeout(drumTranscribePollTimer);
      drumTranscribePollTimer = null;
    }
  }

  function stopAllPolling() {
    stopSepPolling();
    stopDeharmonizePolling();
    stopDrumTranscribePolling();
  }

  /** 后台任务完成或失败时的统一提醒（弹窗开启用轻量 message，关闭时用可跳转 notification） */
  function notifyBackgroundOutcome(
    kind: 'completed' | 'failed',
    title: string,
    description: string,
  ) {
    if (modalOpen.value) {
      if (kind === 'completed') message.success(description);
      else message.error(description);
      return;
    }
    unreadOutcome.value = kind;
    if (zenActive.value) return;

    const notifKey = `stem-split-${Date.now()}`;
    const fn = kind === 'completed' ? notification.success : notification.error;
    fn({
      key: notifKey,
      message: title,
      description,
      placement: 'topRight',
      top: '68px',
      duration: kind === 'completed' ? 6 : 8,
      btn: () =>
        h(
          Button,
          {
            type: 'primary',
            size: 'small',
            onClick: () => {
              notification.close(notifKey);
              openModal();
            },
          },
          () => (kind === 'completed' ? '查看音轨' : '查看详情'),
        ),
    });
  }

  const MAX_POLL_RETRIES = 5;

  function startSepPolling(jobId: string) {
    stopSepPolling();
    const myGen = sepPollGen;
    let failures = 0;
    const tick = async () => {
      if (myGen !== sepPollGen) return;
      try {
        const next = await audioApi.getJob(jobId);
        if (myGen !== sepPollGen) return;
        failures = 0;
        job.value = next;
        if (next.status === 'completed') {
          stopSepPolling();
          notifyBackgroundOutcome(
            'completed',
            '音轨拆分完成',
            `「${next.originalName}」已拆出 ${next.stems.length} 条 MP3 音轨，可随时下载或继续拆分主唱与和声`,
          );
          return;
        }
        if (next.status === 'failed') {
          stopSepPolling();
          notifyBackgroundOutcome('failed', '音轨拆分失败', next.error || '音频分离失败');
          return;
        }
      } catch {
        if (myGen !== sepPollGen) return;
        failures += 1;
        if (failures >= MAX_POLL_RETRIES) {
          stopSepPolling();
          notifyBackgroundOutcome('failed', '分轨进度同步中断', '无法连接本地音频服务，请检查服务状态后重试');
          return;
        }
      }
      if (myGen !== sepPollGen) return;
      sepPollTimer = window.setTimeout(() => void tick(), failures > 0 ? 2500 : 1500);
    };
    sepPollTimer = window.setTimeout(() => void tick(), 1500);
  }

  function startDeharmonizePolling(jobId: string) {
    stopDeharmonizePolling();
    const myGen = deharmonizePollGen;
    let failures = 0;
    const tick = async () => {
      if (myGen !== deharmonizePollGen) return;
      try {
        const next = await audioApi.getJob(jobId);
        if (myGen !== deharmonizePollGen) return;
        failures = 0;
        job.value = next;
        const st = next.deharmonize?.status;
        if (st === 'completed') {
          stopDeharmonizePolling();
          notifyBackgroundOutcome(
            'completed',
            '主唱与和声拆分完成',
            `「${next.originalName}」已拆出「人声 · 主唱」与「人声 · 和声」两条 MP3 音轨`,
          );
          return;
        }
        if (st === 'failed') {
          stopDeharmonizePolling();
          notifyBackgroundOutcome(
            'failed',
            '主唱与和声拆分失败',
            next.deharmonize?.error || '主唱与和声分离失败',
          );
          return;
        }
      } catch {
        if (myGen !== deharmonizePollGen) return;
        failures += 1;
        if (failures >= MAX_POLL_RETRIES) {
          stopDeharmonizePolling();
          notifyBackgroundOutcome('failed', '去和声进度同步中断', '无法连接本地音频服务，请检查服务状态后重试');
          return;
        }
      }
      if (myGen !== deharmonizePollGen) return;
      deharmonizePollTimer = window.setTimeout(() => void tick(), failures > 0 ? 2500 : 1500);
    };
    deharmonizePollTimer = window.setTimeout(() => void tick(), 1500);
  }

  function startDrumTranscribePolling(jobId: string) {
    stopDrumTranscribePolling();
    const myGen = drumTranscribePollGen;
    let failures = 0;
    const tick = async () => {
      if (myGen !== drumTranscribePollGen) return;
      try {
        const next = await audioApi.getJob(jobId);
        if (myGen !== drumTranscribePollGen) return;
        failures = 0;
        job.value = next;
        const st = next.drumTranscribe?.status;
        if (st === 'completed') {
          stopDrumTranscribePolling();
          notifyBackgroundOutcome(
            'completed',
            '架子鼓 6 鼓件识别完成',
            `「${next.originalName}」已识别 ${next.drumTranscribe?.noteCount ?? 0} 个多鼓件敲击点，可一键导入音形图或下载 .mid`,
          );
          return;
        }
        if (st === 'failed') {
          stopDrumTranscribePolling();
          notifyBackgroundOutcome(
            'failed',
            '架子鼓识别失败',
            next.drumTranscribe?.error || '鼓件识别失败',
          );
          return;
        }
      } catch {
        if (myGen !== drumTranscribePollGen) return;
        failures += 1;
        if (failures >= MAX_POLL_RETRIES) {
          stopDrumTranscribePolling();
          notifyBackgroundOutcome('failed', '鼓件识别进度同步中断', '无法连接本地音频服务，请检查服务状态后重试');
          return;
        }
      }
      if (myGen !== drumTranscribePollGen) return;
      drumTranscribePollTimer = window.setTimeout(() => void tick(), failures > 0 ? 2500 : 1500);
    };
    drumTranscribePollTimer = window.setTimeout(() => void tick(), 1500);
  }

  /** 检测本地 AI 音频引擎环境就绪状态 */
  async function checkEnv(refresh = false) {
    envLoading.value = true;
    envError.value = null;
    try {
      env.value = await audioApi.checkEnv(refresh);
    } catch (err) {
      env.value = null;
      envError.value = err instanceof Error ? err.message : '无法连接本地音频引擎服务';
    } finally {
      envLoading.value = false;
    }
  }

  function openModal(projectId?: string | null) {
    if (projectId) {
      activeProjectId.value = projectId;
    }
    unreadOutcome.value = null;
    modalOpen.value = true;
    if (!env.value?.ready && !envLoading.value) {
      void checkEnv(false);
    }
  }

  function closeModal() {
    modalOpen.value = false;
  }

  function setZenActive(active: boolean) {
    zenActive.value = active;
  }

  /** 上传音频并启动 6 轨分离任务（自动停止旧轮询） */
  async function startSeparation(file: File) {
    stopAllPolling();
    uploading.value = true;
    unreadOutcome.value = null;
    try {
      const created = await audioApi.startSeparation(activeProjectId.value || 'global', file);
      job.value = created;
      startSepPolling(created.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '上传失败');
    } finally {
      uploading.value = false;
    }
  }

  /** 启动当前已完成分轨任务的主唱/和声二次分离 */
  async function startDeharmonize() {
    if (!job.value || job.value.status !== 'completed') return;
    unreadOutcome.value = null;
    try {
      const updated = await audioApi.deharmonizeVocals(job.value.id, DEFAULT_KARAOKE_MODEL);
      job.value = updated;
      if (updated.deharmonize?.status === 'running') {
        startDeharmonizePolling(updated.id);
      } else if (updated.deharmonize?.status === 'completed') {
        notifyBackgroundOutcome(
          'completed',
          '主唱与和声拆分完成',
          `「${updated.originalName}」已拆出「人声 · 主唱」与「人声 · 和声」两条 MP3 音轨`,
        );
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '主唱与和声分离失败');
    }
  }

  /** 启动当前已完成分轨任务的架子鼓 6 鼓件识别 */
  async function startDrumTranscribe(bpm?: number | null) {
    if (!job.value || job.value.status !== 'completed') return;
    unreadOutcome.value = null;
    try {
      const updated = await audioApi.transcribeDrums(job.value.id, bpm);
      job.value = updated;
      if (updated.drumTranscribe?.status === 'running') {
        startDrumTranscribePolling(updated.id);
      } else if (updated.drumTranscribe?.status === 'completed') {
        notifyBackgroundOutcome(
          'completed',
          '架子鼓 6 鼓件识别完成',
          `「${updated.originalName}」已识别 ${updated.drumTranscribe.noteCount ?? 0} 个多鼓件敲击点`,
        );
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '启动鼓件识别失败');
    }
  }

  /** 请求后端混音生成无主唱纯伴奏 MP3 */
  async function mixInstrumental() {
    if (!job.value || job.value.status !== 'completed') return;
    mixingInstrumental.value = true;
    try {
      const updated = await audioApi.mixInstrumental(job.value.id);
      job.value = updated;
      message.success('已生成无主唱纯伴奏 MP3，已加入下方列表');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '生成纯伴奏失败');
    } finally {
      mixingInstrumental.value = false;
    }
  }

  /** 关闭分轨弹窗并通知编辑器直接打开纯前端 MIDI 导入弹窗 */
  function requestOpenMidiImport() {
    modalOpen.value = false;
    midiImportRequestNonce.value += 1;
  }

  /** 停止全部轮询并清空当前任务视图 */
  function resetJob() {
    stopAllPolling();
    job.value = null;
    unreadOutcome.value = null;
  }

  return {
    modalOpen,
    env,
    envLoading,
    envError,
    uploading,
    mixingInstrumental,
    job,
    midiImportRequestNonce,
    isSeparating,
    isDeharmonizing,
    isDrumTranscribing,
    activePercent,
    activePhaseLabel,
    activeStatusMessage,
    pillState,
    hasVisibleGlobalTask,
    checkEnv,
    openModal,
    closeModal,
    setZenActive,
    startSeparation,
    startDeharmonize,
    startDrumTranscribe,
    mixInstrumental,
    requestOpenMidiImport,
    resetJob,
  };
});
