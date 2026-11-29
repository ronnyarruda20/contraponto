import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { criarExecutor } from '../src/sala/executor.js';
import { criarApp } from '../src/web/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let app: ReturnType<typeof criarApp>;
let cookie = '';
const cfg: Config = { databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32), porta: 0, cookieSeguro: false, modelos: ['deepseek-flash', 'deepseek-v4-pro'] };

beforeAll(async () => {
  sql = await bancoDeTeste();
  let n = 0;
  const executor = criarExecutor({ sql, cliente: { chamar: async () => ({ texto: `fala ${++n} ${'q'.repeat(n * 4)}`, uso: { entrada: 1, entradaCache: 0, saida: 1, raciocinio: 0 }, cortada: false }) } });
  app = criarApp({ sql, executor, cfg });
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
