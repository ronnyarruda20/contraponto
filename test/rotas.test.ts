import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { criarRodadas } from '../src/rodada/rodada.js';
import { criarExecutor } from '../src/sala/executor.js';
import { criarApp } from '../src/web/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada } from './ajuda/clienteRodada.js';

let sql: Sql;
let app: ReturnType<typeof criarApp>;
let rodadas: ReturnType<typeof criarRodadas>;
let cookie = '';
const cfg: Config = { databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32), porta: 0, cookieSeguro: false, modelos: ['deepseek-flash', 'deepseek-v4-pro'], entradaToken: 'e'.repeat(40), deepseekUrl: null, operadorToken: null };

beforeAll(async () => {
  sql = await bancoDeTeste();
  let n = 0;
  const executor = criarExecutor({ sql, cliente: { chamar: async () => ({ texto: `fala ${++n} ${'q'.repeat(n * 4)}`, uso: { entrada: 1, entradaCache: 0, saida: 1, raciocinio: 0 }, cortada: false }) } });
  const cli = clienteRodada();
  const executorRodada = criarExecutor({ sql, cliente: cli });
  rodadas = criarRodadas({ sql, cliente: cli, executor: executorRodada, modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' } });
  app = criarApp({ sql, executor, cfg, rodadas });
  const r = await app.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'certa' }) });
  cookie = r.headers.get('set-cookie')!.split(';')[0];
});
afterAll(() => sql.end());

const comSessao = (init: RequestInit = {}) => ({ ...init, headers: { ...(init.headers as object), cookie } });

function formSala(extra: Record<string, string[]> = {}) {
  const f = new URLSearchParams();
  const campos: Record<string, string[]> = {
    titulo: ['Sala <b>teste</b>'], rodadas: ['1'], assunto_titulo: ['Plano'], assunto_texto: ['texto do assunto'],
    membro_nome: ['Um', 'Dois'], membro_papel: ['p1', 'p2'], membro_personalidade: ['', ''],
    membro_modelo: ['deepseek-flash', 'modelo-inventado'], membro_raciocinio: ['0', '1'], ...extra,
  };
  for (const [k, vs] of Object.entries(campos)) for (const v of vs) f.append(k, v);
  return f;
}

describe('rotas', () => {
  it('cria sala, escapa o título e troca modelo desconhecido pelo padrão', async () => {
    const r = await app.request('/salas', comSessao({ method: 'POST', body: formSala() }));
    expect(r.status).toBe(303);
    const id = Number(r.headers.get('location')!.split('/').pop());
    const s = (await repo.lerSala(sql, id))!;
    expect(s.membros.map((m) => [m.modelo, m.raciocinio])).toEqual([['deepseek-flash', false], ['deepseek-flash', true]]);
    const pagina = await (await app.request(`/salas/${id}`, comSessao())).text();
    expect(pagina).toContain('Sala &lt;b&gt;teste&lt;/b&gt;');
    expect(pagina).not.toContain('<b>teste</b>');
  });

  it('formulário com byte NUL no título: 400, não 500', async () => {
    const r = await app.request('/salas', comSessao({ method: 'POST', body: formSala({ titulo: ['Sala\u0000ruim'] }) }));
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('nulo');
  });

  it('recusa nomes repetidos e assunto grande demais', async () => {
    expect((await app.request('/salas', comSessao({ method: 'POST', body: formSala({ membro_nome: ['Um', 'um'] }) }))).status).toBe(400);
    expect((await app.request('/salas', comSessao({ method: 'POST', body: formSala({ assunto_texto: ['x'.repeat(201 * 1024)] }) }))).status).toBe(413);
  });

  it('mensagem do dono, iniciar e SSE devolvendo estado e falas existentes', async () => {
    const id = Number((await app.request('/salas', comSessao({ method: 'POST', body: formSala() }))).headers.get('location')!.split('/').pop());
    const m = await app.request(`/api/salas/${id}/mensagem`, comSessao({ method: 'POST', body: JSON.stringify({ texto: 'oi sala' }), headers: { 'content-type': 'application/json' } }));
    expect((await m.json()).autorNome).toBe('Você');
    const r = await app.request(`/api/salas/${id}/eventos`, comSessao());
    expect(r.headers.get('content-type')).toMatch(/text\/event-stream/);
    const leitor = r.body!.getReader();
    let texto = '';
    while (!texto.includes('event: estado')) texto += new TextDecoder().decode((await leitor.read()).value);
    await leitor.cancel();
    expect(texto).toContain('event: estado');
    expect(texto).toContain('event: fala');
    expect(texto.indexOf('event: estado')).toBeGreaterThan(texto.indexOf('event: fala'));
  });

  it('sem sessão a API dá 401', async () => {
    expect((await app.request('/api/salas/1/iniciar', { method: 'POST' })).status).toBe(401);
  });
});

