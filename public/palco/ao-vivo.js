// Tela /ao-vivo: fica aberta o tempo todo. Mostra as salas que estiverem rodando; sem nenhuma, reprisa
// sozinha as salas gravadas, em laço, sem chamar a IA. Tudo por textContent.
import { revelar } from '/palco/efeitos.js';
import { criarPalco } from '/palco/motor.js';
import { MAX_REPRISES, colunas, contagem, dataCurta, dinheiroCurto, ehRevisao, esperaDaFila, estadoDaFila, filaTemConteudo, rotuloDoItem, falasDeReprise, filaDeReprise, notaCurta, salasAoVivo, tempoDeLeitura } from '/palco/roteiro.js';
import { calor, citados } from '/palco/texto.js';
import { criarVoz } from '/palco/voz.js';
import { lerTriagem, roteiroDaTriagem, triagensProntas } from '/palco/triagem.js';
import { estadoDoRanking, lerRanking, pontosTexto, primeiras, semAnterior, setaDe } from '/palco/ranking.js';

const INTERVALO_SALAS_MS = 5_000;
const INTERVALO_MONITOR_MS = 30_000;
const SOBRA_AO_VIVO_MS = 20_000; // a sala que acabou fica mais um pouco na tela antes de sair
const PENSANDO_MS = 900;
const VEREDITO_MS = 9_000;

const raiz = document.querySelector('[data-cores]');
const CORES = raiz.dataset.cores.split(',');
const mosaico = document.getElementById('mosaico');
const $ = (s) => document.querySelector(s);
const reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches;
const parado = () => reduzido || document.hidden;

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}
const svg = (tag, classe) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); if (classe) e.setAttribute('class', classe); return e; };

async function api(caminho) {
  const r = await fetch(caminho, { headers: { accept: 'application/json' } });
  if (r.status === 401 || r.redirected) { location.href = '/entrar'; throw new Error('sessão expirada'); }
  if (!r.ok) throw new Error(`${caminho} respondeu ${r.status}`);
  return r.json();
}

function arrumarMosaico() {
  const n = mosaico.querySelectorAll('.tela').length;
  mosaico.dataset.telas = String(n);
  mosaico.style.setProperty('--colunas', String(colunas(n)));
  $('#vazio').hidden = n > 0;
}

// ---- Uma sala na tela: selo, título, palco e a fala atual.
// Cor de cada veredito da segunda triagem: o orbe do perfil fica pintado assim depois que ele fala.
const COR_VEREDITO = { avanca: '#3EE68B', ressalva: '#FFB547', barra: '#FF4D6D' };

