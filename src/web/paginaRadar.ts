import type { FiltroRadar, ItemRadar, Radar, Situacao } from '../db/radar.js';
import { SITUACOES } from '../db/radar.js';
import { html, type Html } from './html.js';
import { layout, topo } from './layout.js';

const NOME: Record<Situacao, string> = { escolhido: 'escolhidos', descartado: 'lidos e descartados', aguardando: 'aguardando a próxima rodada', fora: 'nunca lidos' };
const UM: Record<Situacao, string> = { escolhido: 'escolhido', descartado: 'descartado', aguardando: 'aguardando', fora: 'nunca lido' };
const EXPLICA: Record<Situacao, string> = {
  escolhido: 'A triagem de uma rodada levou o item adiante.',
  descartado: 'Uma rodada leu o item e não o escolheu.',
  aguardando: 'Chegou depois da última rodada: entra na próxima.',
  fora: 'Nenhuma rodada leu, e ele já ficou para trás.',
};

const dia = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Endereço do Radar com os filtros dados. Trocar de filtro volta para a primeira página. */
export function enderecoRadar(f: FiltroRadar): string {
  const q = new URLSearchParams();
  if (f.situacao) q.set('situacao', f.situacao);
  if (f.fonte) q.set('fonte', f.fonte);
  if (f.tema) q.set('tema', f.tema);
  if (f.rodada) q.set('rodada', String(f.rodada));
  if (f.pagina && f.pagina > 1) q.set('pagina', String(f.pagina));
  const s = q.toString();
  return s ? '/radar?' + s : '/radar';
}

/** Link de terceiro só vira <a> se for http(s): o texto vem de fora e não pode virar `javascript:`. */
function tituloDoItem(i: ItemRadar): Html {
  const seguro = i.link != null && /^https?:\/\//i.test(i.link);
  return seguro ? html`<a href="${i.link}" target="_blank" rel="noopener noreferrer nofollow">${i.titulo}</a>` : html`${i.titulo}`;
}

function linha(i: ItemRadar): Html {
  return html`<tr class="radar-${i.situacao}">
    <td><span class="radar-selo mono">${UM[i.situacao]}</span></td>
    <td class="radar-titulo">${tituloDoItem(i)}
      ${i.motivo ? html`<p class="mudo">${i.motivo}</p>` : ''}
      ${i.ideias.length ? html`<p class="mono mudo">sustenta: ${i.ideias.map((d, n) => html`${n ? ' · ' : ''}<a href="/acervo?ideia=${d.id}">${d.titulo}</a>`)}</p>` : ''}</td>
    <td class="mudo">${i.fonte}${i.tema ? html`<br><span class="mono">${i.tema}</span>` : ''}</td>
    <td class="mono mudo">${i.recebidoEm}</td>
    <td class="mono mudo">${i.rodada ? html`<span title="${i.reconstruido ? 'Rodada anterior a este registro: reconstruído pela regra de escolha, pode ter diferença.' : ''}">${dia(i.rodada.dia)}${i.reconstruido ? ' ≈' : ''}</span>` : '–'}</td>
  </tr>`;
}

export function paginaRadar(r: Radar, f: FiltroRadar): string {
  const opcao = (valor: string, nome: string, atual: string | undefined) => html`<option value="${valor}"${valor === (atual ?? '') ? html` selected` : ''}>${nome}</option>`;
  const lidos = r.contagens.escolhido + r.contagens.descartado;
  const filtrado = f.fonte != null || f.tema != null || f.rodada != null;
  const paginacao = r.paginas > 1 ? html`<p class="radar-paginas mono">
    ${r.pagina > 1 ? html`<a class="botao-fantasma" href="${enderecoRadar({ ...f, pagina: r.pagina - 1 })}">← anteriores</a>` : ''}
    <span class="mudo">página ${r.pagina} de ${r.paginas}</span>
    ${r.pagina < r.paginas ? html`<a class="botao-fantasma" href="${enderecoRadar({ ...f, pagina: r.pagina + 1 })}">seguintes →</a>` : ''}</p>` : '';
  return layout('Radar', html`
${topo('radar')}
<main class="monitor radar">
  <p class="mono mudo">${r.total} ${r.total === 1 ? 'item' : 'itens'}${filtrado ? ' neste filtro' : ' recebidos'} · ${lidos} lidos por alguma rodada · ${r.contagens.aguardando + r.contagens.fora} sem leitura</p>
  <section class="monitor-resumo" aria-label="Situação dos itens">
    ${SITUACOES.map((s) => html`<a class="vidro radar-cartao radar-${s}${f.situacao === s ? ' ativo' : ''}" href="${enderecoRadar({ ...f, pagina: undefined, situacao: f.situacao === s ? undefined : s })}" title="${EXPLICA[s]}">
      <span class="mono mudo">${NOME[s]}</span><strong class="monitor-valor mono">${r.contagens[s]}</strong></a>`)}
  </section>
  <form class="vidro radar-filtros" method="get" action="/radar">
    <label>Situação <select name="situacao">${opcao('', 'todas', f.situacao)}${SITUACOES.map((s) => opcao(s, NOME[s], f.situacao))}</select></label>
    <label>Rodada <select name="rodada">${opcao('', 'todas', undefined)}${r.rodadas.map((x) => opcao(String(x.id), `${dia(x.dia)} · leu ${x.lidos}`, f.rodada == null ? undefined : String(f.rodada)))}</select></label>
    <label>Fonte <select name="fonte">${opcao('', 'todas', f.fonte)}${r.fontes.map((x) => opcao(x, x, f.fonte))}</select></label>
    <label>Tema <select name="tema">${opcao('', 'todos', f.tema)}${r.temas.map((x) => opcao(x, x, f.tema))}</select></label>
    <button class="botao-fantasma">Filtrar</button>
    ${filtrado || f.situacao ? html`<a class="mono mudo" href="/radar">limpar</a>` : ''}
  </form>
  ${r.itens.length ? html`<section class="vidro monitor-bloco"><div class="monitor-rolagem"><table class="monitor-tabela radar-tabela">
    <thead><tr><th>situação</th><th>item</th><th>fonte</th><th>chegou</th><th>rodada</th></tr></thead>
    <tbody>${r.itens.map(linha)}</tbody></table></div></section>` : html`<p class="mudo">Nenhum item com este filtro.</p>`}
  ${paginacao}
</main>`);
}
