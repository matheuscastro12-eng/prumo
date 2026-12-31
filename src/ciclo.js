/* ---------- ciclo: análise na chegada do áudio, desenho a cada quadro da tela ---------- */
const db = v => (v > 0 ? 20 * Math.log10(v) : -Infinity);
let eqSeen = 0,
  curFrac = 12,
  dirty = true,
  prevT = 0,
  dt = 16,
  frames = 0,
  slowT = 0,
  domT = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
function analyse() {
  if (!ring) return;
  const now = performance.now();
  sp.update(ring);
  if (!S.frozen && !sweeping && S.mode !== 'mic') {
    if (tf.update(ring) && tf.ready) {
      S.live = tf.curve(curFrac);
      if (S.cal) {
        const c = D.calFn(S.cal);
        for (let g = 0; g < G.length; g++) S.live.mag[g] -= c(G[g]);
      }
    }
  }
  const l = sp.levels();
  if (!hist.length || now - hist[hist.length - 1][0] > 120) {
    hist.push([now, l.A]);
    while (hist.length > 1200) hist.shift();
  }
  if (now - slowT > 90) {
    slowT = now;
    trackPeaks(now);
    waterRow(now);
  }
  if (quiet && now > quiet.until) {
    noise = sp.curve(3, true);
    quiet = null;
    sp.slow = quietSlow();
    sp.resetSlow();
    $('quieto').disabled = false;
    micDesc();
    say('Silêncio medido. Agora ligue o ruído.');
  }
}
const quietSlow = () => ($('slow').value === 'inf' ? Infinity : +$('slow').value);
function frame(t) {
  requestAnimationFrame(frame);
  dt = Math.min(100, t - prevT);
  prevT = t;
  frames++;
  if (pend) {
    pend = false;
    analyse();
    dirty = true;
  }
  if (timer || dirty) {
    if (dirty) trilhos();
    dirty = false;
    paint();
  }
}
function draw() {
  dirty = true;
}
/* parte preenchida dos controles deslizantes; os que passam por zero enchem a partir do centro */
const RANGES = [...document.querySelectorAll('input[type=range]')];
function trilhos() {
  for (const r of RANGES) {
    const a = +r.min,
      b = +r.max,
      p = ((r.value - a) / (b - a)) * 100,
      z = a < 0 && b > 0 ? (-a / (b - a)) * 100 : 0,
      k = `${Math.min(p, z).toFixed(1)}% ${Math.max(p, z).toFixed(1)}%`;
    if (r._k === k) continue;
    r._k = k;
    const [i, f] = k.split(' ');
    r.style.setProperty('--de', i);
    r.style.setProperty('--ate', f);
  }
}
/* pico do medidor: segura 1,5 s e desce */
const seg = { mM: [-80, 0], mR: [-80, 0] };
function pico(id, x) {
  const s = seg[id],
    now = performance.now();
  if (x >= s[0]) seg[id] = [x, now];
  else if (now - s[1] > 1500) s[0] = Math.max(-80, x, s[0] - 2);
  $(id + 'p').style.left = Math.max(0, Math.min(100, ((seg[id][0] + 80) / 80) * 100)) + '%';
}
function tick() {
  if (!ring) return;
  const m = db(meter.m),
    r = db(meter.r),
    set = (b, v, x) => {
      $(b).style.transform = `scaleX(${Math.max(0, Math.min(1, (x + 80) / 80))})`;
      $(b).className = x > -0.3 ? 'clip' : x > -6 ? 'hot' : '';
      pico(b, x);
      $(v).textContent = isFinite(x) ? nf(x, 0) + ' dB' : 'sem sinal';
    },
    mic = S.mode === 'mic';
  if (meter.n) {
    set('mM', 'mMv', m);
    if (mic) {
      $('mRv').textContent = 'não usa';
      $('mR').style.transform = 'scaleX(0)';
      $('mRp').style.left = '0%';
    } else set('mR', 'mRv', r);
    eqSeen = gen && !refInternal && meter.eq > meter.n * 0.98 && m > -70 ? eqSeen + 1 : 0;
    if (m > -0.3) say('O microfone está saturando. Abaixe o ganho da interface.', 'bad');
    else if (r > -0.3 && !refInternal)
      say('A referência está saturando. Abaixe o ganho dessa entrada.', 'bad');
    else if (eqSeen > 8)
      say(
        'As duas entradas chegam iguais, então a referência não está separada. Confira os cabos em Conexão.',
        'bad',
      );
    else if (gen && !mic && r < -65 && ctx.currentTime - genT > 2)
      say('A referência não tem sinal. Confira o cabo de retorno e o ganho da entrada.', 'warn');
    else if (gen && m < -65 && ctx.currentTime - genT > 2)
      say('Quase não chega som ao microfone. Confira o phantom, o ganho e o fader.', 'warn');
    else if (/^(O microfone está|As duas|A referência|Quase não|O áudio parou)/.test($('status').textContent))
      say('');
  }
  meter = { m: 0, r: 0, eq: 0, n: 0 };
  if (performance.now() - lastData > 2500 && !document.hidden)
    say('O áudio parou de chegar. Encerre e inicie de novo.', 'bad');
  $('cap').disabled = !S.live;
  extrasTick();
}
/* transição visual entre análises. A leitura do cursor usa sempre o valor medido. */
const gl = new Map();
function glide(key, src, circ) {
  if (calm || !timer) return src;
  let o = gl.get(key);
  if (!o || o.length !== src.length) {
    o = Float32Array.from(src);
    gl.set(key, o);
    return o;
  }
  const k = 1 - Math.exp(-dt / 55);
  for (let i = 0; i < src.length; i++) {
    let d = src[i] - o[i];
    if (!isFinite(d)) {
      o[i] = src[i];
      continue;
    }
    if (circ) d -= 360 * Math.round(d / 360);
    o[i] += d * k;
    if (circ) o[i] -= 360 * Math.round(o[i] / 360);
  }
  return o;
}
/* ---------- gráficos ---------- */
const FT = [
    20, 30, 40, 50, 60, 80, 100, 200, 300, 400, 500, 600, 800, 1000, 2000, 3000, 4000, 5000, 6000, 8000,
    10000, 20000,
  ],
  FL = {
    20: '20',
    50: '50',
    100: '100',
    200: '200',
    500: '500',
    1000: '1k',
    2000: '2k',
    5000: '5k',
    10000: '10k',
    20000: '20k',
  };
