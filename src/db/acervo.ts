import type { Sql } from './conexao.js';
import { lerTexto } from './repositorio.js';

export type EstadoIdeia = 'nova' | 'em_teste' | 'forte' | 'morta';
export const ESTADOS: EstadoIdeia[] = ['nova', 'em_teste', 'forte', 'morta'];
export type EventoIdeia = { tipo: string; motivo: string; autor: 'curador' | 'dono' | 'fila'; criadaEm: Date };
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
  // Janela por autor: até 3 do curador, 3 do dono e só a revisão mais recente da fila. Assim as revisões diárias
  // não empurram para fora o resultado de teste do dono, a evidência que mais vale.
  const eventos = await sql`
    SELECT ideia_id, tipo, motivo, autor, criada_em FROM (
      SELECT *, row_number() OVER (PARTITION BY ideia_id, autor ORDER BY id DESC) n FROM ideia_evento WHERE ideia_id IN ${sql(ids)}
    ) e WHERE n <= CASE autor WHEN 'fila' THEN 1 ELSE 3 END ORDER BY id`;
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

export type TipoRelacao = 'apoia' | 'contradiz' | 'fundida';
export type Grafo = {
  ideias: { id: number; titulo: string; estado: EstadoIdeia; forca: number }[];
  relacoes: { de: number; para: number; tipo: TipoRelacao }[];
};
export type IdeiaDetalhe = {
  id: number; titulo: string; descricao: string; teste: string; estado: EstadoIdeia; forca: number; criadaEm: Date; atualizadaEm: Date;
  eventos: { tipo: string; motivo: string; autor: 'curador' | 'dono' | 'fila'; criadaEm: Date; dia: string | null }[];
  itens: { id: number; fonte: string; titulo: string; link: string | null; resumo: string }[];
  relacoes: { id: number; titulo: string; tipo: TipoRelacao; sentido: 'saida' | 'entrada' }[];
};

export async function grafoAcervo(sql: Sql): Promise<Grafo> {
  const ideias = await sql`SELECT id, titulo, estado, forca FROM ideia ORDER BY id`;
  const relacoes = await sql`SELECT de, para, tipo FROM ideia_relacao ORDER BY de, para, tipo`;
  return {
    ideias: ideias.map((i) => ({ id: Number(i.id), titulo: i.titulo, estado: i.estado, forca: i.forca })),
    relacoes: relacoes.map((r) => ({ de: Number(r.de), para: Number(r.para), tipo: r.tipo })),
  };
}

export async function lerIdeia(sql: Sql, id: number): Promise<IdeiaDetalhe | null> {
  const [i] = await sql`SELECT id, titulo, descricao, teste, estado, forca, criada_em, atualizada_em FROM ideia WHERE id = ${id}`;
  if (!i) return null;
  const eventos = await sql`
    SELECT e.tipo, e.motivo, e.autor, e.criada_em, r.dia::text AS dia
    FROM ideia_evento e LEFT JOIN rodada r ON r.id = e.rodada_id
    WHERE e.ideia_id = ${id} ORDER BY e.id`;
  const itens = await sql`
    SELECT x.id, x.fonte, x.titulo, x.link, x.resumo
    FROM ideia_item ii JOIN item_externo x ON x.id = ii.item_externo_id
    WHERE ii.ideia_id = ${id} ORDER BY x.id`;
  const relacoes = await sql`
    SELECT r.para AS outra, o.titulo, r.tipo, 'saida' AS sentido FROM ideia_relacao r JOIN ideia o ON o.id = r.para WHERE r.de = ${id}
    UNION ALL
    SELECT r.de, o.titulo, r.tipo, 'entrada' FROM ideia_relacao r JOIN ideia o ON o.id = r.de WHERE r.para = ${id}
    ORDER BY 3, 1`;
  return {
    id: Number(i.id), titulo: i.titulo, descricao: i.descricao, teste: i.teste, estado: i.estado, forca: i.forca,
    criadaEm: i.criada_em, atualizadaEm: i.atualizada_em,
    eventos: eventos.map((e) => ({ tipo: e.tipo, motivo: e.motivo, autor: e.autor, criadaEm: e.criada_em, dia: e.dia ?? null })),
    itens: itens.map((x) => ({ id: Number(x.id), fonte: x.fonte, titulo: x.titulo, link: x.link ?? null, resumo: x.resumo })),
    relacoes: relacoes.map((r) => ({ id: Number(r.outra), titulo: r.titulo, tipo: r.tipo, sentido: r.sentido })),
  };
}
