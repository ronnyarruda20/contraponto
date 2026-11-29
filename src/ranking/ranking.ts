// Ranking do acervo: cada membro dá nota por critério a cada ideia aberta; a posição sai da média ponderada.
// Roda em segundo plano, um por vez, quando alguém pede (rodada pronta, fila que mudou o acervo ou o dono).
import { ideiasAbertas, lerAjustesRodada } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import { somarUso, USO_ZERO, type Pedido, type Resposta, type Uso } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { chamarJSON, ErroJSON } from '../deepseek/json.js';
import { escolherSufixo, novoSufixo } from '../motor/prompt.js';
import { membrosRodada } from '../rodada/rodada.js';
import { descreverAcervo } from '../rodada/texto.js';
import { classificar, CRITERIOS, lerRanking, montarRanking, type NotaRanking, type NotasCriterio } from './motor.js';

export type OrigemRanking = 'rodada' | 'fila' | 'manual';

/** Contrato de GET /api/ranking (as telas do Acervo e do Ao vivo consomem estes nomes). */
export type EstadoRanking = {
  estado: 'pronto' | 'vazio';
  geradoEm: string | null;
  origem: OrigemRanking | null;
  gerando: boolean;
  pendente: boolean;
  /** Duas falhas seguidas: não gera sozinho (pedido da fila não reabre) até um pedido da rodada ou do dono. */
  parado: boolean;
  /** A falha mais recente, só se for mais nova que o último ranking pronto. */
  ultimaFalha: { em: string; motivo: string } | null;
  /** O custo do último ranking pronto. */
  custoUsd: number | null;
  criterios: { chave: string; nome: string; peso: number }[];
  ideias: {
    posicao: number; variacao: number | null; ideiaId: number; titulo: string; estado: string; pontos: number | null;
    criterios: NotasCriterio; motivos: { membro: string; motivo: string }[];
  }[];
};

/** No prompt de cada membro entram no máximo estas ideias abertas, as de maior força. */
export const MAX_IDEIAS_RANKING = 40;
const MAX_TOKENS = 6000;
const EM_ANDAMENTO = ['triando', 'divergindo', 'debatendo', 'convergindo'];
const REINICIO = 'o app reiniciou';
const PRESO = 'o ranking parou sem conseguir gravar o resultado';
export const MOTIVO_RANKING = {
  nada: 'nada pendente',
  gerando: 'já há um ranking em andamento',
  rodada: 'rodada diária em andamento',
  fila: 'análise da fila em andamento',
  intervalo: 'esperando o intervalo da fila',
  parado: 'parado depois de 2 falhas seguidas: pedido da fila não reabre (só o da rodada ou o manual)',
  levado: 'outro processo levou o pedido',
  mudou: 'o pedido mudou para um da fila: avalio de novo na próxima volta',
} as const;

const num = (v: unknown) => (v == null ? null : Number(v));
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

/**
 * Grava o pedido para o próximo tick. Rodada e manual têm precedência sobre a fila: um pedido da fila não
 * rebaixa um da rodada (entre rodada e manual, vale o último).
 */
export async function pedirRanking(sql: Sql, origem: OrigemRanking): Promise<void> {
  await sql`
    INSERT INTO ajuste (chave, valor) VALUES ('ranking_pendente', ${origem})
    ON CONFLICT (chave) DO UPDATE SET valor =
      CASE WHEN EXCLUDED.valor = 'fila' AND ajuste.valor IN ('rodada', 'manual') THEN ajuste.valor ELSE EXCLUDED.valor END`;
}

