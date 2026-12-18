#!/usr/bin/env bash
# Checks a PikaPDF DMG: the bundled Ghostscript has the right architecture,
# links only system libraries, and really compresses a PDF from inside the app.
# Reports signing/notarization status (unsigned = warning, not failure).
# Usage: bash scripts/verify-mac-package.sh dist/PikaPDF-2.0.0-arm64.dmg
set -euo pipefail

DMG="$1"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
case "$DMG" in
  *-arm64.dmg) ARCH=arm64; CPU=arm64 ;;
  *-x64.dmg) ARCH=x64; CPU=x86_64 ;;
  *) echo "cannot tell architecture from name: $DMG" >&2; exit 2 ;;
esac

MNT="$(mktemp -d)"
OUT="$(mktemp -d)"
cleanup() { hdiutil detach -quiet "$MNT" 2>/dev/null || true; rm -rf "$OUT"; }
trap cleanup EXIT
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$MNT" "$DMG"

APP="$MNT/PikaPDF.app"
GS="$APP/Contents/Resources/ghostscript/darwin-$ARCH/gs"
fail() { echo "FAIL: $*" >&2; exit 1; }

[ -x "$GS" ] || fail "missing $GS"
[ ! -e "$APP/Contents/Resources/ghostscript/darwin-$([ $ARCH = arm64 ] && echo x64 || echo arm64)" ] \
  || fail "the other architecture's Ghostscript is bundled too"
[ "$(lipo -archs "$GS")" = "$CPU" ] || fail "gs architecture is $(lipo -archs "$GS"), expected $CPU"
[ "$(lipo -archs "$APP/Contents/MacOS/PikaPDF")" = "$CPU" ] || fail "app architecture mismatch"
if otool -L "$GS" | tail -n +2 | grep -v -E '^\s+/(usr/lib|System)/'; then fail "gs links non-system libraries"; fi

env -i PATH=/usr/bin:/bin arch -"$CPU" "$GS" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite \
  -dDownsampleColorImages=true -dColorImageResolution=72 \
  -sOutputFile="$OUT/out.pdf" -f "$ROOT/tests/fixtures/photo-heavy.pdf"
IN_SIZE=$(stat -f %z "$ROOT/tests/fixtures/photo-heavy.pdf"); OUT_SIZE=$(stat -f %z "$OUT/out.pdf")
[ "$OUT_SIZE" -lt "$IN_SIZE" ] || fail "compression did not shrink the file ($IN_SIZE → $OUT_SIZE)"
echo "OK $ARCH: bundled gs $(arch -"$CPU" "$GS" --version), system libs only, compressed $IN_SIZE → $OUT_SIZE bytes"

if codesign -dv "$APP" 2>&1 | grep -q 'Authority=Developer ID Application'; then
  codesign -dv "$GS" 2>&1 | grep -q 'flags=.*runtime' || fail "gs is not signed with the hardened runtime"
  spctl -a -vv -t open --context context:primary-signature "$DMG" || fail "Gatekeeper rejects the DMG"
  xcrun stapler validate "$DMG" || fail "notarization ticket not stapled"
  echo "OK signed + notarized"
else
  echo "WARNING: unsigned build — public release is blocked until it is signed and notarized"
fi
