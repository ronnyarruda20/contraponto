export type FalaTurno = {
  autorTipo: 'membro' | 'dono' | 'sintese' | 'sistema';
  salaMembroId: number | null;
  texto: string;
  estado: 'ok' | 'falhou' | 'cortada' | 'pulada';
  extra: boolean;
};
export type Passo = { tipo: 'falar'; membroId: number; rodada: number; extra: boolean } | { tipo: 'fim' };

const CONTA = new Set(['ok', 'cortada', 'pulada']);

function contadas(falas: FalaTurno[]): number {
  return falas.filter((f) => f.autorTipo === 'membro' && !f.extra && CONTA.has(f.estado)).length;
}

export function extrairChamado(texto: string, membros: { id: number; nome: string }[]): number | null {
  const t = texto.toLowerCase();
  const porTamanho = [...membros].sort((a, b) => b.nome.length - a.nome.length);
  return porTamanho.find((m) => t.includes('@' + m.nome.toLowerCase()))?.id ?? null;
}

/** O @Nome da última mensagem do dono, enquanto o chamado ainda não falou fora da ordem. */
export function chamadoPendente(falas: FalaTurno[], membros: { id: number; nome: string }[]): number | null {
  for (let i = falas.length - 1; i >= 0; i--) {
    const f = falas[i];
    if (f.autorTipo === 'membro' && f.extra && f.estado !== 'falhou') return null;
    if (f.autorTipo === 'dono') return extrairChamado(f.texto, membros);
  }
  return null;
}

export function proximoRodizio(membros: { id: number }[], falas: FalaTurno[], rodadas: number, chamado: number | null): Passo {
  const n = membros.length;
  const feitas = contadas(falas);
  const rodada = Math.floor(feitas / n) + 1;
  if (chamado != null) return { tipo: 'falar', membroId: chamado, rodada: Math.min(rodada, rodadas), extra: true };
  if (feitas >= n * rodadas) return { tipo: 'fim' };
  return { tipo: 'falar', membroId: membros[feitas % n].id, rodada, extra: false };
}