/** O último ranking pronto, com a variação de posição desde o pronto anterior. */
export async function lerEstadoRanking(sql: Sql): Promise<EstadoRanking> {
  const [ult, ant] = await sql`SELECT id, origem, concluido_em, custo_usd FROM ranking WHERE estado = 'pronto' ORDER BY id DESC LIMIT 2`;
  const [l] = await sql`
    SELECT EXISTS (SELECT 1 FROM ranking WHERE estado = 'gerando') gerando,
           coalesce((SELECT valor FROM ajuste WHERE chave = 'ranking_pendente'), '') pendente`;
  const [falha] = await sql`
    SELECT coalesce(concluido_em, criado_em) em, coalesce(motivo, '') motivo FROM ranking
    WHERE estado = 'falhou' AND id > ${ult ? ult.id : 0} ORDER BY id DESC LIMIT 1`;
  const comum = {
    gerando: Boolean(l.gerando), pendente: l.pendente !== '',
    // Pedido da rodada ou do dono esperando reabre: aí não está parado.
    parado: l.pendente !== 'rodada' && l.pendente !== 'manual' && (await duasFalhasSeguidas(sql)),
    ultimaFalha: falha ? { em: iso(falha.em)!, motivo: falha.motivo as string } : null,
    custoUsd: ult ? num(ult.custo_usd) : null,
    criterios: CRITERIOS.map(({ chave, nome, peso }) => ({ chave, nome, peso })),
  };
  if (!ult) return { estado: 'vazio', geradoEm: null, origem: null, ...comum, ideias: [] };
  const linhas = await sql`
    SELECT ri.ideia_id, ri.posicao, ri.pontos, ri.criterios, ri.por_membro, i.titulo, i.estado
    FROM ranking_ideia ri JOIN ideia i ON i.id = ri.ideia_id
    WHERE ri.ranking_id = ${ult.id} ORDER BY ri.posicao`;
  const antes = new Map<number, number>(
    ant ? (await sql`SELECT ideia_id, posicao FROM ranking_ideia WHERE ranking_id = ${ant.id}`).map((r) => [Number(r.ideia_id), r.posicao as number]) : [],
  );
  return {
    estado: 'pronto', geradoEm: iso(ult.concluido_em), origem: ult.origem, ...comum,
    ideias: linhas.map((r) => {
      const anterior = antes.get(Number(r.ideia_id));
      return {
        posicao: r.posicao, variacao: anterior == null ? null : anterior - r.posicao, ideiaId: Number(r.ideia_id), titulo: r.titulo, estado: r.estado,
        pontos: num(r.pontos), criterios: r.criterios,
        motivos: (r.por_membro as { membro: string; motivo: string }[]).map((p) => ({ membro: p.membro, motivo: p.motivo })),
      };
    }),
  };
}

/** As primeiras do último ranking pronto, para o relatório da manhã; null se nunca houve. */
export async function topRanking(sql: Sql, n = 3): Promise<{ geradoEm: string; top: { posicao: number; titulo: string; pontos: number | null }[] } | null> {
  const [ult] = await sql`SELECT id, concluido_em FROM ranking WHERE estado = 'pronto' ORDER BY id DESC LIMIT 1`;
  if (!ult) return null;
  const top = await sql`
    SELECT ri.posicao, i.titulo, ri.pontos FROM ranking_ideia ri JOIN ideia i ON i.id = ri.ideia_id
    WHERE ri.ranking_id = ${ult.id} ORDER BY ri.posicao LIMIT ${n}`;
  return { geradoEm: iso(ult.concluido_em)!, top: top.map((t) => ({ posicao: t.posicao, titulo: t.titulo, pontos: num(t.pontos) })) };
}

/** Últimas conclusões (pronto ou falhou), sem contar as de reinício, que têm regra própria no `recuperar`. */
function ultimasConclusoes(tx: Sql, n: number, antesDe: number | null = null) {
  return tx`
    SELECT estado FROM ranking
    WHERE estado IN ('pronto', 'falhou') AND motivo IS DISTINCT FROM ${REINICIO} ${antesDe == null ? tx`` : tx`AND id < ${antesDe}`}
    ORDER BY id DESC LIMIT ${n}`;
}

