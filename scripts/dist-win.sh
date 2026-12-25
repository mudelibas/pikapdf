#!/usr/bin/env bash
# Builds dist/PikaPDF-Setup.exe. Works on Windows and on a Mac (brew install mingw-w64 makensis).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"   # makensis crashes in the C locale
TARGET="${1:-x86_64-pc-windows-gnu}"
# Keep this computer's folder names out of the published program.
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build"
bash scripts/prepare-binaries.sh
npx tauri build --target "$TARGET" --bundles nsis
mkdir -p dist
cp "${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}/$TARGET"/release/bundle/nsis/*-setup.exe dist/PikaPDF-Setup.exe
ls -la dist/PikaPDF-Setup.exe
