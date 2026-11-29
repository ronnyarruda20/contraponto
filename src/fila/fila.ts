// Fila de análise contínua: as propostas do brainstorm diário que não foram a debate, uma a cada intervalo.
// Cada análise abre uma sala, colhe a nota de cada membro e passa pelo curador, como a rodada diária.
// Sem proposta esperando, revê uma ideia do último ranking (src/fila/revisao.ts): sala sobre o critério mais fraco,
// sem notas e sem curador, e um evento no histórico da ideia.
import { ideiasAbertas, lerAjustesRodada } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import { somarUso, USO_ZERO, type Pedido, type Resposta, type Uso } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { chamarJSON, ErroJSON } from '../deepseek/json.js';
import { escolherSufixo, novoSufixo } from '../motor/prompt.js';
import { descreverCandidatas, lerNotas, montarNotas, type Candidata, type Fio, type NotaMembro } from '../rodada/brainstorm.js';
import { aplicarCurador, montarCurador, validarCurador } from '../rodada/curador.js';
import { diaSaoPaulo, membrosRodada, type Relatorio } from '../rodada/rodada.js';
import { descreverAcervo, descreverItens, type ItemDia } from '../rodada/texto.js';
import type { Executor } from '../sala/executor.js';
import { lerAjustesFila } from '../web/ajustes.js';
import { lerEstadoSintese } from '../db/sintese.js';
import { lerEstadoRanking } from '../ranking/ranking.js';
import { CRITERIOS } from '../ranking/motor.js';
import { barreiraRevisao, formatarMedia, lerIdeiaRevisao, lerParaRevisao, MOTIVO_REVISAO, nomeCriterio, type EscolhaRevisao } from './revisao.js';

/** O que um item é: proposta nova do brainstorm, ou revisão de uma ideia do ranking (com o critério atacado). */
export type TipoItem = { tipo: 'nova' | 'revisao'; ideiaId: number | null; foco: { chave: string; nome: string } | null };

/** Contrato de GET /api/fila (a tela da fila consome estes nomes). */
export type EstadoFila = {
  ligada: boolean; intervaloMin: number; tetoUsdDia: number; gastoHojeUsd: number;
  /** Com a fila vazia, rever as ideias do ranking. */
  reverRanking: boolean;
  motivoParada: string | null;
  proximaEm: string | null;
  atual: ({ id: number; titulo: string; salaId: number | null; iniciadaEm: string } & TipoItem) | null;
  aguardando: { total: number; itens: ({ id: number; titulo: string } & TipoItem)[] };
  recentes: ({ id: number; titulo: string; estado: 'ok' | 'falhou'; salaId: number | null; notaMedia: number | null; resumo: string; concluidaEm: string | null } & TipoItem)[];
};

export const MAX_FALHAS_SEGUIDAS = 3;
/** Item que estava no meio quando o app caiu volta para a fila uma vez; na segunda, falha. */
const MAX_TENTATIVAS = 2;
const EM_ANDAMENTO = ['triando', 'divergindo', 'debatendo', 'convergindo'];
const MOTIVO = {
  desligada: 'desligada',
  analisando: 'já há uma análise em andamento',
  rodada: 'rodada diária em andamento',
  intervalo: 'esperando o intervalo',
  teto: 'teto do dia atingido',
  vazia: 'fila vazia',
} as const;
const desligadaSozinha = (motivo: string) => `desligada sozinha depois de ${MAX_FALHAS_SEGUIDAS} falhas seguidas: ${motivo}`;

const num = (v: unknown) => (v == null ? null : Number(v));
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
const somar = (partes: (number | null)[]) => {
  const ok = partes.filter((p): p is number => p != null);
  return ok.length ? ok.reduce((a, b) => a + b, 0) : null;
};

const tipoItem = (l: Record<string, any>): TipoItem => ({
  tipo: l.tipo === 'revisao' ? 'revisao' : 'nova',
  ideiaId: num(l.ideia_id),
  foco: l.foco ? { chave: l.foco, nome: nomeCriterio(l.foco) } : null,
});
/** Trava (pg_advisory_xact_lock) da criação de revisão: duas instâncias não criam duas ao mesmo tempo. */
const TRAVA_REVISAO = 710_010;
const SEM_SINTESE = 'o debate terminou sem síntese pronta';

