// Uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>   (US$ por milhão de tokens)
import { lerConfig } from '../src/config.js';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';

const [modelo, e, c, s] = process.argv.slice(2);
if (!modelo || [e, c, s].some((v) => v == null || Number.isNaN(Number(v)))) {
  console.error('uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>');
  process.exit(1);
}
const sql = conectar(lerConfig().databaseUrl);
await migrar(sql);
await sql`INSERT INTO preco (modelo, usd_por_milhao_entrada, usd_por_milhao_entrada_cache, usd_por_milhao_saida) VALUES (${modelo}, ${e}, ${c}, ${s})`;
console.log(`preço de ${modelo} gravado: entrada ${e} · cache ${c} · saída ${s} (US$/milhão)`);
await sql.end();
