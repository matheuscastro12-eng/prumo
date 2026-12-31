'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const ouvir = canal => fn => ipcRenderer.on(canal, (_e, dado) => fn(dado));
contextBridge.exposeInMainWorld('prumoApp', {
  aoMenu: ouvir('menu'),
  aoAtualizar: ouvir('atualizacao'),
  aoTelaCheia: ouvir('tela-cheia'),
  baixar: () => ipcRenderer.send('baixar-atualizacao'),
  ajustesMicrofone: () => ipcRenderer.send('ajustes-microfone'),
});
