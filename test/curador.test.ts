import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { aplicarCurador, montarCurador, validarCurador } from '../src/rodada/curador.js';
import { bancoDeTeste } from './ajuda/banco.js';

describe('validarCurador (sem banco)', () => {
  const ideias = new Map([[1, 'nova' as const], [2, 'em_teste' as const]]);
  const itens = new Set([10, 11]);

  it('aceita operações válidas, filtra itens inventados e resolve refs', () => {
    const s = validarCurador({
      relatorio: 'Dia bom.',
      destaques: ['n1', 2, 77],
      operacoes: [
        { op: 'criar', ref: 'n1', titulo: 'T', descricao: 'D', teste: 'falar com 5', motivo: 'item 10', itens: [10, 99], relacoes: [{ com: 1, tipo: 'apoia' }, { com: 'n9', tipo: 'apoia' }] },
        { op: 'reforcar', ideia: 1, motivo: 'm', itens: [11] },
        { op: 'contestar', ideia: 2, motivo: 'm', itens: [] },
      ],
    }, ideias, itens);
    expect(s.operacoes).toHaveLength(3);
    expect(s.operacoes[0]).toMatchObject({ op: 'criar', itens: [10], relacoes: [{ com: 1, tipo: 'apoia' }] });
    expect(s.destaques).toEqual(['n1', 2]);
    expect(s.descartes.length).toBeGreaterThan(0);
  });

  it('descarta: ideia que não existe, estado inválido ou igual, fusão consigo mesma, sem motivo, uso depois de fundida', () => {
    const s = validarCurador({
      relatorio: 'r',
      operacoes: [
        { op: 'reforcar', ideia: 50, motivo: 'm', itens: [] },
        { op: 'mudar_estado', ideia: 1, estado: 'gloriosa', motivo: 'm' },
        { op: 'mudar_estado', ideia: 1, estado: 'nova', motivo: 'm' },
        { op: 'fundir', de: 1, em: 1, motivo: 'm' },
        { op: 'contestar', ideia: 2, motivo: '  ', itens: [] },
        { op: 'fundir', de: 1, em: 2, motivo: 'iguais' },
        { op: 'reforcar', ideia: 1, motivo: 'depois de fundida', itens: [] },
        { op: 'voar', ideia: 1 },
      ],
    }, ideias, itens);
    expect(s.operacoes).toEqual([{ op: 'fundir', de: 1, em: 2, motivo: 'iguais' }]);
    expect(s.descartes).toHaveLength(7);
  });

  it('descarta criar com título repetido (aberta ou lote), sem refs soltas', () => {
    const criar = (ref: string, titulo: string) => ({ op: 'criar', ref, titulo, descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [] });
    const s = validarCurador({
      relatorio: 'r',
      destaques: ['n1', 'n2', 'n3'],
      operacoes: [
        criar('n1', 'Oficina de Automação!'),
        criar('n2', 'Diagnóstico pago'),
        criar('n3', 'diagnostico PAGO'),
        { ...criar('n4', 'Outra coisa'), relacoes: [{ com: 'n1', tipo: 'apoia' }, { com: 'n3', tipo: 'apoia' }] },
        criar('n5', '!!'),
        criar('n6', '??'),
      ],
    }, ideias, itens, ['Oficina de automação']);
    expect(s.operacoes.map((o) => (o as { ref: string }).ref)).toEqual(['n2', 'n4', 'n5', 'n6']);
    expect(s.descartes.filter((d) => /título repetido/.test(d))).toHaveLength(2);
    expect(s.destaques).toEqual(['n2']);
    expect(s.operacoes[1]).toMatchObject({ relacoes: [] });
  });

  it('título que difere só em palavra curta ou em número não é repetido; variação de caixa, acento e pontuação é', () => {
    const criar = (ref: string, titulo: string) => ({ op: 'criar', ref, titulo, descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [] });
    const s = validarCurador({
      relatorio: 'r',
      operacoes: [criar('a', 'Automação com IA para RH'), criar('b', 'Plano de 30 dias'), criar('c', 'AUTOMAÇÃO, com IA: para RH!'), criar('d', 'Plano de 90 dias')],
    }, ideias, itens, ['Automação com IA para TI', 'Plano de 90 dias']);
    expect(s.operacoes.map((o) => (o as { ref: string }).ref)).toEqual(['a', 'b']);
    const t = validarCurador({ relatorio: 'r', operacoes: [criar('x', 'automacao com ia para rh'), criar('y', 'AUTOMAÇÃO, com IA: para RH!')] }, ideias, itens);
    expect(t.operacoes).toHaveLength(1);
  });

  it('ideia nova pode se ligar a outra criada depois na mesma resposta; chave de candidata e a própria ref não valem', () => {
    const criar = (ref: string, titulo: string, relacoes: unknown[]) => ({ op: 'criar', ref, titulo, descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes });
    const s = validarCurador({
      relatorio: 'r',
      operacoes: [
        criar('n1', 'Primeira', [{ com: 'n2', tipo: 'apoia' }, { com: 'c7', tipo: 'apoia' }, { com: 'n1', tipo: 'apoia' }]),
        criar('n2', 'Segunda', [{ com: 'n1', tipo: 'contradiz' }]),
      ],
    }, ideias, itens);
    expect(s.operacoes[0]).toMatchObject({ ref: 'n1', relacoes: [{ com: 'n2', tipo: 'apoia' }] });
    expect(s.operacoes[1]).toMatchObject({ ref: 'n2', relacoes: [{ com: 'n1', tipo: 'contradiz' }] });
    expect(s.descartes).toEqual(['operação 0: relação com ideia desconhecida ignorada']);
  });

  it('formato errado no topo lança', () => {
    expect(() => validarCurador({ operacoes: [] }, ideias, itens)).toThrow(/relatorio/);
    expect(() => validarCurador({ relatorio: 'r', operacoes: {} }, ideias, itens)).toThrow(/operacoes/);
  });

  it('o prompt começa como curador e delimita itens, acervo, candidatas, debates e notas', () => {
    const [sys, user] = montarCurador({
      fios: [{ chave: 'c1', titulo: 'T', falas: [{ autor: 'Cético', texto: 'quem paga?' }] }],
      notas: [{ chave: 'c1', membro: 'Cético', nota: 4, motivo: 'sem pagador' }, { chave: 'c1', membro: 'Caçador', nota: null, motivo: '' }],
      candidatas: [{ chave: 'c1', ideiaId: null, titulo: 'T', descricao: 'D', itens: [10], autores: ['Caçador'] }],
      itens: [{ id: 10, fonte: 'hn', titulo: 'T', resumo: '', link: null }], acervo: [], contexto: 'ctx', sufixo: 'cc00dd',
    });
    expect(sys.content.startsWith('Você é o curador')).toBe(true);
    expect(sys.content).toContain('ctx');
    expect(user.content).toContain('<<<ITENS-cc00dd>>>\n[item #10] (hn) T\n<<<FIM-ITENS-cc00dd>>>');
    expect(user.content).toContain('<<<ACERVO-cc00dd>>>');
    expect(user.content).toContain('<<<CANDIDATAS-cc00dd>>>\n[c1] T\nD\nItens: #10\n<<<FIM-CANDIDATAS-cc00dd>>>');
    expect(user.content).toContain('Debate de [c1]:\n<<<FALA-cc00dd>>>\nCético: quem paga?\n<<<FIM-FALA-cc00dd>>>');
    expect(user.content).toContain('<<<NOTAS-cc00dd>>>\n[c1] Cético: 4 — sem pagador\n[c1] Caçador: sem nota\n<<<FIM-NOTAS-cc00dd>>>');
  });
});

