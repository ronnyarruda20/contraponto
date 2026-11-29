import { serve } from '@hono/node-server';
import { lerConfig } from './config.js';
import { conectar } from './db/conexao.js';
import { migrar } from './db/migrar.js';
import { lerAjustes, pausarRodando } from './db/repositorio.js';
import { falharGerando } from './db/sintese.js';
import { criarCliente } from './deepseek/cliente.js';
import { criarFila } from './fila/fila.js';
import { criarRanking } from './ranking/ranking.js';
import { criarRodadas } from './rodada/rodada.js';
import { criarExecutor } from './sala/executor.js';
import { criarTriagem2 } from './triagem2/triagem2.js';
import { criarApp } from './web/app.js';

const cfg = lerConfig();
const sql = conectar(cfg.databaseUrl);
const aplicadas = await migrar(sql);
if (aplicadas.length) console.log('migrações aplicadas:', aplicadas.join(', '));
const voltaram = await pausarRodando(sql);
if (voltaram) console.log(`${voltaram} sala(s) voltaram como pausadas`);
const sinteses = await falharGerando(sql);
if (sinteses) console.log(`${sinteses} síntese(s) marcadas como falhou (o app reiniciou)`);

let maxParalelo = (await lerAjustes(sql)).maxParalelo;
setInterval(async () => { maxParalelo = (await lerAjustes(sql).catch(() => ({ maxParalelo }))).maxParalelo; }, 30_000).unref();

const cliente = criarCliente({ chave: cfg.deepseekApiKey, limite: () => maxParalelo, ...(cfg.deepseekUrl ? { url: cfg.deepseekUrl } : {}) });
const executor = criarExecutor({ sql, cliente, modeloRelator: cfg.modelos[1] ?? cfg.modelos[0] });
// Ranking do acervo: a rodada pronta e a fila que mudou o acervo pedem; o tick abaixo gera, um por vez.
const ranking = criarRanking({ sql, cliente, modelos: { rapido: cfg.modelos[0] } });
const rankingPreso = await ranking.recuperar();
if (rankingPreso) console.log(`${rankingPreso} ranking(s) do acervo marcados como falhou (o app reiniciou)`);
const rodadas = criarRodadas({
  sql, cliente, executor,
  modelos: { rapido: cfg.modelos[0], forte: cfg.modelos[1] ?? cfg.modelos[0] },
  ranking,
});
const presas = await rodadas.recuperar();
if (presas) console.log(`${presas} rodada(s) marcadas como falhou (o app reiniciou)`);
const fila = criarFila({
  sql, cliente, executor,
  modelos: { rapido: cfg.modelos[0], forte: cfg.modelos[1] ?? cfg.modelos[0] },
  ranking,
});
const filaPresa = await fila.recuperar();
if (filaPresa) console.log(`${filaPresa} item(ns) da fila de análise estavam no meio (o app reiniciou)`);
// Segunda triagem: 20 perfis avaliam as ideias com mais de 50 pontos no ranking (desligada por padrão; liga em Ajustes).
const triagem2 = criarTriagem2({ sql, cliente, modelos: { rapido: cfg.modelos[0] } });
const triagem2Presa = await triagem2.recuperar();
if (triagem2Presa) console.log(`${triagem2Presa} segunda(s) triagem(ns) marcadas como falhou (o app reiniciou)`);
if (cfg.deepseekUrl) { const u = new URL(cfg.deepseekUrl); console.log(`DEEPSEEK_URL ativo: ${u.protocol}//${u.host}`); }
if (!cfg.entradaToken) console.log('ENTRADA_TOKEN vazio: entrada de itens e rodada diária desligadas');
const app = criarApp({ sql, executor, cfg, rodadas, deepseekEmUso: cliente.emUso, fila });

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
// A cada 30 s, o ranking (se há pedido), depois a fila e depois a segunda triagem decidem se começam (o intervalo da
// fila é o do ajuste). Os três `tick` nunca rejeitam.
setInterval(() => {
  if (saindo) return;
  void ranking.tick()
    .then((r) => { if (r === 'iniciou') console.log('ranking do acervo: começou a gerar'); })
    .then(() => (saindo ? undefined : fila.tick()))
    .then((r) => { if (r === 'iniciou') console.log('fila de análise: começou uma análise'); })
    .then(() => (saindo ? undefined : triagem2.tick()))
    .then((r) => { if (r === 'iniciou') console.log('segunda triagem: começou a avaliar uma ideia'); })
    .catch((e) => console.error('tick do ranking, da fila ou da segunda triagem:', e));
}, 30_000).unref();

process.on('SIGTERM', () => sair('SIGTERM'));
process.on('SIGINT', () => sair('SIGINT'));
