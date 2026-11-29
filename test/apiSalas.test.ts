import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());

const postar = (corpo: unknown) => t.app.request('/api/salas', t.comOperador({ method: 'POST', body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }));
const base = { titulo: 'Preço', assuntos: [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50?' }] };
const dois = [{ nome: 'Um', papel: 'p1' }, { nome: 'Dois', papel: 'p2' }];

describe('POST /api/salas', () => {
  it('sem membros usa os 3 padrão, rodadas do ajuste e a sala nasce pausada', async () => {
    const r = await postar(base);
    expect(r.status).toBe(201);
    const { id } = await r.json();
    const s = (await repo.lerSala(sql, id))!;
    expect(s.membros.map((m) => m.nome)).toEqual(['Cética', 'Pragmático', 'Provocadora']);
    expect(s.membros.every((m) => m.modelo === 'deepseek-flash' && !m.raciocinio)).toBe(true);
    expect(s.rodadas).toBe(3);
    expect(s.estado).toBe('pausada');
  });

  it('membros dados: modelo desconhecido vira o primeiro, raciocínio e personalidade ficam', async () => {
    const membros = [
      { nome: 'Um', papel: 'p1', modelo: 'modelo-inventado', raciocinio: true, personalidade: 'seca' },
      { nome: 'Dois', papel: 'p2', modelo: 'deepseek-v4-pro' },
    ];
    const { id } = await (await postar({ ...base, rodadas: 2, membros })).json();
    const s = (await repo.lerSala(sql, id))!;
    expect(s.rodadas).toBe(2);
    expect(s.membros.map((m) => [m.nome, m.modelo, m.raciocinio, m.personalidadeTexto])).toEqual([
      ['Um', 'deepseek-flash', true, 'seca'], ['Dois', 'deepseek-v4-pro', false, null],
    ]);
  });

  it('entrada ruim: 400 com o motivo; nunca 500', async () => {
    const casos: unknown[] = [
      'isto não é json', [], { ...base, titulo: '  ' }, { ...base, assuntos: [] }, { ...base, assuntos: 'x' },
      { ...base, membros: [dois[0]] }, { ...base, membros: [{ nome: 'Um', papel: 'a' }, { nome: 'um', papel: 'b' }] },
      { ...base, membros: 'x' }, { ...base, rodadas: 0 }, { ...base, rodadas: 51 }, { ...base, rodadas: 2.5 }, { ...base, rodadas: 'x' }, { ...base, rodadas: '3' },
      { ...base, rodadas: true },
    ];
    for (const c of casos) {
      const r = await postar(c);
      expect(r.status, JSON.stringify(c)).toBe(400);
      expect(typeof (await r.json()).erro).toBe('string');
    }
  });

  it('assuntos acima do limite: 413, como no formulário', async () => {
    const r = await postar({ ...base, assuntos: [{ titulo: 'x', texto: 'y'.repeat(201 * 1024) }] });
    expect(r.status).toBe(413);
    expect((await r.json()).erro).toMatch(/200 KB/);
  });

  it('o formulário continua prendendo rodadas em 1–50 (vazio ou ilegível vira o padrão)', async () => {
    const f = new URLSearchParams({ titulo: 'F', assunto_titulo: 'a', assunto_texto: 'b' });
    for (const [n, p] of [['Um', 'p1'], ['Dois', 'p2']]) { f.append('membro_nome', n); f.append('membro_papel', p); }
    for (const [enviado, gravado] of [['99', 50], ['0', 3], ['-4', 1], ['', 3], ['x', 3], ['7', 7]] as const) {
      f.set('rodadas', enviado);
      const r = await t.app.request('/salas', t.comSessao({ method: 'POST', body: f }));
      expect(r.status, enviado).toBe(303);
      const id = Number(r.headers.get('location')!.split('/').pop());
      expect((await repo.lerSala(sql, id))!.rodadas, enviado).toBe(gravado);
    }
  });

  it('sem sessão nem token: 401', async () => {
    expect((await t.app.request('/api/salas', { method: 'POST', body: JSON.stringify(base) })).status).toBe(401);
  });
});

describe('GET /api/salas e /api/salas/:id', () => {
  it('lista com número de falas e gasto', async () => {
    const { id } = await (await postar({ ...base, titulo: 'Listada' })).json();
    await t.app.request(`/api/salas/${id}/mensagem`, t.comOperador({ method: 'POST', body: JSON.stringify({ texto: 'oi' }) }));
    const lista = await (await t.app.request('/api/salas', t.comOperador())).json();
    expect(lista[0]).toMatchObject({ id, titulo: 'Listada', estado: 'pausada', falas: 1, custoUsd: null });
  });

  it('sala com falas; ?desde= traz só as novas', async () => {
    const { id } = await (await postar(base)).json();
    const ids: number[] = [];
    for (const texto of ['um', 'dois', 'três']) {
      const r = await t.app.request(`/api/salas/${id}/mensagem`, t.comOperador({ method: 'POST', body: JSON.stringify({ texto }) }));
      ids.push((await r.json()).id);
    }
    const tudo = await (await t.app.request(`/api/salas/${id}`, t.comOperador())).json();
    expect(tudo.sala).toMatchObject({ id, titulo: 'Preço', estado: 'pausada', motivoPausa: null });
    expect(tudo.falas.map((f: { texto: string }) => f.texto)).toEqual(['um', 'dois', 'três']);
    const novas = await (await t.app.request(`/api/salas/${id}?desde=${ids[0]}`, t.comOperador())).json();
    expect(novas.falas.map((f: { id: number }) => f.id)).toEqual(ids.slice(1));
  });

  it('id que não é inteiro positivo ou sala inexistente: 404; desde ruim: 400', async () => {
    for (const ruim of ['abc', '0', '-1', '1e3', '1.5', '9999999999999999', '999999']) {
      expect((await t.app.request(`/api/salas/${ruim}`, t.comOperador())).status, ruim).toBe(404);
    }
    const { id } = await (await postar(base)).json();
    for (const ruim of ['abc', '-1', '1.5']) {
      const r = await t.app.request(`/api/salas/${id}?desde=${ruim}`, t.comOperador());
      expect(r.status, ruim).toBe(400);
    }
  });
});
