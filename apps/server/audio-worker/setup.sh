#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/.venv"

echo "==> [1/4] 检查 Homebrew 与 ffmpeg / Python 3.11..."
if ! command -v brew >/dev/null 2>&1; then
  echo "错误：未检测到 Homebrew，请先安装 https://brew.sh"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "正在通过 Homebrew 安装 ffmpeg..."
  brew install ffmpeg
fi

PYTHON_BIN=""
for candidate in /opt/homebrew/bin/python3.11 /usr/local/bin/python3.11 "$(command -v python3.11 || true)"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    PYTHON_BIN="$candidate"
    break
  fi
done

if [ -z "$PYTHON_BIN" ]; then
  echo "正在通过 Homebrew 安装 python@3.11（兼容性最佳）..."
  brew install python@3.11
  PYTHON_BIN="$(brew --prefix python@3.11)/bin/python3.11"
fi

echo "==> [2/4] 创建隔离虚拟环境: $VENV_DIR"
"$PYTHON_BIN" -m venv "$VENV_DIR"
# shellcheck source=/dev/null
source "$VENV_DIR/bin/activate"

echo "==> [3/4] 升级 pip 并安装 PyTorch (MPS) / Demucs v4 / Basic Pitch / Librosa..."
python -m pip install --upgrade pip wheel setuptools
python -m pip install -r "$SCRIPT_DIR/requirements.txt"

echo "==> [4/4] 校验环境..."
python "$SCRIPT_DIR/worker.py" check
echo "==> 完成！现在可以直接重启后端服务并在编辑器中使用 MP3 音频分离导入。"
