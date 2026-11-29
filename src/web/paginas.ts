import type { ResumoRodada } from '../db/rodadas.js';
import type { ResumoSala, SalaCompleta } from '../db/repositorio.js';
import { html, type Html } from './html.js';
import { dinheiro, layout, topo } from './layout.js';
import { cartaoRodadas } from './relatorio.js';

export const CORES = ['#FFB547', '#3EE6C4', '#FF6FA8', '#7FB2FF', '#C9F06B', '#FF9B5C'];
export const corDaVoz = (ordem: number) => CORES[ordem % CORES.length];

export function paginaEntrar(erro: boolean): string {
  return layout('Entrar', html`
<main class="centro">
  <form class="vidro entrar" method="post" action="/entrar">
    <h1 class="marca">contraponto</h1>
    <label>Senha <input type="password" name="senha" autofocus required></label>
    ${erro ? html`<p class="erro">Senha errada.</p>` : ''}
    <button class="botao">Entrar</button>
  </form>
</main>`);
}

export const MEMBROS_PADRAO = [
  { nome: 'Cética', papel: 'Cliente desconfiada que precisa ser convencida com número', personalidade: 'Desconfia de tudo e pede prova e número.' },
  { nome: 'Pragmático', papel: 'Consultor financeiro de pequenas empresas', personalidade: 'Pergunta quanto custa, quanto demora e qual o primeiro passo.' },
  { nome: 'Provocadora', papel: 'Estrategista de marketing', personalidade: 'Faz a pergunta incômoda que ninguém fez.' },
];

export function paginaInicio(salas: ResumoSala[], modelos: string[], rodadasPadrao: number, rodadas: ResumoRodada[] = []): string {
  const opcoes = (sel: string) => modelos.map((m) => html`<option ${m === sel ? html`selected` : ''}>${m}</option>`);
  return layout('Salas', html`
${topo('salas')}
<div class="faixa">${cartaoRodadas(rodadas)}</div>
<main class="duas">
  <section>
    <h2>Salas</h2>
    ${salas.length ? '' : html`<p class="mudo">Nenhuma sala ainda.</p>`}
    <ul class="lista">${salas.map((s) => html`
      <li><a class="vidro item" href="/salas/${s.id}">
        <span>${s.titulo}</span>
        <span class="mono mudo">${s.estado} · ${s.falas} falas · ${dinheiro(s.custoUsd)}${s.comSintese ? html` · <span class="sintese-marcador">com síntese</span>` : ''}</span></a></li>`)}</ul>
  </section>
  <section>
    <h2>Nova sala</h2>
    <form class="vidro form" method="post" action="/salas" id="nova">
      <label>Título <input name="titulo" required maxlength="200"></label>
      <label>Rodadas <input name="rodadas" type="number" min="1" max="50" value="${rodadasPadrao}"></label>
      <fieldset id="assuntos"><legend>Assuntos</legend>
        <div class="assunto"><input name="assunto_titulo" placeholder="Título do assunto" required>
        <textarea name="assunto_texto" rows="5" placeholder="Cole aqui o texto, a oferta, o código…" required></textarea></div>
      </fieldset>
      <button type="button" class="botao-fantasma" id="mais-assunto">+ assunto</button>
      <fieldset><legend>Membros</legend>${MEMBROS_PADRAO.map((m) => html`
        <div class="membro">
          <input name="membro_nome" value="${m.nome}" required maxlength="40">
          <input name="membro_papel" value="${m.papel}" required>
          <input name="membro_personalidade" value="${m.personalidade}">
          <select name="membro_modelo">${opcoes(modelos[0])}</select>
          <select name="membro_raciocinio"><option value="0">sem raciocínio</option><option value="1">com raciocínio</option></select>
        </div>`)}
      </fieldset>
      <button class="botao">Criar sala</button>
    </form>
  </section>
</main>`, html`<script>
document.getElementById('mais-assunto').onclick = () => {
  const d = document.querySelector('.assunto').cloneNode(true);
  d.querySelectorAll('input,textarea').forEach((e) => (e.value = ''));
  document.getElementById('assuntos').appendChild(d);
};
</script>`);
}

