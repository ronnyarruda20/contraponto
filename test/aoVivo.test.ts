import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
// @ts-expect-error módulo de navegador, sem tipos
import { colunas, dataCurta, falasDeReprise, filaDeReprise, MAX_TELAS, salasAoVivo, tempoDeLeitura } from '../public/palco/roteiro.js';

const sala = (id: number, estado: string, falas: number, criadaEm: string) => ({ id, estado, falas, criadaEm });

describe('roteiro da tela ao vivo', () => {
  it('colunas: uma sala ocupa tudo, até quatro em duas colunas, depois três', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(colunas)).toEqual([1, 1, 2, 2, 2, 3, 3]);
  });

  it('tempo de leitura: entre 2,5 s e 9 s, crescendo com o texto', () => {
    expect(tempoDeLeitura('')).toBe(2500);
    expect(tempoDeLeitura('uma duas três')).toBe(2500);
    expect(tempoDeLeitura(Array(20).fill('palavra').join(' '))).toBe(4400);
    expect(tempoDeLeitura(Array(200).fill('palavra').join(' '))).toBe(9000);
  });

  it('ao vivo: só as que estão rodando, as mais novas primeiro, até o limite do mosaico', () => {
    const lista = [sala(1, 'rodando', 2, '2026-11-29T01:00:00Z'), sala(2, 'pausada', 9, '2026-11-29T02:00:00Z'), sala(3, 'rodando', 0, '2026-11-29T03:00:00Z')];
    expect(salasAoVivo(lista)).toEqual([3, 1]);
    const muitas = Array.from({ length: 9 }, (_, i) => sala(i + 1, 'rodando', 1, `2026-11-29T0${i}:00:00Z`));
    expect(salasAoVivo(muitas)).toHaveLength(MAX_TELAS);
    expect(salasAoVivo(muitas)[0]).toBe(9);
  });

  it('reprise: só sala com fala e que não está rodando, as mais recentes primeiro, com teto', () => {
    const lista = [
      sala(1, 'encerrada', 6, '2026-11-27T01:00:00Z'), sala(2, 'rascunho', 0, '2026-11-29T05:00:00Z'),
      sala(3, 'rodando', 4, '2026-11-29T04:00:00Z'), sala(4, 'pausada', 9, '2026-11-28T01:00:00Z'),
    ];
    expect(filaDeReprise(lista)).toEqual([4, 1]);
    expect(filaDeReprise(lista, 1)).toEqual([4]);
    expect(filaDeReprise([])).toEqual([]);
  });

  it('falas da reprise: fora as que falharam, as puladas e as sem texto', () => {
    const falas = [{ id: 1, texto: 'a', estado: 'ok' }, { id: 2, texto: '', estado: 'ok' }, { id: 3, texto: 'x', estado: 'falhou' }, { id: 4, texto: 'y', estado: 'pulada' }, { id: 5, texto: 'do dono' }];
    expect(falasDeReprise(falas).map((f: { id: number }) => f.id)).toEqual([1, 5]);
  });

  it('data curta no fuso de Brasília', () => {
    expect(dataCurta('2026-11-29T02:30:00Z')).toBe('28/11');
    expect(dataCurta('2026-11-29T12:00:00Z')).toBe('29/11');
    expect(dataCurta('lixo')).toBe('');
  });
});

describe('página /ao-vivo', () => {
  let sql: Sql;
  let t: Awaited<ReturnType<typeof appDeTeste>>;
  beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
  afterAll(() => sql.end());

  it('sem sessão não entra', async () => {
    const r = await t.app.request('/ao-vivo');
    expect(r.status).not.toBe(200);
  });

  it('com sessão: casca com mosaico, faixa de estado, cores das vozes e o módulo; sem campo de mensagem', async () => {
    const r = await t.app.request('/ao-vivo', t.comSessao());
    expect(r.status).toBe(200);
    const p = await r.text();
    expect(p).toContain('id="mosaico"');
    expect(p).toContain('id="faixa"');
    expect(p).toContain('data-cores="#FFB547,#3EE6C4,#FF6FA8,#7FB2FF,#C9F06B,#FF9B5C"');
    expect(p).toContain('<script type="module" src="/palco/ao-vivo.js"></script>');
    expect(p).toContain('/palco/ao-vivo.css');
    expect(p).toContain('<body class="aovivo-corpo">');
    expect(p).not.toContain('id="compositor"');
    expect(p).toContain('<a class="nav ativo" href="/ao-vivo">Ao vivo</a>');
  });

  it('o menu das outras páginas leva à tela ao vivo', async () => {
    const p = await (await t.app.request('/', t.comSessao())).text();
    expect(p).toContain('<a class="nav" href="/ao-vivo">Ao vivo</a>');
  });

  it('o módulo é servido, não chama a IA e não escreve HTML de terceiros', async () => {
    for (const arquivo of ['ao-vivo.js', 'roteiro.js']) {
      const r = await t.app.request('/palco/' + arquivo);
      expect(r.status, arquivo).toBe(200);
      const js = await r.text();
      expect(js, arquivo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
      // Só lê: nenhum POST, nada de iniciar, sintetizar ou mandar mensagem.
      expect(js, arquivo).not.toMatch(/method:\s*'POST'|sintetizar|\/iniciar|\/mensagem/);
    }
  });
});
