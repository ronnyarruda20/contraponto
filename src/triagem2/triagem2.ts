// Segunda triagem: as ideias com mais de 50 pontos no último ranking passam por 20 perfis, cada um em separado.
// Serviço de fundo como o ranking (src/ranking/ranking.ts): um por vez, reivindicação atômica, proteção de duas falhas.
// O resultado fica ao lado do ranking: não muda pontos, força nem estado da ideia, não vira evento e não entra em prompt.
import { lerAjustesRodada } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import { somarUso, USO_ZERO, type Pedido, type Resposta, type Uso } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { chamarJSON, ErroJSON } from '../deepseek/json.js';
import { gastoHojeUsd } from '../fila/fila.js';
import { lerIdeiaRevisao, MAX_HORAS_RANKING, rodadaDeHojeLiberou } from '../fila/revisao.js';
import { escolherSufixo, novoSufixo } from '../motor/prompt.js';
import { descreverAcervo } from '../rodada/texto.js';
import { lerAjustesFila, lerAjustesTriagem2 } from '../web/ajustes.js';
import { CORTE_PONTOS, lerAvaliacao, MIN_RESPOSTAS, montarAvaliacao, resumir, type Avaliacao, type Voto } from './motor.js';
import { GRUPOS, PERFIS, type Perfil } from './perfis.js';

export type OrigemTriagem2 = 'ranking' | 'manual';
type Contagens = { avancam: number | null; ressalvas: number | null; barram: number | null; semResposta: number | null };

/** Contrato de GET /api/triagem2 (a tela do Acervo consome estes nomes). */
export type EstadoTriagem2 = {
  ligada: boolean; corte: number; gerando: boolean;
  /** O id da ideia pedida à mão, esperando o próximo tick. */
  pedidoManual: number | null;
  /** Duas falhas seguidas: não tria sozinha até um pedido manual (ou "Recomeçar" em Ajustes). */
  parado: boolean;
  /** A falha mais recente, só se for mais nova que a última pronta. */
  ultimaFalha: { em: string; motivo: string } | null;
  /** Há pedido manual, ou a automática está ligada, e algo impede começar: o motivo curto para a tela. */
  motivoEspera: string | null;
  perfis: Perfil[];
  grupos: { chave: string; nome: string }[];
  ideias: {
    ideiaId: number; titulo: string; estadoIdeia: string; posicao: number | null; pontos: number | null;
    triagem: ({
      id: number; estado: 'gerando' | 'pronta' | 'falhou'; resultado: 'passou' | 'barrada' | null; feitaEm: string; origem: OrigemTriagem2;
      custoUsd: number | null; media: number | null; porGrupo: ({ grupo: string } & Contagens)[]; votos: Voto[]; motivo?: string;
    } & Contagens) | null;
  }[];
};

