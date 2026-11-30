// Revisão das ideias do acervo pela fila, quando não há proposta nova: na ordem do último ranking, atacando o
// critério mais fraco de cada ideia. A escolha é pura; a leitura do banco fica em `lerParaRevisao`.
import type { IdeiaAberta } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import { lerEstadoRanking } from '../ranking/ranking.js';
import { CRITERIOS, type ChaveCriterio, type NotasCriterio } from '../ranking/motor.js';
import { diaSaoPaulo } from '../rodada/rodada.js';

/** Ranking pronto mais velho que isto não serve: sem ranking recente não há revisão. */
export const MAX_HORAS_RANKING = 48;
/** O mesmo par (ideia, critério) só volta depois deste tanto de dias. */
export const DIAS_ENTRE_PARES = 7;

export type IdeiaRanqueada = { ideiaId: number; estado: string; criterios: NotasCriterio };
export type RankingParaRevisao = { geradoEm: string | Date | null; ideias: IdeiaRanqueada[] };
/** Uma revisão já criada (em qualquer estado): `dia` é o de São Paulo, `AAAA-MM-DD`. */
export type Revista = { ideiaId: number; foco: string; dia: string };
export type EscolhaRevisao = { ideiaId: number; foco: ChaveCriterio };

const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/**
 * A próxima revisão, ou null. Só ideia aberta com alguma nota; no máximo uma por ideia por dia; o foco é o critério de
 * menor média (empate: maior peso, depois a ordem de CRITERIOS), pulando o par revisto nos últimos 7 dias.
 */
export function escolherRevisao(ranking: RankingParaRevisao | null, jaRevistas: Revista[], hoje: Date): EscolhaRevisao | null {
  if (!ranking?.geradoEm) return null;
  const gerado = new Date(ranking.geradoEm).getTime();
  if (!Number.isFinite(gerado) || hoje.getTime() - gerado > MAX_HORAS_RANKING * 3_600_000) return null;
  const dia = diaSaoPaulo(hoje);
  for (const i of ranking.ideias) {
    if (i.estado === 'morta') continue;
    const minhas = jaRevistas.filter((r) => r.ideiaId === i.ideiaId);
    if (minhas.some((r) => r.dia === dia)) continue;
    const recentes = new Set(minhas.filter((r) => diasEntre(r.dia, dia) < DIAS_ENTRE_PARES).map((r) => r.foco));
    const candidatos = CRITERIOS.map((c, ordem) => ({ c, ordem, media: i.criterios?.[c.chave] }))
      .filter((x): x is typeof x & { media: number } => typeof x.media === 'number' && Number.isFinite(x.media))
      .sort((a, b) => a.media - b.media || b.c.peso - a.c.peso || a.ordem - b.ordem);
    const foco = candidatos.find((x) => !recentes.has(x.c.chave));
    if (foco) return { ideiaId: i.ideiaId, foco: foco.c.chave };
  }
  return null;
}

/** O último ranking pronto e as revisões dos últimos dias (o dia em São Paulo, calculado no banco). */
export async function lerParaRevisao(sql: Sql, agora: Date) {
  const r = await lerEstadoRanking(sql);
  const jaRevistas = (await sql`
    SELECT ideia_id, foco, to_char(criada_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') dia FROM fila_analise
    WHERE tipo = 'revisao' AND ideia_id IS NOT NULL AND foco IS NOT NULL
      AND criada_em > ${agora}::timestamptz - make_interval(days => ${DIAS_ENTRE_PARES + 1})`).map((l) => ({
    ideiaId: Number(l.ideia_id), foco: l.foco as string, dia: l.dia as string,
  }));
  const ranking = r.estado === 'pronto' ? r : null;
  const escolha = escolherRevisao(ranking, jaRevistas, agora);
  return { ranking: r, escolha, motivo: escolha ? null : motivoSemRevisao(ranking, agora) };
}

/** Parte do teto do dia que as revisões podem usar: o resto fica para as propostas novas da rodada. */
export const FRACAO_TETO_REVISAO = 0.5;
/** Sem a rodada de hoje terminada, as revisões esperam até esta hora de São Paulo (dia em que a rodada não vem). */
export const HORA_SEM_RODADA = '03:00';

/**
 * O que impede CRIAR revisão agora, além das regras gerais da fila (que valem antes): a rodada de hoje ainda não
 * terminou (e não passou das 03:00 de São Paulo), ou as revisões de hoje já gastaram a parte delas do teto.
 * Dia e hora de São Paulo calculados no banco.
 */
