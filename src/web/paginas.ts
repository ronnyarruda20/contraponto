import type { ResumoSala, SalaCompleta } from '../db/repositorio.js';
import { html, type Html } from './html.js';

const CORES = ['#FFB547', '#3EE6C4', '#FF6FA8', '#7FB2FF', '#C9F06B', '#FF9B5C'];
export const corDaVoz = (ordem: number) => CORES[ordem % CORES.length];

function layout(titulo: string, corpo: Html, scripts: Html | '' = ''): string {
  return String(html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo} · Contraponto</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Geist+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/palco.css">
</head>
<body>${corpo}${scripts}</body>
</html>`);
}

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

const DINHEIRO = (v: number | null) => (v == null ? 'sem preço' : `US$ ${v.toFixed(4).replace('.', ',')}`);

const MEMBROS_PADRAO = [
  { nome: 'Cética', papel: 'Cliente desconfiada que precisa ser convencida com número', personalidade: 'Desconfia de tudo e pede prova e número.' },
  { nome: 'Pragmático', papel: 'Consultor financeiro de pequenas empresas', personalidade: 'Pergunta quanto custa, quanto demora e qual o primeiro passo.' },
  { nome: 'Provocadora', papel: 'Estrategista de marketing', personalidade: 'Faz a pergunta incômoda que ninguém fez.' },
];

export function paginaInicio(salas: ResumoSala[], modelos: string[], rodadasPadrao: number): string {
  const opcoes = (sel: string) => modelos.map((m) => html`<option ${m === sel ? html`selected` : ''}>${m}</option>`);
  return layout('Salas', html`
<header class="topo"><span class="marca">contraponto</span>
  <form method="post" action="/sair"><button class="botao-fantasma">Sair</button></form></header>
<main class="duas">
  <section>
    <h2>Salas</h2>
    ${salas.length ? '' : html`<p class="mudo">Nenhuma sala ainda.</p>`}
    <ul class="lista">${salas.map((s) => html`
      <li><a class="vidro item" href="/salas/${s.id}">
        <span>${s.titulo}</span>
        <span class="mono mudo">${s.estado} · ${s.falas} falas · ${DINHEIRO(s.custoUsd)}</span></a></li>`)}</ul>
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

export function paginaSala(s: SalaCompleta): string {
  const membros = s.membros.map((m) => ({ id: m.id, nome: m.nome, papel: m.papel, cor: corDaVoz(m.ordem) }));
  return layout(s.titulo, html`
<header class="topo"><a class="marca" href="/">contraponto</a>
  <span class="pilula mono"><i class="ponto" id="ponto"></i><span id="gasto">US$ 0,0000</span> · <span id="nfalas">0</span> falas</span></header>
<main class="sala" data-sala="${s.id}">
  <p class="mono mudo centro-texto" id="estado">${s.estado}</p>
  <h1 class="titulo-sala">${s.titulo}</h1>
  <div class="palco" id="palco">${membros.map((m) => html`
    <div class="voz" data-id="${m.id}" style="--cor:${m.cor}">
      <div class="avatar">${m.nome.slice(0, 1).toUpperCase()}</div>
      <strong>${m.nome}</strong><span class="mono mudo">${m.papel}</span>
    </div>`)}</div>
  <article class="vidro fala-atual" id="atual"><p class="mudo">Aperte "Começar" para a sala conversar.</p></article>
  <ol class="historico" id="historico"></ol>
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
<script id="membros" type="application/json">${JSON.stringify(membros)}</script>`, html`<script src="/sala.js"></script>`);
}
