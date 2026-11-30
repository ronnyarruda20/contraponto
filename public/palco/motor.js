// Motor do palco: cria um orbe por membro, guarda quem pensa e quem fala e aplica a posição que a
// disposição devolve. Não sabe geometria (isso é do disposicoes.js) nem lê texto de fala.
import { DISPOSICOES } from '/palco/disposicoes.js';
import { criarPlasma } from '/palco/plasma.js';

const SVG = 'http://www.w3.org/2000/svg';
const BASE = 100; // o orbe é desenhado numa caixa de 100 px e escalado por transform
const MAX_FIOS = 6;

function no(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}
const svg = (tag, classe) => { const e = document.createElementNS(SVG, tag); if (classe) e.setAttribute('class', classe); return e; };

export function criarPalco({ palco, fios, membros, reduzido = false }) {
  const n = membros.length;
  const cena = palco.closest('.cena');
  const chave = (m) => (m.papel || '').trim().toLowerCase();
  const papeis = [...new Set(membros.map(chave))];
  const grupos = membros.map((m) => papeis.indexOf(chave(m)));

  const guias = svg('g'), camadaFios = svg('g');
  fios.append(guias, camadaFios);
  const vazio = no('div', 'assento-vazio');
  palco.append(vazio);
  const orbes = new Map();
  membros.forEach((m, i) => {
    const b = no('button', 'orbe');
    b.type = 'button';
    b.title = m.papel ? `${m.nome} · ${m.papel}` : m.nome;
    b.setAttribute('aria-label', b.title);
    b.style.setProperty('--cor', m.cor);
    b.style.setProperty('--atraso', `${-((i * 0.37) % 4).toFixed(2)}s`);
    const corpo = no('span', 'orbe-corpo', (m.nome || '?').slice(0, 1).toUpperCase());
    corpo.append(no('i', 'orbe-luz'));
    b.append(corpo);
    palco.append(b);
    // Sala pequena: o nome fica sob o assento, para duas vozes com a mesma inicial não se confundirem.
    const rotulo = n <= 8 ? no('div', 'orbe-nome', m.nome) : null;
    if (rotulo) palco.append(rotulo);
    orbes.set(m.id, { el: b, m, i, rotulo });
  });
  const legenda = no('div', 'palco-legenda');
  const legNome = no('strong'), legPapel = no('span', 'mono');
  legenda.append(legNome, legPapel);
  palco.append(legenda);
  palco.dataset.vozes = n <= 8 ? 'poucas' : 'muitas';

  let nome = 'anfiteatro', falante = null, pensa = null;
  // Visual Plasma: dois orbes de energia, um para quem fala e um para quem pensa, que mudam de dono.
  const plasmaFala = criarPlasma({ intensidade: 1, reduzido }), plasmaPensa = criarPlasma({ intensidade: 0.45, reduzido });
  const vestir = (plasma, id) => {
    const o = id == null ? null : orbes.get(id);
    if (!o) { plasma.el.remove(); return; }
    plasma.cor(o.m.cor);
    if (plasma.el.parentNode !== o.el) o.el.prepend(plasma.el);
  };
  const pos = new Map();
  const prender = (v, min, max) => Math.max(min, Math.min(max, v));
  const colocar = (el, o) => {
    el.style.setProperty('--x', o.x.toFixed(1));
    el.style.setProperty('--y', o.y.toFixed(1));
    el.style.setProperty('--s', (o.d / BASE).toFixed(4));
  };

  function aplicar() {
    const L = palco.clientWidth, A = palco.clientHeight;
    if (!L || !A || !n) return;
    const plano = DISPOSICOES[nome](n, L, A, { grupos });
    guias.replaceChildren(...plano.guias.map((d) => { const p = svg('path', 'guia'); p.setAttribute('d', d); return p; }));
    let alvoFalante = null, assentoFalante = null;
    // Largura que o nome sob o assento pode ocupar: a distância até o assento mais próximo.
    const folgaDe = (a) => { let m = Infinity; for (const b of plano.assentos) if (b !== a) m = Math.min(m, Math.hypot(a.x - b.x, a.y - b.y)); return m; };
    for (const [id, o] of orbes) {
      const assento = plano.assentos[o.i];
      let alvo = assento;
      if (id === falante) {
        assentoFalante = assento;
        if (plano.falante) alvo = plano.falante;
        else {
          const d = prender(assento.d * 2, 64, 110);
          alvo = { x: prender(assento.x, d / 2, L - d / 2), y: prender(assento.y, d / 2, A - d / 2), d };
        }
        alvoFalante = alvo;
      }
      pos.set(id, alvo);
      colocar(o.el, alvo);
      if (o.rotulo) {
        o.rotulo.style.setProperty('--x', assento.x.toFixed(1));
        o.rotulo.style.setProperty('--y', (assento.y + assento.d / 2 + 6).toFixed(1));
        o.rotulo.style.maxWidth = `${Math.max(36, Math.min(170, folgaDe(assento) - 8)).toFixed(0)}px`;
        o.rotulo.classList.toggle('oculto', id === falante); // quem fala já tem a legenda com nome e papel
      }
    }
    // Para onde cada um olha: o ponto de luz desloca na direção de quem fala.
    for (const [id, o] of orbes) {
      let lx = 0, ly = 0;
      if (alvoFalante && id !== falante) {
        const p = pos.get(id), dx = alvoFalante.x - p.x, dy = alvoFalante.y - p.y, h = Math.hypot(dx, dy) || 1;
        lx = dx / h; ly = dy / h;
      }
      o.el.style.setProperty('--lx', lx.toFixed(2));
      o.el.style.setProperty('--ly', ly.toFixed(2));
    }
    // Mesa redonda: um raio liga quem fala ao cartão da fala, que fica no meio do anel.
    if (nome === 'mesa' && alvoFalante) {
      const cx = L / 2, cy = A / 2, raio = svg('path', 'raio');
      const ax = alvoFalante.x + (cx - alvoFalante.x) * 0.12, ay = alvoFalante.y + (cy - alvoFalante.y) * 0.12;
      const bx = alvoFalante.x + (cx - alvoFalante.x) * 0.62, by = alvoFalante.y + (cy - alvoFalante.y) * 0.62;
      raio.setAttribute('d', `M ${ax.toFixed(1)} ${ay.toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)}`);
      raio.style.setProperty('--cor', orbes.get(falante).m.cor);
      guias.append(raio);
    }
    const fora = !!(alvoFalante && plano.falante);
    vazio.classList.toggle('visivel', fora);
    if (fora) { colocar(vazio, assentoFalante); vazio.style.setProperty('--cor', orbes.get(falante).m.cor); }
    legenda.classList.toggle('visivel', !!alvoFalante);
    if (alvoFalante) {
      const m = orbes.get(falante).m;
      legNome.textContent = m.nome;
      legPapel.textContent = m.papel || '';
      legPapel.title = m.papel || '';
      legenda.style.setProperty('--cor', m.cor);
      const embaixo = alvoFalante.y + alvoFalante.d / 2 + 8;
      const cabe = embaixo + 44 <= A || !!plano.falante;
      legenda.style.setProperty('--x', alvoFalante.x.toFixed(1));
      legenda.style.setProperty('--y', (cabe ? embaixo : alvoFalante.y - alvoFalante.d / 2 - 50).toFixed(1));
    }
  }

  function classes() {
    for (const [id, o] of orbes) {
      o.el.classList.toggle('pensando', id === pensa);
      o.el.classList.toggle('falando', id === falante);
    }
    vestir(plasmaFala, falante);
    vestir(plasmaPensa, pensa === falante ? null : pensa);
  }
  const soltarCitados = () => { for (const o of orbes.values()) o.el.classList.remove('citado'); };
  const limparFios = () => camadaFios.replaceChildren();

  function fio(de, para) {
    const a0 = pos.get(de), b0 = pos.get(para);
    if (!a0 || !b0) return;
    const dx = b0.x - a0.x, dy = b0.y - a0.y, dist = Math.hypot(dx, dy);
    if (dist < (a0.d + b0.d) / 2 + 12) return;
    const ux = dx / dist, uy = dy / dist;
    const a = { x: a0.x + ux * a0.d / 2, y: a0.y + uy * a0.d / 2 }, b = { x: b0.x - ux * (b0.d / 2 + 4), y: b0.y - uy * (b0.d / 2 + 4) };
    // Curva para o lado de cima: a normal que aponta para y menor.
    let nx = -uy, ny = ux;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const sobe = Math.min(90, dist * 0.25);
    const c = { x: (a.x + b.x) / 2 + nx * sobe, y: (a.y + b.y) / 2 + ny * sobe };
    const d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    const g = svg('g', 'fio');
    g.style.setProperty('--cor', orbes.get(para).m.cor);
    const brilho = svg('path', 'fio-brilho'), linha = svg('path', 'fio-linha'), ponto = svg('circle', 'fio-ponto');
    brilho.setAttribute('d', d); linha.setAttribute('d', d); ponto.setAttribute('r', '5');
    g.append(brilho, linha, ponto);
    camadaFios.append(g);
    while (camadaFios.children.length > MAX_FIOS) camadaFios.firstElementChild.remove();
    const quadros = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16, u = 1 - t;
      return { transform: `translate(${(u * u * a.x + 2 * u * t * c.x + t * t * b.x).toFixed(1)}px, ${(u * u * a.y + 2 * u * t * c.y + t * t * b.y).toFixed(1)}px)` };
    });
    g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    ponto.animate(quadros, { duration: 600, easing: 'ease-in-out', fill: 'forwards' });
    ponto.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, delay: 600, fill: 'forwards' });
    setTimeout(() => g.classList.add('apagando'), 700);
    setTimeout(() => g.remove(), 9000);
  }

  let quadro = 0;
  new ResizeObserver(() => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { limparFios(); aplicar(); }); }).observe(palco);
  aplicar();

  return {
    disposicao(novo) {
      if (!DISPOSICOES[novo]) return;
      nome = novo;
      if (cena) cena.dataset.disposicao = novo;
      limparFios();
      aplicar();
    },
    // Quem acabou de falar segue no palco enquanto o próximo pensa: só sai quando chega a fala seguinte.
    pensando(id) { pensa = id; if (falante === id) falante = null; classes(); aplicar(); },
    falando(id) { pensa = null; falante = orbes.has(id) ? id : null; soltarCitados(); classes(); aplicar(); },
    repouso() { pensa = null; falante = null; soltarCitados(); limparFios(); classes(); aplicar(); },
    citar(ids) {
      if (falante == null) return;
      for (const id of new Set(ids)) {
        const o = orbes.get(id);
        if (!o || id === falante) continue;
        o.el.classList.remove('citado');
        void o.el.offsetWidth; // reinicia a animação do pulso
        o.el.classList.add('citado');
        if (!reduzido && !document.hidden) fio(falante, id);
      }
    },
    // Troca a cor de uma voz no meio da conversa (a triagem pinta cada perfil pelo veredito que ele deu).
    cor(id, hex) {
      const o = orbes.get(id);
      if (!o || !hex) return;
      o.m = { ...o.m, cor: hex };
      o.el.style.setProperty('--cor', hex);
      classes();
      aplicar();
    },
    calor(porId) {
      for (const [id, o] of orbes) {
        if (porId[id] == null) o.el.style.removeProperty('--op');
        else o.el.style.setProperty('--op', String(porId[id]));
      }
    },
  };
}
