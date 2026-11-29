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
  let modo = 'desligado', vozes = { locais: [], online: [] }, soltar = null, precisaClique = false, semResposta = false;
  try { const g = localStorage.getItem(CHAVE); if (g === 'local' || g === 'online') modo = g; } catch { /* sem armazenamento */ }

  // Na criação não se avisa ninguém: quem chamou ainda não tem o objeto em mãos.
  const carregar = () => { vozes = ordenarVozes(ss.getVoices()); };
  if (disponivel) { carregar(); ss.addEventListener?.('voiceschanged', () => { carregar(); aoMudar?.(); }); }
  // O navegador só deixa tocar som depois de um clique na página.
  if (disponivel && modo !== 'desligado') {
    precisaClique = true;
    document.addEventListener('click', () => { precisaClique = false; destravar('a', 0.01); aoMudar?.(); }, { once: true });
  }

  const modos = () => ['desligado', 'local', ...(vozes.online.length ? ['online'] : [])];
  const conjunto = () => (modo === 'online' && vozes.online.length ? vozes.online : vozes.locais);

  // No iPhone (e em qualquer navegador sobre o WebKit) a primeira fala TEM de sair de dentro do próprio
  // toque: fala pedida depois, por um relógio, é descartada em silêncio. Por isso o clique que liga o som já
  // fala uma frase curta, que destrava as seguintes e serve de confirmação para quem está ouvindo.
  // Se em 3 s o navegador não começar nem terminar a fala, avisamos no botão em vez de ficar mudo sem motivo.
  function destravar(texto, volume) {
    if (!disponivel) return;
    const u = new SpeechSynthesisUtterance(texto);
    const lista = conjunto();
    u.lang = 'pt-BR';
    if (lista.length) u.voice = lista[0];
    u.volume = volume;
    let respondeu = false;
    const ok = () => { respondeu = true; if (semResposta) { semResposta = false; aoMudar?.(); } };
    u.onstart = ok;
    u.onend = ok;
    u.onerror = (e) => { respondeu = true; if (e.error === 'not-allowed') { precisaClique = true; aoMudar?.(); } };
    ss.speak(u);
    setTimeout(() => { if (!respondeu && modo !== 'desligado') { semResposta = true; aoMudar?.(); } }, 3000);
  }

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
      semResposta = false;
      if (modo === 'desligado') calar(); else destravar('Som ligado.', 1);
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
      if (semResposta) return { rotulo: 'sem som neste navegador', detalhe: 'O navegador aceitou o pedido mas não tocou a voz. No iPhone, abra pelo Safari, aumente o volume e confira a chave de silencioso.' };
      return modo === 'online'
        ? { rotulo: 'som: voz neural · ' + nomes, detalhe: 'Vozes neurais do navegador. O texto das falas é enviado ao serviço de voz do fabricante do navegador.' }
        : { rotulo: 'som: voz local · ' + nomes, detalhe: 'Vozes instaladas neste computador. O texto não sai da máquina.' };
    },
  };
}
