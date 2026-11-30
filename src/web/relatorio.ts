import type { ResumoRodada } from '../db/rodadas.js';
import type { NotaMembro } from '../rodada/brainstorm.js';
import type { FioRodada } from '../rodada/rodada.js';
import { html, type Html } from './html.js';
import { dinheiro } from './layout.js';

const ESTADO: Record<ResumoRodada['estado'], string> = {
  triando: 'triando os itens…',
  divergindo: 'os membros estão propondo ideias…',
  debatendo: 'as ideias estão em debate…',
  convergindo: 'notas e curador…',
  pronta: 'pronta',
  vazia: 'sem debate hoje',
  falhou: 'falhou',
};
const data = (dia: string) => dia.split('-').reverse().join('/');
const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;
const umaCasa = (v: number) => v.toFixed(1).replace('.', ',');

function listaFios(fios: FioRodada[]): Html | '' {
  if (!fios.length) return '';
  return html`<ol class="fios">${fios.map((f) => html`<li>${f.salaId ? html`<a href="/salas/${f.salaId}">${f.titulo}</a>` : html`<span>${f.titulo}</span>`}
    <span class="mono mudo">${plural(f.votos, 'voto')} · ${f.estado}</span></li>`)}</ol>`;
}

/** Uma linha por ideia debatida, uma coluna por membro. Nota a mais de 3 pontos da média da linha fica marcada. */
function tabelaNotas(notas: NotaMembro[], fios: FioRodada[]): Html | '' {
  if (!notas.length) return '';
  const membros = [...new Set(notas.map((n) => n.membro))];
  const chaves = [...new Set([...fios.map((f) => f.chave), ...notas.map((n) => n.chave)])].filter((c) => notas.some((n) => n.chave === c));
  const titulo = (c: string) => fios.find((f) => f.chave === c)?.titulo ?? c;
  return html`<table class="notas">
  <thead><tr><th>Ideia</th>${membros.map((m) => html`<th>${m}</th>`)}<th>média</th></tr></thead>
  <tbody>${chaves.map((c) => {
    const daLinha = membros.map((m) => notas.find((n) => n.chave === c && n.membro === m));
    const validas = daLinha.map((n) => n?.nota).filter((v): v is number => typeof v === 'number');
    const media = validas.length ? validas.reduce((s, v) => s + v, 0) / validas.length : null;
    return html`<tr><th scope="row">${titulo(c)}</th>${daLinha.map((n) => {
      const v = n?.nota;
      if (typeof v !== 'number') return html`<td class="mono" title="${n?.motivo ?? ''}">–</td>`;
      const isolada = media != null && Math.abs(v - media) > 3;
      return html`<td class="mono${isolada ? ' isolada' : ''}" title="${n!.motivo}">${v}</td>`;
    })}<td class="mono media">${media == null ? '–' : umaCasa(media)}</td></tr>`;
  })}</tbody></table>`;
}

export function cartaoRodadas(rodadas: ResumoRodada[]): Html {
  if (!rodadas.length) {
    return html`<section class="vidro relatorio"><span class="mono mudo">RELATÓRIO DA MANHÃ</span>
  <p class="mudo">Nenhuma rodada ainda. Ela começa quando o sistema de fora manda os itens e chama a rodada do dia.</p></section>`;
  }
  const [u, ...antes] = rodadas;
  const r = u.relatorio;
  const c = r?.contagens;
  return html`<section class="vidro relatorio">
  <header class="relatorio-topo">
    <span class="mono mudo">RELATÓRIO DA MANHÃ · ${data(u.dia)}</span>
    <span class="mono mudo">${ESTADO[u.estado]} · <a href="/radar?rodada=${u.id}" title="Ver no Radar o que esta rodada leu">${u.itensTriados} de ${u.itensConsiderados} itens</a> · ${plural(u.fios.length, 'fio')} · ${dinheiro(u.custoUsd)}</span>
  </header>
  ${u.estado === 'falhou' ? html`<p class="erro">${u.motivo ?? 'falhou sem motivo registrado'}</p>` : ''}
  ${r ? html`<p class="relatorio-texto">${r.texto}</p>` : ''}
  ${c ? html`<p class="contagens mono"><span>+${c.nasceram} nasceram</span><span>${c.reforcadas} ganharam força</span><span>${c.contestadas} contestadas</span><span>${c.fundidas} fundidas</span><span>${c.morreram} morreram</span></p>` : ''}
  ${r?.destaques.length ? html`<ol class="destaques">${r.destaques.map((d) => html`<li><a href="/acervo?ideia=${d.id}">${d.titulo}</a></li>`)}</ol>` : ''}
  ${listaFios(u.fios)}
  ${tabelaNotas(r?.notas ?? [], u.fios)}
  <p class="relatorio-links"><a class="botao-fantasma" href="/acervo">Abrir o acervo</a></p>
  ${r?.descartes.length ? html`<details><summary class="mono mudo">${r.descartes.length} operação(ões) do curador descartada(s)</summary>
    <ul class="mono mudo">${r.descartes.map((d) => html`<li>${d}</li>`)}</ul></details>` : ''}
  ${antes.length ? html`<ol class="rodadas-antes mono mudo">${antes.map((a) => html`<li>${data(a.dia)} · ${ESTADO[a.estado]} · ${plural(a.fios.length, 'fio')} · ${dinheiro(a.custoUsd)}</li>`)}</ol>` : ''}
</section>`;
}
