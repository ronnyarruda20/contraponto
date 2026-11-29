// Geometria do palco: funções puras. Recebem o número de vozes e a caixa, devolvem onde fica cada orbe.
// x, y = centro do orbe em px dentro da caixa; d = diâmetro; guias = atributo "d" de <path> decorativo.
// falante === null quer dizer "cresce no próprio assento".

export const PISO = 28;
const rad = (g) => (g * Math.PI) / 180;

// Distância de cada ponto ao vizinho mais próximo.
function vizinhos(pts) {
  return pts.map((p, i) => {
    let m = Infinity;
    for (let j = 0; j < pts.length; j++) if (j !== i) m = Math.min(m, Math.hypot(p.x - pts[j].x, p.y - pts[j].y));
    return m;
  });
}

// Um diâmetro por grupo: 72% da menor folga do grupo, com teto. Abaixo do piso, sobe até o piso sem encostar
// no vizinho. Nunca sai da caixa.
function comDiametros(pts, grupoDe, teto, largura, altura) {
  const nn = vizinhos(pts);
  const folga = new Map(), borda = new Map();
  pts.forEach((p, i) => {
    const g = grupoDe[i];
    folga.set(g, Math.min(folga.get(g) ?? Infinity, nn[i]));
    borda.set(g, Math.min(borda.get(g) ?? Infinity, p.x, largura - p.x, p.y, altura - p.y));
  });
  return pts.map((p, i) => {
    const g = grupoDe[i], f = folga.get(g);
    let d = Math.min(teto, 0.72 * f);
    if (d < PISO) d = Math.min(PISO, 0.95 * f);
    d = Math.max(1, Math.min(d, 1.98 * borda.get(g)));
    return { x: p.x, y: p.y, d };
  });
}

function fileirasDe(n) {
  if (n <= 8) return [n];
  if (n <= 20) { const a = Math.round((n * 12) / 29); return [a, n - a]; }
  const a = Math.round((n * 12) / 50), b = Math.round((n * 17) / 50);
  return [a, b, n - a - b];
}