// op: selo e link próprios, disposição do palco, classe extra e `aceso` (quem já falou não apaga).
// A triagem usa todos.
function criarTela(sala, modo, op = {}) {
  const membros = sala.membros.map((m) => ({ id: m.id, nome: m.nome, papel: m.papel, cor: CORES[m.ordem % CORES.length] }));
  const porId = Object.fromEntries(membros.map((m) => [m.id, m]));
  const caixa = el('article', 'tela vidro ' + modo + (op.classe ? ' ' + op.classe : ''));
  const cab = el('header', 'tela-cab');
  const selo = el('span', 'tela-selo mono', op.selo ?? (modo === 'vivo' ? 'ao vivo' : 'reprise de ' + dataCurta(sala.criadaEm)));
  const titulo = el('a', 'tela-titulo', sala.titulo);
  titulo.href = op.link ?? '/salas/' + Number(sala.id);
  cab.append(selo, titulo);
  const palcoEl = el('div', 'palco'), fios = svg('svg', 'palco-fios');
  fios.setAttribute('aria-hidden', 'true');
  palcoEl.append(fios);
  const fala = el('div', 'tela-fala');
  const autor = el('span', 'autor'), texto = el('p', 'texto');
  fala.append(autor, texto);
  caixa.append(cab, palcoEl, fala);
  mosaico.append(caixa);
  arrumarMosaico();
  const palco = criarPalco({ palco: palcoEl, fios, membros, reduzido });
  if (op.disposicao) palco.disposicao(op.disposicao);
  const ditas = [];
  let revelando = null;

  return {
    id: sala.id,
    indiceDe: (salaMembroId) => membros.findIndex((m) => m.id === salaMembroId),
    tingir(salaMembroId, cor) { if (porId[salaMembroId]) { porId[salaMembroId].cor = cor; palco.cor(salaMembroId, cor); } },
    falada(sim) { caixa.classList.toggle('falada', sim); },
    // Mostra uma fala. Devolve uma promessa que cumpre quando o texto termina de aparecer.
    fala(f, animar) {
      revelando?.terminar();
      const deMembro = f.autorTipo === 'membro' && !!f.salaMembroId && !!porId[f.salaMembroId];
      const cor = deMembro ? porId[f.salaMembroId].cor : '#A99BFF';
      fala.style.setProperty('--cor', cor);
      fala.classList.remove('veredito');
      autor.textContent = f.autorNome + (f.estado && f.estado !== 'ok' ? ' · ' + f.estado : '');
      const marcas = deMembro && f.estado === 'ok'
        ? citados(f.texto || '', membros, f.salaMembroId).map((c) => ({ ...c, cor: porId[c.id]?.cor || '#A99BFF' }))
        : [];
      if (deMembro && f.estado === 'ok') {
        ditas.push(f.salaMembroId);
        const porMembro = {};
        ditas.forEach((id, i) => { porMembro[id] = op.aceso ? 0.95 : calor(ditas.length - 1 - i); });
        palco.calor(porMembro);
      }
      if (deMembro && animar) { palco.falando(f.salaMembroId); palco.citar(marcas.map((m) => m.id)); }
      return new Promise((ok) => {
        revelando = revelar(texto, f.texto || f.motivo || '', { marcas, instantaneo: !animar || parado(), aoTerminar: ok });
      });
    },
    pensando(id, nome) {
      palco.pensando(id);
      if (!texto.textContent) { autor.textContent = nome + ' · pensando'; fala.style.setProperty('--cor', porId[id]?.cor || '#A99BFF'); }
    },
    repouso() { palco.repouso(); },
    veredito(v, media) {
      revelando?.terminar();
      palco.repouso();
      fala.style.setProperty('--cor', '#FFB547');
      fala.classList.add('veredito');
      autor.textContent = 'Veredito' + (media == null ? '' : ' · média ' + media.toFixed(1).replace('.', ','));
      revelando = revelar(texto, v, { instantaneo: parado() });
    },
    fechar() { revelando?.terminar(); caixa.remove(); arrumarMosaico(); },
  };
}

// ---- Voz: desligada por padrão. O botão passa por desligado, voz local e voz neural (se o navegador tiver).
const botaoSom = $('#som');
function desenharSom() {
  const d = voz.descricao();
  botaoSom.textContent = d.rotulo;
  botaoSom.title = d.detalhe;
  botaoSom.setAttribute('aria-pressed', String(voz.ligada));
  botaoSom.classList.toggle('pede-clique', d.rotulo.startsWith('clique') || d.rotulo.startsWith('sem som'));
  botaoSom.disabled = !voz.disponivel;
}
const voz = criarVoz(desenharSom);
botaoSom.onclick = () => voz.alternar();
desenharSom();
document.addEventListener('visibilitychange', () => { if (document.hidden) voz.calar(); });

// ---- Ao vivo: uma tela por sala rodando, alimentada pelo mesmo SSE da página da sala.
const vivas = new Map();

