#!/usr/bin/env bash
# Extracts gswin64c.exe and gsdll64.dll from the official Ghostscript installer
# (without running it) into ghostscript/win32-x64/.
# Needs 7-Zip on PATH as `7z` (macOS: brew install sevenzip — provides 7zz, also accepted).
set -euo pipefail

GS_VERSION="10.08.1"
GS_TAG="gs10081"
GS_SHA512="495f06bd98760fc35eb37fc95c1e5934780bed8934cc0180cac58e66464aa09c92b020ff3d3e622a3ac5db792284444967a59b263c54d5fd364f221295e8852f"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CACHE="$ROOT/.cache/ghostscript"
EXE="$CACHE/${GS_TAG}w64.exe"
URL="https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/$GS_TAG/${GS_TAG}w64.exe"
OUT="$ROOT/ghostscript/win32-x64"

SEVENZIP="$(command -v 7z || command -v 7zz || true)"
[ -n "$SEVENZIP" ] || { echo "7-Zip not found. macOS: brew install sevenzip; Windows: install 7-Zip" >&2; exit 1; }

mkdir -p "$CACHE" "$OUT"
if [ ! -f "$EXE" ]; then
  echo "Downloading Ghostscript $GS_VERSION for Windows…"
  curl -fL --retry 3 -o "$EXE.part" "$URL"
  mv "$EXE.part" "$EXE"
fi

if command -v shasum >/dev/null; then
  echo "$GS_SHA512  $EXE" | shasum -a 512 -c -
else
  echo "$GS_SHA512  $EXE" | sha512sum -c -
fi

X="$CACHE/win-extract"
rm -rf "$X" && mkdir -p "$X"
"$SEVENZIP" x -y -o"$X" "$EXE" 'bin/gswin64c.exe' 'bin/gsdll64.dll' >/dev/null
rm -f "$OUT/gswin64c.exe" "$OUT/gsdll64.dll"
cp "$X/bin/gswin64c.exe" "$X/bin/gsdll64.dll" "$OUT/"
ls -la "$OUT"