/** As duas últimas conclusões (fora as de reinício) falharam: a proteção de gasto está valendo. */
async function duasFalhasSeguidas(tx: Sql): Promise<boolean> {
  const ultimas = await ultimasConclusoes(tx, 2);
  return ultimas.length === 2 && ultimas.every((u) => u.estado === 'falhou');
}

type Reivindicado = { id: number; origem: OrigemRanking };

export function criarRanking(dep: {
  sql: Sql;
  cliente: { chamar(p: Pedido): Promise<Resposta> };
  modelos: { rapido: string };
  agora?: () => Date;
  /** Pedido da fila espera este tanto (minutos) desde o último ranking pronto. */
  intervaloMinFila?: number;
  /** Sorteio do sufixo dos marcadores (para os testes). */
  sortearSufixo?: () => string;
}) {
  const { sql, cliente, modelos } = dep;
  const agora = dep.agora ?? (() => new Date());
  const intervaloMinFila = dep.intervaloMinFila ?? 60;
  const sortear = dep.sortearSufixo ?? novoSufixo;
  let trabalho: Promise<void> | null = null;
  let decidindo = false;
  /** Último ranking que esta instância reivindicou: se ficar "gerando" sem trabalho em memória, está preso. */
  let ultimoMeu: number | null = null;

  const custo = async (uso: Uso) => custoUsd(uso, await repo.precoVigente(sql, modelos.rapido), fatorHorario(agora()));

  /** O que impede gerar agora, na ordem do contrato; senão, a origem do pedido. */
  async function avaliar(): Promise<{ motivo: string } | { origem: OrigemRanking }> {
    const [l] = await sql`
      SELECT
        coalesce((SELECT valor FROM ajuste WHERE chave = 'ranking_pendente'), '') pendente,
        (SELECT count(*)::int FROM ranking WHERE estado = 'gerando') gerando,
        (SELECT count(*)::int FROM rodada WHERE estado IN ${sql(EM_ANDAMENTO)}) rodadas,
        (SELECT count(*)::int FROM fila_analise WHERE estado = 'analisando') analisando,
        (SELECT max(concluido_em) FROM ranking WHERE estado = 'pronto') ultimo_pronto`;
    if (!l.pendente) return { motivo: MOTIVO_RANKING.nada };
    if (l.gerando > 0) return { motivo: MOTIVO_RANKING.gerando };
    if (l.rodadas > 0) return { motivo: MOTIVO_RANKING.rodada };
    if (l.analisando > 0) return { motivo: MOTIVO_RANKING.fila };
    const origem = l.pendente as OrigemRanking;
    if (origem === 'fila') {
      // Proteção de gasto: duas falhas seguidas só reabrem por pedido da rodada ou do dono, nunca pelo automático da fila.
      if (await duasFalhasSeguidas(sql)) return { motivo: MOTIVO_RANKING.parado };
      if (l.ultimo_pronto && agora().getTime() < new Date(l.ultimo_pronto).getTime() + intervaloMinFila * 60_000) return { motivo: MOTIVO_RANKING.intervalo };
    }
    return { origem };
  }

  async function gerar(r: Reivindicado, gasto: { uso: Uso }) {
    const ideias = await ideiasAbertas(sql, MAX_IDEIAS_RANKING);
    if (!ideias.length) return concluir(r, [], 0);
    const { contextoDono } = await lerAjustesRodada(sql);
    const sufixo = escolherSufixo([descreverAcervo(ideias), contextoDono], sortear(), sortear);
    const ids = new Set(ideias.map((i) => i.id));
    const membros = membrosRodada(modelos.rapido);
    // allSettled: se um membro cair com erro da API, o gasto dos outros, que ainda estavam no ar, é somado antes de decidir.
    const resultados = await Promise.allSettled(
      membros.map(async (m): Promise<{ membro: string; notas: NotaRanking[] } | null> => {
        try {
          const x = await chamarJSON(
            cliente,
            { modelo: m.modelo, raciocinio: false, temperatura: m.temperatura, maxTokens: MAX_TOKENS, mensagens: montarRanking(m, ideias, contextoDono, sufixo) },
            (d) => lerRanking(d, ids),
          );
          gasto.uso = somarUso(gasto.uso, x.uso);
          return { membro: m.nome, notas: x.valor };
        } catch (e) {
          if (!(e instanceof ErroJSON)) throw e;
          gasto.uso = somarUso(gasto.uso, e.uso);
          return null;
        }
      }),
    );
    const legiveis = resultados.flatMap((x) => (x.status === 'fulfilled' && x.value ? [x.value] : []));
    if (!legiveis.length) {
      const caidas = resultados.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
      if (caidas.length === resultados.length) throw new Error(`erro da IA em todos os membros: ${String((caidas[0].reason as Error)?.message ?? caidas[0].reason)}`);
      throw new Error('nenhum membro devolveu notas no formato');
    }
    await concluir(r, classificar(ideias, legiveis), await custo(gasto.uso));
  }

  /** As linhas e a marca "pronto" (com o custo) valem juntas. */
  async function concluir(r: Reivindicado, lista: ReturnType<typeof classificar>, custoUsd: number | null) {
    await sql.begin(async (tx) => {
      for (const l of lista) {
        await tx`
          INSERT INTO ranking_ideia (ranking_id, ideia_id, posicao, pontos, criterios, por_membro)
          VALUES (${r.id}, ${l.ideiaId}, ${l.posicao}, ${l.pontos}, ${tx.json(l.criterios)}, ${tx.json(l.porMembro as never)})`;
      }
      const feito = await tx`UPDATE ranking SET estado = 'pronto', custo_usd = ${custoUsd}, concluido_em = ${agora()} WHERE id = ${r.id} AND estado = 'gerando' RETURNING id`;
      if (!feito.length) throw new Error('o ranking deixou de estar gerando antes de gravar');
    });
  }

  /**
   * Falha: o pedido volta (mesma origem, sem rebaixar outro) para uma nova tentativa, a não ser que a conclusão
   * anterior também tenha falhado. Assim duas falhas seguidas nunca geram uma terceira sozinhas.
   */
  async function marcarFalhou(r: Reivindicado, motivo: string, custoUsd: number | null) {
    await sql.begin(async (tx) => {
      const [f] = await tx`
        UPDATE ranking SET estado = 'falhou', motivo = ${motivo}, custo_usd = ${custoUsd}, concluido_em = ${agora()}
        WHERE id = ${r.id} AND estado = 'gerando' RETURNING id`;
      if (!f) return;
      const [anterior] = await ultimasConclusoes(tx as unknown as Sql, 1, r.id);
      if (anterior?.estado === 'falhou') {
        // Só aqui, quando entra em "parado": o tick que depois responde "parado" não registra nada.
        console.error(`ranking do acervo parado depois de 2 falhas seguidas: pedido da fila não reabre, só o da rodada ou o manual (última: ${motivo})`);
        return;
      }
      await pedirRanking(tx as unknown as Sql, r.origem);
    });
  }

  function disparar(r: Reivindicado) {
    const gasto = { uso: { ...USO_ZERO } };
    const p = gerar(r, gasto)
      .catch(async (e) => {
        const motivo = String((e as Error)?.message ?? e).slice(0, 500);
        await marcarFalhou(r, motivo, await custo(gasto.uso).catch(() => null));
      })
      // Último recurso: se até gravar a falha der erro, o ranking fica "gerando" (nada novo começa, então não gasta)
      // até o próximo tick desta instância ou a próxima subida; a tarefa de fundo nunca rejeita solta.
      .catch((e) => console.error(`Ranking ${r.id}: não consegui gravar a falha:`, e))
      .finally(() => {
        if (trabalho === p) trabalho = null;
      });
    trabalho = p;
    ultimoMeu = r.id;
  }

  /** Nunca rejeita: devolve 'iniciou' ou o motivo de não ter começado. */
  async function tick(): Promise<string> {
    if (decidindo || trabalho) return MOTIVO_RANKING.gerando;
    decidindo = true;
    try {
      // Ranking desta instância que ficou "gerando" sem trabalho (nem a falha conseguiu ser gravada): encerra, sem nova tentativa.
      // Só esquece o id depois que o UPDATE deu certo: se ele falhar, o próximo tick tenta de novo.
      if (ultimoMeu != null) {
        await sql`UPDATE ranking SET estado = 'falhou', motivo = ${PRESO}, concluido_em = ${agora()} WHERE id = ${ultimoMeu} AND estado = 'gerando'`;
        ultimoMeu = null;
      }
      const a = await avaliar();
      if ('motivo' in a) return a.motivo;
      // Reivindica numa transação: o pedido travado, o ranking em "gerando" e o pedido limpo. O índice único segura o segundo.
      const r = await sql.begin(async (tx): Promise<Reivindicado | { motivo: string }> => {
        const [p] = await tx`SELECT valor FROM ajuste WHERE chave = 'ranking_pendente' FOR UPDATE`;
        const atual = (p?.valor ?? '') as OrigemRanking | '';
        // Outro processo levou o pedido, ou chegou um da fila no lugar: a próxima volta avalia de novo.
        if (!atual) return { motivo: MOTIVO_RANKING.levado };
        if (atual !== a.origem && atual === 'fila') return { motivo: MOTIVO_RANKING.mudou };
        // A espera pelo pedido travado pode ter deixado uma rodada ou uma análise começar: confere de novo.
        const [o] = await tx`
          SELECT (SELECT count(*)::int FROM rodada WHERE estado IN ${tx(EM_ANDAMENTO)}) rodadas,
                 (SELECT count(*)::int FROM fila_analise WHERE estado = 'analisando') analisando`;
        if (o.rodadas > 0) return { motivo: MOTIVO_RANKING.rodada };
        if (o.analisando > 0) return { motivo: MOTIVO_RANKING.fila };
        const [l] = await tx`INSERT INTO ranking (origem, estado, criado_em) VALUES (${atual}, 'gerando', ${agora()}) RETURNING id`;
        await tx`UPDATE ajuste SET valor = '' WHERE chave = 'ranking_pendente'`;
        return { id: Number(l.id), origem: atual };
      });
      if ('motivo' in r) return r.motivo;
      disparar(r);
      return 'iniciou';
    } catch (e) {
      if ((e as { code?: string })?.code === '23505') return MOTIVO_RANKING.gerando;
      return `erro ao decidir: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    } finally {
      decidindo = false;
    }
  }

  return {
    tick,
    pedir: (origem: OrigemRanking) => pedirRanking(sql, origem),

    /** Na subida: o que ficou gerando falha, e o pedido volta uma vez (não volta se o anterior também caiu por reinício). */
    async recuperar(): Promise<number> {
      return sql.begin(async (tx) => {
        const presos = await tx`
          UPDATE ranking SET estado = 'falhou', motivo = ${REINICIO}, concluido_em = ${agora()} WHERE estado = 'gerando' RETURNING id, origem`;
        for (const p of presos) {
          const [anterior] = await tx`SELECT estado, motivo FROM ranking WHERE id < ${p.id} ORDER BY id DESC LIMIT 1`;
          if (anterior?.estado === 'falhou' && anterior.motivo === REINICIO) continue;
          await pedirRanking(tx as unknown as Sql, p.origem);
        }
        return presos.length;
      }) as Promise<number>;
    },

    ultimo: () => lerEstadoRanking(sql),

    /** Espera o ranking em andamento (para os testes). */
    async aguardar() {
      await trabalho;
    },
  };
}

export type Ranking = ReturnType<typeof criarRanking>;
