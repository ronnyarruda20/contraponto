// Grafo do acervo. Dado do curador e dos itens é de terceiros: só textContent, link só http(s).
import { andamentoDoPedido, estadoDoRanking, fracaoDaNota, lerRanking, notaTexto, pontosTexto, quandoGerado, semAnterior, setaDe } from '/palco/ranking.js';
import { andamentoDaTriagem, contagemTexto, estadoDaTriagem, lerTriagem, marcaDaTriagem, vereditoTexto, votosPorGrupo } from '/palco/triagem.js';
const CORES = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOMES = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };
const EVENTOS = {
  nasceu: 'nasceu', reforcada: 'reforçada', contestada: 'contestada', fundida_em: 'fundida em outra',
  recebeu_fusao: 'recebeu uma fusão', mudou_estado: 'mudou de estado', resultado_teste: 'resultado do teste',
  revisao: 'revisão do ponto fraco',
};
// Quem escreveu o evento: o curador (rodada e fila de ideias novas), o dono (resultado de teste) ou a fila (revisão).
const AUTORES = { dono: 'você', curador: 'curador', fila: 'fila' };
const RELACOES = { apoia: 'apoia', contradiz: 'contradiz', fundida: 'fundida' };
const EFEITOS = [['reforca', 'reforça (+2)'], ['contesta', 'contesta (−2)'], ['mata', 'mata a ideia']];

const ESTILO = [
  { selector: 'node', style: {
    'background-color': 'data(cor)', 'background-opacity': 0.35, 'border-width': 2, 'border-color': 'data(cor)',
    width: 'data(tamanho)', height: 'data(tamanho)', label: 'data(titulo)', color: '#F4F1FF',
    'font-family': 'Space Grotesk, system-ui, sans-serif', 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': '140px',
    'text-valign': 'bottom', 'text-margin-y': 6 } },
  { selector: 'node:selected', style: { 'border-color': '#FFFFFF', 'border-width': 3, 'background-opacity': 0.6 } },
  { selector: 'edge', style: {
    width: 2, 'curve-style': 'unbundled-bezier', 'control-point-distances': 30, 'line-color': '#9A93B8',
    'target-arrow-shape': 'triangle', 'target-arrow-color': '#9A93B8', 'arrow-scale': 0.8, opacity: 0.8 } },
  { selector: 'edge[tipo = "apoia"]', style: { 'line-color': '#3EE68B', 'target-arrow-color': '#3EE68B', 'underlay-color': '#3EE68B', 'underlay-opacity': 0.15, 'underlay-padding': 3 } },
  { selector: 'edge[tipo = "contradiz"]', style: { 'line-color': '#FF4D6D', 'target-arrow-color': '#FF4D6D', 'underlay-color': '#FF4D6D', 'underlay-opacity': 0.15, 'underlay-padding': 3 } },
  { selector: 'edge[tipo = "fundida"]', style: { 'line-style': 'dashed', opacity: 0.45 } },
];

const $ = (s) => document.querySelector(s);
const tamanho = (forca) => Math.min(90, 26 + 8 * Math.max(0, forca));
const quando = (e) => (e.dia ? e.dia.split('-').reverse().join('/') : new Date(e.criadaEm).toLocaleDateString('pt-BR'));
const linkSeguro = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
let cy = null;
let selecionada = null;

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}

function visiveis() {
  return new Set([...document.querySelectorAll('input[name=estado]:checked')].map((i) => i.value));
}

function filtrar() {
  const on = visiveis();
  cy.nodes().forEach((n) => n.style('display', on.has(n.data('estado')) ? 'element' : 'none'));
}

// Com poucas ideias o ajuste à tela dá zoom demais: limita para os rótulos não se encavalarem.
function enquadrar() {
  if (!cy) return;
  cy.resize();
  cy.fit(cy.elements(':visible'), 40);
  if (cy.zoom() > 1.1) {
    cy.zoom(1.1);
    cy.center();
  }
}

let espera = null;
window.addEventListener('resize', () => {
  clearTimeout(espera);
  espera = setTimeout(enquadrar, 150);
});

