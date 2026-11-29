// App completo com cliente falso, um cookie de sessão válido e o token de operador.
import bcrypt from 'bcryptjs';
import type { Config } from '../../src/config.js';
import type { Sql } from '../../src/db/conexao.js';
import { criarFila } from '../../src/fila/fila.js';
import { criarRodadas } from '../../src/rodada/rodada.js';
import { criarExecutor } from '../../src/sala/executor.js';
import { criarApp } from '../../src/web/app.js';
import { clienteRodada } from './clienteRodada.js';

export const TOKEN_OPERADOR = 'o'.repeat(40);

export async function appDeTeste(
  sql: Sql,
  op: { cfg?: Partial<Config>; deepseekEmUso?: () => number; cliente?: ReturnType<typeof clienteRodada>; agora?: () => Date } = {},
) {
  const cfg: Config = {
    databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32),
    porta: 0, cookieSeguro: false, modelos: ['deepseek-flash', 'deepseek-v4-pro'], entradaToken: 'e'.repeat(40), deepseekUrl: null,
    operadorToken: TOKEN_OPERADOR, ...op.cfg,
  };
  const cli = op.cliente ?? clienteRodada();
  const executor = criarExecutor({ sql, cliente: cli, modeloRelator: 'deepseek-v4-pro' });
  const rodadas = criarRodadas({ sql, cliente: cli, executor, modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' } });
  const fila = criarFila({ sql, cliente: cli, executor, modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' }, ...(op.agora ? { agora: op.agora } : {}) });
  const app = criarApp({ sql, executor, cfg, rodadas, deepseekEmUso: op.deepseekEmUso, fila });
  const r = await app.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'certa' }) });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const comSessao = (init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as object), cookie } });
  const comOperador = (init: RequestInit = {}): RequestInit =>
    ({ ...init, headers: { 'content-type': 'application/json', ...(init.headers as object), authorization: `Bearer ${TOKEN_OPERADOR}` } });
  return { app, rodadas, fila, executor, cli, comSessao, comOperador };
}
