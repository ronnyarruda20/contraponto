// Radar: o que aconteceu com cada item que chegou de fora (escolhido, descartado, aguardando, nunca lido).
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { filtroDaConsulta, lerRadar } from '../src/db/radar.js';
import { criarRodadas } from '../src/rodada/rodada.js';
import { criarExecutor } from '../src/sala/executor.js';
import { enderecoRadar } from '../src/web/paginaRadar.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada } from './ajuda/clienteRodada.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());
beforeEach(async () => { await sql`TRUNCATE item_externo, rodada, ideia RESTART IDENTITY CASCADE`; });

async function item(idOrigem: string, recebidoEm: string, o: { fonte?: string; tema?: string; link?: string | null; titulo?: string } = {}) {
  const [l] = await sql`
    INSERT INTO item_externo (origem, id_origem, fonte, tema, titulo, link, recebido_em)
    VALUES ('t', ${idOrigem}, ${o.fonte ?? 'fonte-a'}, ${o.tema ?? 'dinheiro'}, ${o.titulo ?? 'Item ' + idOrigem}, ${o.link ?? null}, ${recebidoEm}) RETURNING id`;
  return Number(l.id);
}

/** Cenário: uma rodada pronta leu `lido` e `escolhido` (escolheu um); `velho` ficou para trás; `novo` chegou depois. */
async function cenario() {
  const velho = await item('velho', '2026-12-01 08:00+00');
  const [antes] = await sql`INSERT INTO rodada (dia, estado, criada_em) VALUES ('2026-12-01', 'vazia', '2026-12-01 09:00+00') RETURNING id`;
  const lido = await item('lido', '2026-12-01 10:00+00', { fonte: 'fonte-b', tema: 'ia' });
  const escolhido = await item('escolhido', '2026-12-01 11:00+00', { link: 'https://exemplo.test/a' });
  const [r] = await sql`
    INSERT INTO rodada (dia, estado, criada_em, itens_considerados, itens_triados)
    VALUES ('2026-12-02', 'pronta', '2026-12-02 04:30+00', 2, ${sql.json([{ id: escolhido, motivo: 'tem quem pague' }])}) RETURNING id`;
  await sql`INSERT INTO rodada_item (rodada_id, item_externo_id) VALUES (${r.id}, ${lido}), (${r.id}, ${escolhido})`;
  const novo = await item('novo', '2026-12-02 12:00+00');
  return { velho, lido, escolhido, novo, rodada: Number(r.id), rodadaAntes: Number(antes.id) };
}