const FF = 'Archivo,-apple-system,sans-serif';
function plot(id, o) {
  const cv = typeof id === 'string' ? $(id) : id,
    w = cv.clientWidth,
    h = cv.clientHeight;
  if (!w || !h) return null;
  const dpr = window.devicePixelRatio || 1,
    W = Math.round(w * dpr),
    H = Math.round(h * dpr);
  if (cv.width !== W || cv.height !== H) {
    cv.width = W;
    cv.height = H;
  }
  const c = cv.getContext('2d'),
    L = 44,
    R = w - 12,
    T = 38,
    B = h - 22,
    lin = o.log === false;
  const x = lin
      ? v => L + ((v - o.x0) / (o.x1 - o.x0)) * (R - L)
      : v => L + (Math.log(v / 20) / Math.log(1000)) * (R - L),
    y = v => B - ((v - o.y0) / (o.y1 - o.y0)) * (B - T),
    inv = px => (lin ? o.x0 + ((px - L) / (R - L)) * (o.x1 - o.x0) : 20 * Math.pow(1000, (px - L) / (R - L)));
  const key = [W, H, o.y0, o.y1, o.step, o.title, o.x0, o.x1, o.noY].join();
  cv._title = o.title;
  if (cv._bgk !== key || !cv._bg) {
    // grade fica em cache; só as curvas são redesenhadas a cada quadro
    const bg = (cv._bg = document.createElement('canvas'));
    bg.width = W;
    bg.height = H;
    cv._bgk = document.fonts.check('12px Archivo') ? key : '';
    const b = bg.getContext('2d');
    b.scale(dpr, dpr);
    b.fillStyle = C.plot;
    b.fillRect(0, 0, w, h);
    b.font = '11.5px ' + FF;
    b.textBaseline = 'middle';
    b.textAlign = 'right';
    b.lineWidth = 1;
    const every = ((o.y1 - o.y0) / o.step) * 15 > B - T ? 2 : 1;
    let n = 0;
    if (!o.noY)
      for (let v = Math.ceil(o.y0 / o.step) * o.step; v <= o.y1 + 1e-9; v += o.step, n++) {
        const Y = Math.round(y(v)) + 0.5;
        b.strokeStyle = Math.abs(v) < 1e-9 && o.zero ? C.axis : C.grid;
        b.beginPath();
        b.moveTo(L, Y);
        b.lineTo(R, Y);
        b.stroke();
        b.fillStyle = C.ink2;
        if (n % every === 0) b.fillText(nf(v, o.dec || 0), L - 7, Y);
      }
    b.textAlign = 'center';
    (lin ? o.ticks : FT).forEach(f => {
      const X = Math.round(x(f)) + 0.5;
      b.strokeStyle = C.grid;
      if (!o.noX) {
        b.beginPath();
        b.moveTo(X, T);
        b.lineTo(X, B);
        b.stroke();
      }
      const l = lin
        ? o.nomes
          ? o.nomes[o.ticks.indexOf(f)]
          : nf(f, o.tdec || 0)
        : R - L < 330 && ![50, 200, 1000, 5000, 20000].includes(f)
          ? ''
          : FL[f];
      b.fillStyle = C.ink2;
      if (l) b.fillText(l, Math.max(L + 6, Math.min(X, R - (o.nomes ? 14 : 8))), B + 12);
    });
    b.textAlign = 'left';
    b.fillStyle = C.ink;
    b.font = '650 13px ' + FF;
    b.fillText(o.title, 14, 18);
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(cv._bg, 0, 0);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.font = '650 13px ' + FF;
  o.titleW = c.measureText(o.title).width;
  c.save();
  c.beginPath();
  c.rect(L, T, R - L, B - T);
  c.clip();
  return {
    c,
    x,
    y,
    inv,
    L,
    R,
    T,
    B,
    o,
    cv,
    end() {
      c.restore();
    },
    line(d, col, opt) {
      opt = opt || {};
      c.strokeStyle = col;
      c.lineWidth = opt.w || 2;
      c.setLineDash(opt.dash || []);
      c.lineJoin = 'round';
      c.beginPath();
      let pen = false,
        py = 0;
      for (let g = 0; g < G.length; g++) {
        const v = d[g];
        if (!isFinite(v) || (opt.mask && opt.mask[g] < opt.min)) {
          pen = false;
          continue;
        }
        const X = x(G[g]),
          Y = y(v);
        if (pen && opt.wrap && Math.abs(v - py) > 180) pen = false;
        pen ? c.lineTo(X, Y) : c.moveTo(X, Y);
        pen = true;
        py = v;
      }
      c.stroke();
      c.setLineDash([]);
    },
    area(d, col, a) {
      c.beginPath();
      c.moveTo(x(G[0]), B);
      for (let g = 0; g < G.length; g++) c.lineTo(x(G[g]), Math.min(B, y(isFinite(d[g]) ? d[g] : o.y0)));
      c.lineTo(x(G[G.length - 1]), B);
      c.closePath();
      const q = c.createLinearGradient(0, T, 0, B);
      q.addColorStop(0, col);
      q.addColorStop(1, C.plot);
      c.globalAlpha = a;
      c.fillStyle = q;
      c.fill();
      c.globalAlpha = 1;
    },
  };
}
function bindHover(cv) {
  if (cv.id === 'cIr' || cv._h) return;
  cv._h = 1;
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect(),
      f = 20 * Math.pow(1000, (e.clientX - r.left - 44) / (r.width - 56));
    S.hover = f >= 20 && f <= 20000 ? { f } : null;
    draw();
  });
  cv.addEventListener('pointerleave', () => {
    S.hover = null;
    draw();
  });
}
/* legenda com leitura no cursor */
function cursor(p, items, unit, dec) {
  const { c } = p;
  if (S.hover) {
    const X = p.x(S.hover.f);
    c.strokeStyle = C.ink2;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(X, p.T);
    c.lineTo(X, p.B);
    c.stroke();
  }
  p.end();
  let X = 14 + p.o.titleW + 18;
  c.font = '12px ' + FF;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const g = S.hover ? Math.max(0, Math.min(G.length - 1, Math.round(Math.log2(S.hover.f / 20) * D.PPO))) : -1;
  if (g >= 0) {
    const t = hz(G[g]);
    c.fillStyle = C.ink;
    c.fillText(t, X, 17);
    X += c.measureText(t).width + 16;
  }
  for (const [n, col, d, dash] of items) {
    const t = g >= 0 ? `${n} ${nf(d[g], dec || 0)}${unit}` : n,
      w = c.measureText(t).width + 36;
    if (X + w > p.R + 12) break;
    c.strokeStyle = col;
    c.lineWidth = 3;
    c.setLineDash(dash || []);
    c.beginPath();
    c.moveTo(X, 17);
    c.lineTo(X + 15, 17);
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = C.ink2;
    c.fillText(t, X + 20, 17);
    X += w;
  }
}
const deg = a => Float32Array.from(a, v => (v * 180) / Math.PI);
function reref(t, d) {
  if (t.externa) return deg(t.ph); // outro programa: a fase já vem com o atraso dele descontado
  return Float32Array.from(t.ph, (v, g) => (D.wrap(v - 2 * Math.PI * G[g] * (t.delay - d)) * 180) / Math.PI);
}
const vis = () => S.traces.filter(t => t.on);
const cen = {};
function range(list, span, key) {
  key = key || 'a';
  const v = [];
  list.forEach(t => {
    for (let g = 48; g < G.length - 48; g += 8)
      if (isFinite(t.mag[g]) && (!t.coh || t.coh[g] > 0.3)) v.push(t.mag[g]);
  });
  if (v.length) {
    v.sort((a, b) => a - b);
    const m = v[Math.floor(v.length * 0.6)];
    if (cen[key] === undefined || Math.abs(m - cen[key]) > 8) cen[key] = Math.round(m / 6) * 6;
  }
  const m = cen[key] || 0;
  return { y0: m - span * 0.6, y1: m + span * 0.4 };
}
function empty(p, t) {
  const { c } = p;
  c.fillStyle = C.ink2;
  c.font = '15px ' + FF;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let l = '',
    y = (p.T + p.B) / 2,
    out = [];
  for (const w of t.split(' ')) {
    if (c.measureText(l + ' ' + w).width > p.R - p.L - 20) {
      out.push(l);
      l = w;
    } else l = l ? l + ' ' + w : w;
  }
  out.push(l);
  out.forEach((q, i) => c.fillText(q, (p.L + p.R) / 2, y + (i - (out.length - 1) / 2) * 20));
}
function paint() {
  if (S.tab === 'tf') {
    if (S.mode !== 'mic' || !ctx) {
      drawCoh('cCoh');
      drawMag('cMag');
      drawPh('cPh');
    }
    if (tf) $('dMs').textContent = nf((tf.delay / fs) * 1000, 2);
  } else if (S.tab === 'live') paintLive();
  else if (S.tab === 'ir') drawIR();
  else if (S.tab === 'al') drawAlign();
  else if (S.tab === 'alvo') drawAlvo();
}
const noRef = p => {
  empty(
    p,
    S.mode === 'mic' && ctx
      ? 'Precisa de referência. Neste modo só há microfone.'
      : ctx
        ? 'Ligue o ruído para ver a curva.'
        : 'Inicie a medição ou a simulação em Conexão.',
  );
};
const blank = () => +$('blank').value / 100,
  mix = (L, f, list) => [
    ...(L ? [['Ao vivo', C.s1, f(L)]] : []),
    ...list.map(t => [t.name, colorOf(t), f(t), dashOf(t)]),
  ];