async function abrirViva(id) {
  const v = { tela: null, fonte: null, aoVivo: false, vistas: new Set(), terminouEm: null, pendentes: [], tocando: false };
  vivas.set(id, v);
  try {
    const { sala } = await api('/api/salas/' + id);
    if (!vivas.has(id)) return;
    v.tela = criarTela(sala, 'vivo');
  } catch { vivas.delete(id); return; }
  v.fonte = new EventSource(`/api/salas/${id}/eventos`);
  v.fonte.addEventListener('fala', (m) => {
    const f = JSON.parse(m.data);
    if (v.vistas.has(f.id)) return;
    v.vistas.add(f.id);
    // As falas que chegam antes do primeiro `estado` são histórico: entram inteiras.
    if (!v.aoVivo) { v.tela.fala(f, false); return; }
    v.pendentes.push(f);
    tocarPendentes(v);
  });
  // Com fala ainda sendo ouvida, o aviso de quem pensa esperaria a vez dele: a tela segue quem está sendo ouvido.
  v.fonte.addEventListener('pensando', (m) => { const p = JSON.parse(m.data); if (!v.tocando) v.tela.pensando(p.salaMembroId, p.nome); });
  v.fonte.addEventListener('estado', (m) => {
    v.aoVivo = true;
    const rodando = JSON.parse(m.data).estado === 'rodando';
    v.terminouEm = rodando ? null : v.terminouEm ?? Date.now();
    // Com fala ainda sendo ouvida, o palco só descansa quando ela terminar.
    if (!rodando) { if (v.tocando) v.descansarDepois = true; else v.tela.repouso(); }
  });
}

// A sala que fala em voz alta é uma só: a primeira que está na tela.
const emFoco = (v) => { for (const outra of vivas.values()) if (outra.tela) return outra === v; return false; };

// Sem som, cada fala entra assim que chega, como sempre. Com som, a próxima espera a voz terminar; se
// acumular demais, as mais antigas entram sem voz para a tela não ficar para trás.
async function tocarPendentes(v) {
  if (v.tocando) return;
  v.tocando = true;
  try {
    while (v.pendentes.length) {
      if (v.pendentes.length > 3) { voz.calar(); for (const velha of v.pendentes.splice(0, v.pendentes.length - 1)) v.tela.fala(velha, false); }
      const f = v.pendentes.shift();
      const falada = voz.ligada && emFoco(v);
      v.tela.falada(falada);
      v.tela.fala(f, true);
      if (falada) await voz.falar(f.autorTipo === 'membro' ? v.tela.indiceDe(f.salaMembroId) : -1, f.texto);
    }
  } finally {
    v.tocando = false;
    v.tela?.falada(false);
    if (v.descansarDepois) { v.descansarDepois = false; v.tela?.repouso(); }
  }
}

function fecharViva(id) {
  const v = vivas.get(id);
  if (v && v.tocando && emFoco(v)) voz.calar();
  vivas.delete(id);
  v?.fonte?.close();
  v?.tela?.fechar();
}

// ---- Reprise: toca as salas gravadas, uma por vez, no ritmo de leitura.
let reprise = null;

function novaReprise() {
  const ctl = { cancelada: false, acordar: new Set(), tela: null };
  ctl.cancelar = () => { ctl.cancelada = true; voz.calar(); for (const a of ctl.acordar) a(); ctl.tela?.fechar(); ctl.tela = null; };
  // Espera `ms`, mas volta na hora se a reprise for cancelada e não anda com a aba escondida.
  ctl.dormir = (ms) => new Promise((ok) => {
    if (ctl.cancelada) return ok();
    const fim = () => {
      if (!ctl.cancelada && document.hidden) return document.addEventListener('visibilitychange', fim, { once: true });
      ctl.acordar.delete(acorda);
      ok();
    };
    const relogio = setTimeout(fim, ms);
    const acorda = () => { clearTimeout(relogio); ctl.acordar.delete(acorda); ok(); };
    ctl.acordar.add(acorda);
  });
  return ctl;
}

// Toca uma lista de falas na tela da reprise, uma por vez: quem vai falar "pensa", a fala nasce, e a
// seguinte espera a voz (com som) ou o tempo de leitura (sem som).
async function tocarFalas(ctl, roteiro) {
  for (const f of roteiro) {
    if (ctl.cancelada) return;
    if (f.veredito && COR_VEREDITO[f.veredito]) ctl.tela.tingir(f.salaMembroId, COR_VEREDITO[f.veredito]);
    if (f.autorTipo === 'membro' && f.salaMembroId) { ctl.tela.pensando(f.salaMembroId, f.autorNome); await ctl.dormir(PENSANDO_MS); }
    if (ctl.cancelada) return;
    let solta = null;
    await Promise.race([ctl.tela.fala(f, true), new Promise((ok) => { solta = ok; ctl.acordar.add(ok); })]);
    ctl.acordar.delete(solta);
    // Com som, o ritmo é o da voz; sem som, o de leitura.
    if (voz.ligada) { ctl.tela.falada(true); await voz.falar(f.autorTipo === 'membro' ? ctl.tela.indiceDe(f.salaMembroId) : -1, f.texto); await ctl.dormir(600); }
    else { ctl.tela.falada(false); await ctl.dormir(tempoDeLeitura(f.texto)); }
  }
}

