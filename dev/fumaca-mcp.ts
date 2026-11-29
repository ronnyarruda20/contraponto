// Fumaça do MCP: o app de verdade (processo próprio) com uma DeepSeek falsa, e o MCP de verdade por stdio
// operando uma sala do começo ao fim. Não gasta crédito.
// Uso: npm run fumaca:mcp   (Postgres de dev no ar; APAGA e recria o banco de TESTE, como o npm test)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import bcrypt from 'bcryptjs';
import { bancoDeTeste, URL_TESTE } from '../test/ajuda/banco.js';

// Trava: bancoDeTeste() faz DROP SCHEMA. Só roda em banco local de teste (o do dono, "contraponto", nunca).
{
  let permitido = false;
  try {
    const u = new URL(URL_TESTE);
    const nome = decodeURIComponent(u.pathname.slice(1));
    permitido = ['localhost', '127.0.0.1'].includes(u.hostname) && (nome.endsWith('_teste') || nome.startsWith('contraponto_fumaca'));
  } catch { /* URL ilegível: recusa */ }
  if (!permitido) {
    console.error('Recusado: a fumaça APAGA o banco apontado por TEST_DATABASE_URL. Use um banco em localhost ou 127.0.0.1 cujo nome termine em "_teste" ou comece com "contraponto_fumaca".');
    process.exit(1);
  }
}

const FRASES = [
  'preço justo depende do valor percebido pelo cliente',
  'canal direto pelo whatsapp custa quase nada',
  'quem paga mesmo é o dono da clínica pequena',
  'teste de uma semana com cinco clientes reais',
  'concorrente local cobra menos e entrega pior',
  'próximo passo: oferta manual antes de construir',
];
// Pedido em modo JSON é do relator (o system começa com "Você é o relator") ou da nota de um membro; o resto é fala.
const SINTESE = { acordos: ['o preço precisa caber no bolso do cliente'], divergencias: ['canal de venda'], veredito: 'Testar com cinco clientes antes de construir.' };
const chamadas = { falas: 0, relator: 0, notas: 0 };
const falsa = createServer((req, res) => {
  let corpo = '';
  req.on('data', (p) => { corpo += p; });
  req.on('end', () => {
    const pedido = JSON.parse(corpo) as { messages: { content: string }[]; response_format?: unknown };
    let texto: string;
    if (pedido.response_format && pedido.messages[0].content.startsWith('Você é o relator')) {
      chamadas.relator++;
      texto = JSON.stringify(SINTESE);
    } else if (pedido.response_format) {
      texto = JSON.stringify({ nota: 5 + (chamadas.notas++ % 3), motivo: 'dá para testar em uma semana' });
    } else {
      texto = `${FRASES[chamadas.falas % FRASES.length]} (${++chamadas.falas})`;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: texto }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 } }));
  });
});
await new Promise<void>((ok) => falsa.listen(0, '127.0.0.1', ok));
const urlFalsa = `http://127.0.0.1:${(falsa.address() as AddressInfo).port}/chat/completions`;

const livre = createServer();
await new Promise<void>((ok) => livre.listen(0, '127.0.0.1', ok));
const porta = (livre.address() as AddressInfo).port;
await new Promise((ok) => livre.close(ok));

