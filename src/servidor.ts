import { serve } from '@hono/node-server';
import { lerConfig } from './config.js';
import { conectar } from './db/conexao.js';
import { migrar } from './db/migrar.js';
import { lerAjustes, pausarRodando } from './db/repositorio.js';
import { criarCliente } from './deepseek/cliente.js';
import { criarExecutor } from './sala/executor.js';
import { criarApp } from './web/app.js';

const cfg = lerConfig();
const sql = conectar(cfg.databaseUrl);
const aplicadas = await migrar(sql);
if (aplicadas.length) console.log('migrações aplicadas:', aplicadas.join(', '));
const voltaram = await pausarRodando(sql);
if (voltaram) console.log(`${voltaram} sala(s) voltaram como pausadas`);

let maxParalelo = (await lerAjustes(sql)).maxParalelo;
setInterval(async () => { maxParalelo = (await lerAjustes(sql).catch(() => ({ maxParalelo }))).maxParalelo; }, 30_000).unref();

const cliente = criarCliente({ chave: cfg.deepseekApiKey, limite: () => maxParalelo });
const executor = criarExecutor({ sql, cliente });
const app = criarApp({ sql, executor, cfg });

const servidor = serve({ fetch: app.fetch, port: cfg.porta }, (i) => console.log(`Contraponto em http://localhost:${i.port}`));

// docker stop manda SIGTERM. Conexões SSE abertas seguram o close(): o relógio de 5 s garante a saída.
// Sala e rodada que ficarem no meio se recuperam na próxima subida.
let saindo = false;
function sair(sinal: string) {
  if (saindo) return;
  saindo = true;
  console.log(`${sinal}: desligando`);
  setTimeout(() => process.exit(0), 5_000).unref();
  servidor.close(() => {
    sql.end({ timeout: 2 }).finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => sair('SIGTERM'));
process.on('SIGINT', () => sair('SIGINT'));
