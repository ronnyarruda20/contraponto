// Voz das falas pela síntese do próprio navegador (Web Speech API). Não passa pelo servidor do Contraponto
// e não custa nada. Desligada por padrão: sem som ligado, nada na tela muda.
//
// Dois modos, porque não são a mesma coisa:
// - local: vozes instaladas no computador. O texto não sai da máquina.
// - online: vozes neurais do navegador (no Edge, Francisca e Antonio). Soam muito melhor, mas o navegador
//   manda o texto das falas ao serviço de voz do fabricante. Só entra por escolha explícita.
import { frases, ordenarVozes, vozDoMembro } from '/palco/roteiro.js';

const CHAVE = 'contraponto.som';

export function criarVoz(aoMudar) {
  const ss = window.speechSynthesis;
  const disponivel = !!ss && typeof window.SpeechSynthesisUtterance === 'function';
  let modo = 'desligado', vozes = { locais: [], online: [] }, soltar = null, precisaClique = false;
  try { const g = localStorage.getItem(CHAVE); if (g === 'local' || g === 'online') modo = g; } catch { /* sem armazenamento */ }

  // Na criação não se avisa ninguém: quem chamou ainda não tem o objeto em mãos.
  const carregar = () => { vozes = ordenarVozes(ss.getVoices()); };
  if (disponivel) { carregar(); ss.addEventListener?.('voiceschanged', () => { carregar(); aoMudar?.(); }); }
  // O navegador só deixa tocar som depois de um clique na página.
  if (disponivel && modo !== 'desligado') {
    precisaClique = true;
    document.addEventListener('click', () => { precisaClique = false; aoMudar?.(); }, { once: true });
  }

  const modos = () => ['desligado', 'local', ...(vozes.online.length ? ['online'] : [])];
  const conjunto = () => (modo === 'online' && vozes.online.length ? vozes.online : vozes.locais);

  function calar() {
    if (!disponivel) return;
    ss.cancel();
    soltar?.();
  }

  return {
    disponivel,
    get ligada() { return disponivel && modo !== 'desligado' && !precisaClique; },
    // Passa para o próximo modo. Chamado por um clique, o que também libera o som no navegador.
    alternar() {
      if (!disponivel) return;
      const lista = modos();
      modo = lista[(lista.indexOf(modo) + 1) % lista.length] || 'desligado';
      precisaClique = false;
      try { localStorage.setItem(CHAVE, modo); } catch { /* vale só nesta visita */ }
      if (modo === 'desligado') calar();
      aoMudar?.();
    },
    // Fala o texto com a voz do membro de índice `i` (-1 = narrador). A promessa cumpre quando termina.
    falar(i, texto) {
      if (!disponivel || modo === 'desligado' || precisaClique || document.hidden || !texto) return Promise.resolve(false);
      const lista = conjunto(), cfg = vozDoMembro(i, lista.length || 1), partes = frases(texto);
      return new Promise((ok) => {
        let k = 0, guarda = null, feito = false;
        const fim = () => { if (feito) return; feito = true; clearTimeout(guarda); if (soltar === fim) soltar = null; ok(true); };
        const proxima = () => {
          if (feito) return;
          if (k >= partes.length) return fim();
          const parte = partes[k++];
          const u = new SpeechSynthesisUtterance(parte);
          u.lang = 'pt-BR';
          if (lista.length) u.voice = lista[cfg.voz];
          u.pitch = cfg.tom;
          u.rate = cfg.ritmo;
          u.onend = proxima;
          u.onerror = (e) => { if (e.error === 'not-allowed') { precisaClique = true; aoMudar?.(); } fim(); };
          // Alguns navegadores não avisam o fim: sem isto a tela ficaria presa numa fala.
          clearTimeout(guarda);
          guarda = setTimeout(proxima, parte.length * 110 + 6000);
          ss.speak(u);
        };
        soltar = fim;
        proxima();
      });
    },
    calar,
    // Texto do botão e a explicação que vai no title.
    descricao() {
      if (!disponivel) return { rotulo: 'sem voz neste navegador', detalhe: 'Este navegador não tem síntese de voz.' };
      if (modo === 'desligado') return { rotulo: 'som desligado', detalhe: 'Clique para as falas serem lidas em voz alta pelo navegador. Não custa nada.' };
      const nomes = conjunto().slice(0, 3).map((v) => v.name.replace(/^Microsoft\s+|\s+Online \(Natural\).*$/g, '')).join(', ') || 'voz padrão do sistema';
      if (precisaClique) return { rotulo: 'clique para ligar o som', detalhe: 'O navegador só toca som depois de um clique na página.' };
      return modo === 'online'
        ? { rotulo: 'som: voz neural · ' + nomes, detalhe: 'Vozes neurais do navegador. O texto das falas é enviado ao serviço de voz do fabricante do navegador.' }
        : { rotulo: 'som: voz local · ' + nomes, detalhe: 'Vozes instaladas neste computador. O texto não sai da máquina.' };
    },
  };
}
