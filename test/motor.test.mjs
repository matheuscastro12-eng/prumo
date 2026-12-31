/* O motor e os números escolhidos pelo autor não mudam sem querer. Mudou de propósito? Atualize aqui no mesmo PR. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const ler = f => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('dsp.js é o arquivo original do autor', () => {
  assert.equal(
    createHash('sha256').update(ler('dsp.js')).digest('hex'),
    '3d08bec778f0bb6ba98865847466f291b4522488bbe689fc25a154c84b46b72e',
  );
});
test('curvas target do autor', () => {
  const bloco = /const HF =[\s\S]*?\n  \};|const HF =[\s\S]*?\n\};/.exec(ler('alvo.js'))[0];
  const { HF, PRE } = new Function(bloco.replace(/^const HF/, 'const HF') + '; return { HF, PRE };')();
  assert.deepEqual(HF, [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  const v = n => PRE[n].map(p => p[1]);
  assert.deepEqual(v('Plano'), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(v('Voz e banda'), [6, 6, 4, 1.5, 0, 0, 0, -1, -2.5, -5]);
  assert.deepEqual(v('Só fala'), [-8, -4, 0, 0, 0, 0, 0, -1, -3, -6]);
  assert.deepEqual(v('Grave cheio'), [10, 9, 6, 2, 0.5, 0, 0, -1, -3, -6]);
});