export async function barreiraRevisao(sql: Sql, agora: Date, tetoUsdDia: number): Promise<string | null> {
  if (!(await rodadaDeHojeLiberou(sql, agora))) return MOTIVO_REVISAO.rodada;
  const [l] = await sql`
    WITH sp AS (SELECT ${agora}::timestamptz AT TIME ZONE 'America/Sao_Paulo' t)
    SELECT (SELECT coalesce(sum(custo_usd), 0) FROM fila_analise, sp
        WHERE tipo = 'revisao' AND iniciada_em IS NOT NULL AND (iniciada_em AT TIME ZONE 'America/Sao_Paulo')::date = sp.t::date) gasto`;
  if (Number(l.gasto) >= tetoUsdDia * FRACAO_TETO_REVISAO) return MOTIVO_REVISAO.reserva;
  return null;
}

/**
 * O trabalho automático que espera a rodada do dia já pode começar: a rodada de hoje terminou (pronta, vazia ou falhou)
 * ou já passou das 03:00 de São Paulo (dia em que a rodada não vem). Dia e hora calculados no banco. Vale para as
 * revisões da fila e para a segunda triagem automática (src/triagem2/triagem2.ts).
 */
export async function rodadaDeHojeLiberou(sql: Sql, agora: Date): Promise<boolean> {
  const [l] = await sql`
    WITH sp AS (SELECT ${agora}::timestamptz AT TIME ZONE 'America/Sao_Paulo' t)
    SELECT
      EXISTS (SELECT 1 FROM rodada, sp WHERE dia = sp.t::date AND estado IN ('pronta', 'vazia', 'falhou')) rodada_feita,
      (SELECT sp.t::time >= ${HORA_SEM_RODADA}::time FROM sp) depois_da_hora`;
  return Boolean(l.rodada_feita || l.depois_da_hora);
}

/** Eventos do histórico que entram na sala da revisão, por autor (os mais recentes de cada um). */
const EVENTOS_REVISAO = { curador: 5, dono: 5, fila: 2 } as const;

/** A ideia como o `descreverAcervo` espera, com os eventos mais recentes de cada autor; null se foi apagada. */
export async function lerIdeiaRevisao(sql: Sql, id: number): Promise<IdeiaAberta | null> {
  const [i] = await sql`SELECT id, titulo, descricao, teste, estado, forca FROM ideia WHERE id = ${id}`;
  if (!i) return null;
  const eventos = await sql`
    SELECT tipo, motivo, autor, criada_em FROM (
      SELECT *, row_number() OVER (PARTITION BY autor ORDER BY id DESC) n FROM ideia_evento WHERE ideia_id = ${id}) e
    WHERE n <= CASE autor WHEN 'fila' THEN ${EVENTOS_REVISAO.fila}::int WHEN 'dono' THEN ${EVENTOS_REVISAO.dono}::int ELSE ${EVENTOS_REVISAO.curador}::int END
    ORDER BY id`;
  return {
    id: Number(i.id), titulo: i.titulo, descricao: i.descricao, teste: i.teste, estado: i.estado, forca: i.forca,
    eventos: eventos.map((e) => ({ tipo: e.tipo, motivo: e.motivo, autor: e.autor, criadaEm: e.criada_em })),
  };
}

export const MOTIVO_REVISAO = {
  semRanking: 'fila vazia: sem ranking recente para rever',
  revistas: 'fila vazia: todas as ideias do ranking já foram revistas hoje',
  reserva: 'fila vazia: as revisões de hoje já usaram a parte delas do teto',
  rodada: 'fila vazia: as revisões esperam a rodada de hoje',
} as const;

/** Por que não há revisão: sem ranking pronto recente, ou nada mais a rever no que existe. */
export function motivoSemRevisao(ranking: RankingParaRevisao | null, agora: Date): string {
  const gerado = ranking?.geradoEm ? new Date(ranking.geradoEm).getTime() : NaN;
  return Number.isFinite(gerado) && agora.getTime() - gerado <= MAX_HORAS_RANKING * 3_600_000 ? MOTIVO_REVISAO.revistas : MOTIVO_REVISAO.semRanking;
}

export const nomeCriterio = (chave: string) => CRITERIOS.find((c) => c.chave === chave)?.nome ?? chave;
/** Média com uma casa e vírgula, como a tela mostra; sem média, diz isso. */
export const formatarMedia = (m: number | null | undefined) => (m == null ? 'sem média' : String(m).replace('.', ','));
