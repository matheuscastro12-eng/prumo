'use strict';
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
  systemPreferences,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { procurar } = require('./atualizacao.cjs');
const instalador = require('./instalador.cjs');

const ORIGEM = 'prumo://app';
const PAGINA = path.join(__dirname, '..', 'dist', 'Prumo.html');
const repo = require('../package.json').repositorioGitHub || '';

/* Esquema próprio: dá contexto seguro (microfone, AudioWorklet) e uma origem fixa para os dados salvos. */
protocol.registerSchemesAsPrivileged([
  { scheme: 'prumo', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
/* Quem mede olha para a mesa com o Prumo atrás de outra janela: a análise não pode parar. */
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
/* O ruído só sai depois de um clique; a trava de autoplay só atrapalharia a medição automática. */
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let win = null;

/* ---------- janela ---------- */
const arquivoJanela = () => path.join(app.getPath('userData'), 'janela.json');
function lerJanela() {
  try {
    const { width, height } = JSON.parse(fs.readFileSync(arquivoJanela(), 'utf8'));
    if (width >= 1080 && height >= 680) return { width, height };
  } catch {
    /* primeira abertura */
  }
  return { width: 1440, height: 900 };
}
function criarJanela() {
  win = new BrowserWindow({
    ...lerJanela(),
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: 'Prumo',
    backgroundColor: '#241219',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try {
      const { width, height } = win.getNormalBounds();
      fs.writeFileSync(arquivoJanela(), JSON.stringify({ width, height }));
    } catch {
      /* sem tamanho salvo, abre no padrão */
    }
  });
  win.on('closed', () => (win = null));
  win.on('enter-full-screen', () => enviar('tela-cheia', true));
  win.on('leave-full-screen', () => enviar('tela-cheia', false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGEM + '/')) e.preventDefault();
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || !win) return;
    dialog.showErrorBox('O Prumo parou', 'A janela vai abrir de novo. As curvas guardadas continuam salvas.');
    win.reload();
  });
  win.loadURL(ORIGEM + '/');
}
const enviar = (canal, dado) => win?.webContents.send(canal, dado);

/* ---------- permissões ---------- */
const PERMITIDAS = new Set(['media', 'speaker-selection', 'fullscreen', 'screen-wake-lock']);
const nossa = url => String(url || '').startsWith(ORIGEM);
async function microfoneLiberado() {
  if (process.platform !== 'darwin' || app.commandLine.hasSwitch('use-fake-device-for-media-stream'))
    return true;
  const s = systemPreferences.getMediaAccessStatus('microphone');
  return (
    s === 'granted' || (s === 'not-determined' && (await systemPreferences.askForMediaAccess('microphone')))
  );
}
function permissoes() {
  const s = session.defaultSession;
  s.setPermissionCheckHandler((_wc, p, origem) => nossa(origem) && PERMITIDAS.has(p));
  s.setPermissionRequestHandler(async (_wc, p, responder, d) => {
    if (!nossa(d.requestingUrl) || !PERMITIDAS.has(p) || d.mediaTypes?.includes('video'))
      return responder(false);
    responder(p !== 'media' || (await microfoneLiberado()));
  });
}

/* ---------- atualização ---------- */
const NOSSO_APP = instalador.pastaDoApp(app.getPath('exe'));
const pastaNova = () => path.join(app.getPath('userData'), 'atualizacao');
const arquivoFalha = () => path.join(app.getPath('userData'), 'atualizacao-falhou.txt');
let nova = null;
let pronta = null;
let preparando = false;
let medindo = false;
const jaFalhou = versao => {
  try {
    return fs.readFileSync(arquivoFalha(), 'utf8') === versao;
  } catch {
    return false;
  }
};
const avisarNova = () => nova && enviar('atualizacao', { versao: nova.versao, pronta: !!pronta });

/* Baixa sozinho, fora de medição. Se não der para trocar o app, sobra o botão de baixar à mão. */
async function prepararNova() {
  if (!nova || pronta || preparando || medindo) return;
  if (!app.isPackaged || !nova.sha256 || jaFalhou(nova.versao) || !instalador.podeTrocar(NOSSO_APP))
    return avisarNova();
  preparando = true;
  const alvo = nova;
  try {
    pronta = await instalador.preparar(alvo, NOSSO_APP, pastaNova());
    nova = alvo;
  } catch (e) {
    console.error('atualização:', e.message);
  }
  preparando = false;
  avisarNova();
}
async function verAtualizacao(avisar) {
  if (pronta || preparando) {
    if (avisar)
      dialog.showMessageBox(win, {
        message: pronta ? `A versão ${nova.versao} está pronta` : 'Baixando a versão nova',
        detail: pronta
          ? 'Ela entra quando você encerrar o Prumo.'
          : 'Pode continuar usando. O Prumo avisa quando terminar.',
      });
    return;
  }
  try {
    nova = await procurar(repo, app.getVersion());
    if (nova) {
      if (avisar)
        dialog.showMessageBox(win, {
          message: `Há uma versão nova: ${nova.versao}`,
          detail: medindo ? 'O download começa quando a medição parar.' : 'O download já começou.',
        });
      return prepararNova();
    }
    if (avisar)
      dialog.showMessageBox(win, {
        message: 'O Prumo está atualizado',
        detail: `Versão ${app.getVersion()}`,
      });
  } catch {
    if (avisar)
      dialog.showMessageBox(win, {
        message: 'Não consegui procurar atualizações',
        detail: 'Confira a internet e tente de novo. A medição funciona sem internet.',
      });
  }
}
function instalarAoSair() {
  if (!pronta) return;
  try {
    instalador.trocar(NOSSO_APP, pronta);
  } catch (e) {
    console.error('atualização:', e.message);
    fs.writeFileSync(arquivoFalha(), nova.versao);
  }
  pronta = null;
}