describe('lerRadar', () => {
  it('sem nada: zerado, uma página, listas vazias', async () => {
    const r = await lerRadar(sql);
    expect(r).toMatchObject({ total: 0, contagens: { escolhido: 0, descartado: 0, aguardando: 0, fora: 0 }, itens: [], pagina: 1, paginas: 1, fontes: [], temas: [], rodadas: [] });
  });

  it('dá a cada item a situação certa, com a rodada, o motivo e a ideia que ele sustenta', async () => {
    const c = await cenario();
    const [ideia] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('Ideia sustentada', 'd') RETURNING id`;
    await sql`INSERT INTO ideia_item (ideia_id, item_externo_id) VALUES (${ideia.id}, ${c.escolhido})`;
    const r = await lerRadar(sql);
    expect(r.total).toBe(4);
    expect(r.contagens).toEqual({ escolhido: 1, descartado: 1, aguardando: 1, fora: 1 });
    // Do mais recente para o mais antigo.
    expect(r.itens.map((i) => [i.id, i.situacao])).toEqual([[c.novo, 'aguardando'], [c.escolhido, 'escolhido'], [c.lido, 'descartado'], [c.velho, 'fora']]);
    const esc = r.itens.find((i) => i.id === c.escolhido)!;
    expect(esc).toMatchObject({ motivo: 'tem quem pague', rodada: { id: c.rodada, dia: '2026-12-02' }, reconstruido: false, link: 'https://exemplo.test/a', ideias: [{ id: Number(ideia.id), titulo: 'Ideia sustentada' }] });
    expect(r.itens.find((i) => i.id === c.lido)).toMatchObject({ motivo: null, rodada: { id: c.rodada }, ideias: [] });
    expect(r.itens.find((i) => i.id === c.novo)).toMatchObject({ rodada: null });
    expect(r.fontes).toEqual(['fonte-a', 'fonte-b']);
    expect(r.temas).toEqual(['dinheiro', 'ia']);
    expect(r.rodadas).toEqual([{ id: c.rodada, dia: '2026-12-02', estado: 'pronta', lidos: 2 }, { id: c.rodadaAntes, dia: '2026-12-01', estado: 'vazia', lidos: 0 }]);
  });

  it('filtros: situação só corta a lista; fonte, tema e rodada cortam também as contagens', async () => {
    const c = await cenario();
    const fora = await lerRadar(sql, { situacao: 'fora' });
    expect(fora.itens.map((i) => i.id)).toEqual([c.velho]);
    expect(fora.total).toBe(4);
    const b = await lerRadar(sql, { fonte: 'fonte-b' });
    expect(b.itens.map((i) => i.id)).toEqual([c.lido]);
    expect(b.contagens).toEqual({ escolhido: 0, descartado: 1, aguardando: 0, fora: 0 });
    expect((await lerRadar(sql, { tema: 'ia' })).total).toBe(1);
    const daRodada = await lerRadar(sql, { rodada: c.rodada });
    expect(daRodada.itens.map((i) => i.id)).toEqual([c.escolhido, c.lido]);
    expect(daRodada.contagens).toEqual({ escolhido: 1, descartado: 1, aguardando: 0, fora: 0 });
  });

  it('rodada que falhou não conta: o que ela leu volta a aguardar a próxima', async () => {
    const c = await cenario();
    await sql`UPDATE rodada SET estado = 'falhou' WHERE id = ${c.rodada}`;
    const r = await lerRadar(sql);
    expect(r.contagens).toEqual({ escolhido: 0, descartado: 0, aguardando: 3, fora: 1 });
  });

  it('pagina de 100 em 100 e prende a página pedida ao que existe', async () => {
    await sql`INSERT INTO item_externo (origem, id_origem, titulo, recebido_em) SELECT 't', 'n' || g, 'Item ' || g, '2026-12-01'::timestamptz + g * interval '1 minute' FROM generate_series(1, 230) g`;
    const p1 = await lerRadar(sql);
    expect(p1).toMatchObject({ total: 230, pagina: 1, paginas: 3 });
    expect(p1.itens).toHaveLength(100);
    expect(p1.itens[0].titulo).toBe('Item 230');
    const p3 = await lerRadar(sql, { pagina: 3 });
    expect(p3.itens).toHaveLength(30);
    expect((await lerRadar(sql, { pagina: 99 })).pagina).toBe(3);
  });
});

describe('filtros da consulta e endereço', () => {
  it('valor estranho é ignorado', () => {
    expect(filtroDaConsulta({ situacao: 'x', rodada: 'abc', pagina: '-2', fonte: '', tema: undefined })).toEqual({});
    expect(filtroDaConsulta({ situacao: 'fora', rodada: '3', pagina: '2', fonte: 'a b', tema: 'ia' })).toEqual({ situacao: 'fora', rodada: 3, pagina: 2, fonte: 'a b', tema: 'ia' });
  });
  it('o endereço leva os filtros codificados e omite a primeira página', () => {
    expect(enderecoRadar({})).toBe('/radar');
    expect(enderecoRadar({ situacao: 'fora', fonte: 'a&b c', pagina: 1 })).toBe('/radar?situacao=fora&fonte=a%26b+c');
    expect(enderecoRadar({ rodada: 4, pagina: 2 })).toBe('/radar?rodada=4&pagina=2');
  });
});

describe('a rodada grava o que leu', () => {
  it('cada item lido entra em rodada_item, e o Radar mostra escolhido e descartado', async () => {
    const a = await item('a', '2026-12-10 12:00+00');
    const b = await item('b', '2026-12-10 12:01+00');
    const cli = clienteRodada({ triagem: () => ({ escolhidos: [] }) });
    const rod = criarRodadas({
      sql, cliente: cli, executor: criarExecutor({ sql, cliente: cli }),
      modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' }, agora: () => new Date('2026-12-10T15:00:00Z'),
    });
    const { rodada } = await rod.diaria();
    await rod.aguardar(rodada.id);
    const linhas = await sql`SELECT item_externo_id, reconstruido FROM rodada_item WHERE rodada_id = ${rodada.id} ORDER BY 1`;
    expect(linhas.map((l) => [Number(l.item_externo_id), l.reconstruido])).toEqual([[a, false], [b, false]]);
    expect((await lerRadar(sql)).contagens).toEqual({ escolhido: 0, descartado: 2, aguardando: 0, fora: 0 });
  });
});

describe('migração 009: reconstrói as rodadas antigas', () => {
  it('refaz a lista pela regra da rodada, cortada na contagem gravada, e garante os escolhidos', async () => {
    const velho = await item('velho', '2026-12-01 08:00+00');
    await sql`INSERT INTO rodada (dia, estado, criada_em) VALUES ('2026-12-01', 'vazia', '2026-12-01 09:00+00')`;
    const x = await item('x', '2026-12-01 10:00+00');
    const y = await item('y', '2026-12-01 11:00+00');
    const z = await item('z', '2026-12-01 12:00+00');
    // Leu 2 dos 3 que chegaram (os mais recentes), e um escolhido que a reconstrução não alcançaria.
    const [r] = await sql`
      INSERT INTO rodada (dia, estado, criada_em, itens_considerados, itens_triados)
      VALUES ('2026-12-02', 'pronta', '2026-12-02 04:30+00', 2, ${sql.json([{ id: x, motivo: 'm' }])}) RETURNING id`;
    await item('depois', '2026-12-02 12:00+00');
    const texto = await readFile(new URL('../migracoes/009_radar.sql', import.meta.url), 'utf8');
    await sql.unsafe(texto.slice(texto.indexOf('INSERT INTO rodada_item')));
    const linhas = await sql`SELECT item_externo_id, reconstruido FROM rodada_item WHERE rodada_id = ${r.id} ORDER BY 1`;
    expect(linhas.map((l) => [Number(l.item_externo_id), l.reconstruido])).toEqual([[x, true], [y, true], [z, true]]);
    expect(await sql`SELECT 1 FROM rodada_item WHERE item_externo_id = ${velho}`).toHaveLength(0);
  });
});

describe('página /radar', () => {
  it('exige sessão; a API também', async () => {
    const sem = await t.app.request('/radar');
    expect(sem.status).toBe(303);
    expect(sem.headers.get('location')).toBe('/entrar');
    expect((await t.app.request('/api/radar')).status).toBe(401);
  });

  it('mostra as contagens, os filtros e os itens escapados; link de fora só http(s)', async () => {
    const c = await cenario();
    await item('xss', '2026-12-02 13:00+00', { titulo: 'Título <script>alert(1)</script>', link: 'javascript:alert(1)', fonte: 'f"onte' });
    const p = await (await t.app.request('/radar', t.comSessao())).text();
    expect(p).toContain('class="nav ativo" href="/radar"');
    expect(p).toContain('5 itens recebidos · 2 lidos por alguma rodada · 3 sem leitura');
    expect(p).toContain('<a href="https://exemplo.test/a" target="_blank" rel="noopener noreferrer nofollow">Item escolhido</a>');
    expect(p).toContain('tem quem pague');
    expect(p).toContain('Título &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(p).not.toContain('<script>alert(1)');
    expect(p).not.toContain('javascript:alert');
    expect(p).toContain('<option value="f&quot;onte">');
    expect(p).toContain(`href="/radar?situacao=fora"`);
    const filtrada = await (await t.app.request(`/radar?rodada=${c.rodada}&situacao=descartado`, t.comSessao())).text();
    expect(filtrada).toContain('Item lido');
    expect(filtrada).not.toContain('Item escolhido');
    expect(filtrada).toContain('2 itens neste filtro');
    const api = await (await t.app.request('/api/radar?situacao=escolhido', t.comSessao())).json();
    expect(api.itens.map((i: { id: number }) => i.id)).toEqual([c.escolhido]);
  });

  it('o relatório da página inicial leva ao Radar da rodada', async () => {
    const c = await cenario();
    const p = await (await t.app.request('/', t.comSessao())).text();
    expect(p).toContain(`<a href="/radar?rodada=${c.rodada}"`);
    expect(p).toContain('1 de 2 itens</a>');
  });
});
