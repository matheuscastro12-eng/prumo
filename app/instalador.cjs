'use strict';
/* Baixa a versão nova, confere e deixa pronta ao lado do app. A troca acontece ao encerrar, com duas
   renomeações: se algo falhar, o app atual continua no lugar. */
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const path = require('node:path');
const { promisify } = require('node:util');
/* o fs do Electron trata app.asar como pasta; aqui ele é só um arquivo a mover */
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const executar = promisify(execFile);

const ID = 'com.preceptorstudio.prumo';
const LIMITE = 600e6;
const pastaDoApp = executavel => path.resolve(executavel, '..', '..', '..');
const vizinho = (app, nome) => path.join(path.dirname(app), nome);

/* Aberto de dentro do .dmg, ou isolado pelo Mac em pasta temporária, não há o que trocar. */
function podeTrocar(app) {
  if (!app.endsWith('.app') || app.startsWith('/Volumes/') || app.includes('/AppTranslocation/'))
    return false;
  try {
    fs.accessSync(path.dirname(app), fs.constants.W_OK);
    fs.accessSync(app, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function baixar(nova, destino, buscar = fetch) {
  const r = await buscar(nova.url, { signal: AbortSignal.timeout(30 * 60e3) });
  if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
  const soma = createHash('sha256');
  const saida = fs.createWriteStream(destino);
  let total = 0;
  try {
    for await (const pedaco of r.body) {
      total += pedaco.length;
      if (total > LIMITE) throw new Error('arquivo grande demais');
      soma.update(pedaco);
      if (!saida.write(pedaco)) await once(saida, 'drain');
    }
  } finally {
    saida.end();
    await once(saida, 'close');
  }
  if (soma.digest('hex') !== nova.sha256) throw new Error('o arquivo baixado não confere');
}

const equipe = async app => {
  const { stderr } = await executar('codesign', ['-dv', app]);
  return /^TeamIdentifier=(\w+)$/m.exec(stderr)?.[1] || '';
};
const info = async (app, chave) =>
  (
    await executar('plutil', ['-extract', chave, 'raw', path.join(app, 'Contents', 'Info.plist')])
  ).stdout.trim();

async function conferir(nova, versao, atual) {
  await executar('codesign', ['--verify', '--deep', '--strict', nova]);
  if ((await info(nova, 'CFBundleIdentifier')) !== ID) throw new Error('não é o Prumo');
  if ((await info(nova, 'CFBundleShortVersionString')) !== versao) throw new Error('versão inesperada');
  /* depois que houver certificado da Apple, só entra versão da mesma equipe */
  const nossa = await equipe(atual);
  if (nossa && nossa !== (await equipe(nova))) throw new Error('assinatura de outra equipe');
}

async function preparar(nova, app, pasta, buscar = fetch) {
  const dmg = path.join(pasta, 'Prumo.dmg');
  const volume = path.join(pasta, 'volume');
  const pronta = vizinho(app, '.Prumo-nova.app');
  fs.rmSync(pasta, { recursive: true, force: true });
  fs.rmSync(pronta, { recursive: true, force: true });
  fs.mkdirSync(volume, { recursive: true });
  try {
    await baixar(nova, dmg, buscar);
    await executar('hdiutil', [
      'attach',
      dmg,
      '-nobrowse',
      '-readonly',
      '-noautoopen',
      '-mountpoint',
      volume,
    ]);
    try {
      await executar('ditto', [path.join(volume, 'Prumo.app'), pronta]);
    } finally {
      await executar('hdiutil', ['detach', volume, '-force']).catch(() => {});
    }
    await conferir(pronta, nova.versao, app);
    return pronta;
  } catch (e) {
    fs.rmSync(pronta, { recursive: true, force: true });
    throw e;
  } finally {
    fs.rmSync(dmg, { force: true });
  }
}

function trocar(app, pronta) {
  const antiga = vizinho(app, '.Prumo-antiga.app');
  fs.rmSync(antiga, { recursive: true, force: true });
  fs.renameSync(app, antiga);
  try {
    fs.renameSync(pronta, app);
  } catch (e) {
    fs.renameSync(antiga, app);
    throw e;
  }
}
/* sobras da última troca, ou de um download interrompido */
function limpar(app) {
  for (const n of ['.Prumo-antiga.app', '.Prumo-nova.app'])
    fs.rmSync(vizinho(app, n), { recursive: true, force: true });
}

module.exports = { pastaDoApp, podeTrocar, baixar, preparar, trocar, limpar };
