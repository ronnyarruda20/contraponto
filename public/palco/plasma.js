// Orbe de energia do visual "Plasma": núcleo claro, anéis elétricos que ondulam e um clarão horizontal,
// desenhados num <canvas> pequeno. Existem só dois por palco (quem fala e quem pensa), e o desenho só roda
// com o visual Plasma ligado, o canvas na página e a aba visível: a tela pode ficar aberta o dia todo.

const LADO = 220;          // tamanho em px de CSS; o orbe ocupa o miolo e os anéis passam da borda
const ANEIS = 7;
const PASSOS = 96;
const QUADRO_MS = 1000 / 30;

function rgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [56, 225, 255];
}
const clarear = (c, q) => c.map((v) => Math.round(v + (255 - v) * q));
const tinta = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// intensidade: 1 para quem fala; menor para quem pensa (anéis mais calmos e mais lentos).
export function criarPlasma({ intensidade = 1, reduzido = false } = {}) {
  const el = document.createElement('canvas');
  el.className = 'orbe-plasma';
  el.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  el.width = el.height = Math.round(LADO * dpr);
  const ctx = el.getContext('2d');
  let cor = rgb('#38E1FF'), ultimo = 0, parado = false;

  function desenhar(t) {
    const S = el.width, c = S / 2, R = S * 0.225, I = intensidade;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, S, S);
    ctx.globalCompositeOperation = 'lighter';
    // halo
    let g = ctx.createRadialGradient(c, c, 0, c, c, R * 2.15);
    g.addColorStop(0, tinta(cor, 0.5 * I));
    g.addColorStop(0.45, tinta(cor, 0.14 * I));
    g.addColorStop(1, tinta(cor, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    // clarão horizontal
    for (const [alt, a] of [[R * 0.5, 0.1], [R * 0.07, 0.55]]) {
      g = ctx.createLinearGradient(0, 0, S, 0);
      g.addColorStop(0, tinta(cor, 0));
      g.addColorStop(0.5, tinta(clarear(cor, 0.4), a * I));
      g.addColorStop(1, tinta(cor, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, c - alt / 2, S, alt);
    }
    // anéis elétricos: cada um é um círculo com o raio perturbado por três ondas que andam no tempo
    for (let k = 0; k < ANEIS; k++) {
      // Cinco ondas de frequências diferentes e fases próprias por anel: a soma não tem simetria de pétala,
      // fica irregular como descarga elétrica. A amplitude ainda tremula um pouco.
      const base = R * (0.42 + 0.19 * k);
      const amp = R * (0.06 + 0.05 * k) * (0.5 + 0.5 * I) * (1 + 0.16 * Math.sin(t * 9 + k * 2.3));
      const f = k * 1.7;
      ctx.beginPath();
      for (let i = 0; i <= PASSOS; i++) {
        const a = (i / PASSOS) * Math.PI * 2;
        const r = base + amp * (
          0.34 * Math.sin(2 * a + t * 0.7 + f) +
          0.26 * Math.sin(3 * a - t * 1.1 + f * 2.1) +
          0.2 * Math.sin(5 * a + t * 1.7 + f * 3.3) +
          0.12 * Math.sin(8 * a - t * 2.3 + f * 4.7) +
          0.08 * Math.sin(13 * a + t * 3.1 + f * 5.9));
        const x = c + r * Math.cos(a), y = c + r * Math.sin(a);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
      const alfa = (0.6 - k * 0.065) * (0.45 + 0.55 * I), clara = clarear(cor, Math.max(0, 0.55 - k * 0.1));
      ctx.strokeStyle = tinta(cor, alfa * 0.28);
      ctx.lineWidth = (5 - k * 0.3) * dpr;
      ctx.stroke();
      ctx.strokeStyle = tinta(clara, alfa);
      ctx.lineWidth = (1.5 - k * 0.1) * dpr;
      ctx.stroke();
    }
    // núcleo
    g = ctx.createRadialGradient(c, c, 0, c, c, R * 0.85);
    g.addColorStop(0, `rgba(255,255,255,${0.95 * (0.55 + 0.45 * I)})`);
    g.addColorStop(0.22, tinta(clarear(cor, 0.5), 0.8 * I));
    g.addColorStop(1, tinta(cor, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }

  function quadro(agora) {
    if (parado) return;
    requestAnimationFrame(quadro);
    if (!el.isConnected || document.hidden || document.documentElement.dataset.tema !== 'plasma') return;
    if (agora - ultimo < QUADRO_MS) return;
    ultimo = agora;
    desenhar(reduzido ? 0 : (agora / 1000) * (0.55 + 0.45 * intensidade));
  }
  requestAnimationFrame(quadro);

  return {
    el,
    cor(hex) { cor = rgb(hex); },
    parar() { parado = true; el.remove(); },
  };
}
