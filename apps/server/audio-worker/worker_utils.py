"""Music Analysis v2 Python 音频引擎公共工具模块（事件输出、MP3 转码、BPM 估算与进度心跳）。"""

from __future__ import annotations

from contextlib import contextmanager
import importlib.util
import json
import math
import subprocess
import threading
from pathlib import Path
from typing import Any, Iterator, Optional


DEFAULT_KARAOKE_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
DEFAULT_DRUMSEP_MODEL = "MDX23C-DrumSep-aufr33-jarredou.ckpt"


def emit(event: str, **payload: Any) -> None:
    """向 stdout 输出单行 JSON 协议事件（progress / done / error）供 Node 后端流式解析。"""
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)


def has_module(name: str) -> bool:
    """快速探测指定 Python 依赖包是否已安装（不实际导入重型模块）。"""
    return importlib.util.find_spec(name) is not None


def convert_wav_to_mp3(wav_path: Path, bitrate: str = "320k") -> Path:
    """调用 ffmpeg 将分离产出的 WAV 转码为 320kbps MP3，成功后删除原 WAV 节省磁盘。"""
    mp3_path = wav_path.with_suffix(".mp3")
    res = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(wav_path),
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(mp3_path),
        ],
        check=False,
    )
    if res.returncode == 0 and mp3_path.exists() and mp3_path.stat().st_size > 0:
        wav_path.unlink(missing_ok=True)
        return mp3_path
    return wav_path


def estimate_bpm(audio_path: Path, bpm_source_path: Optional[Path] = None) -> float:
    """使用 librosa 估算音频 BPM（优先采用鼓轨或原曲混音，低于 80 BPM 自动倍速归一）。"""
    import librosa  # type: ignore
    import numpy as np  # type: ignore

    target = bpm_source_path if (bpm_source_path and bpm_source_path.exists()) else audio_path
    try:
        y, sr = librosa.load(str(target), sr=22050, mono=True, duration=120.0)
        tempo, _ = librosa.beat.beat_track(y=y, sr=sr)
        bpm = float(np.atleast_1d(tempo)[0]) if np.size(tempo) > 0 else 120.0
        if not math.isfinite(bpm) or bpm < 40 or bpm > 240:
            return 120.0
        if bpm < 80:
            bpm *= 2.0
        return round(bpm, 1)
    except Exception:
        return 120.0


def to_ascii_track_name(raw: str, fallback: str = "Melody") -> str:
    """清洗 MIDI 轨道名为安全 ASCII 字符串，避免部分 DAW 对中文轨名乱码。"""
    candidate = (raw or "").strip()
    if candidate:
        try:
            candidate.encode("ascii")
            return candidate[:64]
        except UnicodeEncodeError:
            pass
    fb = (fallback or "Melody").strip()
    try:
        fb.encode("ascii")
        return fb[:64]
    except UnicodeEncodeError:
        return "Melody"


@contextmanager
def progress_pulse(
    *,
    stage: str,
    start_pct: int,
    max_pct: int,
    step_pct: int,
    interval_sec: float,
    message_template: str,
) -> Iterator[None]:
    """在耗时黑盒 ML 推理期间后台定时发射平滑递增的进度心跳事件。"""
    stop_event = threading.Event()

    def _runner() -> None:
        pct = start_pct
        while not stop_event.wait(interval_sec):
            if pct < max_pct:
                pct = min(max_pct, pct + step_pct)
                emit("progress", stage=stage, percent=pct, message=message_template.format(pct=pct))

    thread = threading.Thread(target=_runner, daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop_event.set()
        thread.join(timeout=1.0)
