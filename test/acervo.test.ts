import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as acervo from '../src/db/acervo.js';
import type { Sql } from '../src/db/conexao.js';
import { descreverAcervo, descreverItens } from '../src/rodada/texto.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

async function ideia(titulo: string, estado = 'nova', forca = 0): Promise<number> {
  const [r] = await sql`INSERT INTO ideia (titulo, descricao, teste, estado, forca) VALUES (${titulo}, 'd', 't', ${estado}, ${forca}) RETURNING id`;
  await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${r.id}, 'nasceu', 'motivo de ' || ${titulo}, 'curador')`;
  return Number(r.id);
}

describe('acervo', () => {
  it('ideias abertas excluem mortas, vêm por força e trazem eventos', async () => {
    const a = await ideia('A', 'nova', 1);
    await ideia('B', 'forte', 5);
    await ideia('C', 'morta', 9);
    const abertas = await acervo.ideiasAbertas(sql);
    expect(abertas.map((i) => i.titulo)).toEqual(['B', 'A']);
    expect(abertas[1]).toMatchObject({ id: a, estado: 'nova', forca: 1 });
    expect(abertas[1].eventos).toEqual([expect.objectContaining({ tipo: 'nasceu', motivo: 'motivo de A', autor: 'curador' })]);
    expect(await acervo.ideiasAbertas(sql, 1)).toHaveLength(1);
  });

  it('resultado de teste do dono: reforça +2, contesta -2, mata', async () => {
    const id = await ideia('Teste');
    expect(await acervo.registrarResultadoTeste(sql, id, 'conversei com 5, 2 pagariam', 'reforca')).toBe(true);
    expect((await sql`SELECT forca FROM ideia WHERE id = ${id}`)[0].forca).toBe(2);
    await acervo.registrarResultadoTeste(sql, id, 'ninguém pagou', 'contesta');
    expect((await sql`SELECT forca FROM ideia WHERE id = ${id}`)[0].forca).toBe(0);
    await acervo.registrarResultadoTeste(sql, id, 'desisti', 'mata');
    const [i] = await sql`SELECT estado FROM ideia WHERE id = ${id}`;
    expect(i.estado).toBe('morta');
    const tipos = (await sql`SELECT tipo, autor FROM ideia_evento WHERE ideia_id = ${id} ORDER BY id`).map((e) => `${e.tipo}:${e.autor}`);
    expect(tipos).toEqual(['nasceu:curador', 'resultado_teste:dono', 'resultado_teste:dono', 'resultado_teste:dono', 'mudou_estado:dono']);
    expect(await acervo.registrarResultadoTeste(sql, 999999, 'x', 'reforca')).toBe(false);
  });

  it('ajustes da rodada', async () => {
    expect(await acervo.lerAjustesRodada(sql)).toEqual({ maxItensRodada: 12, rodadasDiaria: 2, maxIdeiasDebate: 5, contextoDono: '' });
  });
});

describe('textos para prompt', () => {
  it('a janela de eventos é por autor: o resultado do dono não sai por causa das revisões da fila', async () => {
    const id = await ideia('Com revisões', 'nova', 50);
    await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${id}, 'resultado_teste', '3 de 5 pagariam', 'dono')`;
    for (let i = 1; i <= 5; i++) await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${id}, 'revisao', ${`revisão ${i}`}, 'fila')`;
    const [i] = (await acervo.ideiasAbertas(sql, 50)).filter((x) => x.id === id);
    expect(i.eventos.map((e) => `${e.autor}:${e.motivo}`)).toEqual(['curador:motivo de Com revisões', 'dono:3 de 5 pagariam', 'fila:revisão 5']);
  });

  it('a janela por autor guarda até 3 do curador e 3 do dono, os mais recentes, em ordem de id', async () => {
    const id = await ideia('Muitos eventos', 'nova', 49);
    for (let i = 1; i <= 4; i++) {
      await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${id}, 'reforcada', ${`c${i}`}, 'curador')`;
      await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${id}, 'resultado_teste', ${`d${i}`}, 'dono')`;
    }
    const [i] = (await acervo.ideiasAbertas(sql, 50)).filter((x) => x.id === id);
    expect(i.eventos.map((e) => e.motivo)).toEqual(['c2', 'd2', 'c3', 'd3', 'c4', 'd4']);
  });

  it('descreve itens e acervo com ids citáveis', () => {
    expect(descreverItens([{ id: 7, fonte: 'hn', titulo: 'T', resumo: 'R', link: 'https://x', motivo: 'M' }]))
      .toBe('[item #7] (hn) T\nR\nPor que entrou: M\nLink: https://x');
    expect(descreverAcervo([])).toMatch(/acervo vazio/);
    const t = descreverAcervo([{ id: 3, titulo: 'I', descricao: 'D', teste: 'Te', estado: 'em_teste', forca: 2, eventos: [{ tipo: 'resultado_teste', motivo: '2 pagariam', autor: 'dono', criadaEm: new Date() }] }]);
    expect(t).toContain('[ideia #3 · em_teste · força 2] I');
    expect(t).toContain('- DONO · resultado_teste: 2 pagariam');
  });

  it('descreve o evento de revisão com o autor "fila"', () => {
    const t = descreverAcervo([{ id: 4, titulo: 'I', descricao: 'D', teste: '', estado: 'nova', forca: 0, eventos: [
      { tipo: 'nasceu', motivo: 'veio do item 2', autor: 'curador', criadaEm: new Date() },
      { tipo: 'revisao', motivo: 'Revisão de "Teste" (média 3 no ranking): dá para testar', autor: 'fila', criadaEm: new Date() },
    ] }]);
    expect(t).toContain('- curador · nasceu: veio do item 2');
    expect(t).toContain('- fila · revisao: Revisão de "Teste" (média 3 no ranking): dá para testar');
  });
});
