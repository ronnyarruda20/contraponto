import { conectar, type Sql } from '../../src/db/conexao.js';
import { migrar } from '../../src/db/migrar.js';

export const URL_TESTE =
  process.env.TEST_DATABASE_URL ?? 'postgres://contraponto:contraponto@localhost:5433/contraponto_teste';

export async function bancoDeTeste(): Promise<Sql> {
  const sql = conectar(URL_TESTE);
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrar(sql);
  return sql;
}