async function tocarSala(id, ctl) {
  const { sala, falas } = await api('/api/salas/' + id);
  if (ctl.cancelada) return;
  const roteiro = falasDeReprise(falas);
  if (!roteiro.length) return;
  ctl.tela = criarTela(sala, 'reprise');
  await tocarFalas(ctl, roteiro);
  if (ctl.cancelada) return;
  const s = await api(`/api/salas/${id}/sintese`).catch(() => null);
  if (ctl.cancelada) return;
  if (s?.sintese?.conteudo?.veredito) {
    ctl.tela.veredito(s.sintese.conteudo.veredito, s.sintese.media ?? null);
    if (voz.ligada) { await voz.falar(-1, 'Veredito. ' + s.sintese.conteudo.veredito); await ctl.dormir(1500); } else await ctl.dormir(VEREDITO_MS);
  }
  else ctl.tela.repouso();
  await ctl.dormir(1500);
  ctl.tela?.fechar();
  ctl.tela = null;
}

// A segunda triagem no palco: os 20 perfis não conversam (avaliam em separado), então isto é sempre a
// leitura de um resultado pronto. Cada perfil vem à frente e dá o veredito, a nota e a objeção; os orbes
// ficam agrupados nos quatro grupos. `nova` = acabou de sair enquanto a tela estava aberta.
async function tocarTriagem(ideia, ctl, nova) {
  const rot = roteiroDaTriagem(ideia, triagens?.perfis, triagens?.grupos);
  if (!rot || ctl.cancelada) return;
  ctl.tela = criarTela(rot.sala, 'reprise', {
    selo: nova === 'pedida' ? 'segunda triagem · a pedido' : nova ? 'segunda triagem · acabou de sair' : 'segunda triagem de ' + dataCurta(rot.sala.criadaEm),
    link: rot.link, disposicao: 'constelacao', classe: 'triagem', aceso: true,
  });
  await tocarFalas(ctl, rot.falas);
  if (ctl.cancelada) return;
  ctl.tela.veredito(rot.desfecho, rot.media);
  if (voz.ligada) { await voz.falar(-1, 'Resultado da segunda triagem. ' + rot.desfecho); await ctl.dormir(1500); } else await ctl.dormir(VEREDITO_MS);
  ctl.tela?.fechar();
  ctl.tela = null;
}

// A reprise alterna uma sala gravada e uma triagem pronta. Triagem que acabou de sair passa na frente.
async function tocarReprises(ctl) {
  while (!ctl.cancelada) {
    if (triagemPedida || triagemNova) {
      const pedida = !!triagemPedida, ideia = triagemPedida ?? triagemNova;
      if (pedida) triagemPedida = null; else triagemNova = null;
      try { await tocarTriagem(ideia, ctl, pedida ? 'pedida' : true); } catch { await ctl.dormir(5_000); }
      continue;
    }
    // As triagens são lidas de novo a cada volta do laço: a primeira leitura da rota chega depois de a
    // reprise começar, e uma lista tirada só no início deixaria a passada inteira (até dez salas) sem triagem.
    const gravadas = filaDeReprise(salas), prontasAgora = () => triagensProntas(triagens).slice(0, MAX_REPRISES);
    if (!gravadas.length && !prontasAgora().length && !fila) $('#vazio').textContent = 'Nenhuma sala gravada ainda. A tela começa sozinha quando houver a primeira.';
    if (!gravadas.length && !prontasAgora().length) { await ctl.dormir(10_000); continue; }
    for (let k = 0; k < Math.max(gravadas.length, prontasAgora().length); k++) {
      if (ctl.cancelada) return;
      if (triagemNova || triagemPedida) break;
      if (gravadas[k] != null) try { await tocarSala(gravadas[k], ctl); } catch { await ctl.dormir(5_000); }
      if (ctl.cancelada) return;
      if (triagemNova || triagemPedida) break;
      const triada = prontasAgora()[k];
      if (triada) try { await tocarTriagem(triada, ctl, false); } catch { await ctl.dormir(5_000); }
    }
  }
}