/** Devolve false se não conseguiu ler o acervo (o aviso já fica no painel). */
async function carregarGrafo() {
  let dados;
  try {
    const r = await fetch('/api/acervo');
    if (!r.ok) throw new Error('status ' + r.status);
    dados = await r.json();
  } catch {
    $('#painel').replaceChildren(el('p', 'erro', 'Não consegui ler o acervo. Recarregue a página.'));
    return false;
  }
  const { ideias, relacoes } = dados;
  $('#vazio').hidden = ideias.length > 0;
  const elementos = [
    ...ideias.map((i) => ({ data: { id: 'i' + i.id, ideia: i.id, titulo: i.titulo, estado: i.estado, cor: CORES[i.estado], tamanho: tamanho(i.forca) } })),
    ...relacoes.map((x) => ({ data: { id: `r${x.de}-${x.para}-${x.tipo}`, source: 'i' + x.de, target: 'i' + x.para, tipo: x.tipo } })),
  ];
  if (cy) cy.destroy();
  cy = cytoscape({ container: $('#grafo'), elements: elementos, style: ESTILO, wheelSensitivity: 0.2, minZoom: 0.3, maxZoom: 2.5 });
  const arranjo = cy.layout({
    name: 'cose', animate: false, padding: 50, nodeDimensionsIncludeLabels: true,
    nodeRepulsion: () => 20000, idealEdgeLength: () => 160,
  });
  filtrar();
  arranjo.one('layoutstop', enquadrar);
  arranjo.run();
  cy.on('tap', 'node', (ev) => abrir(ev.target.data('ideia')));
  if (selecionada) cy.$id('i' + selecionada).select();
  return true;
}

function formResultado(id) {
  const f = el('form', 'resultado');
  const rotulo = el('label', null, 'Resultado do teste');
  const t = el('textarea');
  t.name = 'texto'; t.rows = 3; t.required = true; t.maxLength = 2000;
  t.placeholder = 'O que aconteceu? Ex.: conversei com 5, 2 pagariam';
  rotulo.append(t);
  const s = el('select');
  s.name = 'efeito';
  for (const [v, n] of EFEITOS) {
    const o = el('option', null, n);
    o.value = v;
    s.append(o);
  }
  const b = el('button', 'botao', 'Registrar resultado do teste');
  const msg = el('p', 'mono mudo');
  f.append(rotulo, s, b, msg);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (s.value === 'mata' && !confirm('Matar esta ideia? Ela sai do acervo aberto.')) return;
    b.disabled = true;
    let r;
    try {
      r = await fetch(`/api/ideias/${id}/resultado`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: t.value, efeito: s.value }),
      });
    } catch {
      msg.textContent = 'Não gravou: sem conexão com o servidor.';
      return;
    } finally {
      b.disabled = false;
    }
    if (!r.ok) {
      msg.textContent = 'Não gravou: ' + ((await r.json().catch(() => ({}))).erro ?? 'erro ' + r.status);
      return;
    }
    if (await carregarGrafo()) await abrir(id);
  };
  return f;
}

