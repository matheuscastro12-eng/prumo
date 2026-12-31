import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import m from '../app/instalador.cjs';

const pasta = t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'prumo-inst-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const app = (d, nome, texto) => {
  fs.mkdirSync(path.join(d, nome));
  fs.writeFileSync(path.join(d, nome, 'v'), texto);
  return path.join(d, nome);
};
const versao = a => fs.readFileSync(path.join(a, 'v'), 'utf8');

test('troca o app e limpa o antigo na abertura seguinte', t => {
  const d = pasta(t);
  const atual = app(d, 'Prumo.app', '1');
  m.trocar(atual, app(d, '.Prumo-nova.app', '2'));
  assert.equal(versao(atual), '2');
  m.limpar(atual);
  assert.deepEqual(fs.readdirSync(d), ['Prumo.app']);
});
test('se a troca falha, o app atual volta para o lugar', t => {
  const d = pasta(t);
  const atual = app(d, 'Prumo.app', '1');
  assert.throws(() => m.trocar(atual, path.join(d, 'nao-existe.app')));
  assert.equal(versao(atual), '1');
});
test('recusa download adulterado', async t => {
  const d = pasta(t);
  const buscar = async () => new Response('conteudo');
  const sha256 = createHash('sha256').update('conteudo').digest('hex');
  await m.baixar({ url: 'x', sha256 }, path.join(d, 'a'), buscar);
  await assert.rejects(
    m.baixar({ url: 'x', sha256: '0'.repeat(64) }, path.join(d, 'b'), buscar),
    /não confere/,
  );
});
test('não tenta trocar o app aberto de dentro do .dmg', () => {
  assert.equal(m.podeTrocar('/Volumes/Prumo/Prumo.app'), false);
  assert.equal(m.podeTrocar('/private/var/folders/x/AppTranslocation/y/d/Prumo.app'), false);
});
