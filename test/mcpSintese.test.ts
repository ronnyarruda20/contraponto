// As 4 ferramentas da síntese contra o app real em memória (DeepSeek falsa), com relógio falso.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarApi, type Api } from '../mcp/api.js';
import { criarServidorMcp, type Relogio } from '../mcp/ferramentas.js';
import { CORTE_EXPORTACAO } from '../mcp/formato.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import type { Executor } from '../src/sala/executor.js';
import { comecarSintese } from '../src/db/sintese.js';
import { appDeTeste, TOKEN_OPERADOR } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada, SINTESE_FALSA } from './ajuda/clienteRodada.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
let cliente: Client;
let agora = 1_000_000;
// Cada espera avança o relógio e, se `esperarEm` aponta um executor, espera o laço e a síntese de todas as salas nele.
let esperarEm: Executor | null = null;
const relogio: Relogio = {
  agora: () => agora,
  dormir: async (ms) => {
    agora += ms;
    if (esperarEm) for (const { id } of await sql`SELECT id FROM sala`) await esperarEm.ocioso(Number(id));
    await new Promise((ok) => setImmediate(ok));
  },
};

async function ligar(app: { fetch: (r: Request) => Response | Promise<Response> }) {
  const api: Api = criarApi({ url: 'http://app.teste', token: TOKEN_OPERADOR, fetch: async (u, i) => app.fetch(new Request(u, i)) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'teste', version: '0.0.0' });
  await Promise.all([criarServidorMcp(api, relogio).connect(b), c.connect(a)]);
  return c;
}

beforeAll(async () => {
  sql = await bancoDeTeste();
  t = await appDeTeste(sql);
  cliente = await ligar(t.app);
});
afterAll(async () => { await cliente.close(); await sql.end(); });

