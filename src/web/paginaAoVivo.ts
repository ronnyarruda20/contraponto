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
<link rel="stylesheet" href="/palco/ranking.css">
${topo('aovivo')}
<main class="aovivo" data-cores="${CORES.join(',')}">
  <div class="aovivo-area">
    <div class="mosaico" id="mosaico" aria-live="off"></div>
    <p class="aovivo-vazio" id="vazio">carregando…</p>
  </div>
  <div class="lateral" id="lateral" hidden>
    <aside class="vidro rk-quadro" id="ranking-top" aria-label="Ranking das ideias" hidden></aside>
    <aside class="vidro fila" id="fila" aria-label="Fila de análise" hidden></aside>
  </div>
</main>
<footer class="faixa-barra">
  <div class="faixa" id="faixa" aria-label="Estado do sistema"></div>
  <div class="faixa-controles">
    <div class="palco-modelos" id="temas" role="group" aria-label="Visual">
      <button type="button" data-tema-opcao="palco" aria-pressed="true">Palco</button>
      <button type="button" data-tema-opcao="vidro" aria-pressed="false">Vidro</button>
      <button type="button" data-tema-opcao="comando" aria-pressed="false">Comando</button>
      <button type="button" data-tema-opcao="plasma" aria-pressed="false">Plasma</button>
    </div>
    <button type="button" class="som" id="som" aria-pressed="false">som desligado</button>
  </div>
</footer>`, html`<script type="module" src="/palco/tema.js"></script><script type="module" src="/palco/ao-vivo.js"></script>`, 'aovivo-corpo');
}