describe('entrada e rodada (token)', () => {
  const comToken = (init: RequestInit = {}) => ({ ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${'e'.repeat(40)}`, ...(init.headers as object) } });

  it('sem token: 401; token certo grava itens e dispara a rodada uma vez por dia', async () => {
    const corpo = JSON.stringify({ origem: 'coletor', itens: [{ id_origem: 'x1', titulo: 'Sinal', fonte: 'hn', tema: 'dinheiro' }] });
    expect((await app.request('/api/entrada/itens', { method: 'POST', body: corpo })).status).toBe(401);
    const e = await app.request('/api/entrada/itens', comToken({ method: 'POST', body: corpo }));
    expect(await e.json()).toEqual({ recebidos: 1, novos: 1 });
    const r1 = await app.request('/api/rodadas/diaria', comToken({ method: 'POST' }));
    expect(r1.status).toBe(202);
    // A rodada roda em segundo plano: esperar antes de o arquivo fechar o banco.
    await rodadas.aguardar((await r1.json()).id);
    const r2 = await app.request('/api/rodadas/diaria', comToken({ method: 'POST' }));
    expect(r2.status).toBe(200);
    expect((await r2.json()).nova).toBe(false);
    expect((await app.request('/api/rodadas/ultima', comToken())).status).toBe(200);
  });

  it('lote acima de 8 MB: 413', async () => {
    const corpo = JSON.stringify({ origem: 'coletor', itens: [{ id_origem: 'grande', titulo: 'x', resumo: 'y'.repeat(8 * 1024 * 1024 + 10) }] });
    const r = await app.request('/api/entrada/itens', comToken({ method: 'POST', body: corpo }));
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ erro: 'lote grande demais' });
  });

  it('bearer errado: 401; sem ENTRADA_TOKEN configurado: 503', async () => {
    const errado = { headers: { authorization: 'Bearer errado' } };
    expect((await app.request('/api/entrada/itens', { method: 'POST', body: '{}', ...errado })).status).toBe(401);
    expect((await app.request('/api/rodadas/ultima', errado)).status).toBe(401);
    const semToken = criarApp({ sql, executor: criarExecutor({ sql, cliente: clienteRodada() }), cfg: { ...cfg, entradaToken: null }, rodadas });
    expect((await semToken.request('/api/entrada/itens', { method: 'POST', body: '{}', headers: errado.headers })).status).toBe(503);
    expect((await semToken.request('/api/rodadas/ultima', errado)).status).toBe(503);
  });

  it('lote inválido: 400 com o motivo', async () => {
    const r = await app.request('/api/entrada/itens', comToken({ method: 'POST', body: JSON.stringify({ origem: 'X Y', itens: [] }) }));
    expect(r.status).toBe(400);
    expect((await r.json()).erro).toMatch(/origem/);
  });

  it('estado do coletor: sem token 401; com token grava e responde o número de fontes', async () => {
    const corpo = JSON.stringify({ origem: 'coletor', total_itens: 9, fontes: [{ fonte: 'feed-a', ok: true, lidos: 3 }, { fonte: 'feed-b', ok: false, erro: 'timeout' }] });
    expect((await app.request('/api/entrada/estado', { method: 'POST', body: corpo })).status).toBe(401);
    const r = await app.request('/api/entrada/estado', comToken({ method: 'POST', body: corpo }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ fontes: 2 });
    const [{ n }] = await sql`SELECT count(*)::int n FROM coletor_fonte WHERE origem = 'coletor'`;
    expect(n).toBe(2);
  });

  it('estado do coletor fora do formato: 400 com o motivo; acima de 1 MB: 413; sem ENTRADA_TOKEN: 503', async () => {
    const ruim = await app.request('/api/entrada/estado', comToken({ method: 'POST', body: JSON.stringify({ origem: 'coletor', fontes: 'x' }) }));
    expect(ruim.status).toBe(400);
    expect((await ruim.json()).erro).toMatch(/fontes/);
    const grande = JSON.stringify({ origem: 'coletor', fontes: [{ fonte: 'a', erro: 'y'.repeat(1024 * 1024 + 10) }] });
    const r = await app.request('/api/entrada/estado', comToken({ method: 'POST', body: grande }));
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ erro: 'retrato grande demais' });
    const semToken = criarApp({ sql, executor: criarExecutor({ sql, cliente: clienteRodada() }), cfg: { ...cfg, entradaToken: null }, rodadas });
    expect((await semToken.request('/api/entrada/estado', { method: 'POST', body: '{}' })).status).toBe(503);
  });

  it('resultado de teste exige sessão e efeito válido', async () => {
    const [{ id }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('I', 'd') RETURNING id`;
    const corpo = JSON.stringify({ texto: 'conversei com 5, 2 pagariam', efeito: 'reforca' });
    expect((await app.request(`/api/ideias/${id}/resultado`, { method: 'POST', body: corpo, headers: { 'content-type': 'application/json' } })).status).toBe(401);
    const ok = await app.request(`/api/ideias/${id}/resultado`, comSessao({ method: 'POST', body: corpo, headers: { 'content-type': 'application/json' } }));
    expect(ok.status).toBe(200);
    const ruim = await app.request(`/api/ideias/${id}/resultado`, comSessao({ method: 'POST', body: JSON.stringify({ texto: 'x', efeito: 'explode' }), headers: { 'content-type': 'application/json' } }));
    expect(ruim.status).toBe(400);
    expect((await app.request('/api/ideias/999999/resultado', comSessao({ method: 'POST', body: corpo, headers: { 'content-type': 'application/json' } }))).status).toBe(404);
    for (const ruim of ['abc', '1e3', '-1', '99999999999999999999']) {
      expect((await app.request(`/api/ideias/${ruim}/resultado`, comSessao({ method: 'POST', body: corpo, headers: { 'content-type': 'application/json' } }))).status).toBe(404);
    }
  });
});
