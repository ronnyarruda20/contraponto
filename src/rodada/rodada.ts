import { ideiasAbertas, lerAjustesRodada } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import type { NovoMembro } from '../db/repositorio.js';
import { somarUso, USO_ZERO, type Mensagem, type Pedido, type Resposta, type Uso } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { chamarJSON, ErroJSON } from '../deepseek/json.js';
import { escolherSufixo, novoSufixo } from '../motor/prompt.js';
import type { Executor } from '../sala/executor.js';
import {
  agrupar, apurar, descreverCandidatas, lerDivergir, lerIguais, lerNotas, lerVoto, montarDivergir, montarNotas, montarVoto, naoDebatidas,
  type Candidata, type Fio, type NotaMembro,
} from './brainstorm.js';
import { aplicarCurador, montarCurador, validarCurador, type Contagens } from './curador.js';
import { descreverAcervo, descreverItens, type ItemDia } from './texto.js';
import { lerTriagem, montarTriagem } from './triagem.js';

export type Relatorio = { texto: string; contagens: Contagens; destaques: { id: number; titulo: string }[]; notas: NotaMembro[]; descartes: string[] };
export type FioRodada = { chave: string; ideiaId: number | null; titulo: string; votos: number; salaId: number | null; estado: 'debatendo' | 'ok' | 'falhou' };
export type Rodada = {
  id: number; dia: string; estado: 'triando' | 'divergindo' | 'debatendo' | 'convergindo' | 'pronta' | 'vazia' | 'falhou'; motivo: string | null;
  itensConsiderados: number; itensTriados: { id: number; motivo: string }[]; candidatas: Candidata[]; fios: FioRodada[];
  custoTriagem: number | null; custoBrainstorm: number | null; custoCurador: number | null; relatorio: Relatorio | null; tentativas: number; criadaEm: Date; concluidaEm: Date | null;
};

const ZERO: Contagens = { nasceram: 0, reforcadas: 0, contestadas: 0, fundidas: 0, mudaram: 0, morreram: 0 };
/** O coletor traz cerca de 400 itens por dia; o que passa do teto não volta na rodada seguinte. */
const MAX_ITENS_TRIAGEM = 800;
const MAX_TENTATIVAS_DIA = 3;

export function membrosRodada(modelo: string): NovoMembro[] {
  const base = { comprimento: 'medio' as const, modelo, raciocinio: false };
  return [
    { ...base, nome: 'Caçador', temperatura: 0.9, papel: 'Caçador de oportunidade: acha onde está o dinheiro em cada sinal e quem pagaria por ele.', personalidadeTexto: 'Otimista: procura o que pode dar certo e como ampliar, sem inventar número.' },
    { ...base, nome: 'Cético', temperatura: 0.6, papel: 'Cético de mercado: pergunta quem paga, quanto, e se isso já existe ou já fracassou.', personalidadeTexto: 'Desconfia de tudo e pede prova e número.' },
    { ...base, nome: 'Pragmático', temperatura: 0.5, papel: 'Pragmático de execução: quanto custa, quanto demora e qual o teste de uma semana com gente real antes de construir.', personalidadeTexto: 'Direto: uma recomendação só, com o primeiro passo.' },
  ];
}

