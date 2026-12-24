"""音频转 MIDI 转写任务模块：支持旋律转写（Basic Pitch / TorchCREPE）与 6 鼓件分离识别（MDX23C-DrumSep）。"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from worker_utils import (
    DEFAULT_DRUMSEP_MODEL,
    emit,
    estimate_bpm,
    has_module,
    progress_pulse,
    to_ascii_track_name,
)


def notes_to_midi_file(
    events: List[Tuple[float, float, int, int]],
    output_midi: Path,
    bpm: float,
    track_name: str,
    fallback_name: str = "Melody",
) -> int:
    """将离散音符事件列表 (开始秒, 结束秒, MIDI音高, 力度) 写入标准 .mid 文件。"""
    import pretty_midi  # type: ignore

    safe_name = to_ascii_track_name(track_name, fallback=to_ascii_track_name(fallback_name, "Melody"))
    pm = pretty_midi.PrettyMIDI(initial_tempo=max(40.0, min(260.0, float(bpm))))
    inst = pretty_midi.Instrument(program=0, name=safe_name)
    for start_t, end_t, pitch_midi, velocity in events:
        if end_t <= start_t + 0.03:
            continue
        inst.notes.append(
            pretty_midi.Note(
                velocity=max(1, min(127, int(velocity))),
                pitch=max(0, min(127, int(pitch_midi))),
                start=float(max(0.0, start_t)),
                end=float(max(start_t + 0.03, end_t)),
            )
        )
    pm.instruments.append(inst)
    output_midi.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_midi))
    return len(inst.notes)


def extract_basic_pitch_events(
    audio_path: Path,
    start_sec: Optional[float],
    end_sec: Optional[float],
) -> List[Tuple[float, float, int, int]]:
    """使用 Spotify Basic Pitch 推理提取多音/人声音符事件（支持起止时间裁剪与短碎音过滤）。"""
    from basic_pitch.inference import predict  # type: ignore

    t_min = max(0.0, float(start_sec)) if start_sec is not None else 0.0
    t_max = float(end_sec) if (end_sec is not None and float(end_sec) > t_min) else None
    _, _, note_events = predict(str(audio_path))
    events: List[Tuple[float, float, int, int]] = []
    for start_t, end_t, pitch_midi, amplitude, *_ in sorted(note_events, key=lambda e: (e[0], -e[2])):
        if start_t < t_min:
            continue
        if t_max is not None and start_t > t_max:
            break
        if (end_t - start_t) < 0.07 or amplitude < 0.30:
            continue
        vel = int(round(max(0.2, min(1.0, float(amplitude))) * 127))
        events.append((float(start_t - t_min), float(end_t - t_min), int(pitch_midi), vel))
    return events


def extract_crepe_events(
    audio_path: Path,
    start_sec: Optional[float],
    end_sec: Optional[float],
) -> List[Tuple[float, float, int, int]]:
    """兜底单声部人声基频提取方案：通过 TorchCREPE（支持 Apple Silicon MPS 加速）将音频转为离散音符事件。"""
    import librosa  # type: ignore
    import numpy as np  # type: ignore
    import torch  # type: ignore
    import torchcrepe  # type: ignore
    from scipy.ndimage import median_filter  # type: ignore

    offset = max(0.0, float(start_sec)) if start_sec is not None else 0.0
    duration = (
        max(0.5, float(end_sec) - offset)
        if (end_sec is not None and float(end_sec) > offset)
        else None
    )
    sr = 16000
    hop_length = 160
    y, _ = librosa.load(str(audio_path), sr=sr, mono=True, offset=offset, duration=duration)
    device = "mps" if (getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()) else "cpu"
    audio_tensor = torch.tensor(y, dtype=torch.float32).unsqueeze(0)

    pitch, periodicity = torchcrepe.predict(
        audio_tensor,
        sr,
        hop_length,
        fmin=65.0,
        fmax=1046.5,
        model="full",
        batch_size=1024,
        device=device,
        return_periodicity=True,
    )
    periodicity = torchcrepe.filter.median(periodicity, 5)
    pitch = torchcrepe.filter.mean(pitch, 3)

    f0 = pitch.squeeze(0).cpu().numpy()
    conf = periodicity.squeeze(0).cpu().numpy()
    rms = librosa.feature.rms(y=y, frame_length=1024, hop_length=hop_length)[0]
    rms_peak = float(np.max(rms)) if np.size(rms) > 0 else 1.0
    energy_gate = max(0.008, rms_peak * 0.03)

    midi_track = np.full(len(f0), np.nan, dtype=np.float64)
    for i in range(len(f0)):
        rms_val = rms[i] if i < len(rms) else 0.0
        if conf[i] >= 0.30 and rms_val >= energy_gate and np.isfinite(f0[i]) and f0[i] > 0:
            midi_track[i] = librosa.hz_to_midi(f0[i])

    smooth_win = 7
    i = 0
    n = len(midi_track)
    while i < n:
        if not np.isfinite(midi_track[i]):
            i += 1
            continue
        j = i
        while j < n and np.isfinite(midi_track[j]):
            j += 1
        if j - i >= 3:
            k = min(smooth_win, (j - i) if (j - i) % 2 == 1 else max(3, (j - i) - 1))
            midi_track[i:j] = median_filter(midi_track[i:j], size=k, mode="nearest")
        i = j

    frame_dur = hop_length / sr
    segments: List[Tuple[float, float, int, int]] = []
    curr_midi: Optional[int] = None
    start_t = 0.0
    for idx in range(n):
        val = midi_track[idx]
        midi_val = int(round(val)) if np.isfinite(val) else None
        t = idx * frame_dur
        if midi_val is None:
            if curr_midi is not None and (t - start_t) >= 0.08:
                segments.append((start_t, t, curr_midi, 100))
            curr_midi = None
        elif curr_midi is None:
            curr_midi = midi_val
            start_t = t
        elif abs(midi_val - curr_midi) >= 1:
            if (t - start_t) >= 0.08:
                segments.append((start_t, t, curr_midi, 100))
            curr_midi = midi_val
            start_t = t
    if curr_midi is not None and (n * frame_dur - start_t) >= 0.08:
        segments.append((start_t, n * frame_dur, curr_midi, 100))

    merged: List[Tuple[float, float, int, int]] = []
    for s, e, p, v in segments:
        if merged and merged[-1][2] == p and (s - merged[-1][1]) < 0.095:
            ps, _pe, pp, pv = merged[-1]
            merged[-1] = (ps, e, pp, pv)
        else:
            merged.append((s, e, p, v))
    return merged


def cmd_to_midi(args: argparse.Namespace) -> int:
    """音频转 MIDI 子命令：自动选择 Basic Pitch（优先）或 TorchCREPE（兜底）执行旋律转写。"""
    input_path = Path(args.input).resolve()
    out_midi = Path(args.output_midi).resolve()
    if not input_path.exists():
        emit("error", message=f"音轨文件不存在: {input_path}")
        return 1

    bpm_src = Path(args.bpm_source).resolve() if args.bpm_source else None
    bpm = (
        round(float(args.bpm), 1)
        if (args.bpm is not None and 40 <= args.bpm <= 260)
        else estimate_bpm(input_path, bpm_src)
    )

    chosen_engine = args.engine
    if chosen_engine == "auto":
        chosen_engine = "basic-pitch" if has_module("basic_pitch") else "torchcrepe"

    emit("progress", stage="transcribing", percent=25, message=f"正在使用 {chosen_engine} 生成标准 MIDI...")
    try:
        if chosen_engine == "basic-pitch" and has_module("basic_pitch"):
            events = extract_basic_pitch_events(input_path, args.start_sec, args.end_sec)
        elif has_module("torchcrepe"):
            chosen_engine = "torchcrepe"
            events = extract_crepe_events(input_path, args.start_sec, args.end_sec)
        else:
            raise RuntimeError("未检测到可用的 MIDI 转写引擎（basic_pitch / torchcrepe）")

        note_count = notes_to_midi_file(
            events,
            out_midi,
            bpm=bpm,
            track_name=args.track_name or args.stem,
            fallback_name=args.stem or "Melody",
        )
    except Exception as exc:
        emit("error", message=f"生成 MIDI 失败: {exc}")
        return 1

    emit(
        "done",
        engine=chosen_engine,
        bpm=bpm,
        noteCount=note_count,
        filename=out_midi.name,
        midiPath=str(out_midi),
    )
    return 0


def detect_drum_stem_onsets(
    audio_path: Path,
    *,
    min_gap_sec: float,
    delta: float,
    abs_peak_floor: float,
    rel_peak_ratio: float,
    classify_tom_pitch: bool = False,
) -> List[Tuple[float, int, float]]:
    """
    从已分离的单鼓件 WAV 音轨中检测精准敲击瞬态。
    返回列表项为 (击打秒数, 力度 1~127, 频谱质心 Hz)。
    """
    import librosa  # type: ignore
    import numpy as np  # type: ignore

    y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
    if y.size == 0:
        return []
    stem_peak = float(np.max(np.abs(y)))
    if stem_peak < abs_peak_floor:
        return []

    hop = 256
    oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, aggregate=np.median)
    if oenv.size == 0 or float(np.max(oenv)) <= 1e-6:
        return []
    oenv_norm = oenv / (float(np.max(oenv)) + 1e-8)

    wait_frames = max(1, int(round(min_gap_sec * sr / hop)))
    onset_frames = librosa.onset.onset_detect(
        onset_envelope=oenv_norm,
        sr=sr,
        hop_length=hop,
        backtrack=False,
        units="frames",
        pre_max=2,
        post_max=2,
        pre_avg=3,
        post_avg=3,
        delta=delta,
        wait=wait_frames,
    )
    if onset_frames.size == 0:
        return []

    win_samples = int(0.055 * sr)
    pre_samples = int(0.008 * sr)
    cand_peaks: List[Tuple[float, float, int]] = []
    for f in onset_frames:
        sample_idx = int(f * hop)
        s0 = max(0, sample_idx - pre_samples)
        s1 = min(y.size, sample_idx + win_samples)
        seg = y[s0:s1]
        if seg.size == 0:
            continue
        local_peak = float(np.max(np.abs(seg)))
        onset_sec = float(sample_idx) / float(sr)
        cand_peaks.append((onset_sec, local_peak, sample_idx))

    if not cand_peaks:
        return []

    ref_peak = float(np.percentile([p for _, p, _ in cand_peaks], 92))
    gate = max(abs_peak_floor, ref_peak * rel_peak_ratio)

    results: List[Tuple[float, int, float]] = []
    last_t = -1e9
    for onset_sec, local_peak, sample_idx in cand_peaks:
        if local_peak < gate:
            continue
        if onset_sec - last_t < min_gap_sec:
            continue
        last_t = onset_sec
        vel = int(round(52 + min(1.0, local_peak / max(ref_peak, 1e-6)) * 68))
        vel = max(45, min(122, vel))

        centroid_hz = 0.0
        if classify_tom_pitch:
            s0 = max(0, sample_idx)
            s1 = min(y.size, sample_idx + int(0.075 * sr))
            seg = y[s0:s1]
            if seg.size >= 64:
                spec = np.abs(np.fft.rfft(seg * np.hanning(seg.size)))
                freqs = np.fft.rfftfreq(seg.size, d=1.0 / sr)
                mask = (freqs >= 55.0) & (freqs <= 450.0)
                if np.any(mask) and float(np.sum(spec[mask])) > 1e-6:
                    centroid_hz = float(np.sum(freqs[mask] * spec[mask]) / np.sum(spec[mask]))

        results.append((onset_sec, vel, centroid_hz))

    return results


def cmd_drums_to_midi(args: argparse.Namespace) -> int:
    """6 鼓件识别子命令：MDX23C-DrumSep 分离单鼓件后逐轨做瞬态检测并输出 GM 标准鼓轨 MIDI。"""
    input_path = Path(args.input).resolve()
    out_midi = Path(args.output_midi).resolve()
    out_midi.parent.mkdir(parents=True, exist_ok=True)
    work_dir = Path(args.work_dir).resolve() if args.work_dir else (out_midi.parent / f"_drumsep_{out_midi.stem}")
    work_dir.mkdir(parents=True, exist_ok=True)

    if not input_path.exists():
        emit("error", message=f"鼓组音轨不存在: {input_path}")
        return 1
    if not has_module("audio_separator"):
        emit("error", message="未检测到 audio-separator，无法执行鼓件分离")
        return 1
    if not has_module("pretty_midi") or not has_module("librosa"):
        emit("error", message="缺少 pretty_midi 或 librosa 依赖")
        return 1

    model_name = args.model or DEFAULT_DRUMSEP_MODEL
    emit("progress", stage="loading", percent=8, message="正在初始化 6 鼓件分离引擎 (MDX23C-DrumSep)...")

    try:
        import pretty_midi  # type: ignore
        import torch  # type: ignore
        from audio_separator.separator import Separator  # type: ignore

        use_mps = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        separator = Separator(
            output_dir=str(work_dir),
            output_format="WAV",
            use_autocast=not use_mps,
            use_native_fp16=use_mps,
            mdxc_params={"overlap": 2},
        )
        emit("progress", stage="loading", percent=18, message="正在加载 MDX23C-DrumSep 鼓件分离模型（首次使用需下载约 150MB 权重）...")
        separator.load_model(model_filename=model_name)

        emit("progress", stage="separating", percent=30, message="正在拆分底鼓 / 军鼓 / 踩镲 / 吊镲 / 桶鼓...")
        with progress_pulse(
            stage="separating",
            start_pct=30,
            max_pct=78,
            step_pct=3,
            interval_sec=2.5,
            message_template="正在拆分 6 件鼓组音轨 ({pct}%)...",
        ):
            output_files = separator.separate(str(input_path))

        emit("progress", stage="transcribing", percent=82, message="正在逐轨提取精准鼓点瞬态...")

        stem_map: Dict[str, Path] = {}
        for raw_f in output_files:
            p = Path(raw_f) if Path(raw_f).is_absolute() else (work_dir / raw_f)
            if not p.exists():
                continue
            low = p.name.lower()
            for key in ("kick", "snare", "toms", "hh", "ride", "crash"):
                if f"({key})" in low or f"_{key}." in low or p.stem.lower() == key:
                    stem_map[key] = p
                    break

        if not stem_map:
            raise RuntimeError("未能从 DrumSep 输出中识别出鼓件音轨")

        bpm_src = Path(args.bpm_source).resolve() if args.bpm_source else None
        bpm = (
            round(float(args.bpm), 1)
            if (args.bpm is not None and 40 <= args.bpm <= 260)
            else estimate_bpm(input_path, bpm_src)
        )

        drum_configs: List[Tuple[str, str, int, float, float, float, float, bool]] = [
            ("kick", "kick", 36, 0.085, 0.14, 0.032, 0.16, False),
            ("snare", "snare", 38, 0.085, 0.15, 0.032, 0.16, False),
            ("hh", "hihat", 42, 0.065, 0.11, 0.016, 0.12, False),
            ("ride", "hihat", 51, 0.075, 0.13, 0.020, 0.16, False),
            ("crash", "crash", 49, 0.45, 0.22, 0.045, 0.24, False),
            ("toms", "tom", 45, 0.09, 0.18, 0.038, 0.22, True),
        ]

        pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)
        drum_inst = pretty_midi.Instrument(
            program=0,
            is_drum=True,
            name=to_ascii_track_name(args.track_name or "Drums", "Drums"),
        )

        part_counts: Dict[str, int] = {"kick": 0, "snare": 0, "hihat": 0, "crash": 0, "tom": 0}
        all_notes: List[Tuple[float, int, int, float]] = []

        for stem_key, part_name, gm_midi, min_gap, delta, abs_floor, rel_ratio, classify_tom in drum_configs:
            stem_file = stem_map.get(stem_key)
            if not stem_file:
                continue
            hits = detect_drum_stem_onsets(
                stem_file,
                min_gap_sec=min_gap,
                delta=delta,
                abs_peak_floor=abs_floor,
                rel_peak_ratio=rel_ratio,
                classify_tom_pitch=classify_tom,
            )
            dur = 0.35 if part_name == "crash" else 0.14
            for t_sec, vel, centroid_hz in hits:
                pitch = gm_midi
                if classify_tom and centroid_hz > 0:
                    if centroid_hz < 140.0:
                        pitch = 41  # 低音桶鼓
                    elif centroid_hz < 235.0:
                        pitch = 45  # 中音桶鼓
                    else:
                        pitch = 48  # 高音桶鼓
                all_notes.append((t_sec, pitch, vel, dur))
                part_counts[part_name] = part_counts.get(part_name, 0) + 1

        all_notes.sort(key=lambda x: (x[0], x[1]))
        for t_sec, pitch, vel, dur in all_notes:
            drum_inst.notes.append(
                pretty_midi.Note(
                    velocity=vel,
                    pitch=pitch,
                    start=max(0.0, t_sec),
                    end=max(0.0, t_sec) + dur,
                )
            )

        pm.instruments.append(drum_inst)
        pm.write(str(out_midi))
        emit("progress", stage="done", percent=98, message="标准多鼓件 MIDI 已生成")
    except Exception as exc:
        emit("error", message=f"鼓件识别失败: {exc}")
        return 1
    finally:
        if not args.keep_stems:
            shutil.rmtree(work_dir, ignore_errors=True)

    emit(
        "done",
        engine="mdx23c-drumsep",
        model=model_name,
        bpm=bpm,
        noteCount=len(all_notes),
        partCounts=part_counts,
        filename=out_midi.name,
        midiPath=str(out_midi),
    )
    return 0
