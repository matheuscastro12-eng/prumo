/* ---------- curva target e EQ ---------- */
const clone = a => a.map(p => [p[0], p[1]]);
const HF = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
  mkp = v => HF.map((f, i) => [f, v[i]]);
const PRE = {
  Plano: mkp([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  'Voz e banda': mkp([6, 6, 4, 1.5, 0, 0, 0, -1, -2.5, -5]),
  'Só fala': mkp([-8, -4, 0, 0, 0, 0, 0, -1, -3, -6]),
  'Grave cheio': mkp([10, 9, 6, 2, 0.5, 0, 0, -1, -3, -6]),
};
let alvoPts = clone(PRE['Voz e banda']),
  alvoFn = D.pointsFn(alvoPts),
  pega = -1,
  eqT = 0,
  eT0 = 0,
  tilt = 0;
function setAlvo(p, nome) {
  const q = p
    .filter(x => Array.isArray(x) && isFinite(x[0]) && isFinite(x[1]) && x[0] > 0)
    .map(x => [+x[0], Math.max(-15, Math.min(15, +x[1]))])
    .sort((a, b) => a[0] - b[0]);
  if (q.length < 3) return;
  alvoPts = q;
  alvoFn = D.pointsFn(q);
  S.prefs.alvo = clone(q);
  S.prefs.alvoN = nome;
  const b = $('prs');
  b.textContent = '';
  [...Object.keys(PRE), ...(PRE[nome] ? [] : [nome])].forEach(n => {
    const k = el('button', { textContent: n });
    k.setAttribute('aria-pressed', n === nome);
    k.onclick = () => {
      if (PRE[n]) setAlvo(PRE[n], n);
      eqRes = null;
      $('eRes').textContent = '';
      persist();
    };
    b.append(k);
  });
  draw();
}
function fillET() {
  const s = $('eT'),
    v = s.value;
  s.textContent = '';
  if (S.mode !== 'mic') s.append(el('option', { value: 'tf', textContent: 'Ao vivo, com referência' }));
  s.append(el('option', { value: 'mic', textContent: 'Ao vivo, só microfone' }));
  S.traces.forEach(t => s.append(el('option', { value: t.id, textContent: 'Guardada: ' + t.name })));
  s.value = v;
  if (s.selectedIndex < 0) s.selectedIndex = 0;
  $('micOpt').hidden = s.value !== 'mic';
}
function medida() {
  const v = $('eT').value;
  if (v === 'tf') return S.live;
  if (v !== 'mic') return byId(v) || null;
  if (!sp || quiet || sp.slowSecs < 0.8) return null;
  const mag = sp.curve(12, true),
    coh = new Float32Array(G.length);
  let mx = -200;
  for (const q of mag) mx = Math.max(mx, q);
  for (let g = 0; g < G.length; g++) {
    const w = noise ? noise[g] + 10 * Math.log10(3 / 12) : -200;
    coh[g] = mag[g] < mx - 55 ? 0 : Math.max(0, 1 - Math.pow(10, (w - mag[g]) / 10));
  }
  return { mag, coh, noPhase: true, delay: 0, mic: true };
}
function micDesc() {
  $('micTx').textContent = quiet
    ? 'Medindo o silêncio. Não faça barulho.'
    : noise
      ? 'Silêncio medido: as faixas tomadas pelo ruído ambiente ficam de fora.'
      : 'Use ruído rosa como fonte. Meça o silêncio antes, para o app ignorar o que é ruído da sala.';
}
function refUI() {
  fillET();
  if (S.mode === 'mic') $('eT').value = 'mic';
  $('micOpt').hidden = $('eT').value !== 'mic';
  $('notaREF').hidden = !(ctx && S.mode === 'mic');
}
function drawAlvo() {
  const t = medida(),
    v = $('eT').value,
    now = performance.now();
  $('eMv').textContent = $('eM').value + ' dB';
  const p = plot('cEq', { title: 'Medição e target (dB)', y0: -24, y1: 18, step: 6, zero: 1 });
  if (!p) return;
  const { c } = p,
    fn = alvoFn,
    tg = Float32Array.from(G, fn),
    it = [];
  let df = null,
    lv = null;
  if (t) {
    const s = D.smoothDb(t.mag, 6);
    lv = D.fitLevel(s, fn, t.coh);
    if (lv !== null) {
      const raw = s.map(q => q - lv),
        d = v === 'mic' || v === 'tf' ? glide('alvo' + v, raw) : raw,
        min = 0.5;
      p.area(d, C.s1, 0.3);
      p.line(d, C.s1, { mask: t.coh, min, w: 2.8 });
      it.push(['Medida', C.s1, raw]);
      if (eqRes) {
        const q = raw.map(
          (z, g) => z + eqRes.bands.reduce((a, b) => a + D.peakGain(G[g], b.f, b.gain, b.q, 48000), 0),
        );
        p.line(q, C.s2, { mask: t.coh, min, w: 2 });
        it.push(['Previsão com EQ', C.s2, q]);
      }
      df = raw.map((z, g) => (t.coh[g] < min ? NaN : z - tg[g]));
    }
  }
  p.line(tg, C.alvo, { w: 2.4, dash: [7, 5] });
  it.push(['Target', C.alvo, tg, [4, 3]]);
  alvoPts.forEach((q, i) => {
    if (q[0] < 20 || q[0] > 20000 || alvoPts.length > 14) return;
    c.beginPath();
    c.arc(p.x(q[0]), p.y(q[1]), i === pega ? 9 : 6.5, 0, 7);
    c.fillStyle = C.alvo;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = C.plot;
    c.stroke();
  });
  if (!t) {
    c.save();
    c.translate(0, (p.B - p.T) * 0.3);
    empty(
      p,
      quiet
        ? 'Medindo o silêncio…'
        : v === 'tf' || v === 'mic'
          ? ctx
            ? 'Ligue o ruído para comparar com o target.'
            : 'Inicie a medição em Conexão. Enquanto isso, desenhe seu target.'
          : 'Escolha uma medição.',
    );
    c.restore();
  }
  cursor(p, it, ' dB', 1);
  $('cEq')._p = p;
  drawDif(df);
  if (now - eT0 > 200) {
    eT0 = now;
    nota(df);
    if (v === 'mic' && sp && !quiet && $('slow').value === 'inf')
      $('micTx').textContent =
        `Média de ${nf(sp.slowSecs, 0)} s. ` +
        (noise
          ? 'Continue andando devagar pela área do público.'
          : 'Meça o silêncio antes para mais confiança.');
  }
}
const faixa = () => {
  const a = +$('eF1').value || 60,
    b = +$('eF2').value || 12000;
  return [Math.max(20, Math.min(a, b)), Math.min(20000, Math.max(a, b))];
};
function drawDif(d) {
  const p = plot('cDif', {
    title: 'Diferença: sobra acima do zero, falta abaixo (dB)',
    y0: -12,
    y1: 12,
    step: 6,
    zero: 1,
  });
  if (!p) return;
  const { c } = p,
    [a, b] = faixa();
  c.fillStyle = 'rgba(251,238,230,.05)';
  c.fillRect(p.x(a), p.y(3), p.x(b) - p.x(a), p.y(-3) - p.y(3));
  if (d)
    for (let i = -17; i <= 13; i++) {
      const f = 1000 * Math.pow(2, i / 3),
        x0 = p.x(f / 1.1225),
        x1 = p.x(f * 1.1225);
      let s = 0,
        n = 0;
      for (let g = 0; g < G.length; g++)
        if (G[g] >= f / 1.1225 && G[g] < f * 1.1225 && isFinite(d[g])) {
          s += d[g];
          n++;
        }
      if (n < 6) continue;
      const v = Math.max(-12, Math.min(12, s / n)),
        Y = p.y(v),
        z = p.y(0);
      c.globalAlpha = f < a || f > b ? 0.3 : 1;
      c.fillStyle = v > 0 ? C.s1 : C.s2;
      c.beginPath();
      c.roundRect(x0 + 1, Math.min(Y, z), x1 - x0 - 2, Math.max(1, Math.abs(Y - z)), 3);
      c.fill();
      c.globalAlpha = 1;
    }
  cursor(p, d ? [['Diferença', C.ink2, d]] : [], ' dB', 1);
}
/* o prumo inclina para o lado que pesa: esquerda = grave demais, direita = agudo demais */
function nota(d) {
  let n = 0,
    ok = 0,
    l = 0,
    ln = 0,
    h = 0,
    hn = 0;
  const [a, b] = faixa();
  if (d)
    for (let g = 0; g < G.length; g++) {
      if (G[g] < a || G[g] > b || !isFinite(d[g])) continue;
      n++;
      if (Math.abs(d[g]) <= 3) ok++;
      if (G[g] < 300) {
        l += d[g];
        ln++;
      }
      if (G[g] > 3000) {
        h += d[g];
        hn++;
      }
    }
  const L = ln ? l / ln : 0,
    H = hn ? h / hn : 0;
  tilt = n ? Math.max(-32, Math.min(32, (L - H) * 3)) : 0;
  $('bob2').style.transform = $('bob').style.transform = `rotate(${tilt.toFixed(1)}deg)`;
  $('nota').textContent = n ? nf((ok / n) * 100, 0) : '–';
  $('notaT').textContent = !n
    ? 'da faixa a até 3 dB do target'
    : Math.abs(L - H) < 1.5
      ? 'da faixa a até 3 dB do target. Grave e agudo equilibrados.'
      : `da faixa a até 3 dB do target. O som pende para o ${L > H ? 'grave' : 'agudo'} em ${nf(Math.abs(L - H), 1)} dB.`;
}
function knob(v, a, b, log) {
  const q = log ? Math.log(v / a) / Math.log(b / a) : (v - a) / (b - a),
    g = -135 + 270 * Math.max(0, Math.min(1, q)),
    s = `<svg viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="22" fill="#472532"/><circle cx="27" cy="27" r="17" fill="#6d4655"/><path d="M27 12v11" stroke="#ffdf9e" stroke-width="3.500" stroke-linecap="round" transform="rotate(${g.toFixed(0)} 27 27)"/></svg>`;
  const d = document.createElement('div');
  d.innerHTML = s;
  return d;
}
function goEQ() {
  const t = medida(),
    r = $('eRes'),
    [f1, f2] = faixa();
  r.textContent = '';
  eqRes = null;
  if (!t) {
    r.append(el('p', { textContent: 'Ainda não há medição. Ligue o ruído ou escolha uma curva guardada.' }));
    return;
  }
  eqRes = D.suggestEQ(t, { f1, f2, fn: alvoFn, max: 4, maxCut: +$('eM').value });
  if (!eqRes.bands.length) {
    eqRes = null;
    r.append(el('div', { className: 'box ok', textContent: 'Nada que valha a pena cortar nesta faixa.' }));
  } else {
    eqRes.bands.forEach(b => {
      const c = (k, n, u) => {
        k.append(el('b', { textContent: n }), el('span', { textContent: u }));
        return k;
      };
      r.append(
        el(
          'div',
          { className: 'eqb' },
          c(knob(b.f, 20, 20000, 1), hz(b.f), 'Frequência'),
          c(knob(b.gain, -18, 18), nf(b.gain, 1) + ' dB', 'Ganho'),
          c(knob(b.q, 0.1, 10, 1), nf(b.q, 1), 'Q'),
        ),
      );
    });
    const ap = el('button', { textContent: 'Já apliquei' });
    ap.onclick = () => {
      eqRes = null;
      r.textContent = '';
      if (sp) sp.resetSlow();
      if (tf) tf.reset(tf.delay);
      S.live = null;
    };
    const erro = b => PRUMO.erroEQ(t, { f1, f2, fn: alvoFn }, eqRes.level, b),
      copia = el('button', { textContent: 'Copiar filtros', title: 'Texto no formato do REW e do AutoEq' });
    copia.onclick = () =>
      copiar(PRUMO.textoEQ(eqRes.bands)).then(
        () => say('Filtros copiados.'),
        () => say('Não consegui copiar os filtros.', 'warn'),
      );
    r.prepend(
      el(
        'div',
        { className: 'ganho' },
        el('span', { className: 'muted small', textContent: 'Sobra acima do target' }),
        el('b', { textContent: `${nf(erro([]), 1)} → ${nf(erro(eqRes.bands), 1)} dB` }),
      ),
    );
    r.append(
      el('div', { className: 'row' }, copia, ap),
      el('p', {
        className: 'small muted',
        textContent:
          'Aplique no EQ da saída, todos em sino. O app só sugere cortes: vale estreito costuma ser reflexão, e reforçar ali gasta potência sem preencher o buraco.',
      }),
    );
  }
  if (!t.noPhase && $('slow').value !== 'inf')
    r.append(
      el('p', {
        className: 'small muted',
        textContent: 'Uma posição só engana. Confirme com a média de 4 a 6 lugares.',
      }),
    );
  draw();
}
$('eGo').onclick = () => {
  goEQ();
  $('eRes').scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
};
$('eM').oninput = draw;
['eF1', 'eF2'].forEach(i => ($(i).oninput = draw));
$('eT').onchange = () => {
  eqRes = null;
  $('eRes').textContent = '';
  $('micOpt').hidden = $('eT').value !== 'mic';
  draw();
};
$('zera').onclick = () => {
  if (sp) sp.resetSlow();
};
$('quieto').onclick = () => {
  if (!sp) {
    say('Inicie a medição em Conexão.', 'warn');
    return;
  }
  genOff();
  $('quieto').disabled = true;
  quiet = { until: performance.now() + 5000 };
  setTimeout(() => {
    if (sp && quiet) {
      sp.slow = Infinity;
      sp.resetSlow();
    }
  }, 700);
  micDesc();
  draw();
};
$('guardaMic').onclick = () => {
  const t = medida();
  if (!t) {
    say('Ainda não há medição para guardar.', 'warn');
    return;
  }
  addTrace(
    { ph: new Float32Array(G.length), ...t },
    (t.mic ? 'Microfone ' : 'Target ') + (S.traces.length + 1),
  );
};
$('impT').onclick = () => $('fT').click();
$('fT').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const p = D.parseCal(await f.text());
  if (!p) {
    say('Não reconheci este arquivo. Ele precisa ter linhas com frequência e dB.', 'bad');
    return;
  }
  const fn = D.calFn(p),
    z = fn(1000);
  setAlvo(
    HF.map(q => [q, fn(q) - z]),
    f.name.replace(/\.\w+$/, '').slice(0, 24),
  );
  persist();
};
(() => {
  const cv = $('cEq'),
    at = e => {
      const r = cv.getBoundingClientRect(),
        p = cv._p;
      let b = -1,
        d = 26;
      if (p)
        alvoPts.forEach((q, i) => {
          const k = Math.hypot(p.x(q[0]) - e.clientX + r.left, p.y(q[1]) - e.clientY + r.top);
          if (k < d) {
            d = k;
            b = i;
          }
        });
      return b;
    },
    põe = (i, v) => {
      const q = clone(alvoPts);
      q[i][1] = Math.round(Math.max(-12, Math.min(12, v)) * 2) / 2;
      setAlvo(q, 'Minha');
      eqRes = null;
      $('eRes').textContent = '';
      persist();
    };
  let arr = false;
  cv.addEventListener('pointerdown', e => {
    const i = at(e);
    if (i < 0) return;
    pega = i;
    arr = true;
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    if (!arr) {
      cv.style.cursor = at(e) >= 0 ? 'ns-resize' : '';
      return;
    }
    const p = cv._p,
      y = e.clientY - cv.getBoundingClientRect().top;
    põe(pega, p.o.y0 + ((p.B - y) / (p.B - p.T)) * (p.o.y1 - p.o.y0));
  });
  ['pointerup', 'pointercancel'].forEach(n =>
    cv.addEventListener(n, () => {
      arr = false;
      pega = -1;
      draw();
    }),
  );
  cv.addEventListener('keydown', e => {
    const n = alvoPts.length;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      pega = (Math.max(0, pega) + (e.key === 'ArrowRight' ? 1 : n - 1)) % n;
    } else if (pega >= 0 && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))
      põe(pega, alvoPts[pega][1] + (e.key === 'ArrowUp' ? 0.5 : -0.5));
    else return;
    e.preventDefault();
    draw();
  });
  cv.addEventListener('blur', () => {
    pega = -1;
    draw();
  });
})();
/* ---------- conexão: desenho da ligação ---------- */
const modo = () => document.querySelector('[name=modo]:checked').value;
function wiring() {
  const m = modo(),
    i1 = $('micCh').value === '0',
    cable = (d, c) =>
      `<path d="${d}" fill="none" stroke="#1d0b12" stroke-width="9" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`,
    tx = (x, y, t, o = '') => `<text x="${x}" y="${y}" fill="#fbeee6" font-size="16" ${o}>${t}</text>`,
    mx = i1 ? 392 : 446,
    rx = i1 ? 446 : 392;
  const src = m === 'mic' ? tx(640, 40, 'A fonte pode ser a mesa, o Mac ou um celular') : '';
  $('lig').innerHTML = `<svg viewBox="0 0 1040 300" role="img" aria-label="Esquema de ligação dos cabos">
  <g><rect x="70" y="96" width="26" height="86" rx="8" fill="#170c12"/><rect x="76" y="40" width="14" height="62" rx="5" fill="#2d1620"/><rect x="78" y="40" width="4" height="62" fill="#8d5f6e"/><rect x="74" y="96" width="6" height="86" rx="3" fill="#6d4655"/></g>${tx(42, 214, 'Microfone')}${tx(42, 236, 'de medição', 'opacity=".75"')}
  <g><rect x="340" y="92" width="270" height="96" rx="13" fill="#e9d9d0"/><rect x="347" y="99" width="256" height="82" rx="8" fill="#170c12"/>${[392, 446].map(x => `<circle cx="${x}" cy="138" r="21" fill="#6d4655"/><circle cx="${x}" cy="138" r="15" fill="#170c12"/>`).join('')}<circle cx="505" cy="146" r="12" fill="#6d4655"/><circle cx="541" cy="146" r="12" fill="#6d4655"/><circle cx="578" cy="146" r="12" fill="#6d4655"/><path d="M505 146l-5-9M541 146l5-9M578 146l-4-9" stroke="#ffdf9e" stroke-width="3" stroke-linecap="round"/><text x="490" y="120" fill="#fbeee6" font-size="13" font-weight="700">UMC202HD</text></g>
  <g><path d="M800 188l26-96h178l26 96z" fill="#e9d9d0"/><path d="M812 180l22-80h162l22 80z" fill="#170c12"/>${Array.from({ length: 9 }, (_, i) => `<rect x="${838 + i * 18}" y="142" width="3" height="32" fill="#6d4655"/><rect x="${833 + i * 18}" y="${146 + ((i * 7) % 18)}" width="13" height="9" rx="2" fill="#fbeee6"/>`).join('')}<rect x="872" y="107" width="86" height="25" rx="4" fill="#1fa99c"/></g>${tx(836, 214, 'Mesa 01V96')}${tx(836, 236, 'canal livre, sem EQ', 'opacity=".75"')}
  ${cable(`M83 40C83 -8 250 -4 300 40S${mx - 40} 60 ${mx} 138`, '#f4694b')}${tx(168, 74, `XLR na entrada ${i1 ? 1 : 2}`)}
  ${m !== 'mic' ? cable('M610 112C690 60 740 60 818 128', '#ffdf9e') + tx(640, 58, 'Saída 1 para a mesa') : src}
  ${m === 'cabo' ? cable(`M610 168C680 178 690 262 590 266S${rx} 250 ${rx} 138`, '#1fa99c') + tx(600, 290, `Saída 2 volta na entrada ${i1 ? 2 : 1}: é a referência`) : tx(340, 232, m === 'int' ? 'A referência fica dentro do app' : 'Sem referência', 'opacity=".75"')}</svg>`;
}
$('micCh').addEventListener('change', wiring);
/* ---------- controles da página ao vivo ---------- */
document.querySelectorAll('[data-cena]').forEach(
  b =>
    (b.onclick = () => {
      if (b.dataset.cena === 'meu' && !S.prefs.meu) S.prefs.meu = layout().map(q => [...q]);
      S.prefs.cena = b.dataset.cena;
      persist();
      buildGrid();
    }),
);
const liga = b => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
$('montar').onclick = () => {
  liga($('montar'));
  $('montar').textContent = $('montar').getAttribute('aria-pressed') === 'true' ? 'Pronto' : 'Montar página';
  buildGrid();
};
['rHold', 'rAlvo'].forEach(
  i =>
    ($(i).onclick = () => {
      liga($(i));
      draw();
    }),
);
$('rFrac').onchange = draw;
$('tela').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else
    document.documentElement
      .requestFullscreen()
      .catch(() => say('O Chrome não liberou a tela cheia.', 'warn'));
};
document.addEventListener('fullscreenchange', () => {
  const f = !!document.fullscreenElement;
  document.body.classList.toggle('foco', f);
  $('tela').textContent = f ? 'Sair da tela cheia' : 'Tela cheia';
  draw();
});
document.fonts.load('12px Archivo').then(draw);
