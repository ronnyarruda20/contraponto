// Decisões da tela /ao-vivo que não dependem do navegador: funções puras, testadas em test/aoVivo.test.ts.

export const MAX_TELAS = 6;      // salas ao vivo lado a lado, no máximo
export const MAX_REPRISES = 10;  // quantas salas gravadas entram no laço da reprise

// Colunas do mosaico conforme o número de salas na tela.
export const colunas = (n) => (n <= 1 ? 1 : n <= 4 ? 2 : 3);

// Quanto tempo uma fala fica na tela depois de aparecer inteira: ritmo de leitura, entre 2,5 s e 9 s.
export function tempoDeLeitura(texto) {
  const n = (texto || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.min(9000, Math.max(2500, n * 220));
}

const criada = (s) => Date.parse(s.criadaEm) || 0;

// Salas rodando agora, as mais novas primeiro, até o limite do mosaico.
export function salasAoVivo(salas) {
  return salas.filter((s) => s.estado === 'rodando').sort((a, b) => criada(b) - criada(a)).slice(0, MAX_TELAS).map((s) => s.id);
}

// Salas gravadas que valem reprise: têm fala e não estão rodando. As mais recentes primeiro.
export function filaDeReprise(salas, max = MAX_REPRISES) {
  return salas.filter((s) => s.falas > 0 && s.estado !== 'rodando').sort((a, b) => criada(b) - criada(a)).slice(0, max).map((s) => s.id);
}

// Falas que entram na reprise: as que têm texto e não falharam nem foram puladas.
export const falasDeReprise = (falas) => falas.filter((f) => f.texto && f.estado !== 'falhou' && f.estado !== 'pulada');

// "29/11" no fuso de Brasília.
export function dataCurta(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
}
