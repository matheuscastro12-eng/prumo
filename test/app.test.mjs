/* Abre o app de verdade com entrada de áudio falsa. PRUMO_APP aponta para um executável já empacotado. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright-core';

const raiz = path.resolve(import.meta.dirname, '..');
const pronto = process.env.PRUMO_APP;

async function abrir(t, { fake = true, executavel = pronto } = {}) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'prumo-teste-'));
  const app = await _electron.launch({
    executablePath: executavel || createRequire(import.meta.url)('electron'),
    args: [
      ...(pronto ? [] : [raiz]),
      `--user-data-dir=${dados}`,
      '--mute-audio',
      ...(fake ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : []),
    ],
  });
  const pg = await app.firstWindow();
  const erros = [];
  pg.on('pageerror', e => erros.push(e.message));
  pg.on('console', m => m.type() === 'error' && erros.push(m.text()));
  pg.setDefaultTimeout(10000);
  t.after(async () => {
    await app.close();
    fs.rmSync(dados, { recursive: true, force: true });
  });
  await pg.waitForSelector('#start');
  const texto = async s => (await pg.textContent(s)).trim();
  const aba = n => pg.click(`#tabs [data-t=${n}]`);
  const ate = (s, re) =>
    pg.waitForFunction(
      ([s, f]) => new RegExp(f).test(document.querySelector(s).textContent),
      [s, re.source],
      {
        timeout: 20000,
      },
    );
  return { app, pg, erros, texto, aba, ate };
}

test('app do começo ao fim', { concurrency: 3 }, async t => {
  await Promise.all([
    t.test('mede a simulação: atraso, coerência e EQ', async t => {
      const { pg, erros, texto, aba, ate } = await abrir(t);
      await pg.click('#demo');
      await ate('#demoTag', /Simulação/);
      await pg.waitForFunction(() => !document.getElementById('genBtn').disabled);
      await pg.click('#genBtn');
      await aba('tf');
      /* o app exige ~3 s de som e a busca usa até 5,5 s: espera a janela encher */
      await pg.waitForFunction(() => window.__prumo.S.live);
      await pg.waitForTimeout(6000);
      await pg.click('#find');
      assert.equal(await texto('#dMs'), '24,00');
      assert.match(await texto('#dInfo'), /8,23 m.*normal/);
      await pg.waitForFunction(() => {
        const l = window.__prumo.S.live;
        return l && l.coh.slice(200, 440).reduce((a, b) => a + b, 0) / 240 > 0.8;
      });
      await pg.click('#cap');
      await aba('alvo');
      await pg.selectOption('#eT', { index: 2 });
      await pg.click('#eGo');
      const eq = await pg.$$eval('.eqb', l => l.map(x => x.querySelector('b').textContent));
      assert.ok(
        eq.some(f => /^(2,[5-9]|3,[0-2])\d* kHz$/.test(f)),
        'devia cortar perto de 2,8 kHz: ' + eq,
      );
      assert.deepEqual(erros, []);
    }),

    t.test('Esc corta o som e ele não volta', async t => {
      const { pg, erros, texto, aba } = await abrir(t);
      await pg.click('#demo');
      await pg.waitForFunction(() => !document.getElementById('genBtn').disabled);
      await pg.click('#genBtn');
      await pg.waitForTimeout(1500);
      const esc = () => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      /* Esc no meio da troca de faixa */
      await pg.evaluate(f => {
        const b = document.getElementById('genBand');
        b.value = 'sub';
        b.onchange();
        new Function('return ' + f)()();
      }, esc.toString());
      await pg.waitForTimeout(900);
      assert.equal(await texto('#genBtn'), 'Ligar ruído rosa');
      assert.equal(await texto('#mRv'), 'sem sinal');
      /* Esc logo depois do clique, antes de a varredura começar */
      await aba('ir');
      await pg.evaluate(f => {
        document.getElementById('sw').click();
        new Function('return ' + f)()();
      }, esc.toString());
      await pg.waitForTimeout(900);
      assert.equal(await texto('#swInfo'), 'Varredura interrompida.');
      assert.equal(await texto('#mRv'), 'sem sinal');
      assert.equal(await pg.isEnabled('#sw'), true);
      assert.deepEqual(erros, []);
    }),

    t.test('entrada real: mede, avisa quando a interface cai e libera os botões', async t => {
      const { pg, erros, texto, aba, ate } = await abrir(t);
      await pg.evaluate(() => {
        const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async c => (window.__s = await g(c));
      });
      await pg.check('[name=modo][value=mic]', { force: true });
      await pg.click('#start');
      await ate('#vGo', /Parar/);
      await aba('live');
      await ate('.nv', /\d/);
      await aba('alvo');
      await pg.click('#quieto');
      assert.equal(await pg.isDisabled('#quieto'), true);
      await pg.evaluate(() => window.__s.getAudioTracks()[0].dispatchEvent(new Event('ended')));
      await ate('#vGo', /Medir/);
      assert.match(await texto('#status'), /interface foi desconectada/);
      assert.equal(await pg.isEnabled('#quieto'), true);
      assert.deepEqual(erros, []);
    }),

    t.test('clareza da fala, curva importada e registro de nível', async t => {
      const { pg, erros, texto, aba, ate } = await abrir(t);
      await pg.click('#demo');
      await pg.waitForFunction(() => !document.getElementById('genBtn').disabled);
      await aba('ir');
      await pg.click('#sw');
      await pg.waitForFunction(() => !document.getElementById('fala').hidden, null, { timeout: 20000 });
      const sti = async () => parseFloat((await texto('#falaN')).replace(',', '.'));
      const so = await sti();
      assert.ok(so > 0.6 && so < 1, 'STI da sala simulada: ' + so);
      await pg.selectOption('#falaRuido', '5');
      assert.ok((await sti()) < so - 0.1, 'ruído precisa baixar a clareza');

      await aba('tf');
      const f = Array.from({ length: 200 }, (_, i) => 20 * 2 ** (i / 20));
      const arquivo = txt => ({ name: 'caixa rew.txt', mimeType: 'text/plain', buffer: Buffer.from(txt) });
      await pg.setInputFiles('#impF', arquivo('* Freq SPL Phase\n' + f.map(v => `${v} 80 10`).join('\n')));
      await ate('#status', /Curva importada/);
      assert.equal(await pg.inputValue('#traces input[type=text]'), 'caixa rew');
      assert.equal(await pg.locator('#aA option').count(), 1, 'curva importada não entra em Alinhar');
      await pg.setInputFiles('#impF', arquivo('nada aqui'));
      await ate('#status', /Não reconheci este arquivo/);

      /* a simulação não entra no registro; a entrada real entra, uma linha por minuto */
      await pg.evaluate(() => {
        const real = Date.now;
        window.__salto = 0;
        Date.now = () => real() + window.__salto;
        window.__salto = 60000;
      });
      await pg.waitForTimeout(600);
      assert.ok(await pg.isDisabled('#regCsv'));
      await aba('con');
      await pg.click('#halt');
      await pg.click('#start');
      await pg.waitForFunction(() => !document.getElementById('genBtn').disabled);
      await pg.waitForTimeout(800);
      await pg.evaluate(() => (window.__salto = 120000));
      await ate('#regInfo', /^1 min guardados/);
      assert.ok(await pg.isEnabled('#regCsv'));
      assert.deepEqual(erros, []);
    }),

    t.test('cabe na menor janela, e o menu do Mac troca de página', async t => {
      const { app, pg, texto } = await abrir(t);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 680));
      await pg.waitForFunction(() => innerWidth <= 1080);
      const visivel = await pg.evaluate(() => {
        const b = document.getElementById('start').getBoundingClientRect();
        return b.bottom <= document.querySelector('.deck').getBoundingClientRect().top;
      });
      assert.ok(visivel, 'Iniciar medição precisa aparecer sem rolar');
      for (const [n, nome] of [
        ['Target', 'Target'],
        ['Sala', 'Sala'],
        ['Roteiro', 'Roteiro'],
      ]) {
        await app.evaluate(({ Menu }, n) => {
          const m = Menu.getApplicationMenu().items.find(i => i.label === 'Página');
          m.submenu.items.find(i => i.label === n).click();
        }, n);
        await pg.waitForFunction(n => document.getElementById('pagina').textContent === n, nome);
        assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), nome);
      }
      assert.equal(await texto('#pagina'), 'Roteiro');
    }),
  ]);
});

