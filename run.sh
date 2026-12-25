#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
PY="${PYTHON:-}"
if [ -z "$PY" ]; then
  if command -v python3 >/dev/null 2>&1; then PY=python3
  elif command -v python >/dev/null 2>&1; then PY=python
  else echo "Python not found. Set PYTHON env var." >&2; exit 1; fi
fi
exec "$PY" tools/launch.py "$@"
