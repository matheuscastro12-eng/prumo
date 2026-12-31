import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/dsp.js';
import '../src/recursos.js';
const { DSP: D, PRUMO: P } = globalThis;
const fs = 48000;
const G = D.GRID;
const perto = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} longe de ${b}`);
const plana = (coh = () => 1) => ({
  mag: new Float32Array(G.length),
  ph: new Float32Array(G.length),
  coh: Float32Array.from(G, coh),
});

/* Valores calculados com pyrato 1.1.0 sobre os mesmos impulsos */
test('clareza da fala igual à do pyrato', () => {
  let s = 7;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5;
  for (const [rt, so, com15, com5] of [
    [0.6, 0.736, 0.7, 0.553],
    [1.2, 0.58, 0.56, 0.466],
    [2.5, 0.412, 0.403, 0.344],
  ]) {
    const n = 1 << 18;
    const sw = D.sweep(fs, n, 20, 20000);
    const M = 1 << 19;
    const [h, hi, re, im] = [0, 0, 0, 0].map(() => new Float64Array(M));
    h[400] = 1;
    for (let i = 1; i < 3.2 * fs; i++) h[400 + i] = 0.05 * rnd() * 2 * 10 ** ((-3 * i) / fs / rt);
    re.set(sw);
    D.fft(re, im);
    D.fft(h, hi);
    for (let k = 0; k < M; k++) {
      const a = re[k] * h[k] - im[k] * hi[k];
      im[k] = re[k] * hi[k] + im[k] * h[k];
      re[k] = a;
    }
    D.fft(re, im, true);
    const N = n + Math.round(3.2 * fs);
    const ref = new Float32Array(N);
    ref.set(sw);
    const t = D.deconvolve(
      Float32Array.from(re.subarray(0, N), v => v + rnd() * 2e-5),
      ref,
      fs,
      20,
      20000,
    );
    const d = D.peakOf(t, fs, 0.02).delay;
    perto(P.clareza(t, fs, d).sti, so, 0.01);
    perto(P.clareza(t, fs, d, 15).sti, com15, 0.01);
    perto(P.clareza(t, fs, d, 5).sti, com5, 0.01);
  }
});
test('clareza: extremos e faixas', () => {
  const mtf = v => Array.from({ length: 7 }, () => new Array(14).fill(v));
  perto(P.stiDeMtf(mtf(1)), 1, 0.001);
  perto(P.stiDeMtf(mtf(0)), 0, 0.001);
  perto(P.stiDeMtf(mtf(0.5)), 0.5, 0.001);
  assert.deepEqual([0.2, 0.4, 0.5, 0.7, 0.8].map(P.notaClareza), [
    'Péssima',
    'Ruim',
    'Razoável',
    'Boa',
    'Excelente',
  ]);
});
test('lê curvas do REW, em CSV e com vírgula decimal', () => {
  const f = Array.from({ length: 60 }, (_, i) => 20 * 2 ** (i / 6));
  const mag = v => 70 + 3 * Math.log2(v / 1000);
  const rew =
    '* Freq(Hz) SPL(dB) Phase(degrees)\n' +
    f.map(v => `${v.toFixed(3)} ${mag(v).toFixed(3)} 45.0`).join('\n');
  const virg = f.map(v => `${v.toFixed(3)}\t${mag(v).toFixed(3)}`.replace(/\./g, ',')).join('\r\n');
  const csv = 'Hz,"A dB","A graus","A coerencia"\n' + f.map(v => `${v},${mag(v)},45,0.8`).join('\n');
  const g = G.findIndex(v => v >= 1000);
  for (const t of [rew, virg, csv]) perto(P.lerCurva(t).mag[g], mag(G[g]), 0.02);
  perto(P.lerCurva(rew).ph[g], Math.PI / 4, 0.001);
  assert.equal(P.lerCurva(virg).noPhase, true);
  perto(P.lerCurva(csv).coh[g], 0.8, 0.001);
});
test('curva importada não inventa dados fora da faixa, nem na virada da fase', () => {
  const f = Array.from({ length: 40 }, (_, i) => 100 * 2 ** (i / 8));
  const c = P.lerCurva(f.map((v, i) => `${v} 0 ${i % 2 ? -179 : 179}`).join('\n'));
  assert.ok(Number.isNaN(c.mag[0]) && c.coh[0] === 0);
  const g = G.findIndex(v => v > 300);
  assert.ok(Math.abs(c.ph[g]) > 3.1);
  assert.equal(P.lerCurva('isto não é uma curva\n1 2'), null);
});
test('compara duas curvas sem contar o nível', () => {
  const a = plana();
  const b = plana();
  a.mag.fill(12);
  const r = P.comparar(a, b);
  perto(r.nivel, 12, 0.001);
  perto(r.desvio, 0, 0.001);
});
test('nota da medição segue a tabela do Roteiro', () => {
  const t = c => P.notaMedicao(plana(c)).titulo;
  assert.equal(
    t(() => 0.97),
    'Confiável',
  );
  assert.equal(
    t(f => (f > 3000 ? 0.4 : 0.95)),
    'Atraso errado',
  );
  assert.equal(
    t(() => 0.3),
    'Não confie ainda',
  );
  assert.equal(
    t(f => (f > 400 && f < 560 ? 0.3 : f < 1500 ? 0.8 : 0.95)),
    'Usável, com buracos',
  );
});
test('erro do EQ cai com os filtros sugeridos, e o texto sai no formato do REW', () => {
  const tr = plana();
  for (let g = 0; g < G.length; g++) tr.mag[g] = D.peakGain(G[g], 250, 6, 1.5, fs);
  const o = { f1: 60, f2: 12000, fn: () => 0, max: 4, maxCut: 9 };
  const r = D.suggestEQ(tr, o);
  assert.ok(P.erroEQ(tr, o, r.level, r.bands) < P.erroEQ(tr, o, r.level, []) / 3);
  assert.match(P.textoEQ(r.bands), /^Filter 1: ON PK Fc \d+ Hz Gain -\d+\.\d dB Q \d\.\d\d/);
});
test('registro fecha uma linha por minuto, com média em energia', () => {
  const r = new P.Registro();
  const E = d => 10 ** ((d - 3.0103) / 10);
  assert.equal(r.soma(0, E(-20), E(-10), 100), false);
  r.soma(30000, E(-30), E(-10), 100);
  assert.equal(r.soma(60000, E(-40), E(-40), 100), true);
  assert.deepEqual(r.linhas, [[0, 77.4, 90, 80, 1]]);
  assert.match(r.csv(), /77,4;90,0;80,0;dB SPL$/);
});
