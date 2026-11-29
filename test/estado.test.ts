import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { gravarEstado, validarEstado } from '../src/externo/estado.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const fonte = (nome: string, o: Record<string, unknown> = {}) => ({ fonte: nome, tema: 'dinheiro', ok: true, lidos: 12, erro: null, lida_em: '2026-11-29T10:00:00Z', itens_24h: 5, itens_total: 80, ...o });
const valido = (corpo: unknown) => {
  const v = validarEstado(corpo);
  if ('erro' in v) throw new Error(v.erro);
  return v;
};

describe('validarEstado', () => {
  it('normaliza um retrato válido', () => {
    const v = valido({
      origem: 'coletor', total_itens: 300, itens_24h: 40,
      fontes: [
        fonte('feed-a'),
        fonte('feed-b', { ok: 'sim', lidos: -3, erro: '  ', lida_em: 'lixo', itens_24h: 2.5, itens_total: 'x' }),
        fonte('feed\r\nc\u0000d', { ok: false, erro: 'falhou\nde novo' }),
      ],
    });
    expect(v).toMatchObject({ origem: 'coletor', totalItens: 300, itens24h: 40 });
    expect(v.fontes[0]).toMatchObject({ fonte: 'feed-a', tema: 'dinheiro', ok: true, lidos: 12, erro: null, itens24h: 5, itensTotal: 80 });
    expect(v.fontes[0].lidaEm?.toISOString()).toBe('2026-11-29T10:00:00.000Z');
    expect(v.fontes[1]).toMatchObject({ ok: false, lidos: 0, erro: null, lidaEm: null, itens24h: 0, itensTotal: 0 });
    expect(v.fontes[2]).toMatchObject({ fonte: 'feed cd', ok: false, erro: 'falhou de novo' });
  });

  it('totais ausentes ou ruins viram 0; lista vazia é válida', () => {
    expect(valido({ origem: 'coletor', total_itens: -1, fontes: [] })).toEqual({ origem: 'coletor', totalItens: 0, itens24h: 0, fontes: [] });
  });

  it('recusa corpo nulo, origem inválida, fontes que não é lista, 501 fontes e fonte sem nome', () => {
    expect(validarEstado(null)).toHaveProperty('erro');
    expect(validarEstado({ origem: 'Com Espaço', fontes: [] })).toHaveProperty('erro');
    expect(validarEstado({ origem: 'coletor', fontes: 'x' })).toHaveProperty('erro');
    expect(validarEstado({ origem: 'coletor', fontes: Array.from({ length: 501 }, (_, i) => fonte(`f${i}`)) })).toHaveProperty('erro');
    const semNome = validarEstado({ origem: 'coletor', fontes: [fonte('a'), fonte('  ')] });
    expect(semNome).toHaveProperty('erro');
    expect((semNome as { erro: string }).erro).toMatch(/1/);
  });

  it('fonte repetida: fica a última', () => {
    const v = valido({ origem: 'coletor', fontes: [fonte('a', { lidos: 1 }), fonte('b'), fonte('a', { lidos: 9 })] });
    expect(v.fontes.map((f) => [f.fonte, f.lidos])).toEqual([['b', 12], ['a', 9]]);
  });
});

describe('surrogate solto no nome', () => {
  it('nomes que só diferem num surrogate solto não derrubam a gravação', async () => {
    const v = valido({ origem: 'surr', fontes: [fonte('feed\ud83d'), fonte('feed\ude00')] });
    expect(v.fontes.every((f) => f.fonte.isWellFormed())).toBe(true);
    expect(v.fontes).toHaveLength(1);
    await expect(gravarEstado(sql, v)).resolves.toEqual({ fontes: 1 });
  });
});

describe('gravarEstado', () => {
  it('grava; novo retrato da mesma origem remove as fontes que saíram; outra origem não é tocada', async () => {
    expect(await gravarEstado(sql, valido({ origem: 'coletor', total_itens: 10, itens_24h: 4, fontes: [fonte('a'), fonte('b'), fonte('c')] }))).toEqual({ fontes: 3 });
    await gravarEstado(sql, valido({ origem: 'outro', fontes: [fonte('z')] }));
    const [{ recebido_em: antes }] = await sql`SELECT recebido_em FROM coletor_estado WHERE origem = 'coletor'`;

    expect(await gravarEstado(sql, valido({ origem: 'coletor', total_itens: 11, itens_24h: 5, fontes: [fonte('a', { lidos: 99 })] }))).toEqual({ fontes: 1 });
    const fontes = await sql`SELECT fonte, lidos FROM coletor_fonte WHERE origem = 'coletor' ORDER BY fonte`;
    expect(fontes.map((f) => [f.fonte, f.lidos])).toEqual([['a', 99]]);
    const [e] = await sql`SELECT total_itens, itens_24h, recebido_em FROM coletor_estado WHERE origem = 'coletor'`;
    expect(e).toMatchObject({ total_itens: 11, itens_24h: 5 });
    expect(e.recebido_em.getTime()).toBeGreaterThan(antes.getTime());
    const outras = await sql`SELECT fonte FROM coletor_fonte WHERE origem = 'outro'`;
    expect(outras).toHaveLength(1);
  });

  it('retrato sem fontes limpa as da origem', async () => {
    await gravarEstado(sql, valido({ origem: 'vazia', fontes: [fonte('a')] }));
    expect(await gravarEstado(sql, valido({ origem: 'vazia', fontes: [] }))).toEqual({ fontes: 0 });
    expect(await sql`SELECT 1 FROM coletor_fonte WHERE origem = 'vazia'`).toHaveLength(0);
  });
});