async function abrir(id) {
  selecionada = id;
  history.replaceState(null, '', '/acervo?ideia=' + id);
  if (cy) {
    cy.elements().unselect();
    cy.$id('i' + id).select();
  }
  const p = $('#painel');
  let r;
  try {
    r = await fetch('/api/ideias/' + id);
  } catch {
    if (id === selecionada) p.replaceChildren(el('p', 'erro', 'Sem conexão com o servidor.'));
    return;
  }
  // Cliques rápidos: só a resposta da ideia selecionada por último pode desenhar o painel.
  if (id !== selecionada) return;
  if (!r.ok) {
    p.replaceChildren(el('p', 'erro', 'Ideia não encontrada.'));
    return;
  }
  const i = await r.json();
  if (id !== selecionada) return;
  const estado = el('span', 'estado-pilula mono', `${NOMES[i.estado] ?? i.estado} · força ${i.forca}`);
  estado.style.setProperty('--cor', CORES[i.estado] ?? '#9A93B8');
  p.replaceChildren(estado, el('h2', null, i.titulo), el('p', 'descricao', i.descricao));
  const secaoTriagem = el('section', 'tr-secao');
  secaoTriagem.id = 'triagem-secao';
  secaoTriagem.dataset.ideia = String(i.id);
  secaoTriagem.dataset.morta = i.estado === 'morta' ? '1' : '0';
  p.append(secaoTriagem);
  desenharTriagemNoPainel();
  // Tela estreita: o painel fica empilhado depois do ranking e do grafo. Sem rolar até ele, o toque parece não fazer nada.
  const caixa = p.getBoundingClientRect();
  if (caixa.top >= innerHeight || caixa.bottom <= 0) p.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (i.teste) {
    const t = el('div', 'teste');
    t.append(el('span', 'mono mudo', 'TESTE DE UMA SEMANA'), el('p', null, i.teste));
    p.append(t);
  }
  if (i.estado !== 'morta') p.append(formResultado(i.id));

  p.append(el('h3', null, 'Histórico'));
  const eventos = el('ol', 'eventos');
  for (const e of i.eventos) {
    const li = el('li', e.autor === 'dono' ? 'do-dono' : null);
    li.append(el('span', 'mono mudo', `${quando(e)} · ${AUTORES[e.autor] ?? e.autor} · ${EVENTOS[e.tipo] ?? e.tipo}`), el('p', null, e.motivo));
    eventos.append(li);
  }
  p.append(eventos);

  if (i.itens.length) {
    p.append(el('h3', null, 'Itens que sustentam'));
    const itens = el('ul', 'itens');
    for (const x of i.itens) {
      const li = el('li');
      li.append(el('span', 'mono mudo', (x.fonte || 'fonte?') + ' · '));
      const link = linkSeguro(x.link);
      if (link) {
        const a = el('a', null, x.titulo);
        a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
        li.append(a);
      } else li.append(el('span', null, x.titulo));
      itens.append(li);
    }
    p.append(itens);
  }

  if (i.relacoes.length) {
    p.append(el('h3', null, 'Relações'));
    const rel = el('ul', 'relacoes');
    for (const x of i.relacoes) {
      const li = el('li');
      const seta = x.sentido === 'saida' ? '→' : '←';
      li.append(el('span', 'mono mudo', `${RELACOES[x.tipo] ?? x.tipo} ${seta} `));
      const b = el('button', null, x.titulo);
      b.type = 'button';
      b.onclick = () => abrir(x.id);
      li.append(b);
      rel.append(li);
    }
    p.append(rel);
  }
}


// ---- Ranking: lista ordenada acima do grafo. Clicar numa linha abre o mesmo detalhe do nó e mostra os
// motivos dos membros. Enquanto a rota não existir no servidor (404) a seção fica escondida.
let ranking = null, rankingExiste = true, pedidoFeito = false, avisoRanking = '';
let geradoAntesDoPedido = null, viuAndamento = false, reaberto = true, pedidoEm = 0;
const ESPERA_MAXIMA_MS = 15 * 60_000; // depois disso o pedido é dado por perdido, em vez de ficar preso
const abertas = new Set();

function linhaDoRanking(i, criterios, primeiro) {
  const li = el('li', 'rk-item' + (i.estado === 'morta' ? ' morta' : ''));
  const b = el('button', 'rk-linha');
  b.type = 'button';
  const seta = setaDe(i.variacao, primeiro);
  const pos = el('span', 'rk-pos');
  const marca = el('span', 'rk-seta mono ' + seta.classe, seta.texto);
  marca.title = seta.leitura;
  pos.append(el('strong', 'mono', String(i.posicao)), marca);
  const meio = el('span', 'rk-meio');
  const estado = el('span', 'rk-estado mono', NOMES[i.estado] ?? i.estado);
  estado.style.setProperty('--cor', CORES[i.estado] ?? '#9A93B8');
  const selos = el('span', 'rk-selos');
  const selo = seloDaTriagem(i.ideiaId);
  selos.append(estado);
  if (selo) selos.append(selo);
  meio.append(el('span', 'rk-titulo', i.titulo), selos);
  b.append(pos, meio);
  const resumo = el('p', 'rk-notas mono mudo');
  for (const c of criterios) {
    const v = i.criterios?.[c.chave];
    const cel = el('span', 'rk-crit');
    cel.title = `${c.nome}: ${notaTexto(v)} de 10 (peso ${c.peso})`;
    const barra = el('i', 'rk-barra');
    barra.style.setProperty('--v', String(fracaoDaNota(v)));
    cel.append(el('span', 'mono', notaTexto(v)), barra);
    b.append(cel);
    resumo.append(el('span', null, `${c.nome} ${notaTexto(v)}`));
  }
  b.append(el('strong', 'rk-pontos mono', pontosTexto(i.pontos)));
  const motivos = el('div', 'rk-motivos');
  motivos.hidden = !abertas.has(i.ideiaId);
  b.setAttribute('aria-expanded', String(!motivos.hidden));
  motivos.append(resumo);
  if (i.motivos?.length) {
    const ul = el('ul');
    for (const m of i.motivos) { const item = el('li'); item.append(el('span', 'mono mudo', m.membro), el('span', null, m.motivo)); ul.append(item); }
    motivos.append(ul);
  } else motivos.append(el('p', 'mudo', 'Sem motivos registrados.'));
  b.onclick = () => {
    const abre = motivos.hidden;
    motivos.hidden = !abre;
    b.setAttribute('aria-expanded', String(abre));
    if (abre) abertas.add(i.ideiaId); else abertas.delete(i.ideiaId);
    abrir(i.ideiaId);
  };
  li.append(b, motivos);
  return li;
}

