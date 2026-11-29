// test/rodada.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { lerEstadoSintese } from '../src/db/sintese.js';
import { gravarItens, validarEntrada } from '../src/externo/entrada.js';
import { criarRodadas, diaSaoPaulo } from '../src/rodada/rodada.js';
import { criarExecutor } from '../src/sala/executor.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada } from './ajuda/clienteRodada.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const modelos = { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' };
const SEM_CHAMADAS = { triagem: 0, divergir: 0, votos: 0, falas: 0, notas: 0, curador: 0 };

async function chegam(...ids: string[]) {
  const v = validarEntrada({ origem: 'coletor', itens: ids.map((id) => ({ id_origem: id, fonte: 'hn', tema: 'dinheiro', titulo: `Item ${id}`, resumo: 'r' })) });
  if ('erro' in v) throw new Error(v.erro);
  await gravarItens(sql, v.origem, v.itens);
}

function montar(cli: ReturnType<typeof clienteRodada>, dia: string) {
  const executor = criarExecutor({ sql, cliente: cli });
  return criarRodadas({ sql, cliente: cli, executor, modelos, agora: () => new Date(`${dia}T12:00:00Z`) });
}

describe('diaSaoPaulo', () => {
  it('usa o fuso de São Paulo', () => {
    expect(diaSaoPaulo(new Date('2026-12-02T02:30:00Z'))).toBe('2026-12-01');
    expect(diaSaoPaulo(new Date('2026-12-02T03:30:00Z'))).toBe('2026-12-02');
  });
});

describe('rodada diária', () => {
  it('dia completo: tria, propõe às cegas, vota, debate um fio por ideia, dá nota, cura e relata', async () => {
    await chegam('a', 'b', 'c');
    const cli = clienteRodada();
    const r = montar(cli, '2026-12-01');
    const { rodada, nova } = await r.diaria();
    expect(nova).toBe(true);
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('pronta');
    expect(u.itensConsiderados).toBe(3);
    expect(u.itensTriados).toHaveLength(2);
    expect(u.candidatas.map((c) => `${c.chave}:${c.autores.join('+')}`)).toEqual(['c1:Caçador', 'c2:Cético', 'c3:Pragmático']);
    expect(u.fios.map((f) => `${f.chave}:${f.estado}:${f.votos}`)).toEqual(['c1:ok:3', 'c2:ok:3', 'c3:ok:3']);
    expect(u.relatorio).toMatchObject({ texto: 'Uma ideia nova.', contagens: { nasceram: 1 }, destaques: [{ titulo: 'Ideia do dia' }] });
    expect(u.relatorio!.notas).toHaveLength(9);
    expect(u.relatorio!.notas[0]).toEqual({ chave: 'c1', membro: 'Caçador', nota: 7, motivo: 'vale o teste' });
    expect(u.custoTriagem).toBeNull(); // sem preço cadastrado
    const sala = (await repo.lerSala(sql, u.fios[0].salaId!))!;
    expect(sala.titulo).toBe('Rodada de 2026-12-01 · Ideia de Caçador');
    expect(sala.assuntos.map((a) => a.titulo)).toEqual(['Ideia em debate', 'Itens do dia que a sustentam']);
    expect(sala.assuntos[0].texto).toContain('vender diagnóstico pago');
    expect(sala.assuntos[1].texto).toContain('Por que entrou: sinal de demanda');
    const falas = await repo.listarFalas(sql, sala.id);
    expect(falas.map((f) => f.autorNome)).toEqual(['Caçador', 'Cético', 'Pragmático', 'Caçador', 'Cético', 'Pragmático']);
    expect((await sql`SELECT count(*)::int n FROM rodada_nota WHERE rodada_id = ${u.id}`)[0].n).toBe(9);
    expect(cli.chamadas).toEqual({ triagem: 1, divergir: 3, votos: 3, falas: 18, notas: 3, curador: 1 });
  });

  it('é idempotente no mesmo dia', async () => {
    const cli = clienteRodada();
    const r = montar(cli, '2026-12-01');
    const { rodada, nova } = await r.diaria();
    expect(nova).toBe(false);
    expect(rodada.estado).toBe('pronta');
    expect(cli.chamadas).toEqual(SEM_CHAMADAS);
  });

  it('sem item novo desde a última rodada: vazia, sem gastar', async () => {
    const cli = clienteRodada();
    const r = montar(cli, '2026-12-02');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect((await r.ultima())).toMatchObject({ estado: 'vazia', relatorio: { texto: expect.stringMatching(/nada novo/i) } });
    expect(cli.chamadas).toEqual(SEM_CHAMADAS);
  });

  it('triagem que não escolhe nada: vazia, sem brainstorm', async () => {
    await chegam('d');
    const cli = clienteRodada({ triagem: () => ({ escolhidos: [] }) });
    const r = montar(cli, '2026-12-03');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'vazia', fios: [], candidatas: [] });
    expect(cli.chamadas).toEqual({ ...SEM_CHAMADAS, triagem: 1 });
  });

  it('curador inválido: falhou, acervo intacto; chamar de novo refaz do zero e conclui', async () => {
    await chegam('e', 'f');
    const antes = (await sql`SELECT count(*)::int n FROM ideia`)[0].n;
    let quebrado = true;
    const cli = clienteRodada({ curador: () => (quebrado ? 'isso não é json' : { relatorio: 'ok', operacoes: [] }) });
    const r = montar(cli, '2026-12-04');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/curador/) });
    expect((await sql`SELECT count(*)::int n FROM ideia`)[0].n).toBe(antes);
    quebrado = false;
    const de_novo = await r.diaria();
    expect(de_novo.nova).toBe(true);
    expect(de_novo.rodada.fios).toEqual([]);
    await r.aguardar(de_novo.rodada.id);
    const u = (await r.ultima())!;
    expect(u).toMatchObject({ estado: 'pronta', itensConsiderados: 2 });
    // A ideia criada no dia 01 está no acervo e volta como candidata i<id>, ao lado das três propostas novas.
    expect(u.fios.map((f) => f.chave).sort()).toEqual(['c1', 'c2', 'c3', `i${u.fios.find((f) => f.ideiaId)!.ideiaId}`].sort());
  });

  it('recuperar marca como falhou o que ficou no meio', async () => {
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-05', 'debatendo')`;
    // Rodada que falhou antes desta versão e deixou um fio debatendo para trás.
    const [{ id: antiga }] = await sql`INSERT INTO rodada (dia, estado, motivo) VALUES ('2026-11-30', 'falhou', 'antiga') RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, estado) VALUES (${antiga}, 'c1', 'Presa', 1, 'debatendo')`;
    const r = montar(clienteRodada(), '2026-12-05');
    expect(await r.recuperar()).toBe(1);
    expect((await sql`SELECT estado FROM rodada_fio WHERE rodada_id = ${antiga}`)[0].estado).toBe('falhou');
    expect(await r.ultima()).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/reiniciou/) });
  });

  it('membro fora do formato ao propor fica sem ideias, e a rodada segue', async () => {
    await chegam('g');
    const cli = clienteRodada({
      divergir: (membro, itens) =>
        membro === 'Cético'
          ? 'não é json'
          : { ideias: [{ titulo: `Só de ${membro}`, descricao: membro === 'Caçador' ? 'vender consultoria avulsa' : 'alugar equipamento parado', itens }] },
    });
    const r = montar(cli, '2026-12-06');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('pronta');
    expect(u.candidatas.filter((c) => c.ideiaId === null).map((c) => c.autores)).toEqual([['Caçador'], ['Pragmático']]);
    expect(cli.chamadas.divergir).toBe(4); // o Cético foi tentado duas vezes
  });

  it('todos fora do formato ao propor: falhou, sem abrir sala', async () => {
    await chegam('h');
    const cli = clienteRodada({ divergir: () => 'não é json' });
    const r = montar(cli, '2026-12-07');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/brainstorm/), fios: [] });
    expect(cli.chamadas.falas).toBe(0);
  });

  it('duas chamadas ao mesmo tempo num dia que falhou: só uma refaz', async () => {
    await chegam('i', 'j');
    let quebrado = true;
    const cli = clienteRodada({ curador: () => (quebrado ? 'isso não é json' : { relatorio: 'ok', operacoes: [] }) });
    const r = montar(cli, '2026-12-08');
    await r.aguardar((await r.diaria()).rodada.id);
    expect((await r.ultima())!.estado).toBe('falhou');
    quebrado = false;
    const antes = cli.chamadas.triagem;
    const duas = await Promise.all([r.diaria(), r.diaria()]);
    expect(duas.filter((d) => d.nova)).toHaveLength(1);
    await r.aguardar(duas[0].rodada.id);
    expect((await r.ultima())!.estado).toBe('pronta');
    expect(cli.chamadas.triagem - antes).toBe(1);
  });

  it('sala que pausa por falha: o fio falha, os outros seguem e ele não ganha nota', async () => {
    await chegam('k');
    const cli = clienteRodada({ falhaFala: (user) => user.includes('vender diagnóstico pago') });
    const r = montar(cli, '2026-12-09');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('pronta');
    // c1 (Caçador) falha; c2, c3 e as ideias que já estavam no acervo seguem.
    expect(u.fios.filter((f) => f.estado === 'falhou').map((f) => f.chave)).toEqual(['c1']);
    expect(u.fios.length).toBeGreaterThan(2);
    expect(u.fios.filter((f) => f.estado !== 'falhou').every((f) => f.estado === 'ok')).toBe(true);
    const falhou = u.fios.find((f) => f.estado === 'falhou')!;
    expect((await sql`SELECT count(*)::int n FROM rodada_nota WHERE rodada_id = ${u.id} AND chave = ${falhou.chave}`)[0].n).toBe(0);
  });

  it('todas as salas falham: a rodada falha', async () => {
    await chegam('l');
    const cli = clienteRodada({ falhaFala: () => true });
    const r = montar(cli, '2026-12-10');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/debates/) });
  });

  it('dia que falha sempre: refaz no máximo 3 vezes e depois para de gastar', async () => {
    await chegam('t1', 't2');
    const cli = clienteRodada({ curador: () => 'isso não é json' });
    const r = montar(cli, '2026-12-11');
    for (let i = 0; i < 3; i++) {
      const chamada = await r.diaria();
      expect(chamada.nova).toBe(true);
      await r.aguardar(chamada.rodada.id);
      expect((await r.ultima())!.estado).toBe('falhou');
    }
    expect((await r.ultima())!.tentativas).toBe(3);
    const triagens = cli.chamadas.triagem;
    const quarta = await r.diaria();
    expect(quarta.nova).toBe(false);
    expect(quarta.rodada).toMatchObject({ estado: 'falhou', tentativas: 3 });
    await r.aguardar(quarta.rodada.id);
    expect(cli.chamadas.triagem).toBe(triagens);
  });

  it('rodada que falha depois de debater: os fios ok seguem ok e nenhum fica debatendo', async () => {
    await chegam('f1', 'f2');
    const cli = clienteRodada({ curador: () => 'isso não é json' });
    const r = montar(cli, '2026-12-12');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('falhou');
    expect(u.fios.length).toBeGreaterThan(0);
    expect(u.fios.map((f) => f.estado)).toEqual(u.fios.map(() => 'ok'));
  });

  it('recuperar: fios debatendo da rodada que ficou no meio viram falhou', async () => {
    const [{ id }] = await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-13', 'debatendo') RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, estado) VALUES (${id}, 'c1', 'A', 2, 'debatendo'), (${id}, 'c2', 'B', 1, 'debatendo'), (${id}, 'c3', 'C', 1, 'ok')`;
    const r = montar(clienteRodada(), '2026-12-13');
    expect(await r.recuperar()).toBe(1);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('falhou');
    expect(u.fios.map((f) => `${f.chave}:${f.estado}`).sort()).toEqual(['c1:falhou', 'c2:falhou', 'c3:ok']);
  });

  it('curador que repete o título de uma ideia do acervo: a rodada fica pronta, sem ideia nova, e o relatório traz o descarte', async () => {
    await sql`INSERT INTO ideia (titulo, descricao, teste) VALUES ('Ideia Já do Acervo', 'D', 't')`;
    const antes = (await sql`SELECT count(*)::int n FROM ideia`)[0].n;
    await chegam('d1', 'd2');
    const item = (await sql`SELECT id FROM item_externo ORDER BY id DESC LIMIT 1`)[0].id;
    const cli = clienteRodada({
      curador: () => ({ relatorio: 'Nada novo.', destaques: ['n1'], operacoes: [{ op: 'criar', ref: 'n1', titulo: 'ideia já do ACERVO', descricao: 'D', teste: 't', motivo: `item ${item}`, itens: [Number(item)], relacoes: [] }] }),
    });
    const r = montar(cli, '2026-12-14');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('pronta');
    expect((await sql`SELECT count(*)::int n FROM ideia`)[0].n).toBe(antes);
    expect(u.relatorio!.descartes.join(' ')).toMatch(/título repetido/);
    expect(u.relatorio!.contagens.nasceram).toBe(0);
  });

  it('falha enquanto os fios debatem (disparar): a rodada e os fios falham juntos', async () => {
    await chegam('g1', 'g2');
    const cli = clienteRodada();
    const real = criarExecutor({ sql, cliente: cli });
    const quebrado = { ...real, ocioso: () => Promise.reject(new Error('quebrou no debate')) };
    const r = criarRodadas({ sql, cliente: cli, executor: quebrado, modelos, agora: () => new Date('2026-12-15T12:00:00Z') });
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u).toMatchObject({ estado: 'falhou', motivo: expect.stringMatching(/quebrou/) });
    expect(u.fios.length).toBeGreaterThan(0);
    expect(u.fios.map((f) => f.estado)).toEqual(u.fios.map(() => 'falhou'));
    // As salas abertas seguem rodando: espera todas terminarem antes de o arquivo fechar o banco.
    for (const f of u.fios) await real.ocioso(f.salaId!);
  });

  it('síntese que falha nas salas de debate não muda nada: fios ok, rodada pronta', async () => {
    await chegam('s1', 's2');
    const cli = clienteRodada({
      relator: () => { throw new Error('relator caiu'); },
      nota: (m) => (m === 'Cético' ? 'não é json' : { nota: 99, motivo: 'fora da escala' }),
    });
    const r = montar(cli, '2026-12-17');
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    const u = (await r.ultima())!;
    expect(u.estado).toBe('pronta');
    expect(u.fios.length).toBeGreaterThan(0);
    expect(u.fios.map((f) => f.estado)).toEqual(u.fios.map(() => 'ok'));
    expect(cli.sintese.relator).toBe(u.fios.length);
    for (const f of u.fios) {
      expect(await lerEstadoSintese(sql, f.salaId!)).toEqual({ sintese: null, andamento: 'falhou', motivo: 'erro inesperado: relator caiu' });
    }
  });

  it('rodada pronta enfileira as propostas novas que não foram a debate', async () => {
    await repo.gravarTexto(sql, 'max_ideias_debate', '1');
    try {
      await chegam('q1', 'q2');
      const r = montar(clienteRodada(), '2026-12-18');
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      const u = (await r.ultima())!;
      expect(u.estado).toBe('pronta');
      // Uma vai a debate; as propostas novas que sobraram (sem "iguais" no cliente falso) vão para a fila, na ordem.
      expect(u.fios).toHaveLength(1);
      const fila = await sql`SELECT chave, titulo, descricao, itens, estado, tentativas FROM fila_analise WHERE rodada_id = ${u.id} ORDER BY id`;
      const esperadas = u.candidatas.filter((c) => c.ideiaId === null && c.chave !== u.fios[0].chave);
      expect(esperadas.length).toBeGreaterThanOrEqual(2);
      expect(fila.map((f) => ({ ...f }))).toEqual(esperadas.map((c) => ({
        chave: c.chave, titulo: c.titulo, descricao: c.descricao, itens: c.itens, estado: 'aguardando', tentativas: 0,
      })));
      expect(fila.map((f) => f.titulo)).toEqual(expect.arrayContaining(['Ideia de Cético', 'Ideia de Pragmático']));
    } finally {
      await repo.gravarTexto(sql, 'max_ideias_debate', '5');
    }
  });

  it('rodada que falha no curador não enfileira nada', async () => {
    await repo.gravarTexto(sql, 'max_ideias_debate', '1');
    try {
      await chegam('q3', 'q4');
      const r = montar(clienteRodada({ curador: () => 'isso não é json' }), '2026-12-19');
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      expect((await r.ultima())!.estado).toBe('falhou');
      expect((await sql`SELECT count(*)::int n FROM fila_analise WHERE rodada_id = ${rodada.id}`)[0].n).toBe(0);
    } finally {
      await repo.gravarTexto(sql, 'max_ideias_debate', '5');
    }
  });

  // Os dois testes abaixo leem a rodada pelo id (não por `ultima()`): dias sem colisão e anteriores ao do teste do pico.
  const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const lerRodada = async (id: number) => (await sql`SELECT estado FROM rodada WHERE id = ${id}`)[0].estado;

  it('com análise da fila em andamento, a rodada só lê o acervo depois de ela terminar', async () => {
    await chegam('w1', 'w2');
    const [{ id: itemId }] = await sql`INSERT INTO fila_analise (chave, titulo, descricao, estado, iniciada_em) VALUES ('w', 'Em análise', 'd', 'analisando', now()) RETURNING id`;
    const cli = clienteRodada();
    const executor = criarExecutor({ sql, cliente: cli });
    const r = criarRodadas({ sql, cliente: cli, executor, modelos, agora: () => new Date('2026-12-20T12:00:00Z'), esperaFila: { intervaloMs: 20, tetoMs: 60_000 } });
    const { rodada } = await r.diaria();
    for (let i = 0; i < 100 && cli.chamadas.triagem === 0; i++) await espera(10);
    await espera(150);
    // Triou, mas ainda não leu o acervo nem propôs nada: está esperando a análise.
    expect(cli.chamadas.triagem).toBe(1);
    expect(cli.chamadas.divergir).toBe(0);
    await sql`UPDATE fila_analise SET estado = 'ok', concluida_em = now() WHERE id = ${itemId}`;
    await r.aguardar(rodada.id);
    expect(await lerRodada(rodada.id)).toBe('pronta');
    expect(cli.chamadas.divergir).toBe(3);
  });

  it('item preso em analisando: a rodada segue depois do teto da espera', async () => {
    await chegam('w3', 'w4');
    await sql`INSERT INTO fila_analise (chave, titulo, descricao, estado, iniciada_em) VALUES ('w-preso', 'Preso', 'd', 'analisando', now())`;
    try {
      const cli = clienteRodada();
      const executor = criarExecutor({ sql, cliente: cli });
      const r = criarRodadas({ sql, cliente: cli, executor, modelos, agora: () => new Date('2026-11-20T12:00:00Z'), esperaFila: { intervaloMs: 20, tetoMs: 200 } });
      const inicio = Date.now();
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      expect(Date.now() - inicio).toBeGreaterThanOrEqual(200);
      expect(await lerRodada(rodada.id)).toBe('pronta');
    } finally {
      await sql`DELETE FROM fila_analise WHERE chave = 'w-preso'`;
    }
  });

  describe('pedido de ranking', () => {
    const montarComRanking = (cli: ReturnType<typeof clienteRodada>, dia: string, pedir: (origem: 'rodada') => Promise<void>) =>
      criarRodadas({ sql, cliente: cli, executor: criarExecutor({ sql, cliente: cli }), modelos, agora: () => new Date(`${dia}T12:00:00Z`), ranking: { pedir } });
    const estadoDo = async (dia: string) => (await sql`SELECT estado FROM rodada WHERE dia = ${dia}`)[0]?.estado;

    it('rodada que fica pronta pede ranking, depois de gravar a rodada', async () => {
      await chegam('rk1', 'rk2');
      const pedidos: string[] = [];
      const r = montarComRanking(clienteRodada(), '2026-11-21', async (o) => { pedidos.push(`${o}:${await estadoDo('2026-11-21')}`); });
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      expect(await lerRodada(rodada.id)).toBe('pronta');
      expect(pedidos).toEqual(['rodada:pronta']);
    });

    it('rodada que falha não pede ranking', async () => {
      await chegam('rk3', 'rk4');
      const pedidos: string[] = [];
      const r = montarComRanking(clienteRodada({ curador: () => 'isso não é json' }), '2026-11-22', async (o) => { pedidos.push(o); });
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      expect(await lerRodada(rodada.id)).toBe('falhou');
      expect(pedidos).toEqual([]);
    });

    it('erro ao pedir o ranking não muda a rodada (só log)', async () => {
      await chegam('rk5', 'rk6');
      const r = montarComRanking(clienteRodada(), '2026-11-23', async () => { throw new Error('banco caiu ao pedir'); });
      const { rodada } = await r.diaria();
      await r.aguardar(rodada.id);
      expect((await sql`SELECT estado, motivo FROM rodada WHERE id = ${rodada.id}`)[0]).toEqual({ estado: 'pronta', motivo: null });
    });
  });

  // Por último: usa dias posteriores aos dos outros testes, que dependem de `ultima()`.
  it('custo da triagem usa o fator do horário: metade fora do pico, cheio no pico', async () => {
    await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day')`;
    // Uma chamada de triagem: 100 entrada * 1 + 50 saída * 2 = 200 / 1e6 = 0,0002 a preço cheio.
    await chegam('p1');
    const fora = montar(clienteRodada(), '2026-12-21'); // segunda 12:00 UTC: fora do pico
    const r1 = await fora.diaria();
    await fora.aguardar(r1.rodada.id);
    expect((await fora.ultima())!.custoTriagem).toBeCloseTo(0.0001, 12);

    await chegam('p2');
    const cli = clienteRodada();
    const executor = criarExecutor({ sql, cliente: cli });
    const pico = criarRodadas({ sql, cliente: cli, executor, modelos, agora: () => new Date('2026-12-22T07:00:00Z') }); // terça 07:00 UTC: pico
    const r2 = await pico.diaria();
    await pico.aguardar(r2.rodada.id);
    expect((await pico.ultima())!.custoTriagem).toBeCloseTo(0.0002, 12);
  });
});
