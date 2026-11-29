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

/**
 * Ajustes da fila de análise. Ficam fora de REGRAS de propósito: a API de ajustes e o MCP não ligam a fila nem mexem
 * no teto (só a página /ajustes, com sessão do dono). O teto é em dólares, com centavos.
 */
export const REGRAS_FILA = {
  fila_intervalo_min: { min: 5, max: 1440, inteiro: true },
  fila_teto_usd_dia: { min: 0.01, max: 20, inteiro: false },
} as const;
export type AjustesFila = {
  ligada: boolean; intervaloMin: number; tetoUsdDia: number;
  /** Último motivo de falha quando a fila se desligou sozinha; '' quando não foi isso. */
  motivoParada: string;
  /** Fila vazia: rever as ideias do último ranking. Ligado por padrão (só um '0' gravado desliga). */
  reverRanking: boolean;
};
export type NovosAjustesFila = { ligada: boolean; intervaloMin: number; tetoUsdDia: number; reverRanking?: boolean };

export async function lerAjustesFila(sql: Sql): Promise<AjustesFila> {
  const v = Object.fromEntries((await sql`SELECT chave, valor FROM ajuste WHERE chave LIKE 'fila\\_%'`).map((l) => [l.chave as string, String(l.valor)]));
  const n = (t: string | undefined, padrao: number) => (t != null && Number.isFinite(Number(t)) && t.trim() !== '' ? Number(t) : padrao);
  return {
    ligada: v.fila_ligada === '1',
    intervaloMin: n(v.fila_intervalo_min, 15),
    tetoUsdDia: n(v.fila_teto_usd_dia, 1),
    motivoParada: v.fila_motivo_parada ?? '',
    reverRanking: v.fila_rever_ranking !== '0',
  };
}

/** Caixa do formulário: só vale quando mudou desde que a página foi montada (`<campo>_antes`); senão, o banco. */
function caixaMexida(f: Record<string, unknown>, campo: string, atual: boolean): boolean {
  const marcada = f[campo] === '1';
  const antes = f[`${campo}_antes`] === '1' ? true : f[`${campo}_antes`] === '0' ? false : null;
  return antes !== null && marcada !== antes ? marcada : atual;
}

/**
 * Formulário da página: intervalo e teto presos no intervalo (vazio ou ilegível mantém o atual). A caixa só liga ou
 * desliga quando o dono a mudou: `fila_ligada_antes` traz o estado de quando a página foi montada. Salvar sem mexer na
 * caixa mantém o banco, para uma página antiga não religar a fila que se desligou sozinha enquanto ela estava aberta.
 */
export function prenderFila(f: Record<string, unknown>, atual: AjustesFila): Required<NovosAjustesFila> {
  const prenderUm = (chave: keyof typeof REGRAS_FILA, v: unknown, a: number) => {
    const r = REGRAS_FILA[chave];
    const bruto = typeof v === 'string' ? v.trim().replace(',', '.') : v;
    const n = r.inteiro ? Math.round(Number(bruto)) : Math.round(Number(bruto) * 100) / 100;
    return bruto === '' || bruto == null || !Number.isFinite(n) ? a : Math.min(r.max, Math.max(r.min, n));
  };
  return {
    ligada: caixaMexida(f, 'fila_ligada', atual.ligada),
    intervaloMin: prenderUm('fila_intervalo_min', f.fila_intervalo_min, atual.intervaloMin),
    tetoUsdDia: prenderUm('fila_teto_usd_dia', f.fila_teto_usd_dia, atual.tetoUsdDia),
    reverRanking: caixaMexida(f, 'fila_rever_ranking', atual.reverRanking),
  };
}

/**
 * Ligar (de desligada para ligada) zera o motivo de "desligada sozinha" e recomeça a conta das falhas seguidas:
 * `fila_ligada_em` guarda o relógio do banco, o mesmo do `concluida_em` dos itens.
 */
export async function gravarAjustesFila(sql: Sql, novo: NovosAjustesFila): Promise<void> {
  await sql.begin(async (tx) => {
    const [l] = await tx`SELECT valor FROM ajuste WHERE chave = 'fila_ligada' FOR UPDATE`;
    const gravar = (chave: string, valor: string) =>
      tx`INSERT INTO ajuste (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    if (novo.ligada && l?.valor !== '1') {
      await gravar('fila_motivo_parada', '');
      await tx`INSERT INTO ajuste (chave, valor) VALUES ('fila_ligada_em', now()::text) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    }
    await gravar('fila_ligada', novo.ligada ? '1' : '0');
    await gravar('fila_intervalo_min', String(novo.intervaloMin));
    await gravar('fila_teto_usd_dia', String(novo.tetoUsdDia));
    // Sem o valor (quem chama não trata da revisão), o banco fica como está.
    if (novo.reverRanking !== undefined) await gravar('fila_rever_ranking', novo.reverRanking ? '1' : '0');
  });
}

/**
 * Segunda triagem (src/triagem2/triagem2.ts). Como a fila, fica fora de REGRAS: só a página /ajustes liga.
 * Desligada por padrão: só um '1' gravado liga.
 */
export async function lerAjustesTriagem2(sql: Sql): Promise<{ ligada: boolean }> {
  const [l] = await sql`SELECT valor FROM ajuste WHERE chave = 'triagem2_ligada'`;
  return { ligada: l?.valor === '1' };
}

/**
 * Formulário da página. A caixa aparece marcada só se a triagem está ligada e não parou sozinha; ela só muda algo
 * quando o dono a mexeu desde que a página foi montada (`triagem2_ligada_antes`). `ligou`: o dono marcou a caixa, o
 * que também zera o "parado". Uma página antiga, salva sem mexer na caixa, não religa nem reabre nada.
 */
export function prenderTriagem2(f: Record<string, unknown>, atual: { ligada: boolean; parado: boolean }): { ligada: boolean; ligou: boolean } {
  const marcada = f.triagem2_ligada === '1';
  const antes = f.triagem2_ligada_antes === '1' ? true : f.triagem2_ligada_antes === '0' ? false : null;
  if (antes === null || marcada === antes) return { ligada: atual.ligada, ligou: false };
  return { ligada: marcada, ligou: marcada };
}

/** `ligou` recomeça a conta das falhas seguidas: só contam as triagens depois da última que existe agora. */
export async function gravarAjustesTriagem2(sql: Sql, novo: { ligada: boolean; ligou: boolean }): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`INSERT INTO ajuste (chave, valor) VALUES ('triagem2_ligada', ${novo.ligada ? '1' : '0'}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    if (novo.ligou) {
      await tx`
        INSERT INTO ajuste (chave, valor) VALUES ('triagem2_zerada_id', (SELECT coalesce(max(id), 0)::text FROM triagem2))
        ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    }
  });
}

export async function gravarAjustes(sql: Sql, mudancas: [ChaveAjuste, string][]): Promise<void> {
  await sql.begin(async (tx) => {
    for (const [chave, valor] of mudancas) {
      await tx`INSERT INTO ajuste (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
    }
  });
}
