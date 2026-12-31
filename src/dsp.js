/* Prumo: motor de medição. Sem dependências; roda no navegador e no Node (testes). */
(function (root) {
'use strict';
const TAU = Math.PI * 2;
const tables = new Map();
function table(n) {
  let t = tables.get(n);
  if (!t) {
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(TAU * i / n); sin[i] = Math.sin(TAU * i / n); }
    const bits = Math.round(Math.log2(n));
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r >>> 0; }
    t = { cos, sin, rev }; tables.set(n, t);
  }
  return t;
}
function fft(re, im, inverse) {
  const n = re.length, { cos, sin, rev } = table(n), s = inverse ? 1 : -1;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0, t = 0; k < h; k++, t += step) {
      const wr = cos[t], wi = s * sin[t], a = i + k, b = a + h;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
const hannCache = new Map();
function hann(n) {
  let w = hannCache.get(n);
  if (!w) { w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(TAU * i / n); hannCache.set(n, w); }
  return w;
}
const nextPow2 = n => { let p = 1; while (p < n) p <<= 1; return p; };
const db10 = p => 10 * Math.log10(Math.max(p, 1e-20));
const undb = d => Math.pow(10, d / 20);
const wrap = p => p - TAU * Math.round(p / TAU);

/* Grade logarítmica comum a todas as curvas: 48 pontos por oitava, de 20 Hz a 20 kHz. */
const PPO = 48;
const GRID = (() => { const a = []; for (let i = 0; ; i++) { const f = 20 * Math.pow(2, i / PPO); if (f > 20001) break; a.push(f); } return Float64Array.from(a); })();

class Ring {
  constructor(size) { this.size = size; this.mask = size - 1; this.mic = new Float32Array(size); this.ref = new Float32Array(size); this.head = 0; }
  push(m, r) { for (let i = 0; i < m.length; i++) { const p = (this.head + i) & this.mask; this.mic[p] = m[i]; this.ref[p] = r[i]; } this.head += m.length; }
  /* últimos n quadros terminando em `end` (índice absoluto) */
  read(ch, end, n) { const out = new Float64Array(n), b = this[ch]; for (let i = 0; i < n; i++) { const t = end - n + i; out[i] = t < 0 ? 0 : b[t & this.mask]; } return out; }
}

/* Janelas múltiplas no tempo: FFT longa no grave, curta no agudo. */
const WINDOWS = [{ n: 32768, hop: 4096, hi: 250 }, { n: 8192, hop: 2048, hi: 2000 }, { n: 2048, hop: 1024, hi: 1e9 }];
/* quais janelas e pesos usar em f, com transição suave de 1/3 de oitava */
function windowMix(f) {
  const out = []; let left = 1;
  for (let i = 0; i < WINDOWS.length; i++) {
    const hi = WINDOWS[i].hi, x = i === WINDOWS.length - 1 ? 0 : Math.min(1, Math.max(0, (Math.log2(f / hi) * 3 + 0.5)));
    const w = left * (1 - x); if (w > 1e-6) out.push([i, w]); left *= x;
  }
  return out;
}
/* percorre os bins dentro de [f1,f2] com peso proporcional à sobreposição */
function eachBin(f1, f2, df, nb, cb) {
  let a = f1 / df, b = f2 / df;
  if (b - a < 1) { const c = (a + b) / 2; a = c - 0.5; b = c + 0.5; }
  for (let k = Math.max(1, Math.floor(a + 0.5)); k <= Math.min(nb - 1, Math.ceil(b - 0.5)); k++) {
    const w = Math.min(b, k + 0.5) - Math.max(a, k - 0.5); if (w > 0) cb(k, w);
  }
}

class DualFFT {
  constructor(fs) { this.fs = fs; this.tau = 3; this.gate = 1e-4; this.reset(0); }
  reset(delay) {
    this.delay = delay || 0; this.intDelay = Math.round(this.delay);
    this.st = WINDOWS.map(w => { const nb = w.n / 2; return { ...w, nb, next: -1, count: 0, xx: new Float64Array(nb), yy: new Float64Array(nb), xr: new Float64Array(nb), xi: new Float64Array(nb), re: new Float64Array(w.n), im: new Float64Array(w.n) }; });
  }
  update(ring) {
    const dRef = Math.max(0, this.intDelay), dMic = Math.max(0, -this.intDelay);
    let did = false;
    for (const s of this.st) {
      if (s.next < 0) s.next = Math.max(ring.head, s.n + dRef + dMic);
      if (ring.head - s.next > s.hop * 24) s.next = ring.head - s.hop * 4;
      const w = hann(s.n);
      for (; s.next <= ring.head; s.next += s.hop) {
        const eR = s.next - dRef - s.n, eM = s.next - dMic - s.n; let pw = 0;
        for (let i = 0; i < s.n; i++) {
          const r = ring.ref[(eR + i) & ring.mask], m = ring.mic[(eM + i) & ring.mask];
          pw += r * r; s.re[i] = r * w[i]; s.im[i] = m * w[i];
        }
        if (Math.sqrt(pw / s.n) < this.gate) continue; // sem referência: não acumula lixo
        fft(s.re, s.im);
        const tau = Math.max(this.tau, 3 * s.n / this.fs);
        const a = Math.max(this.tau === Infinity ? 0 : 1 - Math.exp(-s.hop / (tau * this.fs)), 1 / (s.count + 1));
        for (let k = 1; k < s.nb; k++) {
          const j = s.n - k, xr = (s.re[k] + s.re[j]) / 2, xi = (s.im[k] - s.im[j]) / 2, yr = (s.im[k] + s.im[j]) / 2, yi = (s.re[j] - s.re[k]) / 2;
          s.xx[k] += a * (xr * xr + xi * xi - s.xx[k]); s.yy[k] += a * (yr * yr + yi * yi - s.yy[k]);
          s.xr[k] += a * (yr * xr + yi * xi - s.xr[k]); s.xi[k] += a * (yi * xr - yr * xi - s.xi[k]);
        }
        s.count++; did = true;
      }
    }
    return did;
  }
  get ready() { return this.st.every(s => s.count * s.hop >= s.n * 1.5); }
  /* frac: suavização em 1/frac de oitava. Devolve magnitude (dB), fase (rad) e coerência (0 a 1). */
  curve(frac) {
    const n = GRID.length, mag = new Float32Array(n), ph = new Float32Array(n), coh = new Float32Array(n);
    const half = Math.pow(2, 1 / (2 * frac)), resid = this.delay - this.intDelay;
    for (let g = 0; g < n; g++) {
      const f = GRID[g]; let P = 0, R = 0, I = 0, C = 0;
      if (f > this.fs * 0.48) { mag[g] = NaN; continue; }
      for (const [wi, ww] of windowMix(f)) {
        const s = this.st[wi]; let sw = 0, p = 0, r = 0, im = 0, c = 0;
        eachBin(f / half, f * half, this.fs / s.n, s.nb, (k, w) => {
          const xx = s.xx[k] + 1e-24, hr = s.xr[k] / xx, hi = s.xi[k] / xx;
          p += w * (hr * hr + hi * hi); r += w * hr; im += w * hi; sw += w;
          c += w * Math.min(1, (s.xr[k] * s.xr[k] + s.xi[k] * s.xi[k]) / (xx * (s.yy[k] + 1e-24)));
        });
        if (sw) { P += ww * p / sw; R += ww * r / sw; I += ww * im / sw; C += ww * c / sw; }
      }
      mag[g] = db10(P); ph[g] = wrap(Math.atan2(I, R) + TAU * f * resid / this.fs); coh[g] = C;
    }
    return { mag, ph, coh, delay: this.delay / this.fs };
  }
}

/* Espectro do microfone em bandas de 1/n de oitava + SPL ponderado */
const aWeight = f => { const q = f * f; return 2 + 20 * Math.log10((148693636 * q * q) / ((q + 424.36) * Math.sqrt((q + 11599.29) * (q + 544496.41)) * (q + 148693636))); };
const cWeight = f => { const q = f * f; return 0.0619 + 20 * Math.log10((148693636 * q) / ((q + 424.36) * (q + 148693636))); };
class Spectrum {
  constructor(fs) { this.fs = fs; this.tau = 0.5; this.slow = 10; this.cal = null; this.reset(); }
  resetSlow() { for (const s of this.st) { s.q.fill(0); s.qn = 0; } }
  get slowSecs() { const s = this.st[0]; return s.qn * s.hop / this.fs; }
  reset() { this.st = WINDOWS.map(w => ({ ...w, hop: w.n === 2048 ? 512 : w.n === 8192 ? 1024 : 2048, nb: w.n / 2, next: -1, count: 0, p: new Float64Array(w.n / 2), q: new Float64Array(w.n / 2), qn: 0, re: new Float64Array(w.n), im: new Float64Array(w.n) })); this.sp = { n: 4096, hop: 2048, next: -1, re: new Float64Array(4096), im: new Float64Array(4096), wt: null }; this.lv = { A: 0, C: 0, Z: 0 }; this.resetLeq(); }
  resetLeq() { this.eqA = 0; this.eqC = 0; this.eqN = 0; this.max = 0; }
  setCal(fn) { this.cal = fn; this.sp.wt = null; }
  update(ring) {
    for (const s of this.st) {
      if (s.next < 0) s.next = Math.max(ring.head, s.n);
      if (ring.head - s.next > s.hop * 48) s.next = ring.head - s.hop * 4;
      const w = hann(s.n);
      for (; s.next <= ring.head; s.next += s.hop) {
        const e = s.next - s.n; for (let i = 0; i < s.n; i++) { s.re[i] = ring.mic[(e + i) & ring.mask] * w[i]; s.im[i] = 0; }
        fft(s.re, s.im);
        const a = Math.max(1 - Math.exp(-s.hop / (this.tau * this.fs)), 1 / (s.count + 1)), nrm = 2 / (s.n * s.n * 0.375);
        const b = Math.max(this.slow === Infinity ? 0 : 1 - Math.exp(-s.hop / (this.slow * this.fs)), 1 / (s.qn + 1));
        for (let k = 1; k < s.nb; k++) { const v = nrm * (s.re[k] * s.re[k] + s.im[k] * s.im[k]); s.p[k] += a * (v - s.p[k]); s.q[k] += b * (v - s.q[k]); }
        s.count++; s.qn++;
      }
    }
    const s = this.sp, w = hann(s.n);
    if (!s.wt) { s.wt = []; for (let k = 0; k < s.n / 2; k++) { const f = Math.max(1, k * this.fs / s.n), c = this.cal ? this.cal(f) : 0; s.wt.push([Math.pow(10, (aWeight(f) - c) / 10), Math.pow(10, (cWeight(f) - c) / 10), f < 10 ? 0 : Math.pow(10, -c / 10)]); } }
    if (s.next < 0) s.next = Math.max(ring.head, s.n);
    if (ring.head - s.next > s.hop * 48) s.next = ring.head;
    for (; s.next <= ring.head; s.next += s.hop) {
      const e = s.next - s.n; for (let i = 0; i < s.n; i++) { s.re[i] = ring.mic[(e + i) & ring.mask] * w[i]; s.im[i] = 0; }
      fft(s.re, s.im); let A = 0, C = 0, Z = 0; const nrm = 2 / (s.n * s.n * 0.375);
      for (let k = 1; k < s.n / 2; k++) { const p = nrm * (s.re[k] * s.re[k] + s.im[k] * s.im[k]); A += p * s.wt[k][0]; C += p * s.wt[k][1]; Z += p * s.wt[k][2]; }
      const a = 1 - Math.exp(-s.hop / (0.125 * this.fs));
      this.lv.A += a * (A - this.lv.A); this.lv.C += a * (C - this.lv.C); this.lv.Z += a * (Z - this.lv.Z);
      this.eqA += A; this.eqC += C; this.eqN++; this.max = Math.max(this.max, this.lv.A);
    }
  }
  /* níveis em dBFS (seno em escala cheia = 0) */
  levels() { const d = p => db10(p) + 3.0103; return { A: d(this.lv.A), C: d(this.lv.C), Z: d(this.lv.Z), LAeq: d(this.eqN ? this.eqA / this.eqN : 0), LCeq: d(this.eqN ? this.eqC / this.eqN : 0), max: d(this.max), secs: this.eqN * this.sp.hop / this.fs }; }
  /* nível por banda de 1/frac de oitava em cada ponto da grade: ruído rosa plano sai plano */
  curve(frac, slow) {
    const n = GRID.length, o = new Float32Array(n), h = Math.pow(2, 1 / (2 * frac));
    for (let g = 0; g < n; g++) {
      const f = GRID[g]; let P = 0;
      for (const [wi, ww] of windowMix(f)) { const s = this.st[wi], a = slow ? s.q : s.p, df = this.fs / s.n; let p = 0, sw = 0; eachBin(f / h, f * h, df, s.nb, (k, w) => { p += w * a[k]; sw += w; }); if (sw) P += ww * p / sw * (f * h - f / h) / df; }
      o[g] = db10(P) + 3.0103 - (this.cal ? this.cal(f) : 0);
    }
    return o;
  }
  bands(frac) {
    const out = [], i0 = Math.ceil(frac * Math.log2(20 / 1000)), i1 = Math.floor(frac * Math.log2(20000 / 1000)), h = Math.pow(2, 1 / (2 * frac));
    for (let i = i0; i <= i1; i++) {
      const f = 1000 * Math.pow(2, i / frac); let P = 0;
      for (const [wi, ww] of windowMix(f)) { const s = this.st[wi], df = this.fs / s.n; let p = 0, sw = 0; eachBin(f / h, f * h, df, s.nb, (k, w) => { p += w * s.p[k]; sw += w; }); const want = (f * h - f / h) / df; P += ww * p * (sw > want ? want / sw : 1); }
      out.push({ f, db: db10(P) + 3.0103 - (this.cal ? this.cal(f) : 0) });
    }
    return out;
  }
}

/* Resposta ao impulso por espectro cruzado médio (serve para ruído ou música) */
function impulse(mic, ref, n) {
  const nb = n / 2, xx = new Float64Array(nb), yy = new Float64Array(nb), xr = new Float64Array(nb), xi = new Float64Array(nb), w = hann(n);
  let cnt = 0;
  for (let o = 0; o + n <= mic.length; o += n / 2) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) { re[i] = ref[o + i] * w[i]; im[i] = mic[o + i] * w[i]; }
    fft(re, im);
    for (let k = 1; k < nb; k++) { const j = n - k, a = (re[k] + re[j]) / 2, b = (im[k] - im[j]) / 2, c = (im[k] + im[j]) / 2, d = (re[j] - re[k]) / 2; xx[k] += a * a + b * b; yy[k] += c * c + d * d; xr[k] += c * a + d * b; xi[k] += d * a - c * b; }
    cnt++;
  }
  return { xx, yy, xr, xi, cnt, n };
}
/* espectro -> resposta analítica: parte real = impulso, módulo = envelope */
function toTime(sp, fs, band) {
  const { n, xx, xr, xi } = sp, re = new Float64Array(n), im = new Float64Array(n); let mx = 0;
  for (let k = 1; k < n / 2; k++) mx = Math.max(mx, xx[k]);
  const eps = mx * 1e-6;
  for (let k = 1; k < n / 2; k++) {
    const f = k * fs / n; let g = 1;
    if (band) { const o = Math.abs(Math.log2(f / band)); g = o < 0.5 ? 1 : o < 1 ? 0.5 + 0.5 * Math.cos((o - 0.5) * TAU) : 0; }
    else { if (f < 20) g = f / 20; if (f > 18000) g = Math.max(0, 1 - (f - 18000) / 4000); }
    const c = xx[k] + eps; re[k] = 2 * g * xr[k] / c; im[k] = 2 * g * xi[k] / c;
  }
  fft(re, im, true); return { re, im, n };
}
function rms(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / a.length); }
function peakOf(t, fs, maxNeg) {
  const { re, im, n } = t, env = i => Math.hypot(re[(i + n) % n], im[(i + n) % n]);
  let best = 0, bi = 0, e2 = 0;
  for (let i = -Math.round((maxNeg || 0) * fs); i < n * 0.6; i++) { const v = env(i); if (v > best) { best = v; bi = i; } }
  for (let i = 0; i < n; i++) e2 += re[i] * re[i] + im[i] * im[i];
  const a = env(bi - 1), b = best, c = env(bi + 1), den = a - 2 * b + c, off = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
  return { index: bi, delay: bi + off, sign: re[(bi + n) % n] >= 0 ? 1 : -1, ratio: 20 * Math.log10(best / Math.sqrt(e2 / n)) };
}
function findDelay(mic, ref, fs, band) {
  if (rms(ref) < 1e-4) return { error: 'ref' };
  if (rms(mic) < 1e-5) return { error: 'mic' };
  const sp = impulse(mic, ref, 65536), t = toTime(sp, fs, band), p = peakOf(t, fs, 0.02);
  return { ...p, ir: t, ok: p.ratio > (band ? 14 : 20) };
}

