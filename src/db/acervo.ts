import type { Sql } from './conexao.js';
import { lerTexto } from './repositorio.js';

export type EstadoIdeia = 'nova' | 'em_teste' | 'forte' | 'morta';
export const ESTADOS: EstadoIdeia[] = ['nova', 'em_teste', 'forte', 'morta'];
export type EventoIdeia = { tipo: string; motivo: string; autor: 'curador' | 'dono'; criadaEm: Date };
export type IdeiaAberta = {
  id: number; titulo: string; descricao: string; teste: string; estado: EstadoIdeia; forca: number; eventos: EventoIdeia[];
};
export type Efeito = 'reforca' | 'contesta' | 'mata';

export async function ideiasAbertas(sql: Sql, limite = 20): Promise<IdeiaAberta[]> {
  const ideias = await sql`
    SELECT id, titulo, descricao, teste, estado, forca FROM ideia
    WHERE estado <> 'morta' ORDER BY forca DESC, atualizada_em DESC, id DESC LIMIT ${limite}`;
  if (!ideias.length) return [];
  const ids = ideias.map((i) => i.id);
  const eventos = await sql`
    SELECT ideia_id, tipo, motivo, autor, criada_em FROM (
      SELECT *, row_number() OVER (PARTITION BY ideia_id ORDER BY id DESC) n FROM ideia_evento WHERE ideia_id IN ${sql(ids)}
    ) e WHERE n <= 3 ORDER BY id`;
  return ideias.map((i) => ({
    id: Number(i.id), titulo: i.titulo, descricao: i.descricao, teste: i.teste, estado: i.estado, forca: i.forca,
    eventos: eventos.filter((e) => e.ideia_id === i.id).map((e) => ({ tipo: e.tipo, motivo: e.motivo, autor: e.autor, criadaEm: e.criada_em })),
  }));
}

export async function lerAjustesRodada(sql: Sql) {
  const [l] = await sql`
    SELECT max(valor) FILTER (WHERE chave = 'max_itens_rodada') m, max(valor) FILTER (WHERE chave = 'rodadas_diaria') r,
           max(valor) FILTER (WHERE chave = 'max_ideias_debate') d FROM ajuste`;
  return {
    maxItensRodada: Number(l?.m ?? 12) || 12,
    rodadasDiaria: Number(l?.r ?? 2) || 2,
    maxIdeiasDebate: Number(l?.d ?? 5) || 5,
    contextoDono: await lerTexto(sql, 'contexto_dono'),
  };
}

/** Evidência do mundo real, registrada pelo dono: pesa o dobro de um reforço do curador. */
export async function registrarResultadoTeste(sql: Sql, ideiaId: number, texto: string, efeito: Efeito): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [i] = await tx`SELECT id FROM ideia WHERE id = ${ideiaId} FOR UPDATE`;
    if (!i) return false;
    await tx`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${ideiaId}, 'resultado_teste', ${texto}, 'dono')`;
    if (efeito === 'reforca') await tx`UPDATE ideia SET forca = forca + 2, atualizada_em = now() WHERE id = ${ideiaId}`;
    if (efeito === 'contesta') await tx`UPDATE ideia SET forca = forca - 2, atualizada_em = now() WHERE id = ${ideiaId}`;
    if (efeito === 'mata') {
      await tx`UPDATE ideia SET estado = 'morta', atualizada_em = now() WHERE id = ${ideiaId}`;
      await tx`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${ideiaId}, 'mudou_estado', ${'morta: ' + texto}, 'dono')`;
    }
    return true;
  });
}
