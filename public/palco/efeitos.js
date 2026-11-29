// Movimentos ligados ao texto e à página: a fala que nasce, a partitura, o fundo que reage e a fala que
// desce para o histórico. Tudo por textContent e por transform/opacity.
import { palavras, pesoDaFala } from '/palco/texto.js';

const PASSO_MS = 35;      // uma palavra a cada 35 ms
const TETO_MS = 12_000;   // fala muito longa não passa de 12 s para aparecer inteira

// Escreve `texto` em `p`, palavra por palavra. marcas: [{ inicio, fim, cor }] para os nomes citados.
// Devolve { terminar() }, que mostra o resto de uma vez.
export function revelar(p, texto, { marcas = [], instantaneo = false, aoTerminar } = {}) {
  p.replaceChildren();
  const spans = [];
  for (const pedaco of palavras(texto)) {
    if (pedaco.espaco) { p.append(document.createTextNode(pedaco.texto)); continue; }
    const s = document.createElement('span');
    s.className = 'pal';
    s.textContent = pedaco.texto;
    const marca = marcas.find((m) => m.inicio < pedaco.fim && m.fim > pedaco.inicio);
    if (marca) { s.classList.add('citado'); s.style.setProperty('--cor-citado', marca.cor); }
    p.append(s);
    spans.push(s);
  }
  let relogio = null, feito = false, i = 0;
  const fim = () => {
    if (feito) return;
    feito = true;
    clearInterval(relogio);
    for (const s of spans) { s.classList.add('dita'); s.classList.remove('chegando'); }
    aoTerminar?.();
  };
  if (instantaneo || !spans.length) { fim(); return { terminar: fim }; }
  relogio = setInterval(() => {
    spans[i - 1]?.classList.remove('chegando');
    if (i >= spans.length) return fim();
    spans[i].classList.add('dita', 'chegando');
    i++;
  }, Math.min(PASSO_MS, TETO_MS / spans.length));
  return { terminar: fim };
}

// Faixa única: um trecho por fala, na cor de quem falou, com largura proporcional ao tamanho da fala.
export function criarPartitura(raiz, aoClicar) {
  const trechos = new Map();
  let vivo = null;
  return {
    adicionar(fala, cor) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'trecho';
      b.title = fala.autorNome || '';
      b.setAttribute('aria-label', 'Ir para a fala de ' + (fala.autorNome || 'alguém'));
      b.style.setProperty('--cor', cor);
      b.style.setProperty('--peso', String(pesoDaFala(fala)));
      b.onclick = () => aoClicar(fala.id);
      raiz.append(b);
      trechos.set(fala.id, b);
    },
    aoVivo(id) {
      vivo?.classList.remove('ao-vivo');
      vivo = id == null ? null : trechos.get(id) ?? null;
      vivo?.classList.add('ao-vivo');
    },
  };
}

// Duas camadas fixas atrás da página: a que entra leva a cor de quem fala, a que sai apaga devagar.
export function criarFundo() {
  const camadas = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'fundo-voz'; document.body.append(d); return d; });
  let i = 0, atual = null;
  return {
    cor(hex) {
      if (hex === atual) return;
      atual = hex;
      camadas[i].classList.add('saindo');
      camadas[i].style.opacity = '0';
      if (!hex) return;
      i = 1 - i;
      camadas[i].classList.remove('saindo');
      camadas[i].style.setProperty('--cor', hex);
      camadas[i].style.opacity = '1';
    },
  };
}

// Posição de cada item do histórico, para animar depois que a lista for redesenhada.
export function fotografar(lista) {
  const antes = new Map();
  for (const li of lista.children) antes.set(li.dataset.id, li.getBoundingClientRect());
  return antes;
}

// `de` = retângulo do cartão da fala antes da troca. O item mais novo do histórico sai de lá e encolhe
// até o seu lugar; os demais deslizam da posição antiga.
export function voarParaHistorico(de, lista, antes) {
  const novo = lista.firstElementChild;
  if (!novo) return;
  for (const li of lista.children) {
    const r = li.getBoundingClientRect();
    if (li === novo && !antes.has(li.dataset.id)) {
      if (!r.width || !r.height) continue;
      li.animate([
        { transformOrigin: '0 0', transform: `translate(${de.left - r.left}px, ${de.top - r.top}px) scale(${de.width / r.width}, ${de.height / r.height})`, opacity: 0.5 },
        { transformOrigin: '0 0', transform: 'none', opacity: 1 },
      ], { duration: 450, easing: 'cubic-bezier(.3,.7,.2,1)' });
      continue;
    }
    const velho = antes.get(li.dataset.id);
    if (velho && Math.abs(velho.top - r.top) > 1) {
      li.animate([{ transform: `translateY(${velho.top - r.top}px)` }, { transform: 'none' }], { duration: 250, easing: 'ease-out' });
    }
  }
}