function drawCoh(id) {
  const L = S.live,
    list = vis(),
    p = plot(id, { title: 'Coerência (%)', y0: 0, y1: 100, step: 50 });
  if (!p) return;
  const f = t => t.coh.map(v => v * 100);
  list.forEach(t => p.line(f(t), colorOf(t), { dash: dashOf(t), w: 1.5 }));
  if (L) {
    const d = glide('coh', f(L));
    p.area(d, C.s1, 0.25);
    p.line(d, C.s1);
  } else if (!list.length) noRef(p);
  cursor(p, mix(L, f, list), '%');
}
function drawMag(id) {
  const L = S.live,
    list = vis(),
    min = blank(),
    p = plot(id, { title: 'Magnitude (dB)', ...range([...list, ...(L ? [L] : [])], 60, 'mag'), step: 6 });
  if (!p) return;
  list.forEach(t => p.line(t.mag, colorOf(t), { mask: t.coh, min, dash: dashOf(t) }));
  if (L) p.line(glide('mag', L.mag), C.s1, { mask: L.coh, min, w: 2.8 });
  else if (!list.length) noRef(p);
  cursor(
    p,
    mix(L, t => t.mag, list),
    ' dB',
    1,
  );
}
function drawPh(id) {
  const L = S.live,
    list = vis().filter(t => !t.noPhase),
    min = blank(),
    d0 = L ? L.delay : list[0]?.delay || 0,
    p = plot(id, { title: 'Fase (graus)', y0: -180, y1: 180, step: 90, zero: 1 });
  if (!p) return;
  list.forEach(t => p.line(reref(t, d0), colorOf(t), { mask: t.coh, min, wrap: 1, dash: dashOf(t) }));
  if (L) p.line(glide('ph', deg(L.ph), true), C.s1, { mask: L.coh, min, wrap: 1, w: 2.8 });
  else if (!list.length) noRef(p);
  cursor(
    p,
    mix(L, t => (t === L ? deg(L.ph) : reref(t, d0)), list),
    '°',
  );
}

