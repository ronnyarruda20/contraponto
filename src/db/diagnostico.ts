import type { Sql } from './conexao.js';

export type Diagnostico = {
  migracoes: string[];
  salas: { rodando: { id: number; titulo: string }[]; pausadas: { id: number; titulo: string; motivo: string | null }[] };
  falhas7d: { falaId: number; salaId: number; autor: string; motivo: string | null; criadaEm: Date }[];
  gasto7d: { dia: string; modelo: string; usd: number }[];
  deepseekEmUso: number;
};

/**
 * Retrato para o operador. Gasto: falas por modelo + a parte da rodada diária que não é fala (triagem, brainstorm, curador)
 * + as sínteses (relator e placar numa linha só: o custo de cada versão é a soma de modelos diferentes).
 */
export async function lerDiagnostico(sql: Sql, deepseekEmUso: number): Promise<Diagnostico> {
  const migracoes = await sql`SELECT nome FROM _migracao ORDER BY nome`;
  const rodando = await sql`SELECT id, titulo FROM sala WHERE estado = 'rodando' ORDER BY id DESC`;
  const pausadas = await sql`SELECT id, titulo, motivo_pausa FROM sala WHERE estado = 'pausada' ORDER BY id DESC LIMIT 20`;
  const falhas = await sql`
    SELECT f.id, f.sala_id, coalesce(sm.nome, f.autor_tipo) AS autor, f.motivo, f.criada_em
    FROM fala f LEFT JOIN sala_membro sm ON sm.id = f.sala_membro_id
    WHERE f.estado = 'falhou' AND f.criada_em > now() - interval '7 days'
    ORDER BY f.id DESC LIMIT 50`;
  const gasto = await sql`
    SELECT g.dia::text AS dia, g.modelo, sum(g.usd)::float8 AS usd FROM (
      SELECT (f.criada_em AT TIME ZONE 'America/Sao_Paulo')::date AS dia, coalesce(f.modelo, 'sem modelo') AS modelo, f.custo_usd AS usd
      FROM fala f WHERE f.custo_usd IS NOT NULL AND f.criada_em > now() - interval '7 days'
      UNION ALL
      SELECT r.dia, 'rodada (triagem, brainstorm, curador)',
             coalesce(r.custo_triagem, 0) + coalesce(r.custo_brainstorm, 0) + coalesce(r.custo_curador, 0)
      FROM rodada r
      WHERE r.criada_em > now() - interval '7 days' AND num_nonnulls(r.custo_triagem, r.custo_brainstorm, r.custo_curador) > 0
      UNION ALL
      SELECT (x.criada_em AT TIME ZONE 'America/Sao_Paulo')::date, 'síntese (relator e placar)', x.custo_usd
      FROM sala_sintese x WHERE x.custo_usd IS NOT NULL AND x.criada_em > now() - interval '7 days'
    ) g GROUP BY g.dia, g.modelo ORDER BY g.dia DESC, g.modelo`;
  return {
    migracoes: migracoes.map((m) => m.nome as string),
    salas: {
      rodando: rodando.map((s) => ({ id: Number(s.id), titulo: s.titulo })),
      pausadas: pausadas.map((s) => ({ id: Number(s.id), titulo: s.titulo, motivo: s.motivo_pausa })),
    },
    falhas7d: falhas.map((f) => ({ falaId: Number(f.id), salaId: Number(f.sala_id), autor: f.autor, motivo: f.motivo, criadaEm: f.criada_em })),
    gasto7d: gasto.map((g) => ({ dia: g.dia, modelo: g.modelo, usd: Number(g.usd) })),
    deepseekEmUso,
  };
}
