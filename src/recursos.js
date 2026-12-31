/* Cálculos que não vieram do motor original. Sem interface; roda no navegador e no Node (testes).
   STI adaptado de pyrato (MIT). Créditos e licença em LICENCAS.md. */
(function (root) {
  'use strict';
  const D = root.DSP;
  const { GRID: G, fft } = D;
  const TAU = Math.PI * 2;
  const db10 = p => 10 * Math.log10(Math.max(p, 1e-30));
  const limita = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- clareza da fala (STI, método indireto da IEC 60268-16:2020) ---------- */
  const OITAVAS = [125, 250, 500, 1000, 2000, 4000, 8000];
  const MODULACOES = [0.63, 0.8, 1, 1.25, 1.6, 2, 2.5, 3.15, 4, 5, 6.3, 8, 10, 12.5];
  const ALFA = [0.085, 0.127, 0.23, 0.233, 0.309, 0.224, 0.173];
  const BETA = [0.085, 0.078, 0.065, 0.011, 0.047, 0.095];

  /* energia da oitava em passos de 1 ms, a partir da chegada, já sem o ruído de fundo da gravação */
  function energiaPorOitava(t, fs, atraso) {
    const pre = Math.round(0.02 * fs);
    const len = Math.min(Math.round(4 * fs), Math.floor(t.n * 0.45));
    let n = 1;
    while (n < len + pre) n <<= 1;
    const R = new Float64Array(n);
    const I = new Float64Array(n);
    const d0 = Math.round(atraso);
    for (let i = 0; i < len + pre; i++) R[i] = t.re[(d0 - pre + i + t.n) % t.n];
    fft(R, I);
    const passo = Math.round(fs / 1000);
    return OITAVAS.map(fc => {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let k = 1; k < n / 2; k++) {
        const f = (k * fs) / n;
        const g = 2 / Math.sqrt(1 + Math.pow((f * f - fc * fc) / (f * fc * Math.SQRT1_2), 14));
        re[k] = R[k] * g;
        im[k] = I[k] * g;
      }
      fft(re, im, true);
      const e = new Float64Array(Math.floor((len + pre) / passo));
      for (let i = 0; i < e.length; i++) for (let j = 0; j < passo; j++) e[i] += re[i * passo + j] ** 2;
      const cauda = Math.floor(e.length * 0.9);
      let ruido = 0;
      for (let i = cauda; i < e.length; i++) ruido += e[i];
      ruido /= e.length - cauda;
      let pico = 0;
      let fim = e.length;
      for (let i = 0; i + 20 <= e.length; i += 20) {
        let s = 0;
        for (let j = 0; j < 20; j++) s += e[i + j];
        s /= 20;
        pico = Math.max(pico, s);
        if (i > pre / passo && s < ruido * 4) {
          fim = i;
          break;
        }
      }
      return { e: e.slice(0, fim).map(v => v - ruido), folga: db10(pico) - db10(ruido) };
    });
  }
  const modulacao = (e, fm) => {
    let r = 0;
    let q = 0;
    let s = 0;
    for (let i = 0; i < e.length; i++) {
      const a = (TAU * fm * i) / 1000;
      r += e[i] * Math.cos(a);
      q += e[i] * Math.sin(a);
      s += e[i];
    }
    return s > 0 ? Math.hypot(r, q) / s : 0;
  };
  function stiDeMtf(mtf) {
    const mti = mtf.map(
      l =>
        l.reduce((s, m) => s + (limita(db10(m / Math.max(1 - m, 1e-12)), -15, 15) + 15) / 30, 0) / l.length,
    );
    let s = 0;
    mti.forEach((v, k) => (s += ALFA[k] * v - (k < 6 ? BETA[k] * Math.sqrt(v * mti[k + 1]) : 0)));
    return Math.min(1, s);
  }
  /* acimaDoRuido: quantos dB a fala fica acima do ruído da nave; Infinity mede só a acústica */
  function clareza(t, fs, atraso, acimaDoRuido = Infinity) {
    const bandas = energiaPorOitava(t, fs, atraso);
    if (bandas.some(b => b.folga < 20 || b.e.length < 40)) return { sti: null };
    const k = 1 / (1 + Math.pow(10, -acimaDoRuido / 10));
    const mtf = bandas.map(b => MODULACOES.map(f => limita(modulacao(b.e, f) * k, 0, 1)));
    return { sti: stiDeMtf(mtf), mtf };
  }
  const notaClareza = s =>
    s >= 0.75 ? 'Excelente' : s >= 0.6 ? 'Boa' : s >= 0.45 ? 'Razoável' : s >= 0.3 ? 'Ruim' : 'Péssima';

  /* ---------- efeito previsto do EQ ---------- */
  /* Erro médio, em dB, até o target. Falta de som não conta: corte nenhum resolve. */
  function erroEQ(tr, o, nivel, bandas) {
    const sm = D.smoothDb(tr.mag, 6);
    let s = 0;
    let n = 0;
    for (let g = 0; g < G.length; g += 2) {
      if (G[g] < o.f1 || G[g] > o.f2 || !(tr.coh[g] > 0.5) || !isFinite(sm[g])) continue;
      const base = sm[g] - nivel - o.fn(G[g]);
      const eq = bandas.reduce((a, b) => a + D.peakGain(G[g], b.f, b.gain, b.q, 48000), 0);
      /* falta de som não se corrige com corte: ali só conta o estrago que o filtro fizer */
      const e = base > 0 ? base + eq : eq;
      s += (base > 0 ? 1 : 0.6) * e * e;
      n++;
    }
    return n ? Math.sqrt(s / n) : 0;
  }
  /* formato de texto usado por REW, AutoEq e Equalizer APO */
  const textoEQ = bandas =>
    bandas
      .map(
        (b, i) =>
          `Filter ${i + 1}: ON PK Fc ${Math.round(b.f)} Hz Gain ${b.gain.toFixed(1)} dB Q ${b.q.toFixed(2)}`,
      )
      .join('\n');

  /* ---------- curvas de outros programas ---------- */
  /* Texto com frequência, dB e, se houver, fase e coerência: REW, Smaart, Open Sound Meter, CSV do Prumo. */
  function numeros(linha) {
    let l = linha.trim().replace(/"/g, '');
    if (!/^[\d.]/.test(l)) return null;
    let p = l.split(/[\s;]+/).filter(Boolean);
    if (p.length < 2) p = l.split(',');
    else p = p.map(x => x.replace(/,$/, '').replace(',', '.'));
    const v = p.map(x => (x.trim() === '' ? NaN : Number(x)));
    return v[0] > 0 && isFinite(v[1]) && Math.abs(v[1]) < 250 ? v : null;
  }
  function lerCurva(txt) {
    const linhas = txt.split(/\r?\n/);
    const m = new Map();
    for (const l of linhas) {
      const v = numeros(l);
      if (v) m.set(v[0], v);
    }
    const p = [...m.values()].sort((a, b) => a[0] - b[0]);
    if (p.length < 10 || p[p.length - 1][0] < p[0][0] * 4) return null;
    const temFase = p.every(v => isFinite(v[2]) && Math.abs(v[2]) <= 36000) && p.some(v => v[2] !== 0);
    const cru = p.map(v => v[3]);
    const temCoh = cru.every(v => isFinite(v) && v >= 0 && v <= 100);
    const escala = temCoh && cru.some(v => v > 1.001) ? 100 : 1;
    const n = G.length;
    const o = { mag: new Float32Array(n).fill(NaN), ph: new Float32Array(n), coh: new Float32Array(n) };
    const borda = Math.pow(2, 1 / 24);
    for (let g = 0, i = 0; g < n; g++) {
      const f = G[g];
      if (f < p[0][0] / borda || f > p[p.length - 1][0] * borda) continue;
      while (i < p.length - 2 && p[i + 1][0] < f) i++;
      const [a, b] = [p[i], p[i + 1]];
      const x = limita(Math.log(f / a[0]) / Math.log(b[0] / a[0]), 0, 1);
      o.mag[g] = a[1] + x * (b[1] - a[1]);
      if (temFase) {
        const giro = b[2] - a[2] - 360 * Math.round((b[2] - a[2]) / 360);
        const gr = a[2] + x * giro;
        o.ph[g] = ((gr - 360 * Math.round(gr / 360)) * Math.PI) / 180;
      }
      o.coh[g] = temCoh ? (a[3] + x * (b[3] - a[3])) / escala : 1;
    }
    return { ...o, delay: 0, noPhase: !temFase };
  }
  /* diferença típica entre duas curvas, sem contar o nível: mediana dos desvios entre 100 Hz e 10 kHz */
  function comparar(a, b) {
    const v = [];
    for (let g = 0; g < G.length; g++)
      if (G[g] >= 100 && G[g] <= 10000 && a.coh[g] > 0.5 && b.coh[g] > 0.5) {
        const d = a.mag[g] - b.mag[g];
        if (isFinite(d)) v.push(d);
      }
    if (v.length < 48) return null;
    const meio = l => l.sort((x, y) => x - y)[l.length >> 1];
    const nivel = meio([...v]);
    return { nivel, desvio: meio(v.map(d => Math.abs(d - nivel))) };
  }

  /* ---------- nota da medição ---------- */
  /* Mesmos critérios da tabela do Roteiro, lidos da coerência entre 100 Hz e 10 kHz. */
  function notaMedicao(t) {
    const media = (a, b) => {
      let s = 0;
      let n = 0;
      for (let g = 0; g < G.length; g++)
        if (G[g] >= a && G[g] <= b) {
          s += t.coh[g];
          n++;
        }
      return s / n;
    };
    let bons = 0;
    let n = 0;
    let buracos = 0;
    for (let g = 0; g < G.length; g++) {
      if (G[g] < 100 || G[g] > 10000) continue;
      n++;
      if (t.coh[g] >= 0.9) bons++;
      if (t.coh[g] < 0.6) buracos++;
    }
    const geral = media(100, 10000);
    const pct = Math.round((bons / n) * 100);
    if (bons / n >= 0.9) return { nivel: 'boa', titulo: 'Confiável', pct, texto: 'Pode seguir.' };
    if (media(4000, 10000) < media(300, 2000) - 0.15)
      return {
        nivel: 'ruim',
        titulo: 'Atraso errado',
        pct,
        texto: 'A coerência cai no agudo. Clique em Achar atraso.',
      };
    if (geral < 0.6)
      return {
        nivel: 'ruim',
        titulo: 'Não confie ainda',
        pct,
        texto: 'Pouco sinal, ruído ambiente ou referência trocada. Confira os medidores.',
      };
    if (buracos)
      return {
        nivel: 'media',
        titulo: 'Usável, com buracos',
        pct,
        texto: 'Reflexão ou duas fontes ligadas. Mude o microfone 30 cm e compare.',
      };
    return {
      nivel: 'media',
      titulo: 'Usável',
      pct,
      texto: 'Suba um pouco o nível ou aumente a média para firmar a leitura.',
    };
  }

  /* ---------- registro de nível ---------- */
  /* Uma linha por minuto. Trabalha com energia, para a média do período sair certa. */
  class Registro {
    constructor(linhas = []) {
      this.linhas = linhas;
      this.zera();
    }
    zera() {
      this.a = this.c = this.n = this.pico = 0;
      this.minuto = null;
    }
    /* A e C em energia (não em dB); devolve true quando fecha um minuto */
    soma(agora, A, C, off) {
      const m = Math.floor(agora / 60000);
      let fechou = false;
      if (this.minuto !== null && m !== this.minuto) fechou = this.fecha();
      this.minuto = m;
      this.off = off;
      this.a += A;
      this.c += C;
      this.n++;
      this.pico = Math.max(this.pico, A);
      return fechou;
    }
    fecha() {
      const ok = this.n > 0 && this.a > 0;
      if (ok) {
        const d = v => +(db10(v) + 3.0103 + (this.off ?? 0)).toFixed(1);
        this.linhas.push([
          this.minuto * 60000,
          d(this.a / this.n),
          d(this.c / this.n),
          d(this.pico),
          this.off === null ? 0 : 1,
        ]);
        if (this.linhas.length > 1440) this.linhas.shift();
      }
      this.zera();
      return ok;
    }
    csv() {
      const n = v => v.toFixed(1).replace('.', ',');
      const h = t => new Date(t).toLocaleString('sv-SE').slice(0, 16);
      return [
        'Hora;Média em A;Média em C;Máximo em A;Unidade',
        ...this.linhas.map(l => [h(l[0]), n(l[1]), n(l[2]), n(l[3]), l[4] ? 'dB SPL' : 'dBFS'].join(';')),
      ].join('\n');
    }
  }

  root.PRUMO = {
    clareza,
    stiDeMtf,
    notaClareza,
    erroEQ,
    textoEQ,
    lerCurva,
    comparar,
    notaMedicao,
    Registro,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
