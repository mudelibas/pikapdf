#!/usr/bin/env bash
# Checks a PikaPDF DMG: app and Ghostscript run on both kinds of Mac, Ghostscript links only system
# libraries and really compresses a PDF from inside the app, notices are there, signature is valid.
# Usage: bash scripts/verify-mac-package.sh dist/PikaPDF.dmg
set -euo pipefail
DMG="$1"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MNT="$(mktemp -d)"; OUT="$(mktemp -d)"
cleanup() { hdiutil detach -quiet "$MNT" 2>/dev/null || true; rm -rf "$OUT"; }
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$MNT" "$DMG"
APP="$MNT/PikaPDF.app"; GS="$APP/Contents/MacOS/gs"
[ -L "$MNT/Applications" ] || fail "no Applications shortcut"
for bin in pikapdf gs; do
  ARCHS=" $(lipo -archs "$APP/Contents/MacOS/$bin") "
  [[ "$ARCHS" == *" arm64 "* && "$ARCHS" == *" x86_64 "* ]] || fail "$bin is not universal:$ARCHS"
done
if otool -L "$GS" | grep -v ':$' | grep -v -E '^\s+/(usr/lib|System)/'; then fail "gs links non-system libraries"; fi
IN="$ROOT/tests/fixtures/photo-heavy.pdf"; IN_SIZE=$(stat -f %z "$IN")
for cpu in arm64 x86_64; do
  if ! arch -"$cpu" /usr/bin/true 2>/dev/null; then echo "skipped: this Mac cannot run $cpu"; continue; fi
  env -i PATH=/usr/bin:/bin arch -"$cpu" "$GS" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite \
    -dDownsampleColorImages=true -dColorImageResolution=72 -sOutputFile="$OUT/$cpu.pdf" -f "$IN"
  SIZE=$(stat -f %z "$OUT/$cpu.pdf")
  [ "$SIZE" -lt "$IN_SIZE" ] || fail "$cpu: compression did not shrink the file ($IN_SIZE → $SIZE)"
  echo "OK $cpu: compressed $IN_SIZE → $SIZE bytes"
done
[ -s "$APP/Contents/Resources/licenses/THIRD-PARTY-NOTICES.txt" ] || fail "licence notices missing"
# A broken signature makes macOS call the download "damaged", with no way to open it.
codesign --verify --deep --strict "$APP" || fail "the app's code signature is not valid"
echo "OK notices present, signature valid"
