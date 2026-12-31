'use strict';
/* Com certificado Developer ID (segredos no GitHub) o app sai assinado e autenticado pela Apple.
   Sem ele, sai com assinatura local: funciona, mas o Mac pede uma liberação na primeira abertura. */
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const assinado = !!(process.env.CSC_LINK || process.env.CSC_NAME);
const autenticado = assinado && !!process.env.APPLE_API_KEY;

module.exports = {
  appId: 'com.preceptorstudio.prumo',
  productName: 'Prumo',
  directories: { output: 'release', buildResources: 'build' },
  files: ['app/**', 'dist/Prumo.html', 'package.json'],
  extraMetadata: { repositorioGitHub: process.env.GITHUB_REPOSITORY || '' },
  electronLanguages: ['pt_BR', 'en'],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    onlyLoadAppFromAsar: true,
  },
  mac: {
    target: [{ target: 'dmg', arch: ['universal'] }],
    category: 'public.app-category.music',
    icon: 'build/icon.icns',
    identity: assinado ? undefined : '-',
    hardenedRuntime: assinado,
    notarize: autenticado,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    extendInfo: {
      NSMicrophoneUsageDescription: 'O Prumo usa o microfone de medição para analisar o som da sala.',
      CFBundleDevelopmentRegion: 'pt_BR',
    },
  },
  dmg: {
    title: 'Prumo',
    artifactName: 'Prumo.dmg',
    background: 'build/background.png',
    window: { width: 600, height: 400 },
    iconSize: 104,
    contents: [
      { x: 160, y: 190, type: 'file' },
      { x: 440, y: 190, type: 'link', path: '/Applications' },
    ],
    writeUpdateInfo: false,
  },
  publish: null,
  /* A assinatura local muda a cada build, e o Mac trataria toda atualização como um app novo.
     Fixar a identidade no appId deixa o Mac reconhecer o Prumo entre versões. */
  afterSign: assinado
    ? undefined
    : ({ appOutDir }) =>
        execFileSync('codesign', [
          '--force',
          '--sign',
          '-',
          '--entitlements',
          'build/entitlements.mac.plist',
          '--requirements',
          '=designated => identifier "com.preceptorstudio.prumo"',
          path.join(appOutDir, 'Prumo.app'),
        ]),
};
