# Prumo

App de Mac para medir e alinhar som ao vivo, em português. Referências: Open Sound Meter, Smaart e REW.

## Instalar

**[Baixar o Prumo](https://github.com/matheuscastro12-eng/prumo/releases/latest/download/Prumo.dmg)**, abrir e arrastar para Aplicativos. Serve para Mac com chip Apple e Intel, do macOS 13 em diante.

Depois disso ele se atualiza sozinho: baixa a versão nova fora de medição e troca ao encerrar.

Enquanto o app não tiver certificado da Apple, o Mac bloqueia a primeira abertura. Tente abrir uma vez, vá em **Ajustes do Sistema > Privacidade e Segurança** e clique em **Abrir Mesmo Assim**. Depois permita o microfone.

## Usar

Sem interface de áudio, comece por **Treinar com simulação**, em Conexão. Para medir de verdade, há três modos:

- **Com cabo de referência**: microfone na entrada 1, saída 1 para a mesa, saída 2 de volta na entrada 2.
- **Ruído do Mac, sem cabo**: a referência fica dentro do app.
- **Só microfone**: não mede fase nem atraso.

O que dá para fazer:

- **Ao vivo**: espectro, espectrograma, nível e aviso de microfonia.
- **Target**: comparar com a curva desejada e receber filtros de EQ prontos para copiar.
- **Resposta**: magnitude, fase, coerência e uma nota que diz se a medição é confiável. Importa curvas do REW, do Smaart e do Open Sound Meter.
- **Alinhar**: atraso, ganho e polaridade do sub e da segunda linha.
- **Sala**: reverberação, reflexões e clareza da fala (STI).
- **Registro de nível**: média e máximo de cada minuto, exportados em CSV.

`Esc` corta o som na hora. O passo a passo do alinhamento está na página Roteiro.

## Desenvolver

Precisa de Node.js 24 ou mais novo, em um Mac.

```bash
npm ci
npm start        # abre o app
npm test         # motor de áudio e app de ponta a ponta
npm run dmg      # gera release/Prumo.dmg
```

| Pasta                                            | O que tem                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `src/dsp.js`                                     | Motor de áudio, igual ao original. Um teste acusa qualquer mudança                  |
| `src/app.js`, `ciclo.js`, `alvo.js`, `extras.js` | Aplicativo. Os três últimos entram dentro do `app.js` no build                      |
| `src/recursos.js`                                | Cálculos que não são do motor original: STI, nota da medição, importação e registro |
| `src/guide.html`                                 | Texto do Roteiro                                                                    |
| `app/`                                           | Casca do Mac: janela, menu, permissões e atualização automática                     |
| `build/`, `scripts/arte.cjs`                     | Ícone e fundo do .dmg (`npm run arte` redesenha)                                    |

O app usa Electron porque o motor do Safari, usado por alternativas mais leves, abre um canal só de entrada, e o cabo de referência precisa de dois.

`dist/Prumo.html`, gerado por `npm run build`, continua abrindo sozinho no Google Chrome.

## Publicar

Todo merge na `main` roda os testes, gera o `Prumo.dmg` e publica uma versão nova (`1.0.<número>`). Se um teste falha, nada é publicado. Quem já tem o app recebe a versão nova sozinho, desde que o repositório seja público. O app confere o SHA-256 informado pelo GitHub e a assinatura antes de trocar; se não puder se trocar, mostra um botão para baixar.

Para sair assinado e autenticado pela Apple, sem o bloqueio da primeira abertura, crie estes segredos no repositório (exige conta Apple Developer): `CSC_LINK` (certificado Developer ID em base64), `CSC_KEY_PASSWORD`, `APPLE_API_KEY_P8` (conteúdo do arquivo .p8), `APPLE_API_KEY_ID` e `APPLE_API_ISSUER`.

## Limite conhecido

A precisão foi testada com sinais simulados. Falta comparar com outro medidor em uso real. O app não serve para laudo.

## Histórico e créditos

O que mudou em cada versão está no [CHANGELOG.md](CHANGELOG.md). Os projetos de terceiros usados estão em [LICENCAS.md](LICENCAS.md).
