import type { Sql } from './conexao.js';
import { diaSaoPaulo } from '../rodada/rodada.js';

/** Retrato recebido há mais que isso (minutos) é tratado como atrasado. */
export const ATRASO_MIN = 90;

export type FonteMonitor = {
  fonte: string; tema: string; ok: boolean; lidos: number; erro: string | null;
  lidaEm: string | null; itens24h: number; itensTotal: number;
};
export type ColetorMonitor = {
  origem: string; totalItens: number; itens24h: number; recebidoEm: string; atrasado: boolean;
  saudaveis: number; comFalha: number; temas: { tema: string; itens24h: number }[]; fontes: FonteMonitor[];
};
export type RodadaMonitor = {
  dia: string; estado: string; motivo: string | null; tentativas: number;
  fios: { titulo: string; estado: string; salaId: number | null }[];
};
export type Monitor = {
  agora: string; hoje: string; coletores: ColetorMonitor[];
  entrada: { total: number; ultimas24h: number; ultimoRecebidoEm: string | null };
  rodada: RodadaMonitor | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Cinco consultas, sem N+1: estados, todas as fontes, entrada, última rodada e os fios dela. */
export async function lerMonitor(sql: Sql, agora: Date = new Date()): Promise<Monitor> {
  const estados = await sql`SELECT origem, total_itens, itens_24h, recebido_em FROM coletor_estado ORDER BY origem`;
  const fontes = await sql`
    SELECT origem, fonte, tema, ok, lidos, erro, lida_em, itens_24h, itens_total FROM coletor_fonte
    ORDER BY ok, fonte`;
  const [ent] = await sql`
    SELECT count(*)::int AS total,
           (count(*) FILTER (WHERE recebido_em > ${agora}::timestamptz - interval '24 hours'))::int AS ultimas24h,
           max(recebido_em) AS ultimo FROM item_externo`;
  const [rod] = await sql`SELECT id, dia::text AS dia, estado, motivo, tentativas FROM rodada ORDER BY dia DESC LIMIT 1`;
  const fios = rod
    ? await sql`SELECT titulo, estado, sala_id FROM rodada_fio WHERE rodada_id = ${rod.id} ORDER BY votos DESC, chave`
    : [];

  const coletores = estados.map((e): ColetorMonitor => {
    const deste: FonteMonitor[] = fontes.filter((f) => f.origem === e.origem).map((f) => ({
      fonte: f.fonte, tema: f.tema, ok: f.ok, lidos: f.lidos, erro: f.erro, lidaEm: iso(f.lida_em),
      itens24h: f.itens_24h, itensTotal: f.itens_total,
    }));
    const porTema = new Map<string, number>();
    for (const f of deste) if (f.tema) porTema.set(f.tema, (porTema.get(f.tema) ?? 0) + f.itens24h);
    return {
      origem: e.origem, totalItens: e.total_itens, itens24h: e.itens_24h, recebidoEm: e.recebido_em.toISOString(),
      atrasado: agora.getTime() - e.recebido_em.getTime() > ATRASO_MIN * 60_000,
      saudaveis: deste.filter((f) => f.ok).length, comFalha: deste.filter((f) => !f.ok).length,
      temas: [...porTema].map(([tema, itens24h]) => ({ tema, itens24h })).sort((a, b) => b.itens24h - a.itens24h || a.tema.localeCompare(b.tema)),
      fontes: deste,
    };
  });

  return {
    agora: agora.toISOString(), hoje: diaSaoPaulo(agora), coletores,
    entrada: { total: ent.total, ultimas24h: ent.ultimas24h, ultimoRecebidoEm: iso(ent.ultimo) },
    rodada: rod
      ? {
          dia: rod.dia, estado: rod.estado, motivo: rod.motivo, tentativas: rod.tentativas,
          fios: fios.map((f) => ({ titulo: f.titulo, estado: f.estado, salaId: f.sala_id == null ? null : Number(f.sala_id) })),
        }
      : null,
  };
}
