# Bundled Ghostscript

PikaPDF ships its own Ghostscript CLI so it works offline with nothing else installed.
The binaries are **not** in git; generate them with the scripts below.

| Platform | Folder | Executable | How |
|----------|--------|------------|-----|
| macOS Apple Silicon | `darwin-arm64/` | `gs` | `bash scripts/build-ghostscript-mac.sh arm64` |
| macOS Intel | `darwin-x64/` | `gs` | `bash scripts/build-ghostscript-mac.sh x64` (Rosetta) |
| Windows 64-bit | `win32-x64/` | `gswin64c.exe`, `gsdll64.dll` and Microsoft's C++ runtime | `bash scripts/fetch-ghostscript-win.sh` |

The macOS build compiles Ghostscript from the official source release with its resources
built in (`COMPILE_INITS=1`) and its own copies of libpng, libjpeg, zlib, lcms2, jbig2dec
and openjpeg, so the binary links only `/usr/lib` and `/System` libraries. The script checks
this (and the architecture) and fails otherwise.

The Windows files are extracted from the official installer without running it. They cannot
be tested on a Mac; the Windows job in `.github/workflows/build.yml` runs the real tests on a
machine without Ghostscript installed.

`scripts/prepare-binaries.sh` puts them where Tauri expects them and joins the two macOS
binaries into one.

## License

Ghostscript is © Artifex Software and licensed under the GNU AGPL v3. PikaPDF is AGPL-3.0 as
well, and its source (including these scripts and the pinned Ghostscript version) must be
published alongside every release.
