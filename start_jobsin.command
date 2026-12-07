#!/bin/zsh
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1
# Finder may omit Homebrew paths, leaving only Apple's older Python.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v python3 >/dev/null; then
  print '请先安装 Python 3.10 或更新版本：https://www.python.org/downloads/'
  exit 1
fi
exec python3 "$SCRIPT_DIR/start.py" "$@"
