# PikaPDF

**TR** — PDF'leri bilgisayarında sıkıştırır. Limit yok, hesap yok, internet yok: dosyaların hiçbir yere gönderilmez. PDF'leri veya bir klasörü bırak, seviyeyi seç (Hafif / Dengeli / Güçlü), kaydet.

**EN** — Compresses PDFs on your own computer. No limits, no account, no internet: your files never leave the machine. Drop PDFs or a folder, pick a level (Light / Balanced / Strong), save.

One app for all Macs (macOS 12 or later, Apple Silicon and Intel) and one for Windows 10/11 (64-bit). Ghostscript is bundled; nothing else needs to be installed. Languages: English, Türkçe, Deutsch, Français, Español, Italiano, Português (Brasil), Русский.

## Development

Built with [Tauri](https://tauri.app) (Rust) and plain HTML, CSS and JavaScript. Needs Node.js and Rust.

```bash
npm ci
bash scripts/build-ghostscript-mac.sh      # macOS: builds Ghostscript for both architectures (~10 min)
bash scripts/fetch-ghostscript-win.sh      # Windows files (needs 7-Zip)
npm start
npm test
```

| Path | What it does |
|------|--------------|
| `src-tauri/src/main.rs` | Window, commands, drag and drop, "Open with" |
| `src-tauri/src/queue.rs` | Compression queue, starts again when a setting changes |
| `src-tauri/src/gs.rs` | Levels → Ghostscript arguments; runs one process, progress, cancel, errors |
| `src-tauri/src/saving.rs`, `files.rs` | Save locations; originals are only replaced when asked, and go to the Trash first |
| `src-tauri/src/links.rs` | The only web pages the app can open |
| `src-tauri/locales/` | All texts, one file per language |
| `ui/` | The window. It refers to files by id only and has no network access |

## Packaging

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin x86_64-pc-windows-gnu
npm run dist:mac     # dist/PikaPDF.dmg, then checks it
npm run dist:win     # dist/PikaPDF-Setup.exe (on a Mac: brew install mingw-w64 makensis)
```

After changing Ghostscript or a Rust package, run `node scripts/make-notices.mjs` to refresh the bundled licence notices.

## License

Copyright © 2026 [Gray Mars LLC](https://www.graymars.studio). PikaPDF is licensed under the [GNU AGPL v3](LICENSE), without any warranty. It bundles [Ghostscript](https://ghostscript.com) by Artifex Software, also AGPL v3. If you distribute PikaPDF, you must offer its complete source, including the scripts that build the bundled Ghostscript. Notices for all bundled software: [THIRD-PARTY-NOTICES.txt](src-tauri/licenses/THIRD-PARTY-NOTICES.txt).

Report security problems privately: see [SECURITY.md](SECURITY.md).