export function diaSaoPaulo(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

const num = (v: unknown) => (v == null ? null : Number(v));

function paraRodada(l: Record<string, any>, fios: FioRodada[]): Rodada {
  return {
    // dia_txt vem do SQL como texto (dia::text): converter um Date de volta pode trocar o dia por causa do fuso.
    id: Number(l.id), dia: String(l.dia_txt), estado: l.estado, motivo: l.motivo,
    itensConsiderados: l.itens_considerados, itensTriados: l.itens_triados ?? [], candidatas: l.candidatas ?? [], fios,
    custoTriagem: num(l.custo_triagem), custoBrainstorm: num(l.custo_brainstorm), custoCurador: num(l.custo_curador),
    relatorio: l.relatorio, tentativas: l.tentativas, criadaEm: l.criada_em, concluidaEm: l.concluida_em,
  };
}

export function criarRodadas(dep: {
  sql: Sql;
  cliente: { chamar(p: Pedido): Promise<Resposta> };
  executor: Executor;
  modelos: { rapido: string; forte: string };
  agora?: () => Date;
  /** Espera por análise da fila em andamento antes de ler o acervo (padrão: consulta a cada 5 s, por até 10 min). */
  esperaFila?: { intervaloMs: number; tetoMs: number };
  /** Ranking do acervo (src/ranking/ranking.ts): a rodada pronta pede um novo. Sem ele, não pede. */
  ranking?: { pedir(origem: 'rodada'): Promise<unknown> };
}) {
  const { sql, cliente, executor, modelos } = dep;
  const agora = dep.agora ?? (() => new Date());
  const esperaFila = dep.esperaFila ?? { intervaloMs: 5_000, tetoMs: 10 * 60_000 };
  const trabalhos = new Map<number, Promise<void>>();

  const fiosDe = async (id: number): Promise<FioRodada[]> =>
    (await sql`SELECT chave, ideia_id, titulo, votos, sala_id, estado FROM rodada_fio WHERE rodada_id = ${id} ORDER BY votos DESC, chave`).map((f) => ({
      chave: f.chave, ideiaId: num(f.ideia_id), titulo: f.titulo, votos: f.votos, salaId: num(f.sala_id), estado: f.estado,
    }));
  const ler = async (id: number) => paraRodada((await sql`SELECT *, dia::text dia_txt FROM rodada WHERE id = ${id}`)[0], await fiosDe(id));
  const marcar = (id: number, campos: Record<string, unknown>) => sql`UPDATE rodada SET ${sql(campos)} WHERE id = ${id}`;
  const encerrarVazia = (id: number, texto: string) =>
    marcar(id, { estado: 'vazia', concluida_em: new Date(), relatorio: sql.json({ texto, contagens: ZERO, destaques: [], notas: [], descartes: [] }) });

  /**
   * A fila não começa análise com rodada em andamento, mas a rodada pode começar no meio de uma. Esperar a análise
   * terminar antes de ler o acervo evita que os dois curadores trabalhem sobre acervo desatualizado. Passado o teto,
   * segue mesmo assim (item preso não pode segurar a rodada do dia).
   */
  async function esperarFila() {
    const fim = Date.now() + esperaFila.tetoMs;
    for (;;) {
      const [l] = await sql`SELECT EXISTS (SELECT 1 FROM fila_analise WHERE estado = 'analisando') ocupada`;
      if (!l.ocupada) return;
      if (Date.now() >= fim) {
        console.warn('Rodada: a análise da fila não terminou no tempo de espera; seguindo mesmo assim');
        return;
      }
      await new Promise((ok) => setTimeout(ok, esperaFila.intervaloMs));
    }
  }

  async function custo(uso: Uso, modelo: string) {
    return custoUsd(uso, await repo.precoVigente(sql, modelo), fatorHorario(agora()));
  }

  async function processar(id: number) {
    // ---- Triagem ----
    // A comparação fica toda no banco: passar o horário pelo JavaScript corta os microssegundos, e um item
    // recebido no mesmo milissegundo, antes da rodada anterior nascer, seria contado de novo.
    const itens = await sql`
      SELECT id, fonte, tema, titulo, resumo, link FROM item_externo
      WHERE recebido_em > coalesce((SELECT max(criada_em) FROM rodada WHERE id <> ${id} AND estado <> 'falhou'), '-infinity'::timestamptz)
      ORDER BY coalesce(publicado_em, recebido_em) DESC LIMIT ${MAX_ITENS_TRIAGEM}`;
    await marcar(id, { itens_considerados: itens.length });
    // O que esta rodada leu, item a item (a página /radar mostra). Nova tentativa do mesmo dia refaz a lista.
    await sql.begin(async (tx) => {
      await tx`DELETE FROM rodada_item WHERE rodada_id = ${id}`;
      if (itens.length) await tx`INSERT INTO rodada_item (rodada_id, item_externo_id) SELECT ${id}, x FROM unnest(${itens.map((i) => String(i.id))}::bigint[]) x ON CONFLICT DO NOTHING`;
    });
    if (!itens.length) return encerrarVazia(id, 'Nada novo desde a última rodada.');

    const ajustes = await lerAjustesRodada(sql);
    const porId = new Map(itens.map((i) => [Number(i.id), i]));
    const sufTri = escolherSufixo(itens.map((i) => i.titulo), novoSufixo());
    const tri = await chamarJSON(
      cliente,
      { modelo: modelos.rapido, raciocinio: false, temperatura: 0.2, maxTokens: 3000,
        mensagens: montarTriagem(itens.map((i) => ({ id: Number(i.id), fonte: i.fonte, tema: i.tema, titulo: i.titulo })), ajustes.maxItensRodada, ajustes.contextoDono, sufTri) },
      (d) => lerTriagem(d, new Set(porId.keys()), ajustes.maxItensRodada),
    );
    await marcar(id, { itens_triados: sql.json(tri.valor), custo_triagem: await custo(tri.uso, modelos.rapido) });
    if (!tri.valor.length) return encerrarVazia(id, 'A triagem não achou nada com potencial de dinheiro hoje.');

    const doDia: ItemDia[] = tri.valor.map(({ id: itemId, motivo }) => {
      const i = porId.get(itemId)!;
      return { id: itemId, fonte: i.fonte, titulo: i.titulo, resumo: i.resumo, link: i.link, motivo };
    });
    const itemDoDia = new Map(doDia.map((i) => [i.id, i]));
    await esperarFila();
    const acervo = await ideiasAbertas(sql, 20);
    // O acervo dos prompts traz só 20 ideias; a conferência de título repetido olha todas as abertas.
    const titulosAbertos = (await sql`SELECT titulo FROM ideia WHERE estado <> 'morta'`).map((l) => l.titulo as string);
    const membros = membrosRodada(modelos.rapido);
    const dia = diaSaoPaulo(agora());
    const textoItens = descreverItens(doDia);
    const textoAcervo = descreverAcervo(acervo);
    let usoBs: Uso = { ...USO_ZERO };

    /** Uma chamada JSON por membro, todas ao mesmo tempo. Quem erra o formato devolve null; erro da API derruba a rodada. */
    async function cadaMembro<T>(maxTokens: number, montarMsgs: (m: NovoMembro) => Mensagem[], lerResposta: (d: unknown) => T) {
      return Promise.all(
        membros.map(async (m): Promise<{ membro: string; valor: T | null }> => {
          try {
            const r = await chamarJSON(cliente, { modelo: m.modelo, raciocinio: false, temperatura: m.temperatura, maxTokens, mensagens: montarMsgs(m) }, lerResposta);
            usoBs = somarUso(usoBs, r.uso);
            return { membro: m.nome, valor: r.valor };
          } catch (e) {
            if (!(e instanceof ErroJSON)) throw e;
            usoBs = somarUso(usoBs, e.uso);
            return { membro: m.nome, valor: null };
          }
        }),
      );
    }
    const gravarCustoBs = async () => marcar(id, { custo_brainstorm: await custo(usoBs, modelos.rapido) });

    // ---- 1. Divergir: cada membro propõe sem ver os outros ----
    await marcar(id, { estado: 'divergindo' });
    const sufDiv = escolherSufixo([textoItens, textoAcervo], novoSufixo());
    const idsDoDia = new Set(doDia.map((i) => i.id));
    const propostas = await cadaMembro(2500, (m) => montarDivergir(m, doDia, acervo, ajustes.contextoDono, sufDiv), (d) => lerDivergir(d, idsDoDia));
    await gravarCustoBs();
    const legiveis = propostas.filter((p) => p.valor).map((p) => ({ autor: p.membro, propostas: p.valor! }));
    if (!legiveis.length) throw new Error('brainstorm falhou: nenhum membro devolveu ideias no formato');

    // ---- 2. Agrupar e votar ----
    const candidatas = agrupar(legiveis, acervo, (await repo.lerAjustes(sql)).limiteEco);
    await marcar(id, { candidatas: sql.json(candidatas) });
    if (!candidatas.length) return encerrarVazia(id, 'O brainstorm não propôs nenhuma ideia hoje.');
    const chaves = new Set(candidatas.map((c) => c.chave));
    const sufVoto = escolherSufixo([descreverCandidatas(candidatas)], novoSufixo());
    const votos = await cadaMembro(600, (m) => montarVoto(m, candidatas, ajustes.maxIdeiasDebate, ajustes.contextoDono, sufVoto), (d) => ({ votos: lerVoto(d, chaves, ajustes.maxIdeiasDebate), iguais: lerIguais(d, chaves) }));
    await gravarCustoBs();
    const iguais = votos.map((v) => v.valor?.iguais ?? []);
    const escolhidas = apurar(candidatas, votos.map((v) => v.valor?.votos ?? []), ajustes.maxIdeiasDebate, iguais);
    if (!escolhidas.length) return encerrarVazia(id, 'Nenhuma ideia recebeu voto para debate hoje.');

    // ---- 3. Debater: uma sala por ideia, todas ao mesmo tempo (a fila do cliente segura o max_paralelo) ----
    await marcar(id, { estado: 'debatendo' });
    const porChave = new Map(candidatas.map((c) => [c.chave, c]));
    const abertos: { chave: string; titulo: string; salaId: number }[] = [];
    for (const e of escolhidas) {
      const c = porChave.get(e.chave)!;
      const doAcervo = c.ideiaId ? acervo.find((a) => a.id === c.ideiaId) : undefined;
      const citados = c.itens.map((i) => itemDoDia.get(i)).filter((i): i is ItemDia => !!i);
      const salaId = await repo.criarSala(sql, {
        titulo: `Rodada de ${dia} · ${c.titulo}`.slice(0, 200),
        rodadas: ajustes.rodadasDiaria,
        assuntos: [
          { titulo: 'Ideia em debate', texto: doAcervo ? descreverAcervo([doAcervo]) : `${c.titulo}\n${c.descricao}` },
          { titulo: 'Itens do dia que a sustentam', texto: citados.length ? descreverItens(citados) : '(nenhum item do dia foi citado para esta ideia)' },
        ],
        membros,
      });
      await sql`INSERT INTO rodada_fio (rodada_id, chave, ideia_id, titulo, votos, sala_id) VALUES (${id}, ${c.chave}, ${c.ideiaId}, ${c.titulo}, ${e.votos}, ${salaId})`;
      abertos.push({ chave: c.chave, titulo: c.titulo, salaId });
    }
    await Promise.all(abertos.map((f) => executor.iniciar(f.salaId)));
    await Promise.all(abertos.map((f) => executor.ocioso(f.salaId)));

    const fios: Fio[] = [];
    for (const f of abertos) {
      const falas = await repo.listarFalas(sql, f.salaId);
      const boas = falas.filter((x) => x.estado === 'ok' || x.estado === 'cortada').map((x) => ({ autor: x.autorNome, texto: x.texto }));
      const falhou = falas.at(-1)?.estado === 'falhou' || !boas.length;
      await sql`UPDATE rodada_fio SET estado = ${falhou ? 'falhou' : 'ok'} WHERE rodada_id = ${id} AND chave = ${f.chave}`;
      if (!falhou) fios.push({ chave: f.chave, titulo: f.titulo, falas: boas });
    }
    if (!fios.length) throw new Error('todos os debates pararam por falha da IA');

    // ---- 4. Convergir: nota por ideia, depois o curador ----
    await marcar(id, { estado: 'convergindo' });
    const debatidas = candidatas.filter((c) => fios.some((f) => f.chave === c.chave));
    const chavesFio = new Set(fios.map((f) => f.chave));
    const textosFim = [textoItens, textoAcervo, descreverCandidatas(debatidas), ...fios.flatMap((f) => f.falas.map((x) => x.texto))];
    const sufNotas = escolherSufixo(textosFim, novoSufixo());
    const porMembro = await cadaMembro(1500, (m) => montarNotas(m, fios, debatidas, ajustes.contextoDono, sufNotas), (d) => lerNotas(d, chavesFio));
    await gravarCustoBs();
    const notas: NotaMembro[] = fios.flatMap((f) =>
      porMembro.flatMap((n) => (n.valor ?? []).filter((x) => x.chave === f.chave).map((x) => ({ ...x, membro: n.membro }))),
    );
    for (const n of notas) {
      await sql`INSERT INTO rodada_nota (rodada_id, chave, membro, nota, motivo) VALUES (${id}, ${n.chave}, ${n.membro}, ${n.nota}, ${n.motivo}) ON CONFLICT DO NOTHING`;
    }

    // O motivo de uma nota é texto de IA que viu o sufixo anterior: confere de novo antes de montar o curador.
    const sufCur = escolherSufixo([...textosFim, ...notas.map((n) => n.motivo)], sufNotas);
    let cur;
    try {
      cur = await chamarJSON(
        cliente,
        { modelo: modelos.forte, raciocinio: true, maxTokens: 16_000,
          mensagens: montarCurador({ fios, notas, candidatas: debatidas, itens: doDia, acervo, contexto: ajustes.contextoDono, sufixo: sufCur }) },
        (d) => validarCurador(d, new Map(acervo.map((i) => [i.id, i.estado])), idsDoDia, titulosAbertos),
      );
    } catch (e) {
      if (e instanceof ErroJSON) await marcar(id, { custo_curador: await custo(e.uso, modelos.forte) });
      throw new Error(`curador falhou: ${(e as Error).message}`);
    }
    const custoCurador = await custo(cur.uso, modelos.forte);
    // O acervo e a marca "pronta" valem juntos: se a marca falhar, o acervo volta atrás e o refazer não duplica nada.
    await aplicarCurador(sql, id, cur.valor, async (tx, aplicado) => {
      const relatorio: Relatorio = { texto: cur.valor.relatorio, contagens: aplicado.contagens, destaques: aplicado.destaques, notas, descartes: cur.valor.descartes };
      await tx`UPDATE rodada SET estado = 'pronta', concluida_em = ${new Date()}, custo_curador = ${custoCurador}, relatorio = ${tx.json(relatorio as never)} WHERE id = ${id}`;
      // As propostas novas que ficaram fora do debate vão para a fila de análise contínua (src/fila/fila.ts).
      for (const c of naoDebatidas(candidatas, escolhidas.map((e) => e.chave), iguais)) {
        await tx`INSERT INTO fila_analise (rodada_id, chave, titulo, descricao, itens)
          VALUES (${id}, ${c.chave}, ${c.titulo}, ${c.descricao}, ${tx.json(c.itens)}) ON CONFLICT DO NOTHING`;
      }
    });
    // Depois da transação: a rodada já está pronta, e uma falha ao pedir o ranking não pode mudar isso.
    try {
      await dep.ranking?.pedir('rodada');
    } catch (e) {
      console.error(`Rodada ${id}: não consegui pedir o ranking do acervo:`, e);
    }
  }

  /** A rodada e os fios que ainda debatiam falham juntos: nada fica "debatendo" para sempre. */
  async function marcarFalhou(id: number, motivo: string) {
    await sql.begin(async (tx) => {
      await tx`UPDATE rodada SET estado = 'falhou', motivo = ${motivo}, concluida_em = now() WHERE id = ${id}`;
      await tx`UPDATE rodada_fio SET estado = 'falhou' WHERE rodada_id = ${id} AND estado = 'debatendo'`;
    });
  }

  function disparar(id: number) {
    const p = processar(id)
      .then(() => {})
      .catch((e) => marcarFalhou(id, String((e as Error).message).slice(0, 500)))
      // Último recurso: se até gravar a falha der erro, a tarefa de fundo não pode rejeitar solta (o Node derrubaria o app).
      .catch((e) => console.error(`Rodada ${id}: não consegui gravar a falha da rodada:`, e))
      .finally(() => {
        if (trabalhos.get(id) === p) trabalhos.delete(id);
      });
    trabalhos.set(id, p);
  }

  return {
    async diaria(): Promise<{ rodada: Rodada; nova: boolean }> {
      const dia = diaSaoPaulo(agora());
      const [criada] = await sql`INSERT INTO rodada (dia) VALUES (${dia}) ON CONFLICT (dia) DO NOTHING RETURNING id`;
      if (criada) {
        disparar(Number(criada.id));
        return { rodada: await ler(Number(criada.id)), nova: true };
      }
      const [existente] = await sql`SELECT id, estado FROM rodada WHERE dia = ${dia}`;
      const id = Number(existente.id);
      if (existente.estado === 'falhou') {
        // Reivindica o refazer numa instrução só: de duas chamadas ao mesmo tempo, só uma ganha. O teto de tentativas segura a causa que não passa (sem crédito, modelo que recusa).
        const [ganha] = await sql`
          UPDATE rodada SET estado = 'triando', motivo = NULL, candidatas = '[]'::jsonb, relatorio = NULL, concluida_em = NULL, criada_em = now(), tentativas = tentativas + 1
          WHERE id = ${id} AND estado = 'falhou' AND tentativas < ${MAX_TENTATIVAS_DIA} RETURNING id`;
        if (ganha) {
          // Refaz do zero: os fios da tentativa anterior saem (as notas vão junto, por cascata); as salas ficam, como registro.
          await sql`DELETE FROM rodada_fio WHERE rodada_id = ${id}`;
          const rodada = await ler(id);
          disparar(id);
          return { rodada, nova: true };
        }
      }
      return { rodada: await ler(id), nova: false };
    },
    async ultima(): Promise<Rodada | null> {
      const [l] = await sql`SELECT *, dia::text dia_txt FROM rodada ORDER BY dia DESC LIMIT 1`;
      return l ? paraRodada(l, await fiosDe(Number(l.id))) : null;
    },
    async recuperar(): Promise<number> {
      return sql.begin(async (tx) => {
        const presas = await tx`
          UPDATE rodada SET estado = 'falhou', motivo = 'o app reiniciou no meio da rodada', concluida_em = now()
          WHERE estado IN ('triando', 'divergindo', 'debatendo', 'convergindo') RETURNING id`;
        if (presas.length) await tx`UPDATE rodada_fio SET estado = 'falhou' WHERE estado = 'debatendo' AND rodada_id IN ${tx(presas.map((p) => p.id))}`;
        // Rodadas que já tinham falhado antes desta versão e deixaram fio debatendo para trás.
        await tx`UPDATE rodada_fio SET estado = 'falhou' WHERE estado = 'debatendo' AND rodada_id IN (SELECT id FROM rodada WHERE estado = 'falhou')`;
        return presas.length;
      });
    },
    async aguardar(id: number) {
      await trabalhos.get(id);
    },
  };
}