// De tempos em tempos, lê as triagens. A que ficar pronta com a tela aberta entra na frente da reprise
// (se nada estiver ao vivo). Enquanto a rota não existir (404), a reprise segue só com as salas.
let triagens = null, triagensVistas = null, triagemNova = null, triagemLidaEm = 0, triagemExiste = true;
// "Ver no palco" (botão do Acervo): /ao-vivo?triagem=<ideia> põe a triagem dessa ideia na frente da reprise, uma vez.
// O parâmetro sai do endereço para recarregar a página não repetir o pedido.
let palcoPedido = Number(new URLSearchParams(location.search).get('triagem')), triagemPedida = null;
if (!Number.isInteger(palcoPedido) || palcoPedido <= 0) palcoPedido = null;
else history.replaceState(null, '', location.pathname);
async function lerTriagens() {
  if (document.hidden) return;
  const ativo = triagens?.gerando || triagens?.pedidoManual != null;
  if (Date.now() - triagemLidaEm < (triagemExiste && ativo ? 9_000 : 55_000)) return;
  triagemLidaEm = Date.now();
  const r = await lerTriagem();
  triagemExiste = r.existe;
  if (!r.dados) return;
  triagens = r.dados;
  const prontas = triagensProntas(triagens);
  if (palcoPedido != null) {
    triagemPedida = prontas.find((i) => i.ideiaId === palcoPedido) ?? null;
    palcoPedido = null;
  }
  const primeira = !triagensVistas;
  if (primeira) triagensVistas = new Set(prontas.map((i) => i.triagem.id));
  else for (const i of prontas) {
    if (triagensVistas.has(i.triagem.id)) continue;
    triagensVistas.add(i.triagem.id);
    triagemNova = i;
  }
  if ((triagemNova || triagemPedida) && reprise && !vivas.size) { reprise.cancelar(); reprise = null; vigiar(); }
}

// ---- Vigia: de 5 em 5 s, vê o que está rodando e decide entre ao vivo e reprise.
let salas = [];
let semContatoDesde = null;

async function vigiar() {
  if (document.hidden) return;
  try {
    salas = await api('/api/salas');
    semContatoDesde = null;
  } catch { semContatoDesde ??= Date.now(); desenharFaixa(); return; }
  const rodando = new Set(salasAoVivo(salas));
  for (const id of rodando) if (!vivas.has(id)) abrirViva(id);
  for (const [id, v] of vivas) {
    if (rodando.has(id)) continue;
    v.terminouEm ??= Date.now();
    if (!v.tocando && Date.now() - v.terminouEm > SOBRA_AO_VIVO_MS) fecharViva(id);
  }
  if (vivas.size) { reprise?.cancelar(); reprise = null; }
  else if (!reprise) { reprise = novaReprise(); tocarReprises(reprise); }
  desenharFaixa();
}

// ---- Fila de análise: GET /api/fila. Enquanto a rota não existir (404), o painel fica escondido.
let fila = null, filaExiste = true, filaLidaEm = 0;

async function lerFila() {
  if (document.hidden) return;
  if (!filaExiste && Date.now() - filaLidaEm < 60_000) return;
  filaLidaEm = Date.now();
  try {
    const r = await fetch('/api/fila', { headers: { accept: 'application/json' } });
    if (r.status === 404) { filaExiste = false; fila = null; }
    else if (r.ok && !r.redirected) { fila = await r.json(); filaExiste = true; }
  } catch { /* segue com o último retrato */ }
  desenharFila();
}

// Marca de revisão junto do título de um item da fila. Ideia nova não leva marca.
function marcaDoItem(item) {
  const rotulo = rotuloDoItem(item);
  return rotulo ? el('span', 'fila-tipo mono', rotulo) : null;
}