/* ---------- página ao vivo ---------- */
const PANELS = {
  spec: 'Espectro',
  water: 'Espectrograma',
  spl: 'Nível',
  hist: 'Histórico de nível',
  feed: 'Microfonia',
  mag: 'Magnitude',
  ph: 'Fase',
  coh: 'Coerência',
  wave: 'Onda',
};
const CENAS = {
  culto: [
    ['spec', 4, 2],
    ['spl', 2, 1],
    ['hist', 2, 1],
    ['water', 4, 1],
    ['feed', 2, 1],
  ],
  alinhar: [
    ['coh', 6, 1],
    ['mag', 6, 2],
    ['ph', 6, 1],
  ],
  mf: [
    ['spec', 6, 2],
    ['water', 4, 1],
    ['feed', 2, 1],
  ],
};
const off = () => S.spl ?? 0,
  unit = () => (S.spl === null ? 'dBFS' : 'dB');
let live = [],
  arrasta = null;
const cenaAtual = () => (['culto', 'alinhar', 'mf', 'meu'].includes(S.prefs.cena) ? S.prefs.cena : 'culto');
const layout = () => {
  const c = cenaAtual(),
    m = S.prefs.meu;
  return (c === 'meu' && Array.isArray(m) ? m : CENAS[c] || CENAS.culto).filter(
    q => Array.isArray(q) && PANELS[q[0]],
  );
};
function mexer(fn) {
  const l = layout().map(q => [...q]);
  fn(l);
  S.prefs.meu = l;
  S.prefs.cena = 'meu';
  persist();
  buildGrid();
}
function buildGrid() {
  const g = $('grade'),
    l = layout(),
    edit = $('montar').getAttribute('aria-pressed') === 'true';
  g.textContent = '';
  g.classList.toggle('montar', edit);
  live = [];
  document
    .querySelectorAll('[data-cena]')
    .forEach(b => b.setAttribute('aria-pressed', b.dataset.cena === cenaAtual()));
  $('pal').hidden = !edit;
  $('pal').textContent = '';
  if (edit) {
    $('pal').append(el('span', { className: 'muted', textContent: 'Clique para pôr ou tirar:' }));
    $('pal').lastChild.style.alignSelf = 'center';
    Object.keys(PANELS).forEach(k => {
      const on = l.some(q => q[0] === k),
        b = el('button', { textContent: PANELS[k] });
      b.setAttribute('aria-pressed', on);
      b.onclick = () =>
        mexer(m => {
          const i = m.findIndex(q => q[0] === k);
          i >= 0 ? m.splice(i, 1) : m.push([k, 3, 1]);
        });
      $('pal').append(b);
    });
  }
  l.forEach(([k, w, h], i) => {
    const d = el('div', { className: 'pn' }),
      it = { k, d };
    d.style.gridColumn = `span ${w}`;
    d.style.gridRow = `span ${h}`;
    if (k === 'spl') {
      it.v = el('div', { className: 'nv', textContent: '–' });
      it.u = el('span', { className: 'muted' });
      it.eq = el('b', { textContent: '–' });
      it.mx = el('b', { textContent: '–' });
      it.c = el('b', { textContent: '–' });
      const z = el('button', { className: 'link', textContent: 'Zerar' });
      z.onclick = () => {
        if (sp) sp.resetLeq();
      };
      const lim = el('input', {
        type: 'number',
        min: 60,
        max: 120,
        value: S.prefs.lim || '',
        placeholder: '–',
        ariaLabel: 'Limite em dB(A)',
      });
      lim.style.width = '68px';
      lim.style.marginLeft = '8px';
      lim.onchange = () => {
        S.prefs.lim = +lim.value || null;
        persist();
      };
      it.lim = el('div', {}, el('span', { className: 'muted small', textContent: 'Limite' }), lim);
      d.append(
        el(
          'div',
          { className: 'body' },
          it.v,
          it.u,
          el(
            'div',
            { className: 'trio' },
            el('div', {}, it.eq, el('span', { className: 'muted small', textContent: 'Média' })),
            el('div', {}, it.mx, el('span', { className: 'muted small', textContent: 'Máximo' })),
            el('div', {}, it.c, el('span', { className: 'muted small', textContent: 'em C' })),
            it.lim,
            z,
          ),
        ),
      );
    } else if (k === 'feed') {
      it.b = el('div', { className: 'body' });
      it.b.style.justifyContent = 'flex-start';
      d.append(it.b);
    } else {
      it.cv = el('canvas', { ariaLabel: PANELS[k] });
      d.append(it.cv);
      if (!['hist', 'wave'].includes(k)) bindHover(it.cv);
    }
    if (edit) {
      const mk = (t, f, a) => {
        const b = el('button', { textContent: t });
        if (a) b.ariaLabel = a;
        b.onclick = e => {
          e.stopPropagation();
          mexer(f);
        };
        return b;
      };
      d.append(
        el(
          'div',
          { className: 'ed' },
          el('b', { textContent: PANELS[k] }),
          el(
            'div',
            {},
            mk(
              '←',
              m => {
                if (i) m.splice(i - 1, 0, m.splice(i, 1)[0]);
              },
              'Mover para antes',
            ),
            mk(
              '→',
              m => {
                m.splice(i + 1, 0, m.splice(i, 1)[0]);
              },
              'Mover para depois',
            ),
            mk('Largura', m => {
              m[i][1] = { 2: 3, 3: 4, 4: 6, 6: 2 }[w] || 3;
            }),
            mk('Altura', m => {
              m[i][2] = h === 1 ? 2 : 1;
            }),
            mk('Tirar', m => {
              m.splice(i, 1);
            }),
          ),
        ),
      );
      d.draggable = true;
      d.ondragstart = e => {
        arrasta = i;
        d.classList.add('move');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', k);
      };
      d.ondragend = () => {
        arrasta = null;
        d.classList.remove('move');
      };
      d.ondragover = e => {
        if (arrasta !== null) {
          e.preventDefault();
          d.classList.add('alvo');
        }
      };
      d.ondragleave = () => d.classList.remove('alvo');
      d.ondrop = e => {
        e.preventDefault();
        d.classList.remove('alvo');
        const a = arrasta;
        if (a !== null && a !== i) mexer(m => m.splice(i, 0, m.splice(a, 1)[0]));
      };
    }
    g.append(d);
    live.push(it);
  });
  if (!l.length)
    g.append(
      el('p', {
        className: 'muted',
        textContent: 'Página vazia. Clique em Montar página e escolha os gráficos.',
      }),
    );
  domT = 0;
  draw();
}
function paintLive() {
  const now = performance.now(),
    slow = now - domT > 160;
  if (slow) domT = now;
  for (const it of live) {
    if (it.k === 'spec') drawSpec(it.cv);
    else if (it.k === 'water') drawWater(it.cv, now);
    else if (it.k === 'hist') drawHist(it.cv, now);
    else if (it.k === 'wave') drawWave(it.cv);
    else if (it.k === 'mag') drawMag(it.cv);
    else if (it.k === 'ph') drawPh(it.cv);
    else if (it.k === 'coh') drawCoh(it.cv);
    else if (slow) it.k === 'spl' ? showSpl(it) : showFeed(it);
  }
}
let hold = null,
  holdF = 0;
