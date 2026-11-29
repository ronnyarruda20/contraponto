// Uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>
// Os valores são o preço de PICO (tabela cheia), em US$ por milhão de tokens; o app cobra metade fora do pico.
import { lerConfig } from '../src/config.js';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';

const [modelo, e, c, s] = process.argv.slice(2);
if (!modelo || [e, c, s].some((v) => v == null || v.trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) {
  console.error('uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>   (preço de pico, tabela cheia, US$/milhão)');
  process.exit(1);
}
const sql = conectar(lerConfig().databaseUrl);
await migrar(sql);
await sql`INSERT INTO preco (modelo, usd_por_milhao_entrada, usd_por_milhao_entrada_cache, usd_por_milhao_saida) VALUES (${modelo}, ${e}, ${c}, ${s})`;
console.log(`preço de ${modelo} gravado (preço de pico, tabela cheia): entrada ${e} · cache ${c} · saída ${s} (US$/milhão)`);
await sql.end();