/** No máximo este tanto de triagens automáticas por dia. */
export const MAX_AUTOMATICAS_DIA = 10;
/** No máximo este tanto de triagens pedidas à mão por dia (criadas hoje, em qualquer estado). */
export const MAX_MANUAIS_DIA = 20;
/** Parte do teto do dia que as triagens (automáticas e manuais somadas) podem gastar, além do teto geral. */
export const FRACAO_TETO_TRIAGEM = 0.25;
/** A ideia com triagem pronta nestes últimos dias não volta sozinha. */
export const DIAS_ENTRE_TRIAGENS = 7;
const MAX_TOKENS = 600;
const TEMPERATURA = 0.7;
const EM_ANDAMENTO = ['triando', 'divergindo', 'debatendo', 'convergindo'];
const REINICIO = 'o app reiniciou';
const PRESO = 'a triagem parou sem conseguir gravar o resultado';
export const MOTIVO_TRIAGEM2 = {
  desligada: 'segunda triagem desligada',
  gerando: 'já há uma triagem em andamento',
  rodada: 'rodada diária em andamento',
  fila: 'análise da fila em andamento',
  ranking: 'ranking sendo gerado',
  parado: 'parado depois de 2 falhas seguidas: só um pedido manual reabre',
  teto: 'teto do dia atingido',
  parteTeto: 'parte da triagem no teto do dia já usada',
  limiteManual: `limite de ${MAX_MANUAIS_DIA} avaliações manuais por dia`,
  esperaRodada: 'as avaliações automáticas esperam a rodada de hoje',
  limite: `já foram ${MAX_AUTOMATICAS_DIA} triagens automáticas hoje`,
  nada: 'nada a triar',
  levado: 'outro processo levou o pedido',
  descartado: 'o pedido manual era de uma ideia que não está aberta: descartado',
  ocupado: 'já há um pedido de avaliação esperando a vez',
} as const;
const semPreco = (m: string) => `sem preço cadastrado para ${m}: o teto não tem como ser conferido`;
/** O motivo do tick, curto para a tela; null quando nada espera (desligada, nada a triar) ou já está rodando. */
const ESPERA: Record<string, string> = {
  [MOTIVO_TRIAGEM2.rodada]: MOTIVO_TRIAGEM2.rodada,
  [MOTIVO_TRIAGEM2.fila]: MOTIVO_TRIAGEM2.fila,
  [MOTIVO_TRIAGEM2.ranking]: MOTIVO_TRIAGEM2.ranking,
  [MOTIVO_TRIAGEM2.parado]: 'parada depois de 2 falhas seguidas',
  [MOTIVO_TRIAGEM2.teto]: MOTIVO_TRIAGEM2.teto,
  [MOTIVO_TRIAGEM2.parteTeto]: MOTIVO_TRIAGEM2.parteTeto,
  [MOTIVO_TRIAGEM2.limiteManual]: MOTIVO_TRIAGEM2.limiteManual,
  [MOTIVO_TRIAGEM2.esperaRodada]: MOTIVO_TRIAGEM2.esperaRodada,
  [MOTIVO_TRIAGEM2.limite]: `limite de ${MAX_AUTOMATICAS_DIA} avaliações automáticas por dia`,
};
const textoEspera = (motivo: string, rapido: string) => (motivo === semPreco(rapido) ? `sem preço cadastrado para ${rapido}` : ESPERA[motivo] ?? null);

const num = (v: unknown) => (v == null ? null : Number(v));
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
/** O pedido manual gravado: o id da ideia, ou null. */
const idPedido = (v: unknown) => (typeof v === 'string' && /^\d{1,15}$/.test(v) && Number(v) > 0 ? Number(v) : null);
/** "Hoje" de uma coluna, no dia de São Paulo, comparado no banco. */
const deHoje = (tx: Sql, coluna: string, quando: Date) =>
  tx`(${tx(coluna)} AT TIME ZONE 'America/Sao_Paulo')::date = (${quando}::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date`;

export type ResultadoPedido = 'aceito' | 'inexistente' | 'ocupado';

/**
 * Grava o pedido manual (vale com o ajuste desligado e abaixo do corte). Idempotente: o mesmo pedido de novo, ou o de
 * uma ideia que já está gerando, é aceito sem gravar nada. Um pedido esperando não é trocado por outro ('ocupado'):
 * repetir o POST em laço não enfileira triagem atrás de triagem.
 */
