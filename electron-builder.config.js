'use strict';
// Packaging for PikaPDF. Signing/notarization turn on when the credentials are
// in the environment (see README → "Releasing"); without them the build is unsigned.
const notarize = Boolean(process.env.APPLE_TEAM_ID && process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD);

module.exports = {
  appId: 'app.pikapdf',
  productName: 'PikaPDF',
  directories: { output: 'dist', buildResources: 'build' },
  files: ['src/**/*', 'package.json', 'LICENSE'],
  icon: 'build/icon.png',
  fileAssociations: [{ ext: 'pdf', name: 'PDF', role: 'Viewer', rank: 'Alternate' }],
  mac: {
    category: 'public.app-category.productivity',
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    // No version in file names: releases/latest/download/<name> always serves the newest build.
    artifactName: '${productName}-${arch}.${ext}',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // Each DMG carries only the Ghostscript built for its own architecture.
    extraResources: [{ from: 'ghostscript/darwin-${arch}', to: 'ghostscript/darwin-${arch}', filter: ['gs'] }],
    notarize,
  },
  dmg: { title: '${productName} ${version}' },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    extraResources: [{ from: 'ghostscript/win32-x64', to: 'ghostscript/win32-x64', filter: ['gswin64c.exe', 'gsdll64.dll'] }],
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    artifactName: '${productName}-Setup.${ext}',
  },
};
