import { criarFundo, criarPartitura, fotografar, revelar, voarParaHistorico } from '/palco/efeitos.js';
import { criarPalco } from '/palco/motor.js';
import { calor, citados } from '/palco/texto.js';

const raiz = document.querySelector('[data-sala]');
const id = raiz.dataset.sala;
const bruto = document.getElementById('membros').innerHTML;
const membros = JSON.parse(new DOMParser().parseFromString(bruto, 'text/html').documentElement.textContent);
const porId = Object.fromEntries(membros.map((m) => [m.id, m]));
const $ = (s) => document.querySelector(s);
const falas = [];
const vistas = new Set();

const corDe = (f) => (f.salaMembroId && porId[f.salaMembroId]?.cor) || '#A99BFF';
const dinheiro = (v) => 'US$ ' + v.toFixed(4).replace('.', ',');

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}

// ---- Palco vivo: o motor cuida dos orbes; aqui só se diz quem pensa, quem fala e quem foi citado.
const reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches;
const parado = () => reduzido || document.hidden;
const palco = criarPalco({ palco: $('#palco'), fios: $('#fios'), membros, reduzido });
const fundo = criarFundo();
const partitura = criarPartitura($('#partitura'), irParaFala);
// As falas que chegam antes do primeiro evento `estado` são histórico: entram inteiras, sem movimento.
let aoVivo = false;
let revelando = null;
let depoisDeRevelar = null;

