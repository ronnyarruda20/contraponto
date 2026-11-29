// Demonstração do palco: o app de verdade com uma DeepSeek falsa e três salas (3, 5 e 50 vozes), para
// conferir o visual no navegador sem gastar crédito. Fica no ar até Ctrl+C.
// Uso: npx tsx dev/palco-demo.ts   (Postgres de dev no ar; usa um banco próprio por porta, contraponto_fumaca_palco_<porta>)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';

const RAIZ = process.env.PALCO_DEMO_PG ?? 'postgres://contraponto:contraponto@localhost:5433';
const PORTA = Number(process.env.PALCO_DEMO_PORTA ?? 3210);
// Um banco por porta: duas demos ao mesmo tempo (em portas diferentes) não apagam os dados uma da outra.
const BANCO = `contraponto_fumaca_palco_${PORTA}`;
const SENHA = 'palco';
const TOKEN = 'p'.repeat(40);
const ATRASO_MS = Number(process.env.PALCO_DEMO_ATRASO ?? 1800);

// A porta é conferida ANTES de mexer no banco: o esquema é apagado e recriado logo abaixo.
await new Promise<void>((ok) => {
  const teste = createServer();
  teste.once('error', () => { console.error(`A porta ${PORTA} já está em uso. Use PALCO_DEMO_PORTA=outra.`); process.exit(1); });
  teste.listen(PORTA, () => teste.close(() => ok())); // sem endereço, igual ao servidor do app
});

const admin = conectar(`${RAIZ}/postgres`);
if (!(await admin`SELECT 1 FROM pg_database WHERE datname = ${BANCO}`).length) await admin.unsafe(`CREATE DATABASE ${BANCO}`);
await admin.end();
const sql = conectar(`${RAIZ}/${BANCO}`);
await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await migrar(sql);
await sql.end();

const FRASES = [
  'Concordo com a Cética no formato, mas o número importa: 2 meses em 12 é 16,7% de desconto. Se o churn mensal hoje passa de 4%, o anual se paga.',
  'O Pragmático olha a planilha e esquece a pessoa. Quem assina por um ano quer sentir que está ganhando, não que está sendo preso.',
  'Ninguém perguntou o óbvio: quem pediu plano anual? Se a Provocadora tiver razão, o problema é a oferta e não o prazo.',
  'Eu testaria com cinco clientes reais antes de mexer no preço. Uma semana, oferta manual, sem construir nada.',
  'Discordo da Cética e do Pragmático ao mesmo tempo: o desconto é pequeno demais para mudar decisão e grande demais para a margem.',
  'O concorrente local cobra menos e entrega pior. Isso é argumento para subir o mensal, não para descontar o anual.',
];
let falas = 0, notas = 0;
const falsa = createServer((req, res) => {
  let corpo = '';
  req.on('data', (p) => { corpo += p; });
  req.on('end', () => {
    const pedido = JSON.parse(corpo) as { messages: { content: string }[]; response_format?: unknown };
    let texto: string;
    if (pedido.response_format && pedido.messages[0].content.startsWith('Você é o relator')) {
      texto = JSON.stringify({ acordos: ['testar antes de construir'], divergencias: ['tamanho do desconto'], veredito: 'Testar com cinco clientes por uma semana.' });
    } else if (pedido.response_format) {
      texto = JSON.stringify({ nota: 4 + (notas++ % 5), motivo: 'dá para testar em uma semana' });
    } else {
      texto = FRASES[falas++ % FRASES.length];
    }
    setTimeout(() => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: texto }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 } }));
    }, pedido.response_format ? 50 : ATRASO_MS);
  });
});
await new Promise<void>((ok) => falsa.listen(0, '127.0.0.1', ok));
const urlFalsa = `http://127.0.0.1:${(falsa.address() as AddressInfo).port}/chat/completions`;

const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] != null));
const app = spawn(process.execPath, ['--import', 'tsx', 'src/servidor.ts'], {
  env: {
    ...env, DATABASE_URL: `${RAIZ}/${BANCO}`, DEEPSEEK_API_KEY: 'falsa', DEEPSEEK_URL: urlFalsa, PORTA: String(PORTA), COOKIE_SEGURO: '0',
    SENHA_HASH_B64: Buffer.from(bcrypt.hashSync(SENHA, 4)).toString('base64'),
    SEGREDO_SESSAO: 's'.repeat(40), OPERADOR_TOKEN: TOKEN, ENTRADA_TOKEN: '',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const fechar = () => { app.kill(); falsa.close(); process.exit(0); };
process.on('SIGINT', fechar);
process.on('SIGTERM', fechar);

const base = `http://127.0.0.1:${PORTA}`;
for (let i = 0; ; i++) {
  try { if ((await fetch(`${base}/saude`)).ok) break; } catch { /* ainda subindo */ }
  if (i > 100) { console.error('o app não subiu'); fechar(); }
  await new Promise((ok) => setTimeout(ok, 200));
}

const PAPEIS = ['Cético: procura o furo', 'Pragmático: olha o número', 'Provocador: vira a pergunta do avesso'];
const PAPEL_LONGO = 'Dona de pet shop de bairro que já tentou três sistemas de assinatura e desistiu de todos por causa do suporte ruim e da cobrança confusa';
const BASE_NOMES = ['Cética', 'Pragmático', 'Provocadora'];
const NOMES = ['Alba', 'Bento', 'Caio', 'Dora', 'Enzo', 'Flora', 'Gael', 'Helô', 'Ivo', 'Jade', 'Kauê', 'Lia', 'Max', 'Nina', 'Otto', 'Pilar', 'Quim', 'Rosa', 'Saulo', 'Tina', 'Ugo', 'Vera', 'Wal', 'Xica', 'Yuri', 'Zeca'];
const membros = (n: number) => Array.from({ length: n }, (_, i) => ({
  nome: i < 3 ? BASE_NOMES[i] : `${NOMES[(i - 3) % NOMES.length]}${i - 3 >= NOMES.length ? ' ' + (Math.floor((i - 3) / NOMES.length) + 1) : ''}`,
  papel: i === 0 ? PAPEL_LONGO : PAPEIS[i % 3], personalidade: 'direto', modelo: 'deepseek-flash', raciocinio: false,
}));
for (const n of [3, 5, 50]) {
  const r = await fetch(`${base}/api/salas`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ titulo: `Vale lançar um plano anual com 2 meses grátis? (${n} vozes)`, rodadas: n > 8 ? 1 : 2, assuntos: [{ titulo: 'Plano anual', texto: 'Dois meses grátis no anual.' }], membros: membros(n) }),
  });
  const corpo = await r.json() as { id?: number; erro?: string };
  console.log(r.ok ? `sala de ${n} vozes: ${base}/salas/${corpo.id}` : `falhou a sala de ${n}: ${corpo.erro}`);
}
console.log(`\nno ar em ${base} · senha: ${SENHA} · Ctrl+C para sair`);
