import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste, TOKEN_OPERADOR } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

describe('token de operador', () => {
  it('abre /api/*, inclusive entrada e rodadas', async () => {
    expect((await t.app.request('/api/acervo', t.comOperador())).status).toBe(200);
    const corpo = JSON.stringify({ origem: 'coletor', itens: [{ id_origem: 'op1', titulo: 'Sinal' }] });
    const e = await t.app.request('/api/entrada/itens', t.comOperador({ method: 'POST', body: corpo }));
    expect(await e.json()).toEqual({ recebidos: 1, novos: 1 });
    // 404 = passou pelo token e chegou na rota (ainda não há rodada).
    expect((await t.app.request('/api/rodadas/ultima', t.comOperador())).status).toBe(404);
  });

  it('não abre página: continua indo para o login', async () => {
    for (const pagina of ['/', '/acervo', '/ajustes']) {
      const r = await t.app.request(pagina, t.comOperador());
      expect(r.status).toBe(303);
      expect(r.headers.get('location')).toBe('/entrar');
    }
  });

  it('token errado, ausente ou curto é recusado com 401', async () => {
    expect((await t.app.request('/api/acervo')).status).toBe(401);
    for (const ruim of ['o'.repeat(39), 'x'.repeat(40), `${TOKEN_OPERADOR}x`, 'e'.repeat(40)]) {
      expect((await t.app.request('/api/acervo', bearer(ruim))).status).toBe(401);
    }
    expect((await t.app.request('/api/acervo', { headers: { authorization: TOKEN_OPERADOR } })).status).toBe(401);
    expect((await t.app.request('/api/rodadas/ultima', bearer('x'.repeat(40)))).status).toBe(401);
  });

  it('erros de token não bloqueiam o token certo (o limite do login não vale aqui)', async () => {
    for (let i = 0; i < 6; i++) expect((await t.app.request('/api/acervo', bearer('x'.repeat(40)))).status).toBe(401);
    expect((await t.app.request('/api/acervo', t.comOperador())).status).toBe(200);
  });

  it('sem OPERADOR_TOKEN configurado, o Bearer não vale nada', async () => {
    const sem = await appDeTeste(sql, { cfg: { operadorToken: null } });
    expect((await sem.app.request('/api/acervo', sem.comOperador())).status).toBe(401);
  });

  it('vale nas rotas de entrada mesmo com o ENTRADA_TOKEN desligado', async () => {
    const semEntrada = await appDeTeste(sql, { cfg: { entradaToken: null } });
    expect((await semEntrada.app.request('/api/rodadas/ultima')).status).toBe(503);
    expect((await semEntrada.app.request('/api/rodadas/ultima', semEntrada.comOperador())).status).toBe(404);
  });
});
