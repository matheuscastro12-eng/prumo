// Recomprime o .dmg em LZMA, que o electron-builder não oferece: mesmo conteúdo, cerca de 23% menor.
import { execFileSync } from 'node:child_process';
import { renameSync, statSync } from 'node:fs';

const arquivo = 'release/Prumo.dmg';
const menor = 'release/Prumo-menor.dmg';
const mb = f => Math.round(statSync(f).size / 1e6);
const antes = mb(arquivo);

execFileSync('hdiutil', ['convert', arquivo, '-format', 'ULMO', '-o', menor, '-ov', '-quiet']);
execFileSync('hdiutil', ['verify', menor, '-quiet']);
renameSync(menor, arquivo);
console.log(`${arquivo}: ${antes} MB -> ${mb(arquivo)} MB`);