function desenharRanking() {
  const secao = $('#ranking');
  secao.hidden = !rankingExiste;
  if (!rankingExiste) return;
  const estado = ranking ? estadoDoRanking(ranking, { detalhe: true }) : 'Não consegui ler o ranking.';
  // "pedido feito" só para o pedido que saiu do botão desta página.
  $('#ranking-estado').textContent = avisoRanking || (pedidoFeito ? 'pedido feito · ' + estado : estado);
  // Parado, o pedido pendente não anda sozinho: o botão é justamente o que reabre.
  $('#ranquear').disabled = pedidoFeito || !!(ranking?.gerando || (ranking?.pendente && !ranking?.parado));
  $('#ranking-estado').classList.toggle('erro', !avisoRanking && !!ranking?.parado && !ranking?.gerando);
  const ideias = ranking?.ideias ?? [], criterios = ranking?.criterios ?? [];
  const cab = $('#ranking-cab'), lista = $('#ranking-lista');
  cab.hidden = lista.hidden = !ideias.length;
  secao.style.setProperty('--n', String(criterios.length));
  if (!ideias.length) { lista.replaceChildren(); return; }
  cab.replaceChildren(el('span', 'mono mudo', '#'), el('span', 'mono mudo', 'ideia'), ...criterios.map((c) => {
    const s = el('span', 'mono mudo rk-crit', c.nome);
    s.title = `${c.nome} · peso ${c.peso}`;
    s.append(el('i', null, '×' + c.peso));
    return s;
  }), el('span', 'mono mudo rk-pontos', 'pontos'));
  const primeiro = semAnterior(ideias);
  lista.replaceChildren(...ideias.map((i) => linhaDoRanking(i, criterios, primeiro)));
}

let relogioRanking = null;
async function atualizarRanking() {
  clearTimeout(relogioRanking);
  if (!document.hidden) {
    const r = await lerRanking();
    rankingExiste = r.existe;
    if (r.dados) {
      if (pedidoFeito) {
        if (!r.dados.parado) { reaberto = true; if (r.dados.pendente) viuAndamento = true; }
        if (r.dados.gerando) viuAndamento = true;
        let andamento = andamentoDoPedido(geradoAntesDoPedido, r.dados, viuAndamento, reaberto);
        if (andamento === 'esperando' && Date.now() - pedidoEm > ESPERA_MAXIMA_MS) andamento = 'perdido';
        if (andamento !== 'esperando') pedidoFeito = false;
        if (andamento === 'falhou') avisoRanking = 'Não saiu ranking novo' + (r.dados.ultimaFalha?.motivo ? ': ' + r.dados.ultimaFalha.motivo : ': as IAs não deram notas válidas.') + ' Tente de novo.';
        if (andamento === 'perdido') avisoRanking = 'O pedido não teve resposta em 15 minutos. Tente de novo.';
      }
      ranking = r.dados;
    }
    desenharRanking();
  }
  const rapido = rankingExiste && (pedidoFeito || ranking?.gerando || ranking?.pendente);
  relogioRanking = setTimeout(atualizarRanking, rapido ? 5_000 : 60_000);
}

$('#ranquear').onclick = async () => {
  avisoRanking = '';
  let r;
  try { r = await fetch('/api/ranking/refazer', { method: 'POST' }); } catch { r = null; }
  if (r && (r.ok || r.status === 202)) { pedidoFeito = true; viuAndamento = false; reaberto = !ranking?.parado; pedidoEm = Date.now(); geradoAntesDoPedido = ranking?.geradoEm ?? null; }
  else avisoRanking = 'Não deu para pedir o ranking' + (r ? `: ${(await r.json().catch(() => ({}))).erro ?? 'erro ' + r.status}` : ': sem conexão com o servidor.');
  desenharRanking();
  atualizarRanking();
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarRanking(); });
atualizarRanking();