/**
 * O gasto de hoje (dia de São Paulo, comparado no banco) que sai do teto da fila: os itens dela, os rankings que ela
 * pediu (os da rodada e os do dono, não) e as segundas triagens automáticas (as pedidas pelo dono, não). Assim o teto
 * vale para tudo que roda sozinho. A segunda triagem (src/triagem2/triagem2.ts) lê esta mesma conta.
 */
export async function gastoHojeUsd(sql: Sql, agora: Date): Promise<number> {
  const dia = diaSaoPaulo(agora);
  const [l] = await sql`
    SELECT
      (SELECT coalesce(sum(custo_usd), 0) FROM fila_analise
        WHERE iniciada_em IS NOT NULL AND (iniciada_em AT TIME ZONE 'America/Sao_Paulo')::date = ${dia}::date)
      + (SELECT coalesce(sum(custo_usd), 0) FROM ranking
        WHERE origem = 'fila' AND (criado_em AT TIME ZONE 'America/Sao_Paulo')::date = ${dia}::date)
      + (SELECT coalesce(sum(custo_usd), 0) FROM triagem2
        WHERE origem = 'ranking' AND (criada_em AT TIME ZONE 'America/Sao_Paulo')::date = ${dia}::date) gasto`;
  return Number(l.gasto);
}

type ItemFila = {
  id: number; rodadaId: number | null; chave: string; titulo: string; descricao: string; itens: number[]; custoAnterior: number | null;
  tipo: 'nova' | 'revisao'; ideiaId: number | null; foco: string | null;
};

