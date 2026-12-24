/**
 * 画布 60fps 播放动效主控 Composable：
 * 订阅零 Vue 响应式节拍总线直接操作 DOM classList，管理全部 SVG/WebGL 动效元素句柄注册表，
 * 并在单一 rAF 循环内协调镜头跟随与帧步进，支持播放中热切换动效即时预览。
 */
import { computed, nextTick, onMounted, onUnmounted, watch, type ComputedRef, type Ref } from 'vue';
import { useEditorStore } from '../../stores/editorStore';
import { audioEngine } from '../../audio/AudioEngine';
import {
  resetExtendedPlayEffects,
  type ExtendedEffectDomRefs,
  type KiteElHandle,
  type WaterRippleSlotHandle,
} from '../../utils/playEffectsEngine';
import { ParadigmEffectsController } from '../../utils/paradigmEffectsEngine';
import { ShaderFieldRenderer } from '../../utils/shaderFieldRenderer';
import { useCanvasViewportGlide } from './useCanvasViewportGlide';
import { usePlaybackTracks } from './usePlaybackTracks';
import { CONSTELLATION_ARC_SLOTS, stepCanvasEffectFrame } from './canvasEffectStepper';
import type {
  ConstellationArcSlotHandle,
  DraggingState,
  FireflyHandle,
  LineProgressInfo,
  OrbMeltHandle,
  OverlayLaneLayout,
  PositionedNote,
  ZoomMetrics,
} from './canvasTypes';

export { CONSTELLATION_ARC_SLOTS };

export interface PlaybackEffectsDeps {
  canvasContainerRef: Ref<HTMLElement | null>;
  minimapCompRef: Ref<{ updateScrollLeft?: (sl: number) => void } | null>;
  hideGrid: () => boolean;
  dragging: Ref<DraggingState | null>;
  scrollLeft: Ref<number>;
  cullScrollLeft: Ref<number>;
  viewportWidth: Ref<number>;
  viewportHeight: Ref<number>;
  containerScrollWidth: Ref<number>;
  canvasDisplayHeight: ComputedRef<number>;
  isLightBg: ComputedRef<boolean>;
  svgWindow: ComputedRef<{ left: number; width: number }>;
  zoomMetrics: ComputedRef<ZoomMetrics>;
  noteLayoutMap: ComputedRef<Map<string, PositionedNote>>;
  layout: ComputedRef<{
    items: PositionedNote[];
    motifContours: Array<{ motifId: string; color: string }>;
    mainContourProgress: Map<string, LineProgressInfo>;
    mainAxisProgress: Map<string, LineProgressInfo>;
    overlayContourProgress: Map<string, LineProgressInfo>;
    overlayAxisProgress: Map<string, LineProgressInfo>;
    overlayLanes: OverlayLaneLayout[];
    totalWidth: number;
    totalHeight: number;
  }>;
}

