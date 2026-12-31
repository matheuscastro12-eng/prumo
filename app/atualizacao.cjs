'use strict';
/* Compara a versão instalada com a última publicada no GitHub. Só lê; não envia nada da medição. */
const partes = v => (/^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v)) || []).slice(1).map(Number);
function maisNova(a, b) {
  const x = partes(a);
  const y = partes(b);
  if (x.length !== 3 || y.length !== 3) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
async function procurar(repo, atual, buscar = fetch) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  const r = await buscar(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const o = await r.json();
  const dmg = (o.assets || []).find(a => a.name === 'Prumo.dmg');
  if (!dmg || !maisNova(o.tag_name, atual)) return null;
  const url = String(dmg.browser_download_url);
  if (!url.startsWith(`https://github.com/${repo}/releases/download/`)) return null;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(dmg.digest)?.[1] || '';
  return { versao: String(o.tag_name).replace(/^v/, ''), url, sha256 };
}
module.exports = { maisNova, procurar };
