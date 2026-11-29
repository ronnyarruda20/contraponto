// Grafo do acervo. Dado do curador e dos itens é de terceiros: só textContent, link só http(s).
const CORES = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOMES = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };
const EVENTOS = {
  nasceu: 'nasceu', reforcada: 'reforçada', contestada: 'contestada', fundida_em: 'fundida em outra',
  recebeu_fusao: 'recebeu uma fusão', mudou_estado: 'mudou de estado', resultado_teste: 'resultado do teste',
};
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
    li.append(el('span', 'mono mudo', `${quando(e)} · ${e.autor === 'dono' ? 'você' : 'curador'} · ${EVENTOS[e.tipo] ?? e.tipo}`), el('p', null, e.motivo));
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

document.querySelectorAll('input[name=estado]').forEach((i) => (i.onchange = () => {
  if (!cy) return;
  filtrar();
  enquadrar();
}));
const inicial = Number(new URLSearchParams(location.search).get('ideia'));
// O Cytoscape mede os rótulos ao desenhar: medir com a fonte de reserva corta letras quando a Space Grotesk chega.
await document.fonts.ready;
if ((await carregarGrafo()) && Number.isInteger(inicial) && inicial > 0) await abrir(inicial);