export function usePlaybackEffects(deps: PlaybackEffectsDeps) {
  const store = useEditorStore();
  const {
    canvasContainerRef,
    minimapCompRef,
    hideGrid,
    dragging,
    scrollLeft,
    cullScrollLeft,
    viewportWidth,
    viewportHeight,
    containerScrollWidth,
    canvasDisplayHeight,
    isLightBg,
    svgWindow,
    zoomMetrics,
    noteLayoutMap,
    layout,
  } = deps;

  const {
    handleCanvasScroll,
    resetPlaybackGlide,
    updatePlaybackGlideTarget,
    updatePlaybackGlideTargetByX,
    stepGlideAndReadShaderViewport,
  } = useCanvasViewportGlide({
    canvasContainerRef,
    minimapCompRef,
    hideGrid,
    dragging,
    scrollLeft,
    cullScrollLeft,
    viewportWidth,
    viewportHeight,
    containerScrollWidth,
    zoomMetrics,
    noteLayoutMap,
    layout,
  });

  // 命令式 DOM 句柄注册表（60fps 播放期间零 Vue VNode diff）
  const noteElMap = new Map<string, HTMLElement>();
  const stemElMap = new Map<string, Element>();
  const contourLitElMap = new Map<string, SVGElement>();
  const axisLitElMap = new Map<string, SVGElement>();
  const sparkElMap = new Map<string, SVGElement>();
  const orbElMap = new Map<string, SVGElement>();
  const orbTrailElMap = new Map<string, SVGElement>();
  const orbMeltElMap = new Map<string, OrbMeltHandle>();
  const orbMeltClipElMap = new Map<string, SVGCircleElement>();
  const fireflyElMap = new Map<string, FireflyHandle>();
  const sketchNibElMap = new Map<string, SVGElement>();
  const constellationArcSlotElMap = new Map<number, ConstellationArcSlotHandle>();
  const constellationStarElMap = new Map<string, SVGElement>();
  const chimePinElMap = new Map<string, SVGElement>();
  const extRefs: ExtendedEffectDomRefs = {
    kiteElMap: new Map<string, KiteElHandle>(),
    waterRippleSlotElMap: new Map<number, WaterRippleSlotHandle>(),
  };
  const paradigmController = new ParadigmEffectsController();
  const shaderFieldRenderer = new ShaderFieldRenderer();

  const activeDomByTrack = new Map<string, Set<HTMLElement>>();
  const activeStemByTrack = new Map<string, Set<Element>>();
  const activeKeysByTrack = new Map<string, Set<string>>();
  const litDomEls = new Set<HTMLElement>();
  const litStemEls = new Set<Element>();
  const litNoteKeys = new Set<string>();
  const litStemKeys = new Set<string>();
  const contourProgressState = new Map<string, number>();
  const axisProgressState = new Map<string, number>();

  let flowRafId: number | null = null;
  let unsubscribePlaybackBeat: (() => void) | null = null;

  const overlayNoteCenterXMap = computed(() => {
    const map = new Map<string, number>();
    for (const lane of layout.value.overlayLanes) {
      for (const n of lane.notes) {
        map.set(`${lane.phraseId}:${n.note.id}`, n.x + n.width / 2);
      }
    }
    return map;
  });

  const mainTrackEndSec = computed(() => {
    const tlNotes = store.timeline.notes;
    if (tlNotes.length === 0) return -1;
    const last = tlNotes[tlNotes.length - 1];
    return last.startSec + last.durationSec;
  });

  const { usesLitContour, fluidLineTracks, constellationArcSegments, orbTracks } =
    usePlaybackTracks(layout);

  function applyLineProgress(el: SVGElement | undefined, frac: number) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, frac));
    el.style.strokeDashoffset = ((1 - clamped) * 1000).toFixed(1);
    const targetOp =
      store.playEffect === 'constellation' ? '0.58' : store.playEffect === 'sketch' ? '0.94' : '0.96';
    el.style.strokeOpacity = clamped > 0.001 ? targetOp : '0';
  }

  function applySparkPosition(el: SVGElement | undefined, visible: boolean, x = 0, y = 0) {
    if (!el) return;
    if (!visible) {
      el.style.opacity = '0';
      return;
    }
    el.style.opacity = '1';
    el.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
  }

  function stopFluidRibbonLoop() {
    if (flowRafId !== null) {
      window.cancelAnimationFrame(flowRafId);
      flowRafId = null;
    }
  }

  function stepFluidRibbon(ts: number = performance.now()) {
    const effect = store.playEffect;
    if (!store.isPlaying) {
      flowRafId = null;
      return;
    }

    const shaderViewport = stepGlideAndReadShaderViewport(
      ts,
      svgWindow.value.left,
      svgWindow.value.width,
      canvasDisplayHeight.value,
    );

    const nowSec = audioEngine.getCurrentPlaybackSec();
    if (nowSec !== null) {
      stepCanvasEffectFrame({
        effect,
        nowSec,
        zoomMetrics: zoomMetrics.value,
        svgWindow: svgWindow.value,
        shaderViewport,
        isLightBg: isLightBg.value,
        fluidLineTracks: fluidLineTracks.value,
        constellationArcSegments: constellationArcSegments.value,
        orbTracks: orbTracks.value,
        contourProgressState,
        axisProgressState,
        contourLitElMap,
        axisLitElMap,
        sparkElMap,
        sketchNibElMap,
        constellationArcSlotElMap,
        constellationStarElMap,
        fireflyElMap,
        chimePinElMap,
        orbElMap,
        orbTrailElMap,
        orbMeltElMap,
        orbMeltClipElMap,
        extRefs,
        paradigmController,
        shaderFieldRenderer,
        applyLineProgress,
        applySparkPosition,
      });
    }
    flowRafId = window.requestAnimationFrame(stepFluidRibbon);
  }

  function startFluidRibbonLoop() {
    stopFluidRibbonLoop();
    if (store.isPlaying) {
      flowRafId = window.requestAnimationFrame(stepFluidRibbon);
    }
  }

  function clearAllActiveBeatClasses() {
    for (const set of activeDomByTrack.values()) {
      for (const el of set) el.classList.remove('note-node-playing');
    }
    activeDomByTrack.clear();
    for (const set of activeStemByTrack.values()) {
      for (const el of set) el.classList.remove('drum-stem-playing');
    }
    activeStemByTrack.clear();
    activeKeysByTrack.clear();
  }

  function applyTrackPlaybackBeat(
    trackKey: string,
    primaryNoteId: string | null,
    noteIds: string[],
  ) {
    const prevDom = activeDomByTrack.get(trackKey);
    const prevStems = activeStemByTrack.get(trackKey);

    if (!store.isPlaying || noteIds.length === 0) {
      if (prevDom) {
        for (const el of prevDom) el.classList.remove('note-node-playing');
        activeDomByTrack.delete(trackKey);
      }
      if (prevStems) {
        for (const el of prevStems) el.classList.remove('drum-stem-playing');
        activeStemByTrack.delete(trackKey);
      }
      activeKeysByTrack.delete(trackKey);
      return;
    }

    const prefix = trackKey === 'main' ? 'm:' : `o:${trackKey}:`;
    const nextKeys = new Set<string>();
    const nextDom = new Set<HTMLElement>();
    const nextStems = new Set<Element>();

    for (let i = 0; i < noteIds.length; i++) {
      const key = `${prefix}${noteIds[i]}`;
      nextKeys.add(key);
      litNoteKeys.add(key);
      litStemKeys.add(key);

      const el = noteElMap.get(key);
      if (el) {
        el.classList.add('note-node-lit');
        litDomEls.add(el);
        nextDom.add(el);
      }
      const stemEl = stemElMap.get(key);
      if (stemEl) {
        stemEl.classList.add('drum-stem-lit');
        litStemEls.add(stemEl);
        nextStems.add(stemEl);
      }
    }

    if (prevDom) {
      for (const el of prevDom) {
        if (!nextDom.has(el)) el.classList.remove('note-node-playing');
      }
    }
    for (const el of nextDom) {
      if (!prevDom || !prevDom.has(el)) el.classList.add('note-node-playing');
    }

    if (prevStems) {
      for (const el of prevStems) {
        if (!nextStems.has(el)) el.classList.remove('drum-stem-playing');
      }
    }
    for (const el of nextStems) {
      if (!prevStems || !prevStems.has(el)) el.classList.add('drum-stem-playing');
    }

    activeKeysByTrack.set(trackKey, nextKeys);
    activeDomByTrack.set(trackKey, nextDom);
    activeStemByTrack.set(trackKey, nextStems);

    if (primaryNoteId && !store.autoFollowPaused) {
      if (trackKey === 'main') {
        updatePlaybackGlideTarget(primaryNoteId);
      } else {
        const nowSec = audioEngine.getCurrentPlaybackSec();
        const mainFinished =
          mainTrackEndSec.value < 0 || (nowSec !== null && nowSec >= mainTrackEndSec.value - 0.05);
        if (mainFinished) {
          const ovCenterX = overlayNoteCenterXMap.value.get(`${trackKey}:${primaryNoteId}`);
          if (ovCenterX !== undefined) {
            updatePlaybackGlideTargetByX(ovCenterX);
          }
        }
      }
    }
  }

  function syncActiveNoteDomClasses() {
    clearAllActiveBeatClasses();
    if (!store.isPlaying) return;
    for (const [trackKey, ids] of store.getActiveNoteSetsSnapshot().entries()) {
      applyTrackPlaybackBeat(trackKey, ids[0] ?? null, ids);
    }
  }

  function resetFlowVisualState() {
    stopFluidRibbonLoop();
    clearAllActiveBeatClasses();
    litNoteKeys.clear();
    litStemKeys.clear();
    contourProgressState.clear();
    axisProgressState.clear();
    for (const el of litDomEls) el.classList.remove('note-node-lit');
    litDomEls.clear();
    for (const el of litStemEls) el.classList.remove('drum-stem-lit', 'drum-stem-playing');
    litStemEls.clear();
    for (const el of contourLitElMap.values()) applyLineProgress(el, 0);
    for (const el of axisLitElMap.values()) applyLineProgress(el, 0);
    for (const el of sparkElMap.values()) applySparkPosition(el, false);
    for (const el of orbElMap.values()) el.style.opacity = '0';
    for (const el of orbTrailElMap.values()) el.style.opacity = '0';
    for (const h of orbMeltElMap.values()) h.group.style.opacity = '0';
    for (const h of fireflyElMap.values()) h.group.style.opacity = '0';
    for (const el of sketchNibElMap.values()) el.style.opacity = '0';
    for (const h of constellationArcSlotElMap.values()) h.group.style.opacity = '0';
    for (const el of constellationStarElMap.values()) el.style.opacity = '0';
    for (const el of chimePinElMap.values()) el.style.opacity = '0';
    resetExtendedPlayEffects(extRefs);
    paradigmController.reset(shaderFieldRenderer);
  }

  function prelightBeforeStartNote(startNoteId: string | null) {
    if (!startNoteId) return;
    for (const item of layout.value.items) {
      if (item.note.id === startNoteId) break;
      const key = `m:${item.note.id}`;
      litNoteKeys.add(key);
      const noteEl = noteElMap.get(key);
      if (noteEl) {
        noteEl.classList.add('note-node-lit');
        litDomEls.add(noteEl);
      }
      litStemKeys.add(key);
      const stemEl = stemElMap.get(key);
      if (stemEl) {
        stemEl.classList.add('drum-stem-lit');
        litStemEls.add(stemEl);
      }
    }
  }

  function prelightUpToSec(nowSec: number) {
    for (const track of orbTracks.value) {
      const kfs = track.keyframes;
      for (let i = 0; i < kfs.length; i++) {
        if (kfs[i].t > nowSec) break;
        const key = kfs[i].noteKey;
        litNoteKeys.add(key);
        const noteEl = noteElMap.get(key);
        if (noteEl) {
          noteEl.classList.add('note-node-lit');
          litDomEls.add(noteEl);
        }
        litStemKeys.add(key);
        const stemEl = stemElMap.get(key);
        if (stemEl) {
          stemEl.classList.add('drum-stem-lit');
          litStemEls.add(stemEl);
        }
      }
    }
  }

  // DOM 元素句柄注册回调集合
  const registerNoteEl = (key: string, el: unknown) => {
    if (el instanceof HTMLElement) {
      noteElMap.set(key, el);
      if (store.isPlaying) {
        if (litNoteKeys.has(key)) {
          el.classList.add('note-node-lit');
          litDomEls.add(el);
        } else {
          el.classList.remove('note-node-lit');
        }
        const trackKey = key.startsWith('m:') ? 'main' : key.slice(2, key.indexOf(':', 2));
        if (activeKeysByTrack.get(trackKey)?.has(key)) {
          el.classList.add('note-node-playing');
          let set = activeDomByTrack.get(trackKey);
          if (!set) {
            set = new Set();
            activeDomByTrack.set(trackKey, set);
          }
          set.add(el);
        } else {
          el.classList.remove('note-node-playing');
        }
      } else {
        el.classList.remove('note-node-lit', 'note-node-playing');
      }
    } else {
      const prev = noteElMap.get(key);
      if (prev) {
        for (const set of activeDomByTrack.values()) set.delete(prev);
        litDomEls.delete(prev);
        noteElMap.delete(key);
      }
    }
  };

  const registerStemEl = (key: string, el: unknown) => {
    if (el instanceof Element) {
      stemElMap.set(key, el);
      if (store.isPlaying) {
        if (litStemKeys.has(key)) {
          el.classList.add('drum-stem-lit');
          litStemEls.add(el);
        } else {
          el.classList.remove('drum-stem-lit');
        }
        const trackKey = key.startsWith('m:') ? 'main' : key.slice(2, key.indexOf(':', 2));
        if (activeKeysByTrack.get(trackKey)?.has(key)) {
          el.classList.add('drum-stem-playing');
          let set = activeStemByTrack.get(trackKey);
          if (!set) {
            set = new Set();
            activeStemByTrack.set(trackKey, set);
          }
          set.add(el);
        } else {
          el.classList.remove('drum-stem-playing');
        }
      } else {
        el.classList.remove('drum-stem-lit', 'drum-stem-playing');
      }
    } else {
      const prev = stemElMap.get(key);
      if (prev) {
        for (const set of activeStemByTrack.values()) set.delete(prev);
        litStemEls.delete(prev);
        stemElMap.delete(key);
      }
    }
  };

  const registerContourLitEl = (key: string, el: unknown) => {
    if (el instanceof SVGElement) {
      contourLitElMap.set(key, el);
      applyLineProgress(el, store.isPlaying ? (contourProgressState.get(key) ?? 0) : 0);
    } else {
      contourLitElMap.delete(key);
    }
  };

  const registerAxisLitEl = (key: string, el: unknown) => {
    if (el instanceof SVGElement) {
      axisLitElMap.set(key, el);
      applyLineProgress(el, store.isPlaying ? (axisProgressState.get(key) ?? 0) : 0);
    } else {
      axisLitElMap.delete(key);
    }
  };

  const registerSparkEl = (key: string, el: unknown) => {
    if (el instanceof SVGElement) {
      sparkElMap.set(key, el);
      applySparkPosition(el, false);
    } else {
      sparkElMap.delete(key);
    }
  };

  const registerOrbEl = (trackId: string, el: unknown) => {
    if (el instanceof SVGElement) {
      orbElMap.set(trackId, el);
      el.style.opacity = '0';
    } else orbElMap.delete(trackId);
  };

  const registerOrbTrailEl = (key: string, el: unknown) => {
    if (el instanceof SVGElement) {
      orbTrailElMap.set(key, el);
      el.style.opacity = '0';
    } else orbTrailElMap.delete(key);
  };

  const registerOrbMeltEl = (trackId: string, el: unknown) => {
    if (el instanceof SVGElement) {
      el.style.opacity = '0';
      orbMeltElMap.set(trackId, {
        group: el,
        glazePath: el.querySelector('.orb-melt-glaze'),
        rimPath: el.querySelector('.orb-melt-rim'),
      });
    } else orbMeltElMap.delete(trackId);
  };

  const registerOrbMeltClipEl = (trackId: string, el: unknown) => {
    if (el instanceof SVGCircleElement) orbMeltClipElMap.set(trackId, el);
    else orbMeltClipElMap.delete(trackId);
  };

  const registerFireflyEl = (id: string, el: unknown) => {
    if (el instanceof SVGElement) {
      el.style.opacity = '0';
      fireflyElMap.set(id, {
        group: el,
        glowTrail: el.querySelector('.ff-trail-glow'),
        ribbonTrail: el.querySelector('.ff-trail-ribbon'),
        filamentTrail: el.querySelector('.ff-trail-filament'),
        headG: el.querySelector('.ff-head') as SVGElement | null,
        motes: [
          el.querySelector('.ff-mote-0') as SVGCircleElement | null,
          el.querySelector('.ff-mote-1') as SVGCircleElement | null,
          el.querySelector('.ff-mote-2') as SVGCircleElement | null,
        ],
      });
    } else fireflyElMap.delete(id);
  };

  const registerSketchNibEl = (key: string, el: unknown) => {
    if (el instanceof SVGElement) {
      sketchNibElMap.set(key, el);
      el.style.opacity = '0';
    } else sketchNibElMap.delete(key);
  };

  const registerConstellationArcSlotEl = (slot: number, el: unknown) => {
    if (el instanceof SVGElement) {
      el.style.opacity = '0';
      constellationArcSlotElMap.set(slot, {
        group: el,
        glow: el.querySelector('.cst-arc-glow'),
        core: el.querySelector('.cst-arc-core'),
      });
    } else constellationArcSlotElMap.delete(slot);
  };

  const registerConstellationStarEl = (id: string, el: unknown) => {
    if (el instanceof SVGElement) {
      constellationStarElMap.set(id, el);
      el.style.opacity = '0';
    } else constellationStarElMap.delete(id);
  };

  const registerChimePinEl = (id: string, el: unknown) => {
    if (el instanceof SVGElement) {
      chimePinElMap.set(id, el);
      el.style.opacity = '0';
    } else chimePinElMap.delete(id);
  };

  const registerKiteEl = (id: string, el: unknown) => {
    if (el instanceof SVGElement) {
      el.style.opacity = '0';
      extRefs.kiteElMap.set(id, {
        group: el,
        wakeL: el.querySelector('.kite-wake-l'),
        wakeR: el.querySelector('.kite-wake-r'),
        body: el.querySelector('.kite-body') as SVGElement | null,
      });
    } else extRefs.kiteElMap.delete(id);
  };

  const registerWaterRippleSlotEl = (slot: number, el: unknown) => {
    if (el instanceof SVGElement) {
      el.style.opacity = '0';
      extRefs.waterRippleSlotElMap.set(slot, { group: el, wave: el.querySelector('.wr-wave') });
    } else extRefs.waterRippleSlotElMap.delete(slot);
  };

  const registerShaderCanvas = (el: unknown) => {
    shaderFieldRenderer.attach(el instanceof HTMLCanvasElement ? el : null);
  };

  // 生命周期与播放态监听
  watch(
    [() => store.isPlaying, () => store.playEffect],
    ([playing], [prevPlaying]) => {
      const hotSwitchingMidPlay = Boolean(playing && prevPlaying);
      resetFlowVisualState();
      if (!playing) return;
      if (hotSwitchingMidPlay) {
        const curSec = audioEngine.getCurrentPlaybackSec();
        if (curSec !== null) prelightUpToSec(curSec);
        else if (store.playStartNoteId) prelightBeforeStartNote(store.playStartNoteId);
        syncActiveNoteDomClasses();
        void nextTick(() => {
          if (store.isPlaying) startFluidRibbonLoop();
        });
        return;
      }
      if (store.playStartNoteId) prelightBeforeStartNote(store.playStartNoteId);
      startFluidRibbonLoop();
    },
  );

  onMounted(() => {
    unsubscribePlaybackBeat = store.onPlaybackBeat(applyTrackPlaybackBeat);
  });

  onUnmounted(() => {
    unsubscribePlaybackBeat?.();
    unsubscribePlaybackBeat = null;
    stopFluidRibbonLoop();
    paradigmController.reset(shaderFieldRenderer);
    shaderFieldRenderer.dispose();
  });

  return {
    usesLitContour,
    orbTracks,
    handleCanvasScroll,
    resetPlaybackGlide,
    registerNoteEl,
    registerStemEl,
    registerContourLitEl,
    registerAxisLitEl,
    registerSparkEl,
    registerOrbEl,
    registerOrbTrailEl,
    registerOrbMeltEl,
    registerOrbMeltClipEl,
    registerFireflyEl,
    registerSketchNibEl,
    registerConstellationArcSlotEl,
    registerConstellationStarEl,
    registerChimePinEl,
    registerKiteEl,
    registerWaterRippleSlotEl,
    registerShaderCanvas,
  };
}
