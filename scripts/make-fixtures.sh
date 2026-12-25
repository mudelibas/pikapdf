#!/usr/bin/env bash
# Generates the test PDFs in tests/fixtures/ with the bundled Ghostscript.
# Everything is drawn from PostScript programs: nothing is downloaded.
# low-res.pdf (one 60 dpi JPEG page of noise and gradients) is kept as it is and not regenerated.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
case "$(uname -m)" in arm64) GS="$ROOT/ghostscript/darwin-arm64/gs" ;; *) GS="$ROOT/ghostscript/darwin-x64/gs" ;; esac
[ -x "$GS" ] || { echo "Build Ghostscript first: bash scripts/build-ghostscript-mac.sh" >&2; exit 1; }

OUT="$ROOT/tests/fixtures"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

# 3 pages, each with a 2400×2400 RGB image drawn at 600 dpi (4 inch square).
# Pixel values come from a deterministic formula so the file is reproducible.
cat > "$TMP/photo.ps" <<'PS'
%!PS
/W 2400 def
/row W 3 mul string def
/page {
  /seed exch def
  72 72 translate 288 288 scale
  W W 8 [W 0 0 W neg 0 W]
  { /y y 1 add def
    0 1 W 1 sub { /x exch def
      row x 3 mul       x y add seed add 7 mul x y mul 13 mul add 255 and put
      row x 3 mul 1 add x 3 mul y 5 mul xor seed add 255 and put
      row x 3 mul 2 add y x sub seed mul 11 mul 255 and put
    } for row }
  false 3 colorimage
  showpage
} def
/y 0 def 1 page
/y 0 def 2 page
/y 0 def 3 page
PS

cat > "$TMP/text.ps" <<'PS'
%!PS
/Helvetica findfont 14 scalefont setfont
72 720 moveto (PikaPDF test document) show
72 700 moveto (Only text, no images.) show
showpage
PS

"$GS" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -dAutoFilterColorImages=false \
  -dColorImageFilter=/FlateEncode -dDownsampleColorImages=false \
  -sOutputFile="$OUT/photo-heavy.pdf" "$TMP/photo.ps"
"$GS" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -sOutputFile="$OUT/text-only.pdf" "$TMP/text.ps"
# A PDF header followed by garbage: Ghostscript cannot find any page in it.
# (A merely truncated PDF is often "repaired" by Ghostscript instead.)
{ printf '%%PDF-1.4\n'; head -c 2000 /dev/zero | LC_ALL=C tr '\0' '#'; } > "$OUT/corrupt.pdf"
"$GS" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -sOwnerPassword=o -sUserPassword=u \
  -sOutputFile="$OUT/encrypted.pdf" "$OUT/text-only.pdf"
mkdir -p "$OUT/Müşteri 'A'"
cp "$OUT/photo-heavy.pdf" "$OUT/Müşteri 'A'/rapor (1).pdf"

ls -la "$OUT" "$OUT/Müşteri 'A'"