await (await bancoDeTeste()).end();
const token = randomBytes(32).toString('hex');
const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] != null));
const app = spawn(process.execPath, ['--import', 'tsx', 'src/servidor.ts'], {
  env: {
    ...env, DATABASE_URL: URL_TESTE, DEEPSEEK_API_KEY: 'falsa', DEEPSEEK_URL: urlFalsa, PORTA: String(porta), COOKIE_SEGURO: '0',
    SENHA_HASH_B64: Buffer.from(bcrypt.hashSync(randomBytes(16).toString('hex'), 4)).toString('base64'),
    SEGREDO_SESSAO: randomBytes(32).toString('hex'), OPERADOR_TOKEN: token, ENTRADA_TOKEN: '',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});

const base = `http://127.0.0.1:${porta}`;
const mcp = new Client({ name: 'fumaca', version: '0.0.0' });
let falhou = false;
try {
  for (let i = 0; ; i++) {
    const r = await fetch(`${base}/saude`).catch(() => null);
    if (r?.ok) break;
    if (i >= 100) throw new Error('o app não subiu em 20 s');
    await new Promise((ok) => setTimeout(ok, 200));
  }
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', 'mcp/servidor.ts'],
    env: { ...env, CONTRAPONTO_URL: base, CONTRAPONTO_TOKEN: token },
  }));
  const chamar = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await mcp.callTool({ name, arguments: args });
    const texto = (r.content as { text: string }[])[0].text;
    if (r.isError) throw new Error(`${name}: ${texto}`);
    return JSON.parse(texto);
  };
  const conferir = (ok: boolean, passo: string) => {
    if (!ok) throw new Error(`falhou: ${passo}`);
    console.log(`✓ ${passo}`);
  };

  const { tools } = await mcp.listTools();
  conferir(tools.length === 26, `MCP por stdio com ${tools.length} ferramentas`);
  conferir((await chamar('saude')).banco === 'respondendo', 'saude: app no ar e banco respondendo');
  await chamar('cadastrar_preco', { modelo: 'deepseek-flash', entrada: 0.27, entrada_cache: 0.07, saida: 1.1 });
  await chamar('cadastrar_preco', { modelo: 'deepseek-v4-pro', entrada: 0.5, entrada_cache: 0.1, saida: 2 });
  const { id } = await chamar('criar_sala', { titulo: 'Fumaça', rodadas: 2, assuntos: [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50 por um diagnóstico?' }] });
  conferir(Number.isInteger(id), `criar_sala: sala ${id} pausada`);
  conferir((await chamar('iniciar_sala', { sala_id: id })).ok === true, 'iniciar_sala');
  let espera = await chamar('esperar_sala', { sala_id: id, desde_fala: 0, novas: 40 });
  for (let i = 0; i < 5 && espera.sala.estado === 'rodando'; i++) espera = await chamar('esperar_sala', { sala_id: id, desde_fala: 0, novas: 40 });
  conferir(espera.sala.motivoPausa === 'rodadas concluídas' && espera.falas.length === 6, `esperar_sala: ${espera.falas.length} falas, ${espera.motivo}`);
  conferir(espera.falas.every((f: { custoUsd: number | null }) => f.custoUsd != null), 'custo gravado em cada fala');
  // A síntese automática foi reivindicada antes da pausa: espera ela sair de "gerando" (tempo de verdade, no máximo 10 s).
  let sintese = await chamar('ver_sintese', { sala_id: id });
  for (let i = 0; i < 50 && sintese.andamento === 'gerando'; i++) {
    await new Promise((ok) => setTimeout(ok, 200));
    sintese = await chamar('ver_sintese', { sala_id: id });
  }
  conferir(sintese.sintese?.placar.length === 3 && sintese.sintese.media === 6 && sintese.sintese.custoUsd != null,
    `ver_sintese: síntese pronta, placar de ${sintese.sintese?.placar.length} com média ${sintese.sintese?.media} e custo`);
  const md: string = await mcp.callTool({ name: 'exportar_sala', arguments: { sala_id: id } }).then((r) => (r.content as { text: string }[])[0].text);
  conferir(md.startsWith('# Fumaça') && md.includes('## Síntese') && md.includes('| Membro | Nota | Motivo |'), 'exportar_sala: Markdown com fio, síntese e placar');
  await chamar('mandar_mensagem', { sala_id: id, texto: '@Cética e se for R$ 30?' });
  conferir((await chamar('encerrar_sala', { sala_id: id })).estado === 'encerrada' && chamadas.relator === 1, 'mandar_mensagem e encerrar_sala (sem síntese nova)');
  const c = await chamar('consultar_sala', { titulo: 'Consulta', rodadas: 1, assuntos: [{ titulo: 'Canal', texto: 'WhatsApp ou e-mail?' }] });
  conferir(c.motivoPausa === 'rodadas concluídas' && c.sintese?.placar.length === 3 && c.custoUsd != null, `consultar_sala: sala ${c.salaId} de ponta a ponta com síntese`);
  const d = await chamar('diagnostico');
  conferir(d.gasto7d.some((g: { modelo: string }) => g.modelo === 'deepseek-flash') && d.gasto7d.some((g: { modelo: string }) => g.modelo === 'síntese (relator e placar)')
    && d.deepseekEmUso === 0, 'diagnostico: gasto por modelo, síntese e nada em andamento');
  conferir(chamadas.falas === 9 && chamadas.relator === 2 && chamadas.notas === 6,
    `DeepSeek falsa recebeu ${chamadas.falas} falas, ${chamadas.relator} relatores e ${chamadas.notas} notas`);
  console.log('fumaça do MCP: tudo certo');
} catch (e) {
  falhou = true;
  console.error((e as Error).message);
} finally {
  await mcp.close().catch(() => {});
  app.kill();
  falsa.close();
}
process.exit(falhou ? 1 : 0);