const CHAVE_PALCO = 'contraponto.palco';
function escolherPalco(nome, gravar) {
  palco.disposicao(nome);
  document.querySelectorAll('[data-disposicao]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.disposicao === nome)));
  if (gravar) try { localStorage.setItem(CHAVE_PALCO, nome); } catch { /* navegador sem armazenamento: vale só nesta visita */ }
}
document.querySelectorAll('[data-disposicao]').forEach((b) => (b.onclick = () => escolherPalco(b.dataset.disposicao, true)));
let guardado = null;
try { guardado = localStorage.getItem(CHAVE_PALCO); } catch { /* idem */ }
escolherPalco(['anfiteatro', 'constelacao', 'mesa'].includes(guardado) ? guardado : 'anfiteatro', false);

function irParaFala(falaId) {
  const li = [...$('#historico').children].find((x) => x.dataset.id === String(falaId));
  const alvo = li || $('#atual');
  if (li) {
    li.classList.add('aberta', 'achada');
    setTimeout(() => li.classList.remove('achada'), 1600);
  }
  alvo.scrollIntoView({ block: 'center', behavior: reduzido ? 'auto' : 'smooth' });
}

// Quem falou há pouco segue aceso: k = quantas falas de membro vieram depois da última dele.
function atualizarCalor() {
  const ditas = falas.filter((f) => f.autorTipo === 'membro' && f.salaMembroId && f.estado === 'ok');
  const porMembro = {};
  ditas.forEach((f, i) => { porMembro[f.salaMembroId] = calor(ditas.length - 1 - i); });
  palco.calor(porMembro);
}

function terminarRevelacao() {
  revelando?.terminar();
  revelando = null;
}

function mostrarAtual(f, pensando, animar) {
  const a = $('#atual');
  if (pensando) {
    // Com fala na tela, ela continua lá enquanto o próximo pensa: só entra uma linha avisando quem é.
    a.querySelector('.proximo')?.remove();
    const pontos = el('div', 'pensando');
    pontos.append(el('i'), el('i'), el('i'));
    if (falas.length) {
      const linha = el('div', 'proximo', pensando.nome + ' · pensando');
      linha.style.setProperty('--cor-proximo', pensando.cor || '#A99BFF');
      linha.append(pontos);
      a.append(linha);
      return [];
    }
    a.replaceChildren(el('span', 'autor', pensando.nome + ' · pensando'), pontos);
    a.style.setProperty('--cor', pensando.cor || '#A99BFF');
    return [];
  }
  a.replaceChildren();
  a.style.setProperty('--cor', corDe(f));
  a.append(el('span', 'autor', f.autorNome + (f.estado === 'ok' ? '' : ' · ' + f.estado)));
  const texto = el('p', 'texto');
  a.append(texto);
  const meta = f.uso ? `${f.uso.entrada + f.uso.entradaCache + f.uso.saida} tokens · ${f.custoUsd == null ? 'sem preço' : dinheiro(f.custoUsd)}${f.modelo ? ' · ' + f.modelo : ''}` : '';
  const rodape = f.autorTipo === 'membro' ? el('span', 'mono mudo meta-oculta', meta) : null;
  if (rodape) a.append(rodape);
  const marcas = f.autorTipo === 'membro' && f.estado === 'ok'
    ? citados(f.texto || '', membros, f.salaMembroId).map((c) => ({ ...c, cor: porId[c.id]?.cor || '#A99BFF' }))
    : [];
  let esta = null;
  esta = revelar(texto, f.texto || f.motivo || '', {
    marcas,
    instantaneo: !animar,
    // O custo só aparece quando a fala termina de nascer.
    aoTerminar: () => {
      rodape?.classList.remove('meta-oculta');
      if (!animar) return;
      partitura.aoVivo(null);
      if (revelando === esta) revelando = null;
      const depois = depoisDeRevelar;
      depoisDeRevelar = null;
      depois?.();
    },
  });
  if (animar) revelando = esta;
  return marcas;
}

function redesenharHistorico() {
  const h = $('#historico');
  h.replaceChildren();
  for (const f of falas.slice(0, -1).reverse()) {
    const li = el('li', f.estado === 'falhou' ? 'falhou' : '');
    li.dataset.id = String(f.id);
    li.style.setProperty('--cor', corDe(f));
    li.append(el('span', 'nome', f.autorNome), el('span', 'corpo', f.texto || f.motivo || f.estado));
    li.onclick = () => li.classList.toggle('aberta');
    h.append(li);
  }
  const total = falas.reduce((s, f) => s + (f.custoUsd || 0), 0);
  $('#gasto').textContent = dinheiro(total);
  $('#nfalas').textContent = String(falas.filter((f) => f.autorTipo === 'membro' && f.estado !== 'pulada').length);
}

function novaFala(f) {
  if (vistas.has(f.id)) return;
  vistas.add(f.id);
  const deMembro = f.autorTipo === 'membro' && !!f.salaMembroId;
  const animar = aoVivo && !parado() && deMembro && f.estado === 'ok' && !!f.texto;
  const voa = aoVivo && !parado() && falas.length > 0;
  const de = voa ? $('#atual').getBoundingClientRect() : null;
  const antes = voa ? fotografar($('#historico')) : null;
  depoisDeRevelar = null;
  terminarRevelacao();
  falas.push(f);
  const marcas = mostrarAtual(f, null, animar);
  partitura.adicionar(f, corDe(f));
  redesenharHistorico();
  if (voa) voarParaHistorico(de, $('#historico'), antes);
  atualizarCalor();
  if (!aoVivo || !deMembro) return;
  palco.falando(f.salaMembroId);
  palco.citar(marcas.map((m) => m.id));
  fundo.cor(corDe(f));
  if (animar) partitura.aoVivo(f.id);
}

function descansar() {
  palco.repouso();
  fundo.cor(null);
}

function estado(e) {
  aoVivo = true;
  $('#estado').textContent = e.estado + (e.motivo ? ' · ' + e.motivo : '');
  $('#ponto').classList.toggle('vivo', e.estado === 'rodando');
  const falhou = falas.at(-1)?.estado === 'falhou';
  let pular = document.getElementById('pular');
  if (e.estado === 'pausada' && falhou && !pular) {
    pular = el('button', 'botao-fantasma', 'Pular ' + falas.at(-1).autorNome);
    pular.id = 'pular';
    pular.onclick = () => post('pular', { salaMembroId: falas.at(-1).salaMembroId }).then(() => pular.remove());
    $('#acoes').append(pular);
  } else if (!(e.estado === 'pausada' && falhou)) pular?.remove();
  if (e.estado !== 'rodando') {
    $('#atual').querySelector('.proximo')?.remove();
    // Se a última fala ainda está nascendo, o palco só descansa quando ela terminar.
    if (revelando) depoisDeRevelar = descansar; else descansar();
  }
}

function post(acao, corpo) {
  return fetch(`/api/salas/${id}/${acao}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
  });
}

document.querySelectorAll('[data-acao]').forEach((b) => (b.onclick = () => post(b.dataset.acao)));
$('#compositor').onsubmit = async (ev) => {
  ev.preventDefault();
  const t = $('#texto').value.trim();
  if (!t) return;
  $('#texto').value = '';
  await post('mensagem', { texto: t });
};
// Aba escondida: nada fica nascendo aos poucos; ao voltar, a fala atual está inteira.
document.addEventListener('visibilitychange', () => { if (document.hidden) terminarRevelacao(); });

const fonte = new EventSource(`/api/salas/${id}/eventos`);
fonte.addEventListener('fala', (m) => novaFala(JSON.parse(m.data)));
fonte.addEventListener('estado', (m) => estado(JSON.parse(m.data)));
fonte.addEventListener('pensando', (m) => {
  const p = JSON.parse(m.data);
  // A fala anterior continua nascendo e o autor segue no palco: o servidor avisa o próximo logo em seguida.
  palco.pensando(p.salaMembroId);
  mostrarAtual(null, { nome: p.nome, cor: porId[p.salaMembroId]?.cor });
});


// ---- Síntese e placar (Plano 7): tudo por textContent; largura e posição das barras por style.
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const decimal = (v) => v.toFixed(1).replace('.', ',');

function blocoLista(titulo, itens) {
  const b = el('div', 'sintese-bloco');
  b.append(el('h3', null, titulo));
  if (!itens.length) { b.append(el('p', 'mudo', 'nenhum')); return b; }
  const ul = el('ul');
  for (const t of itens) ul.append(el('li', null, t));
  b.append(ul);
  return b;
}

function desenharPlacar(s) {
  const p = $('#placar');
  p.replaceChildren(el('h3', null, 'Placar'), el('p', 'mono mudo', s.media == null ? 'sem média: nenhuma nota válida' : 'média ' + decimal(s.media)));
  for (const n of s.notas) {
    const linha = el('div', 'placar-linha');
    linha.style.setProperty('--cor', porId[n.salaMembroId]?.cor || '#A99BFF');
    const cab = el('div', 'placar-cab');
    cab.append(el('span', 'placar-nome', n.nome), el('span', 'mono', n.nota == null ? 'sem nota' : String(n.nota)));
    if (s.isolados.includes(n.salaMembroId)) cab.append(el('span', 'placar-isolado mono', 'isolado'));
    const trilho = el('div', 'placar-trilho');
    if (n.nota != null) { const barra = el('div', 'placar-barra'); barra.style.width = n.nota * 10 + '%'; trilho.append(barra); }
    if (s.media != null) { const media = el('i', 'placar-media'); media.style.left = s.media * 10 + '%'; media.title = 'média'; trilho.append(media); }
    linha.append(cab, trilho, el('p', 'placar-motivo mudo', n.motivo));
    p.append(linha);
  }
  p.hidden = false;
}

function sintese(e) {
  const s = e.sintese;
  if (s) {
    const veredito = el('div', 'sintese-bloco');
    veredito.append(el('h3', null, 'Veredito'), el('p', 'sintese-veredito', s.conteudo.veredito));
    $('#sintese-corpo').replaceChildren(blocoLista('Acordos', s.conteudo.acordos), blocoLista('Divergências', s.conteudo.divergencias), veredito);
    $('#sintese-corpo').hidden = false;
    $('#sintese-meta').textContent = quando(s.criadaEm) + ' · ' + (s.custoUsd == null ? 'sem preço' : dinheiro(s.custoUsd));
    desenharPlacar(s);
  }
  const aviso = $('#sintese-estado');
  aviso.textContent = e.andamento === 'gerando' ? 'gerando síntese…'
    : e.andamento === 'falhou' ? 'a síntese falhou: ' + (e.motivo || 'sem motivo')
    : s ? '' : 'Sem síntese ainda: ela sai quando as rodadas acabam.';
  aviso.hidden = !aviso.textContent;
  const botao = $('#refazer');
  botao.disabled = e.andamento === 'gerando';
  botao.textContent = e.andamento === 'falhou' ? 'Tentar de novo' : 'Refazer síntese';
}

$('#refazer').onclick = async () => {
  const r = await post('sintetizar');
  if (r.ok) return;
  const corpo = await r.json().catch(() => ({}));
  $('#sintese-estado').textContent = corpo.erro || 'não deu para pedir a síntese';
  $('#sintese-estado').hidden = false;
};
fonte.addEventListener('sintese', (m) => sintese(JSON.parse(m.data)));
