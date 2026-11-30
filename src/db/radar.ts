import type { Sql } from './conexao.js';

/**
 * Radar: o que aconteceu com cada item que chegou de fora.
 *  - escolhido: a triagem de uma rodada o levou adiante (com o motivo);
 *  - descartado: uma rodada o leu e não o escolheu;
 *  - aguardando: chegou depois da última rodada, entra na próxima;
 *  - fora: nenhuma rodada o leu e ele já ficou para trás (a rodada só olha o que chegou depois da anterior,
 *    até um limite de itens).
 * Rodada que falhou não conta: os itens dela voltam para a rodada seguinte.
 */
export const SITUACOES = ['escolhido', 'descartado', 'aguardando', 'fora'] as const;
export type Situacao = (typeof SITUACOES)[number];

export type FiltroRadar = { situacao?: Situacao; fonte?: string; tema?: string; rodada?: number; pagina?: number };

export type ItemRadar = {
  id: number; titulo: string; link: string | null; fonte: string; tema: string; recebidoEm: string;
  situacao: Situacao; rodada: { id: number; dia: string } | null; motivo: string | null; reconstruido: boolean;
  ideias: { id: number; titulo: string }[];
};

export type Radar = {
  total: number; contagens: Record<Situacao, number>;
  itens: ItemRadar[]; pagina: number; paginas: number; porPagina: number;
  fontes: string[]; temas: string[]; rodadas: { id: number; dia: string; estado: string; lidos: number }[];
};

export const POR_PAGINA = 100;

export async function lerRadar(sql: Sql, f: FiltroRadar = {}): Promise<Radar> {
  // Uma linha por item, já com a situação. Os filtros de fonte, tema e rodada valem também para as contagens;
  // o de situação só para a lista (as contagens são os atalhos para trocar de situação).
  const base = sql`
    WITH ult AS (SELECT max(criada_em) AS em FROM rodada WHERE estado <> 'falhou'),
    esc AS (
      SELECT DISTINCT ON ((t->>'id')::bigint) (t->>'id')::bigint AS item_id, r.id AS rodada_id, r.dia::text AS dia, t->>'motivo' AS motivo
      FROM rodada r CROSS JOIN LATERAL jsonb_array_elements(r.itens_triados) t
      WHERE r.estado <> 'falhou' ORDER BY 1, r.id DESC),
    lido AS (
      SELECT DISTINCT ON (ri.item_externo_id) ri.item_externo_id AS item_id, r.id AS rodada_id, r.dia::text AS dia, ri.reconstruido
      FROM rodada_item ri JOIN rodada r ON r.id = ri.rodada_id
      WHERE r.estado <> 'falhou' ORDER BY 1, r.id DESC),
    tudo AS (
      SELECT i.id, i.titulo, i.link, i.fonte, i.tema, i.recebido_em,
             CASE WHEN esc.item_id IS NOT NULL THEN 'escolhido' WHEN lido.item_id IS NOT NULL THEN 'descartado'
                  WHEN i.recebido_em > coalesce(ult.em, '-infinity'::timestamptz) THEN 'aguardando' ELSE 'fora' END AS situacao,
             coalesce(esc.rodada_id, lido.rodada_id) AS rodada_id, coalesce(esc.dia, lido.dia) AS rodada_dia,
             esc.motivo, coalesce(lido.reconstruido, false) AS reconstruido
      FROM item_externo i CROSS JOIN ult
      LEFT JOIN esc ON esc.item_id = i.id LEFT JOIN lido ON lido.item_id = i.id
      WHERE true
        ${f.fonte != null ? sql`AND i.fonte = ${f.fonte}` : sql``}
        ${f.tema != null ? sql`AND i.tema = ${f.tema}` : sql``}
        ${f.rodada != null ? sql`AND EXISTS (SELECT 1 FROM rodada_item x WHERE x.rodada_id = ${f.rodada} AND x.item_externo_id = i.id)` : sql``}
    )`;

  const contadas = await sql`${base} SELECT situacao, count(*)::int AS n FROM tudo GROUP BY situacao`;
  const contagens: Record<Situacao, number> = { escolhido: 0, descartado: 0, aguardando: 0, fora: 0 };
  for (const l of contadas) contagens[l.situacao as Situacao] = l.n;
  const total = Object.values(contagens).reduce((s, n) => s + n, 0);

  const naLista = f.situacao ? contagens[f.situacao] : total;
  const paginas = Math.max(1, Math.ceil(naLista / POR_PAGINA));
  const pagina = Math.min(Math.max(1, Math.trunc(f.pagina ?? 1) || 1), paginas);
  const linhas = await sql`${base}
    SELECT t.*, to_char(t.recebido_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS recebido_txt,
           coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'titulo', d.titulo) ORDER BY d.id)
                     FROM ideia_item ii JOIN ideia d ON d.id = ii.ideia_id WHERE ii.item_externo_id = t.id), '[]'::jsonb) AS ideias
    FROM tudo t
    ${f.situacao ? sql`WHERE t.situacao = ${f.situacao}` : sql``}
    ORDER BY t.recebido_em DESC, t.id DESC LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`;

  const fontes = (await sql`SELECT DISTINCT fonte FROM item_externo WHERE fonte <> '' ORDER BY fonte`).map((l) => l.fonte as string);
  const temas = (await sql`SELECT DISTINCT tema FROM item_externo WHERE tema <> '' ORDER BY tema`).map((l) => l.tema as string);
  const rodadas = (await sql`
    SELECT r.id, r.dia::text AS dia, r.estado, (SELECT count(*)::int FROM rodada_item x WHERE x.rodada_id = r.id) AS lidos
    FROM rodada r ORDER BY r.dia DESC LIMIT 60`).map((l) => ({ id: Number(l.id), dia: l.dia as string, estado: l.estado as string, lidos: l.lidos as number }));

  return {
    total, contagens, pagina, paginas, porPagina: POR_PAGINA, fontes, temas, rodadas,
    itens: linhas.map((l) => ({
      id: Number(l.id), titulo: l.titulo, link: l.link ?? null, fonte: l.fonte, tema: l.tema, recebidoEm: l.recebido_txt,
      situacao: l.situacao, rodada: l.rodada_id == null ? null : { id: Number(l.rodada_id), dia: l.rodada_dia },
      motivo: l.motivo ?? null, reconstruido: l.reconstruido,
      ideias: (l.ideias as { id: number; titulo: string }[]).map((d) => ({ id: Number(d.id), titulo: d.titulo })),
    })),
  };
}

/** Lê os filtros da query string. Valor estranho é ignorado, nunca vira erro. */
export function filtroDaConsulta(q: Record<string, string | undefined>): FiltroRadar {
  const f: FiltroRadar = {};
  if (SITUACOES.includes(q.situacao as Situacao)) f.situacao = q.situacao as Situacao;
  if (q.fonte) f.fonte = q.fonte.slice(0, 200);
  if (q.tema) f.tema = q.tema.slice(0, 200);
  const rodada = Number(q.rodada);
  if (q.rodada && Number.isSafeInteger(rodada) && rodada > 0) f.rodada = rodada;
  const pagina = Number(q.pagina);
  if (q.pagina && Number.isSafeInteger(pagina) && pagina > 0) f.pagina = pagina;
  return f;
}