async function chamar(name: string, args: Record<string, unknown> = {}, c = cliente) {
  const r = await c.callTool({ name, arguments: args });
  const texto = (r.content as { type: string; text: string }[])[0].text;
  return { erro: r.isError === true, texto, json: () => JSON.parse(texto) };
}
async function ok(name: string, args: Record<string, unknown> = {}, c = cliente) {
  const r = await chamar(name, args, c);
  expect(r.erro, `${name}: ${r.texto}`).toBe(false);
  return r.json();
}
const assuntos = [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50?' }];

describe('ver_sintese, sintetizar_sala e exportar_sala', () => {
  it('lê a síntese automática, pede outra e exporta a sala', async () => {
    const { id } = await ok('criar_sala', { titulo: 'Preço', rodadas: 1, assuntos });
    expect(await ok('ver_sintese', { sala_id: id })).toEqual({ andamento: null, sintese: null });
    expect(await chamar('sintetizar_sala', { sala_id: id })).toMatchObject({ erro: true, texto: '400: a sala ainda não tem fala de membro para sintetizar' });

    await ok('iniciar_sala', { sala_id: id });
    await t.executor.ocioso(id);
    const v = await ok('ver_sintese', { sala_id: id });
    expect(v.andamento).toBeNull();
    expect(v.sintese).toMatchObject({ ...SINTESE_FALSA, media: 6.3, custoUsd: null });
    expect(v.sintese.placar).toEqual([
      { nome: 'Cética', nota: 2, motivo: 'nota de Cética', isolado: true },
      { nome: 'Pragmático', nota: 8, motivo: 'nota de Pragmático', isolado: false },
      { nome: 'Provocadora', nota: 9, motivo: 'nota de Provocadora', isolado: false },
    ]);

    expect(await ok('sintetizar_sala', { sala_id: id })).toEqual({ ok: true, andamento: 'gerando', proximo: 'ver_sintese para ler quando ficar pronta' });
    await t.executor.ocioso(id);
    expect((await ok('ver_sintese', { sala_id: id })).andamento).toBeNull();
    expect(t.cli.sintese.relator).toBe(2);

    const md = (await chamar('exportar_sala', { sala_id: id })).texto;
    expect(md).toMatch(/^# Preço\n/);
    expect(md).toContain('## Síntese');
    expect(md).toContain('Média: 6,3 · Isolados: Cética');
    await comecarSintese(sql, id); // uma "gerando" parada no banco
    expect(await chamar('sintetizar_sala', { sala_id: id })).toMatchObject({ erro: true, texto: '409: já há uma síntese em andamento nesta sala' });
    expect(await ok('ver_sintese', { sala_id: id })).toMatchObject({ andamento: 'gerando', sintese: { media: 6.3 } });
    expect(await chamar('ver_sintese', { sala_id: 999999 })).toMatchObject({ erro: true, texto: 'sala não encontrada' });
    expect(await chamar('exportar_sala', { sala_id: 999999 })).toMatchObject({ erro: true, texto: 'sala não encontrada' });
  });

  it('exportar_sala corta em 30.000 caracteres e avisa', async () => {
    const id = await repo.criarSala(sql, { titulo: 'Longa', rodadas: 1, assuntos, membros: ['Um', 'Dois'].map((nome) => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto' as const, modelo: 'deepseek-flash', raciocinio: false })) });
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'x'.repeat(40_000) });
    const md = (await chamar('exportar_sala', { sala_id: id })).texto;
    const [corpo, aviso] = md.split('\n\n[exportação cortada');
    expect(corpo).toHaveLength(CORTE_EXPORTACAO);
    expect(aviso).toMatch(/^: mostrei 30\.000 de \d+ caracteres\. O \.md inteiro sai pelo botão "Exportar \.md" da sala\.\]$/);
  });
});

describe('consultar_sala', () => {
  it('de ponta a ponta: cria com os 3 padrão e 2 rodadas, espera, e devolve síntese, placar, custo e o id', async () => {
    esperarEm = t.executor;
    const inicio = agora;
    const r = await ok('consultar_sala', { titulo: 'Consulta', assuntos });
    expect(r).toMatchObject({ estado: 'pausada', motivoPausa: 'rodadas concluídas', andamento: null, custoUsd: null });
    expect(r.sintese).toMatchObject({ veredito: SINTESE_FALSA.veredito, media: 6.3 });
    expect(r.sintese.placar.map((p: { nome: string }) => p.nome)).toEqual(['Cética', 'Pragmático', 'Provocadora']);
    expect(r.aviso).toBeUndefined();
    const sala = (await repo.lerSala(sql, r.salaId))!;
    expect(sala).toMatchObject({ titulo: 'Consulta', rodadas: 2 });
    expect(await repo.listarFalas(sql, r.salaId)).toHaveLength(6);
    expect(agora - inicio).toBeLessThan(8 * 60_000);
  });

  it('sala que para antes do fim volta sem síntese e com aviso', async () => {
    const quebra = await appDeTeste(sql, { cliente: clienteRodada({ falhaFala: () => true }) });
    const c = await ligar(quebra.app);
    esperarEm = quebra.executor;
    const r = await ok('consultar_sala', { titulo: 'Quebra', assuntos, rodadas: 1 }, c);
    expect(r).toMatchObject({ estado: 'pausada', motivoPausa: 'erro na API da DeepSeek', sintese: null, andamento: null });
    expect(r.aviso).toMatch(/parou sem síntese/);
    await c.close();
  });

  it('passou de 8 minutos: devolve o id e o estado para continuar', async () => {
    let soltar!: () => void;
    const presa = new Promise<void>((ok) => { soltar = ok; });
    const lenta = await appDeTeste(sql, { cliente: clienteRodada({ segurarFala: () => presa }) });
    const c = await ligar(lenta.app);
    esperarEm = null; // a fala fica presa: ninguém termina
    const inicio = agora;
    const r = await ok('consultar_sala', { titulo: 'Lenta', assuntos, rodadas: 1 }, c);
    expect(agora - inicio).toBe(8 * 60_000);
    expect(r).toEqual({ salaId: expect.any(Number), estado: 'rodando', motivoPausa: null, aviso: 'passou de 8 minutos: continue com esperar_sala e ver_sintese usando o salaId' });
    soltar();
    await lenta.executor.ocioso(r.salaId);
    expect((await repo.lerSala(sql, r.salaId))!.estado).toBe('pausada');
    await c.close();
  });
});

describe('consultar_sala: falhas e prazo', () => {
  // `antes` vê cada requisição que o MCP faz ao app e pode trocar a resposta.
  type Antes = (r: Request) => Response | undefined | Promise<Response | undefined>;
  async function ligarCom(app: { fetch: (r: Request) => Response | Promise<Response> }, antes: Antes) {
    const api: Api = criarApi({
      url: 'http://app.teste', token: TOKEN_OPERADOR,
      fetch: async (u, i) => { const r = new Request(u, i); return (await antes(r)) ?? app.fetch(r); },
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'teste', version: '0.0.0' });
    await Promise.all([criarServidorMcp(api, relogio).connect(b), c.connect(a)]);
    return c;
  }
  const falha = () => new Response(JSON.stringify({ erro: 'indisponível' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const ehLeitura = (r: Request) => r.method === 'GET' && /^\/api\/salas\/\d+$/.test(new URL(r.url).pathname);

  it('uma leitura que falha uma vez não derruba a consulta', async () => {
    const app = await appDeTeste(sql);
    let falhou = false;
    const c = await ligarCom(app.app, (r) => { if (!falhou && ehLeitura(r)) { falhou = true; return falha(); } return undefined; });
    esperarEm = app.executor;
    const r = await ok('consultar_sala', { titulo: 'Soluço', assuntos, rodadas: 1 }, c);
    expect(falhou).toBe(true);
    expect(r).toMatchObject({ estado: 'pausada', andamento: null });
    expect(r.sintese).toMatchObject({ media: 6.3 });
    await c.close();
  });

  it('leituras que falham sempre: erro com o id da sala e como continuar', async () => {
    const app = await appDeTeste(sql);
    const c = await ligarCom(app.app, (r) => (ehLeitura(r) ? falha() : undefined));
    esperarEm = null;
    const r = await chamar('consultar_sala', { titulo: 'Fora do ar', assuntos, rodadas: 1 }, c);
    const [{ id }] = await sql`SELECT id FROM sala WHERE titulo = 'Fora do ar'`;
    expect(r.erro).toBe(true);
    expect(r.texto).toContain(`na sala ${id}`);
    expect(r.texto).toContain(`ver_sintese ${id}`);
    await app.executor.ocioso(Number(id));
    await c.close();
  });

  it('/iniciar que falha depois de criar: o erro ainda traz o id', async () => {
    const app = await appDeTeste(sql);
    const c = await ligarCom(app.app, (r) => (r.method === 'POST' && r.url.endsWith('/iniciar') ? falha() : undefined));
    const r = await chamar('consultar_sala', { titulo: 'Sem partida', assuntos, rodadas: 1 }, c);
    const [{ id }] = await sql`SELECT id FROM sala WHERE titulo = 'Sem partida'`;
    expect(r.erro).toBe(true);
    expect(r.texto).toContain(`na sala ${id}`);
    await c.close();
  });

  it('o prazo vale antes de cada chamada: uma chamada lenta já estoura e nenhuma leitura sai depois', async () => {
    let soltar!: () => void;
    const presa = new Promise<void>((ok) => { soltar = ok; });
    const lenta = await appDeTeste(sql, { cliente: clienteRodada({ segurarFala: () => presa }) });
    let leituras = 0;
    const c = await ligarCom(lenta.app, (r) => {
      if (r.method === 'POST' && r.url.endsWith('/iniciar')) agora += 8 * 60_000; // o /iniciar "demora" 8 minutos
      if (ehLeitura(r)) leituras += 1;
      return undefined;
    });
    esperarEm = null;
    const inicio = agora;
    const r = await ok('consultar_sala', { titulo: 'Estouro', assuntos, rodadas: 1 }, c);
    expect(leituras).toBe(0);
    expect(agora - inicio).toBeLessThanOrEqual(8 * 60_000 + 2000);
    expect(r).toMatchObject({ salaId: expect.any(Number), estado: 'rodando', aviso: expect.stringMatching(/passou de 8 minutos/) });
    soltar();
    await lenta.executor.ocioso(r.salaId);
    await c.close();
  });
});
