# Changelog

Tudo o que mudou no Prumo desde que o medidor original, um arquivo HTML, virou app de Mac. As versões são publicadas automaticamente em [Releases](https://github.com/matheuscastro12-eng/prumo/releases).

## Próxima versão

### Novo

- **Clareza da fala (STI)** em Sala: nota de 0 a 1 para o lugar do microfone, com opção de contar o ruído da nave. Cálculo adaptado do pyrato e conferido contra ele, com diferença de até 0,005.
- **Nota da medição** em Resposta: diz se a leitura é confiável e, quando não é, a causa provável e o que fazer. Usa os critérios que já estavam no Roteiro.
- **Importar curvas** em texto do REW, do Smaart e do Open Sound Meter, com o nível ajustado à curva da tela e a diferença típica entre as duas.
- **Registro de nível** em Conexão: média em A e em C e máximo de cada minuto, com exportação em CSV. Fica só no Mac e guarda as últimas 24 horas de medição.
- **Efeito previsto do EQ** em Target: mostra quanto sobra acima do target antes e depois dos filtros.
- **Copiar filtros** no formato de texto do REW e do AutoEq.
- Etapa "Conferir a fala" no Roteiro.

### Visual

- O botão em destaque em Resposta acompanha o trabalho: primeiro Achar atraso, depois Guardar curva.
- Em janela pequena, os controles do Ao vivo e a barra de baixo cabem em uma linha.
- O gráfico de nível mostra "2 min", "1 min" e "agora" no lugar de segundos negativos.
- Títulos dos gráficos com mais respiro, Conexão e Roteiro centralizados, ações de arquivo agrupadas.

### Testado e deixado de fora

- Um ajuste fino do EQ inspirado no AutoEq. Em 173 casos simulados, piorou a sugestão do autor em 48 e melhorou mais de 10% em só 3. A sugestão original ficou.

## Atualização automática

- O app baixa a versão nova fora de medição e troca ao encerrar, ou na hora em "Reiniciar na versão".
- Antes de trocar, confere o SHA-256 informado pelo GitHub, a assinatura, a identidade e a versão. Se algo falhar, a versão atual continua e aparece um botão para baixar.

## .dmg menor

- O instalador caiu de 221 para 171 MB, com o mesmo app dentro.

## 1.0.1

Primeira versão publicada.

### App de Mac

- App próprio para chip Apple e Intel, do macOS 13 em diante, com ícone, menu em português e tela de instalação.
- Cada merge na `main` roda os testes, gera o `Prumo.dmg` e publica uma versão nova. Se um teste falha, nada é publicado.

### Som

- O motor de áudio (`src/dsp.js`) é o arquivo original, sem nenhuma alteração. Um teste acusa qualquer mudança nele e nas curvas target.

### Corrigido

- `Esc` logo depois de trocar a faixa do ruído não segurava: o som voltava sozinho. A varredura também tocava se o `Esc` viesse logo após o clique.
- O aviso de interface desconectada sumia sozinho.
- "Medir silêncio" ficava travado se a medição parasse no meio.
- Abrir uma sessão corrompida podia apagar parte da sessão atual.
- Não havia como remover a calibração do microfone nem o ajuste de dB SPL.

### Visual

- Identidade do autor mantida: berinjela, coral, fonte Archivo e o fio de prumo.
- Barras, medidores, faders, espaçamentos e estados refinados. Layout ajustado para a janela mínima.
