#!/usr/bin/env bash
# Provision Acme Demo users and post sample activity through the application API.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if command -v python3 >/dev/null 2>&1; then
  exec python3 "$script_dir/seed-demo.py" "$@"
elif command -v python >/dev/null 2>&1; then
  exec python "$script_dir/seed-demo.py" "$@"
else
  echo "Python 3.9 or newer is required to run the Acme Demo seed." >&2
  exit 1
fi
