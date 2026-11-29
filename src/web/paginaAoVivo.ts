import { html } from './html.js';
import { layout, topo } from './layout.js';
import { CORES } from './paginas.js';

/**
 * Tela para ficar aberta o tempo todo. Só a casca: public/palco/ao-vivo.js vigia /api/salas, mostra as salas
 * rodando pelo mesmo SSE da página da sala e, sem nenhuma, reprisa as gravadas. Nenhuma chamada à IA.
 */
export function paginaAoVivo(): string {
  return layout('Ao vivo', html`
<link rel="stylesheet" href="/palco/palco-vivo.css">
<link rel="stylesheet" href="/palco/ao-vivo.css">
${topo('aovivo')}
<main class="aovivo" data-cores="${CORES.join(',')}">
  <div class="aovivo-area">
    <div class="mosaico" id="mosaico" aria-live="off"></div>
    <p class="aovivo-vazio" id="vazio">carregando…</p>
  </div>
  <aside class="vidro fila" id="fila" aria-label="Fila de análise" hidden></aside>
</main>
<footer class="faixa-barra">
  <div class="faixa" id="faixa" aria-label="Estado do sistema"></div>
  <button type="button" class="som" id="som" aria-pressed="false">som desligado</button>
</footer>`, html`<script type="module" src="/palco/ao-vivo.js"></script>`, 'aovivo-corpo');
}
