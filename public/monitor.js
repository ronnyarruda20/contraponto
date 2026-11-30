// Monitor do coletor. Tudo do retrato é de terceiros: só createElement e textContent, link só interno.
const INTERVALO_MS = 15_000;
const ETAPAS = ['triando', 'divergindo', 'debatendo', 'convergindo', 'pronta'];

const $ = (s) => document.querySelector(s);
const hhmm = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}

function minutosAtras(iso, agora) {
  const m = Math.max(0, Math.floor((agora - Date.parse(iso)) / 60_000));
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

function cartao(rotulo, valor, extra) {
  const c = el('div', 'vidro monitor-cartao');
  c.append(el('span', 'mono mudo monitor-rotulo', rotulo), el('strong', 'monitor-valor mono', valor));
  if (extra) c.append(extra);
  return c;
}

function desenharResumo(m, agora) {
  const caixa = $('#monitor-resumo');
  const n = (v) => Number(v).toLocaleString('pt-BR');
  if (!m.coletores.length) {
    const vazio = el('div', 'vidro monitor-bloco');
    vazio.append(
      el('p', null, 'O coletor ainda não mandou o estado'),
      el('p', 'mono mudo', 'Ele chega por POST /api/entrada/estado, com o mesmo token da entrada de itens.'),
    );
    caixa.replaceChildren(vazio);
    return;
  }
  const cartoes = [];
  for (const c of m.coletores) {
    const saude = cartao('fontes saudáveis · ' + c.origem, n(c.saudaveis));
    const falha = cartao('fontes com falha', n(c.comFalha));
    if (c.comFalha) falha.classList.add('monitor-alerta');
    const atraso = el('span', c.atrasado ? 'pilula mono monitor-atrasado' : 'mono mudo', c.atrasado ? 'atrasado' : '');
    const retrato = cartao('último retrato', minutosAtras(c.recebidoEm, agora), c.atrasado ? atraso : null);
    cartoes.push(saude, falha, cartao('itens 24 h no coletor', n(c.itens24h)), retrato);
  }
  const chegada = cartao('chegaram ao Contraponto', n(m.entrada.total), el('span', 'mono mudo', `${n(m.entrada.ultimas24h)} nas últimas 24 h`));
  chegada.append(el('span', 'mono mudo', m.entrada.ultimoRecebidoEm ? 'último ' + minutosAtras(m.entrada.ultimoRecebidoEm, agora) : 'nenhum ainda'));
  cartoes.push(chegada);
  caixa.replaceChildren(...cartoes);
}

function desenharRodada(m) {
  const caixa = $('#monitor-rodada');
  caixa.hidden = false;
  const r = m.rodada;
  if (!r) {
    caixa.replaceChildren(el('h2', null, 'Rodada de hoje'), el('p', 'mudo', 'nenhuma rodada ainda'));
    return;
  }
  const trilha = el('ol', 'monitor-trilha');
  const fim = r.estado === 'vazia' || r.estado === 'falhou' ? r.estado : null;
  for (const e of fim ? [...ETAPAS.slice(0, -1), fim] : ETAPAS) {
    const li = el('li', 'mono' + (e === r.estado ? ' atual' : '') + (e === 'falhou' ? ' falhou' : ''), e);
    if (e === r.estado) li.setAttribute('aria-current', 'step');
    trilha.append(li);
  }
  const titulo = r.dia === m.hoje ? 'Rodada de hoje' : 'Última rodada';
  caixa.setAttribute('aria-label', titulo);
  caixa.replaceChildren(
    el('h2', null, titulo),
    el('p', 'mono mudo', `${r.dia.split('-').reverse().join('/')} · tentativa ${r.tentativas} de 3`),
    trilha,
  );
  if (r.motivo) caixa.append(el('p', 'erro', 'Motivo: ' + r.motivo));
  if (r.fios.length) {
    const lista = el('ul', 'monitor-fios');
    for (const f of r.fios) {
      const li = el('li');
      if (f.salaId != null) {
        const a = el('a', null, f.titulo);
        a.href = '/salas/' + Number(f.salaId);
        li.append(a);
      } else li.append(el('span', null, f.titulo));
      li.append(el('span', f.estado === 'falhou' ? 'mono monitor-erro' : 'mono mudo', ' · ' + f.estado));
      lista.append(li);
    }
    caixa.append(lista);
  }
}

// O nome da fonte leva ao Radar já filtrado nela: lá estão os itens e o que aconteceu com cada um.
function celulaFonte(fonte) {
  const td = el('td'), a = el('a', null, fonte);
  a.href = '/radar?fonte=' + encodeURIComponent(fonte);
  a.title = 'Ver os itens desta fonte no Radar';
  td.append(a);
  return td;
}

const CABECALHO = ['estado', 'fonte', 'tema', 'lidos', 'lida', 'itens 24 h', 'total', 'erro'];

function desenharFontes(m, agora) {
  const caixa = $('#monitor-fontes');
  const blocos = [];
  for (const c of m.coletores) {
    const bloco = el('div', 'vidro monitor-bloco');
    bloco.append(el('h2', null, 'Fontes · ' + c.origem));
    if (c.temas.length) {
      const temas = el('p', 'monitor-temas');
      for (const t of c.temas) temas.append(el('span', 'pilula mono', `${t.tema} · ${t.itens24h}`));
      bloco.append(temas);
    }
    if (!c.fontes.length) {
      bloco.append(el('p', 'mudo', 'Nenhuma fonte no último retrato.'));
      blocos.push(bloco);
      continue;
    }
    const tabela = el('table', 'monitor-tabela');
    const cab = el('tr');
    for (const h of CABECALHO) {
      const th = el('th', 'mono', h);
      th.scope = 'col';
      cab.append(th);
    }
    const cabeca = el('thead');
    cabeca.append(cab);
    tabela.append(cabeca);
    const corpo = el('tbody');
    for (const f of c.fontes) {
      const tr = el('tr', f.ok ? null : 'falhou');
      const estado = el('td');
      const ponto = el('span', 'ponto ' + (f.ok ? 'monitor-ok' : 'monitor-falha'));
      ponto.setAttribute('aria-hidden', 'true');
      estado.append(ponto, el('span', 'mono', f.ok ? ' ok' : ' falhou'));
      tr.append(
        estado, celulaFonte(f.fonte), el('td', 'mudo', f.tema),
        el('td', 'mono', String(f.lidos)), el('td', 'mono mudo', f.lidaEm ? minutosAtras(f.lidaEm, agora) : '–'),
        el('td', 'mono', String(f.itens24h)), el('td', 'mono', String(f.itensTotal)), el('td', 'monitor-erro', f.erro ?? ''),
      );
      corpo.append(tr);
    }
    tabela.append(corpo);
    const rolagem = el('div', 'monitor-rolagem');
    rolagem.append(tabela);
    bloco.append(rolagem);
    blocos.push(bloco);
  }
  caixa.replaceChildren(...blocos);
}

let ultimoContato = null; // a última resposta boa continua desenhada se a próxima consulta falhar
let timer = null;
let emVoo = false;
let saindo = false; // 401: o navegador está indo para o login, nada de nova consulta

// Só escreve quando muda: reescrever o mesmo texto numa região viva faz o leitor de tela repetir o aviso.
function escrever(seletor, texto) {
  const e = $(seletor);
  if (e.textContent !== texto) e.textContent = texto;
}

function avisar(texto) {
  escrever('#monitor-aviso', texto);
  escrever('#monitor-sem-contato', '');
}

function avisarFalha() {
  escrever('#monitor-sem-contato', ultimoContato ? 'sem contato com o servidor desde ' + hhmm(ultimoContato) : 'sem contato com o servidor');
}

/** Devolve o retrato, ou null quando a sessão expirou. Lança em falha de rede, de tempo ou de formato. */
async function buscar() {
  const r = await fetch('/api/monitor', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (r.status === 401) {
    saindo = true;
    location.href = '/entrar';
    return null;
  }
  if (!r.ok) throw new Error('status ' + r.status);
  return r.json();
}

async function atualizar() {
  if (emVoo || saindo) return;
  emVoo = true;
  clearTimeout(timer);
  try {
    let m;
    try {
      m = await buscar();
    } catch {
      avisarFalha();
      return;
    }
    if (!m) return;
    ultimoContato = new Date();
    try {
      const agora = Date.parse(m.agora);
      desenharResumo(m, agora);
      desenharRodada(m);
      desenharFontes(m, agora);
      avisar('atualizado às ' + hhmm(ultimoContato) + ' · a tela se atualiza sozinha a cada 15 s');
    } catch (e) {
      // Erro de desenho não é falha de rede: fica a última tela e o erro no console.
      console.error('monitor: erro ao desenhar', e);
    }
  } finally {
    emVoo = false;
    agendar();
  }
}

function agendar() {
  clearTimeout(timer);
  if (!document.hidden && !saindo) timer = setTimeout(atualizar, INTERVALO_MS);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else atualizar();
});

atualizar();