/* Ruído rosa periódico, faixa limitada, RMS de -18 dBFS e pico controlado */
function pinkNoise(fs, n, lo, hi, seed) {
  let s = seed || 12345; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let k = 1; k < n / 2; k++) {
    const f = k * fs / n; let g = 1 / Math.sqrt(f);
    g *= 1 / Math.sqrt(1 + Math.pow(lo / f, 8)) / Math.sqrt(1 + Math.pow(f / hi, 8));
    const p = rnd() * TAU; re[k] = g * Math.cos(p); im[k] = g * Math.sin(p); re[n - k] = re[k]; im[n - k] = -im[k];
  }
  fft(re, im, true);
  const k = undb(-18) / rms(re), lim = undb(-6), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(-lim, Math.min(lim, re[i] * k));
  return out;
}
/* Varredura logarítmica com entrada e saída suaves; pico em -15 dBFS (RMS de -18) */
function sweep(fs, n, lo, hi) {
  const out = new Float32Array(n), T = n / fs, L = Math.log(hi / lo), a = undb(-15), fi = Math.round(0.05 * fs), fo = Math.round(0.01 * fs);
  for (let i = 0; i < n; i++) {
    let g = 1; if (i < fi) g = 0.5 - 0.5 * Math.cos(Math.PI * i / fi); if (i > n - fo) g = 0.5 - 0.5 * Math.cos(Math.PI * (n - i) / fo);
    out[i] = a * g * Math.sin(TAU * lo * T / L * (Math.exp(i / fs / T * L) - 1));
  }
  return out;
}
/* Deconvolução da varredura gravada */
function deconvolve(mic, ref, fs, lo, hi) {
  const n = nextPow2(mic.length), re = new Float64Array(n), im = new Float64Array(n);
  re.set(ref); im.set(mic); fft(re, im);
  const xx = new Float64Array(n / 2), xr = new Float64Array(n / 2), xi = new Float64Array(n / 2);
  for (let k = 1; k < n / 2; k++) { const j = n - k, a = (re[k] + re[j]) / 2, b = (im[k] - im[j]) / 2, c = (im[k] + im[j]) / 2, d = (re[j] - re[k]) / 2; xx[k] = a * a + b * b; xr[k] = c * a + d * b; xi[k] = d * a - c * b; }
  for (let k = 1; k < n / 2; k++) { const f = k * fs / n; if (f < lo * 0.9 || f > hi * 1.05) { xr[k] = xi[k] = 0; xx[k] = 1; } }
  return toTime({ n, xx, xr, xi }, fs);
}
/* resposta em frequência do impulso, janela a partir da chegada */
function irCurve(t, fs, delay, winMs, frac) {
  const n = 131072, pre = Math.round(0.005 * fs), len = Math.round(winMs / 1000 * fs), d0 = Math.floor(delay), re = new Float64Array(n), im = new Float64Array(n);
  for (let i = -pre; i < len; i++) { let g = 1; if (i < 0) g = 0.5 + 0.5 * Math.cos(Math.PI * i / pre); else if (i > len * 0.7) g = 0.5 + 0.5 * Math.cos(Math.PI * (i - len * 0.7) / (len * 0.3)); re[(i + n) % n] = g * t.re[(d0 + i + t.n) % t.n]; }
  fft(re, im);
  const N = GRID.length, mag = new Float32Array(N), ph = new Float32Array(N), coh = new Float32Array(N).fill(1), h = Math.pow(2, 1 / (2 * frac)), res = delay - d0;
  for (let g = 0; g < N; g++) { let p = 0, r = 0, q = 0, sw = 0; eachBin(GRID[g] / h, GRID[g] * h, fs / n, n / 2, (k, w) => { p += w * (re[k] * re[k] + im[k] * im[k]); r += w * re[k]; q += w * im[k]; sw += w; }); mag[g] = db10(p / sw); ph[g] = wrap(Math.atan2(q, r) + TAU * GRID[g] * res / fs); }
  return { mag, ph, coh, delay: delay / fs };
}
function fitSlope(L, i0, i1, fs) { let n = 0, sx = 0, sy = 0, xx = 0, xy = 0; for (let i = i0; i <= i1; i++) { const x = i / fs, y = L[i]; n++; sx += x; sy += y; xx += x * x; xy += x * y; } return (n * xy - sx * sy) / (n * xx - sx * sx); }
/* Acústica por oitava: EDT, T20, T30, C50 */
function acoustics(t, fs, delay) {
  const pre = Math.round(0.02 * fs), len = Math.min(Math.round(4 * fs), Math.floor(t.n * 0.45)), n = nextPow2(len + pre), R = new Float64Array(n), I = new Float64Array(n), d0 = Math.round(delay);
  for (let i = 0; i < len + pre; i++) R[i] = t.re[(d0 - pre + i + t.n) % t.n];
  fft(R, I);
  return [125, 250, 500, 1000, 2000, 4000, 8000].map(fc => {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let k = 1; k < n / 2; k++) { const f = k * fs / n, g = 2 / Math.sqrt(1 + Math.pow((f * f - fc * fc) / (f * fc * 0.7071), 6)); re[k] = R[k] * g; im[k] = I[k] * g; }
    fft(re, im, true);
    const e = new Float64Array(len); for (let i = 0; i < len; i++) e[i] = re[pre + i] ** 2;
    const tail = Math.floor(len * 0.9); let noise = 0; for (let i = tail; i < len; i++) noise += e[i]; noise /= len - tail;
    const blk = Math.round(0.02 * fs); let end = len, pk = 0;
    for (let i = 0; i + blk <= len; i += blk) { let s = 0; for (let j = 0; j < blk; j++) s += e[i + j]; s /= blk; pk = Math.max(pk, s); if (s < noise * 4) { end = i; break; } }
    const inr = db10(pk) - db10(noise);
    if (end < blk * 2) return { fc, inr };
    const L = new Float64Array(end); let acc = 0; for (let i = end - 1; i >= 0; i--) { acc += e[i] - noise; L[i] = acc; }
    /* compensa a energia cortada depois do ponto de truncamento */
    const top = L[0]; for (let i = 0; i < end; i++) L[i] = db10(Math.max(L[i], 0) / top);
    const at = d => { for (let i = 0; i < end; i++) if (L[i] <= d) return i; return -1; };
    const rt = (a, b, need) => { const i = at(a), j = at(b); return inr >= need && i >= 0 && j > i + 10 ? -60 / fitSlope(L, i, j, fs) : null; };
    const c = Math.round(0.05 * fs); let e1 = 0, e2 = 0; for (let i = 0; i < end; i++) (i < c ? (e1 += e[i] - noise) : (e2 += e[i] - noise));
    return { fc, inr, edt: rt(0, -10, 20), t20: rt(-5, -25, 35), t30: rt(-5, -35, 45), c50: e2 > 0 && inr > 20 ? db10(e1 / e2) : null };
  });
}

