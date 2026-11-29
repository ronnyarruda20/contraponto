import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { ErroDeepSeek, type Pedido, type Resposta } from '../src/deepseek/cliente.js';
import { criarExecutor, type Evento } from '../src/sala/executor.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const uso = { entrada: 10, entradaCache: 0, saida: 5, raciocinio: 0 };
const membro = (nome: string): repo.NovoMembro => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto', modelo: 'deepseek-flash', raciocinio: false });

function clienteFalso(responder: (p: Pedido, n: number) => Resposta | Error) {
  const pedidos: Pedido[] = [];
  return {
    pedidos,
    chamar: async (p: Pedido) => {
      pedidos.push(p);
      const r = responder(p, pedidos.length);
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

async function novaSala(rodadas = 2, nomes = ['Um', 'Dois']) {
  return repo.criarSala(sql, { titulo: 'T', rodadas, assuntos: [{ titulo: 'A', texto: 'assunto' }], membros: nomes.map(membro) });
}

describe('executor', () => {
  it('fora do pico grava metade do custo', async () => {
    await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day')`;
    const id = await novaSala(1);
    const cli = clienteFalso(() => ({ texto: 'começo pelo preço anual', uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli, agora: () => new Date(Date.UTC(2026, 10, 30, 5, 0)) });
    await ex.iniciar(id);
    await ex.ocioso(id);
    const falas = await repo.listarFalas(sql, id);
    expect(falas[0].custoUsd).toBeCloseTo((10 * 1 + 5 * 2) / 1e6 / 2, 12);
  });
  it('roda N rodadas em ordem, grava custo e pausa ao fim', async () => {
    await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day')`;
    const id = await novaSala(2);
    // Frases sem palavras em comum: o anti-eco não pode disparar neste teste.
    const FRASES = ['começo pelo preço anual', 'churn mensal decide tudo', 'ninguém pediu desconto', 'testem cinco clientes primeiro'];
    const cli = clienteFalso((_p, n) => ({ texto: FRASES[n - 1], uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli, agora: () => new Date(Date.UTC(2026, 10, 30, 2, 0)) });
    const eventos: Evento[] = [];
    ex.ouvir(id, (e) => eventos.push(e));
    await ex.iniciar(id);
    await ex.ocioso(id);
    const falas = await repo.listarFalas(sql, id);
    expect(falas.map((f) => f.autorNome)).toEqual(['Um', 'Dois', 'Um', 'Dois']);
    expect(falas[0].custoUsd).toBeCloseTo((10 * 1 + 5 * 2) / 1e6, 12);
    const s = (await repo.lerSala(sql, id))!;
    expect(s.estado).toBe('pausada');
    expect(s.motivoPausa).toMatch(/rodadas/);
    expect(eventos.filter((e) => e.tipo === 'fala')).toHaveLength(4);
    expect(cli.pedidos[1].mensagens[1].content).toContain('Um: começo pelo preço anual');
  });

  it('@Nome do dono fura a fila', async () => {
    const id = await novaSala(1, ['Um', 'Dois', 'Três']);
    let n = 0;
    const cli = clienteFalso(() => ({ texto: `resposta independente ${++n} ${'y'.repeat(n * 3)}`, uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.mensagemDoDono(id, '@Três comece você');
    await ex.iniciar(id);
    await ex.ocioso(id);
    const nomes = (await repo.listarFalas(sql, id)).map((f) => f.autorNome);
    expect(nomes).toEqual(['Você', 'Três', 'Um', 'Dois', 'Três']);
  });

  it('erro da DeepSeek grava fala falhou e pausa com o motivo; pular segue', async () => {
    const id = await novaSala(1);
    const cli = clienteFalso((_p, n) => (n === 1 ? new ErroDeepSeek('sem_saldo', '402', false) : { texto: `ok ${n} conteúdo novo ${'z'.repeat(n * 4)}`, uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await ex.ocioso(id);
    let s = (await repo.lerSala(sql, id))!;
    expect(s.estado).toBe('pausada');
    expect(s.motivoPausa).toMatch(/sem saldo/);
    expect((await repo.listarFalas(sql, id))[0]).toMatchObject({ estado: 'falhou', autorNome: 'Um' });
    await ex.pular(id, s.membros[0].id);
    await ex.iniciar(id);
    await ex.ocioso(id);
    const estados = (await repo.listarFalas(sql, id)).map((f) => `${f.autorNome}:${f.estado}`);
    expect(estados).toEqual(['Um:falhou', 'Um:pulada', 'Dois:ok']);
  });

  it('pular depois de @Nome que falhou: não gasta turno regular e encerra o chamado', async () => {
    const id = await novaSala(1, ['Um', 'Dois', 'Três']);
    const cli = clienteFalso((_p, n) => (n === 1 ? new ErroDeepSeek('sem_saldo', '402', false) : { texto: `resposta independente ${n} ${'y'.repeat(n * 3)}`, uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    const tres = (await repo.lerSala(sql, id))!.membros[2].id;
    await ex.mensagemDoDono(id, '@Três comece você');
    await ex.iniciar(id);
    await ex.ocioso(id);
    await ex.pular(id, tres);
    await ex.iniciar(id);
    await ex.ocioso(id);
    const falas = (await repo.listarFalas(sql, id)).map((f) => `${f.autorNome}:${f.estado}:${f.extra ? 'extra' : 'reg'}`);
    expect(falas).toEqual(['Você:ok:reg', 'Três:falhou:extra', 'Três:pulada:extra', 'Um:ok:reg', 'Dois:ok:reg', 'Três:ok:reg']);
  });

  it('pular só vale para um falhou do mesmo membro com a sala pausada', async () => {
    const id = await novaSala(1);
    const cli = clienteFalso((_p, n) => ({ texto: `fala ${n} ${'k'.repeat(n * 4)}`, uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    const [um, dois] = (await repo.lerSala(sql, id))!.membros.map((m) => m.id);
    await ex.pular(id, um); // sem falas
    await ex.iniciar(id);
    await ex.ocioso(id);
    const antes = await repo.listarFalas(sql, id);
    await ex.pular(id, dois); // última fala não é falhou
    expect(await repo.listarFalas(sql, id)).toHaveLength(antes.length);
  });

  it('o dono aparece como "Dono da sala" no prompt dos membros, não como "Você"', async () => {
    const id = await novaSala(1, ['Um']);
    const cli = clienteFalso(() => ({ texto: 'resposta qualquer', uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.mensagemDoDono(id, '@Um, o que acha?');
    await ex.iniciar(id);
    await ex.ocioso(id);
    const prompt = cli.pedidos[0].mensagens.map((m) => m.content).join(' ');
    expect(prompt).toContain('Dono da sala: @Um, o que acha?');
    expect(prompt).not.toContain('Você: ');
  });

  it('eco pausa a sala', async () => {
    const id = await novaSala(3);
    const cli = clienteFalso(() => ({ texto: 'o desconto precisa aparecer no primeiro boleto do cliente', uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await ex.ocioso(id);
    const s = (await repo.lerSala(sql, id))!;
    expect(s.estado).toBe('pausada');
    expect(s.motivoPausa).toMatch(/eco/);
    expect((await repo.listarFalas(sql, id))).toHaveLength(3); // Um, Dois, Um (repetiu)
  });

  it('fala cortada é gravada como cortada e a sala segue', async () => {
    const id = await novaSala(1);
    const cli = clienteFalso((_p, n) => ({ texto: `parcial ${n} ${'w'.repeat(n * 5)}`, uso, cortada: n === 1 }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await ex.ocioso(id);
    expect((await repo.listarFalas(sql, id)).map((f) => f.estado)).toEqual(['cortada', 'ok']);
  });

  function clienteTravado(texto: string, falha?: Error) {
    let solta!: () => void;
    const porta = new Promise<void>((r) => { solta = r; });
    let chamadas = 0;
    return {
      get chamadas() { return chamadas; },
      solta: () => solta(),
      chamar: async (_p: Pedido): Promise<Resposta> => {
        chamadas++;
        await porta;
        if (falha) throw falha;
        return { texto, uso, cortada: false };
      },
    };
  }
  const esperar = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)); };
  const ECO = 'o desconto precisa aparecer no primeiro boleto do cliente';

  it('encerrar com chamada no ar: fala atrasada é gravada e a sala continua encerrada (erro)', async () => {
    const id = await novaSala(2);
    const cli = clienteTravado('', new ErroDeepSeek('sem_saldo', '402', false));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await esperar(() => cli.chamadas === 1);
    await ex.encerrar(id);
    cli.solta();
    await ex.ocioso(id);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
    expect((await repo.listarFalas(sql, id)).map((f) => f.estado)).toEqual(['falhou']);
  });

  it('encerrar com chamada no ar: eco tardio não tira a sala de encerrada', async () => {
    const id = await novaSala(3, ['Um']);
    const m = (await repo.lerSala(sql, id))!.membros[0].id;
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'membro', salaMembroId: m, texto: ECO, estado: 'ok', rodada: 1, extra: false, modelo: 'deepseek-flash', uso, custoUsd: 0 });
    const cli = clienteTravado(ECO);
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await esperar(() => cli.chamadas === 1);
    await ex.encerrar(id);
    cli.solta();
    await ex.ocioso(id);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
    expect(await repo.listarFalas(sql, id)).toHaveLength(2);
  });

  it('pausar com chamada no ar: eco tardio não troca o motivo do dono', async () => {
    const id = await novaSala(3, ['Um']);
    const m = (await repo.lerSala(sql, id))!.membros[0].id;
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'membro', salaMembroId: m, texto: ECO, estado: 'ok', rodada: 1, extra: false, modelo: 'deepseek-flash', uso, custoUsd: 0 });
    const cli = clienteTravado(ECO);
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.iniciar(id);
    await esperar(() => cli.chamadas === 1);
    await ex.pausar(id);
    cli.solta();
    await ex.ocioso(id);
    const s = (await repo.lerSala(sql, id))!;
    expect(s.estado).toBe('pausada');
    expect(s.motivoPausa).toBe('pausada pelo dono');
    expect(await repo.listarFalas(sql, id)).toHaveLength(2);
  });

  it('iniciar numa sala encerrada não faz nada', async () => {
    const id = await novaSala(1);
    const cli = clienteFalso(() => ({ texto: 'x', uso, cortada: false }));
    const ex = criarExecutor({ sql, cliente: cli });
    await ex.encerrar(id);
    await ex.iniciar(id);
    await ex.ocioso(id);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
    expect(cli.pedidos).toHaveLength(0);
  });
});
