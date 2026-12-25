#!/usr/bin/env bash
# Puts Ghostscript where Tauri expects it: src-tauri/binaries/gs-<target>. Skips what is not there.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IN="$ROOT/ghostscript"; OUT="$ROOT/src-tauri/binaries"
mkdir -p "$OUT"; rm -f "$OUT"/gs-*
ARM="$IN/darwin-arm64/gs"; X64="$IN/darwin-x64/gs"; WIN="$IN/win32-x64/gswin64c.exe"
if [ -f "$ARM" ] && [ -f "$X64" ]; then
  cp "$ARM" "$OUT/gs-aarch64-apple-darwin"
  cp "$X64" "$OUT/gs-x86_64-apple-darwin"
  lipo -create "$ARM" "$X64" -output "$OUT/gs-universal-apple-darwin"
fi
if [ -f "$WIN" ]; then
  cp "$WIN" "$OUT/gs-x86_64-pc-windows-gnu.exe"
  cp "$WIN" "$OUT/gs-x86_64-pc-windows-msvc.exe"
fi
ls "$OUT"
