import { html } from './html.js';
import { layout, topo } from './layout.js';

/** Só a casca: nenhum dado do retrato é escrito aqui. public/monitor.js busca /api/monitor e desenha. */
export function paginaMonitor(): string {
  return layout('Monitor', html`
${topo('monitor')}
<main class="monitor">
  <p id="monitor-aviso" class="mono mudo" role="status" aria-live="polite">carregando…</p>
  <section id="monitor-resumo" class="monitor-resumo" aria-label="Resumo do coletor"></section>
  <section id="monitor-rodada" class="vidro monitor-bloco" aria-label="Rodada de hoje" hidden></section>
  <section id="monitor-fontes" class="monitor-fontes" aria-label="Fontes do coletor"></section>
</main>`, html`<script type="module" src="/monitor.js"></script>`);
}