// ---- Segunda triagem: 20 perfis avaliam, em separado, cada ideia acima do corte do ranking. Na lista entra
// uma marca por ideia; no painel de detalhe, os votos por grupo (quem barra primeiro) e o botão de avaliar.
// Enquanto a rota não existir no servidor (404) nada disso aparece.
let triagem = null, triagemExiste = true, pedidoTriagem = null, avisoTriagem = null;
const triagemDe = (ideiaId) => triagem?.ideias?.find((i) => i.ideiaId === ideiaId)?.triagem ?? null;

function seloDaTriagem(ideiaId) {
  const m = triagemExiste ? marcaDaTriagem(triagemDe(ideiaId)) : null;
  return m ? el('span', 'tr-selo mono ' + m.classe, m.texto) : null;
}

function votoDaTriagem(v) {
  const caixa = el('div', 'tr-voto ' + (v.veredito ?? 'sem'));
  const topo = el('div', 'tr-voto-topo');
  const nome = el('strong', null, v.nome);
  if (v.julga) nome.title = v.julga;
  topo.append(nome, el('span', 'tr-veredito mono', vereditoTexto(v.veredito)));
  if (v.nota != null) topo.append(el('span', 'mono mudo', 'nota ' + notaTexto(v.nota)));
  caixa.append(topo);
  if (v.objecao) caixa.append(el('p', null, v.objecao));
  if (v.mudaria) { const m = el('p', 'tr-mudaria'); m.append(el('span', 'mono mudo', 'mudaria de opinião: '), document.createTextNode(v.mudaria)); caixa.append(m); }
  return caixa;
}

function desenharTriagemNoPainel() {
  const sec = document.getElementById('triagem-secao');
  if (!sec) return;
  sec.hidden = !triagemExiste || !triagem;
  if (sec.hidden) return;
  const id = Number(sec.dataset.ideia), morta = sec.dataset.morta === '1', t = triagemDe(id);
  const marca = marcaDaTriagem(t);
  const blocos = [el('h3', null, 'Segunda triagem · 20 perfis')];
  if (marca) {
    const linha = el('p', 'tr-resultado');
    linha.append(el('span', 'tr-selo mono ' + marca.classe, marca.texto));
    // A média dos 20 é o número que resume a triagem: vem em destaque, antes da data e do custo.
    if (t.media != null) linha.append(el('strong', 'tr-media mono', 'média ' + notaTexto(t.media)));
    const extras = [];
    if (t.feitaEm) extras.push(quandoGerado(t.feitaEm));
    if (t.custoUsd != null) extras.push('US$ ' + Number(t.custoUsd).toFixed(4).replace('.', ','));
    if (extras.length) linha.append(el('span', 'mono mudo', extras.join(' · ')));
    blocos.push(linha);
    if (t.estado === 'pronta') blocos.push(el('p', 'mono mudo', contagemTexto(t)));
    if (t.estado === 'falhou' && t.motivo) blocos.push(el('p', 'erro', t.motivo));
  } else blocos.push(el('p', 'mudo', 'Ainda não avaliada pelos 20 perfis.'));

  const meu = pedidoTriagem?.ideiaId === id;
  const andando = meu || t?.estado === 'gerando' || triagem.pedidoManual === id;
  if (!morta) {
    const b = el('button', 'botao-fantasma', t ? 'Avaliar de novo' : 'Avaliar com os 20 perfis');
    b.type = 'button';
    // O servidor guarda um pedido manual por vez: com um esperando, os botões das outras ideias ficam travados.
    const outro = triagem.pedidoManual != null && triagem.pedidoManual !== id;
    b.disabled = andando || !!pedidoTriagem || outro;
    if (outro) b.title = 'Já há um pedido de avaliação esperando a vez.';
    b.onclick = () => pedirTriagem(id);
    blocos.push(b);
  }
  if (t?.estado === 'pronta') {
    // Abre a tela Ao vivo com os 20 perfis desta ideia em cena, na frente da reprise.
    const a = el('a', 'botao-fantasma', 'Ver no palco');
    a.href = '/ao-vivo?triagem=' + id;
    blocos.push(a);
  }
  if (avisoTriagem?.ideiaId === id) blocos.push(el('p', 'erro', avisoTriagem.texto));
  else if (andando && t?.estado !== 'gerando') blocos.push(el('p', 'mono mudo', 'pedido feito' + (triagem.motivoEspera ? ' · esperando: ' + triagem.motivoEspera : ': sai quando a rodada, a fila e o ranking pararem')));

  for (const g of votosPorGrupo(t?.estado === 'pronta' ? t : null, triagem.grupos, triagem.perfis)) {
    const d = el('details', 'tr-grupo');
    // Todos os grupos nascem abertos: as opiniões são o que o dono veio ler. Quem fechar um, ele fica fechado.
    d.open = true;
    const s = el('summary');
    s.append(el('span', null, g.nome), el('span', 'mono mudo', contagemTexto(g.contagem)));
    d.append(s, ...g.votos.map(votoDaTriagem));
    blocos.push(d);
  }
  // Redesenhar não pode fechar o grupo que a pessoa abriu.
  const abertos = new Set([...sec.querySelectorAll('details[open] > summary > span:first-child')].map((x) => x.textContent));
  const tinha = sec.querySelector('details') != null;
  sec.replaceChildren(...blocos);
  if (tinha) for (const d of sec.querySelectorAll('details')) d.open = abertos.has(d.querySelector('summary > span').textContent);
}

