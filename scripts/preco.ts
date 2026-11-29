// Uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>
// Os valores são o preço de PICO (tabela cheia), em US$ por milhão de tokens; o app cobra metade fora do pico.
import { lerConfig } from '../src/config.js';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';
import { gravarPreco, validarPreco } from '../src/db/precos.js';

const [modelo, entrada, entradaCache, saida] = process.argv.slice(2);
const v = validarPreco({ modelo, entrada, entradaCache, saida });
if ('erro' in v) {
  console.error('uso: npm run preco -- <modelo> <usd_entrada> <usd_entrada_cache> <usd_saida>   (preço de pico, tabela cheia, US$/milhão)');
  process.exit(1);
}
const sql = conectar(lerConfig().databaseUrl);
await migrar(sql);
const p = await gravarPreco(sql, v.preco);
console.log(`preço de ${p.modelo} gravado (preço de pico, tabela cheia): entrada ${p.entrada} · cache ${p.entradaCache} · saída ${p.saida} (US$/milhão)`);
await sql.end();
