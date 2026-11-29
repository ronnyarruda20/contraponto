import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grafoAcervo, lerIdeia } from '../src/db/acervo.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { resumoRodadas } from '../src/db/rodadas.js';
import { membrosRodada } from '../src/rodada/rodada.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('leituras do acervo', () => {
  let a = 0, b = 0, item = 0;

  beforeAll(async () => {
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia) VALUES ('2026-12-01') RETURNING id`;
    item = Number((await sql`INSERT INTO item_externo (origem, id_origem, fonte, titulo, link, resumo) VALUES ('t', 'x1', 'hn', 'Sinal', 'https://ex.com/1', 'r') RETURNING id`)[0].id);
    a = Number((await sql`INSERT INTO ideia (titulo, descricao, teste, forca) VALUES ('A', 'desc A', 'falar com 5', 2) RETURNING id`)[0].id);
    b = Number((await sql`INSERT INTO ideia (titulo, descricao, estado) VALUES ('B', 'desc B', 'morta') RETURNING id`)[0].id);
    const [{ id: ev }] = await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, rodada_id, autor) VALUES (${a}, 'nasceu', 'item 1', ${rod}, 'curador') RETURNING id`;
    await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${a}, 'resultado_teste', '2 pagariam', 'dono')`;
    await sql`INSERT INTO ideia_item (ideia_id, item_externo_id, evento_id) VALUES (${a}, ${item}, ${ev})`;
    await sql`INSERT INTO ideia_relacao (de, para, tipo) VALUES (${b}, ${a}, 'fundida')`;
  });

  it('grafo traz todas as ideias, mortas inclusive, e as relações', async () => {
    expect(await grafoAcervo(sql)).toEqual({
      ideias: [
        { id: a, titulo: 'A', estado: 'nova', forca: 2 },
        { id: b, titulo: 'B', estado: 'morta', forca: 0 },
      ],
      relacoes: [{ de: b, para: a, tipo: 'fundida' }],
    });
  });

  it('detalhe traz histórico com o dia da rodada, itens e relações nos dois sentidos', async () => {
    const i = (await lerIdeia(sql, a))!;
    expect(i).toMatchObject({ id: a, titulo: 'A', descricao: 'desc A', teste: 'falar com 5', estado: 'nova', forca: 2 });
    expect(i.eventos).toEqual([
      expect.objectContaining({ tipo: 'nasceu', motivo: 'item 1', autor: 'curador', dia: '2026-12-01' }),
      expect.objectContaining({ tipo: 'resultado_teste', motivo: '2 pagariam', autor: 'dono', dia: null }),
    ]);
    expect(i.itens).toEqual([{ id: item, fonte: 'hn', titulo: 'Sinal', link: 'https://ex.com/1', resumo: 'r' }]);
    expect(i.relacoes).toEqual([{ id: b, titulo: 'B', tipo: 'fundida', sentido: 'entrada' }]);
    expect((await lerIdeia(sql, b))!.relacoes).toEqual([{ id: a, titulo: 'A', tipo: 'fundida', sentido: 'saida' }]);
    expect(await lerIdeia(sql, 999999)).toBeNull();
  });
});

describe('resumo das rodadas', () => {
  it('soma triagem, brainstorm, curador e as falas de todos os fios; traz os fios; sem preço nenhum dá null', async () => {
    const sala = () => repo.criarSala(sql, { titulo: 'Fio', rodadas: 1, assuntos: [{ titulo: 'x', texto: 'y' }], membros: membrosRodada('deepseek-flash') });
    const s1 = await sala(), s2 = await sala();
    await repo.gravarFala(sql, { salaId: s1, autorTipo: 'membro', salaMembroId: null, texto: 'f1', custoUsd: 0.01 });
    await repo.gravarFala(sql, { salaId: s2, autorTipo: 'membro', salaMembroId: null, texto: 'f2', custoUsd: 0.005 });
    await repo.gravarFala(sql, { salaId: s2, autorTipo: 'membro', salaMembroId: null, texto: 'f3', custoUsd: null });
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia, estado, custo_triagem, custo_brainstorm, custo_curador, itens_considerados, itens_triados)
      VALUES ('2026-12-03', 'pronta', 0.001, 0.004, 0.02, 40, ${sql.json([{ id: 1, motivo: 'm' }, { id: 2, motivo: 'm' }])}) RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, ideia_id, titulo, votos, sala_id, estado) VALUES
      (${rod}, 'c1', NULL, 'Menos votada', 1, ${s1}, 'ok'),
      (${rod}, 'c2', NULL, 'Mais votada', 3, ${s2}, 'falhou')`;
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-02', 'vazia')`;
    const [hoje, ontem, anteontem] = await resumoRodadas(sql);
    expect(hoje).toMatchObject({ dia: '2026-12-03', estado: 'pronta', itensConsiderados: 40, itensTriados: 2 });
    expect(hoje.custoUsd).toBeCloseTo(0.04, 6);
    expect(hoje.fios).toEqual([
      { chave: 'c2', ideiaId: null, titulo: 'Mais votada', votos: 3, salaId: s2, estado: 'falhou' },
      { chave: 'c1', ideiaId: null, titulo: 'Menos votada', votos: 1, salaId: s1, estado: 'ok' },
    ]);
    expect(ontem).toMatchObject({ dia: '2026-12-02', estado: 'vazia', custoUsd: null, fios: [], itensTriados: 0 });
    expect(anteontem.dia).toBe('2026-12-01');
    expect(await resumoRodadas(sql, 1)).toHaveLength(1);
  });
});