function drawSpec(cv) {
  const o = off(),
    y1 = S.spl === null ? 0 : 110,
    p = plot(cv, { title: `Espectro (${unit()})`, y0: y1 - 100, y1, step: 10 });
  if (!p) return;
  if (!sp) {
    empty(
      p,
      abrindo
        ? 'Abrindo o microfone. Se o Mac pedir, clique em Permitir.'
        : erroAudio || 'Medição parada. Clique em Medir.',
    );
    p.end();
    return;
  }
  const fr = +$('rFrac').value,
    raw = sp.curve(fr).map(v => v + o),
    d = glide('spec', raw),
    it = [['Agora', C.s1, raw]];
  p.area(d, C.s1, 0.55);
  p.line(d, C.s1, { w: 2.4 });
  if ($('rHold').getAttribute('aria-pressed') === 'true') {
    if (!hold || holdF !== fr) {
      hold = raw.slice();
      holdF = fr;
    }
    for (let g = 0; g < G.length; g++) hold[g] = Math.max(hold[g], raw[g]);
    p.line(hold, C.s2, { w: 1.6 });
    it.push(['Picos', C.s2, hold]);
  } else hold = null;
  if ($('rAlvo').getAttribute('aria-pressed') === 'true') {
    const lv = D.fitLevel(raw, alvoFn);
    if (lv !== null) {
      cen.al = cen.al === undefined || calm ? lv : cen.al + (lv - cen.al) * Math.min(1, dt / 400);
      const t = Float32Array.from(G, f => cen.al + alvoFn(f));
      p.line(t, C.alvo, { dash: [6, 5], w: 2 });
      it.push(['Target', C.alvo, t, [4, 3]]);
    }
  }
  cursor(p, it, ' ' + unit(), 1);
}
/* espectrograma: tempo desce, frequência alinhada com o espectro */
const WR = 256,
  wcv = document.createElement('canvas');