export function anfiteatro(n, largura, altura) {
  const cx = largura / 2, filas = fileirasDe(n);
  let cy, raios, ini, fim, palcoY;
  if (filas.length === 1) {
    // A abertura do arco sai da distância desejada entre assentos (154 px em tela larga, menos quando a
    // caixa é estreita), e não de um ângulo fixo: no celular o raio é pequeno e os assentos se amontoavam.
    const rx = Math.max(20, Math.min(largura / 2 - 60, 340));
    const passo = Math.min(154, (largura - 40) / Math.max(n, 2));
    const abre = n < 2 ? 0 : Math.min(150, ((passo / rx) * 180 / Math.PI) * (n - 1));
    cy = altura * 0.5; ini = 90 - abre / 2; fim = 90 + abre / 2; palcoY = altura * 0.58;
    raios = [[rx, altura * 0.36]];
  } else {
    const rxMax = Math.max(40, Math.min(largura / 2 - 24, 560));
    ini = 15; fim = 165;
    if (filas.length === 2) {
      cy = altura * 0.78; palcoY = altura * 0.66;
      raios = [[rxMax * 0.72, altura * 0.42], [rxMax, altura * 0.62]];
    } else {
      cy = altura * 0.8; palcoY = altura * 0.67;
      raios = [[rxMax * 0.64, altura * 0.4], [rxMax * 0.82, altura * 0.55], [rxMax, altura * 0.7]];
    }
  }
  const pts = [], grupoDe = [], guias = [];
  filas.forEach((k, f) => {
    const [rx, ry] = raios[f];
    const em = (g) => ({ x: cx - rx * Math.cos(rad(g)), y: cy - ry * Math.sin(rad(g)) });
    for (let i = 0; i < k; i++) { pts.push(em(k === 1 ? 90 : ini + ((fim - ini) * i) / (k - 1))); grupoDe.push(f); }
    const a = em(Math.min(ini, 15) - 4), b = em(Math.max(fim, 165) + 4);
    guias.push(`M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
  });
  const assentos = comDiametros(pts, grupoDe, filas.length === 1 ? 88 : 52, largura, altura);
  let livre = Infinity;
  for (const s of assentos) livre = Math.min(livre, Math.hypot(s.x - cx, s.y - palcoY) - s.d / 2);
  // Em caixa estreita o falante também encolhe: no máximo 28% da largura. O fator 1,4 (de um máximo de 2)
  // deixa uma folga visível até o assento mais próximo, para os anéis do falante não o cobrirem.
  const d = Math.max(1, Math.min(132, largura * 0.28, 1.4 * livre, 1.98 * Math.min(cx, altura - palcoY, palcoY)));
  return { assentos, falante: { x: cx, y: palcoY, d }, guias };
}

export function constelacao(n, largura, altura, { grupos } = {}) {
  const g = grupos && grupos.length === n ? grupos : Array(n).fill(0);
  const porGrupo = new Map();
  g.forEach((k, i) => { if (!porGrupo.has(k)) porGrupo.set(k, []); porGrupo.get(k).push(i); });
  // Grupo de um só não forma agrupamento: vai para os avulsos. No máximo seis agrupamentos.
  let blocos = [...porGrupo.values()].filter((b) => b.length >= 2).sort((a, b) => b.length - a.length);
  const avulsos = [...porGrupo.values()].filter((b) => b.length < 2).flat();
  if (blocos.length > 5) avulsos.push(...blocos.splice(5).flat());
  if (avulsos.length) blocos.push(avulsos.sort((a, b) => a - b));
  if (blocos.length === 1 && n > 12) {
    const partes = Math.max(2, Math.min(4, Math.ceil(largura / altura)));
    const cada = Math.ceil(n / partes), tudo = blocos[0];
    blocos = [];
    for (let i = 0; i < n; i += cada) blocos.push(tudo.slice(i, i + cada));
  }
  const G = blocos.length, margem = 20;
  const raiz = blocos.map((b) => Math.sqrt(b.length));
  const maior = Math.max(...raiz);
  const somaLarg = raiz.reduce((s, r) => s + 2 * r + 1, 0) + 0.9 * (G - 1);
  const c = Math.max(2, Math.min(64, (largura - 2 * margem) / somaLarg, ((altura - 2 * margem) * (G > 1 ? 0.88 : 1)) / (2 * maior + 1)));
  const sobra = Math.max(0, (largura - 2 * margem - c * somaLarg) / (G + 1));
  const desvio = G > 1 ? Math.max(0, ((altura - 2 * margem - c * (2 * maior + 1)) / 2) * 0.9) : 0;
  const pts = Array(n), grupoDe = Array(n);
  let x = margem + sobra;
  blocos.forEach((b, k) => {
    const r = c * (raiz[k] + 0.5), ox = x + r, oy = altura / 2 + (k % 2 ? desvio : -desvio);
    b.forEach((idx, i) => {
      const rr = c * Math.sqrt(i + 0.5), t = i * 2.399963;
      pts[idx] = { x: ox + rr * Math.cos(t), y: oy + rr * Math.sin(t) };
      grupoDe[idx] = k;
    });
    x += 2 * r + c * 0.9 + sobra;
  });
  return { assentos: comDiametros(pts, grupoDe, n <= 8 ? 88 : 52, largura, altura), falante: null, guias: [] };
}

export function mesa(n, largura, altura) {
  const cx = largura / 2, cy = altura / 2;
  const rx = Math.max(10, largura / 2 - 30), ry = Math.max(10, altura / 2 - 30);
  // Assentos a distâncias iguais ao longo da elipse (por comprimento de arco): com ângulos iguais, as
  // pontas da elipse achatada ficam amontoadas.
  const PASSOS = 1440, em = (i) => { const t = rad(-90 + (360 * i) / PASSOS); return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }; };
  const acumulado = [0];
  for (let i = 1; i <= PASSOS; i++) { const a = em(i - 1), b = em(i); acumulado.push(acumulado[i - 1] + Math.hypot(b.x - a.x, b.y - a.y)); }
  const pts = [];
  for (let k = 0, i = 0; k < n; k++) {
    const alvo = (acumulado[PASSOS] * k) / n;
    while (acumulado[i + 1] < alvo) i++;
    pts.push(em(i));
  }
  const guia = `M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${(cx + rx).toFixed(1)} ${cy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${(cx - rx).toFixed(1)} ${cy.toFixed(1)}`;
  return { assentos: comDiametros(pts, Array(n).fill(0), n <= 8 ? 72 : 52, largura, altura), falante: null, guias: [guia] };
}

export const DISPOSICOES = { anfiteatro, constelacao, mesa };