function desenharFila() {
  const painel = $('#fila');
  painel.hidden = !filaTemConteudo(fila);
  arrumarLateral();
  desenharEspera();
  if (painel.hidden) return;
  const e = estadoDaFila(fila);
  // Com o relógio grande da próxima análise na tela, a linha de estado só repetiria a mesma contagem.
  const comRelogio = !fila.atual && !!fila.proximaEm && !fila.motivoParada;
  const blocos = [el('h2', null, 'Fila de análise')];
  if (!comRelogio) blocos.push(el('p', 'fila-estado mono' + (e.alerta ? ' alerta' : ''), e.texto));
  blocos.push(el('p', 'mono mudo', `${dinheiroCurto(fila.gastoHojeUsd)} de ${dinheiroCurto(fila.tetoUsdDia)} hoje · uma a cada ${fila.intervaloMin} min`));
  if (fila.atual) {
    const b = el('div');
    b.append(el('h3', null, ehRevisao(fila.atual) ? 'agora · revisão' : 'agora'), el('p', 'fila-atual', fila.atual.titulo));
    if (fila.atual.foco?.nome) b.append(el('p', 'fila-tipo mono', 'ponto fraco: ' + fila.atual.foco.nome));
    blocos.push(b);
  } else if (fila.proximaEm && !fila.motivoParada) {
    const b = el('div');
    const relogio = el('p', 'fila-contagem', contagem(fila.proximaEm) || '00:00');
    relogio.id = 'fila-contagem';
    b.append(el('h3', null, ehRevisao(fila.aguardando?.itens?.[0]) ? 'próxima revisão em' : 'próxima em'), relogio);
    blocos.push(b);
  }
  // O painel é para bater o olho: mostra as quatro próximas (o total vai no título) e as três últimas.
  const espera = (fila.aguardando?.itens || []).slice(0, 4);
  if (espera.length) {
    const b = el('div'), ol = el('ol', 'fila-lista');
    espera.forEach((i, k) => { const li = el('li'), marca = marcaDoItem(i); li.append(el('span', 'mono ordem', String(k + 1).padStart(2, '0')), el('span', null, i.titulo)); if (marca) li.append(marca); ol.append(li); });
    b.append(el('h3', null, `aguardando · ${fila.aguardando.total}`), ol);
    blocos.push(b);
  }
  const feitas = (fila.recentes || []).slice(0, 3);
  if (feitas.length) {
    const b = el('div'), ul = el('ul', 'fila-lista');
    for (const r of feitas) {
      const li = el('li');
      const falhou = r.estado === 'falhou', nota = notaCurta(r.notaMedia);
      li.append(el('span', 'mono fila-nota' + (falhou ? ' falhou' : ''), falhou ? 'falhou' : nota ? 'nota ' + nota : 'sem nota'));
      if (r.salaId != null) { const a = el('a', null, r.titulo); a.href = '/salas/' + Number(r.salaId); li.append(a); } else li.append(el('span', null, r.titulo));
      const marca = marcaDoItem(r);
      if (marca) li.append(marca);
      if (r.resumo) li.append(el('span', 'fila-resumo', r.resumo));
      ul.append(li);
    }
    b.append(el('h3', null, 'acabaram de sair'), ul);
    blocos.push(b);
  }
  painel.replaceChildren(...blocos);
}

// Sem nenhuma sala na tela, o espaço do palco diz o que a fila está esperando.
function desenharEspera() {
  if (!fila || mosaico.querySelector('.tela')) return;
  const vazio = $('#vazio');
  const falta = !fila.motivoParada && fila.proximaEm ? contagem(fila.proximaEm) : null;
  const espera = esperaDaFila(fila.aguardando?.itens?.[0]);
  if (falta) vazio.replaceChildren(el('span', null, espera.chamada), el('strong', null, falta), el('span', null, espera.titulo), el('span', 'mono', espera.detalhe));
  else vazio.replaceChildren(el('span', null, 'fila de análise: ' + estadoDaFila(fila).texto));
}

// A contagem anda de segundo em segundo, sem pedir nada ao servidor.
setInterval(() => {
  if (document.hidden || !fila?.proximaEm || fila.motivoParada) return;
  const relogio = document.getElementById('fila-contagem');
  if (relogio) relogio.textContent = contagem(fila.proximaEm) || '00:00';
  desenharEspera();
}, 1000);

