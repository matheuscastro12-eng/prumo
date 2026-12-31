(function () {
  'use strict';
  const $ = id => document.getElementById(id),
    D = window.DSP,
    G = D.GRID;
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const C = {};
  [
    '--alvo',
    '--bg',
    '--line',
    '--plot',
    '--grid',
    '--axis',
    '--ink',
    '--ink2',
    '--good',
    '--warn',
    '--crit',
    '--s1',
    '--s2',
    '--s3',
    '--s4',
    '--s5',
    '--s6',
    '--s7',
  ].forEach(k => (C[k.slice(2)] = css(k)));
  const COLORS = [C.s2, C.s3, C.s4, C.s5, C.s6, C.s7],
    MAXTR = 12,
    KEY = 'prumo.v1';
  const nf = (v, d) =>
    isFinite(v) ? v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
  const hz = f => (f >= 1000 ? nf(f / 1000, f >= 9950 ? 1 : 2) + ' kHz' : nf(f, f < 100 ? 1 : 0) + ' Hz');
  const el = (t, p, ...k) => {
    const e = Object.assign(document.createElement(t), p || {});
    e.append(...k);
    return e;
  };

  /* no app de Mac existe window.prumoApp; no navegador, não */
  const APP = window.prumoApp || null,
    QUEM = APP ? 'Prumo' : 'Chrome';

  const S = {
    tab: 'con',
    traces: [],
    arrivals: [],
    live: null,
    frozen: false,
    spl: null,
    cal: null,
    calName: '',
    hover: null,
    center: 0,
    id: 1,
    prefs: {},
  };
  let ctx = null,
    stream = null,
    node = null,
    ring = null,
    tf = null,
    sp = null,
    timer = null,
    fs = 48000,
    gen = null,
    genT = 0,
    genGain = null,
    demo = null,
    refInternal = false,
    rec = null,
    meter = { m: 0, r: 0, eq: 0, n: 0 },
    lastData = 0,
    irT = null,
    acRows = null,
    eqRes = null,
    sweeping = false,
    pend = false,
    noise = null,
    quiet = null,
    peaks = [];
  const hist = [];

  /* ---------- mensagens ---------- */
  let apaga = 0;
  function say(t, k) {
    const s = $('status');
    clearTimeout(apaga);
    s.textContent = t || '';
    s.className = 'status' + (k ? ' ' + k : '');
    if (t && !k) apaga = setTimeout(() => say(''), 8000); // aviso comum some; alerta fica
  }

  /* ---------- persistência ---------- */
  const pack = t => ({
    ...t,
    mag: Array.from(t.mag, v => (isFinite(v) ? +v.toFixed(2) : null)),
    ph: Array.from(t.ph, v => +v.toFixed(3)),
    coh: Array.from(t.coh, v => +v.toFixed(3)),
  });
  const arr = a => Float32Array.from(a, v => (v === null ? NaN : v));
  function unpack(t) {
    if (
      !t ||
      !Array.isArray(t.mag) ||
      t.mag.length !== G.length ||
      !Array.isArray(t.ph) ||
      t.ph.length !== G.length ||
      !Array.isArray(t.coh) ||
      t.coh.length !== G.length
    )
      throw 0;
    return {
      id: S.id++,
      name: String(t.name || 'Curva').slice(0, 60),
      mag: arr(t.mag),
      ph: arr(t.ph),
      coh: arr(t.coh),
      delay: +t.delay || 0,
      noPhase: !!t.noPhase,
      externa: !!t.externa,
      on: t.on !== false,
      slot: 0,
    };
  }
  const session = () => ({
    app: 'prumo',
    v: 1,
    traces: S.traces.map(pack),
    arrivals: S.arrivals,
    spl: S.spl,
    cal: S.cal,
    calName: S.calName,
    prefs: S.prefs,
  });
  let saveT;
  function persist() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(session()));
      } catch (e) {
        say('Não consegui guardar as curvas neste Mac. Use Salvar sessão.', 'warn');
      }
    }, 400);
  }
  function restore(o) {
    if (!o || o.app !== 'prumo') throw 0;
    const tr = (o.traces || []).slice(0, MAXTR).map(unpack);
    const ar = (o.arrivals || [])
      .filter(a => a && isFinite(a.ms))
      .map(a => ({ name: String(a.name).slice(0, 60), ms: +a.ms, main: !!a.main }));
    /* só troca a sessão atual depois de ler o arquivo inteiro */
    S.traces = [];
    tr.forEach(t => {
      t.slot = freeSlot();
      S.traces.push(t);
    });
    S.arrivals = ar;
    S.spl = isFinite(o.spl) && o.spl !== null ? +o.spl : null;
    S.cal = Array.isArray(o.cal) && o.cal.length >= 3 ? o.cal.map(p => [+p[0], +p[1]]) : null;
    S.calName = String(o.calName || '');
    S.prefs = o.prefs || {};
  }
  const freeSlot = () => {
    for (let i = 0; i < MAXTR; i++) if (!S.traces.some(t => t.slot === i)) return i;
    return -1;
  };
  const colorOf = t => COLORS[t.slot % 6],
    dashOf = t => (t.slot >= 6 ? [7, 4] : []);

  /* ---------- áudio ---------- */
  const WORK = `registerProcessor('cap',class extends AudioWorkletProcessor{constructor(){super();this.n=1024;this.a=new Float32Array(this.n);this.b=new Float32Array(this.n);this.p=0}process(i){const x=i[0];const l=x&&x[0]?x[0].length:128;for(let k=0;k<l;k++){this.a[this.p]=x&&x[0]?x[0][k]:0;this.b[this.p]=x&&x[1]?x[1][k]:0;if(++this.p===this.n){this.port.postMessage([this.a,this.b],[this.a.buffer,this.b.buffer]);this.a=new Float32Array(this.n);this.b=new Float32Array(this.n);this.p=0}}return true}})`;
  const SEMNOME = 'Nome aparece ao medir'; // o Chrome só revela o nome depois da permissão do microfone
  const isIface = l => /behringer|umc|um2|u-?phoria|uca|xenyx|usb audio|codec/i.test(l || '');
  const constraints = id => ({
    audio: {
      deviceId: id ? { exact: id } : undefined,
      channelCount: { ideal: 2 },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  async function listDevices(curIn, atual, nome) {
    if (S.prefs.inPick === 'Dispositivo sem nome') {
      delete S.prefs.inPick;
      persist();
    } // versão antiga guardava um nome vazio como escolha
    if (S.prefs.outPick === 'Dispositivo sem nome') {
      delete S.prefs.outPick;
      persist();
    }
    const ds = await navigator.mediaDevices.enumerateDevices(),
      fill = (sel, kind, cur, def) => {
        sel.textContent = '';
        if (def) sel.append(el('option', { value: '', textContent: def }));
        ds.filter(d => d.kind === kind && d.deviceId !== 'default').forEach(d =>
          sel.append(el('option', { value: d.deviceId, textContent: d.label || SEMNOME })),
        );
        sel.value = cur || '';
        if (sel.selectedIndex < 0) sel.selectedIndex = 0;
      };
    const wantIn =
      ds.find(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.label === S.prefs.inPick) ||
      ds.find(d => d.kind === 'audioinput' && d.deviceId !== 'default' && isIface(d.label));
    const wantOut =
      ds.find(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.label === S.prefs.outPick) ||
      (S.prefs.outPick === undefined &&
        ds.find(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && isIface(d.label)));
    fill($('inDev'), 'audioinput', curIn || wantIn?.deviceId || atual, null);
    fill($('outDev'), 'audiooutput', wantOut?.deviceId, 'Saída padrão do Mac');
    /* aberto como arquivo, o Chrome pode esconder nomes e ids mesmo com a permissão dada: mostra a entrada que está de fato aberta (a do Mac) */
    if (nome && !ds.some(d => d.kind === 'audioinput' && d.label && d.deviceId)) {
      $('inDev').textContent = '';
      $('inDev').append(
        el('option', {
          value: '',
          textContent: nome
            .replace(/^(default|padrão) - /i, '')
            .replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, ''),
        }),
      );
    }
  }
  let abrindo = false,
    erroAudio = '';
  async function start(isDemo, auto) {
    if (abrindo) return;
    abrindo = true;
    erroAudio = '';
    draw();
    if (ctx) await halt();
    $('start').disabled = $('demo').disabled = true;
    say('Abrindo o áudio…');
    try {
      if (!isDemo) {
        if (!navigator.mediaDevices?.getUserMedia) throw { name: 'NoAPI' };
        const so = $('inDev').selectedOptions[0],
          picked = so && S.prefs.inPick && so.textContent === S.prefs.inPick ? so.value : ''; // só fixa a entrada que a pessoa escolheu; senão procura a interface
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints(picked));
        } catch (e) {
          if (picked && e.name === 'OverconstrainedError')
            stream = await navigator.mediaDevices.getUserMedia(constraints(''));
          else throw e;
        }
        const cur = stream.getAudioTracks()[0].getSettings().deviceId;
        await listDevices(picked ? cur : '', cur, stream.getAudioTracks()[0].label);
        if (!picked && $('inDev').value && $('inDev').value !== cur) {
          stream.getTracks().forEach(t => t.stop());
          stream = await navigator.mediaDevices.getUserMedia(constraints($('inDev').value));
        }
      }
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'balanced' });
      APP?.medindo(true);
      fs = ctx.sampleRate;
      await ctx.resume();
      await ctx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(WORK)); // aberto como arquivo local, o Chrome recusa blob: aqui
      if (!isDemo && $('outDev').value) {
        if (!ctx.setSinkId) throw { name: 'NoSink' };
        await ctx.setSinkId($('outDev').value);
      }
      node = new AudioWorkletNode(ctx, 'cap', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
      });
      node.connect(ctx.destination); // saída sempre em silêncio; só mantém o processamento ativo
      const mg = ctx.createChannelMerger(2);
      mg.connect(node);
      genGain = ctx.createGain();
      genGain.gain.value = 0;
      S.mode = modo();
      refInternal = isDemo || S.mode !== 'cabo';
      if (isDemo) buildDemo(mg);
      else {
        const src = ctx.createMediaStreamSource(stream),
          sl = ctx.createChannelSplitter(2);
        src.connect(sl);
        sl.connect(mg, +$('micCh').value, 0);
        if (S.mode === 'cabo') sl.connect(mg, 1 - $('micCh').value, 1);
        else if (S.mode === 'int') genGain.connect(mg, 0, 1);
        genGain.connect(ctx.destination);
        stream.getAudioTracks()[0].addEventListener('ended', async () => {
          await halt();
          espelho();
          draw();
          say('A interface foi desconectada. Religue o cabo e clique em Iniciar.', 'bad');
        });
        S.prefs.micCh = $('micCh').value;
        S.prefs.modo = S.mode;
        persist();
      }
      ring = new D.Ring(1 << 19);
      tf = new D.DualFFT(fs);
      sp = new D.Spectrum(fs);
      applyCal();
      applyOpts();
      node.port.onmessage = e => {
        if (!ring) return;
        const [a, b] = e.data;
        ring.push(a, b);
        lastData = performance.now();
        pend = true;
        for (let i = 0; i < a.length; i++) {
          meter.m = Math.max(meter.m, Math.abs(a[i]));
          meter.r = Math.max(meter.r, Math.abs(b[i]));
          if (a[i] !== 0 && a[i] === b[i]) meter.eq++;
        }
        meter.n += a.length;
        if (rec) {
          rec.m.push(a);
          rec.r.push(b);
          rec.n += a.length;
          if (rec.n >= rec.want) {
            const r = rec;
            rec = null;
            r.done(r);
          }
        }
      };
      lastData = performance.now();
      timer = setInterval(tick, 100);
      hist.length = 0;
      peaks = [];
      noise = null;
      micDesc();
      refUI();
      demo = isDemo;
      $('demoTag').hidden = !isDemo;
      $('halt').disabled = $('genBtn').disabled = $('sw').disabled = false;
      say(
        isDemo
          ? 'Simulação pronta. Ligue o ruído.'
          : auto
            ? 'Medindo só o que o microfone ouve. O ruído está desligado.'
            : 'Pronto. Suba o nível aos poucos.',
      );
      if (!isDemo && S.spl !== null && S.prefs.splMic && S.prefs.splMic !== nomeEntrada())
        say(`O ajuste em dB SPL foi feito com ${S.prefs.splMic}. Refaça em Conexão.`, 'warn');
      showCheck(isDemo);
      telaAcesa(true);
      if (!auto) go(S.mode === 'mic' ? 'alvo' : 'live');
    } catch (e) {
      await halt();
      const n = e.name;
      say(
        n === 'NotAllowedError'
          ? `O ${QUEM} não tem acesso ao microfone. Libere em Ajustes do Sistema, Privacidade e Segurança, Microfone, e reabra o ${QUEM}.`
          : n === 'NotFoundError'
            ? 'Nenhuma entrada de áudio encontrada. Conecte a interface e tente de novo.'
            : n === 'NotReadableError'
              ? 'Outro programa está usando a interface. Feche-o e tente de novo.'
              : n === 'NoAPI' || n === 'NoSink'
                ? 'Este navegador não serve para medir. Abra o arquivo no Google Chrome.'
                : 'Não consegui abrir o áudio: ' + (e.message || n),
        'bad',
      );
    }
    $('start').disabled = $('demo').disabled = false;
    abrindo = false;
    if ($('status').classList.contains('bad') && !ctx) {
      erroAudio = $('status').textContent;
      if (APP && /acesso ao microfone/.test(erroAudio))
        $('status').append(
          el('button', { textContent: 'Abrir Ajustes', onclick: () => APP.ajustesMicrofone() }),
        );
    }
    espelho();
    draw();
  }
  async function halt() {
    clearInterval(timer);
    timer = null;
    if (gen) {
      try {
        gen.stop();
      } catch (e) {}
      gen = null;
    }
    if (rec) {
      rec = null;
    }
    clearTimeout(religa);
    if (sweeping) $('swInfo').textContent = 'Varredura interrompida.';
    sweeping = false;
    sweepSrc = null;
    telaAcesa(false);
    stream?.getTracks().forEach(t => t.stop());
    stream = null;
    const c = ctx;
    ctx = null;
    if (c) await c.close().catch(() => {});
    APP?.medindo(false);
    S.live = null;
    quiet = null;
    $('quieto').disabled = false;
    tf = sp = ring = node = genGain = null;
    demo = false;
    $('demoTag').hidden = true;
    $('halt').disabled = $('genBtn').disabled = $('sw').disabled = $('cap').disabled = true;
    $('chk').hidden = true;
    genUI();
    document.querySelectorAll('.demoSrc').forEach(x => x.remove());
    say('');
  }
  function showCheck(isDemo) {
    const b = $('chk');
    b.hidden = isDemo;
    if (isDemo) return;
    const t = stream.getAudioTracks()[0].getSettings(),
      n = t.channelCount || 1,
      two = refInternal || n >= 2;
    b.className = 'box ' + (two ? 'ok' : 'warn');
    b.textContent =
      `${$('inDev').selectedOptions[0]?.textContent || 'Entrada'}: ${n} ${n > 1 ? 'canais' : 'canal'}, ${nf(fs / 1000, 1)} kHz. ` +
      (S.mode !== 'cabo'
        ? 'Bata palma e veja o medidor Microfone subir.'
        : two
          ? 'Bata palma e veja o medidor Microfone. Depois ligue o ruído baixo e veja o medidor Referência subir.'
          : `O ${QUEM} abriu só um canal, então o cabo de retorno não vai funcionar. Confira a interface em Configuração de Áudio e MIDI ou use o modo “Ruído do Mac”.`);
  }
  const nomeEntrada = () => $('inDev').selectedOptions[0]?.textContent || '';
  /* a tela não apaga durante a medição e volta ao normal ao parar */
  let trava = null;
  async function telaAcesa(on) {
    const t = trava;
    trava = null;
    t?.release().catch(() => {});
    if (!on || !navigator.wakeLock) return;
    const n = await navigator.wakeLock.request('screen').catch(() => null);
    if (ctx && !trava) trava = n;
    else n?.release().catch(() => {});
  }
  document.addEventListener('visibilitychange', () => {
    if (ctx && !document.hidden) telaAcesa(true);
  });
  /* simulação: caixa, sub e segunda linha com atrasos conhecidos */
  let demoGains = null;
  function buildDemo(mg) {
    const bq = (type, f, q, g) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = type === 'peaking' ? q : 20 * Math.log10(q);
      if (g) b.gain.value = g;
      return b;
    };
    const chain = (ms, lvl, fl) => {
      const d = ctx.createDelay(1),
        g = ctx.createGain(),
        on = ctx.createGain();
      d.delayTime.value = ms / 1000;
      g.gain.value = lvl;
      let p = genGain;
      fl.forEach(f => {
        p.connect(f);
        p = f;
      });
      p.connect(d);
      d.connect(g);
      g.connect(on);
      on.connect(mg, 0, 0);
      return { on, g };
    };
    const lr = (t, f) => [bq(t, f, Math.SQRT1_2), bq(t, f, Math.SQRT1_2)];
    const A = chain(24, 1, [...lr('highpass', 100), bq('peaking', 250, 1.4, 6), bq('peaking', 2800, 2.5, 4)]),
      B = chain(28, 1.6, [...lr('lowpass', 100), bq('highpass', 32, Math.SQRT1_2)]),
      E = chain(9, 0.7, [...lr('highpass', 100)]);
    const len = Math.round(1.6 * fs),
      ib = ctx.createBuffer(1, len, fs),
      d = ib.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(10, (-3 * i) / fs / 1.1) * 0.012;
    const cv = ctx.createConvolver();
    cv.normalize = false;
    cv.buffer = ib;
    A.g.connect(cv);
    cv.connect(A.on, 0, 0);
    const nb = ctx.createBuffer(1, fs * 5, fs),
      nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * 3e-5;
    const ns = ctx.createBufferSource();
    ns.buffer = nb;
    ns.loop = true;
    ns.connect(mg, 0, 0);
    ns.start();
    if (S.mode !== 'mic') genGain.connect(mg, 0, 1);
    demoGains = [A.on, B.on, E.on];
    B.on.gain.value = 0;
    E.on.gain.value = 0;
    ['Caixa', 'Sub', 'Segunda linha'].forEach((n, i) => {
      const c = el('input', { type: 'checkbox', checked: i === 0, id: 'dm' + i });
      c.onchange = () => {
        demoGains[i].gain.value = c.checked ? 1 : 0;
        if (tf) tf.reset(tf.delay);
      };
      const l = el('label', { className: 'c demoSrc' }, c, n);
      $('fontes').append(l);
    });
  }
  /* gerador */
  const lvl = () => +$('genLv').value;
  function noiseBuf() {
    const m = $('genBand').value,
      r = m === 'top' ? [80, 20000] : m === 'sub' ? [25, 200] : [20, 20000],
      x = D.pinkNoise(fs, 1 << 18, r[0], r[1], 77),
      b = ctx.createBuffer(1, x.length, fs);
    b.copyToChannel(x, 0);
    return b;
  }
  function genOn() {
    if (!ctx || gen || sweeping) return;
    gen = ctx.createBufferSource();
    gen.buffer = noiseBuf();
    gen.loop = true;
    gen.connect(genGain);
    const g = genGain.gain,
      t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(D.undb(lvl() + 18), t + 1.5);
    gen.start();
    genT = ctx.currentTime;
    tf.reset(tf.delay);
    genUI();
    say('');
  }
  function genOff() {
    if (!gen) return;
    const s = gen;
    gen = null;
    const g = genGain.gain,
      t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0, t, 0.01);
    s.stop(t + 0.08);
    genUI();
  }
  function genUI() {
    const b = $('genBtn');
    b.textContent = gen ? 'Parar ruído' : 'Ligar ruído rosa';
    b.className = gen ? 'stop' : 'primary';
    $('genOut').textContent = nf(lvl(), 0) + ' dBFS';
  }
  let religa = 0;
  function panic() {
    clearTimeout(religa); // o ruído não volta sozinho depois do Esc
    if (sweeping) {
      /* vale também no intervalo entre o clique e o começo da varredura */
      rec = null;
      sweeping = false;
      $('sw').disabled = false;
      $('swInfo').textContent = 'Varredura interrompida.';
      if (sweepSrc) {
        const g = genGain.gain;
        g.cancelScheduledValues(0);
        g.value = 0;
        try {
          sweepSrc.stop();
        } catch (e) {}
        sweepSrc = null;
      }
    }
    genOff();
  }

  /*@CICLO*/
  /* ---------- alinhar ---------- */
  const byId = id => S.traces.find(t => t.id === +id);
  function drawAlign() {
    const a = byId($('aA').value),
      b = byId($('aB').value),
      ms = +$('aD').value,
      g = +$('aG').value,
      pol = $('aP').checked ? -1 : 1;
    $('aDv').textContent = nf(ms, 2) + ' ms';
    $('aGv').textContent = nf(g, 1) + ' dB';
    const ok = a && b && a !== b,
      sh = ok ? { ...b, mag: b.mag.map(v => v + g) } : null,
      p = plot('cAm', { title: 'Magnitude prevista (dB)', ...range([a, sh].filter(Boolean), 54), step: 6 });
    if (!p) return;
    if (!ok) {
      empty(p, 'Guarde duas curvas em Resposta e escolha aqui: caixa e sub.');
      p.end();
      const q = plot('cAp', { title: 'Fase (graus)', y0: -180, y1: 180, step: 90 });
      q && q.end();
      return;
    }
    const s = D.sumTraces(a, b, ms / 1000, g, pol),
      min = 0.3,
      band = q => {
        const x1 = q.x(Math.max(20, +$('aF1').value || 20)),
          x2 = q.x(Math.min(20000, +$('aF2').value || 20000));
        q.c.fillStyle = 'rgba(255,255,255,.06)';
        q.c.fillRect(x1, q.T, x2 - x1, q.B - q.T);
      };
    band(p);
    p.line(s.max, C.ink2, { dash: [3, 4], w: 1.5, mask: s.coh, min });
    p.line(a.mag, C.s2, { mask: a.coh, min });
    p.line(sh.mag, C.s3, { mask: b.coh, min });
    p.line(s.mag, C.s1, { w: 3 });
    cursor(
      p,
      [
        ['Soma', C.s1, s.mag],
        [a.name, C.s2, a.mag],
        [b.name, C.s3, sh.mag],
        ['Máximo possível', C.ink2, s.max, [3, 3]],
      ],
      ' dB',
      1,
    );
    const q = plot('cAp', { title: 'Fase (graus)', y0: -180, y1: 180, step: 90 });
    if (q) {
      band(q);
      const A = deg(s.phA),
        B = deg(s.phB);
      q.line(A, C.s2, { mask: a.coh, min, wrap: 1 });
      q.line(B, C.s3, { mask: b.coh, min, wrap: 1 });
      cursor(
        q,
        [
          [a.name, C.s2, A],
          [b.name, C.s3, B],
        ],
        '°',
      );
    }
  }
  function autoAlign() {
    const a = byId($('aA').value),
      b = byId($('aB').value),
      r = $('aRes');
    r.textContent = '';
    if (!a || !b || a === b) {
      r.append(el('p', { textContent: 'Escolha duas curvas diferentes.' }));
      return;
    }
    if (a.noPhase || b.noPhase) {
      r.append(
        el('p', { textContent: 'Curvas de média não guardam fase. Escolha curvas medidas numa posição só.' }),
      );
      return;
    }
    const f1 = Math.min(+$('aF1').value, +$('aF2').value),
      f2 = Math.max(+$('aF1').value, +$('aF2').value),
      o = D.optimizeAlign(a, b, f1, f2, +$('aG').value);
    let q = 0,
      n = 0;
    for (let g = 0; g < G.length; g++)
      if (G[g] >= f1 && G[g] <= f2) {
        q += Math.min(a.coh[g], b.coh[g]);
        n++;
      }
    if (!o.length || !n) {
      r.append(
        el('p', {
          textContent: 'Confira a faixa de frequência: ela precisa cobrir o corte entre sub e caixa.',
        }),
      );
      return;
    }
    const use = k => {
        $('aD').value = (k.delay * 1000).toFixed(2);
        $('aP').checked = k.pol < 0;
        draw();
      },
      txt = k => {
        const m = Math.abs(k.delay * 1000);
        return (
          (m < 0.03 ? 'Sem atraso' : `${nf(m, 2)} ms ${k.delay > 0 ? 'no sub' : 'nas caixas'}`) +
          (k.pol < 0 ? ', sub com polaridade invertida' : ', polaridade normal')
        );
      };
    use(o[0]);
    const bx = el(
      'div',
      { className: 'box ok' },
      el('div', { textContent: 'Ajuste sugerido', className: 'muted small' }),
      el('b', { textContent: txt(o[0]) }),
      el('div', {
        className: 'small muted',
        textContent: `Perda média na faixa: ${nf(Math.abs(Math.min(0, o[0].loss)), 1)} dB em relação à soma perfeita.`,
      }),
    );
    if (q / n < 0.6) {
      bx.className = 'box warn';
      bx.append(
        el('p', {
          className: 'small',
          textContent: `Coerência média de ${nf((q / n) * 100, 0)}% nesta faixa. Aumente o nível ou mude o microfone antes de confiar.`,
        }),
      );
    }
    r.append(bx);
    const alt = o.slice(1).filter(k => k.loss > o[0].loss - 1.5);
    if (alt.length) {
      r.append(
        el('p', {
          className: 'small muted',
          textContent: 'Outras opções que somam quase igual. Na dúvida, compare na nave:',
        }),
      );
      alt.forEach(k => {
        const bt = el('button', {
          className: 'link opcao',
          textContent: txt(k) + ` (${nf(k.loss - o[0].loss, 1)} dB)`,
        });
        bt.onclick = () => use(k);
        r.append(bt);
      });
    }
  }
  function drawArr() {
    const t = $('arT');
    t.textContent = '';
    const h = +$('haas').value;
    $('haasV').textContent = h + ' ms';
    if (!S.arrivals.length) return;
    const m = S.arrivals.find(a => a.main) || S.arrivals[0];
    t.append(
      el('tr', {}, ...['Caixa', 'Chega em', 'Atraso a pôr', ''].map(x => el('th', { textContent: x }))),
    );
    S.arrivals.forEach((a, i) => {
      const v = m.ms - a.ms + h,
        del = el('button', { className: 'link', textContent: 'Apagar' }),
        mk = el('button', { className: 'link', textContent: 'Tornar principal' });
      del.onclick = () => {
        S.arrivals.splice(i, 1);
        drawArr();
        persist();
      };
      mk.onclick = () => {
        S.arrivals.forEach(x => (x.main = x === a));
        drawArr();
        persist();
      };
      t.append(
        el(
          'tr',
          {},
          el('td', { textContent: a.name }),
          el('td', { textContent: nf(a.ms, 2) + ' ms' }),
          el(
            'td',
            {},
            a === m
              ? 'Principal'
              : el('b', { textContent: v >= 0 ? nf(v, 1) + ' ms' : 'Nenhum: já chega depois' }),
          ),
          el('td', {}, ...(a === m ? [] : [mk]), del),
        ),
      );
    });
  }
  /*@ALVO*/
  /*@EXTRAS*/
  /* ---------- curvas ---------- */
  function addTrace(t, name) {
    const slot = freeSlot();
    if (slot < 0) {
      say(`Já há ${MAXTR} curvas. Apague uma.`, 'warn');
      return;
    }
    const n = {
      id: S.id++,
      name: name || 'Curva ' + (S.traces.length + 1),
      mag: t.mag.slice(),
      ph: t.ph.slice(),
      coh: t.coh.slice(),
      delay: t.delay,
      noPhase: !!t.noPhase,
      externa: !!t.externa,
      on: true,
      slot,
    };
    S.traces.push(n);
    renderTraces();
    persist();
    say('Curva guardada.');
    draw();
    return n;
  }
  function capture() {
    if (S.live) {
      const n = addTrace(S.live);
      if (n) {
        const i = document.querySelector(`#traces input[data-id="${n.id}"]`);
        i?.focus();
        i?.select();
      }
    }
  }
  function renderTraces() {
    const b = $('traces');
    b.textContent = '';
    if (!S.traces.length)
      b.append(el('p', { className: 'small muted', textContent: 'Nenhuma curva guardada.' }));
    S.traces.forEach(t => {
      const c = el('input', { type: 'checkbox', checked: t.on, ariaLabel: 'Mostrar ' + t.name }),
        s = el('span', { className: 'sw' }),
        n = el('input', { type: 'text', value: t.name, ariaLabel: 'Nome da curva', maxLength: 60 }),
        x = el('button', { className: 'link', textContent: 'Apagar' });
      n.dataset.id = t.id;
      s.style.borderTopColor = colorOf(t);
      s.style.borderTopStyle = t.slot >= 6 ? 'dashed' : 'solid';
      c.onchange = () => {
        t.on = c.checked;
        persist();
        draw();
      };
      n.onchange = () => {
        t.name = n.value.trim() || 'Curva';
        n.value = t.name;
        fillSelects();
        persist();
        draw();
      };
      n.onkeydown = e => {
        if (e.key === 'Enter') n.blur();
      };
      x.onclick = () => {
        S.traces = S.traces.filter(q => q !== t);
        renderTraces();
        persist();
        draw();
      };
      b.append(el('div', { className: 'tr' }, c, s, n, x));
    });
    fillSelects();
  }
  function fillSelects() {
    const guess = { aA: /caixa|main|pa|top|principal/i, aB: /sub|grave/i };
    fillET();
    /* curva de outro programa não traz o tempo de chegada, então não serve para alinhar */
    const l = S.traces.filter(t => !t.externa);
    for (const id of ['aA', 'aB']) {
      const s = $(id),
        v = s.value;
      s.textContent = '';
      s.append(el('option', { value: '', textContent: 'Escolha uma curva' }));
      l.forEach(t => s.append(el('option', { value: t.id, textContent: t.name })));
      if (byId(v)) s.value = v;
      else {
        const g = l.find(t => guess[id].test(t.name) && !(id === 'aA' && /sub/i.test(t.name)));
        s.value = g ? g.id : '';
      }
    }
  }

  /* ---------- atraso e varredura ---------- */
  function setDelay(smp) {
    tf.reset(smp);
    S.live = null;
  }
  function find() {
    if (S.mode === 'mic') {
      say('Sem referência não dá para achar atraso. Troque o modo em Conexão.', 'warn');
      return;
    }
    if (!ring) {
      say('Inicie a medição na aba Conexão.', 'warn');
      return;
    }
    const N = Math.min(1 << 18, ring.head);
    if (N < 131072) {
      say('Espere três segundos com o ruído ligado.', 'warn');
      return;
    }
    const band = +$('findBand').value || 0,
      r = D.findDelay(ring.read('mic', ring.head, N), ring.read('ref', ring.head, N), fs, band),
      i = $('dInfo');
    if (r.error) {
      i.textContent =
        r.error === 'ref'
          ? 'A referência não tem sinal. Ligue o ruído e confira o cabo de retorno.'
          : 'Não chega som ao microfone.';
      return;
    }
    if (!r.ok) {
      i.textContent =
        'Não achei uma chegada clara. Aumente o nível, espere quatro segundos e tente de novo. O atraso não foi mudado.';
      return;
    }
    setDelay(r.delay);
    irT = { t: r.ir, delay: r.delay };
    $('ac').textContent = '';
    $('refl').textContent = '';
    showFala();
    $('irCap').disabled = true;
    const ms = (r.delay / fs) * 1000;
    i.textContent = `${refInternal && !demo ? 'Inclui o atraso do Mac, então não converta em distância.' : `Equivale a ${nf(ms * 0.343, 2)} m de ar a 20 °C, somando qualquer atraso eletrônico.`}${band ? '' : ` Polaridade provável: ${r.sign > 0 ? 'normal' : 'invertida'}.`}`;
    $('dMs').textContent = nf(ms, 2);
  }
  let sweepSrc = null,
    espera = 0;
  function runSweep() {
    if (!ctx || sweeping) return;
    if (S.mode === 'mic') {
      say('A varredura precisa de referência. Use “Com cabo” ou “Ruído do Mac”.', 'warn');
      return;
    }
    const was = !!gen;
    genOff();
    sweeping = true;
    $('sw').disabled = true;
    $('swInfo').textContent = 'Medindo. Silêncio, por favor.';
    const n = 1 << +$('swLen').value,
      lo = +$('swBand').value,
      lv = D.undb(lvl() + 18);
    clearTimeout(espera);
    espera = setTimeout(() => {
      if (!ctx || !sweeping) return;
      const x = D.sweep(fs, n, lo, 20000),
        b = ctx.createBuffer(1, n, fs);
      b.copyToChannel(x, 0);
      const s = (sweepSrc = ctx.createBufferSource());
      s.buffer = b;
      s.connect(genGain);
      const g = genGain.gain;
      g.cancelScheduledValues(0);
      g.setValueAtTime(lv, ctx.currentTime);
      let peak = 0;
      const want = Math.ceil((n + 3.2 * fs) / 1024) * 1024;
      rec = {
        m: [],
        r: [],
        n: 0,
        want,
        done(r) {
          sweeping = false;
          sweepSrc = null;
          genGain.gain.value = 0;
          $('sw').disabled = false;
          const M = new Float32Array(want),
            R = new Float32Array(want);
          r.m.forEach((q, i) => M.set(q, i * 1024));
          r.r.forEach((q, i) => R.set(q, i * 1024));
          for (const v of M) peak = Math.max(peak, Math.abs(v));
          const I = $('swInfo');
          if (D.rms(R) < 1e-5) {
            I.textContent = 'A referência não tem sinal. Confira o cabo de retorno.';
            return;
          }
          if (peak > 0.97) {
            I.textContent = 'O microfone saturou. Abaixe o ganho e repita.';
            return;
          }
          const t = D.deconvolve(M, R, fs, lo, 20000),
            p = D.peakOf(t, fs, 0.02);
          if (p.ratio < 20) {
            I.textContent = 'Sinal fraco demais para uma medição confiável. Aumente o nível e repita.';
            return;
          }
          irT = { t, delay: p.delay, sweep: true };
          setDelay(p.delay);
          acRows = D.acoustics(t, fs, p.delay);
          showAc();
          showFala();
          showRefl();
          $('irCap').disabled = false;
          I.textContent = `Chegada em ${nf((p.delay / fs) * 1000, 2)} ms. ${was ? 'O ruído ficou desligado.' : ''}`;
          draw();
        },
      };
      s.start(ctx.currentTime + 0.1);
    }, 250);
  }
  function showAc() {
    const t = $('ac'),
      v = (x, d, u) => (x == null || !isFinite(x) ? '–' : nf(x, d) + u);
    t.textContent = '';
    t.append(
      el(
        'tr',
        {},
        ...['Oitava', 'EDT', 'RT (T20)', 'RT (T30)', 'C50', 'Folga sobre o ruído'].map(x =>
          el('th', { textContent: x }),
        ),
      ),
    );
    acRows.forEach(r =>
      t.append(
        el(
          'tr',
          {},
          ...[
            hz(r.fc),
            v(r.edt, 2, ' s'),
            v(r.t20, 2, ' s'),
            v(r.t30, 2, ' s'),
            v(r.c50, 1, ' dB'),
            v(r.inr, 0, ' dB'),
          ].map(x => el('td', { textContent: x })),
        ),
      ),
    );
    if (acRows.some(r => r.t20 == null))
      t.append(
        el(
          'tr',
          {},
          el('td', {
            colSpan: 6,
            className: 'muted small',
            textContent:
              'O traço indica folga insuficiente sobre o ruído: são precisos 35 dB para T20 e 45 dB para T30. Suba o nível ou use a varredura de 11 s.',
          }),
        ),
      );
  }
  function showRefl() {
    const b = $('refl'),
      t = irT.t,
      n = t.n,
      e = i => Math.hypot(t.re[(i + n) % n], t.im[(i + n) % n]),
      d = Math.round(irT.delay),
      pk = e(d),
      k = [],
      w = Math.round(fs * 0.0008);
    for (let i = d + Math.round(fs * 0.0015); i < d + fs * 0.08; i++) {
      const v = e(i);
      if (v < pk * 0.1) continue;
      let m = true;
      for (let j = i - w; j <= i + w; j++)
        if (e(j) > v) {
          m = false;
          break;
        }
      if (m) k.push([((i - d) / fs) * 1000, 20 * Math.log10(v / pk)]);
    }
    k.sort((a, c) => c[1] - a[1]);
    b.textContent = '';
    if (!k.length) return;
    const tb = el(
      'table',
      {},
      el(
        'tr',
        {},
        el('th', { textContent: 'Reflexão' }),
        el('th', { textContent: 'Nível' }),
        el('th', { textContent: 'Caminho a mais' }),
      ),
    );
    k.slice(0, 5).forEach(q =>
      tb.append(
        el(
          'tr',
          {},
          el('td', { textContent: nf(q[0], 1) + ' ms' }),
          el('td', { textContent: nf(q[1], 0) + ' dB' }),
          el('td', { textContent: nf(q[0] * 0.343, 1) + ' m' }),
        ),
      ),
    );
    b.append(tb);
  }

  /* ---------- opções ---------- */
  function applyCal() {
    if (sp) sp.setCal(S.cal ? D.calFn(S.cal) : null);
    $('calInfo').textContent = S.cal
      ? `Calibração em uso: ${S.calName} (${S.cal.length} pontos).`
      : 'Sem calibração. Dá para alinhar tempo e fase normalmente; só o agudo da curva fica menos exato.';
    $('calX').hidden = !S.cal;
    $('splX').hidden = S.spl === null;
  }
  function applyOpts() {
    curFrac = +$('smooth').value;
    if (tf) tf.tau = $('avg').value === 'inf' ? Infinity : +$('avg').value;
    if (sp) {
      sp.tau = +$('rTau').value;
      sp.slow = $('slow').value === 'inf' ? Infinity : +$('slow').value;
    }
  }
  function download(name, blob) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const stamp = () => new Date().toLocaleString('sv-SE').replace(/[ :]/g, '-').slice(0, 16);
  function go(t) {
    S.tab = t;
    S.hover = null;
    document.body.dataset.tab = t;
    $('pagina').textContent = document.querySelector(`#tabs [data-t=${t}]`).textContent.trim();
    if (t !== 'alvo') $('bob').style.transform = '';
    if (t === 'live') {
      buildGrid();
      if (!ctx) start(false, true);
    }
    document.querySelectorAll('main>section').forEach(s => s.classList.toggle('on', s.id === t));
    document
      .querySelectorAll('#tabs button')
      .forEach(b => b.setAttribute('aria-selected', b.dataset.t === t));
    draw();
  }

  document.querySelectorAll('#tabs button').forEach(b => {
    b.onclick = e => {
      go(b.dataset.t);
      if (e.detail) b.blur(); // clique de mouse não segura o foco: Espaço e D continuam valendo
    };
  });
  $('start').onclick = () => start(false);
  $('demo').onclick = () => start(true);
  $('halt').onclick = async () => {
    await halt();
    espelho();
  };
  /* entrada também na página ao vivo */
  function espelho() {
    const v = $('vMic'),
      s = $('inDev');
    v.textContent = '';
    [...s.options].forEach(o => v.append(el('option', { value: o.value, textContent: o.textContent })));
    v.value = s.value;
    if (demo) {
      v.textContent = '';
      v.append(el('option', { textContent: 'Simulação' }));
    }
    v.disabled = demo || !s.value;
    $('vGo').textContent = ctx ? 'Parar' : 'Medir';
    $('vGo').className = ctx ? '' : 'primary';
  }
  const trocaMic = async () => {
    const n = $('inDev').selectedOptions[0]?.textContent;
    if (n && n !== SEMNOME) {
      S.prefs.inPick = n;
      persist();
    }
    espelho();
    if (ctx && !demo) await start(false, true);
  };
  $('inDev').onchange = trocaMic;
  $('vMic').onchange = () => {
    $('inDev').value = $('vMic').value;
    trocaMic();
  };
  $('outDev').onchange = async () => {
    const n = $('outDev').value ? $('outDev').selectedOptions[0].textContent : '';
    if (n !== SEMNOME) {
      S.prefs.outPick = n;
      persist();
    }
    if (ctx && !demo) await start(false, true);
  };
  $('vGo').onclick = async () => {
    if (ctx) {
      await halt();
      espelho();
      draw();
    } else start(false, true);
  };
  /* interface ligada com o app aberto: passa a usá-la, sem interromper um ruído em andamento */
  navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
    if (!ctx && S.tab !== 'live') {
      listarAntes();
      return;
    }
    if (demo || abrindo || gen || sweeping || S.tab !== 'live') return;
    const ds = await navigator.mediaDevices.enumerateDevices(),
      q = d =>
        d.kind === 'audioinput' &&
        d.deviceId !== 'default' &&
        (S.prefs.inPick ? d.label === S.prefs.inPick : isIface(d.label)),
      novo = ds.find(q),
      atual = $('inDev').selectedOptions[0]?.textContent;
    if (novo && (!ctx || novo.label !== atual)) start(false, true);
  });
  $('genBtn').onclick = () => (gen ? genOff() : genOn());
  $('genLv').oninput = () => {
    genUI();
    if (gen) {
      const g = genGain.gain,
        t = ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setTargetAtTime(D.undb(lvl() + 18), t, 0.15);
    }
  };
  $('genBand').onchange = () => {
    if (gen) {
      genOff();
      clearTimeout(religa);
      religa = setTimeout(genOn, 150);
    }
  };
  $('find').onclick = find;
  document.querySelectorAll('[data-nd]').forEach(
    b =>
      (b.onclick = () => {
        if (tf) setDelay(tf.delay + b.dataset.nd * fs * 0.00002);
      }),
  );
  $('avg').onchange =
    $('smooth').onchange =
    $('rTau').onchange =
    $('slow').onchange =
      () => {
        applyOpts();
        draw();
      };
  $('blank').oninput = () => {
    $('blankV').textContent = $('blank').value;
    draw();
  };
  $('freeze').onclick = () => {
    S.frozen = !S.frozen;
    $('freeze').textContent = S.frozen ? 'Descongelar' : 'Congelar';
    if (!S.frozen && tf) tf.reset(tf.delay);
  };
  $('resetAvg').onclick = () => {
    if (tf) tf.reset(tf.delay);
  };
  $('cap').onclick = capture;
  $('avgTr').onclick = () => {
    const l = vis();
    if (l.length < 2) {
      say('Marque pelo menos duas curvas.', 'warn');
      return;
    }
    const a = D.average(l, true);
    a.noPhase = true;
    addTrace(a, `Média de ${l.length}`);
  };
  $('save').onclick = () =>
    download(`prumo-${stamp()}.json`, new Blob([JSON.stringify(session())], { type: 'application/json' }));
  $('load').onclick = () => $('sess').click();
  $('sess').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (S.traces.length && !confirm('Abrir a sessão substitui as curvas atuais. Continuar?')) return;
    try {
      restore(JSON.parse(await f.text()));
      eqRes = null;
      if (Array.isArray(S.prefs.alvo)) setAlvo(S.prefs.alvo, S.prefs.alvoN || 'Minha');
      renderTraces();
      drawArr();
      applyCal();
      persist();
      draw();
      say('Sessão aberta.');
    } catch (x) {
      say('Este arquivo não é uma sessão do Prumo.', 'bad');
    }
  };
  $('csv').onclick = () => {
    const l = vis();
    if (!l.length) {
      say('Nenhuma curva visível para exportar.', 'warn');
      return;
    }
    const q = s => '"' + s.replace(/"/g, '""') + '"',
      rows = [
        ['Hz', ...l.flatMap(t => [q(t.name + ' dB'), q(t.name + ' graus'), q(t.name + ' coerencia')])].join(
          ',',
        ),
      ];
    for (let g = 0; g < G.length; g++)
      rows.push(
        [
          G[g].toFixed(2),
          ...l.flatMap(t => [
            t.mag[g].toFixed(2),
            t.noPhase ? '' : ((t.ph[g] * 180) / Math.PI).toFixed(1),
            t.coh[g].toFixed(3),
          ]),
        ].join(','),
      );
    download(`prumo-${stamp()}.csv`, new Blob([rows.join('\n')], { type: 'text/csv' }));
  };
  $('png').onclick = () => {
    const cs = ['cCoh', 'cMag', 'cPh'].map($),
      o = el('canvas', { width: cs[0].width, height: cs.reduce((a, c) => a + c.height + 8, 0) }),
      x = o.getContext('2d');
    x.fillStyle = C.plot;
    x.fillRect(0, 0, o.width, o.height);
    let y = 0;
    cs.forEach(c => {
      x.drawImage(c, 0, y);
      y += c.height + 8;
    });
    o.toBlob(b => download(`prumo-${stamp()}.png`, b));
  };
  $('splB').onclick = () => {
    const v = parseFloat($('splV').value);
    if (!sp || !(v >= 40 && v <= 120)) {
      say('Inicie a medição e digite um valor entre 40 e 120.', 'warn');
      return;
    }
    S.spl = v - sp.levels().A;
    S.prefs.splMic = demo ? '' : nomeEntrada();
    $('splX').hidden = false;
    sp.resetLeq();
    hold = null;
    hist.length = 0;
    persist();
    say('Nível ajustado. Se mexer no ganho da interface, ajuste de novo.');
  };
  $('splX').onclick = () => {
    S.spl = null;
    delete S.prefs.splMic;
    hold = null;
    hist.length = 0;
    applyCal();
    persist();
    say('Ajuste removido. Os níveis voltam a aparecer em dBFS.');
  };
  $('sw').onclick = runSweep;
  $('irCap').onclick = () => {
    if (!irT?.sweep) return;
    const c = D.irCurve(irT.t, fs, irT.delay, 300, curFrac);
    if (S.cal) {
      const k = D.calFn(S.cal);
      for (let g = 0; g < G.length; g++) c.mag[g] -= k(G[g]);
    }
    addTrace(c, 'Varredura ' + (S.traces.length + 1));
  };
  $('irWin').onchange = $('irSc').onchange = draw;
  $('aAuto').onclick = autoAlign;
  ['aA', 'aB', 'aF1', 'aF2', 'aD', 'aG', 'aP'].forEach(i => $(i).addEventListener('input', draw));
  ['aA', 'aB'].forEach(i =>
    $(i).addEventListener('change', () => {
      $('aRes').textContent = '';
      const a = byId($('aA').value),
        b = byId($('aB').value),
        r = a && b && a !== b && D.overlapRange(a, b, 0);
      if (r) {
        $('aF1').value = Math.round(r[0]);
        $('aF2').value = Math.round(r[1]);
      }
      draw();
    }),
  );
  $('arB').onclick = () => {
    if (!tf || !tf.delay) {
      say('Primeiro clique em Achar atraso, na aba Resposta.', 'warn');
      return;
    }
    S.arrivals.push({
      name: $('arN').value.trim() || 'Caixa ' + (S.arrivals.length + 1),
      ms: (tf.delay / fs) * 1000,
      main: !S.arrivals.length,
    });
    $('arN').value = '';
    drawArr();
    persist();
  };
  $('haas').oninput = drawArr;
  $('calB').onclick = () => $('calFile').click();
  $('calX').onclick = () => {
    S.cal = null;
    S.calName = '';
    applyCal();
    persist();
  };
  $('calFile').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const p = D.parseCal(await f.text());
    if (!p) {
      $('calInfo').textContent = 'Não reconheci este arquivo. Ele precisa ter linhas com frequência e dB.';
      return;
    }
    S.cal = p;
    S.calName = f.name;
    applyCal();
    persist();
  };
  document.querySelectorAll('canvas').forEach(bindHover);
  addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      panic();
      return;
    }
    if (
      /INPUT|SELECT|BUTTON|TEXTAREA/.test(document.activeElement?.tagName) &&
      !(document.activeElement.type === 'range')
    )
      return;
    if (e.code === 'Space' && S.tab === 'tf') {
      e.preventDefault();
      capture();
    }
    if (e.key.toLowerCase() === 'd' && S.tab === 'tf') find();
  });
  addEventListener('resize', draw);
  document.querySelectorAll('[data-go]').forEach(b => (b.onclick = () => go(b.dataset.go)));
  document.querySelectorAll('[name=modo]').forEach(
    b =>
      (b.onchange = async () => {
        wiring();
        if (ctx) {
          await halt();
          espelho();
          say('Modo trocado. Clique em Iniciar medição.');
        }
      }),
  );
  try {
    const o = localStorage.getItem(KEY);
    if (o) restore(JSON.parse(o));
  } catch (e) {}
  if (S.prefs.micCh) $('micCh').value = S.prefs.micCh;
  if (S.prefs.modo) {
    const q = document.querySelector(
      `[name=modo][value="${S.prefs.modo === 'int' ? 'int' : S.prefs.modo === 'mic' ? 'mic' : 'cabo'}"]`,
    );
    q.checked = true;
  }
  if (!Array.isArray(S.prefs.alvo) || S.prefs.alvo.length < 3) S.prefs.alvo = clone(PRE['Voz e banda']);
  setAlvo(S.prefs.alvo, S.prefs.alvoN || 'Voz e banda');
  renderTraces();
  drawArr();
  applyCal();
  genUI();
  wiring();
  go('con');
  requestAnimationFrame(frame);
  /* o app de Mac já sabe os nomes das entradas antes de medir */
  async function listarAntes() {
    if (!APP || ctx || abrindo) return;
    try {
      const ds = await navigator.mediaDevices.enumerateDevices(),
        pad = ds.find(d => d.kind === 'audioinput' && d.deviceId === 'default'),
        real = ds.find(
          d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.groupId === pad?.groupId,
        );
      if (!ds.some(d => d.kind === 'audioinput' && d.label) || ctx || abrindo) return;
      await listDevices('', real?.deviceId);
      espelho();
    } catch (e) {
      /* sem lista, a medição ainda abre a entrada padrão */
    }
  }
  if (APP) {
    document.body.classList.add('app');
    listarAntes();
    APP.aoTelaCheia(on => document.body.classList.toggle('cheia', on));
    APP.aoAtualizar(n => {
      $('nova').textContent = n.pronta ? `Reiniciar na versão ${n.versao}` : `Baixar a versão ${n.versao}`;
      $('nova').title = n.pronta ? 'Ou só continue: ela entra quando você encerrar o Prumo' : '';
      $('nova').hidden = false;
    });
    $('nova').onclick = () => APP.usarNova();
    APP.aoMenu(id => {
      if (id.startsWith('ir:')) go(id.slice(3));
      else if (id === 'corta') panic();
      else if (id === 'find' || id === 'cap') {
        go('tf');
        if (!$(id).disabled) $(id).click();
      } else if (!$(id).disabled) $(id).click();
    });
  }
  if (!window.chrome && !/Chrome|Chromium|Edg/.test(navigator.userAgent))
    say('Abra este arquivo no Google Chrome. O Safari não serve para medir.', 'bad');
  window.__prumo = {
    S,
    get tf() {
      return tf;
    },
  };
})();
