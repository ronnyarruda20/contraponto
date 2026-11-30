// Cada ferramenta contra o app real em memória (DeepSeek falsa): o fetch do mcp/api.ts vai direto no app.fetch.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarApi, type Api } from '../mcp/api.js';
import { CHAVES_AJUSTE, criarServidorMcp, GASTAM, LEITURA, MUDAM, type Relogio } from '../mcp/ferramentas.js';
import { CORTE_FALA, MAX_FALAS, MAX_IDEIAS } from '../mcp/formato.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { CHAVES } from '../src/web/ajustes.js';
import { appDeTeste, TOKEN_OPERADOR } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
let cliente: Client;
let agora = 1_000_000;
// Relógio falso e sem espera de verdade: cada espera avança o relógio, roda o gancho `aoDormir` do teste (se houver) e,
// se o teste marcou uma sala em `salaRodando`, espera o laço dela terminar (a DeepSeek é falsa, então termina sozinho).
let salaRodando: number | null = null;
let aoDormir: (() => Promise<void>) | null = null;
const relogio: Relogio = {
  agora: () => agora,
  dormir: async (ms) => {
    agora += ms;
    const gancho = aoDormir;
    aoDormir = null;
    await gancho?.();
    if (salaRodando != null) await t.executor.ocioso(salaRodando);
    await new Promise((ok) => setImmediate(ok));
  },
};

async function ligar(api: Api) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'teste', version: '0.0.0' });
  await Promise.all([criarServidorMcp(api, relogio).connect(b), c.connect(a)]);
  return c;
}

beforeAll(async () => {
  sql = await bancoDeTeste();
  t = await appDeTeste(sql, { deepseekEmUso: () => 1 });
  cliente = await ligar(criarApi({ url: 'http://app.teste', token: TOKEN_OPERADOR, fetch: async (u, i) => t.app.fetch(new Request(u, i)) }));
});
afterAll(async () => { await cliente.close(); await sql.end(); });

async function chamar(name: string, args: Record<string, unknown> = {}, c = cliente) {
  const r = await c.callTool({ name, arguments: args });
  const texto = (r.content as { type: string; text: string }[])[0].text;
  return { erro: r.isError === true, texto, json: () => JSON.parse(texto) };
}
async function ok(name: string, args: Record<string, unknown> = {}) {
  const r = await chamar(name, args);
  expect(r.erro, `${name}: ${r.texto}`).toBe(false);
  return r.json();
}

describe('lista de ferramentas', () => {
  it('as 26 da spec; 💰 só nas que gastam; leitura marcada como só leitura', async () => {
    const { tools } = await cliente.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual([...LEITURA, ...GASTAM, ...MUDAM].sort());
    expect(tools).toHaveLength(26);
    for (const x of tools) {
      expect(x.description!.includes('💰'), x.name).toBe((GASTAM as readonly string[]).includes(x.name));
      expect(x.annotations?.readOnlyHint === true, x.name).toBe((LEITURA as readonly string[]).includes(x.name));
    }
    expect([...CHAVES_AJUSTE].sort()).toEqual([...CHAVES].sort());
  });
});

