'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const ouvir = canal => fn => ipcRenderer.on(canal, (_e, dado) => fn(dado));
contextBridge.exposeInMainWorld('prumoApp', {
  aoMenu: ouvir('menu'),
  aoAtualizar: ouvir('atualizacao'),
  aoTelaCheia: ouvir('tela-cheia'),
  usarNova: () => ipcRenderer.send('usar-atualizacao'),
  medindo: sim => ipcRenderer.send('medindo', sim),
  ajustesMicrofone: () => ipcRenderer.send('ajustes-microfone'),
});
