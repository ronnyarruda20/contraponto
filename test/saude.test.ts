import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conectar, type Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('/saude', () => {
  it('responde sem login quando o banco responde', async () => {
    const { app } = await appDeTeste(sql);
    const r = await app.request('/saude');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it('dá 503 sem detalhe quando o banco não responde', async () => {
    const ruim = conectar('postgres://ninguem:nada@127.0.0.1:1/nada');
    const { app } = await appDeTeste(ruim);
    const r = await app.request('/saude');
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false });
    await ruim.end();
  });
});
