import test from 'node:test';
import assert from 'node:assert/strict';
import m from '../app/atualizacao.cjs';

const resposta =
  (tag, nome = 'Prumo.dmg', url = `https://github.com/a/b/releases/download/${tag}/Prumo.dmg`) =>
  async () => ({
    ok: true,
    json: async () => ({ tag_name: tag, assets: [{ name: nome, browser_download_url: url }] }),
  });

test('compara versões por número, não por texto', () => {
  assert.equal(m.maisNova('v1.0.10', '1.0.9'), true);
  assert.equal(m.maisNova('v1.0.9', '1.0.10'), false);
  assert.equal(m.maisNova('v1.0.9', '1.0.9'), false);
  assert.equal(m.maisNova('lixo', '1.0.9'), false);
});
test('avisa só quando há .dmg mais novo', async () => {
  assert.equal((await m.procurar('a/b', '1.0.1', resposta('v1.0.2'))).versao, '1.0.2');
  assert.equal(await m.procurar('a/b', '1.0.2', resposta('v1.0.2')), null);
  assert.equal(await m.procurar('a/b', '1.0.1', resposta('v1.0.2', 'outro.zip')), null);
});
test('recusa link de fora do repositório e não busca sem repositório', async () => {
  assert.equal(
    await m.procurar('a/b', '1.0.1', resposta('v1.0.2', 'Prumo.dmg', 'https://mau.example/Prumo.dmg')),
    null,
  );
  assert.equal(await m.procurar('', '1.0.1', () => assert.fail('não devia buscar')), null);
});
