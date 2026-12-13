#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt
fi
export WEB_DIR="$(cd .. && pwd)/web"
exec .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000