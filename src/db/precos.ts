import type { Sql } from './conexao.js';

/** US$ por milhão de tokens, preço de PICO (tabela cheia); o app cobra metade fora do pico. */
export type NovoPreco = { modelo: string; entrada: number; entradaCache: number; saida: number };
export type LinhaPreco = NovoPreco & { vigenteDesde: Date };

// Número de verdade ou texto numérico não vazio ('' viraria 0 com Number()).
const valor = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);

/** Regra única do `npm run preco` e do POST /api/precos: modelo de 1 a 100 caracteres e três números finitos ≥ 0. */
export function validarPreco(corpo: unknown): { preco: NovoPreco } | { erro: string } {
  const b = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const modelo = typeof b.modelo === 'string' ? b.modelo.trim() : '';
  if (modelo.includes('\u0000')) return { erro: 'modelo não pode conter o caractere nulo (\\u0000)' };
  if (!modelo || modelo.length > 100) return { erro: 'modelo precisa ter de 1 a 100 caracteres' };
  const [entrada, entradaCache, saida] = [b.entrada, b.entradaCache, b.saida].map(valor);
  if (![entrada, entradaCache, saida].every((n) => Number.isFinite(n) && n >= 0)) {
    return { erro: 'entrada, entradaCache e saida precisam ser números maiores ou iguais a zero (US$ por milhão, preço de pico)' };
  }
  return { preco: { modelo, entrada, entradaCache, saida } };
}

export async function gravarPreco(sql: Sql, p: NovoPreco): Promise<LinhaPreco> {
  const [l] = await sql`
    INSERT INTO preco (modelo, usd_por_milhao_entrada, usd_por_milhao_entrada_cache, usd_por_milhao_saida)
    VALUES (${p.modelo}, ${p.entrada}, ${p.entradaCache}, ${p.saida}) RETURNING vigente_desde`;
  return { ...p, vigenteDesde: l.vigente_desde };
}

export async function listarPrecos(sql: Sql): Promise<LinhaPreco[]> {
  const linhas = await sql`
    SELECT modelo, usd_por_milhao_entrada e, usd_por_milhao_entrada_cache c, usd_por_milhao_saida s, vigente_desde
    FROM preco ORDER BY modelo, vigente_desde DESC`;
  return linhas.map((l) => ({ modelo: l.modelo, entrada: Number(l.e), entradaCache: Number(l.c), saida: Number(l.s), vigenteDesde: l.vigente_desde }));
}
