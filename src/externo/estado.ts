import type { Sql } from '../db/conexao.js';
import { data, umaLinha } from './entrada.js';

export type FonteEstado = {
  fonte: string; tema: string; ok: boolean; lidos: number; erro: string | null;
  lidaEm: Date | null; itens24h: number; itensTotal: number;
};
export type EstadoColetor = { origem: string; totalItens: number; itens24h: number; fontes: FonteEstado[] };

const MAX_FONTES = 500;
// Inteiro >= 0 que cabe num int do Postgres; ausente, negativo, fracionário ou não numérico vira 0.
const inteiro = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 2_147_483_647 ? v : 0);

export function validarEstado(corpo: unknown): EstadoColetor | { erro: string } {
  const c = (corpo ?? {}) as { origem?: unknown; total_itens?: unknown; itens_24h?: unknown; fontes?: unknown };
  const origem = typeof c.origem === 'string' ? c.origem.trim() : '';
  if (!/^[a-z0-9_-]{1,60}$/.test(origem)) return { erro: 'origem precisa ser 1 a 60 caracteres entre a-z, 0-9, _ e -' };
  if (!Array.isArray(c.fontes)) return { erro: 'fontes precisa ser uma lista' };
  if (c.fontes.length > MAX_FONTES) return { erro: `no máximo ${MAX_FONTES} fontes por retrato` };
  const porNome = new Map<string, FonteEstado>();
  for (const [i, bruto] of c.fontes.entries()) {
    const x = (bruto ?? {}) as Record<string, unknown>;
    const fonte = umaLinha(x.fonte, 100);
    if (!fonte) return { erro: `fonte ${i}: o nome é obrigatório` };
    porNome.delete(fonte); // repetida: fica a última
    porNome.set(fonte, {
      fonte, tema: umaLinha(x.tema, 100), ok: x.ok === true, lidos: inteiro(x.lidos),
      erro: umaLinha(x.erro, 300) || null, lidaEm: data(x.lida_em),
      itens24h: inteiro(x.itens_24h), itensTotal: inteiro(x.itens_total),
    });
  }
  return { origem, totalItens: inteiro(c.total_itens), itens24h: inteiro(c.itens_24h), fontes: [...porNome.values()] };
}

// Cada envio é um retrato completo: o que não veio sai da tabela daquela origem.
export async function gravarEstado(sql: Sql, e: EstadoColetor): Promise<{ fontes: number }> {
  await sql.begin(async (t) => {
    await t`
      INSERT INTO coletor_estado (origem, total_itens, itens_24h, recebido_em) VALUES (${e.origem}, ${e.totalItens}, ${e.itens24h}, now())
      ON CONFLICT (origem) DO UPDATE SET total_itens = EXCLUDED.total_itens, itens_24h = EXCLUDED.itens_24h, recebido_em = now()`;
    await t`DELETE FROM coletor_fonte WHERE origem = ${e.origem}`;
    if (e.fontes.length === 0) return;
    const linhas = e.fontes.map((f) => ({
      origem: e.origem, fonte: f.fonte, tema: f.tema, ok: f.ok, lidos: f.lidos, erro: f.erro,
      lida_em: f.lidaEm, itens_24h: f.itens24h, itens_total: f.itensTotal,
    }));
    await t`INSERT INTO coletor_fonte ${t(linhas, 'origem', 'fonte', 'tema', 'ok', 'lidos', 'erro', 'lida_em', 'itens_24h', 'itens_total')}`;
  });
  return { fontes: e.fontes.length };
}