// ---- Ranking: as cinco ideias com mais potencial, num quadro acima do painel da fila. Some sem ranking.
let ranking = null, rankingExiste = true, rankingLidoEm = 0;

// A coluna da direita só existe quando há quadro do ranking ou painel da fila para mostrar.
function arrumarLateral() { $('#lateral').hidden = $('#fila').hidden && $('#ranking-top').hidden; }

function desenharTop() {
  const quadro = $('#ranking-top'), ideias = primeiras(ranking, 5);
  quadro.hidden = !ideias.length;
  arrumarLateral();
  if (quadro.hidden) return;
  const ol = el('ol', 'rk-top'), primeiro = semAnterior(ranking?.ideias);
  for (const i of ideias) {
    const li = el('li'), seta = setaDe(i.variacao, primeiro);
    const marca = el('span', 'rk-seta mono ' + seta.classe, seta.texto);
    marca.title = seta.leitura;
    li.append(el('strong', 'rk-pos mono', String(i.posicao)), el('span', 'rk-titulo', i.titulo), el('strong', 'rk-pontos mono', pontosTexto(i.pontos)), marca);
    ol.append(li);
  }
  quadro.replaceChildren(el('h2', null, 'Ranking'), el('p', 'mono mudo', estadoDoRanking(ranking)), ol);
}

async function lerTop() {
  if (document.hidden) return;
  if (!rankingExiste && Date.now() - rankingLidoEm < 60_000) return;
  rankingLidoEm = Date.now();
  const r = await lerRanking();
  rankingExiste = r.existe;
  if (r.dados) ranking = r.dados;
  else if (!r.existe) ranking = null;
  desenharTop();
}

// ---- Faixa de estado: discreta, sempre visível.
let monitor = null;
const hhmm = (d) => d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

function desenharFaixa() {
  const itens = [];
  const item = (rotulo, valor, alerta) => { const s = el('span', 'faixa-item' + (alerta ? ' alerta' : '')); s.append(el('span', 'mudo', rotulo + ' '), el('strong', null, valor)); itens.push(s); };
  item('agora', hhmm(new Date()));
  if (semContatoDesde) item('servidor', 'sem contato desde ' + hhmm(new Date(semContatoDesde)), true);
  item('modo', vivas.size ? `ao vivo · ${vivas.size} ${vivas.size === 1 ? 'sala' : 'salas'}` : 'reprise');
  item('salas gravadas', String(salas.filter((s) => s.falas > 0).length));
  if (fila) { const e = estadoDaFila(fila); item('fila', `${e.texto} · ${fila.aguardando?.total ?? 0} aguardando`, e.alerta); }
  if (monitor) {
    const r = monitor.rodada;
    if (r) item(r.dia === monitor.hoje ? 'rodada de hoje' : 'última rodada', `${r.dia.split('-').reverse().slice(0, 2).join('/')} · ${r.estado} · ${r.fios.length} ${r.fios.length === 1 ? 'fio' : 'fios'}`, r.estado === 'falhou');
    const saudaveis = monitor.coletores.reduce((n, c) => n + c.saudaveis, 0), comFalha = monitor.coletores.reduce((n, c) => n + c.comFalha, 0);
    if (monitor.coletores.length) item('fontes', `${saudaveis} saudáveis` + (comFalha ? ` · ${comFalha} com falha` : ''), comFalha > 0);
    item('itens em 24 h', Number(monitor.entrada.ultimas24h).toLocaleString('pt-BR'));
  }
  $('#faixa').replaceChildren(...itens);
}

async function lerMonitor() {
  if (document.hidden) return;
  try { monitor = await api('/api/monitor'); } catch { /* a faixa segue com o último retrato */ }
  desenharFaixa();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) { vigiar(); lerMonitor(); lerFila(); lerTop(); } });
setInterval(vigiar, INTERVALO_SALAS_MS);
setInterval(lerFila, INTERVALO_SALAS_MS);
setInterval(lerTop, INTERVALO_MONITOR_MS);
setInterval(lerTriagens, 10_000);
lerFila();
lerTop();
lerTriagens();
setInterval(lerMonitor, INTERVALO_MONITOR_MS);
vigiar();
lerMonitor();
