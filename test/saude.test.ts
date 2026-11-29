import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { conectar, type Sql } from '../src/db/conexao.js';
import { criarExecutor } from '../src/sala/executor.js';
import { criarApp } from '../src/web/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

const cfg = {
  databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32),
  porta: 0, cookieSeguro: false, modelos: ['deepseek-flash'],
} as Config;

// Só a rota de saúde: o cliente da IA nunca é chamado aqui.
function montar(sql: Sql) {
  const executor = criarExecutor({ sql, cliente: { chamar: async () => { throw new Error('não deveria chamar a IA'); } } });
  return criarApp({ sql, executor, cfg } as Parameters<typeof criarApp>[0]);
}

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('/saude', () => {
  it('responde sem login quando o banco responde', async () => {
    const r = await montar(sql).request('/saude');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it('dá 503 sem detalhe quando o banco não responde', async () => {
    const ruim = conectar('postgres://ninguem:nada@127.0.0.1:1/nada');
    const r = await montar(ruim).request('/saude');
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false });
    await ruim.end();
  });
});
