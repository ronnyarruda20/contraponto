// test/fila.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { gravarItens, validarEntrada } from '../src/externo/entrada.js';
import { criarFila } from '../src/fila/fila.js';
import { criarExecutor } from '../src/sala/executor.js';
import { gravarAjustesFila, lerAjustesFila, prenderFila } from '../src/web/ajustes.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada } from './ajuda/clienteRodada.js';

let sql: Sql;
beforeAll(async () => {
  sql = await bancoDeTeste();
  // Preço cheio por milhão: flash 1 entrada / 2 saída; pro 2 / 4. Cada chamada falsa usa 100 de entrada e 50 de saída.
  await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day'), ('deepseek-v4-pro', 2, 0.2, 4, now() - interval '1 day')`;
});
afterAll(() => sql.end());

const modelos = { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' };
// Segunda 12:00 UTC: fora do pico (fator 0,5).
const T = new Date('2026-12-21T12:00:00Z');
const min = (n: number) => new Date(T.getTime() + n * 60_000);

function montar(
  cli = clienteRodada(), agora = () => T,
  op: { forte?: string; executor?: ReturnType<typeof criarExecutor>; ranking?: { pedir(origem: 'fila'): Promise<void> } } = {},
) {
  const executor = op.executor ?? criarExecutor({ sql, cliente: cli, agora, modeloRelator: 'deepseek-v4-pro' });
  return { fila: criarFila({ sql, cliente: cli, executor, modelos: { ...modelos, forte: op.forte ?? modelos.forte }, agora, ...(op.ranking ? { ranking: op.ranking } : {}) }), executor, cli };
}
const ligar = (intervaloMin = 15, tetoUsdDia = 1) => gravarAjustesFila(sql, { ligada: true, intervaloMin, tetoUsdDia });
async function enfileirar(titulo: string, itens: number[] = []) {
  const [l] = await sql`INSERT INTO fila_analise (chave, titulo, descricao, itens) VALUES (${`c${Math.floor(Math.random() * 1e9)}`}, ${titulo}, ${`descrição de ${titulo}`}, ${sql.json(itens)}) RETURNING id`;
  return Number(l.id);
}
const item = async (id: number) => (await sql`SELECT * FROM fila_analise WHERE id = ${id}`)[0];
async function chegam(...ids: string[]) {
  const v = validarEntrada({ origem: 'coletor', itens: ids.map((id) => ({ id_origem: id, fonte: 'hn', tema: 'dinheiro', titulo: `Item ${id}`, resumo: `resumo ${id}` })) });
  if ('erro' in v) throw new Error(v.erro);
  await gravarItens(sql, v.origem, v.itens);
  return (await sql`SELECT id FROM item_externo WHERE id_origem IN ${sql(ids)} ORDER BY id`).map((l) => Number(l.id));
}
const curadorCria = (titulo: string) => (user: string) => {
  const it = Number(user.match(/\[item #(\d+)\]/)?.[1]);
  return { relatorio: `Nasceu ${titulo}.`, destaques: ['n1'], operacoes: [{ op: 'criar', ref: 'n1', titulo, descricao: 'D', teste: 'falar com 5 donos', motivo: `item ${it}`, itens: Number.isFinite(it) ? [it] : [], relacoes: [] }] };
};

beforeEach(async () => {
  await sql`DELETE FROM fila_analise`;
  await sql`DELETE FROM rodada`;
  await gravarAjustesFila(sql, { ligada: false, intervaloMin: 15, tetoUsdDia: 1 });
  await repo.gravarTexto(sql, 'fila_motivo_parada', '');
  // Os testes do Plano 8 tratam da fila sem a revisão do ranking (Plano 10, em filaRevisao.test.ts).
  await repo.gravarTexto(sql, 'fila_rever_ranking', '0');
});

describe('tick: por que não começa', () => {
  it('desligada: não começa e não chama a IA', async () => {
    await enfileirar('A');
    const { fila, cli } = montar();
    expect(await fila.tick()).toBe('desligada');
    expect(cli.chamadas).toEqual({ triagem: 0, divergir: 0, votos: 0, falas: 0, notas: 0, curador: 0 });
  });

  it('já há item analisando', async () => {
    await ligar();
    const id = await enfileirar('A');
    await enfileirar('B');
    await sql`UPDATE fila_analise SET estado = 'analisando', iniciada_em = ${min(-60)} WHERE id = ${id}`;
    expect(await montar().fila.tick()).toBe('já há uma análise em andamento');
  });

  it('rodada diária em andamento', async () => {
    await ligar();
    await enfileirar('A');
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-21', 'debatendo')`;
    const { fila } = montar();
    expect(await fila.tick()).toBe('rodada diária em andamento');
    expect((await fila.estado()).motivoParada).toBe('rodada diária em andamento');
  });

  it('intervalo: conta do último início, com o relógio injetado', async () => {
    await ligar(15);
    const feito = await enfileirar('Feito');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${min(-10)}, concluida_em = now() WHERE id = ${feito}`;
    await enfileirar('A');
    const { fila } = montar();
    expect(await fila.tick()).toBe('esperando o intervalo');
    const e = await fila.estado();
    expect(e.motivoParada).toBeNull();
    expect(e.proximaEm).toBe(min(5).toISOString());
    // 16 minutos depois do último início já pode.
    const depois = montar(clienteRodada({ curador: curadorCria('Ideia do intervalo') }), () => min(6));
    expect(await depois.fila.tick()).toBe('iniciou');
    await depois.fila.aguardar();
  });

  it('teto: soma o gasto de hoje em São Paulo; o de ontem não conta', async () => {
    await ligar(15, 1);
    // 02:30 UTC do dia 22 = 23:30 do dia 21 em São Paulo.
    const agora = () => new Date('2026-12-22T02:30:00Z');
    const hoje = await enfileirar('Hoje');
    const ontem = await enfileirar('Ontem');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = '2026-12-21T12:00:00Z', concluida_em = now(), custo_usd = 0.6 WHERE id = ${hoje}`;
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = '2026-12-21T02:00:00Z', concluida_em = now(), custo_usd = 5 WHERE id = ${ontem}`;
    const espera = await enfileirar('Espera');
    const { fila } = montar(clienteRodada(), agora);
    expect((await fila.estado()).gastoHojeUsd).toBeCloseTo(0.6);
    await sql`UPDATE fila_analise SET custo_usd = 1 WHERE id = ${hoje}`;
    expect(await fila.tick()).toBe('teto do dia atingido');
    expect(await fila.estado()).toMatchObject({ motivoParada: 'teto do dia atingido', proximaEm: null, gastoHojeUsd: 1 });
    expect((await item(espera)).estado).toBe('aguardando');
  });

  it('sem preço de um modelo: não começa, porque o teto não teria como ser conferido', async () => {
    await ligar();
    await enfileirar('A');
    expect(await montar(clienteRodada(), () => T, { forte: 'modelo-sem-preco' }).fila.tick()).toMatch(/sem preço cadastrado para modelo-sem-preco/);
  });

  it('fila vazia', async () => {
    await ligar();
    const { fila } = montar();
    expect(await fila.tick()).toBe('fila vazia');
    expect((await fila.estado()).motivoParada).toBe('fila vazia');
  });
});

describe('análise', () => {
  it('completa: abre a sala, dá nota, cura, põe a ideia no acervo e grava nota e custo', async () => {
    await ligar();
    const [i1, i2] = await chegam('fa1', 'fa2');
    const id = await enfileirar('Revenda de kit escolar', [i1, i2, 999_999]);
    await enfileirar('Depois');
    const { fila, cli } = montar(clienteRodada({ curador: curadorCria('Kit escolar por assinatura') }));
    expect(await fila.tick()).toBe('iniciou');
    // Enquanto analisa, outro tick não começa outra.
    expect(await fila.tick()).toBe('já há uma análise em andamento');
    await fila.aguardar();

    const l = await item(id);
    expect(l).toMatchObject({ estado: 'ok', tentativas: 1, motivo: null });
    expect(Number(l.nota_media)).toBe(7);
    expect(l.resultado).toMatchObject({ texto: 'Nasceu Kit escolar por assinatura.', contagens: { nasceram: 1 }, destaques: [{ titulo: 'Kit escolar por assinatura' }] });
    expect(l.resultado.notas).toHaveLength(3);
    const sala = (await repo.lerSala(sql, Number(l.sala_id)))!;
    expect(sala.titulo).toBe('Fila · Revenda de kit escolar');
    expect(sala.membros.map((m) => m.nome)).toEqual(['Caçador', 'Cético', 'Pragmático']);
    expect(sala.assuntos.map((a) => a.titulo)).toEqual(['Ideia em debate', 'Itens do dia que a sustentam']);
    expect(sala.assuntos[0].texto).toBe('Revenda de kit escolar\ndescrição de Revenda de kit escolar');
    expect(sala.assuntos[1].texto).toContain('resumo fa2');
    expect(cli.chamadas).toMatchObject({ falas: 6, notas: 3, curador: 1 });

    const [ideia] = await sql`SELECT id FROM ideia WHERE titulo = 'Kit escolar por assinatura'`;
    expect(ideia).toBeTruthy();
    expect((await sql`SELECT rodada_id FROM ideia_evento WHERE ideia_id = ${ideia.id}`).map((e) => e.rodada_id)).toEqual([null]);

    // Custo = falas + sínteses da sala (do banco) + 3 notas (flash) + curador (pro), a meio preço fora do pico.
    const [s] = await sql`SELECT (SELECT sum(custo_usd) FROM fala WHERE sala_id = ${l.sala_id}) f, (SELECT sum(custo_usd) FROM sala_sintese WHERE sala_id = ${l.sala_id}) x`;
    const notas = 3 * ((100 * 1 + 50 * 2) / 1e6) * 0.5;
    const curador = ((100 * 2 + 50 * 4) / 1e6) * 0.5;
    expect(Number(s.f)).toBeGreaterThan(0);
    expect(Number(l.custo_usd)).toBeCloseTo(Number(s.f) + Number(s.x ?? 0) + notas + curador, 12);

    const e = await fila.estado();
    expect(e.atual).toBeNull();
    expect(e.recentes[0]).toEqual({
      id, titulo: 'Revenda de kit escolar', estado: 'ok', salaId: Number(l.sala_id), notaMedia: 7, resumo: 'Nasceu Kit escolar por assinatura.', concluidaEm: new Date(l.concluida_em).toISOString(),
      tipo: 'nova', ideiaId: null, foco: null,
    });
    expect(e.gastoHojeUsd).toBeCloseTo(Number(l.custo_usd), 12);
    expect(e.aguardando).toEqual({ total: 1, itens: [{ id: id + 1, titulo: 'Depois', tipo: 'nova', ideiaId: null, foco: null }] });
    expect(e.proximaEm).toBe(min(15).toISOString());
  });

  it('falha da IA no debate: item falhou com motivo e custo, sem nova tentativa', async () => {
    await ligar();
    const id = await enfileirar('Debate que cai');
    const { fila, cli } = montar(clienteRodada({ falhaFala: () => true }));
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const l = await item(id);
    expect(l.estado).toBe('falhou');
    expect(l.motivo).toMatch(/falha da IA: erro na API da DeepSeek/);
    expect(l.custo_usd).not.toBeNull();
    expect(cli.chamadas.notas + cli.chamadas.curador).toBe(0);
    // Não volta para a fila: o próximo tick (depois do intervalo) não acha nada.
    expect(await montar(clienteRodada(), () => min(30)).fila.tick()).toBe('fila vazia');
    expect((await fila.estado()).recentes[0]).toMatchObject({ id, estado: 'falhou', resumo: l.motivo });
  });

  it('curador fora do formato: falhou, acervo intacto e o custo até ali gravado', async () => {
    await ligar();
    const antes = (await sql`SELECT count(*)::int n FROM ideia`)[0].n;
    const id = await enfileirar('Curador que erra');
    const { fila } = montar(clienteRodada({ curador: () => 'não é json' }));
    await fila.tick();
    await fila.aguardar();
    const l = await item(id);
    expect(l).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/^curador falhou/) });
    expect((await sql`SELECT count(*)::int n FROM ideia`)[0].n).toBe(antes);
    const [s] = await sql`SELECT sum(custo_usd) f FROM fala WHERE sala_id = ${l.sala_id}`;
    // Falas + notas + duas tentativas do curador (a do formato), pelo menos.
    expect(Number(l.custo_usd)).toBeGreaterThan(Number(s.f) + 2 * ((100 * 2 + 50 * 4) / 1e6) * 0.5);
  });

  it('erro inesperado no executor não rejeita solto: o item falha', async () => {
    await ligar();
    const id = await enfileirar('Executor quebrado');
    const cli = clienteRodada();
    const real = criarExecutor({ sql, cliente: cli, agora: () => T });
    const quebrado = { ...real, iniciar: () => Promise.reject(new Error('quebrou ao iniciar')) };
    const { fila } = montar(cli, () => T, { executor: quebrado });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect(await item(id)).toMatchObject({ estado: 'falhou', motivo: 'quebrou ao iniciar' });
  });

  it('três falhas seguidas desligam a fila sozinha; ligar de novo zera o motivo e a conta', async () => {
    await ligar(5);
    const ids = [await enfileirar('F1'), await enfileirar('F2'), await enfileirar('F3'), await enfileirar('F4'), await enfileirar('F5')];
    const cli = clienteRodada({ curador: () => 'não é json' });
    let agora = T;
    const { fila } = montar(cli, () => agora);
    for (let i = 0; i < 3; i++) {
      agora = min(10 * i);
      expect(await fila.tick()).toBe('iniciou');
      await fila.aguardar();
    }
    expect((await lerAjustesFila(sql)).ligada).toBe(false);
    const motivo = /^desligada sozinha depois de 3 falhas seguidas: curador falhou/;
    expect((await fila.estado()).motivoParada).toMatch(motivo);
    agora = min(60);
    expect(await fila.tick()).toMatch(motivo);
    expect((await item(ids[3])).estado).toBe('aguardando');
    const chamadas = cli.chamadas.curador;

    // O dono liga de novo: o motivo some e uma falha só não desliga outra vez.
    await ligar(5);
    expect((await fila.estado()).motivoParada).toBeNull();
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await item(ids[3])).estado).toBe('falhou');
    expect((await lerAjustesFila(sql)).ligada).toBe(true);
    expect(cli.chamadas.curador).toBe(chamadas + 2);
  });

  it('um ok no meio zera a sequência de falhas', async () => {
    await ligar(5);
    for (const t of ['A', 'B', 'C', 'D']) await enfileirar(t);
    let n = 0;
    // Cada falha gasta duas chamadas do curador (a do formato): a 3ª chamada é a do item B. Falha, ok, falha, falha.
    const cli = clienteRodada({ curador: (u) => (++n === 3 ? curadorCria(`Ideia ok ${n}`)(u) : 'não é json') });
    let agora = T;
    const { fila } = montar(cli, () => agora);
    for (let i = 0; i < 4; i++) {
      agora = min(10 * i);
      expect(await fila.tick()).toBe('iniciou');
      await fila.aguardar();
    }
    expect((await sql`SELECT estado FROM fila_analise ORDER BY id`).map((l) => l.estado)).toEqual(['falhou', 'ok', 'falhou', 'falhou']);
    expect((await lerAjustesFila(sql)).ligada).toBe(true);
  });
});

describe('pedido de ranking', () => {
  it('item ok em que o curador mudou o acervo pede ranking da fila, depois de gravar o item', async () => {
    await ligar();
    const id = await enfileirar('Muda o acervo');
    const pedidos: string[] = [];
    const ranking = { pedir: async (o: 'fila') => { pedidos.push(`${o}:${(await item(id)).estado}`); } };
    const { fila } = montar(clienteRodada({ curador: curadorCria('Ideia que pede ranking') }), () => T, { ranking });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect(pedidos).toEqual(['fila:ok']);
  });

  it('item ok sem mudança no acervo não pede; item que falha também não', async () => {
    await ligar(5);
    const semMudanca = await enfileirar('Nada muda');
    const quebra = await enfileirar('Curador quebra');
    const pedidos: string[] = [];
    const ranking = { pedir: async (o: 'fila') => { pedidos.push(o); } };
    let n = 0;
    let agora = T;
    const cli = clienteRodada({ curador: () => (++n === 1 ? { relatorio: 'Nada mudou.', operacoes: [] } : 'não é json') });
    const { fila } = montar(cli, () => agora, { ranking });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await item(semMudanca)).estado).toBe('ok');
    agora = min(10);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await item(quebra)).estado).toBe('falhou');
    expect(pedidos).toEqual([]);
  });

  it('erro ao pedir o ranking não muda o item', async () => {
    await ligar();
    const id = await enfileirar('Pedido quebra');
    const ranking = { pedir: async () => { throw new Error('banco caiu ao pedir'); } };
    const { fila } = montar(clienteRodada({ curador: curadorCria('Ideia do pedido que quebra') }), () => T, { ranking });
    await fila.tick();
    await fila.aguardar();
    expect(await item(id)).toMatchObject({ estado: 'ok', motivo: null });
  });
});

describe('correções da revisão', () => {
  it('item preso em analisando sem trabalho neste processo: o tick aplica a regra do recuperar', async () => {
    await ligar(5);
    const id = await enfileirar('Preso');
    // Erro cuja mensagem não dá para ler: até gravar a falha dá errado e o item fica "analisando".
    const ruim = {};
    Object.defineProperty(ruim, 'message', { get() { throw new Error('mensagem ilegível'); } });
    const cli = clienteRodada();
    const real = criarExecutor({ sql, cliente: cli, agora: () => T });
    const quebrado = { ...real, iniciar: () => Promise.reject(ruim) };
    let agora = T;
    const { fila } = montar(cli, () => agora, { executor: quebrado });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await item(id)).estado).toBe('analisando');
    // Primeira vez: volta para a fila (o intervalo ainda segura o recomeço).
    expect(await fila.tick()).toBe('esperando o intervalo');
    expect(await item(id)).toMatchObject({ estado: 'aguardando', tentativas: 1 });
    agora = min(10);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect(await item(id)).toMatchObject({ estado: 'analisando', tentativas: 2 });
    // Segunda vez: falha, e o próximo tick já não acha nada.
    agora = min(20);
    expect(await fila.tick()).toBe('fila vazia');
    expect(await item(id)).toMatchObject({ estado: 'falhou', motivo: 'a análise parou sem conseguir gravar o resultado' });
  });

  it('item analisando de outra instância não é mexido pelo tick', async () => {
    await ligar();
    const id = await enfileirar('De outro processo');
    await sql`UPDATE fila_analise SET estado = 'analisando', tentativas = 1, iniciada_em = ${min(-60)} WHERE id = ${id}`;
    expect(await montar().fila.tick()).toBe('já há uma análise em andamento');
    expect((await item(id)).estado).toBe('analisando');
  });

  it('com análise em andamento, motivoParada só vem preenchido se a fila estiver desligada', async () => {
    await ligar();
    const id = await enfileirar('Atual');
    await sql`UPDATE fila_analise SET estado = 'analisando', iniciada_em = ${min(-1)} WHERE id = ${id}`;
    const { fila } = montar();
    expect(await fila.estado()).toMatchObject({ atual: { id }, motivoParada: null, aguardando: { total: 0 } });
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-21', 'debatendo')`;
    expect((await fila.estado()).motivoParada).toBeNull();
    await gravarAjustesFila(sql, { ligada: false, intervaloMin: 15, tetoUsdDia: 1 });
    expect((await fila.estado()).motivoParada).toBe('desligada');
  });

  it('nota que falha com erro da API: o gasto das outras notas, que ainda estavam no ar, entra no custo', async () => {
    await ligar();
    const id = await enfileirar('Nota que cai');
    const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    const cli = clienteRodada({
      notaBrainstorm: async (membro, user) => {
        if (membro === 'Cético') throw new Error('api caiu na nota');
        await espera(80);
        return { notas: [...user.matchAll(/^Debate de \[(\w+)\]:/gm)].map((m) => ({ ideia: m[1], nota: 7, motivo: 'ok' })) };
      },
    });
    const { fila } = montar(cli);
    await fila.tick();
    await fila.aguardar();
    const l = await item(id);
    expect(l).toMatchObject({ estado: 'falhou', motivo: 'api caiu na nota' });
    const [s] = await sql`SELECT (SELECT sum(custo_usd) FROM fala WHERE sala_id = ${l.sala_id}) f, (SELECT sum(custo_usd) FROM sala_sintese WHERE sala_id = ${l.sala_id}) x`;
    const duasNotas = 2 * ((100 * 1 + 50 * 2) / 1e6) * 0.5;
    expect(Number(l.custo_usd)).toBeCloseTo(Number(s.f) + Number(s.x ?? 0) + duasNotas, 12);
  });

  it('dois ticks ao mesmo tempo na mesma instância: só um começa', async () => {
    await ligar();
    await enfileirar('A');
    await enfileirar('B');
    const { fila } = montar(clienteRodada({ curador: curadorCria('Ideia do tick duplo') }));
    const r = await Promise.all([fila.tick(), fila.tick()]);
    expect(r.filter((x) => x === 'iniciou')).toHaveLength(1);
    expect((await sql`SELECT count(*)::int n FROM fila_analise WHERE estado = 'analisando'`)[0].n).toBe(1);
    await fila.aguardar();
  });

  it('dois ticks ao mesmo tempo em duas instâncias sobre o mesmo banco: só um começa', async () => {
    await ligar();
    await enfileirar('A');
    await enfileirar('B');
    const um = montar(clienteRodada({ curador: curadorCria('Ideia da instância um') })).fila;
    const dois = montar(clienteRodada({ curador: curadorCria('Ideia da instância dois') })).fila;
    const r = await Promise.all([um.tick(), dois.tick()]);
    expect(r.filter((x) => x === 'iniciou')).toHaveLength(1);
    expect((await sql`SELECT count(*)::int n FROM fila_analise WHERE estado = 'analisando'`)[0].n).toBe(1);
    await Promise.all([um.aguardar(), dois.aguardar()]);
  });
});

describe('com a revisão do ranking ligada (o padrão de produção)', () => {
  beforeEach(async () => {
    await repo.gravarTexto(sql, 'fila_rever_ranking', '1');
    await sql`DELETE FROM ranking`;
    // Um ranking pronto e recente, com uma ideia que poderia ser revista: a revisão não pode passar na frente de nada.
    const [i] = await sql`INSERT INTO ideia (titulo, descricao, teste) VALUES (${`Ideia ranqueada ${Math.random()}`}, 'd', 't') RETURNING id`;
    const [r] = await sql`INSERT INTO ranking (origem, estado, criado_em, concluido_em) VALUES ('rodada', 'pronto', ${min(-120)}, ${min(-120)}) RETURNING id`;
    const notas = { pagador: 5, tamanho: 5, diferencial: 5, teste: 5, encaixe: 5 };
    await sql`INSERT INTO ranking_ideia (ranking_id, ideia_id, posicao, pontos, criterios, por_membro) VALUES (${r.id}, ${i.id}, 1, 50, ${sql.json(notas)}, ${sql.json([])})`;
  });

  it('intervalo: conta do último início e, passado, analisa a proposta nova (não uma revisão)', async () => {
    await ligar(15);
    const feito = await enfileirar('Feito');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${min(-10)}, concluida_em = now() WHERE id = ${feito}`;
    const a = await enfileirar('A');
    const { fila } = montar();
    expect(await fila.tick()).toBe('esperando o intervalo');
    expect((await fila.estado()).proximaEm).toBe(min(5).toISOString());
    const depois = montar(clienteRodada({ curador: curadorCria('Ideia do intervalo com revisão') }), () => min(6));
    expect(await depois.fila.tick()).toBe('iniciou');
    await depois.fila.aguardar();
    expect((await item(a)).estado).toBe('ok');
    expect((await sql`SELECT count(*)::int n FROM fila_analise WHERE tipo = 'revisao'`)[0].n).toBe(0);
  });

  it('teto: segura a proposta e a revisão', async () => {
    await ligar(15, 1);
    const hoje = await enfileirar('Hoje');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${min(-60)}, concluida_em = now(), custo_usd = 1 WHERE id = ${hoje}`;
    const espera = await enfileirar('Espera');
    const { fila } = montar();
    expect(await fila.tick()).toBe('teto do dia atingido');
    expect((await item(espera)).estado).toBe('aguardando');
    await sql`DELETE FROM fila_analise WHERE id = ${espera}`;
    expect(await fila.tick()).toBe('teto do dia atingido');
    expect((await sql`SELECT count(*)::int n FROM fila_analise WHERE tipo = 'revisao'`)[0].n).toBe(0);
  });
});

describe('recuperar', () => {
  it('na primeira vez o item volta para a fila; na segunda, falha. O gasto da sala interrompida fica no item', async () => {
    const id = await enfileirar('Interrompida');
    const salaId = await repo.criarSala(sql, { titulo: 'Fila · Interrompida', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: [] });
    await repo.gravarFala(sql, { salaId, autorTipo: 'sistema', salaMembroId: null, texto: 'x', custoUsd: 0.01 });
    await sql`UPDATE fila_analise SET estado = 'analisando', tentativas = 1, sala_id = ${salaId}, iniciada_em = ${T} WHERE id = ${id}`;
    const { fila } = montar();
    expect(await fila.recuperar()).toBe(1);
    expect(await item(id)).toMatchObject({ estado: 'aguardando', tentativas: 1 });
    expect(Number((await item(id)).custo_usd)).toBeCloseTo(0.01);

    // Segunda reivindicação (que zera sala_id) e nova queda antes de abrir a sala nova: a sala antiga não conta de novo.
    await sql`UPDATE fila_analise SET estado = 'analisando', tentativas = 2, sala_id = NULL WHERE id = ${id}`;
    expect(await fila.recuperar()).toBe(1);
    expect(await item(id)).toMatchObject({ estado: 'falhou', motivo: 'o app reiniciou no meio da análise' });
    expect(Number((await item(id)).custo_usd)).toBeCloseTo(0.01);
    expect(await fila.recuperar()).toBe(0);
  });

  it('a reivindicação zera a sala da tentativa anterior: queda antes da sala nova não soma a antiga duas vezes', async () => {
    await ligar();
    const id = await enfileirar('Duas quedas');
    const antiga = await repo.criarSala(sql, { titulo: 'Fila · Duas quedas', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: [] });
    await repo.gravarFala(sql, { salaId: antiga, autorTipo: 'sistema', salaMembroId: null, texto: 'x', custoUsd: 0.01 });
    // Estado depois do primeiro recuperar: de volta à fila, com o gasto da sala antiga já no item.
    await sql`UPDATE fila_analise SET tentativas = 1, sala_id = ${antiga}, custo_usd = 0.01, iniciada_em = ${min(-60)} WHERE id = ${id}`;
    // Segura a criação da sala nova: a análise reivindica o item e para antes de abrir a sala.
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    const trava = sql.begin(async (tx) => { await tx`LOCK TABLE sala IN EXCLUSIVE MODE`; travou(); await solto; });
    await travada;
    const { fila } = montar(clienteRodada({ falhaFala: () => true }));
    expect(await fila.tick()).toBe('iniciou');
    expect((await item(id)).sala_id).toBeNull();
    // O app "cai" aqui: a próxima subida recupera o item.
    expect(await montar().fila.recuperar()).toBe(1);
    expect(await item(id)).toMatchObject({ estado: 'falhou', motivo: 'o app reiniciou no meio da análise' });
    expect(Number((await item(id)).custo_usd)).toBeCloseTo(0.01);
    soltar();
    await trava;
    await fila.aguardar();
  });
});

describe('ajustes da fila', () => {
  const atual = { ligada: false, intervaloMin: 15, tetoUsdDia: 1, motivoParada: '', reverRanking: true };

  it('prende intervalo (5 a 1440) e teto (0,01 a 20); vazio ou ilegível mantém; só "1" liga', () => {
    expect(prenderFila({ fila_ligada: '1', fila_ligada_antes: '0', fila_intervalo_min: '3', fila_teto_usd_dia: '50' }, atual)).toEqual({ ligada: true, intervaloMin: 5, tetoUsdDia: 20, reverRanking: true });
    expect(prenderFila({ fila_intervalo_min: '2000', fila_teto_usd_dia: '0' }, atual)).toEqual({ ligada: false, intervaloMin: 1440, tetoUsdDia: 0.01, reverRanking: true });
    expect(prenderFila({ fila_ligada: 'on', fila_ligada_antes: '0', fila_intervalo_min: '', fila_teto_usd_dia: 'muito' }, atual)).toEqual({ ligada: false, intervaloMin: 15, tetoUsdDia: 1, reverRanking: true });
    expect(prenderFila({ fila_intervalo_min: '30.4', fila_teto_usd_dia: '0,5' }, atual)).toEqual({ ligada: false, intervaloMin: 30, tetoUsdDia: 0.5, reverRanking: true });
  });

  it('a caixa só liga ou desliga quando mudou desde que a página foi montada', () => {
    const ligadaNoBanco = { ...atual, ligada: true };
    // Igual ao de quando a página foi montada: vale o banco, nos dois sentidos.
    expect(prenderFila({ fila_ligada: '1', fila_ligada_antes: '1' }, atual).ligada).toBe(false);
    expect(prenderFila({ fila_ligada_antes: '0' }, ligadaNoBanco).ligada).toBe(true);
    // Sem o campo escondido (formulário de outra versão), nunca muda.
    expect(prenderFila({ fila_ligada: '1' }, atual).ligada).toBe(false);
    expect(prenderFila({}, ligadaNoBanco).ligada).toBe(true);
    // Mudou: vale a caixa.
    expect(prenderFila({ fila_ligada_antes: '1' }, ligadaNoBanco).ligada).toBe(false);
  });

  it('página montada com a fila ligada, fila desligada sozinha depois: salvar sem mexer na caixa não religa', async () => {
    const t = await appDeTeste(sql);
    await ligar();
    const p = await (await t.app.request('/ajustes', t.comSessao())).text();
    expect(p).toContain('name="fila_ligada_antes" value="1"');
    // Enquanto a página está aberta, a fila se desliga sozinha.
    await sql`UPDATE ajuste SET valor = '0' WHERE chave = 'fila_ligada'`;
    await repo.gravarTexto(sql, 'fila_motivo_parada', 'sem saldo na DeepSeek');
    const [{ valor: ligadaEm }] = await sql`SELECT valor FROM ajuste WHERE chave = 'fila_ligada_em'`;
    const f = new URLSearchParams({ contexto_dono: 'outro contexto', max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2', fila_form: '1', fila_ligada_antes: '1', fila_ligada: '1', fila_intervalo_min: '15', fila_teto_usd_dia: '1' });
    expect((await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: f }))).status).toBe(303);
    expect(await lerAjustesFila(sql)).toMatchObject({ ligada: false, motivoParada: 'sem saldo na DeepSeek' });
    expect((await sql`SELECT valor FROM ajuste WHERE chave = 'fila_ligada_em'`)[0].valor).toBe(ligadaEm);
  });

  it('a página grava a seção da fila; sem a seção no formulário, a fila não muda', async () => {
    const t = await appDeTeste(sql);
    await repo.gravarTexto(sql, 'fila_motivo_parada', 'sem saldo na DeepSeek');
    const p = await (await t.app.request('/ajustes', t.comSessao())).text();
    expect(p).toContain('Fila de análise');
    expect(p).toContain('name="fila_intervalo_min"');
    expect(p).toContain('sem saldo na DeepSeek');
    expect(p).toContain('name="fila_ligada_antes" value="0"');

    const f = new URLSearchParams({ contexto_dono: '', max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2', fila_form: '1', fila_ligada_antes: '0', fila_ligada: '1', fila_intervalo_min: '4', fila_teto_usd_dia: '2,5' });
    const r = await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: f }));
    expect(r.status).toBe(303);
    expect(await lerAjustesFila(sql)).toEqual({ ligada: true, intervaloMin: 5, tetoUsdDia: 2.5, motivoParada: '', reverRanking: false });

    const semSecao = new URLSearchParams({ contexto_dono: '', max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2' });
    await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: semSecao }));
    expect((await lerAjustesFila(sql)).ligada).toBe(true);

    // Caixa desmarcada desliga.
    const desliga = new URLSearchParams({ contexto_dono: '', max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2', fila_form: '1', fila_ligada_antes: '1', fila_intervalo_min: '5', fila_teto_usd_dia: '2.5' });
    await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: desliga }));
    expect((await lerAjustesFila(sql)).ligada).toBe(false);
  });

  it('a API de ajustes não liga a fila (só a página, com sessão)', async () => {
    const t = await appDeTeste(sql);
    const r = await t.app.request('/api/ajustes', t.comOperador({ method: 'PUT', body: JSON.stringify({ fila_ligada: 1 }) }));
    expect(r.status).toBe(400);
  });
});