/** Cartão da síntese e do placar (Plano 7): só a casca; o sala.js preenche pelo evento SSE `sintese`. */
export function cartaoSintese(salaId: number): Html {
  return html`<section class="vidro sintese-cartao" id="sintese" aria-live="polite">
    <div class="sintese-topo"><h2>Síntese</h2><span class="mono mudo" id="sintese-meta"></span></div>
    <p class="mudo" id="sintese-estado">Sem síntese ainda: ela sai quando as rodadas acabam.</p>
    <div class="sintese-corpo" id="sintese-corpo" hidden></div>
    <div class="placar" id="placar" hidden></div>
    <div class="sintese-acoes">
      <button class="botao-fantasma" id="refazer">Refazer síntese</button>
      <a class="botao-fantasma" href="/salas/${salaId}/exportar.md">Exportar .md</a>
    </div>
  </section>`;
}


export function paginaSala(s: SalaCompleta): string {
  const membros = s.membros.map((m) => ({ id: m.id, nome: m.nome, papel: m.papel, cor: corDaVoz(m.ordem) }));
  return layout(s.titulo, html`
<link rel="stylesheet" href="/palco/palco-vivo.css">
<header class="topo"><a class="marca" href="/">contraponto</a>
  <span class="pilula mono"><i class="ponto" id="ponto"></i><span id="gasto">US$ 0,0000</span> · <span id="nfalas">0</span> falas</span></header>
<main class="sala" data-sala="${s.id}">
  <p class="mono mudo centro-texto" id="estado">${s.estado}</p>
  <h1 class="titulo-sala">${s.titulo}</h1>
  <div class="cena" id="cena">
    <div class="palco-controles">
    <div class="palco-modelos" id="temas" role="group" aria-label="Visual">
      <button type="button" data-tema-opcao="palco" aria-pressed="true">Palco</button>
      <button type="button" data-tema-opcao="vidro" aria-pressed="false">Vidro</button>
      <button type="button" data-tema-opcao="comando" aria-pressed="false">Comando</button>
      <button type="button" data-tema-opcao="plasma" aria-pressed="false">Plasma</button>
    </div>
    <div class="palco-modelos" id="modelos" role="group" aria-label="Disposição do palco">
      <button type="button" data-disposicao="anfiteatro" aria-pressed="true">Anfiteatro</button>
      <button type="button" data-disposicao="constelacao" aria-pressed="false">Constelação</button>
      <button type="button" data-disposicao="mesa" aria-pressed="false">Mesa redonda</button>
    </div>
    </div>
    <div class="palco" id="palco" aria-label="Vozes da sala"><svg class="palco-fios" id="fios" aria-hidden="true"></svg></div>
    <article class="vidro fala-atual" id="atual"><p class="mudo">Aperte "Começar" para a sala conversar.</p></article>
  </div>
  <ol class="historico" id="historico"></ol>
  <div class="partitura" id="partitura" aria-label="Partitura da conversa"></div>
  ${cartaoSintese(s.id)}
  <div class="acoes" id="acoes">
    <button class="botao" data-acao="iniciar">Começar</button>
    <button class="botao-fantasma" data-acao="pausar">Pausar</button>
    <button class="botao-fantasma" data-acao="mais-rodada">+1 rodada</button>
    <button class="botao-fantasma" data-acao="encerrar">Encerrar</button>
  </div>
  <form class="compositor" id="compositor">
    <input id="texto" placeholder="Fale com a sala… @Nome chama alguém" autocomplete="off" maxlength="4000">
    <button class="botao">Enviar</button>
  </form>
</main>
<script id="membros" type="application/json">${JSON.stringify(membros)}</script>`, html`<script type="module" src="/palco/tema.js"></script><script type="module" src="/sala.js"></script>`);
}
