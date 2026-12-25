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

# Ghostscript needs Microsoft's C++ runtime, which is not on every PC. The same installer carries it;
# the needed DLLs are taken out of it and shipped next to gs.exe.
"$SEVENZIP" x -y -o"$X" "$EXE" vcredist_x64.exe >/dev/null
python3 -I - "$X" "$OUT" "$SEVENZIP" <<'PY'
import pathlib, subprocess, sys
x, out, sevenzip = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3]
data = (x / 'vcredist_x64.exe').read_bytes()
def unpack(file, to):
    subprocess.run([sevenzip, 'x', '-y', f'-o{to}', str(file)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
# The setup program is an exe followed by cabinets, which hold further cabinets.
pos, n, queue = 0, 0, []
while (pos := data.find(b'MSCF\0\0\0\0', pos)) >= 0:
    size = int.from_bytes(data[pos + 8:pos + 12], 'little')
    cab = x / f'vc{n}.cab'; cab.write_bytes(data[pos:pos + size]); queue.append(cab)
    pos += 4; n += 1
while queue:
    cab = queue.pop(); to = cab.with_name(cab.name + '.d'); unpack(cab, to)
    queue += [f for f in to.rglob('*') if f.is_file() and f.read_bytes()[:4] == b'MSCF']
# One folder holds the x64 files, another the ARM64 ones. An ARM64 file can also claim to be x64,
# so take the folder where all three are x64 instead of picking files one by one.
names = ('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')
def is_x64(f):
    b = f.read_bytes()
    return b[int.from_bytes(b[60:64], 'little') + 4:][:2] == b'\x64\x86'
for first in sorted(x.rglob('*')):
    if first.is_file() and first.name.lower().startswith(names[0]):
        tail = first.name[len(names[0]):]
        found = [first.with_name(n + tail) for n in names]
        if all(f.is_file() and is_x64(f) for f in found):
            for name, f in zip(names, found): (out / name).write_bytes(f.read_bytes())
            break
else:
    sys.exit('the x64 runtime was not found in the installer')
PY
ls -la "$OUT"