describe('salas', () => {
  it('cria, roda até o fim, lê só as novas, conversa e encerra', async () => {
    const { id } = await ok('criar_sala', { titulo: 'Preço', rodadas: 1, assuntos: [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50?' }] });
    expect((await ok('listar_salas')).salas[0]).toMatchObject({ id, titulo: 'Preço', estado: 'pausada', falas: 0 });
    const antes = await ok('ver_sala', { sala_id: id });
    expect(antes.sala.membros.map((m: { nome: string }) => m.nome)).toEqual(['Cética', 'Pragmático', 'Provocadora']);
    expect(antes.sala.assuntos).toEqual([{ titulo: 'Oferta', caracteres: 18 }]);

    expect(await ok('iniciar_sala', { sala_id: id })).toMatchObject({ ok: true });
    salaRodando = id;
    let espera = await ok('esperar_sala', { sala_id: id, desde_fala: 0, novas: 40 });
    for (let i = 0; i < 5 && espera.sala.estado === 'rodando'; i++) espera = await ok('esperar_sala', { sala_id: id, desde_fala: 0, novas: 40 });
    await t.executor.ocioso(id);
    salaRodando = null;
    expect(espera.sala).toMatchObject({ estado: 'pausada', motivoPausa: 'rodadas concluídas' });
    expect(espera.motivo).toBe('a sala está pausada (rodadas concluídas)');
    expect(espera.falas.map((f: { autor: string }) => f.autor)).toEqual(['Cética', 'Pragmático', 'Provocadora']);

    const desde = espera.falas[0].id;
    const novas = await ok('ver_sala', { sala_id: id, desde_fala: desde });
    expect(novas.falas.map((f: { id: number }) => f.id)).toEqual(espera.falas.slice(1).map((f: { id: number }) => f.id));

    expect(await ok('mandar_mensagem', { sala_id: id, texto: '@Cética e se for R$ 30?' })).toMatchObject({ ok: true });
    expect(await ok('mais_uma_rodada', { sala_id: id })).toMatchObject({ estado: 'pausada', rodadas: 2 });
    expect(await ok('pausar_sala', { sala_id: id })).toMatchObject({ estado: 'pausada', motivoPausa: 'pausada pelo dono' });
    expect(await ok('encerrar_sala', { sala_id: id })).toMatchObject({ estado: 'encerrada' });
  });

  it('erros viram isError com a mensagem do app (ou da validação do MCP)', async () => {
    const repetidos = await chamar('criar_sala', {
      titulo: 'X', assuntos: [{ titulo: 'a', texto: 'b' }], membros: [{ nome: 'Ana', papel: 'p' }, { nome: 'ana', papel: 'q' }],
    });
    expect(repetidos).toMatchObject({ erro: true, texto: '400: Os membros precisam de nomes diferentes.' });
    expect((await chamar('criar_sala', { titulo: 'X', assuntos: [{ titulo: 'a', texto: 'b' }], membros: [{ nome: 'Só', papel: 'p' }] })).erro).toBe(true);
    expect(await chamar('ver_sala', { sala_id: 999999 })).toMatchObject({ erro: true, texto: 'sala não encontrada' });
    expect((await chamar('iniciar_sala', { sala_id: 999999 })).erro).toBe(true);
    expect((await chamar('ver_sala', { sala_id: -1 })).erro).toBe(true);
  });

  it('pular_membro pula quem falhou', async () => {
    const id = await repo.criarSala(sql, { titulo: 'Falha', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: ['Um', 'Dois'].map((nome) => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto' as const, modelo: 'deepseek-flash', raciocinio: false })) });
    const s = (await repo.lerSala(sql, id))!;
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'membro', salaMembroId: s.membros[0].id, texto: '', estado: 'falhou', motivo: 'erro na API da DeepSeek' });
    expect(await ok('pular_membro', { sala_id: id, sala_membro_id: s.membros[0].id })).toEqual({ ok: true });
    expect((await ok('ver_sala', { sala_id: id })).falas.map((f: { estado: string }) => f.estado)).toEqual(['falhou', 'pulada']);
    expect((await chamar('pular_membro', { sala_id: id, sala_membro_id: 999999 })).erro).toBe(true);
  });

  it('ver_sala corta cada fala em ~1.500 caracteres (completo traz inteira) e pagina de 40 em 40', async () => {
    const id = await repo.criarSala(sql, { titulo: 'Longa', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: ['Um', 'Dois'].map((nome) => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto' as const, modelo: 'deepseek-flash', raciocinio: false })) });
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'x'.repeat(5000) });
    for (let i = 0; i < 44; i++) await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: `fala ${i}` });
    const cortada = await ok('ver_sala', { sala_id: id });
    expect(cortada.falas[0].texto).toBe(`${'x'.repeat(CORTE_FALA)}… [+3500 caracteres]`);
    expect(cortada.falas).toHaveLength(MAX_FALAS);
    expect(cortada.maisFalas).toBe(`há mais 5 falas: chame de novo com desde_fala = ${cortada.ultimaFalaId}`);
    expect((await ok('ver_sala', { sala_id: id, completo: true })).falas[0].texto).toHaveLength(5000);
    const resto = await ok('ver_sala', { sala_id: id, desde_fala: cortada.ultimaFalaId });
    expect(resto.falas.map((f: { texto: string }) => f.texto)).toEqual(['fala 39', 'fala 40', 'fala 41', 'fala 42', 'fala 43']);
    expect(resto.maisFalas).toBeUndefined();
  });

  it('esperar_sala desiste em no máximo 50 s com a sala ainda rodando', async () => {
    const id = await repo.criarSala(sql, { titulo: 'Parada', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: ['Um', 'Dois'].map((nome) => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto' as const, modelo: 'deepseek-flash', raciocinio: false })) });
    await repo.mudarEstado(sql, id, 'rodando'); // sem laço: ninguém fala
    const inicio = agora;
    const r = await ok('esperar_sala', { sala_id: id });
    expect(r.motivo).toBe('tempo esgotado (50 s) com a sala ainda rodando: chame de novo');
    expect(agora - inicio).toBe(50_000);
    expect((await chamar('esperar_sala', { sala_id: id, segundos: 51 })).erro).toBe(true);
    await repo.mudarEstado(sql, id, 'encerrada');
  });

  it('esperar_sala volta quando chegam N falas novas', async () => {
    const id = await repo.criarSala(sql, { titulo: 'Conversa', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: ['Um', 'Dois'].map((nome) => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto' as const, modelo: 'deepseek-flash', raciocinio: false })) });
    await repo.mudarEstado(sql, id, 'rodando');
    const primeira = await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'antes' });
    // as duas falas chegam durante a primeira espera, sem depender de tempo de verdade
    aoDormir = async () => {
      await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'nova 1' });
      await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'nova 2' });
    };
    const r = await ok('esperar_sala', { sala_id: id, novas: 2 });
    expect(r.desdeFala).toBe(primeira.id);
    expect(r.motivo).toBe('chegaram 2 falas novas');
    expect(r.falas.map((f: { texto: string }) => f.texto)).toEqual(['nova 1', 'nova 2']);
    await repo.mudarEstado(sql, id, 'encerrada');
  });
});

describe('rodada diária e acervo', () => {
  it('envia itens, dispara a rodada, lê a rodada, o acervo e a ideia, e registra resultado', async () => {
    expect(await ok('enviar_itens', { origem: 'coletor', itens: [{ id_origem: 'm1', titulo: 'Clínicas sem agenda online', fonte: 'hn', tema: 'saúde' }] }))
      .toEqual({ recebidos: 1, novos: 1 });
    const d = await ok('disparar_rodada_diaria');
    expect(d.nova).toBe(true);
    await t.rodadas.aguardar(d.id);
    const r = await ok('ver_ultima_rodada');
    expect(r).toMatchObject({ id: d.id, estado: 'pronta', itensConsiderados: 1 });
    expect(r.relatorio.texto).toBe('Uma ideia nova.');
    expect((await ok('disparar_rodada_diaria')).nova).toBe(false);

    const acervo = await ok('ver_acervo');
    expect(acervo.total).toBeGreaterThan(0);
    const ideia = acervo.ideias[0];
    const detalhe = await ok('ver_ideia', { ideia_id: ideia.id });
    expect(detalhe).toMatchObject({ id: ideia.id, titulo: ideia.titulo });
    expect(await ok('registrar_resultado', { ideia_id: ideia.id, texto: 'falei com 5, 2 pagariam', efeito: 'reforca' })).toEqual({ ok: true });
    expect((await ok('ver_ideia', { ideia_id: ideia.id })).forca).toBe(detalhe.forca + 2);
    expect(await chamar('ver_ideia', { ideia_id: 999999 })).toMatchObject({ erro: true });
    expect((await chamar('registrar_resultado', { ideia_id: ideia.id, texto: 'x', efeito: 'explode' })).erro).toBe(true);
  });

  it('ver_acervo corta em 150 ideias, as mais fortes primeiro, com as ligações', async () => {
    await sql`INSERT INTO ideia (titulo, descricao, forca) SELECT 'Ideia ' || g, 'd', g FROM generate_series(1, 160) g`;
    const [forte] = await sql`SELECT id FROM ideia WHERE titulo = 'Ideia 160'`;
    const [vizinha] = await sql`SELECT id FROM ideia WHERE titulo = 'Ideia 159'`;
    await sql`INSERT INTO ideia_relacao (de, para, tipo) VALUES (${forte.id}, ${vizinha.id}, 'apoia')`;
    const [{ n }] = await sql`SELECT count(*)::int n FROM ideia`;
    const a = await ok('ver_acervo');
    expect(a.total).toBe(n);
    expect(a.ideias).toHaveLength(MAX_IDEIAS);
    expect(a.ideias[0]).toEqual({ id: Number(forte.id), titulo: 'Ideia 160', estado: 'nova', forca: 160, ligacoes: [`apoia → #${vizinha.id}`] });
    expect(a.ideias[1].ligacoes).toEqual([`apoia ← #${forte.id}`]);
    expect(a.omitidas).toBe(`${n - MAX_IDEIAS} ideias mais fracas fora da lista: use ver_ideia com o id`);
  });
});

describe('diagnóstico e configuração', () => {
  it('saude e diagnostico', async () => {
    expect(await ok('saude')).toEqual({ app: 'no ar', banco: 'respondendo', migracoes: ['001_inicial.sql', '002_rodada_acervo.sql', '003_monitor.sql', '004_sintese.sql', '005_fila.sql', '006_ranking.sql', '007_revisao.sql', '008_triagem2.sql', '009_radar.sql'] });
    const d = await ok('diagnostico');
    expect(d.deepseekEmUso).toBe(1);
    expect(d).toHaveProperty('salas.rodando');
    expect(d).toHaveProperty('gasto7d');
  });

  it('ver_ajustes e mudar_ajuste (com a validação do app)', async () => {
    expect((await ok('ver_ajustes')).max_paralelo).toBe(3);
    expect((await ok('mudar_ajuste', { chave: 'max_paralelo', valor: 4 })).max_paralelo).toBe(4);
    expect(await chamar('mudar_ajuste', { chave: 'max_paralelo', valor: 99 })).toMatchObject({ erro: true, texto: '400: max_paralelo precisa ser um inteiro de 1 a 10' });
    expect((await chamar('mudar_ajuste', { chave: 'voar', valor: 1 })).erro).toBe(true);
    expect((await ok('mudar_ajuste', { chave: 'contexto_dono', valor: 'Sou dev.' })).contexto_dono).toBe('Sou dev.');
  });

  it('ver_precos e cadastrar_preco', async () => {
    expect(await ok('cadastrar_preco', { modelo: 'deepseek-flash', entrada: 0.27, entrada_cache: 0.07, saida: 1.1 }))
      .toMatchObject({ modelo: 'deepseek-flash', entrada: 0.27, entradaCache: 0.07, saida: 1.1 });
    expect((await ok('ver_precos'))[0]).toMatchObject({ modelo: 'deepseek-flash', saida: 1.1 });
    expect((await chamar('cadastrar_preco', { modelo: 'x', entrada: -1, entrada_cache: 0, saida: 0 })).erro).toBe(true);
  });
});

describe('sem token', () => {
  it('toda ferramenta responde "defina CONTRAPONTO_TOKEN"', async () => {
    const semToken = await ligar(criarApi({ url: 'http://app.teste', token: null, fetch: async (u, i) => t.app.fetch(new Request(u, i)) }));
    for (const nome of ['listar_salas', 'saude', 'diagnostico', 'ver_acervo']) {
      expect((await chamar(nome, {}, semToken)).texto).toMatch(/^defina CONTRAPONTO_TOKEN/);
    }
    await semToken.close();
  });
});
