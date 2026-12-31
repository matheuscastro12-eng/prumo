/* ---------- recursos novos: interface ---------- */
async function copiar(t) {
  const a = el('textarea', { value: t });
  document.body.append(a);
  a.select();
  const ok = document.execCommand('copy');
  a.remove();
  if (!ok) throw 0;
}
/* clareza da fala */
function showFala() {
  const b = $('fala');
  b.hidden = !irT?.sweep;
  if (b.hidden) return;
  const r = PRUMO.clareza(irT.t, fs, irT.delay, +$('falaRuido').value || Infinity),
    v = r.sti;
  $('falaN').textContent = v === null ? '–' : nf(v, 2);
  $('falaT').textContent =
    v === null
      ? 'Folga insuficiente sobre o ruído da gravação. Suba o nível ou use a varredura de 11 s.'
      : PRUMO.notaClareza(v);
  $('falaM').style.left = `${(v ?? 0) * 100}%`;
  $('falaM').hidden = v === null;
}
$('falaRuido').onchange = showFala;
/* nota da medição */
let notaT = 0;
function showNota() {
  const b = $('mNota'),
    t = S.live;
  b.hidden = !t || t.noPhase || S.mode === 'mic';
  if (b.hidden) return;
  const n = PRUMO.notaMedicao(t);
  b.dataset.nivel = n.nivel;
  $('mNotaB').textContent = n.titulo;
  $('mNotaP').textContent = n.pct + '% firme';
  $('mNotaT').textContent = n.texto;
}
/* registro de nível: guarda por minuto, fora da sessão, e sobrevive a uma queda do app */
const KEYREG = KEY + '-nivel';
const registro = new PRUMO.Registro(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(KEYREG) || '[]').filter(
        l => Array.isArray(l) && l.length === 5 && l.every(Number.isFinite),
      );
    } catch {
      return [];
    }
  })(),
);
function showReg() {
  const n = registro.linhas.length,
    h = Math.floor(n / 60);
  $('regInfo').textContent = n
    ? `${h ? h + ' h ' : ''}${n % 60} min guardados. Uma linha por minuto: média em A e em C, e máximo.`
    : 'Enquanto mede, o Prumo guarda a média e o máximo de cada minuto. Ainda não há nada guardado.';
  $('regCsv').disabled = $('regX').disabled = !n;
}
function guardaReg() {
  try {
    localStorage.setItem(KEYREG, JSON.stringify(registro.linhas));
  } catch {
    /* sem espaço: o registro continua só na memória */
  }
  showReg();
}
$('regCsv').onclick = () =>
  download(`prumo-nivel-${stamp()}.csv`, new Blob(['\ufeff' + registro.csv()], { type: 'text/csv' }));
$('regX').onclick = () => {
  if (!confirm('Apagar o registro de nível guardado neste Mac?')) return;
  registro.linhas = [];
  registro.zera();
  guardaReg();
};
showReg();
function extrasTick() {
  const agora = performance.now();
  if (agora - notaT > 500) {
    notaT = agora;
    /* a ação em destaque acompanha a ordem do trabalho: primeiro o atraso, depois guardar */
    const achou = !!tf?.delay || S.mode === 'mic';
    $('find').classList.toggle('primary', !achou);
    $('cap').classList.toggle('primary', achou);
    showNota();
  }
  if (sp && !demo && registro.soma(Date.now(), sp.lv.A, sp.lv.C, S.spl)) guardaReg();
}
/* curva medida em outro programa */
$('imp').onclick = () => $('impF').click();
$('impF').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const c = f.size < 20e6 ? PRUMO.lerCurva(await f.text()) : null;
  if (!c) {
    say('Não reconheci este arquivo. Exporte a curva como texto, com frequência e dB em colunas.', 'bad');
    return;
  }
  /* cada programa usa um zero diferente: encosta no nível da curva que já está na tela */
  const base = S.live || vis()[0],
    d = base && PRUMO.comparar(c, base),
    nivel = d ? d.nivel : D.levelOf(c, 300, 4000);
  for (let g = 0; g < G.length; g++) c.mag[g] -= nivel;
  c.externa = true;
  if (addTrace(c, f.name.replace(/\.\w+$/, '').slice(0, 60)))
    say(
      d
        ? `Curva importada, com o nível encostado em ${S.live ? 'Ao vivo' : base.name}. Diferença típica: ${nf(d.desvio, 1)} dB.`
        : 'Curva importada.',
    );
};
