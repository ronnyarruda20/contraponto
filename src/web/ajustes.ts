import { lerAjustesRodada } from '../db/acervo.js';
import type { Sql } from '../db/conexao.js';
import { lerAjustes } from '../db/repositorio.js';

export const MAX_CONTEXTO = 20_000;

/** Intervalo de cada ajuste numérico. A tela de ajustes prende o valor no intervalo; a API recusa o que sai dele. */
export const REGRAS = {
  max_paralelo: { min: 1, max: 10, inteiro: true },
  limite_eco: { min: 0.1, max: 1, inteiro: false },
  rodadas_padrao: { min: 1, max: 50, inteiro: true },
  tamanho_max_assunto_kb: { min: 1, max: 1024, inteiro: true },
  max_itens_rodada: { min: 1, max: 40, inteiro: true },
  max_ideias_debate: { min: 1, max: 8, inteiro: true },
  rodadas_diaria: { min: 1, max: 6, inteiro: true },
} as const;
export type ChaveNumerica = keyof typeof REGRAS;
export type ChaveAjuste = ChaveNumerica | 'contexto_dono';
export const CHAVES: ChaveAjuste[] = [...(Object.keys(REGRAS) as ChaveNumerica[]), 'contexto_dono'];
export type TodosAjustes = Record<ChaveNumerica, number> & { contexto_dono: string };

/** Valor do formulário preso no intervalo; vazio ou ilegível mantém o atual. */
export function prender(chave: ChaveNumerica, v: unknown, atual: number): number {
  const r = REGRAS[chave];
  const n = r.inteiro ? Math.round(Number(v)) : Number(v);
  return v === '' || v == null || !Number.isFinite(n) ? atual : Math.min(r.max, Math.max(r.min, n));
}

export async function lerTodosAjustes(sql: Sql): Promise<TodosAjustes> {
  const a = await lerAjustes(sql);
  const r = await lerAjustesRodada(sql);
  return {
    max_paralelo: a.maxParalelo, limite_eco: a.limiteEco, rodadas_padrao: a.rodadasPadrao, tamanho_max_assunto_kb: a.tamanhoMaxAssuntoKb,
    max_itens_rodada: r.maxItensRodada, max_ideias_debate: r.maxIdeiasDebate, rodadas_diaria: r.rodadasDiaria, contexto_dono: r.contextoDono,
  };
}

/** PUT /api/ajustes: JSON parcial. Chave desconhecida ou valor fora do intervalo recusa o pedido inteiro. */
export function validarAjustes(corpo: unknown): { mudancas: [ChaveAjuste, string][] } | { erro: string } {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { erro: 'corpo precisa ser um objeto JSON' };
  const mudancas: [ChaveAjuste, string][] = [];
  for (const [chave, v] of Object.entries(corpo)) {
    if (chave === 'contexto_dono') {
      if (typeof v !== 'string') return { erro: 'contexto_dono precisa ser texto' };
      if (v.includes('\u0000')) return { erro: 'contexto_dono não pode conter o caractere nulo (\\u0000)' };
      const t = v.trim();
      if (t.length > MAX_CONTEXTO) return { erro: `contexto_dono passa de ${MAX_CONTEXTO} caracteres` };
      mudancas.push([chave, t]);
      continue;
    }
    if (typeof v === 'string' && v.includes('\u0000')) return { erro: `${chave.slice(0, 60)} não pode conter o caractere nulo (\\u0000)` };
    if (!Object.hasOwn(REGRAS, chave)) return { erro: `chave desconhecida: ${chave.slice(0, 60)}` };
    const r = REGRAS[chave as ChaveNumerica];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (!Number.isFinite(n) || (r.inteiro && !Number.isInteger(n)) || n < r.min || n > r.max) {
      return { erro: `${chave} precisa ser ${r.inteiro ? 'um inteiro' : 'um número'} de ${r.min} a ${r.max}` };
    }
    mudancas.push([chave as ChaveNumerica, String(n)]);
  }
  return { mudancas };
}

export async function gravarAjustes(sql: Sql, mudancas: [ChaveAjuste, string][]): Promise<void> {
  await sql.begin(async (tx) => {
    for (const [chave, valor] of mudancas) {
      await tx`INSERT INTO ajuste (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    }
  });
}
