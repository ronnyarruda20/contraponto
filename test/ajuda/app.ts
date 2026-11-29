// App completo com cliente falso e um cookie de sessão válido.
import bcrypt from 'bcryptjs';
import type { Config } from '../../src/config.js';
import type { Sql } from '../../src/db/conexao.js';
import { criarRodadas } from '../../src/rodada/rodada.js';
import { criarExecutor } from '../../src/sala/executor.js';
import { criarApp } from '../../src/web/app.js';
import { clienteRodada } from './clienteRodada.js';

export async function appDeTeste(sql: Sql) {
  const cfg: Config = {
    databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32),
    porta: 0, cookieSeguro: false, modelos: ['deepseek-flash', 'deepseek-v4-pro'], entradaToken: 'e'.repeat(40), deepseekUrl: null,
  };
  const cli = clienteRodada();
  const executor = criarExecutor({ sql, cliente: cli });
  const rodadas = criarRodadas({ sql, cliente: cli, executor, modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' } });
  const app = criarApp({ sql, executor, cfg, rodadas });
  const r = await app.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'certa' }) });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const comSessao = (init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as object), cookie } });
  return { app, rodadas, comSessao };
}