describe('GET /api/fila', () => {
  it('401 sem sessão nem token', async () => {
    const t = await appDeTeste(sql);
    expect((await t.app.request('/api/fila')).status).toBe(401);
  });

  it('200 com o contrato, por sessão ou token de operador', async () => {
    // Hora fixa: 00:10 em São Paulo (03:10 UTC); o item de 20 minutos atrás é de ontem e não entra no gasto de hoje.
    const agora = new Date('2026-12-21T03:10:00Z');
    const antes = (m: number) => new Date(agora.getTime() - m * 60_000);
    const t = await appDeTeste(sql, { agora: () => agora });
    await ligar(15, 1);
    const feito = await enfileirar('Feita');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${antes(9)}, concluida_em = now(), nota_media = 6.3, custo_usd = 0.021,
      resultado = ${sql.json({ texto: 'texto do curador' })} WHERE id = ${feito}`;
    const ontem = await enfileirar('Ontem');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${antes(20)}, concluida_em = now() - interval '1 hour', custo_usd = 0.5 WHERE id = ${ontem}`;
    const caiu = await enfileirar('Caiu');
    await sql`UPDATE fila_analise SET estado = 'falhou', iniciada_em = ${antes(5)}, concluida_em = now() + interval '1 second', motivo = 'sem saldo na DeepSeek', custo_usd = 0 WHERE id = ${caiu}`;
    const atual = await enfileirar('Atual');
    await sql`UPDATE fila_analise SET estado = 'analisando', iniciada_em = ${antes(1)} WHERE id = ${atual}`;
    for (let i = 0; i < 12; i++) await enfileirar(`Espera ${i}`);

    const r = await t.app.request('/api/fila', t.comSessao());
    expect(r.status).toBe(200);
    const c = await r.json();
    expect(Object.keys(c).sort()).toEqual(['aguardando', 'atual', 'gastoHojeUsd', 'intervaloMin', 'ligada', 'motivoParada', 'proximaEm', 'recentes', 'reverRanking', 'tetoUsdDia']);
    expect(c).toMatchObject({ ligada: true, intervaloMin: 15, tetoUsdDia: 1, motivoParada: null });
    expect(c.gastoHojeUsd).toBeCloseTo(0.021);
    expect(c.proximaEm).toBe(new Date(agora.getTime() + 14 * 60_000).toISOString());
    expect(c.atual).toEqual({ id: atual, titulo: 'Atual', salaId: null, iniciadaEm: antes(1).toISOString(), tipo: 'nova', ideiaId: null, foco: null });
    expect(c.aguardando.total).toBe(12);
    expect(c.aguardando.itens).toHaveLength(10);
    expect(c.aguardando.itens[0]).toEqual({ id: atual + 1, titulo: 'Espera 0', tipo: 'nova', ideiaId: null, foco: null });
    expect(c.recentes).toEqual([
      { id: caiu, titulo: 'Caiu', estado: 'falhou', salaId: null, notaMedia: null, resumo: 'sem saldo na DeepSeek', concluidaEm: expect.any(String), tipo: 'nova', ideiaId: null, foco: null },
      { id: feito, titulo: 'Feita', estado: 'ok', salaId: null, notaMedia: 6.3, resumo: 'texto do curador', concluidaEm: expect.any(String), tipo: 'nova', ideiaId: null, foco: null },
      { id: ontem, titulo: 'Ontem', estado: 'ok', salaId: null, notaMedia: null, resumo: '', concluidaEm: expect.any(String), tipo: 'nova', ideiaId: null, foco: null },
    ]);
    expect((await t.app.request('/api/fila', t.comOperador())).status).toBe(200);
  });
});