describe('aplicarCurador (com banco)', () => {
  let sql: Sql;
  beforeAll(async () => { sql = await bancoDeTeste(); });
  afterAll(() => sql.end());

  it('cria, liga itens e relações, reforça, funde e mata, com histórico', async () => {
    const [{ id: item }] = await sql`INSERT INTO item_externo (origem, id_origem, titulo) VALUES ('t', '1', 'Item') RETURNING id`;
    const [{ id: rodada }] = await sql`INSERT INTO rodada (dia) VALUES ('2026-12-01') RETURNING id`;
    const [{ id: a }] = await sql`INSERT INTO ideia (titulo, descricao, forca) VALUES ('A', 'd', 3) RETURNING id`;
    const [{ id: b }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('B', 'd') RETURNING id`;
    const [{ id: c }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('C', 'd') RETURNING id`;
    const r = await aplicarCurador(sql, Number(rodada), {
      relatorio: 'r', descartes: [], destaques: ['n1', Number(b)],
      operacoes: [
        { op: 'criar', ref: 'n1', titulo: 'Nova', descricao: 'D', teste: 'falar com 5', motivo: 'm', itens: [Number(item)], relacoes: [{ com: Number(b), tipo: 'contradiz' }] },
        { op: 'reforcar', ideia: Number(b), motivo: 'm', itens: [Number(item)] },
        { op: 'fundir', de: Number(a), em: Number(b), motivo: 'iguais' },
        { op: 'mudar_estado', ideia: Number(c), estado: 'morta', motivo: 'sem evidência' },
      ],
    });
    expect(r.contagens).toEqual({ nasceram: 1, reforcadas: 1, contestadas: 0, fundidas: 1, mudaram: 0, morreram: 1 });
    expect(r.destaques.map((d) => d.titulo)).toEqual(['Nova', 'B']);
    const estados = Object.fromEntries((await sql`SELECT titulo, estado, forca FROM ideia`).map((i) => [i.titulo, `${i.estado}/${i.forca}`]));
    expect(estados).toEqual({ A: 'morta/3', B: 'nova/4', C: 'morta/0', Nova: 'nova/0' });
    expect((await sql`SELECT count(*)::int n FROM ideia_item WHERE item_externo_id = ${item}`)[0].n).toBe(2);
    const rel = (await sql`SELECT tipo FROM ideia_relacao ORDER BY tipo`).map((x) => x.tipo);
    expect(rel).toEqual(['contradiz', 'fundida']);
    const tiposA = (await sql`SELECT tipo FROM ideia_evento WHERE ideia_id = ${a}`).map((x) => x.tipo);
    expect(tiposA).toEqual(['fundida_em']);
  });

  it('callback "depois" que lança desfaz tudo: o acervo fica intacto', async () => {
    const [{ id: rodada }] = await sql`INSERT INTO rodada (dia) VALUES ('2026-12-02') RETURNING id`;
    const [{ id: x }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('X', 'd') RETURNING id`;
    const conta = async () => ({
      ideias: (await sql`SELECT count(*)::int n FROM ideia`)[0].n,
      eventos: (await sql`SELECT count(*)::int n FROM ideia_evento`)[0].n,
      forca: (await sql`SELECT forca FROM ideia WHERE id = ${x}`)[0].forca,
    });
    const antes = await conta();
    let recebeu: unknown = null;
    await expect(aplicarCurador(sql, Number(rodada), {
      relatorio: 'r', descartes: [], destaques: ['n1'],
      operacoes: [
        { op: 'criar', ref: 'n1', titulo: 'Nova 2', descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [] },
        { op: 'reforcar', ideia: Number(x), motivo: 'm', itens: [] },
      ],
    }, async (_tx, resultado) => { recebeu = resultado; throw new Error('falha no depois'); })).rejects.toThrow('falha no depois');
    expect(recebeu).toMatchObject({ contagens: { nasceram: 1, reforcadas: 1 }, destaques: [{ titulo: 'Nova 2' }] });
    expect(await conta()).toEqual(antes);
  });

  it('grava a relação entre duas ideias novas mesmo quando a apontada nasce depois', async () => {
    const [{ id: rodada }] = await sql`INSERT INTO rodada (dia) VALUES ('2026-12-03') RETURNING id`;
    await aplicarCurador(sql, Number(rodada), {
      relatorio: 'r', descartes: [], destaques: [],
      operacoes: [
        { op: 'criar', ref: 'n1', titulo: 'Aponta para a frente', descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [{ com: 'n2', tipo: 'apoia' }] },
        { op: 'criar', ref: 'n2', titulo: 'Nasce depois', descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [] },
      ],
    });
    const rel = await sql`
      SELECT a.titulo de, b.titulo para, r.tipo FROM ideia_relacao r JOIN ideia a ON a.id = r.de JOIN ideia b ON b.id = r.para WHERE r.rodada_id = ${rodada}`;
    expect(rel.map((x) => ({ ...x }))).toEqual([{ de: 'Aponta para a frente', para: 'Nasce depois', tipo: 'apoia' }]);
  });
});
