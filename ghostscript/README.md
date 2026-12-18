# Bundled Ghostscript binaries

Place **CLI** Ghostscript builds here so the packaged app can run offline with no separate install.

Expected layout (paths must match exactly):

| Platform | Folder | Executable |
|----------|--------|--------------|
| macOS Apple Silicon | `darwin-arm64/` | `gs` |
| macOS Intel | `darwin-x64/` | `gs` |
| Windows 64-bit | `win32-x64/` | `gswin64c.exe` |

## Obtaining binaries

- **macOS**: Install Ghostscript (e.g. via [Homebrew](https://brew.sh): `brew install ghostscript`), then copy `/opt/homebrew/bin/gs` (ARM) or `/usr/local/bin/gs` (Intel) into the matching folder and `chmod +x gs`.
- **Windows**: Use the official [Ghostscript AGPL installer](https://www.ghostscript.com/download/gsdnld.html), then copy `gswin64c.exe` from the install `bin` folder into `win32-x64/`.

`electron-builder` copies this directory into `extraResources` at `ghostscript/` next to the app; `main.js` resolves the binary from there in production and from this repo path in development.

Do not commit proprietary/GPL-violating redistribution bundles if your license policy forbids it; AGPL Ghostscript is commonly bundled with compatible apps when license terms are followed.