export async function pedirTriagem2(sql: Sql, ideiaId: number): Promise<ResultadoPedido> {
  return sql.begin(async (tx) => {
    const [p] = await tx`SELECT valor FROM ajuste WHERE chave = 'triagem2_pedido' FOR UPDATE`;
    const [i] = await tx`SELECT 1 FROM ideia WHERE id = ${ideiaId} AND estado <> 'morta'`;
    if (!i) return 'inexistente';
    const atual = idPedido(p?.valor);
    if (atual === ideiaId) return 'aceito';
    const [g] = await tx`SELECT 1 FROM triagem2 WHERE ideia_id = ${ideiaId} AND estado = 'gerando'`;
    if (g) return 'aceito';
    if (atual != null) return 'ocupado';
    await tx`INSERT INTO ajuste (chave, valor) VALUES ('triagem2_pedido', ${String(ideiaId)}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    return 'aceito';
  }) as Promise<ResultadoPedido>;
}

/** Últimas conclusões (pronta ou falhou), sem as de reinício, depois da última vez que o dono mandou recomeçar. */
function ultimasConclusoes(tx: Sql, n: number, antesDe: number | null = null) {
  return tx`
    SELECT estado FROM triagem2
    WHERE estado IN ('pronta', 'falhou') AND motivo IS DISTINCT FROM ${REINICIO}
      AND id > coalesce((SELECT valor::bigint FROM ajuste WHERE chave = 'triagem2_zerada_id' AND valor ~ '^[0-9]{1,18}$'), 0)
      ${antesDe == null ? tx`` : tx`AND id < ${antesDe}`}
    ORDER BY id DESC LIMIT ${n}`;
}

async function duasFalhasSeguidas(tx: Sql): Promise<boolean> {
  const ultimas = await ultimasConclusoes(tx, 2);
  return ultimas.length === 2 && ultimas.every((u) => u.estado === 'falhou');
}

/** Parado (duas falhas seguidas e nenhum pedido manual esperando, que reabriria) e o motivo da última falha. */
export async function lerParadaTriagem2(sql: Sql): Promise<{ parado: boolean; motivo: string }> {
  const [p] = await sql`SELECT valor FROM ajuste WHERE chave = 'triagem2_pedido'`;
  const parado = idPedido(p?.valor) == null && (await duasFalhasSeguidas(sql));
  if (!parado) return { parado, motivo: '' };
  const [f] = await sql`SELECT coalesce(motivo, '') motivo FROM triagem2 WHERE estado = 'falhou' ORDER BY id DESC LIMIT 1`;
  return { parado, motivo: (f?.motivo ?? '') as string };
}

type Escolha = { ideiaId: number; origem: OrigemTriagem2; rankingId: number | null; pontos: number | null };

/**
 * O que impede triar agora, na ordem do contrato; senão, o que triar. O tick roda fora e de novo dentro da
 * reivindicação (com o pedido travado): tudo que outra instância pode ter mudado no meio é conferido outra vez.
 */
async function avaliarTriagem2(tx: Sql, quando: Date, rapido: string): Promise<{ motivo: string } | Escolha> {
  const { ligada } = await lerAjustesTriagem2(tx);
  const [l] = await tx`
    SELECT
      coalesce((SELECT valor FROM ajuste WHERE chave = 'triagem2_pedido'), '') pedido,
      (SELECT count(*)::int FROM triagem2 WHERE estado = 'gerando') gerando,
      (SELECT count(*)::int FROM rodada WHERE estado IN ${tx(EM_ANDAMENTO)}) rodadas,
      (SELECT count(*)::int FROM fila_analise WHERE estado = 'analisando') analisando,
      (SELECT count(*)::int FROM ranking WHERE estado = 'gerando') ranking,
      (SELECT coalesce(sum(custo_usd), 0) FROM triagem2 WHERE ${deHoje(tx, 'criada_em', quando)}) gasto_triagens,
      (SELECT count(*)::int FROM triagem2 WHERE origem = 'manual' AND ${deHoje(tx, 'criada_em', quando)}) manuais_hoje,
      (SELECT count(*)::int FROM triagem2 WHERE origem = 'ranking' AND ${deHoje(tx, 'criada_em', quando)}) automaticas_hoje`;
  const pedida = idPedido(l.pedido);
  if (pedida == null && !ligada) return { motivo: MOTIVO_TRIAGEM2.desligada };
  if (l.gerando > 0) return { motivo: MOTIVO_TRIAGEM2.gerando };
  if (l.rodadas > 0) return { motivo: MOTIVO_TRIAGEM2.rodada };
  if (l.analisando > 0) return { motivo: MOTIVO_TRIAGEM2.fila };
  if (l.ranking > 0) return { motivo: MOTIVO_TRIAGEM2.ranking };
  // Proteção de gasto: duas falhas seguidas só reabrem por pedido do dono.
  if (pedida == null && (await duasFalhasSeguidas(tx))) return { motivo: MOTIVO_TRIAGEM2.parado };
  // O teto do dia e a parte dele que é da triagem valem também para o pedido do dono.
  const teto = (await lerAjustesFila(tx)).tetoUsdDia;
  if ((await gastoHojeUsd(tx, quando)) >= teto) return { motivo: MOTIVO_TRIAGEM2.teto };
  if (Number(l.gasto_triagens) >= teto * FRACAO_TETO_TRIAGEM) return { motivo: MOTIVO_TRIAGEM2.parteTeto };
  // Sem preço o gasto não é medido e o teto não teria como parar a triagem: não começa.
  if (!(await repo.precoVigente(tx, rapido))) return { motivo: semPreco(rapido) };

  if (pedida != null) {
    // Um pedido barrado pelo limite fica esperando (e segura a automática, que gastaria no lugar dele).
    if (l.manuais_hoje >= MAX_MANUAIS_DIA) return { motivo: MOTIVO_TRIAGEM2.limiteManual };
    // Os pontos do último ranking pronto, se a ideia está nele.
    const [r] = await tx`
      SELECT r.id, ri.pontos FROM (SELECT id FROM ranking WHERE estado = 'pronto' ORDER BY id DESC LIMIT 1) r
      JOIN ranking_ideia ri ON ri.ranking_id = r.id AND ri.ideia_id = ${pedida}`;
    return { ideiaId: pedida, origem: 'manual', rankingId: r ? Number(r.id) : null, pontos: r ? num(r.pontos) : null };
  }
  // A automática espera a rodada do dia, como as revisões da fila (o pedido do dono não espera).
  if (!(await rodadaDeHojeLiberou(tx, quando))) return { motivo: MOTIVO_TRIAGEM2.esperaRodada };
  if (l.automaticas_hoje >= MAX_AUTOMATICAS_DIA) return { motivo: MOTIVO_TRIAGEM2.limite };
  // Dia e horas comparados no banco, no fuso de São Paulo.
  const [e] = await tx`
    SELECT r.id ranking_id, ri.ideia_id, ri.pontos
    FROM (SELECT id, concluido_em FROM ranking WHERE estado = 'pronto' ORDER BY id DESC LIMIT 1) r
    JOIN ranking_ideia ri ON ri.ranking_id = r.id
    JOIN ideia i ON i.id = ri.ideia_id
    WHERE r.concluido_em > ${quando}::timestamptz - make_interval(hours => ${MAX_HORAS_RANKING})
      AND ri.pontos > ${CORTE_PONTOS} AND i.estado <> 'morta'
      AND NOT EXISTS (
        SELECT 1 FROM triagem2 t WHERE t.ideia_id = ri.ideia_id AND t.estado = 'pronta'
          AND t.criada_em > ${quando}::timestamptz - make_interval(days => ${DIAS_ENTRE_TRIAGENS}))
      AND NOT EXISTS (SELECT 1 FROM triagem2 t WHERE t.ideia_id = ri.ideia_id AND ${deHoje(tx, 't.criada_em', quando)})
    ORDER BY ri.posicao LIMIT 1`;
  if (!e) return { motivo: MOTIVO_TRIAGEM2.nada };
  return { ideiaId: Number(e.ideia_id), origem: 'ranking', rankingId: Number(e.ranking_id), pontos: num(e.pontos) };
}

const CONTAGEM_NULA: Contagens = { avancam: null, ressalvas: null, barram: null, semResposta: null };

/** `rapido` é o modelo das chamadas (para conferir o preço no `motivoEspera`). */
export async function lerEstadoTriagem2(sql: Sql, op: { rapido: string; agora?: Date }): Promise<EstadoTriagem2> {
  const quando = op.agora ?? new Date();
  const { ligada } = await lerAjustesTriagem2(sql);
  const [l] = await sql`
    SELECT EXISTS (SELECT 1 FROM triagem2 WHERE estado = 'gerando') gerando,
           (SELECT valor FROM ajuste WHERE chave = 'triagem2_pedido') pedido,
           (SELECT max(id) FROM triagem2 WHERE estado = 'pronta') ultima_pronta`;
  const pedido = idPedido(l.pedido);
  const [falha] = await sql`
    SELECT coalesce(concluida_em, criada_em) em, coalesce(motivo, '') motivo FROM triagem2
    WHERE estado = 'falhou' AND id > ${l.ultima_pronta ?? 0} ORDER BY id DESC LIMIT 1`;
  const [ult] = await sql`SELECT id FROM ranking WHERE estado = 'pronto' ORDER BY id DESC LIMIT 1`;
  const doRanking = ult
    ? await sql`
        SELECT ri.ideia_id, ri.posicao, ri.pontos, i.titulo, i.estado FROM ranking_ideia ri JOIN ideia i ON i.id = ri.ideia_id
        WHERE ri.ranking_id = ${ult.id} ORDER BY ri.posicao`
    : [];
  // A triagem mais recente de cada ideia.
  const ultimas = await sql`
    SELECT DISTINCT ON (t.ideia_id) t.*, i.titulo, i.estado estado_ideia FROM triagem2 t JOIN ideia i ON i.id = t.ideia_id
    ORDER BY t.ideia_id, t.id DESC`;
  const porIdeia = new Map(ultimas.map((t) => [Number(t.ideia_id), t]));
  const prontas = ultimas.filter((t) => t.estado === 'pronta').map((t) => t.id);
  const votos = prontas.length ? await sql`SELECT * FROM triagem2_voto WHERE triagem_id IN ${sql(prontas)}` : [];
  const ordem = new Map(PERFIS.map((p, i) => [p.chave, i]));

  const triagem = (t: (typeof ultimas)[number] | undefined): EstadoTriagem2['ideias'][number]['triagem'] => {
    if (!t) return null;
    const base = {
      id: Number(t.id), estado: t.estado, resultado: t.resultado ?? null, feitaEm: iso(t.concluida_em ?? t.criada_em)!, origem: t.origem, custoUsd: num(t.custo_usd),
    };
    if (t.estado !== 'pronta') {
      return { ...base, media: null, ...CONTAGEM_NULA, porGrupo: [], votos: [], ...(t.estado === 'falhou' ? { motivo: (t.motivo ?? '') as string } : {}) };
    }
    const meus: Voto[] = votos
      .filter((v) => v.triagem_id === t.id)
      .map((v) => ({ perfil: v.perfil, grupo: v.grupo, veredito: v.veredito ?? null, nota: v.nota ?? null, objecao: v.objecao ?? null, mudaria: v.mudaria ?? null }))
      .sort((a, b) => (ordem.get(a.perfil) ?? 99) - (ordem.get(b.perfil) ?? 99));
    const r = resumir(meus);
    return {
      ...base, media: r.media, avancam: r.avancam, ressalvas: r.ressalvas, barram: r.barram, semResposta: r.semResposta, porGrupo: r.porGrupo, votos: meus,
    };
  };

  const acima = doRanking.filter((r) => r.pontos != null && Number(r.pontos) > CORTE_PONTOS);
  const noRanking = new Map(doRanking.map((r) => [Number(r.ideia_id), r]));
  const vistas = new Set(acima.map((r) => Number(r.ideia_id)));
  // As de fora do corte que têm triagem: depois, da triagem mais recente para a mais antiga.
  const fora = ultimas.filter((t) => !vistas.has(Number(t.ideia_id))).sort((a, b) => Number(b.id) - Number(a.id));
  for (const t of fora) vistas.add(Number(t.ideia_id));
  // A ideia do pedido manual, mesmo fora do corte e nunca triada: a tela precisa de onde mostrar "pedido feito".
  const [pedida] = pedido != null && !vistas.has(pedido) ? await sql`SELECT id, titulo, estado FROM ideia WHERE id = ${pedido}` : [];
  const linhaFora = (id: number, titulo: string, estadoIdeia: string, t: (typeof ultimas)[number] | undefined) => {
    const r = noRanking.get(id);
    return { ideiaId: id, titulo, estadoIdeia, posicao: r ? r.posicao : null, pontos: r ? num(r.pontos) : null, triagem: triagem(t) };
  };
  const a = await avaliarTriagem2(sql, quando, op.rapido);
  return {
    ligada, corte: CORTE_PONTOS, gerando: Boolean(l.gerando), pedidoManual: pedido,
    parado: pedido == null && (await duasFalhasSeguidas(sql)),
    ultimaFalha: falha ? { em: iso(falha.em)!, motivo: falha.motivo as string } : null,
    motivoEspera: 'motivo' in a ? textoEspera(a.motivo, op.rapido) : null,
    perfis: PERFIS.map((p) => ({ ...p })),
    grupos: GRUPOS.map((g) => ({ ...g })),
    ideias: [
      ...acima.map((r) => ({
        ideiaId: Number(r.ideia_id), titulo: r.titulo, estadoIdeia: r.estado, posicao: r.posicao, pontos: num(r.pontos), triagem: triagem(porIdeia.get(Number(r.ideia_id))),
      })),
      ...(pedida ? [linhaFora(Number(pedida.id), pedida.titulo, pedida.estado, undefined)] : []),
      ...fora.map((t) => linhaFora(Number(t.ideia_id), t.titulo, t.estado_ideia, t)),
    ],
  };
}

type Reivindicada = { id: number; ideiaId: number; origem: OrigemTriagem2 };

export function criarTriagem2(dep: {
  sql: Sql;
  cliente: { chamar(p: Pedido): Promise<Resposta> };
  modelos: { rapido: string };
  agora?: () => Date;
  /** Sorteio do sufixo dos marcadores (para os testes). */
  sortearSufixo?: () => string;
}) {
  const { sql, cliente, modelos } = dep;
  const agora = dep.agora ?? (() => new Date());
  const sortear = dep.sortearSufixo ?? novoSufixo;
  let trabalho: Promise<void> | null = null;
  let decidindo = false;
  /** Última triagem que esta instância reivindicou: se ficar "gerando" sem trabalho em memória, está presa. */
  let ultimaMinha: number | null = null;

  const custo = async (uso: Uso) => custoUsd(uso, await repo.precoVigente(sql, modelos.rapido), fatorHorario(agora()));

  async function gerar(r: Reivindicada, gasto: { uso: Uso }) {
    const ideia = await lerIdeiaRevisao(sql, r.ideiaId);
    if (!ideia || ideia.estado === 'morta') throw new Error('a ideia foi morta (ou apagada) antes de a triagem começar');
    const { contextoDono } = await lerAjustesRodada(sql);
    const sufixo = escolherSufixo([descreverAcervo([ideia]), contextoDono], sortear(), sortear);
    // allSettled: se um perfil cair com erro da API, o gasto dos outros, que ainda estavam no ar, é somado antes de decidir.
    // Uma chamada ao cliente por perfil (sem a segunda tentativa de formato do chamarJSON): 20 por ideia. Cada uma pode
    // virar duas requisições cobradas, porque o `cliente.chamar` reenvia com o dobro de tokens quando a resposta vem
    // cortada (ou vazia): o máximo real é de 40 requisições pagas por triagem, e o uso das duas entra no custo.
    const resultados = await Promise.allSettled(
      PERFIS.map(async (p): Promise<Avaliacao | null> => {
        try {
          const x = await chamarJSON(
            cliente,
            { modelo: modelos.rapido, raciocinio: false, temperatura: TEMPERATURA, maxTokens: MAX_TOKENS, mensagens: montarAvaliacao(p, ideia, contextoDono, sufixo) },
            lerAvaliacao,
            1,
          );
          gasto.uso = somarUso(gasto.uso, x.uso);
          return x.valor;
        } catch (e) {
          if (!(e instanceof ErroJSON)) throw e;
          gasto.uso = somarUso(gasto.uso, e.uso);
          return null;
        }
      }),
    );
    const caidas = resultados.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    if (caidas.length === resultados.length) throw new Error(`erro da IA em todos os perfis: ${String((caidas[0].reason as Error)?.message ?? caidas[0].reason)}`);
    const votos: Voto[] = PERFIS.map((p, i) => {
      const x = resultados[i];
      const a = x.status === 'fulfilled' ? x.value : null;
      return { perfil: p.chave, grupo: p.grupo, veredito: a?.veredito ?? null, nota: a?.nota ?? null, objecao: a ? a.objecao : null, mudaria: a ? a.mudaria : null };
    });
    const responderam = votos.filter((v) => v.veredito != null).length;
    if (!responderam) throw new Error('nenhum perfil respondeu no formato');
    // Abaixo do mínimo de respostas com perfil caído por erro da API: a queda não pode barrar a ideia (nem contar como
    // pronta e zerar a proteção das duas falhas). Abaixo do mínimo só por formato, vale o resumo (barrada).
    if (responderam < MIN_RESPOSTAS && caidas.length > 0) {
      throw new Error(`só ${responderam} de ${PERFIS.length} perfis responderam no formato (${caidas.length} caíram por erro da IA)`);
    }
    await concluir(r, votos, await custo(gasto.uso));
  }

  /** Os votos e a marca "pronta" (com resultado e custo) valem juntos. */
  async function concluir(r: Reivindicada, votos: Voto[], custoUsd: number | null) {
    const { resultado } = resumir(votos);
    await sql.begin(async (tx) => {
      const feito = await tx`
        UPDATE triagem2 SET estado = 'pronta', resultado = ${resultado}, custo_usd = ${custoUsd}, concluida_em = ${agora()}
        WHERE id = ${r.id} AND estado = 'gerando' RETURNING id`;
      // A ideia foi apagada no meio: a triagem foi junto (cascata), e não há onde gravar voto.
      if (!feito.length) return;
      for (const v of votos) {
        await tx`
          INSERT INTO triagem2_voto (triagem_id, perfil, grupo, veredito, nota, objecao, mudaria)
          VALUES (${r.id}, ${v.perfil}, ${v.grupo}, ${v.veredito}, ${v.nota}, ${v.objecao}, ${v.mudaria})`;
      }
    });
  }

  /** Falha sem nova tentativa (a mesma ideia não volta sozinha no mesmo dia). Avisa uma vez, quando entra em "parado". */
  async function marcarFalhou(r: Reivindicada, motivo: string, custoUsd: number | null) {
    await sql.begin(async (tx) => {
      const [f] = await tx`
        UPDATE triagem2 SET estado = 'falhou', motivo = ${motivo}, custo_usd = ${custoUsd}, concluida_em = ${agora()}
        WHERE id = ${r.id} AND estado = 'gerando' RETURNING id`;
      if (!f) return;
      const [anterior] = await ultimasConclusoes(tx as unknown as Sql, 1, r.id);
      if (anterior?.estado === 'falhou') {
        console.error(`segunda triagem parada depois de 2 falhas seguidas: só um pedido manual reabre (última: ${motivo})`);
      }
    });
  }

  function disparar(r: Reivindicada) {
    const gasto = { uso: { ...USO_ZERO } };
    const p = gerar(r, gasto)
      .catch(async (e) => {
        const motivo = String((e as Error)?.message ?? e).slice(0, 500);
        await marcarFalhou(r, motivo, await custo(gasto.uso).catch(() => null));
      })
      // Último recurso: se até gravar a falha der erro, a triagem fica "gerando" (nada novo começa, então não gasta)
      // até o próximo tick desta instância ou a próxima subida; a tarefa de fundo nunca rejeita solta.
      .catch((e) => console.error(`Segunda triagem ${r.id}: não consegui gravar a falha:`, e))
      .finally(() => {
        if (trabalho === p) trabalho = null;
      });
    trabalho = p;
    ultimaMinha = r.id;
  }

  /** Nunca rejeita: devolve 'iniciou' ou o motivo de não ter começado. */
  async function tick(): Promise<string> {
    if (decidindo || trabalho) return MOTIVO_TRIAGEM2.gerando;
    decidindo = true;
    try {
      // Triagem desta instância que ficou "gerando" sem trabalho: encerra, sem nova tentativa.
      // Só esquece o id depois que o UPDATE deu certo: se ele falhar, o próximo tick tenta de novo.
      if (ultimaMinha != null) {
        await sql`UPDATE triagem2 SET estado = 'falhou', motivo = ${PRESO}, concluida_em = ${agora()} WHERE id = ${ultimaMinha} AND estado = 'gerando'`;
        ultimaMinha = null;
      }
      const quando = agora();
      const a = await avaliarTriagem2(sql, quando, modelos.rapido);
      if ('motivo' in a) return a.motivo;
      // Reivindica numa transação, com o pedido travado: quem chega depois espera e avalia de novo lá dentro (outra
      // instância pode ter triado a ideia ou começado algo no meio). O índice único segura a segunda "gerando".
      const r = await sql.begin(async (tx): Promise<Reivindicada | { motivo: string }> => {
        const [p] = await tx`SELECT valor FROM ajuste WHERE chave = 'triagem2_pedido' FOR UPDATE`;
        const pedida = idPedido(p?.valor);
        if (a.origem === 'manual' && pedida == null) return { motivo: MOTIVO_TRIAGEM2.levado };
        if (pedida != null) {
          const [i] = await tx`SELECT estado FROM ideia WHERE id = ${pedida} FOR SHARE`;
          if (!i || i.estado === 'morta') {
            await tx`UPDATE ajuste SET valor = '' WHERE chave = 'triagem2_pedido'`;
            return { motivo: MOTIVO_TRIAGEM2.descartado };
          }
        }
        const e = await avaliarTriagem2(tx as unknown as Sql, quando, modelos.rapido);
        if ('motivo' in e) return e;
        const [l] = await tx`
          INSERT INTO triagem2 (ideia_id, ranking_id, pontos, origem, estado, criada_em)
          VALUES (${e.ideiaId}, ${e.rankingId}, ${e.pontos}, ${e.origem}, 'gerando', ${quando}) RETURNING id`;
        if (e.origem === 'manual') await tx`UPDATE ajuste SET valor = '' WHERE chave = 'triagem2_pedido'`;
        return { id: Number(l.id), ideiaId: e.ideiaId, origem: e.origem };
      });
      if ('motivo' in r) return r.motivo;
      disparar(r);
      return 'iniciou';
    } catch (e) {
      if ((e as { code?: string })?.code === '23505') return MOTIVO_TRIAGEM2.gerando;
      return `erro ao decidir: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    } finally {
      decidindo = false;
    }
  }

  return {
    tick,

    /** Grava o pedido manual: a ideia precisa existir e estar aberta, e não pode haver pedido de outra esperando. */
    async pedir(ideiaId: number): Promise<{ pedido: true } | { erro: string }> {
      const r = await pedirTriagem2(sql, ideiaId);
      if (r === 'aceito') return { pedido: true };
      return { erro: r === 'ocupado' ? MOTIVO_TRIAGEM2.ocupado : `a ideia ${ideiaId} não existe ou está morta` };
    },

    /**
     * Na subida: o que ficou gerando falha. O pedido manual que estava sendo atendido volta uma vez (não volta se a
     * triagem anterior da mesma ideia também era manual e caiu por reinício), sem trocar um pedido que já espera.
     */
    async recuperar(): Promise<number> {
      return sql.begin(async (tx) => {
        // `custo_usd` fica nulo (não zero): o uso das chamadas que já tinham voltado estava só na memória do processo
        // que caiu (`gasto.uso` no `disparar`), e nada no banco permite reconstruir esse número. Fica de fora do teto.
        const presas = await tx`
          UPDATE triagem2 SET estado = 'falhou', motivo = ${REINICIO}, concluida_em = ${agora()} WHERE estado = 'gerando' RETURNING id, ideia_id, origem`;
        for (const p of presas) {
          if (p.origem !== 'manual') continue;
          const [anterior] = await tx`SELECT estado, motivo, origem FROM triagem2 WHERE ideia_id = ${p.ideia_id} AND id < ${p.id} ORDER BY id DESC LIMIT 1`;
          if (anterior?.estado === 'falhou' && anterior.motivo === REINICIO && anterior.origem === 'manual') continue;
          await tx`UPDATE ajuste SET valor = ${String(p.ideia_id)} WHERE chave = 'triagem2_pedido' AND valor = ''`;
        }
        return presas.length;
      }) as Promise<number>;
    },

    estado: () => lerEstadoTriagem2(sql, { rapido: modelos.rapido, agora: agora() }),

    /** Espera a triagem em andamento (para os testes). */
    async aguardar() {
      await trabalho;
    },
  };
}

export type Triagem2 = ReturnType<typeof criarTriagem2>;
