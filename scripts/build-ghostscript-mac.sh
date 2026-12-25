#!/usr/bin/env bash
# Builds a self-contained Ghostscript CLI for macOS arm64 and x86_64.
#
#  - Resources (Init files, fonts, ICC profiles) are compiled into the binary
#    (COMPILE_INITS=1), so no share/ghostscript folder is needed at runtime.
#  - Third-party libraries (libpng, libjpeg, zlib, lcms2, jbig2dec, openjpeg…)
#    come from the copies inside the Ghostscript source tree; Homebrew is hidden
#    from the build so nothing links against /opt/homebrew or /usr/local.
#  - x86_64 is built natively under Rosetta (no cross compilation).
#
# Usage: bash scripts/build-ghostscript-mac.sh [arm64|x64 ...]   (default: both)
set -euo pipefail

GS_VERSION="10.08.1"
GS_TAG="gs10081"
GS_SHA512="1f5eca6953784490fe91fb4210a536c5e47b83cd03a3f779baaa2cc940ed96f3b57b34d03101a6c8a1fbb2bcee07247d2aadc889c23f41eaca560c2daa860689"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CACHE="$ROOT/.cache/ghostscript"
TARBALL="$CACHE/ghostscript-$GS_VERSION.tar.gz"
URL="https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/$GS_TAG/ghostscript-$GS_VERSION.tar.gz"

ARCHES=("$@")
[ ${#ARCHES[@]} -eq 0 ] && ARCHES=(arm64 x64)

mkdir -p "$CACHE"
if [ ! -f "$TARBALL" ]; then
  echo "Downloading Ghostscript ${GS_VERSION}…"
  curl -fL --retry 3 -o "$TARBALL.part" "$URL"
  mv "$TARBALL.part" "$TARBALL"
fi
echo "$GS_SHA512  $TARBALL" | shasum -a 512 -c -

CLEAN_ENV=(env -i HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin
  PKG_CONFIG_PATH= PKG_CONFIG_LIBDIR=/nonexistent MACOSX_DEPLOYMENT_TARGET=11.0
  LANG=C LC_ALL=C)

CONFIGURE_FLAGS=(--without-x --disable-cups --disable-dbus --disable-gtk
  --disable-fontconfig --without-libidn --without-libpaper --without-tesseract
  --without-pdftoraster --without-ijs)

build_one() {
  local arch="$1" cpu
  case "$arch" in
    arm64) cpu=arm64 ;;
    x64) cpu=x86_64 ;;
    *) echo "unknown arch: $arch" >&2; exit 2 ;;
  esac
  local src="$CACHE/build-$arch"
  rm -rf "$src" && mkdir -p "$src"
  tar -xzf "$TARBALL" -C "$src" --strip-components=1

  echo "Configuring for ${arch}…"
  (cd "$src" && "${CLEAN_ENV[@]}" arch -"$cpu" /bin/bash -c \
     "CFLAGS='-O2 -arch $cpu' LDFLAGS='-arch $cpu' ./configure ${CONFIGURE_FLAGS[*]}" \
     > "$src/configure.log" 2>&1) || { tail -40 "$src/configure.log"; exit 1; }

  grep -q '^COMPILE_INITS=1' "$src/Makefile" || { echo "COMPILE_INITS is not 1" >&2; exit 1; }

  echo "Building for $arch (log: $src/make.log)…"
  (cd "$src" && "${CLEAN_ENV[@]}" arch -"$cpu" /usr/bin/make -j"$(sysctl -n hw.ncpu)" gs \
     > "$src/make.log" 2>&1) || { tail -40 "$src/make.log"; exit 1; }

  local out="$ROOT/ghostscript/darwin-$arch"
  mkdir -p "$out"
  rm -f "$out/gs"
  cp "$src/bin/gs" "$out/gs"
  strip -x "$out/gs"
  chmod 755 "$out/gs"
  verify_one "$arch" "$cpu"
}

verify_one() {
  local arch="$1" cpu="$2" bin="$ROOT/ghostscript/darwin-$1/gs"
  local got; got="$(lipo -archs "$bin")"
  [ "$got" = "$cpu" ] || { echo "FAIL $arch: architecture is '$got', expected '$cpu'" >&2; exit 1; }
  if otool -L "$bin" | tail -n +2 | grep -v -E '^\s+/(usr/lib|System)/'; then
    echo "FAIL $arch: links outside /usr/lib and /System" >&2; exit 1
  fi
  local v; v="$(env -i PATH=/usr/bin:/bin arch -"$cpu" "$bin" --version)"
  [ "$v" = "$GS_VERSION" ] || { echo "FAIL $arch: version '$v'" >&2; exit 1; }
  echo "OK $arch: $bin ($v, $cpu, system libraries only)"
}

for a in "${ARCHES[@]}"; do build_one "$a"; done
