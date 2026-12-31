'use strict';
/* Desenha build/icon.icns e o fundo do .dmg a partir dos SVGs. Rode com `npm run arte` ao mudar a arte. */
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const B = path.join(__dirname, '..', 'build');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html,<body>');
  const png = async (svg, larg, alt, destino) => {
    const b64 = fs.readFileSync(path.join(B, svg)).toString('base64');
    const url = await w.webContents.executeJavaScript(`new Promise((ok, erro) => {
      const i = new Image(); i.onerror = erro;
      i.onload = () => { const c = document.createElement('canvas'); c.width = ${larg}; c.height = ${alt};
        c.getContext('2d').drawImage(i, 0, 0, ${larg}, ${alt}); ok(c.toDataURL('image/png')); };
      i.src = 'data:image/svg+xml;base64,${b64}'; })`);
    fs.writeFileSync(destino, Buffer.from(url.split(',')[1], 'base64'));
  };
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prumo-')), 'icon.iconset');
  fs.mkdirSync(dir);
  for (const n of [16, 32, 128, 256, 512]) {
    await png('icone.svg', n, n, path.join(dir, `icon_${n}x${n}.png`));
    await png('icone.svg', n * 2, n * 2, path.join(dir, `icon_${n}x${n}@2x.png`));
  }
  execFileSync('iconutil', ['-c', 'icns', dir, '-o', path.join(B, 'icon.icns')]);
  await png('fundo.svg', 600, 400, path.join(B, 'background.png'));
  await png('fundo.svg', 1200, 800, path.join(B, 'background@2x.png'));
  app.quit();
});