export function criarFila(dep: {
  sql: Sql;
  cliente: { chamar(p: Pedido): Promise<Resposta> };
  executor: Executor;
  modelos: { rapido: string; forte: string };
  agora?: () => Date;
  /** Ranking do acervo (src/ranking/ranking.ts): item ok que mudou o acervo pede um novo. Sem ele, não pede. */
  ranking?: { pedir(origem: 'fila'): Promise<unknown> };
  /** Só para os testes: troca a revisão escolhida (recebe a escolha padrão), dentro da trava da criação. */
  escolhaRevisao?: (padrao: EscolhaRevisao | null) => Promise<EscolhaRevisao | null>;
}) {
  const { sql, cliente, executor, modelos } = dep;
  const agora = dep.agora ?? (() => new Date());
  let trabalho: Promise<void> | null = null;
  let decidindo = false;
  /** Último item que esta instância reivindicou: se ficar "analisando" sem trabalho em memória, está preso. */
  let ultimoMeu: number | null = null;

  /** O que impede começar agora, na ordem do contrato; `null` quando pode começar. */
  async function avaliar() {
    const aj = await lerAjustesFila(sql);
    const [l] = await sql`
      SELECT
        (SELECT count(*)::int FROM fila_analise WHERE estado = 'analisando') analisando,
        (SELECT count(*)::int FROM fila_analise WHERE estado = 'aguardando') aguardando,
        (SELECT count(*)::int FROM rodada WHERE estado IN ${sql(EM_ANDAMENTO)}) rodadas,
        (SELECT max(iniciada_em) FROM fila_analise) ultima`;
    const gastoHoje = await gastoHojeUsd(sql, agora());
    const proxima = l.ultima ? new Date(new Date(l.ultima).getTime() + aj.intervaloMin * 60_000) : null;
    const motivos: (string | null)[] = [
      aj.ligada ? null : aj.motivoParada ? desligadaSozinha(aj.motivoParada) : MOTIVO.desligada,
      l.analisando > 0 ? MOTIVO.analisando : null,
      l.rodadas > 0 ? MOTIVO.rodada : null,
      proxima && agora() < proxima ? MOTIVO.intervalo : null,
      gastoHoje >= aj.tetoUsdDia ? MOTIVO.teto : null,
    ];
    // Sem preço o gasto não é medido e o teto não teria como parar a fila: não começa.
    for (const m of [modelos.rapido, modelos.forte]) {
      motivos.push((await repo.precoVigente(sql, m)) ? null : `sem preço cadastrado para ${m}: o teto não tem como ser conferido`);
    }
    motivos.push(l.aguardando > 0 ? null : MOTIVO.vazia);
    return { aj, gastoHoje, proxima, motivos };
  }

  async function custo(uso: Uso, modelo: string) {
    return custoUsd(uso, await repo.precoVigente(sql, modelo), fatorHorario(agora()));
  }

  async function analisar(item: ItemFila, gasto: { rapido: Uso; forte: Uso; salaId: number | null }) {
    const ajustes = await lerAjustesRodada(sql);
    const acervo = await ideiasAbertas(sql, 20);
    const titulosAbertos = (await sql`SELECT titulo FROM ideia WHERE estado <> 'morta'`).map((l) => l.titulo as string);
    const doItem: ItemDia[] = item.itens.length
      ? (await sql`SELECT id, fonte, titulo, resumo, link FROM item_externo WHERE id IN ${sql(item.itens)} ORDER BY id`).map((i) => ({
          id: Number(i.id), fonte: i.fonte, titulo: i.titulo, resumo: i.resumo, link: i.link,
        }))
      : [];
    const candidata: Candidata = { chave: item.chave, ideiaId: null, titulo: item.titulo, descricao: item.descricao, itens: doItem.map((i) => i.id), autores: [] };
    const membros = membrosRodada(modelos.rapido);

    // ---- Debate: uma sala, como um fio da rodada ----
    const salaId = await repo.criarSala(sql, {
      titulo: `Fila · ${item.titulo}`.slice(0, 200),
      rodadas: ajustes.rodadasDiaria,
      assuntos: [
        { titulo: 'Ideia em debate', texto: `${item.titulo}\n${item.descricao}` },
        { titulo: 'Itens do dia que a sustentam', texto: doItem.length ? descreverItens(doItem) : '(nenhum item do dia foi citado para esta ideia)' },
      ],
      membros,
    });
    gasto.salaId = salaId;
    // A sala fica no item antes de começar: se o app cair no meio, a tela e o custo ainda acham a sala.
    await sql`UPDATE fila_analise SET sala_id = ${salaId} WHERE id = ${item.id}`;
    await executor.iniciar(salaId);
    await executor.ocioso(salaId);

    const falas = await repo.listarFalas(sql, salaId);
    const boas = falas.filter((x) => x.estado === 'ok' || x.estado === 'cortada').map((x) => ({ autor: x.autorNome, texto: x.texto }));
    const ultima = falas.at(-1);
    if (ultima?.estado === 'falhou') throw new Error(`o debate parou por falha da IA: ${ultima.motivo ?? 'sem motivo'}`);
    if (!boas.length) throw new Error('o debate terminou sem nenhuma fala');
    const fio: Fio = { chave: item.chave, titulo: item.titulo, falas: boas };

    // ---- Nota de cada membro, com um fio só ----
    const textoItens = descreverItens(doItem);
    const textoAcervo = descreverAcervo(acervo);
    const textosFim = [textoItens, textoAcervo, descreverCandidatas([candidata]), ...boas.map((x) => x.texto)];
    const sufNotas = escolherSufixo(textosFim, novoSufixo());
    const chaves = new Set([item.chave]);
    // allSettled: se uma nota cair com erro da API, as outras ainda no ar somam o gasto antes de o erro subir.
    const resultados = await Promise.allSettled(
      membros.map(async (m) => {
        try {
          const r = await chamarJSON(
            cliente,
            { modelo: m.modelo, raciocinio: false, temperatura: m.temperatura, maxTokens: 1500, mensagens: montarNotas(m, [fio], [candidata], ajustes.contextoDono, sufNotas) },
            (d) => lerNotas(d, chaves),
          );
          gasto.rapido = somarUso(gasto.rapido, r.uso);
          return { membro: m.nome, valor: r.valor };
        } catch (e) {
          if (!(e instanceof ErroJSON)) throw e;
          gasto.rapido = somarUso(gasto.rapido, e.uso);
          return { membro: m.nome, valor: null };
        }
      }),
    );
    const caiu = resultados.find((r) => r.status === 'rejected');
    if (caiu) throw (caiu as PromiseRejectedResult).reason;
    const porMembro = resultados.map((r) => (r as PromiseFulfilledResult<{ membro: string; valor: ReturnType<typeof lerNotas> | null }>).value);
    const notas: NotaMembro[] = porMembro.flatMap((n) => (n.valor ?? []).filter((x) => x.chave === item.chave).map((x) => ({ ...x, membro: n.membro })));
    const validas = notas.map((n) => n.nota).filter((n): n is number => n != null);
    const notaMedia = validas.length ? Math.round((validas.reduce((a, b) => a + b, 0) / validas.length) * 10) / 10 : null;

    // ---- Curador, com essa única candidata ----
    const sufCur = escolherSufixo([...textosFim, ...notas.map((n) => n.motivo)], sufNotas);
    let cur;
    try {
      cur = await chamarJSON(
        cliente,
        { modelo: modelos.forte, raciocinio: true, maxTokens: 16_000,
          mensagens: montarCurador({ fios: [fio], notas, candidatas: [candidata], itens: doItem, acervo, contexto: ajustes.contextoDono, sufixo: sufCur }) },
        (d) => validarCurador(d, new Map(acervo.map((i) => [i.id, i.estado])), new Set(doItem.map((i) => i.id)), titulosAbertos),
      );
    } catch (e) {
      if (e instanceof ErroJSON) gasto.forte = somarUso(gasto.forte, e.uso);
      throw new Error(`curador falhou: ${(e as Error).message}`);
    }
    gasto.forte = somarUso(gasto.forte, cur.uso);
    const custoTotal = await custoAte(item, gasto);
    const saida = cur.valor;
    // O acervo e o "ok" do item valem juntos: se a marca falhar, o acervo volta atrás.
    const aplicado = await aplicarCurador(sql, item.rodadaId, saida, async (tx, aplicado) => {
      const resultado: Relatorio = { texto: saida.relatorio, contagens: aplicado.contagens, destaques: aplicado.destaques, notas, descartes: saida.descartes };
      await tx`
        UPDATE fila_analise SET estado = 'ok', nota_media = ${notaMedia}, resultado = ${tx.json(resultado as never)}, custo_usd = ${custoTotal},
          motivo = NULL, concluida_em = now()
        WHERE id = ${item.id}`;
    });
    // Depois da transação, e só se o curador mudou algo: o item já está ok, e uma falha ao pedir não muda isso.
    if (Object.values(aplicado.contagens).some((n) => n > 0)) {
      try {
        await dep.ranking?.pedir('fila');
      } catch (e) {
        console.error(`Fila de análise: não consegui pedir o ranking do acervo depois do item ${item.id}:`, e);
      }
    }
  }

  /**
   * Revisão de uma ideia do ranking: uma sala sobre o critério mais fraco, sem notas e sem curador. Não muda força
   * nem estado; o veredito da síntese vira um evento "revisao" no histórico da ideia, que o próximo ranking lê.
   */
  async function analisarRevisao(item: ItemFila, gasto: { rapido: Uso; forte: Uso; salaId: number | null }) {
    const foco = CRITERIOS.find((c) => c.chave === item.foco);
    if (!foco) throw new Error(`revisão com critério desconhecido: ${String(item.foco).slice(0, 60)}`);
    const ideia = item.ideiaId == null ? null : await lerIdeiaRevisao(sql, item.ideiaId);
    if (!ideia || ideia.estado === 'morta') {
      // Morreu (ou foi apagada) enquanto a revisão esperava: nada a debater, e nada é gasto.
      await sql`
        UPDATE fila_analise SET estado = 'ok', nota_media = NULL, custo_usd = ${item.custoAnterior}, motivo = NULL, concluida_em = now(),
          resultado = ${sql.json({ texto: 'a ideia foi morta (ou apagada) antes de a revisão começar: nada a debater', foco: foco.chave, ideiaId: item.ideiaId })}
        WHERE id = ${item.id}`;
      return;
    }
    const ajustes = await lerAjustesRodada(sql);
    const doRanking = (await lerEstadoRanking(sql)).ideias.find((i) => i.ideiaId === ideia.id);
    const media = doRanking?.criterios[foco.chave] ?? null;
    const motivos = doRanking?.motivos.filter((m) => m.motivo) ?? [];
    const ponto = [
      `Critério: ${foco.nome}`,
      `O que mede: ${foco.mede}`,
      `Média no último ranking: ${media == null ? 'sem média' : `${formatarMedia(media)} de 10`}`,
      'O que os membros disseram da ideia no ranking:',
      motivos.length ? motivos.map((m) => `- ${m.membro}: ${m.motivo}`).join('\n') : '(nenhum motivo registrado)',
      '',
      'O debate deve dizer o que derrubaria essa fraqueza ou confirmar que ela é real, sem inventar número, empresa ou fonte.',
    ].join('\n');

    const salaId = await repo.criarSala(sql, {
      titulo: `Revisão · ${ideia.titulo}`.slice(0, 200),
      rodadas: ajustes.rodadasDiaria,
      assuntos: [
        { titulo: 'Ideia em revisão', texto: descreverAcervo([ideia]) },
        { titulo: 'Ponto fraco a atacar', texto: ponto },
      ],
      membros: membrosRodada(modelos.rapido),
    });
    gasto.salaId = salaId;
    await sql`UPDATE fila_analise SET sala_id = ${salaId} WHERE id = ${item.id}`;
    await executor.iniciar(salaId);
    await executor.ocioso(salaId);

    const falas = await repo.listarFalas(sql, salaId);
    const ultima = falas.at(-1);
    if (ultima?.estado === 'falhou') throw new Error(`o debate parou por falha da IA: ${ultima.motivo ?? 'sem motivo'}`);
    if (!falas.some((x) => x.estado === 'ok' || x.estado === 'cortada')) throw new Error('o debate terminou sem nenhuma fala');

    const { sintese } = await lerEstadoSintese(sql, salaId);
    const veredito = sintese?.conteudo?.veredito?.trim() || null;
    const conclusao = veredito ?? SEM_SINTESE;
    const notaMedia = veredito ? sintese!.media : null;
    const custoTotal = await custoAte(item, gasto);
    // Sem a nota do ranking: o ranking seguinte lê este evento e se ancoraria nela. A média fica só no assunto da sala.
    const motivoEvento = `Revisão de "${foco.nome}": ${conclusao}`.slice(0, 600);
    // O evento e o "ok" do item valem juntos.
    const registrou = await sql.begin(async (tx) => {
      const [i] = await tx`SELECT estado FROM ideia WHERE id = ${ideia.id} FOR UPDATE`;
      const viva = Boolean(i) && i.estado !== 'morta';
      if (viva) await tx`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${ideia.id}, 'revisao', ${motivoEvento}, 'fila')`;
      const texto = viva ? conclusao : `a ideia foi morta (ou apagada) durante a revisão: nada foi registrado no histórico. ${conclusao}`;
      await tx`
        UPDATE fila_analise SET estado = 'ok', nota_media = ${notaMedia}, custo_usd = ${custoTotal}, motivo = NULL, concluida_em = now(),
          resultado = ${tx.json({ texto, foco: foco.chave, ideiaId: ideia.id })}
        WHERE id = ${item.id}`;
      return viva;
    });
    // Depois da transação, e só se o histórico mudou: uma falha ao pedir não muda o item.
    if (registrou) {
      try {
        await dep.ranking?.pedir('fila');
      } catch (e) {
        console.error(`Fila de análise: não consegui pedir o ranking do acervo depois da revisão ${item.id}:`, e);
      }
    }
  }

  /**
   * Com a fila vazia: cria a próxima revisão, se houver. Devolve null para seguir à reivindicação, ou o motivo de não
   * haver revisão. Numa transação com trava: a segunda instância espera e já acha o item da primeira.
   */
  async function criarRevisao(tetoUsdDia: number): Promise<string | null> {
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${TRAVA_REVISAO})`;
      const [o] = await tx`SELECT count(*)::int n FROM fila_analise WHERE estado IN ('aguardando', 'analisando')`;
      if (o.n > 0) return null;
      const barrada = await barreiraRevisao(tx as unknown as Sql, agora(), tetoUsdDia);
      if (barrada) return barrada;
      const r = await lerParaRevisao(tx as unknown as Sql, agora());
      const escolha = dep.escolhaRevisao ? await dep.escolhaRevisao(r.escolha) : r.escolha;
      if (!escolha) return r.motivo ?? MOTIVO_REVISAO.revistas;
      const [ideia] = await tx`SELECT titulo, descricao FROM ideia WHERE id = ${escolha.ideiaId}`;
      if (!ideia) return null;
      await tx`
        INSERT INTO fila_analise (tipo, ideia_id, foco, rodada_id, chave, titulo, descricao, criada_em)
        VALUES ('revisao', ${escolha.ideiaId}, ${escolha.foco}, NULL, ${`r${escolha.ideiaId}-${escolha.foco}-${diaSaoPaulo(agora())}`},
                ${ideia.titulo}, ${ideia.descricao}, ${agora()})
        ON CONFLICT DO NOTHING`;
      return null;
    }) as Promise<string | null>;
  }

  /** Falas e sínteses da sala (somadas do banco) + notas e curador + o que tentativas anteriores já tinham gastado. */
  async function custoAte(item: ItemFila, gasto: { rapido: Uso; forte: Uso; salaId: number | null }): Promise<number | null> {
    const partes: (number | null)[] = [item.custoAnterior, await custo(gasto.rapido, modelos.rapido), await custo(gasto.forte, modelos.forte)];
    if (gasto.salaId != null) {
      const [l] = await sql`
        SELECT (SELECT sum(custo_usd) FROM fala WHERE sala_id = ${gasto.salaId}) falas,
               (SELECT sum(custo_usd) FROM sala_sintese WHERE sala_id = ${gasto.salaId}) sinteses`;
      partes.push(num(l.falas), num(l.sinteses));
    }
    return somar(partes);
  }

  /** Falha não tem nova tentativa. Três seguidas (desde que o dono ligou a fila) desligam a fila: protege contra laço que gasta. */
  async function marcarFalhou(item: ItemFila, motivo: string, custoTotal: number | null) {
    await sql.begin(async (tx) => {
      await tx`UPDATE fila_analise SET estado = 'falhou', motivo = ${motivo}, custo_usd = ${custoTotal}, concluida_em = now() WHERE id = ${item.id}`;
      await desligarSeFalhou(tx as unknown as Sql, motivo);
    });
  }

  async function desligarSeFalhou(tx: Sql, motivo: string) {
    const ultimas = await tx`
      SELECT estado FROM fila_analise
      WHERE estado IN ('ok', 'falhou')
        AND concluida_em >= coalesce((SELECT valor::timestamptz FROM ajuste WHERE chave = 'fila_ligada_em'), '-infinity'::timestamptz)
      ORDER BY concluida_em DESC, id DESC LIMIT ${MAX_FALHAS_SEGUIDAS}`;
    if (ultimas.length < MAX_FALHAS_SEGUIDAS || ultimas.some((u) => u.estado !== 'falhou')) return;
    const gravar = (chave: string, valor: string) =>
      tx`INSERT INTO ajuste (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    await gravar('fila_ligada', '0');
    await gravar('fila_motivo_parada', motivo.slice(0, 500));
    console.error(`Fila de análise: ${desligadaSozinha(motivo)}`);
  }

  function disparar(item: ItemFila) {
    const gasto = { rapido: { ...USO_ZERO }, forte: { ...USO_ZERO }, salaId: null as number | null };
    const p = (item.tipo === 'revisao' ? analisarRevisao : analisar)(item, gasto)
      .catch(async (e) => {
        const motivo = String((e as Error)?.message ?? e).slice(0, 500);
        const custoTotal = await custoAte(item, gasto).catch(() => item.custoAnterior);
        await marcarFalhou(item, motivo, custoTotal);
      })
      // Último recurso: se até gravar a falha der erro, o item fica "analisando" (a fila não anda, então não gasta)
      // até a próxima subida do app; a tarefa de fundo nunca rejeita solta.
      .catch((e) => console.error(`Fila de análise: não consegui gravar a falha do item ${item.id}:`, e))
      .finally(() => {
        if (trabalho === p) trabalho = null;
      });
    trabalho = p;
    ultimoMeu = item.id;
  }

  /**
   * A regra do `recuperar` para itens "analisando" que ninguém mais vai terminar: volta para a fila se
   * `tentativas < 2`, senão falha. O gasto da sala desse item fica somado em `custo_usd`.
   */
  async function devolverPresos(tx: Sql, motivo: string, soId: number | null = null) {
    const filtro = soId == null ? tx`` : tx`AND id = ${soId}`;
    const custoSala = tx`(SELECT sum(c) FROM (
        SELECT custo_usd c FROM fala WHERE sala_id = f.sala_id UNION ALL SELECT custo_usd FROM sala_sintese WHERE sala_id = f.sala_id) x)`;
    const novoCusto = tx`CASE WHEN f.custo_usd IS NULL AND ${custoSala} IS NULL THEN NULL ELSE coalesce(f.custo_usd, 0) + coalesce(${custoSala}, 0) END`;
    const voltaram = await tx`
      UPDATE fila_analise f SET estado = 'aguardando', custo_usd = ${novoCusto}
      WHERE estado = 'analisando' AND tentativas < ${MAX_TENTATIVAS} ${filtro} RETURNING id`;
    const falharam = await tx`
      UPDATE fila_analise f SET estado = 'falhou', motivo = ${motivo}, custo_usd = ${novoCusto}, concluida_em = now()
      WHERE estado = 'analisando' ${filtro} RETURNING id`;
    if (falharam.length) await desligarSeFalhou(tx, motivo);
    return voltaram.length + falharam.length;
  }

  async function tick(): Promise<string> {
    if (decidindo) return MOTIVO.analisando;
    if (trabalho) return MOTIVO.analisando;
    decidindo = true;
    try {
      // Item desta instância que ficou "analisando" sem trabalho (nem a falha conseguiu ser gravada).
      // Só o desta instância: o de outro processo é dele, e o de antes da subida é do `recuperar`.
      if (ultimoMeu != null) {
        const preso = ultimoMeu;
        ultimoMeu = null;
        await sql.begin((tx) => devolverPresos(tx as unknown as Sql, 'a análise parou sem conseguir gravar o resultado', preso));
      }
      const { aj, motivos } = await avaliar();
      const motivo = motivos.find((m) => m != null);
      // "Fila vazia" é o último motivo: se é ele, todo o resto (teto, intervalo, rodada, preço) já passou.
      if (motivo === MOTIVO.vazia && aj.reverRanking) {
        const semRevisao = await criarRevisao(aj.tetoUsdDia);
        if (semRevisao) return semRevisao;
      } else if (motivo) return motivo;
      // Reivindica numa instrução só: o mais antigo aguardando vira analisando (proposta nova antes de revisão).
      // O índice único segura a segunda.
      const [l] = await sql`
        UPDATE fila_analise SET estado = 'analisando', iniciada_em = ${agora()}, tentativas = tentativas + 1, sala_id = NULL
        WHERE id = (SELECT id FROM fila_analise WHERE estado = 'aguardando' ORDER BY (tipo = 'revisao'), id LIMIT 1 FOR UPDATE SKIP LOCKED)
          AND NOT EXISTS (SELECT 1 FROM fila_analise WHERE estado = 'analisando')
        RETURNING id, rodada_id, chave, titulo, descricao, itens, custo_usd, tipo, ideia_id, foco`;
      if (!l) return MOTIVO.vazia;
      disparar({
        id: Number(l.id), rodadaId: num(l.rodada_id), chave: l.chave, titulo: l.titulo, descricao: l.descricao,
        itens: (Array.isArray(l.itens) ? l.itens : []).map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0),
        custoAnterior: num(l.custo_usd),
        tipo: l.tipo === 'revisao' ? 'revisao' : 'nova', ideiaId: num(l.ideia_id), foco: l.foco ?? null,
      });
      return 'iniciou';
    } catch (e) {
      if ((e as { code?: string })?.code === '23505') return MOTIVO.analisando;
      return `erro ao decidir: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    } finally {
      decidindo = false;
    }
  }

  return {
    tick,

    /** Na subida do app: o que ficou analisando volta para a fila (uma vez) ou falha. O gasto da sala interrompida fica no item. */
    async recuperar(): Promise<number> {
      return sql.begin((tx) => devolverPresos(tx as unknown as Sql, 'o app reiniciou no meio da análise')) as Promise<number>;
    },

    async estado(): Promise<EstadoFila> {
      const { aj, gastoHoje, proxima, motivos } = await avaliar();
      // "Já analisando" e o intervalo não são parada: a tela mostra a análise atual e `proximaEm`.
      const [atual] = await sql`SELECT id, titulo, sala_id, iniciada_em, tipo, ideia_id, foco FROM fila_analise WHERE estado = 'analisando' LIMIT 1`;
      // Com análise em andamento, só a fila desligada é parada; o resto vale para a próxima e a tela já mostra a atual.
      const [desligada, , rodada, , teto, ...resto] = motivos;
      let motivoParada = (atual ? desligada : [desligada, rodada, teto, ...resto].find((m) => m != null)) ?? null;
      // Fila vazia com a revisão ligada: não é parada se há revisão para o próximo tick; senão, diz por que não há.
      if (motivoParada === MOTIVO.vazia && aj.reverRanking) {
        motivoParada = (await barreiraRevisao(sql, agora(), aj.tetoUsdDia)) ?? (await lerParaRevisao(sql, agora())).motivo;
      }
      const [{ total }] = await sql`SELECT count(*)::int total FROM fila_analise WHERE estado = 'aguardando'`;
      // Na ordem em que serão reivindicados: proposta nova antes de revisão.
      const espera = await sql`SELECT id, titulo, tipo, ideia_id, foco FROM fila_analise WHERE estado = 'aguardando' ORDER BY (tipo = 'revisao'), id LIMIT 10`;
      const recentes = await sql`
        SELECT id, titulo, estado, sala_id, nota_media, resultado->>'texto' texto, motivo, concluida_em, tipo, ideia_id, foco FROM fila_analise
        WHERE estado IN ('ok', 'falhou') ORDER BY concluida_em DESC NULLS LAST, id DESC LIMIT 10`;
      return {
        ligada: aj.ligada, intervaloMin: aj.intervaloMin, tetoUsdDia: aj.tetoUsdDia, gastoHojeUsd: gastoHoje,
        reverRanking: aj.reverRanking,
        motivoParada,
        proximaEm: !motivoParada && proxima && agora() < proxima ? proxima.toISOString() : null,
        atual: atual ? { id: Number(atual.id), titulo: atual.titulo, salaId: num(atual.sala_id), iniciadaEm: iso(atual.iniciada_em)!, ...tipoItem(atual) } : null,
        aguardando: { total, itens: espera.map((e) => ({ id: Number(e.id), titulo: e.titulo, ...tipoItem(e) })) },
        recentes: recentes.map((r) => ({
          id: Number(r.id), titulo: r.titulo, estado: r.estado, salaId: num(r.sala_id), notaMedia: num(r.nota_media),
          resumo: (r.estado === 'ok' ? r.texto : r.motivo) ?? '', concluidaEm: iso(r.concluida_em), ...tipoItem(r),
        })),
      };
    },

    /** Espera a análise em andamento (para os testes). */
    async aguardar() {
      await trabalho;
    },
  };
}

export type Fila = ReturnType<typeof criarFila>;