/* ---------- menu ---------- */
function menu() {
  const pagina = (label, id, n) => ({
    label,
    accelerator: `Cmd+${n}`,
    click: () => enviar('menu', 'ir:' + id),
  });
  const acao = (label, id, accelerator) => ({ label, accelerator, click: () => enviar('menu', id) });
  const separador = { type: 'separator' };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Prumo',
        submenu: [
          { label: 'Sobre o Prumo', role: 'about' },
          ...(repo ? [{ label: 'Procurar atualizações…', click: () => verAtualizacao(true) }] : []),
          separador,
          { label: 'Ocultar Prumo', role: 'hide' },
          { label: 'Ocultar outros', role: 'hideOthers' },
          { label: 'Mostrar tudo', role: 'unhide' },
          separador,
          { label: 'Encerrar Prumo', role: 'quit' },
        ],
      },
      {
        label: 'Arquivo',
        submenu: [
          acao('Abrir sessão…', 'load', 'Cmd+O'),
          acao('Salvar sessão…', 'save', 'Cmd+S'),
          separador,
          acao('Exportar curvas em CSV…', 'csv', 'Cmd+E'),
        ],
      },
      {
        label: 'Editar',
        submenu: [
          { label: 'Desfazer', role: 'undo' },
          { label: 'Refazer', role: 'redo' },
          separador,
          { label: 'Recortar', role: 'cut' },
          { label: 'Copiar', role: 'copy' },
          { label: 'Colar', role: 'paste' },
          { label: 'Selecionar tudo', role: 'selectAll' },
        ],
      },
      {
        label: 'Medição',
        submenu: [
          acao('Ligar ou parar ruído', 'genBtn', 'Cmd+R'),
          acao('Cortar o som (Esc)', 'corta'),
          separador,
          acao('Achar atraso', 'find', 'Cmd+D'),
          acao('Guardar curva', 'cap', 'Cmd+G'),
        ],
      },
      {
        label: 'Página',
        submenu: [
          pagina('Conexão', 'con', 1),
          pagina('Ao vivo', 'live', 2),
          pagina('Target', 'alvo', 3),
          pagina('Resposta', 'tf', 4),
          pagina('Alinhar', 'al', 5),
          pagina('Sala', 'ir', 6),
          pagina('Roteiro', 'gd', 7),
          separador,
          { label: 'Tela cheia', role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Janela',
        submenu: [
          { label: 'Minimizar', role: 'minimize' },
          { label: 'Zoom', role: 'zoom' },
        ],
      },
    ]),
  );
}

/* ---------- início ---------- */
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', instalarAoSair);
  ipcMain.on('usar-atualizacao', () => {
    if (!nova) return;
    if (!pronta) return shell.openExternal(nova.url);
    app.relaunch();
    app.quit();
  });
  ipcMain.on('medindo', (_e, sim) => {
    medindo = !!sim;
    /* trocar de entrada para e recomeça em seguida: espera para ver se parou mesmo */
    if (!medindo) setTimeout(prepararNova, 5000);
  });
  ipcMain.on('ajustes-microfone', () =>
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'),
  );
  app.whenReady().then(() => {
    protocol.handle('prumo', req =>
      new URL(req.url).pathname === '/'
        ? new Response(fs.readFileSync(PAGINA), { headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response('', { status: 404 }),
    );
    app.setAboutPanelOptions({ applicationName: 'Prumo', copyright: 'Medição e alinhamento de som ao vivo' });
    permissoes();
    menu();
    criarJanela();
    if (app.isPackaged && instalador.podeTrocar(NOSSO_APP))
      try {
        instalador.limpar(NOSSO_APP);
      } catch {
        /* fica para a próxima abertura */
      }
    win.webContents.once('did-finish-load', () => setTimeout(() => verAtualizacao(false), 4000));
    setInterval(() => verAtualizacao(false), 6 * 3600e3);
  });
}
