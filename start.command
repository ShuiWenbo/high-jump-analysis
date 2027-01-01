#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export MPLCONFIGDIR="$PWD/data/mpl"
echo "请在浏览器打开 http://127.0.0.1:8765"
exec .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8765
