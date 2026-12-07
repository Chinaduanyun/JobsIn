#!/bin/zsh
set -eu
ROOT=${0:A:h}
PYTHON="$ROOT/runtime/bin/python3"
BASE=http://127.0.0.1:27788
if [[ ! -x "$PYTHON" || ! -f "$ROOT/frontend/dist/index.html" ]]; then
  print -u2 '启动包不完整。请重新解压整个 ZIP，并保留文件夹结构。'
  exit 1
fi
if [[ $(uname -m) != arm64 ]]; then
  print -u2 '这个启动包仅支持 Apple Silicon Mac（M 系列）。'
  exit 1
fi
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1
exec "$PYTHON" "$ROOT/start.py" --bundled-runtime "$@"