/* Só o app empacotado, ligado a um repositório, sabe se atualizar. O GitHub é simulado; o resto é real. */
const dmg = path.join(raiz, 'release', 'Prumo.dmg');
const semPacote = !pronto || !process.env.GITHUB_REPOSITORY || !fs.existsSync(dmg);
test('atualiza sozinho, e nunca durante a medição', { skip: semPacote }, async t => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'prumo-atualiza-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const instalado = path.join(pasta, 'Prumo.app');
  execFileSync('ditto', [path.resolve(pronto, '..', '..', '..'), instalado]);
  const executavel = path.join(instalado, 'Contents', 'MacOS', 'Prumo');
  const antes = fs.statSync(instalado).ino;
  const sha = createHash('sha256').update(fs.readFileSync(dmg)).digest('hex');

  const { app, pg } = await abrir(t, { executavel });
  await app.evaluate(
    ({ app }, { dmg, sha, repo }) => {
      const versao = app.getVersion();
      app.getVersion = () => '0.0.1';
      const { createReadStream } = process.getBuiltinModule('fs');
      const { Readable } = process.getBuiltinModule('stream');
      const url = `https://github.com/${repo}/releases/download/v${versao}/Prumo.dmg`;
      globalThis.fetch = async u =>
        String(u).includes('api.github.com')
          ? Response.json({
              tag_name: 'v' + versao,
              assets: [{ name: 'Prumo.dmg', browser_download_url: url, digest: 'sha256:' + sha }],
            })
          : new Response(Readable.toWeb(createReadStream(dmg)));
    },
    { dmg, sha, repo: process.env.GITHUB_REPOSITORY },
  );
  await pg.click('#demo');
  await pg.waitForTimeout(7000);
  assert.deepEqual(fs.readdirSync(pasta), ['Prumo.app'], 'não baixa durante a medição');

  await pg.click('#tabs [data-t=con]');
  await pg.click('#halt');
  await pg.waitForFunction(
    () => /^Reiniciar na versão/.test(document.getElementById('nova').textContent),
    null,
    {
      timeout: 90000,
    },
  );
  assert.equal(fs.statSync(instalado).ino, antes, 'só troca ao encerrar');
  await app.close();
  assert.notEqual(fs.statSync(instalado).ino, antes, 'trocou o app');
  execFileSync('codesign', ['--verify', '--deep', '--strict', instalado]);

  await abrir(t, { executavel });
  assert.deepEqual(fs.readdirSync(pasta), ['Prumo.app'], 'limpou a versão antiga');
});