function desenharEstadoDaTriagem() {
  const p = $('#triagem-estado'), e = triagemExiste ? estadoDaTriagem(triagem) : null;
  p.hidden = !e;
  if (!e) return;
  p.textContent = e.texto;
  p.classList.toggle('erro', e.alerta);
}

let relogioTriagem = null;
async function atualizarTriagem() {
  clearTimeout(relogioTriagem);
  if (!document.hidden) {
    const r = await lerTriagem();
    triagemExiste = r.existe;
    if (r.dados) {
      if (pedidoTriagem) {
        const p = pedidoTriagem;
        if (r.dados.pedidoManual === p.ideiaId) p.viu = true;
        let andamento = andamentoDaTriagem(p.idAntes, p.ideiaId, r.dados, p.viu);
        if (andamento === 'esperando' && Date.now() - p.em > ESPERA_MAXIMA_MS) andamento = 'perdido';
        if (andamento !== 'esperando') pedidoTriagem = null;
        // Na falha, o motivo já aparece no bloco, vindo da própria triagem.
        if (andamento === 'nao_atendido') avisoTriagem = { ideiaId: p.ideiaId, texto: 'O pedido não foi atendido: a ideia saiu do acervo aberto antes da vez dela.' };
        if (andamento === 'perdido') avisoTriagem = { ideiaId: p.ideiaId, texto: 'O pedido não teve resposta em 15 minutos. Tente de novo.' };
      }
      triagem = r.dados;
    }
    desenharEstadoDaTriagem();
    desenharTriagemNoPainel();
    desenharRanking();
  }
  const rapido = triagemExiste && (pedidoTriagem || triagem?.gerando || triagem?.pedidoManual != null);
  relogioTriagem = setTimeout(atualizarTriagem, rapido ? 5_000 : 60_000);
}

async function pedirTriagem(ideiaId) {
  avisoTriagem = null;
  let r;
  try {
    r = await fetch('/api/triagem2/refazer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ideiaId }) });
  } catch { r = null; }
  if (r && (r.ok || r.status === 202)) pedidoTriagem = { ideiaId, idAntes: triagemDe(ideiaId)?.id ?? null, viu: false, em: Date.now() };
  else avisoTriagem = { ideiaId, texto: 'Não deu para pedir a avaliação' + (r ? `: ${(await r.json().catch(() => ({}))).erro ?? 'erro ' + r.status}` : ': sem conexão com o servidor.') };
  desenharTriagemNoPainel();
  atualizarTriagem();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarTriagem(); });
atualizarTriagem();

document.querySelectorAll('input[name=estado]').forEach((i) => (i.onchange = () => {
  if (!cy) return;
  filtrar();
  enquadrar();
}));
const inicial = Number(new URLSearchParams(location.search).get('ideia'));
// O Cytoscape mede os rótulos ao desenhar: medir com a fonte de reserva corta letras quando a Space Grotesk chega.
await document.fonts.ready;
if ((await carregarGrafo()) && Number.isInteger(inicial) && inicial > 0) await abrir(inicial);
