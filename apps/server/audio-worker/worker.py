#!/usr/bin/env python3
"""
Music Analysis v2 — 本地音频分离与音频转 MIDI 命令行入口。

处理流水线：
  原始音频 (.mp3/.wav/.flac)
    -> separate      (Demucs v4 htdemucs_6s -> 6 条 320kbps MP3 音轨)
    -> deharmonize   (Mel-Band RoFormer Karaoke -> 主唱 lead_vocals.mp3 + 和声 backing_vocals.mp3)
    -> to-midi       (Basic Pitch / TorchCREPE 兜底 -> 标准 .mid 文件)
    -> drums-to-midi (MDX23C-DrumSep -> 6 鼓件 GM 标准鼓轨 .mid 文件)
    -> 下游确定性的 MIDI -> Motif[] 转换由共享包 @music-analysis/shared 完成。
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from transcribe_tasks import cmd_drums_to_midi, cmd_to_midi
from worker_utils import (
    DEFAULT_DRUMSEP_MODEL,
    DEFAULT_KARAOKE_MODEL,
    convert_wav_to_mp3,
    emit,
    has_module,
    progress_pulse,
)


def cmd_check(_args: argparse.Namespace) -> int:
    """环境自检子命令：输出 Python、ffmpeg、PyTorch MPS 及各 AI 模型依赖就绪状态 JSON。"""
    torch_available = has_module("torch")
    mps_available = False
    torch_version: Optional[str] = None
    if torch_available:
        try:
            import torch  # type: ignore

            torch_version = torch.__version__
            mps_available = bool(
                getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()
            )
        except Exception:
            torch_available = False

    ffmpeg_path = shutil.which("ffmpeg")
    result = {
        "python": sys.executable,
        "pythonVersion": sys.version.split()[0],
        "ffmpeg": bool(ffmpeg_path),
        "ffmpegPath": ffmpeg_path,
        "torch": torch_available,
        "torchVersion": torch_version,
        "mps": mps_available,
        "demucs": has_module("demucs"),
        "basicPitch": has_module("basic_pitch"),
        "librosa": has_module("librosa"),
        "soundfile": has_module("soundfile"),
        "audioSeparator": has_module("audio_separator"),
        "torchcrepe": has_module("torchcrepe"),
        "prettyMidi": has_module("pretty_midi"),
    }
    result["ready"] = bool(
        result["ffmpeg"] and result["torch"] and result["demucs"] and result["prettyMidi"]
    )
    print(json.dumps(result, ensure_ascii=False))
    return 0


def cmd_separate(args: argparse.Namespace) -> int:
    """Demucs v4 6 轨音频分离命令：实时解析进度条并转码为 320kbps MP3。"""
    input_path = Path(args.input).resolve()
    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if not input_path.exists():
        emit("error", message=f"输入音频不存在: {input_path}")
        return 1
    if not shutil.which("ffmpeg"):
        emit("error", message="未检测到 ffmpeg，请先运行 setup.sh 安装依赖")
        return 1
    if not has_module("demucs"):
        emit("error", message="未检测到 Demucs v4，请先运行 setup.sh 安装依赖")
        return 1

    device = "cpu"
    try:
        import torch  # type: ignore

        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            device = "mps"
    except Exception:
        device = "cpu"

    emit("progress", stage="loading", percent=5, message=f"正在加载 Demucs v4 ({args.model}, device={device})...")

    cmd = [
        sys.executable,
        "-m",
        "demucs.separate",
        "-n",
        args.model,
        "-d",
        device,
        "--out",
        str(out_dir),
        str(input_path),
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, bufsize=1)

    pct_re = re.compile(r"(\d{1,3})%\|")
    last_pct = 5
    stderr_lines: List[str] = []
    if proc.stderr is not None:
        for line in proc.stderr:
            stderr_lines.append(line)
            m = pct_re.search(line)
            if m:
                raw_pct = int(m.group(1))
                mapped = 10 + int(raw_pct * 0.80)
                if mapped > last_pct:
                    last_pct = min(90, mapped)
                    emit("progress", stage="separating", percent=last_pct, message=f"正在分离音轨 ({raw_pct}%)...")

    code = proc.wait()
    if code != 0:
        tail = "".join(stderr_lines[-12:]).strip()
        emit("error", message=f"Demucs 分离失败 (code={code}): {tail or '未知错误'}")
        return 1

    stem_dir = out_dir / args.model / input_path.stem
    if not stem_dir.exists():
        candidates = list(out_dir.rglob("vocals.wav"))
        if candidates:
            stem_dir = candidates[0].parent

    emit("progress", stage="converting", percent=94, message="正在转码为 MP3 (320kbps)...")
    stems: List[Dict[str, Any]] = []
    for stem_name in ["vocals", "piano", "guitar", "bass", "drums", "other"]:
        wav_path = stem_dir / f"{stem_name}.wav"
        if wav_path.exists():
            final_path = convert_wav_to_mp3(wav_path)
            stems.append({
                "name": stem_name,
                "filename": final_path.name,
                "path": str(final_path),
                "size": final_path.stat().st_size,
            })

    if not stems:
        emit("error", message="未找到分离后的音轨文件")
        return 1

    emit("done", device=device, model=args.model, stems=stems)
    return 0


def cmd_deharmonize(args: argparse.Namespace) -> int:
    """Mel-Band RoFormer Karaoke 去和声命令：将人声音轨拆分为主唱与和声两条独立 MP3。"""
    input_path = Path(args.input).resolve()
    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if not input_path.exists():
        emit("error", message=f"人声音轨不存在: {input_path}")
        return 1
    if not has_module("audio_separator"):
        emit("error", message="未检测到 audio-separator")
        return 1

    model_name = args.model or DEFAULT_KARAOKE_MODEL
    emit("progress", stage="loading", percent=8, message=f"正在初始化去和声引擎 ({model_name})...")

    try:
        import torch  # type: ignore
        from audio_separator.separator import Separator  # type: ignore

        use_mps = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        separator = Separator(
            output_dir=str(out_dir),
            output_format="MP3",
            output_bitrate="320k",
            use_autocast=not use_mps,
            use_native_fp16=use_mps,
            mdxc_params={"overlap": 2},
        )
        emit("progress", stage="loading", percent=20, message="正在加载模型权重...")
        separator.load_model(model_filename=model_name)

        emit("progress", stage="separating", percent=35, message="正在拆分主唱与和声...")
        with progress_pulse(
            stage="separating",
            start_pct=35,
            max_pct=88,
            step_pct=3,
            interval_sec=3.0,
            message_template="正在拆分主唱与和声 ({pct}%)...",
        ):
            output_files = separator.separate(str(input_path))

        emit("progress", stage="converting", percent=94, message="正在整理 MP3 (320kbps) 音轨...")
    except Exception as exc:
        emit("error", message=f"主唱/和声分离失败: {exc}")
        return 1

    lead_src: Optional[Path] = None
    backing_src: Optional[Path] = None
    resolved: List[Path] = []
    for raw_f in output_files:
        p = Path(raw_f) if Path(raw_f).is_absolute() else (out_dir / raw_f)
        if not p.exists():
            continue
        resolved.append(p)
        low = p.name.lower()
        if "(instrumental)" in low or "(backing" in low or ("karaoke" in low and "no " in low):
            backing_src = p
        elif "(vocals)" in low or "(lead" in low:
            lead_src = p

    if lead_src is None and len(resolved) >= 1:
        lead_src = resolved[0]
    if backing_src is None and len(resolved) >= 2:
        backing_src = resolved[1] if resolved[1] != lead_src else resolved[0]

    stems: List[Dict[str, Any]] = []
    for stem_name, src in [("lead_vocals", lead_src), ("backing_vocals", backing_src)]:
        if not src or not src.exists():
            continue
        if src.suffix.lower() == ".mp3":
            final_path = out_dir / f"{stem_name}.mp3"
            if src.resolve() != final_path.resolve():
                src.replace(final_path)
        else:
            dst = out_dir / f"{stem_name}{src.suffix.lower()}"
            if src.resolve() != dst.resolve():
                shutil.copy2(src, dst)
            final_path = convert_wav_to_mp3(dst)
        stems.append({
            "name": stem_name,
            "filename": final_path.name,
            "path": str(final_path),
            "size": final_path.stat().st_size,
        })

    if not stems:
        emit("error", message="未生成主唱/和声音轨")
        return 1

    emit("done", model=model_name, stems=stems)
    return 0


def main() -> int:
    """CLI 入口：注册 check / separate / deharmonize / to-midi / drums-to-midi 子命令并分发执行。"""
    parser = argparse.ArgumentParser(description="Music Analysis v2 Audio Worker")
    sub = parser.add_subparsers(dest="command", required=True)

    p_check = sub.add_parser("check")
    p_check.set_defaults(func=cmd_check)

    p_sep = sub.add_parser("separate")
    p_sep.add_argument("--input", required=True)
    p_sep.add_argument("--output-dir", required=True)
    p_sep.add_argument("--model", default="htdemucs_6s")
    p_sep.set_defaults(func=cmd_separate)

    p_dh = sub.add_parser("deharmonize")
    p_dh.add_argument("--input", required=True)
    p_dh.add_argument("--output-dir", required=True)
    p_dh.add_argument("--model", default=DEFAULT_KARAOKE_MODEL)
    p_dh.set_defaults(func=cmd_deharmonize)

    p_mid = sub.add_parser("to-midi")
    p_mid.add_argument("--input", required=True)
    p_mid.add_argument("--output-midi", required=True)
    p_mid.add_argument("--stem", default="lead_vocals")
    p_mid.add_argument("--track-name", default="")
    p_mid.add_argument("--engine", choices=["auto", "basic-pitch", "torchcrepe"], default="auto")
    p_mid.add_argument("--bpm-source", default="")
    p_mid.add_argument("--bpm", type=float, default=None)
    p_mid.add_argument("--start-sec", type=float, default=None)
    p_mid.add_argument("--end-sec", type=float, default=None)
    p_mid.set_defaults(func=cmd_to_midi)

    p_drums = sub.add_parser("drums-to-midi")
    p_drums.add_argument("--input", required=True)
    p_drums.add_argument("--output-midi", required=True)
    p_drums.add_argument("--work-dir", default="")
    p_drums.add_argument("--model", default=DEFAULT_DRUMSEP_MODEL)
    p_drums.add_argument("--track-name", default="Drums")
    p_drums.add_argument("--bpm-source", default="")
    p_drums.add_argument("--bpm", type=float, default=None)
    p_drums.add_argument("--keep-stems", action="store_true")
    p_drums.set_defaults(func=cmd_drums_to_midi)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
