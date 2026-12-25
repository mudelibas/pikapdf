#!/usr/bin/env bash
# Builds dist/PikaPDF.dmg: one app for Apple Silicon and Intel Macs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
# Keep this computer's folder names out of the published program.
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build"
bash scripts/prepare-binaries.sh
npx tauri build --target universal-apple-darwin --bundles app
APP="${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}/universal-apple-darwin/release/bundle/macos/PikaPDF.app"
VENV="$ROOT/.cache/dmgbuild"
[ -x "$VENV/bin/dmgbuild" ] || { python3 -m venv "$VENV"; "$VENV/bin/pip" -q install dmgbuild==1.6.5; }
mkdir -p dist; rm -f dist/PikaPDF.dmg
"$VENV/bin/dmgbuild" -s scripts/dmg-settings.py -D app="$APP" -D icon="$ROOT/src-tauri/icons/icon.icns" PikaPDF dist/PikaPDF.dmg
bash scripts/verify-mac-package.sh dist/PikaPDF.dmg
