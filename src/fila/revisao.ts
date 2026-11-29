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

/** Eventos do histórico que entram na sala da revisão (os mais recentes). */
const MAX_EVENTOS_REVISAO = 10;

/** A ideia como o `descreverAcervo` espera, com os eventos mais recentes; null se foi apagada. */
export async function lerIdeiaRevisao(sql: Sql, id: number): Promise<IdeiaAberta | null> {
  const [i] = await sql`SELECT id, titulo, descricao, teste, estado, forca FROM ideia WHERE id = ${id}`;
  if (!i) return null;
  const eventos = await sql`
    SELECT tipo, motivo, autor, criada_em FROM (
      SELECT * FROM ideia_evento WHERE ideia_id = ${id} ORDER BY id DESC LIMIT ${MAX_EVENTOS_REVISAO}) e ORDER BY id`;
  return {
    id: Number(i.id), titulo: i.titulo, descricao: i.descricao, teste: i.teste, estado: i.estado, forca: i.forca,
    eventos: eventos.map((e) => ({ tipo: e.tipo, motivo: e.motivo, autor: e.autor, criadaEm: e.criada_em })),
  };
}

export const MOTIVO_REVISAO = {
  semRanking: 'fila vazia: sem ranking recente para rever',
  revistas: 'fila vazia: todas as ideias do ranking já foram revistas hoje',
} as const;

/** Por que não há revisão: sem ranking pronto recente, ou nada mais a rever no que existe. */
export function motivoSemRevisao(ranking: RankingParaRevisao | null, agora: Date): string {
  const gerado = ranking?.geradoEm ? new Date(ranking.geradoEm).getTime() : NaN;
  return Number.isFinite(gerado) && agora.getTime() - gerado <= MAX_HORAS_RANKING * 3_600_000 ? MOTIVO_REVISAO.revistas : MOTIVO_REVISAO.semRanking;
}

export const nomeCriterio = (chave: string) => CRITERIOS.find((c) => c.chave === chave)?.nome ?? chave;
/** Média com uma casa e vírgula, como a tela mostra; sem média, diz isso. */
export const formatarMedia = (m: number | null | undefined) => (m == null ? 'sem média' : String(m).replace('.', ','));
