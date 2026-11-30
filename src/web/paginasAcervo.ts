import { ESTADOS, type EstadoIdeia } from '../db/acervo.js';
import { MAX_FALHAS_SEGUIDAS } from '../fila/fila.js';
import type { AjustesFila } from './ajustes.js';
import { html } from './html.js';
import { layout, topo } from './layout.js';

/** As mesmas cores estão em public/acervo.js (o Cytoscape precisa do valor, não de uma classe CSS). */
export const COR_ESTADO: Record<EstadoIdeia, string> = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOME_ESTADO: Record<EstadoIdeia, string> = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };

export function paginaAcervo(): string {
  return layout('Acervo', html`
${topo('acervo')}
<link rel="stylesheet" href="/palco/ranking.css">
<main class="acervo">
  <section class="vidro ranking" id="ranking" aria-label="Ranking das ideias" hidden>
    <div class="rk-topo">
      <h2>Ranking <span class="mudo">qual ideia tem mais potencial</span></h2>
      <button type="button" class="botao-fantasma" id="ranquear">Ranquear agora</button>
    </div>
    <p class="mono mudo" id="ranking-estado" role="status" aria-live="polite"></p>
    <p class="mono mudo" id="triagem-estado" role="status" aria-live="polite" hidden></p>
    <div class="rk-rolagem">
      <div class="rk-cab" id="ranking-cab" hidden></div>
      <ol class="rk-lista" id="ranking-lista" hidden></ol>
    </div>
  </section>
  <section class="vidro mapa">
    <div class="filtros">${ESTADOS.map((e) => html`
      <label class="filtro" style="--cor:${COR_ESTADO[e]}"><input type="checkbox" name="estado" value="${e}"${e === 'morta' ? '' : html` checked`}> ${NOME_ESTADO[e]}</label>`)}
    </div>
    <div id="grafo" role="img" aria-label="Grafo das ideias do acervo"></div>
    <p id="vazio" class="mudo vazio" hidden>Acervo vazio: as ideias nascem na primeira rodada diária.</p>
  </section>
  <aside class="vidro painel" id="painel" aria-live="polite">
    <p class="mudo">Clique numa ideia para ver o histórico, os itens que a sustentam e o teste.</p>
  </aside>
</main>`, html`<script src="/vendor/cytoscape.min.js"></script><script type="module" src="/acervo.js"></script>`);
}

export function paginaAjustes(
  a: { contextoDono: string; maxItensRodada: number; maxIdeiasDebate: number; rodadasDiaria: number }, salvo: boolean,
  fila: AjustesFila = { ligada: false, intervaloMin: 15, tetoUsdDia: 1, motivoParada: '', reverRanking: true },
  triagem2: { ligada: boolean; parado: boolean; motivo?: string } = { ligada: false, parado: false },
): string {
  return layout('Ajustes', html`
${topo('ajustes')}
<main class="ajustes">
  <form class="vidro form" method="post" action="/ajustes">
    <h2>Rodada diária</h2>
    ${salvo ? html`<p class="ok">Salvo.</p>` : ''}
    <label>Contexto do dono
      <textarea name="contexto_dono" rows="14" maxlength="20000"
        placeholder="Quem você é, o que já tem, frentes em andamento, o que não sugerir e o que não escrever.">${a.contextoDono}</textarea></label>
    <p class="mono mudo">Entra na triagem, nos membros da rodada e no curador, e vai para a DeepSeek a cada rodada.
      Fica só no banco deste servidor, nunca no código. Não ponha senha, chave nem dado de terceiros aqui.</p>
    <label>Itens por rodada (1 a 40) <input name="max_itens_rodada" type="number" min="1" max="40" value="${a.maxItensRodada}"></label>
    <label>Ideias em debate por dia (1 a 8) <input name="max_ideias_debate" type="number" min="1" max="8" value="${a.maxIdeiasDebate}"></label>
    <label>Rodadas de conversa por dia (1 a 6) <input name="rodadas_diaria" type="number" min="1" max="6" value="${a.rodadasDiaria}"></label>
    <h2>Fila de análise</h2>
    <input type="hidden" name="fila_form" value="1">
    <input type="hidden" name="fila_ligada_antes" value="${fila.ligada ? '1' : '0'}">
    ${!fila.ligada && fila.motivoParada ? html`<p class="mono mudo">A fila se desligou sozinha depois de ${MAX_FALHAS_SEGUIDAS} falhas seguidas: ${fila.motivoParada}</p>` : ''}
    <label><input name="fila_ligada" type="checkbox" value="1"${fila.ligada ? html` checked` : ''}> Fila ligada</label>
    <p class="mono mudo">Analisa, uma por vez, as propostas do brainstorm que não foram a debate: sala, notas e curador, como a rodada diária. Gasta DeepSeek a cada análise.</p>
    <label>Intervalo entre análises, em minutos (5 a 1440) <input name="fila_intervalo_min" type="number" min="5" max="1440" value="${fila.intervaloMin}"></label>
    <label>Teto por dia, em dólares (0,01 a 20) <input name="fila_teto_usd_dia" type="number" min="0.01" max="20" step="0.01" value="${fila.tetoUsdDia}"></label>
    <input type="hidden" name="fila_rever_ranking_antes" value="${fila.reverRanking ? '1' : '0'}">
    <label><input name="fila_rever_ranking" type="checkbox" value="1"${fila.reverRanking ? html` checked` : ''}> Rever as ideias do ranking quando a fila estiver vazia</label>
    <p class="mono mudo">Sem proposta nova, debate o critério mais fraco de uma ideia do último ranking (uma por ideia por dia). Não muda força nem estado: registra a conclusão no histórico da ideia. Vale o mesmo teto e o mesmo intervalo.</p>
    <h2>Segunda triagem</h2>
    <input type="hidden" name="triagem2_form" value="1">
    <input type="hidden" name="triagem2_ligada_antes" value="${triagem2.ligada ? '1' : '0'}">
    <label><input name="triagem2_ligada" type="checkbox" value="1"${triagem2.ligada ? html` checked` : ''}> Avaliar com os 20 perfis as ideias com mais de 50 pontos</label>
    ${triagem2.parado ? html`
    <p class="mono mudo">A segunda triagem parou sozinha depois de 2 falhas seguidas${triagem2.motivo ? html`: ${triagem2.motivo}` : ''}. As avaliações automáticas só voltam se você marcar "Recomeçar" (o pedido à mão no Acervo continua valendo).</p>
    <input type="hidden" name="triagem2_recomecar_antes" value="0">
    <label><input name="triagem2_recomecar" type="checkbox" value="1"> Recomeçar depois das duas falhas</label>` : ''}
    <p class="mono mudo">Cada ideia com mais de 50 pontos no último ranking passa por 20 perfis (compradores, mercado, execução e quem contesta), cada um em separado: 20 chamadas à DeepSeek por ideia, no máximo 10 ideias por dia, dentro do teto da fila. O resultado fica ao lado do ranking: não muda pontos, força nem estado.</p>
    <button class="botao">Salvar</button>
  </form>
</main>`);
}