/* ---- Alinhamento: soma virtual de duas curvas ---- */
function complexAt(tr, g, f, extraDelay, gainDb, pol, t0) { const m = undb(tr.mag[g] + (gainDb || 0)) * (pol || 1), p = tr.ph[g] - TAU * f * (tr.delay - t0 + (extraDelay || 0)); return [m * Math.cos(p), m * Math.sin(p)]; }
function sumTraces(a, b, dB, gB, pB, dA) {
  const n = GRID.length, o = { mag: new Float32Array(n), ph: new Float32Array(n), coh: new Float32Array(n), max: new Float32Array(n), phA: new Float32Array(n), phB: new Float32Array(n), delay: a.delay };
  for (let g = 0; g < n; g++) {
    const f = GRID[g], [ar, ai] = complexAt(a, g, f, dA || 0, 0, 1, a.delay), [br, bi] = complexAt(b, g, f, dB, gB, pB, a.delay), r = ar + br, i = ai + bi;
    o.mag[g] = db10(r * r + i * i); o.ph[g] = Math.atan2(i, r); o.phA[g] = Math.atan2(ai, ar); o.phB[g] = Math.atan2(bi, br);
    o.max[g] = 20 * Math.log10(Math.hypot(ar, ai) + Math.hypot(br, bi) + 1e-12); o.coh[g] = Math.min(a.coh[g], b.coh[g]);
  }
  return o;
}
/* Região em que as duas caixas disputam: nível parecido (até 10 dB) e boa coerência */
function overlapRange(a, b, gB) {
  let best = null, s = -1; const n = GRID.length;
  for (let g = 0; g <= n; g++) {
    const ok = g < n && GRID[g] > 30 && GRID[g] < 400 && Math.abs(a.mag[g] - b.mag[g] - (gB || 0)) < 10 && a.coh[g] > 0.4 && b.coh[g] > 0.4;
    if (ok && s < 0) s = g; if (!ok && s >= 0) { if (!best || g - s > best[1] - best[0]) best = [s, g - 1]; s = -1; }
  }
  return best && best[1] - best[0] >= PPO / 4 ? [GRID[best[0]], GRID[best[1]]] : null;
}
function optimizeAlign(a, b, f1, f2, gB, maxMs) {
  const idx = []; for (let g = 0; g < GRID.length; g += 2) if (GRID[g] >= f1 && GRID[g] <= f2) idx.push(g);
  const res = [], lim = (maxMs || 25) / 1000, pre = idx.map(g => { const f = GRID[g], A = complexAt(a, g, f, 0, 0, 1, a.delay), B = complexAt(b, g, f, 0, gB || 0, 1, a.delay); return { f, A, B, m: Math.hypot(...A) + Math.hypot(...B), w: Math.min(Math.hypot(...A), Math.hypot(...B)) / Math.max(Math.hypot(...A), Math.hypot(...B)) }; });
  for (const pol of [1, -1]) {
    const sc = []; for (let d = -lim; d <= lim + 1e-9; d += 5e-5) {
      let s = 0, sw = 0; for (const p of pre) { const c = Math.cos(TAU * p.f * d) * pol, q = -Math.sin(TAU * p.f * d) * pol, r = p.A[0] + p.B[0] * c - p.B[1] * q, i = p.A[1] + p.B[0] * q + p.B[1] * c; s += p.w * 20 * Math.log10((Math.hypot(r, i) + 1e-9) / p.m + 1e-3); sw += p.w; }
      sc.push([d, s / sw]);
    }
    for (let i = 0; i < sc.length; i++) if ((i === 0 || sc[i][1] >= sc[i - 1][1]) && (i === sc.length - 1 || sc[i][1] > sc[i + 1][1])) res.push({ delay: sc[i][0], pol, loss: sc[i][1] });
  }
  res.sort((x, y) => y.loss - x.loss);
  if (!res.length) return [];
  const top = res[0].loss, near = res.filter(r => r.loss > top - 0.1).sort((x, y) => Math.abs(x.delay) - Math.abs(y.delay) + (y.pol - x.pol) * 0.0005);
  return [near[0], ...res.filter(r => r !== near[0]).slice(0, 3)];
}
/* Média de potência ponderada pela coerência; cada curva nivelada entre 300 Hz e 4 kHz se pedido */
function levelOf(t, f1, f2) { let s = 0, w = 0; for (let g = 0; g < GRID.length; g++) if (GRID[g] >= f1 && GRID[g] <= f2 && isFinite(t.mag[g])) { s += t.mag[g]; w++; } return w ? s / w : 0; }
function average(list, normalize) {
  const n = GRID.length, o = { mag: new Float32Array(n), ph: new Float32Array(n), coh: new Float32Array(n), delay: 0 }, off = list.map(t => normalize ? levelOf(t, 300, 4000) : 0), base = off.reduce((a, b) => a + b, 0) / list.length;
  for (let g = 0; g < n; g++) { let p = 0, w = 0, c = 0; list.forEach((t, i) => { const k = Math.max(0.02, t.coh[g]); p += k * Math.pow(10, (t.mag[g] - off[i] + base) / 10); w += k; c += t.coh[g]; }); o.mag[g] = db10(p / w); o.coh[g] = c / list.length; }
  return o;
}
function smoothDb(mag, frac) { const h = Math.round(PPO / frac / 2), o = new Float32Array(mag.length); for (let g = 0; g < mag.length; g++) { let s = 0, c = 0; for (let k = Math.max(0, g - h); k <= Math.min(mag.length - 1, g + h); k++) if (isFinite(mag[k])) { s += mag[k]; c++; } o[g] = c ? s / c : NaN; } return o; }
/* ---- EQ paramétrico ---- */
function peakGain(f, f0, gain, Q, fs) {
  const A = Math.pow(10, gain / 40), w0 = TAU * f0 / fs, al = Math.sin(w0) / (2 * Q), c = Math.cos(w0), w = TAU * f / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const b0 = 1 + al * A, b1 = -2 * c, b2 = 1 - al * A, a0 = 1 + al / A, a2 = 1 - al / A;
  return db10(((b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2) / ((a0 + b1 * c1 + a2 * c2) ** 2 + (b1 * s1 + a2 * s2) ** 2));
}
/* curva-alvo: reforço suave no grave e queda suave no agudo, em dB relativos à região média */
function targetShelf(f, low, high) { const x = Math.max(0, Math.min(1, Math.log2(250 / f) / 2)), y = Math.max(0, Math.min(1, Math.log2(f / 2000) / 3)); return low * (x * x * (3 - 2 * x)) + high * y; }
/* interpolação cúbica monotônica em log f: passa por todos os pontos, sem ondular entre eles */
function pointsFn(pts) {
  const p = pts.map(q => [Math.log2(q[0]), q[1]]), n = p.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
  return f => { const x = Math.log2(f); if (x <= p[0][0]) return p[0][1]; if (x >= p[n - 1][0]) return p[n - 1][1]; let i = 0; while (x > p[i + 1][0]) i++; const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]; };
}
/* nível que encosta a medição no alvo: mediana da diferença entre 300 Hz e 4 kHz */
function fitLevel(mag, fn, coh) { const v = []; for (let g = 0; g < GRID.length; g++) if (GRID[g] >= 300 && GRID[g] <= 4000 && isFinite(mag[g]) && (!coh || coh[g] > 0.4)) v.push(mag[g] - fn(GRID[g])); if (!v.length) return null; v.sort((a, b) => a - b); return v[v.length >> 1]; }
function suggestEQ(tr, o) {
  const target = o.fn ? f => o.fn(f) : (f) => targetShelf(f, o.low, o.high);
  const fs = o.fs || 48000, sm = smoothDb(tr.mag, 6), lv = (() => { const v = []; for (let g = 0; g < GRID.length; g++) if (GRID[g] >= 300 && GRID[g] <= 4000) v.push(sm[g] - target(GRID[g], o.low, o.high)); v.sort((a, b) => a - b); return v[v.length >> 1]; })();
  const idx = []; for (let g = 0; g < GRID.length; g += 2) if (GRID[g] >= o.f1 && GRID[g] <= o.f2) idx.push(g);
  const w = idx.map(g => tr.coh[g] > 0.5 ? 1 : 0), base = idx.map(g => sm[g] - lv - target(GRID[g], o.low, o.high)), f = idx.map(g => GRID[g]);
  const bands = [], cost = bs => { let s = 0; for (let i = 0; i < f.length; i++) { if (!w[i]) continue; let e = base[i]; for (const b of bs) e += peakGain(f[i], b.f, b.gain, b.q, fs); const cut = base[i] > 0 ? e : e - base[i]; s += base[i] > 0 ? e * e : 0.6 * cut * cut; } /* onde já falta, só pesa o que o filtro tira a mais */ return s; };
  const refine = bs => { let best = cost(bs), step = [0.17, 1.5, 0.4]; for (let it = 0; it < 14; it++) { for (const b of bs) for (const [k, s] of [['f', 0], ['gain', 1], ['q', 2]]) for (const d of [1, -1]) { const old = b[k]; b[k] = k === 'f' ? old * Math.pow(2, d * step[0]) : k === 'gain' ? old + d * step[1] : old * (1 + d * step[2]); if (b.f < o.f1 || b.f > o.f2 || b.gain > 0 || b.gain < -o.maxCut || b.q < 0.7 || b.q > 6) { b[k] = old; continue; } const c = cost(bs); if (c < best - 1e-9) best = c; else b[k] = old; } step = step.map(x => x * 0.75); } return best; };
  let prev = cost([]);
  for (let n = 0; n < o.max; n++) {
    let bi = -1, bv = 1.5; const cur = base.map((e, i) => e + bands.reduce((s, b) => s + peakGain(f[i], b.f, b.gain, b.q, fs), 0)), avg = cur.map((_, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - 4); k <= Math.min(cur.length - 1, i + 4); k++) { s += cur[k]; c++; } return s / c; });
    avg.forEach((e, i) => { if (w[i] && e > bv) { bv = e; bi = i; } });
    if (bi < 0) break;
    const trial = bands.map(b => ({ ...b })); trial.push({ f: f[bi], gain: -Math.min(bv, o.maxCut), q: 2 });
    const c = refine(trial); if (c > prev * 0.95) break;
    prev = c; bands.length = 0; bands.push(...trial);
  }
  return { bands: bands.filter(b => b.gain < -0.8).sort((a, b) => a.f - b.f).map(b => ({ f: b.f, gain: Math.round(b.gain * 2) / 2, q: Math.round(b.q * 10) / 10 })), level: lv };
}
/* Arquivo de calibração: "frequência dB [fase]" */
function parseCal(txt) {
  const pts = [];
  for (const raw of txt.split(/\r?\n/)) {
    let l = raw.trim(); if (!/^[\d.]/.test(l)) continue;
    let p = l.split(/[\s;]+/).filter(Boolean);
    if (p.length < 2) p = l.split(','); else p = p.map(x => x.replace(/,$/, '').replace(',', '.'));
    const f = parseFloat(p[0]), d = parseFloat(p[1]); if (isFinite(f) && isFinite(d) && f > 0 && Math.abs(d) < 60) pts.push([f, d]);
  }
  pts.sort((a, b) => a[0] - b[0]); return pts.length >= 3 ? pts : null;
}
function calFn(pts) { return f => { if (f <= pts[0][0]) return pts[0][1]; const l = pts[pts.length - 1]; if (f >= l[0]) return l[1]; let a = 0, b = pts.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][0] <= f) a = m; else b = m; } const x = Math.log(f / pts[a][0]) / Math.log(pts[b][0] / pts[a][0]); return pts[a][1] + x * (pts[b][1] - pts[a][1]); }; }

root.DSP = { fft, GRID, PPO, Ring, DualFFT, Spectrum, impulse, toTime, peakOf, findDelay, pinkNoise, sweep, deconvolve, irCurve, acoustics, sumTraces, overlapRange, optimizeAlign, average, levelOf, smoothDb, peakGain, pointsFn, fitLevel, suggestEQ, parseCal, calFn, aWeight, cWeight, rms, undb, db10, wrap };
})(typeof globalThis !== 'undefined' ? globalThis : window);
