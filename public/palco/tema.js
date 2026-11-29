// Troca de visual: Palco (o de sempre), Vidro, Comando e Plasma. A escolha fica no navegador e vale para o site todo;
// o atributo é posto no <html> por um script curto no <head>, para a página não piscar no visual errado.
const CHAVE = 'contraponto.tema';
const TEMAS = ['palco', 'vidro', 'comando', 'plasma'];

function aplicar(nome, gravar) {
  const tema = TEMAS.includes(nome) ? nome : 'palco';
  if (tema === 'palco') delete document.documentElement.dataset.tema;
  else document.documentElement.dataset.tema = tema;
  document.querySelectorAll('[data-tema-opcao]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.temaOpcao === tema)));
  if (gravar) try { localStorage.setItem(CHAVE, tema); } catch { /* vale só nesta visita */ }
}

document.querySelectorAll('[data-tema-opcao]').forEach((b) => (b.onclick = () => aplicar(b.dataset.temaOpcao, true)));
let guardado = null;
try { guardado = localStorage.getItem(CHAVE); } catch { /* idem */ }
aplicar(guardado, false);
