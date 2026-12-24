/**
 * 舞台 60fps 区域录屏导出 Composable：
 * 基于浏览器原生 getDisplayMedia + Region Capture (cropTo) 精准裁剪画布区域并对齐偶数像素，
 * 录制前并行预加载全部采样乐器，支持引擎音频混流兜底、450ms 入点静帧与 950ms 片尾缓冲后自动下载 MP4/WebM。
 */
import { computed, onUnmounted, ref, watch, type Ref } from 'vue';
import { message } from 'ant-design-vue';
import { useEditorStore } from '../stores/editorStore';
import { audioEngine } from '../audio/AudioEngine';

interface CropCapableTrack extends MediaStreamTrack {
  cropTo?: (target: unknown) => Promise<void>;
}

interface CropTargetStatic {
  fromElement?: (el: Element) => Promise<unknown>;
}

export function useStageRecorder(canvasStageRef: Ref<HTMLElement | null>) {
  const store = useEditorStore();

  const isRecording = ref(false);
  const recordSeconds = ref(0);

  // 剪辑用片头静止入点与片尾缓冲时长，便于下游视频剪辑软件平滑裁切
  const RECORD_LEAD_IN_MS = 450;
  const RECORD_TAIL_OUT_MS = 950;

  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let recordedChunks: Blob[] = [];
  let recordExt: 'mp4' | 'webm' = 'mp4';
  let recordTimer: number | null = null;
  let leadInTimer: number | null = null;
  let tailOutTimer: number | null = null;
  let autoStopAfterPlay = false;
  let isStartingRecord = false;
  let isUnmounted = false;

  const activePhraseTitle = computed(() => store.activePhraseTitle || '旋律片段');

  const formattedTime = computed(() => {
    const mins = Math.floor(recordSeconds.value / 60)
      .toString()
      .padStart(2, '0');
    const secs = (recordSeconds.value % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  });

  watch(
    () => store.isPlaying,
    (playing) => {
      if (!playing && isRecording.value && autoStopAfterPlay) {
        if (tailOutTimer !== null) {
          window.clearTimeout(tailOutTimer);
        }
        tailOutTimer = window.setTimeout(() => {
          tailOutTimer = null;
          if (isRecording.value) {
            stopRecording();
          }
        }, RECORD_TAIL_OUT_MS);
      }
    },
  );

  function downloadRecording(chunks: Blob[]) {
    if (chunks.length === 0) return;
    const mimeType = mediaRecorder?.mimeType || `video/${recordExt}`;
    const blob = new Blob(chunks, { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = `${store.project?.name || 'music'}-${activePhraseTitle.value}`.replace(
      /[\\/:*?"<>|]/g,
      '_',
    );
    a.href = url;
    a.download = `${safeName}.${recordExt}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // 延迟释放 ObjectURL，确保大体积 MP4/WebM 文件在各浏览器中稳定开始下载
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    message.success(`已导出录制视频：${safeName}.${recordExt}（按 Esc 或点击退出返回编辑）`);
  }

  function cleanupRecording(shouldDownload: boolean) {
    if (leadInTimer !== null) {
      window.clearTimeout(leadInTimer);
      leadInTimer = null;
    }
    if (tailOutTimer !== null) {
      window.clearTimeout(tailOutTimer);
      tailOutTimer = null;
    }
    if (recordTimer !== null) {
      window.clearInterval(recordTimer);
      recordTimer = null;
    }
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      if (!shouldDownload) {
        mediaRecorder.onstop = null;
      }
      mediaRecorder.stop();
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    if (canvasStageRef.value) {
      canvasStageRef.value.style.width = '';
      canvasStageRef.value.style.height = '';
      canvasStageRef.value.style.flex = '';
    }
    isRecording.value = false;
    autoStopAfterPlay = false;
  }

  async function startRecordAndPlay(mode: 'beginning' | 'selection' = 'beginning') {
    if (isStartingRecord || isRecording.value) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      message.error('当前浏览器环境不支持标签页录制 API');
      return;
    }
    const hasOverlayNotes = store.overlayTracks.some((t) =>
      t.motifs.some((m) => m.notes.length > 0),
    );
    if (store.timeline.notes.length === 0 && !hasOverlayNotes) {
      message.warning('当前乐句没有可播放的音符');
      return;
    }

    isStartingRecord = true;
    // 在用户选择共享标签页的同时并行预加载所有声部采样乐器
    const prewarmPromise = audioEngine.ensureInstrumentsLoaded([
      store.instrument,
      ...store.overlayTracks.map((t) => t.instrument),
    ]);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 60 },
        audio: true,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions);

      if (isUnmounted) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      // 录制开始前重置到干净的起始帧位置
      store.stopPlayback();
      if (mode === 'beginning') {
        store.selectNote(null);
        store.requestScrollToStart();
      } else if (store.primaryNoteId) {
        store.requestScrollToNote(store.primaryNoteId);
      }

      const videoTrack = stream.getVideoTracks()[0] as CropCapableTrack | undefined;
      const cropTargetApi = (window as unknown as { CropTarget?: CropTargetStatic }).CropTarget;
      if (
        videoTrack &&
        typeof videoTrack.cropTo === 'function' &&
        cropTargetApi?.fromElement &&
        canvasStageRef.value
      ) {
        try {
          const rect = canvasStageRef.value.getBoundingClientRect();
          const evenW = Math.floor(rect.width / 2) * 2;
          const evenH = Math.floor(rect.height / 2) * 2;
          if (evenW > 0 && evenH > 0) {
            canvasStageRef.value.style.width = `${evenW}px`;
            canvasStageRef.value.style.height = `${evenH}px`;
            canvasStageRef.value.style.flex = 'none';
          }
          const cropTarget = await cropTargetApi.fromElement(canvasStageRef.value);
          await videoTrack.cropTo(cropTarget);
          await new Promise((resolve) => window.setTimeout(resolve, 180));
        } catch (cropErr) {
          console.warn('[RegionCapture] cropTo failed, recording full tab instead:', cropErr);
        }
      }

      // 确保所有采样乐器加载完毕再启动 MediaRecorder，杜绝录屏中途音色突跳
      await prewarmPromise;
      if (isUnmounted) {
        for (const track of stream.getTracks()) track.stop();
        cleanupRecording(false);
        return;
      }

      let recordStream = stream;
      if (stream.getAudioTracks().length === 0) {
        const engineAudio = audioEngine.getExportAudioStream();
        recordStream = new MediaStream([
          ...stream.getVideoTracks(),
          ...engineAudio.getAudioTracks(),
        ]);
      }

      mediaStream = stream;
      recordedChunks = [];
      recordSeconds.value = 0;

      const mp4Types = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.4d002a,mp4a.40.2',
        'video/mp4',
      ];
      const webmTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mp4Mime = mp4Types.find((t) => MediaRecorder.isTypeSupported(t));
      const webmMime = webmTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const mimeType = mp4Mime ?? webmMime;
      recordExt = mp4Mime ? 'mp4' : 'webm';

      const recorder = mimeType
        ? new MediaRecorder(recordStream, { mimeType, videoBitsPerSecond: 10_000_000 })
        : new MediaRecorder(recordStream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunks.push(e.data);
        }
      };

      recorder.onstop = () => {
        const copy = [...recordedChunks];
        recordedChunks = [];
        downloadRecording(copy);
      };

      recorder.onerror = (ev) => {
        console.error('[StageRecorder] MediaRecorder error:', ev);
        store.stopPlayback();
        cleanupRecording(false);
        message.error('视频录制意外中断，已恢复正常状态，请重试');
      };

      if (videoTrack) {
        videoTrack.onended = () => {
          if (isRecording.value) {
            stopRecording();
          }
        };
      }

      mediaRecorder = recorder;
      recorder.start(200);
      isRecording.value = true;
      autoStopAfterPlay = true;

      recordTimer = window.setInterval(() => {
        recordSeconds.value += 1;
      }, 1000);

      leadInTimer = window.setTimeout(() => {
        leadInTimer = null;
        if (isRecording.value && !store.isPlaying) {
          void store.playForRecording(mode);
        }
      }, RECORD_LEAD_IN_MS);
    } catch (err) {
      cleanupRecording(false);
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        message.info('已取消录制授权');
      } else {
        message.error('启动录制失败，请确认浏览器允许共享当前标签页');
      }
    } finally {
      isStartingRecord = false;
    }
  }

  function stopRecording() {
    store.stopPlayback();
    cleanupRecording(true);
  }

  onUnmounted(() => {
    isUnmounted = true;
    cleanupRecording(false);
  });

  return {
    isRecording,
    recordSeconds,
    formattedTime,
    activePhraseTitle,
    startRecordAndPlay,
    stopRecording,
    cleanupRecording,
  };
}
