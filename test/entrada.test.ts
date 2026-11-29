import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { gravarItens, linkSeguro, validarEntrada } from '../src/externo/entrada.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const item = (id: number | string, o: Record<string, unknown> = {}) => ({ id_origem: id, fonte: 'hn', tema: 'dinheiro', titulo: `Item ${id}`, link: 'https://ex.com/' + id, resumo: 'r', publicado_em: '2026-11-28T10:00:00Z', ...o });

describe('validarEntrada', () => {
  it('normaliza um lote válido', () => {
    const v = validarEntrada({ origem: 'coletor', itens: [item(1), item('a2', { link: 'javascript:alert(1)', publicado_em: 'lixo' })] });
    expect('erro' in v).toBe(false);
    if ('erro' in v) return;
    expect(v.origem).toBe('coletor');
    expect(v.itens[0]).toMatchObject({ idOrigem: '1', titulo: 'Item 1', link: 'https://ex.com/1' });
    expect(v.itens[0].publicadoEm?.toISOString()).toBe('2026-11-28T10:00:00.000Z');
    expect(v.itens[1]).toMatchObject({ idOrigem: 'a2', link: null, publicadoEm: null });
  });

  it('recusa origem inválida, lote vazio, lote grande e item sem título', () => {
    expect(validarEntrada({ origem: 'Com Espaço', itens: [item(1)] })).toHaveProperty('erro');
    expect(validarEntrada({ origem: 'ok', itens: [] })).toHaveProperty('erro');
    expect(validarEntrada({ origem: 'ok', itens: Array.from({ length: 2001 }, (_, i) => item(i)) })).toHaveProperty('erro');
    expect(validarEntrada({ origem: 'ok', itens: [item(1, { titulo: '  ' })] })).toHaveProperty('erro');
    expect(validarEntrada(null)).toHaveProperty('erro');
  });

  it('corta campos longos', () => {
    const v = validarEntrada({ origem: 'ok', itens: [item(1, { titulo: 'x'.repeat(900), resumo: 'y'.repeat(5000) })] });
    if ('erro' in v) throw new Error(v.erro);
    expect(v.itens[0].titulo).toHaveLength(500);
    expect(v.itens[0].resumo).toHaveLength(2000);
  });

  it('linkSeguro só aceita http e https', () => {
    expect(linkSeguro('http://a.b')).toBe('http://a.b');
    expect(linkSeguro('data:text/html,x')).toBeNull();
    expect(linkSeguro(42)).toBeNull();
  });
});

describe('gravarItens', () => {
  it('não duplica o mesmo item da mesma origem', async () => {
    const v = validarEntrada({ origem: 'coletor', itens: [item(1), item(2)] });
    if ('erro' in v) throw new Error(v.erro);
    expect(await gravarItens(sql, v.origem, v.itens)).toEqual({ recebidos: 2, novos: 2 });
    const v2 = validarEntrada({ origem: 'coletor', itens: [item(2), item(3)] });
    if ('erro' in v2) throw new Error(v2.erro);
    expect(await gravarItens(sql, v2.origem, v2.itens)).toEqual({ recebidos: 2, novos: 1 });
    const [{ n }] = await sql`SELECT count(*)::int n FROM item_externo`;
    expect(n).toBe(3);
  });
});
