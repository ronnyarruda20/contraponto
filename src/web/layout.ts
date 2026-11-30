import { html, type Html } from './html.js';

export function layout(titulo: string, corpo: Html, scripts: Html | '' = '', classeCorpo = ''): string {
  return String(html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo} · Contraponto</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Geist+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&display=swap">
<link rel="stylesheet" href="/palco.css">
<link rel="stylesheet" href="/palco/temas.css">
<script>try{var t=localStorage.getItem('contraponto.tema');if(t==='vidro'||t==='comando'||t==='plasma')document.documentElement.dataset.tema=t}catch(e){}</script>
</head>
<body class="${classeCorpo}">${corpo}${scripts}</body>
</html>`);
}

export const dinheiro = (v: number | null) => (v == null ? 'sem preço' : `US$ ${v.toFixed(4).replace('.', ',')}`);

export type Secao = 'salas' | 'aovivo' | 'acervo' | 'radar' | 'monitor' | 'ajustes';

export function topo(atual: Secao): Html {
  const link = (href: string, nome: string, chave: Secao) =>
    html`<a class="nav${atual === chave ? ' ativo' : ''}" href="${href}">${nome}</a>`;
  return html`<header class="topo"><a class="marca" href="/">contraponto</a>
  <nav class="navegacao">${link('/', 'Salas', 'salas')}${link('/ao-vivo', 'Ao vivo', 'aovivo')}${link('/acervo', 'Acervo', 'acervo')}${link('/radar', 'Radar', 'radar')}${link('/monitor', 'Monitor', 'monitor')}${link('/ajustes', 'Ajustes', 'ajustes')}
    <form method="post" action="/sair"><button class="botao-fantasma">Sair</button></form></nav></header>`;
}
