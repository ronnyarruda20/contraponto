import { ESTADOS, type EstadoIdeia } from '../db/acervo.js';
import { html } from './html.js';
import { layout, topo } from './layout.js';

/** As mesmas cores estão em public/acervo.js (o Cytoscape precisa do valor, não de uma classe CSS). */
export const COR_ESTADO: Record<EstadoIdeia, string> = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOME_ESTADO: Record<EstadoIdeia, string> = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };

export function paginaAcervo(): string {
  return layout('Acervo', html`
${topo('acervo')}
<main class="acervo">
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
