# PikaPDF

**TR** — PDF'leri bilgisayarında sıkıştırır. Limit yok, hesap yok, internet yok: dosyaların hiçbir yere gönderilmez. Birden fazla PDF'yi veya bir klasörü bırak, seviyeyi seç (Hafif / Dengeli / Güçlü), kaydet.

**EN** — Compresses PDFs on your own computer. No limits, no account, no internet: your files never leave the machine. Drop several PDFs or a folder, pick a level (Light / Balanced / Strong), save.

macOS (Apple Silicon and Intel) and Windows 64-bit. Ghostscript is bundled; nothing else needs to be installed.

## Development

```bash
npm ci
bash scripts/build-ghostscript-mac.sh      # macOS: builds ghostscript/darwin-{arm64,x64}/gs (~10 min)
bash scripts/fetch-ghostscript-win.sh      # Windows binaries (needs 7-Zip)
npm start
npm test
```

`bash scripts/make-fixtures.sh` regenerates the test PDFs in `tests/fixtures/`.

### Layout

| Path | What it does |
|------|--------------|
| `src/main/main.js` | App lifecycle, window, menu, single instance, "Open with" |
| `src/main/ipc.js` | Renderer API (the renderer only ever refers to jobs by id) |
| `src/main/job-queue.js` | Concurrent compression queue, restart on settings change |
| `src/main/compress-job.js` | Runs one Ghostscript process, progress, cancel, error codes |
| `src/main/gs-args.js` | Level/settings → Ghostscript arguments |
| `src/main/save.js` | Save locations, `-pikapdf` names, never overwrites (except "replace originals", which trashes first) |
| `src/renderer/` | UI (no framework), Turkish + English |

## Packaging

```bash
npm run dist:mac     # dist/PikaPDF-arm64.dmg and dist/PikaPDF-x64.dmg
npm run dist:win     # dist/PikaPDF-Setup.exe
bash scripts/verify-mac-package.sh dist/PikaPDF-arm64.dmg
```

Each DMG contains only the Ghostscript for its own architecture.

## Releasing

A public release needs all of these:

1. **Apple Developer account.** Export a *Developer ID Application* certificate as `.p12`, create an app-specific password, and set:
   `CSC_LINK` (path or base64 of the .p12), `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
   With these set, `npm run dist:mac` signs with the hardened runtime and notarizes. In GitHub, add them as repository secrets.
2. **Public source repository** (AGPL). Put its `https://` address in `package.json` → `pikapdf.sourceUrl`; the About window links to it.
3. **CI green** on all three jobs (`.github/workflows/build.yml`): Apple Silicon, real Intel Mac, Windows without Ghostscript installed.
4. `scripts/verify-mac-package.sh` prints `OK signed + notarized` for both DMGs.

5. Bump `version` in `package.json`, tag `vX.Y.Z`, create a GitHub release and attach `PikaPDF-arm64.dmg`, `PikaPDF-x64.dmg` and `PikaPDF-Setup.exe`. File names carry no version, so `https://github.com/mudelibas/pikapdf/releases/latest/download/<file>` (used by graymars.studio) always serves the newest release.

Windows builds are unsigned for now (SmartScreen shows a warning on first launch). Set `CSC_LINK`/`CSC_KEY_PASSWORD` for a Windows certificate to sign them.

## License

PikaPDF is licensed under the [GNU AGPL v3](LICENSE). It bundles [Ghostscript](https://ghostscript.com) by Artifex Software, also AGPL v3. If you distribute PikaPDF, you must offer its complete source, including the scripts that build the bundled Ghostscript.
