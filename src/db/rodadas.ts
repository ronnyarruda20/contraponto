import type { FioRodada, Relatorio, Rodada } from '../rodada/rodada.js';
import type { Sql } from './conexao.js';

export type ResumoRodada = {
  id: number; dia: string; estado: Rodada['estado']; motivo: string | null; relatorio: Relatorio | null;
  itensConsiderados: number; itensTriados: number; fios: FioRodada[]; custoUsd: number | null;
};

/**
 * Custo da rodada = triagem + brainstorm (propor, votar, notas) + curador + falas de todos os fios.
 * Parte sem preço não soma; nada com preço → null.
 */
export async function resumoRodadas(sql: Sql, limite = 7): Promise<ResumoRodada[]> {
  const linhas = await sql`
    SELECT r.id, r.dia::text AS dia, r.estado, r.motivo, r.relatorio, r.itens_considerados,
           jsonb_array_length(r.itens_triados) AS n_triados, r.custo_triagem, r.custo_brainstorm, r.custo_curador,
           (SELECT sum(f.custo_usd) FROM fala f JOIN rodada_fio rf ON rf.sala_id = f.sala_id WHERE rf.rodada_id = r.id) AS custo_falas
    FROM rodada r ORDER BY r.dia DESC LIMIT ${limite}`;
  if (!linhas.length) return [];
  const fios = await sql`
    SELECT rodada_id, chave, ideia_id, titulo, votos, sala_id, estado FROM rodada_fio
    WHERE rodada_id IN ${sql(linhas.map((l) => l.id))} ORDER BY votos DESC, chave`;
  return linhas.map((l) => {
    const partes = [l.custo_triagem, l.custo_brainstorm, l.custo_curador, l.custo_falas].filter((v) => v != null).map(Number);
    return {
      id: Number(l.id), dia: l.dia, estado: l.estado, motivo: l.motivo, relatorio: l.relatorio ?? null,
      itensConsiderados: l.itens_considerados, itensTriados: l.n_triados,
      fios: fios.filter((f) => f.rodada_id === l.id).map((f) => ({
        chave: f.chave, ideiaId: f.ideia_id == null ? null : Number(f.ideia_id), titulo: f.titulo, votos: f.votos,
        salaId: f.sala_id == null ? null : Number(f.sala_id), estado: f.estado,
      })),
      custoUsd: partes.length ? partes.reduce((s, v) => s + v, 0) : null,
    };
  });
}