wcv.width = G.length;
wcv.height = WR;
const wx = wcv.getContext('2d');
let wi = 0,
  wt = 0,
  wTop = -40;
const LUT = (() => {
  const s = [
      [0, 23, 12, 18],
      [0.3, 82, 24, 48],
      [0.58, 178, 52, 58],
      [0.8, 244, 120, 78],
      [1, 255, 236, 196],
    ],
    a = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let k = 0;
    while (k < s.length - 2 && v > s[k + 1][0]) k++;
    const q = (v - s[k][0]) / (s[k + 1][0] - s[k][0]);
    for (let j = 0; j < 3; j++) a[i * 3 + j] = s[k][j + 1] + q * (s[k + 1][j + 1] - s[k][j + 1]);
  }
  return a;
})();
function waterRow(now) {
  const d = sp.curve(24),
    im = wx.createImageData(G.length, 1);
  let m = -200;
  for (const v of d) if (v > m) m = v;
  wTop = Math.max(-75, m > wTop ? wTop + (m - wTop) * 0.3 : wTop - 0.03);
  for (let g = 0; g < G.length; g++) {
    const i = Math.max(0, Math.min(255, Math.round(((d[g] - wTop + 50) / 50) * 255))) * 3;
    im.data[g * 4] = LUT[i];
    im.data[g * 4 + 1] = LUT[i + 1];
    im.data[g * 4 + 2] = LUT[i + 2];
    im.data[g * 4 + 3] = 255;
  }
  wi = (wi + 1) % WR;
  wx.putImageData(im, 0, WR - 1 - wi);
  wt = now;
}
function drawWater(cv, now) {
  const p = plot(cv, { title: 'Espectrograma (últimos 24 s)', y0: 0, y1: 1, step: 1, noY: 1, noX: 1 });
  if (!p) return;
  const { c } = p;
  if (!sp) {
    empty(p, 'O histórico do espectro aparece aqui.');
    p.end();
    return;
  }
  const s = WR - 1 - wi,
    rh = (p.B - p.T) / (WR - 1),
    o = Math.min(1, (now - wt) / 94) * rh,
    x0 = p.L,
    w = p.R - p.L;
  c.imageSmoothingEnabled = true;
  c.drawImage(wcv, 0, s, G.length, 1, x0, p.T, w, o + 1);
  c.drawImage(wcv, 0, s, G.length, WR - s, x0, p.T + o, w, (WR - s) * rh);
  if (s > 0) c.drawImage(wcv, 0, 0, G.length, s, x0, p.T + o + (WR - s) * rh - 0.5, w, s * rh);
  if (S.hover) {
    const X = p.x(S.hover.f);
    c.strokeStyle = C.ink;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(X, p.T);
    c.lineTo(X, p.B);
    c.stroke();
  }
  p.end();
  if (S.hover) {
    c.fillStyle = C.ink;
    c.font = '12px ' + FF;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(hz(S.hover.f), 14 + p.o.titleW + 18, 17);
  }
}
function drawHist(cv, now) {
  const y1 = S.spl === null ? 0 : 110,
    p = plot(cv, {
      title: `Nível em A, 2 minutos (${unit()})`,
      log: false,
      x0: -120,
      x1: 0,
      ticks: [-120, -90, -60, -30, 0],
      nomes: ['2 min', '1:30', '1 min', '30 s', 'agora'],
      y0: y1 - 70,
      y1,
      step: 10,
    });
  if (!p) return;
  const { c } = p,
    o = off();
  if (S.prefs.lim && S.spl !== null) {
    const Y = p.y(S.prefs.lim);
    c.strokeStyle = C.crit;
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]);
    c.beginPath();
    c.moveTo(p.L, Y);
    c.lineTo(p.R, Y);
    c.stroke();
    c.setLineDash([]);
  }
  c.strokeStyle = C.s1;
  c.lineWidth = 2;
  c.lineJoin = 'round';
  c.beginPath();
  let pen = 0;
  for (const [t, v] of hist) {
    const s = (t - now) / 1000;
    if (s < -122) continue;
    const X = p.x(s),
      Y = p.y(Math.max(y1 - 75, v + o));
    pen++ ? c.lineTo(X, Y) : c.moveTo(X, Y);
  }
  c.stroke();
  p.end();
}
function drawWave(cv) {
  const p = plot(cv, {
    title: 'Onda do microfone (ms)',
    log: false,
    x0: 0,
    x1: 30,
    ticks: [0, 10, 20, 30],
    y0: -1,
    y1: 1,
    step: 0.5,
    dec: 1,
    zero: 1,
  });
  if (!p) return;
  if (!ring) {
    p.end();
    return;
  }
  const n = Math.round(0.03 * fs),
    a = ring.read('mic', ring.head, n * 2);
  let k = 0;
  for (let i = 1; i < n; i++)
    if (a[i - 1] < 0 && a[i] >= 0) {
      k = i;
      break;
    }
  let m = 1e-6;
  for (const v of a) m = Math.max(m, Math.abs(v));
  const z = Math.min(1, m),
    { c } = p;
  c.strokeStyle = C.s1;
  c.lineWidth = 1.8;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const X = p.x((i / fs) * 1000),
      Y = p.y((a[k + i] / z) * 0.9);
    i ? c.lineTo(X, Y) : c.moveTo(X, Y);
  }
  c.stroke();
  p.end();
  c.fillStyle = C.ink2;
  c.font = '12px ' + FF;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.fillText(`Pico ${nf(db(m), 0)} dBFS, ampliado`, 14 + p.o.titleW + 18, 17);
}
function showSpl(it) {
  if (!sp) return;
  const l = sp.levels(),
    o = off(),
    v = l.A + o,
    over = S.spl !== null && S.prefs.lim && v > S.prefs.lim;
  it.v.textContent = nf(v, 1);
  it.v.classList.toggle('over', !!over);
  it.u.textContent = over ? `Acima do limite de ${S.prefs.lim} dB` : unit() + '(A), resposta rápida';
  it.eq.textContent = nf(l.LAeq + o, 1);
  it.mx.textContent = nf(l.max + o, 1);
  it.c.textContent = nf(l.C + o, 1);
  it.lim.hidden = S.spl === null;
}
/* picos estreitos que persistem no tempo */
function trackPeaks(now) {
  const f = sp.bands(24),
    N = 12,
    k = [];
  for (let i = 2; i < f.length - 2; i++) {
    if (f[i].f < 80 || f[i].db < f[i - 1].db || f[i].db < f[i + 1].db || f[i].db < -80) continue;
    let s = 0,
      n = 0;
    for (let j = Math.max(0, i - N); j <= Math.min(f.length - 1, i + N); j++)
      if (Math.abs(j - i) > 2) {
        s += f[j].db;
        n++;
      }
    const pr = f[i].db - s / n;
    if (pr > 8) k.push({ f: f[i].f, pr });
  }
  peaks = k
    .map(q => {
      const o = peaks.find(z => Math.abs(Math.log2(z.f / q.f)) < 0.05);
      return { f: q.f, pr: q.pr, t0: o ? o.t0 : now, seen: now };
    })
    .concat(peaks.filter(o => now - o.seen < 300 && !k.some(q => Math.abs(Math.log2(o.f / q.f)) < 0.05)))
    .sort((a, b) => b.pr - a.pr)
    .slice(0, 5);
}
function showFeed(it) {
  const b = it.b,
    now = performance.now(),
    top = peaks.find(q => q.pr > 14 && now - q.t0 > 700);
  b.textContent = '';
  b.append(el('h3', { textContent: 'Microfonia' }));
  if (!sp || !peaks.length) {
    b.append(
      el('p', {
        className: 'muted',
        textContent: sp ? 'Nenhuma frequência se destacando.' : 'Frequências suspeitas aparecem aqui.',
      }),
    );
    return;
  }
  b.append(
    el('div', { className: 'mic1', textContent: hz((top || peaks[0]).f) }),
    el('p', {
      className: 'small ' + (top ? '' : 'muted'),
      textContent: top
        ? `Possível microfonia, há ${nf((now - top.t0) / 1000, 1)} s. Uma nota longa também aparece assim.`
        : 'Pico mais destacado agora.',
    }),
  );
  peaks.slice(0, 4).forEach(q => {
    const i = el('i');
    i.style.width = Math.min(100, q.pr * 2.6) + '%';
    b.append(
      el(
        'div',
        { className: 'pkr' },
        el('span', { textContent: hz(q.f) }),
        i,
        el('span', { textContent: '+' + nf(q.pr, 0) + ' dB' }),
      ),
    );
  });
}
function drawIR() {
  const win = +$('irWin').value,
    lin = $('irSc').value === 'lin',
    st = win / 10,
    ticks = [];
  for (let v = 0; v <= win + 1e-9; v += st) ticks.push(v);
  const p = plot('cIr', {
    title: lin ? 'Impulso (ms depois da chegada)' : 'Energia no tempo (dB, ms depois da chegada)',
    log: false,
    x0: -win * 0.05,
    x1: win,
    ticks,
    y0: lin ? -1 : -60,
    y1: lin ? 1 : 3,
    step: lin ? 0.5 : 10,
    dec: lin ? 1 : 0,
  });
  if (!p) return;
  if (!irT) {
    empty(
      p,
      S.mode === 'mic' && ctx
        ? 'Precisa de referência. Neste modo só há microfone.'
        : 'Faça uma varredura ou clique em Achar atraso.',
    );
    p.end();
    return;
  }
  const { c } = p,
    t = irT.t,
    n = t.n,
    env = i => Math.hypot(t.re[(i + n) % n], t.im[(i + n) % n]),
    pk = env(Math.round(irT.delay)),
    W = Math.round(p.R - p.L);
  c.strokeStyle = C.s1;
  c.lineWidth = 1.5;
  c.beginPath();
  for (let i = 0; i <= W; i++) {
    const a = irT.delay + (p.inv(p.L + i) * fs) / 1000,
      b = irT.delay + (p.inv(p.L + i + 1) * fs) / 1000;
    let hi = -Infinity,
      lo = Infinity;
    for (let k = Math.floor(a); k <= Math.max(Math.floor(a), Math.floor(b)); k++) {
      const v = lin ? t.re[(k + n) % n] / pk : env(k) / pk;
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
    const Y = p.y(lin ? hi : 20 * Math.log10(hi + 1e-9));
    i ? c.lineTo(p.L + i, Y) : c.moveTo(p.L, Y);
    if (lin) c.lineTo(p.L + i, p.y(lo));
  }
  c.stroke();
  p.end();
}
