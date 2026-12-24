/**
 * 播放动效关键帧轨道构建 Composable：
 * 仅在播放态计算共享时间轴缓存、流光/绘谱/星轨轮廓进度关键帧、星轨弧线列表与弹珠/萤火虫轨迹。
 */
import { computed, type ComputedRef } from 'vue';
import { computeTimeline, type DrumPart } from '@music-analysis/shared';
import { useEditorStore } from '../../stores/editorStore';
import type {
  ConstellationArcSegment,
  FluidKeyframe,
  FluidLineTrack,
  LineProgressInfo,
  OrbKeyframe,
  OrbTrack,
  OverlayLaneLayout,
  PositionedNote,
} from './canvasTypes';

const DRUM_ORB_PRIORITY: Record<DrumPart, number> = {
  crash: 5,
  snare: 4,
  kick: 3,
  tom: 2,
  hihat: 1,
};

export function usePlaybackTracks(
  layout: ComputedRef<{
    items: PositionedNote[];
    motifContours: Array<{ motifId: string; color: string }>;
    mainContourProgress: Map<string, LineProgressInfo>;
    mainAxisProgress: Map<string, LineProgressInfo>;
    overlayContourProgress: Map<string, LineProgressInfo>;
    overlayAxisProgress: Map<string, LineProgressInfo>;
    overlayLanes: OverlayLaneLayout[];
  }>,
) {
  const store = useEditorStore();

  /** 当前播放动效是否需要渲染并动态擦亮旋律轮廓线/鼓轴进度条 */
  const usesLitContour = computed(
    () =>
      store.playEffect === 'ribbon' ||
      store.playEffect === 'sketch' ||
      store.playEffect === 'constellation',
  );

  /** 共享叠加轨时间轴计算缓存，避免流光与光珠轨道重复执行 computeTimeline */
  const overlayTimelinesMap = computed(() => {
    const map = new Map<string, ReturnType<typeof computeTimeline>>();
    if (!store.isPlaying) return map;
    const bpm = Math.max(1, store.project?.bpm ?? 120);
    const spd = store.speed;
    for (const track of store.overlayTracks) {
      map.set(track.phraseId, computeTimeline(track.motifs, bpm, spd));
    }
    return map;
  });

  const fluidLineTracks = computed<FluidLineTrack[]>(() => {
    if (!store.isPlaying) return [];
    const lay = layout.value;
    const mainStartSec = new Map<string, number>();
    for (const n of store.timeline.notes) mainStartSec.set(`m:${n.noteId}`, n.startSec);
    const ovStartSec = new Map<string, number>();
    for (const [phraseId, tl] of overlayTimelinesMap.value.entries()) {
      for (const n of tl.notes) ovStartSec.set(`o:${phraseId}:${n.noteId}`, n.startSec);
    }

    const pushUnique = (arr: FluidKeyframe[], kf: FluidKeyframe) => {
      const prev = arr[arr.length - 1];
      if (prev && Math.abs(kf.t - prev.t) < 1e-3) {
        if (kf.frac >= prev.frac) arr[arr.length - 1] = kf;
      } else {
        arr.push(kf);
      }
    };

    const contourBuckets = new Map<string, FluidKeyframe[]>();
    const axisBuckets = new Map<string, FluidKeyframe[]>();

    const collect = (
      source: Map<string, LineProgressInfo>,
      timeMap: Map<string, number>,
      buckets: Map<string, FluidKeyframe[]>,
    ) => {
      for (const [noteKey, info] of source.entries()) {
        const t = timeMap.get(noteKey);
        if (t === undefined) continue;
        let arr = buckets.get(info.lineKey);
        if (!arr) {
          arr = [];
          buckets.set(info.lineKey, arr);
        }
        pushUnique(arr, { t, frac: info.frac, x: info.x, y: info.y });
      }
    };

    collect(lay.mainContourProgress, mainStartSec, contourBuckets);
    collect(lay.mainAxisProgress, mainStartSec, axisBuckets);
    collect(lay.overlayContourProgress, ovStartSec, contourBuckets);
    collect(lay.overlayAxisProgress, ovStartSec, axisBuckets);

    const tracks: FluidLineTrack[] = [];
    for (const [key, keyframes] of contourBuckets.entries()) {
      keyframes.sort((a, b) => a.t - b.t);
      if (keyframes.length >= 2) tracks.push({ key, kind: 'contour', keyframes });
    }
    for (const [key, keyframes] of axisBuckets.entries()) {
      keyframes.sort((a, b) => a.t - b.t);
      if (keyframes.length >= 2) tracks.push({ key, kind: 'axis', keyframes });
    }
    return tracks;
  });

  const constellationArcSegments = computed<ConstellationArcSegment[]>(() => {
    if (!store.isPlaying || store.playEffect !== 'constellation') return [];
    const lay = layout.value;
    const colorByKey = new Map<string, string>();
    for (const c of lay.motifContours) colorByKey.set(`m:${c.motifId}`, c.color);
    for (const lane of lay.overlayLanes) {
      for (const c of lane.contours) colorByKey.set(`o:${lane.phraseId}:${c.motifId}`, c.color);
    }

    const segs: ConstellationArcSegment[] = [];
    for (const track of fluidLineTracks.value) {
      if (track.kind !== 'contour') continue;
      const color = colorByKey.get(track.key) ?? '#3b82f6';
      const kfs = track.keyframes;
      for (let i = 0; i < kfs.length - 1; i++) {
        const a = kfs[i];
        const b = kfs[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1) continue;
        segs.push({
          color,
          t2: b.t,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          mx: (a.x + b.x) / 2,
          my: (a.y + b.y) / 2,
          nx: -dy / len,
          ny: dx / len,
          len,
          isLast: i === kfs.length - 2,
        });
      }
    }
    segs.sort((a, b) => a.t2 - b.t2);
    return segs;
  });

  const orbTracks = computed<OrbTrack[]>(() => {
    if (!store.isPlaying) return [];
    const lay = layout.value;
    const tracks: OrbTrack[] = [];
    type PrioritizedKf = OrbKeyframe & { prio: number };

    const pushKf = (list: PrioritizedKf[], kf: PrioritizedKf) => {
      const prev = list[list.length - 1];
      if (prev && Math.abs(kf.t - prev.t) < 0.015) {
        if (kf.prio >= prev.prio) {
          list[list.length - 1] = { ...kf, endT: Math.max(prev.endT, kf.endT) };
        } else {
          prev.endT = Math.max(prev.endT, kf.endT);
        }
      } else {
        list.push(kf);
      }
    };
    const computeMaxDur = (list: PrioritizedKf[]) => {
      let maxDur = 0.5;
      for (let i = 0; i < list.length; i++) {
        const d = list[i].endT - list[i].t;
        if (d > maxDur) maxDur = d;
      }
      return maxDur;
    };

    const mainTimeMap = new Map<string, { startSec: number; endSec: number }>();
    for (const n of store.timeline.notes) {
      mainTimeMap.set(n.noteId, { startSec: n.startSec, endSec: n.startSec + n.soundDurationSec });
    }
    const rawMain: PrioritizedKf[] = [];
    for (const item of lay.items) {
      if (item.note.is_rest) continue;
      const tm = mainTimeMap.get(item.note.id);
      if (!tm) continue;
      rawMain.push({
        noteKey: `m:${item.note.id}`,
        t: tm.startSec,
        endT: tm.endSec,
        x: item.x + item.width / 2,
        y: item.y - 2,
        centerY: item.y + item.height / 2,
        radius: item.height / 2,
        color: item.color,
        prio: item.drumPart ? DRUM_ORB_PRIORITY[item.drumPart] : 10,
      });
    }
    rawMain.sort((a, b) => a.t - b.t);
    const mainKfs: PrioritizedKf[] = [];
    for (const kf of rawMain) pushKf(mainKfs, kf);
    if (mainKfs.length > 0) {
      tracks.push({
        id: 'main',
        color: mainKfs[0].color,
        keyframes: mainKfs,
        maxNoteDurSec: computeMaxDur(mainKfs),
      });
    }

    for (const lane of lay.overlayLanes) {
      const tl = overlayTimelinesMap.value.get(lane.phraseId);
      if (!tl) continue;
      const timeMap = new Map<string, { startSec: number; endSec: number }>();
      for (const n of tl.notes) {
        timeMap.set(n.noteId, { startSec: n.startSec, endSec: n.startSec + n.soundDurationSec });
      }
      const rawLane: PrioritizedKf[] = [];
      for (const ovNote of lane.notes) {
        if (ovNote.note.is_rest) continue;
        const tm = timeMap.get(ovNote.note.id);
        if (!tm) continue;
        rawLane.push({
          noteKey: `o:${lane.phraseId}:${ovNote.note.id}`,
          t: tm.startSec,
          endT: tm.endSec,
          x: ovNote.x + ovNote.width / 2,
          y: ovNote.y - 2,
          centerY: ovNote.y + ovNote.height / 2,
          radius: ovNote.height / 2,
          color: ovNote.color,
          prio: ovNote.drumPart ? DRUM_ORB_PRIORITY[ovNote.drumPart] : 10,
        });
      }
      rawLane.sort((a, b) => a.t - b.t);
      const laneKfs: PrioritizedKf[] = [];
      for (const kf of rawLane) pushKf(laneKfs, kf);
      if (laneKfs.length > 0) {
        tracks.push({
          id: `o:${lane.phraseId}`,
          color: lane.color,
          keyframes: laneKfs,
          maxNoteDurSec: computeMaxDur(laneKfs),
        });
      }
    }
    return tracks;
  });

  return {
    usesLitContour,
    fluidLineTracks,
    constellationArcSegments,
    orbTracks,
  };
}
