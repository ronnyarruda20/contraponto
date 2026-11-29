export type Config = {
  databaseUrl: string;
  deepseekApiKey: string;
  senhaHash: string;
  segredoSessao: string;
  porta: number;
  cookieSeguro: boolean;
  modelos: string[];
  entradaToken: string | null;
  deepseekUrl: string | null;
  operadorToken: string | null;
};

const OBRIGATORIAS = ['DATABASE_URL', 'DEEPSEEK_API_KEY', 'SENHA_HASH_B64', 'SEGREDO_SESSAO'] as const;

export function lerConfig(env: Record<string, string | undefined> = process.env): Config {
  const faltam = OBRIGATORIAS.filter((k) => !env[k]);
  if (faltam.length) throw new Error(`faltam variáveis de ambiente: ${faltam.join(', ')}`);
  const segredo = env.SEGREDO_SESSAO!;
  if (segredo.length < 32) throw new Error('SEGREDO_SESSAO precisa de pelo menos 32 caracteres');
  const entradaToken = env.ENTRADA_TOKEN?.trim() || null;
  if (entradaToken && entradaToken.length < 32) throw new Error('ENTRADA_TOKEN precisa de pelo menos 32 caracteres');
  const deepseekUrl = env.DEEPSEEK_URL?.trim() || null;
  if (deepseekUrl) {
    let ok = /^https?:\/\//.test(deepseekUrl);
    if (ok) { try { ok = !!new URL(deepseekUrl).hostname; } catch { ok = false; } }
    if (!ok) throw new Error('DEEPSEEK_URL precisa ser uma URL http:// ou https:// com endereço');
  }
  const operadorToken = env.OPERADOR_TOKEN?.trim() || null;
  if (operadorToken && operadorToken.length < 32) throw new Error('OPERADOR_TOKEN precisa de pelo menos 32 caracteres');
  // O ENTRADA_TOKEN mora no sistema de fora: se fosse igual, ele ganharia acesso de operador.
  if (operadorToken && operadorToken === entradaToken) throw new Error('OPERADOR_TOKEN precisa ser diferente do ENTRADA_TOKEN');
  return {
    databaseUrl: env.DATABASE_URL!,
    deepseekApiKey: env.DEEPSEEK_API_KEY!,
    senhaHash: Buffer.from(env.SENHA_HASH_B64!, 'base64').toString('utf8'),
    segredoSessao: segredo,
    porta: Number(env.PORTA ?? 3000),
    cookieSeguro: env.COOKIE_SEGURO !== '0',
    modelos: (env.MODELOS ?? 'deepseek-flash,deepseek-v4-pro').split(',').map((s) => s.trim()).filter(Boolean),
    entradaToken,
    deepseekUrl,
    operadorToken,
  };
}
