/* Junta src/ num HTML único: é o que o app de Mac carrega e também abre sozinho no Chrome. */
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const ler = (f, enc = 'utf8') => fs.readFileSync(new URL('src/' + f, import.meta.url), enc);
const app = ler('app.js')
  .replace('/*@CICLO*/', () => ler('ciclo.js'))
  .replace('/*@ALVO*/', () => ler('alvo.js'))
  .replace('/*@EXTRAS*/', () => ler('extras.js'));
const css = ler('style.css').replace('/*FONT*/', () => ler('archivo.woff2', 'base64'));

let html = ler('index.html');
for (const [marca, texto] of [
  ['/*CSS*/', css],
  ['<!--GUIDE-->', ler('guide.html')],
  ['/*DSP*/', ler('dsp.js')],
  ['/*RECURSOS*/', ler('recursos.js')],
  ['/*APP*/', app],
]) {
  if (!html.includes(marca)) throw new Error('Marca ausente em index.html: ' + marca);
  html = html.replace(marca, () => texto.replace(/<\/script/g, '<\\/script'));
}

/* Só rodam os scripts deste build. data: é usado pelo AudioWorklet. */
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
);
const csp = [
  "default-src 'none'",
  `script-src ${hashes.join(' ')} data:`,
  'worker-src data:',
  "style-src 'unsafe-inline'",
  'font-src data:',
  'img-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
html = html.replace('<!--CSP-->', () => `<meta http-equiv="Content-Security-Policy" content="${csp}" />`);

fs.mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('dist/Prumo.html', import.meta.url), html);
console.log(`dist/Prumo.html: ${Math.round(html.length / 1024)} KB`);
