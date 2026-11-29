// Tela /ao-vivo: fica aberta o tempo todo. Mostra as salas que estiverem rodando; sem nenhuma, reprisa
// sozinha as salas gravadas, em laço, sem chamar a IA. Tudo por textContent.
import { revelar } from '/palco/efeitos.js';
import { criarPalco } from '/palco/motor.js';
import { colunas, dataCurta, falasDeReprise, filaDeReprise, salasAoVivo, tempoDeLeitura } from '/palco/roteiro.js';
import { calor, citados } from '/palco/texto.js';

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
function criarTela(sala, modo) {
  const membros = sala.membros.map((m) => ({ id: m.id, nome: m.nome, papel: m.papel, cor: CORES[m.ordem % CORES.length] }));
  const porId = Object.fromEntries(membros.map((m) => [m.id, m]));
  const caixa = el('article', 'tela vidro ' + modo);
  const cab = el('header', 'tela-cab');
  const selo = el('span', 'tela-selo mono', modo === 'vivo' ? 'ao vivo' : 'reprise de ' + dataCurta(sala.criadaEm));
  const titulo = el('a', 'tela-titulo', sala.titulo);
  titulo.href = '/salas/' + Number(sala.id);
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
  const ditas = [];
  let revelando = null;

  return {
    id: sala.id,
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
        ditas.forEach((id, i) => { porMembro[id] = calor(ditas.length - 1 - i); });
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

// ---- Ao vivo: uma tela por sala rodando, alimentada pelo mesmo SSE da página da sala.
const vivas = new Map();

async function abrirViva(id) {
  const v = { tela: null, fonte: null, aoVivo: false, vistas: new Set(), terminouEm: null };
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
    v.tela.fala(f, v.aoVivo);
  });
  v.fonte.addEventListener('pensando', (m) => { const p = JSON.parse(m.data); v.tela.pensando(p.salaMembroId, p.nome); });
  v.fonte.addEventListener('estado', (m) => {
    v.aoVivo = true;
    const rodando = JSON.parse(m.data).estado === 'rodando';
    v.terminouEm = rodando ? null : v.terminouEm ?? Date.now();
    if (!rodando) v.tela.repouso();
  });
}

function fecharViva(id) {
  const v = vivas.get(id);
  vivas.delete(id);
  v?.fonte?.close();
  v?.tela?.fechar();
}

// ---- Reprise: toca as salas gravadas, uma por vez, no ritmo de leitura.
let reprise = null;

function novaReprise() {
  const ctl = { cancelada: false, acordar: new Set(), tela: null };
  ctl.cancelar = () => { ctl.cancelada = true; for (const a of ctl.acordar) a(); ctl.tela?.fechar(); ctl.tela = null; };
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

async function tocarSala(id, ctl) {
  const { sala, falas } = await api('/api/salas/' + id);
  if (ctl.cancelada) return;
  const roteiro = falasDeReprise(falas);
  if (!roteiro.length) return;
  ctl.tela = criarTela(sala, 'reprise');
  for (const f of roteiro) {
    if (ctl.cancelada) return;
    if (f.autorTipo === 'membro' && f.salaMembroId) { ctl.tela.pensando(f.salaMembroId, f.autorNome); await ctl.dormir(PENSANDO_MS); }
    if (ctl.cancelada) return;
    let solta = null;
    await Promise.race([ctl.tela.fala(f, true), new Promise((ok) => { solta = ok; ctl.acordar.add(ok); })]);
    ctl.acordar.delete(solta);
    await ctl.dormir(tempoDeLeitura(f.texto));
  }
  if (ctl.cancelada) return;
  const s = await api(`/api/salas/${id}/sintese`).catch(() => null);
  if (ctl.cancelada) return;
  if (s?.sintese?.conteudo?.veredito) { ctl.tela.veredito(s.sintese.conteudo.veredito, s.sintese.media ?? null); await ctl.dormir(VEREDITO_MS); }
  else ctl.tela.repouso();
  await ctl.dormir(1500);
  ctl.tela?.fechar();
  ctl.tela = null;
}

async function tocarReprises(ctl) {
  while (!ctl.cancelada) {
    const fila = filaDeReprise(salas);
    $('#vazio').textContent = fila.length ? '' : 'Nenhuma sala gravada ainda. A tela começa sozinha quando houver a primeira.';
    if (!fila.length) { await ctl.dormir(10_000); continue; }
    for (const id of fila) {
      if (ctl.cancelada) return;
      try { await tocarSala(id, ctl); } catch { await ctl.dormir(5_000); }
    }
  }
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
    if (Date.now() - v.terminouEm > SOBRA_AO_VIVO_MS) fecharViva(id);
  }
  if (vivas.size) { reprise?.cancelar(); reprise = null; }
  else if (!reprise) { reprise = novaReprise(); tocarReprises(reprise); }
  desenharFaixa();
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

document.addEventListener('visibilitychange', () => { if (!document.hidden) { vigiar(); lerMonitor(); } });
setInterval(vigiar, INTERVALO_SALAS_MS);
setInterval(lerMonitor, INTERVALO_MONITOR_MS);
vigiar();
lerMonitor();
