import type { Sql } from './conexao.js';
import type { Uso } from '../deepseek/cliente.js';
import { contarPlacar, type ConteudoSintese, type NotaPlacar } from '../motor/sintese.js';

export type VistaSintese = {
  conteudo: ConteudoSintese; notas: NotaPlacar[]; media: number | null; isolados: number[];
  modelo: string | null; custoUsd: number | null; criadaEm: Date; ateFalaId: number | null;
};
export type Andamento = 'gerando' | 'falhou' | null;
/** O que a tela, a API e o SSE mostram: a mais recente pronta, e se a última de todas está gerando ou falhou. */
export type EstadoSintese = { sintese: VistaSintese | null; andamento: Andamento; motivo: string | null };
export type FechoSintese = {
  estado: 'pronta' | 'falhou'; motivo: string | null; ateFalaId: number | null; conteudo: ConteudoSintese | null;
  notas: NotaPlacar[]; modelo: string; uso: Uso; custoUsd: number | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));

/** Reivindica a síntese da sala; null se já há uma `gerando` (o índice único parcial decide, sem corrida). */
export async function comecarSintese(sql: Sql, salaId: number): Promise<number | null> {
  const [l] = await sql`
    INSERT INTO sala_sintese (sala_id, estado) VALUES (${salaId}, 'gerando')
    ON CONFLICT (sala_id) WHERE estado = 'gerando' DO NOTHING RETURNING id`;
  return l ? Number(l.id) : null;
}

export async function fecharSintese(sql: Sql, id: number, f: FechoSintese): Promise<void> {
  await sql`
    UPDATE sala_sintese SET estado = ${f.estado}, motivo = ${f.motivo}, ate_fala_id = ${f.ateFalaId},
      conteudo = ${f.conteudo ? sql.json(f.conteudo as never) : null}, notas = ${sql.json(f.notas as never)}, modelo = ${f.modelo},
      tokens_entrada = ${f.uso.entrada}, tokens_entrada_cache = ${f.uso.entradaCache}, tokens_saida = ${f.uso.saida},
      tokens_raciocinio = ${f.uso.raciocinio}, custo_usd = ${f.custoUsd}
    WHERE id = ${id} AND estado = 'gerando'`;
}

function vista(l: Record<string, any>): VistaSintese {
  const notas = (l.notas ?? []) as NotaPlacar[];
  return {
    conteudo: l.conteudo as ConteudoSintese, notas, ...contarPlacar(notas),
    modelo: l.modelo, custoUsd: num(l.custo_usd), criadaEm: l.criada_em, ateFalaId: num(l.ate_fala_id),
  };
}

export async function lerEstadoSintese(sql: Sql, salaId: number): Promise<EstadoSintese> {
  const [ultima] = await sql`SELECT estado, motivo FROM sala_sintese WHERE sala_id = ${salaId} ORDER BY id DESC LIMIT 1`;
  const [pronta] = await sql`SELECT * FROM sala_sintese WHERE sala_id = ${salaId} AND estado = 'pronta' ORDER BY id DESC LIMIT 1`;
  const andamento: Andamento = ultima?.estado === 'gerando' ? 'gerando' : ultima?.estado === 'falhou' ? 'falhou' : null;
  return { sintese: pronta ? vista(pronta) : null, andamento, motivo: andamento === 'falhou' ? ultima.motivo : null };
}

/** Falta síntese pronta, ou há fala de membro (ok ou cortada) depois da última pronta? */
export async function sinteseDesatualizada(sql: Sql, salaId: number): Promise<boolean> {
  const [l] = await sql`
    WITH p AS (SELECT ate_fala_id FROM sala_sintese WHERE sala_id = ${salaId} AND estado = 'pronta' ORDER BY id DESC LIMIT 1)
    SELECT NOT EXISTS (SELECT 1 FROM p)
      OR EXISTS (SELECT 1 FROM fala f WHERE f.sala_id = ${salaId} AND f.autor_tipo = 'membro' AND f.estado IN ('ok', 'cortada')
                 AND f.id > coalesce((SELECT ate_fala_id FROM p), 0)) AS precisa`;
  return l.precisa === true;
}

/** Soma de todas as versões (prontas e falhas também foram pagas); nada com preço → null. */
export async function custoSinteses(sql: Sql, salaId: number): Promise<number | null> {
  const [l] = await sql`SELECT sum(custo_usd) c FROM sala_sintese WHERE sala_id = ${salaId}`;
  return num(l.c);
}

/** Na subida do app: a síntese que estava sendo gerada morreu com o processo. */
export async function falharGerando(sql: Sql): Promise<number> {
  const r = await sql`UPDATE sala_sintese SET estado = 'falhou', motivo = 'o app reiniciou' WHERE estado = 'gerando'`;
  return r.count;
}
