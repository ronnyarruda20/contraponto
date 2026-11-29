// Contas sobre o texto das falas: funções puras, testadas em test/palco.test.ts.

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Membros citados pelo nome dentro de uma fala. Nome inteiro, sem diferenciar maiúsculas, os mais longos
// primeiro (para "Ana Paula" ganhar de "Ana"), ignorando quem falou. → [{ id, inicio, fim }] por posição.
export function citados(texto, membros, autorId) {
  if (!texto) return [];
  const achados = [];
  const ordem = membros.filter((m) => m.id !== autorId && m.nome).sort((a, b) => b.nome.length - a.nome.length);
  for (const m of ordem) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapar(m.nome)}(?![\\p{L}\\p{N}])`, 'giu');
    for (const c of texto.matchAll(re)) {
      const inicio = c.index, fim = inicio + c[0].length;
      if (!achados.some((a) => inicio < a.fim && fim > a.inicio)) achados.push({ id: m.id, inicio, fim });
    }
  }
  return achados.sort((a, b) => a.inicio - b.inicio);
}

// Quanto um orbe segue aceso: k = quantas falas vieram depois da última dele.
export const calor = (k) => Math.max(0.34, 1 - 0.1 * k);

// Largura relativa de uma fala na partitura.
export const pesoDaFala = (f) => Math.max(40, (f.texto || '').length);

// Quebra o texto em palavras e espaços, guardando a posição de cada pedaço.
export function palavras(texto) {
  const saida = [];
  for (const c of (texto || '').matchAll(/\s+|\S+/g)) {
    saida.push({ texto: c[0], inicio: c.index, fim: c.index + c[0].length, espaco: /^\s/.test(c[0]) });
  }
  return saida;
}
