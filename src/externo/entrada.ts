import type { Sql } from '../db/conexao.js';

export type ItemEntrada = {
  idOrigem: string; fonte: string; tema: string; titulo: string;
  link: string | null; resumo: string; publicadoEm: Date | null;
};

const MAX_ITENS = 2000;
// Postgres text recusa NUL; sem tirar, o lote inteiro falha e o coletor reenvia o mesmo lote para sempre.
export const corta = (v: unknown, n: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\u0000/g, '').trim().slice(0, n).toWellFormed() : '');
// Campos que vão numa linha só dentro dos prompts.
export const umaLinha = (v: unknown, n: number) => corta(v, n * 4).replace(/[\r\n]+/g, ' ').trim().slice(0, n).toWellFormed();

export function linkSeguro(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^https?:\/\//i.test(t) ? t.slice(0, 2000) : null;
}

export function data(v: unknown): Date | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  const ano = d.getUTCFullYear();
  return Number.isNaN(d.getTime()) || ano < 1970 || ano > 2100 ? null : d;
}

export function validarEntrada(corpo: unknown): { origem: string; itens: ItemEntrada[] } | { erro: string } {
  const c = corpo as { origem?: unknown; itens?: unknown } | null;
  const origem = typeof c?.origem === 'string' ? c.origem.trim() : '';
  if (!/^[a-z0-9_-]{1,60}$/.test(origem)) return { erro: 'origem precisa ser 1 a 60 caracteres entre a-z, 0-9, _ e -' };
  if (!Array.isArray(c?.itens) || c.itens.length === 0) return { erro: 'itens precisa ser uma lista não vazia' };
  if (c.itens.length > MAX_ITENS) return { erro: `no máximo ${MAX_ITENS} itens por chamada` };
  const itens: ItemEntrada[] = [];
  for (const [i, bruto] of c.itens.entries()) {
    const x = (bruto ?? {}) as Record<string, unknown>;
    const idOrigem = corta(x.id_origem, 200);
    const titulo = umaLinha(x.titulo, 500);
    if (!idOrigem || !titulo) return { erro: `item ${i}: id_origem e titulo são obrigatórios` };
    itens.push({
      idOrigem, titulo,
      fonte: umaLinha(x.fonte, 100), tema: umaLinha(x.tema, 100), resumo: corta(x.resumo, 2000),
      link: linkSeguro(x.link), publicadoEm: data(x.publicado_em),
    });
  }
  return { origem, itens };
}

export async function gravarItens(sql: Sql, origem: string, itens: ItemEntrada[]): Promise<{ recebidos: number; novos: number }> {
  let novos = 0;
  for (let i = 0; i < itens.length; i += 500) {
    const linhas = itens.slice(i, i + 500).map((x) => ({
      origem, id_origem: x.idOrigem, fonte: x.fonte, tema: x.tema, titulo: x.titulo,
      link: x.link, resumo: x.resumo, publicado_em: x.publicadoEm,
    }));
    const r = await sql`
      INSERT INTO item_externo ${sql(linhas, 'origem', 'id_origem', 'fonte', 'tema', 'titulo', 'link', 'resumo', 'publicado_em')}
      ON CONFLICT (origem, id_origem) DO NOTHING RETURNING id`;
    novos += r.length;
  }
  return { recebidos: itens.length, novos };
}
