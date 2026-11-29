import { afterAll, describe, expect, it } from 'vitest';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';
import { URL_TESTE } from './ajuda/banco.js';

const sql = conectar(URL_TESTE);
afterAll(() => sql.end());

describe('migrar', () => {
  it('aplica 001 num banco vazio e não reaplica', async () => {
    await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    expect(await migrar(sql)).toEqual(['001_inicial.sql', '002_rodada_acervo.sql', '003_monitor.sql', '004_sintese.sql']);
    expect(await migrar(sql)).toEqual([]);
    const [a] = await sql`SELECT valor FROM ajuste WHERE chave = 'max_paralelo'`;
    expect(a.valor).toBe('3');
  });
});
