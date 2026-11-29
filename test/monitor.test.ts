import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { lerMonitor } from '../src/db/monitor.js';
import { gravarEstado, validarEstado } from '../src/externo/estado.js';
import * as repo from '../src/db/repositorio.js';
import { membrosRodada } from '../src/rodada/rodada.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());
beforeEach(async () => { await sql`TRUNCATE coletor_estado, item_externo, rodada RESTART IDENTITY CASCADE`; });

const fonte = (nome: string, o: Record<string, unknown> = {}) => ({ fonte: nome, tema: 'dinheiro', ok: true, lidos: 12, erro: null, lida_em: '2026-11-29T10:00:00Z', itens_24h: 5, itens_total: 80, ...o });
async function gravar(corpo: unknown) {
  const v = validarEstado(corpo);
  if ('erro' in v) throw new Error(v.erro);
  await gravarEstado(sql, v);
}

describe('lerMonitor', () => {
  it('sem nada: sem coletores, entrada zerada e sem rodada', async () => {
    const m = await lerMonitor(sql);
    expect(m.coletores).toEqual([]);
    expect(m.entrada).toEqual({ total: 0, ultimas24h: 0, ultimoRecebidoEm: null });
    expect(m.rodada).toBeNull();
    expect(Number.isNaN(Date.parse(m.agora))).toBe(false);
  });

  it('hoje é o dia de São Paulo do agora injetado, mesmo quando o UTC já virou', async () => {
    expect((await lerMonitor(sql, new Date('2026-12-02T02:30:00Z'))).hoje).toBe('2026-12-01');
    expect((await lerMonitor(sql, new Date('2026-12-02T03:30:00Z'))).hoje).toBe('2026-12-02');
  });

  it('um retrato de 3 fontes: contagens, falha primeiro, temas somados e atraso', async () => {
    await gravar({
      origem: 'coletor', total_itens: 300, itens_24h: 40,
      fontes: [
        fonte('feed-b', { tema: 'dinheiro', itens_24h: 5 }),
        fonte('feed-c', { tema: 'tecnologia', itens_24h: 9 }),
        fonte('feed-a', { tema: 'dinheiro', ok: false, erro: 'timeout', itens_24h: 3, lidos: 0 }),
      ],
    });
    const m = await lerMonitor(sql, new Date(Date.now() + 60_000));
    expect(m.coletores).toHaveLength(1);
    const c = m.coletores[0];
    expect(c).toMatchObject({ origem: 'coletor', totalItens: 300, itens24h: 40, saudaveis: 2, comFalha: 1, atrasado: false });
    expect(c.fontes.map((f) => f.fonte)).toEqual(['feed-a', 'feed-b', 'feed-c']);
    expect(c.fontes[0]).toMatchObject({ ok: false, erro: 'timeout', tema: 'dinheiro', lidos: 0, itens24h: 3, itensTotal: 80, lidaEm: '2026-11-29T10:00:00.000Z' });
    expect(c.temas).toEqual([{ tema: 'tecnologia', itens24h: 9 }, { tema: 'dinheiro', itens24h: 8 }]);
    expect(c.recebidoEm).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect((await lerMonitor(sql, new Date(Date.now() + 91 * 60_000))).coletores[0].atrasado).toBe(true);
  });

  it('temas vazios não entram e coletores saem em ordem de origem', async () => {
    await gravar({ origem: 'zeta', fontes: [fonte('x', { tema: '' })] });
    await gravar({ origem: 'alfa', fontes: [] });
    const m = await lerMonitor(sql);
    expect(m.coletores.map((c) => c.origem)).toEqual(['alfa', 'zeta']);
    expect(m.coletores[1].temas).toEqual([]);
    expect(m.coletores[0].fontes).toEqual([]);
  });

  it('entrada conta o total, as últimas 24 h e o último recebimento', async () => {
    await sql`INSERT INTO item_externo (origem, id_origem, titulo, recebido_em) VALUES
      ('coletor', '1', 'a', '2026-11-29T09:00:00Z'), ('coletor', '2', 'b', '2026-11-29T00:00:00Z'), ('coletor', '3', 'c', '2026-11-27T00:00:00Z')`;
    const m = await lerMonitor(sql, new Date('2026-11-29T12:00:00Z'));
    expect(m.entrada).toEqual({ total: 3, ultimas24h: 2, ultimoRecebidoEm: '2026-11-29T09:00:00.000Z' });
  });

  it('rodada traz a de maior dia, com tentativas e fios por votos', async () => {
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-11-27', 'pronta')`;
    const [{ id }] = await sql`INSERT INTO rodada (dia, estado, motivo, tentativas) VALUES ('2026-11-28', 'falhou', 'curador falhou', 2) RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, estado) VALUES
      (${id}, 'a', 'Fio A', 1, 'ok'), (${id}, 'b', 'Fio B', 3, 'falhou')`;
    const m = await lerMonitor(sql);
    expect(m.rodada).toEqual({
      dia: '2026-11-28', estado: 'falhou', motivo: 'curador falhou', tentativas: 2,
      fios: [{ titulo: 'Fio B', estado: 'falhou', salaId: null }, { titulo: 'Fio A', estado: 'ok', salaId: null }],
    });
  });

  it('fio com sala traz o salaId, para o link da tela', async () => {
    const salaId = await repo.criarSala(sql, { titulo: 'Fio', rodadas: 1, assuntos: [{ titulo: 'x', texto: 'y' }], membros: membrosRodada('deepseek-flash') });
    const [{ id }] = await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-11-29', 'debatendo') RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, sala_id, estado) VALUES (${id}, 'c1', 'Com sala', 2, ${salaId}, 'debatendo'), (${id}, 'c2', 'Sem sala', 1, NULL, 'falhou')`;
    const m = await lerMonitor(sql);
    expect(m.rodada!.fios).toEqual([
      { titulo: 'Com sala', estado: 'debatendo', salaId },
      { titulo: 'Sem sala', estado: 'falhou', salaId: null },
    ]);
    expect(typeof salaId).toBe('number');
  });
});
