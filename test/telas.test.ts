import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerAjustesRodada } from '../src/db/acervo.js';
import { gravarEstado } from '../src/externo/estado.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { membrosRodada } from '../src/rodada/rodada.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());

const pagina = async (url: string) => (await t.app.request(url, t.comSessao())).text();

describe('página inicial', () => {
  it('sem rodada, explica de onde ela vem e mostra a navegação', async () => {
    const p = await pagina('/');
    expect(p).toContain('Nenhuma rodada ainda');
    expect(p).toContain('href="/acervo"');
    expect(p).toContain('href="/ajustes"');
  });

  it('mostra o relatório da última rodada escapado, com contagens, destaques, fios, notas e as anteriores', async () => {
    const [{ id: ideia }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('x', 'd') RETURNING id`;
    const salaId = await repo.criarSala(sql, { titulo: 'Fio', rodadas: 1, assuntos: [{ titulo: 'x', texto: 'y' }], membros: membrosRodada('deepseek-flash') });
    const rel = {
      texto: 'Dia <script>alert(1)</script> bom.',
      contagens: { nasceram: 2, reforcadas: 1, contestadas: 0, fundidas: 0, mudaram: 0, morreram: 1 },
      destaques: [{ id: Number(ideia), titulo: 'Ideia <b>forte</b>' }],
      notas: [
        { chave: 'c1', membro: 'Caçador', nota: 9, motivo: 'vende' },
        { chave: 'c1', membro: 'Cético', nota: 2, motivo: 'quem paga?' },
        { chave: 'c1', membro: 'Pragmático', nota: 8, motivo: 'teste barato' },
        { chave: 'c2', membro: 'Caçador', nota: null, motivo: '' },
      ],
      descartes: ['operação 3 (voar): operação desconhecida'],
    };
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia, estado, relatorio, itens_considerados, itens_triados, custo_triagem)
      VALUES ('2026-12-02', 'pronta', ${sql.json(rel)}, 40, ${sql.json([{ id: 1, motivo: 'm' }])}, 0.002) RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, sala_id, estado) VALUES
      (${rod}, 'c1', 'Lembrete <i>por</i> WhatsApp', 3, ${salaId}, 'ok'),
      (${rod}, 'c2', 'Painel de faltas', 2, NULL, 'falhou')`;
    await sql`INSERT INTO rodada (dia, estado, motivo) VALUES ('2026-12-01', 'falhou', 'curador falhou: x')`;
    const p = await pagina('/');
    expect(p).toContain('RELATÓRIO DA MANHÃ · 02/12/2026');
    expect(p).toContain('Dia &lt;script&gt;alert(1)&lt;/script&gt; bom.');
    expect(p).not.toContain('<script>alert(1)');
    expect(p).toContain(`<a href="/acervo?ideia=${ideia}">Ideia &lt;b&gt;forte&lt;/b&gt;</a>`);
    expect(p).toContain('+2 nasceram');
    expect(p).toContain('1 de 40 itens</a> · 2 fios');
    expect(p).toContain('US$ 0,0020');
    expect(p).toContain(`<a href="/salas/${salaId}">Lembrete &lt;i&gt;por&lt;/i&gt; WhatsApp</a>`);
    expect(p).toContain('3 votos · ok');
    expect(p).toContain('2 votos · falhou');
    // Média de c1 = (9 + 2 + 8) / 3 = 6,3: o 2 do Cético está a mais de 3 pontos e fica marcado.
    expect(p).toContain('<td class="mono isolada" title="quem paga?">2</td>');
    expect(p).toContain('<td class="mono" title="vende">9</td>');
    expect(p).toContain('<td class="mono media">6,3</td>');
    expect(p).toContain('<td class="mono" title="">–</td>');
    expect(p).toContain('01/12/2026 · falhou');
    expect(p).toContain('1 operação(ões) do curador descartada(s)');
  });
});

describe('tela do acervo', () => {
  it('a página traz o grafo, os filtros, o Cytoscape local e o script', async () => {
    const p = await pagina('/acervo');
    expect(p).toContain('id="grafo"');
    expect(p).toContain('<script src="/vendor/cytoscape.min.js"></script>');
    expect(p).toContain('<script type="module" src="/acervo.js"></script>');
    expect(p).toContain('value="morta"');
    expect(p).not.toMatch(/value="morta" checked/);
    expect(p).toMatch(/value="nova" checked/);
  });

  it('o Cytoscape e o acervo.js são servidos sem login', async () => {
    const cy = await t.app.request('/vendor/cytoscape.min.js');
    expect(cy.status).toBe(200);
    expect(cy.headers.get('content-type')).toMatch(/javascript/);
    expect((await cy.text()).length).toBeGreaterThan(100_000);
    expect((await t.app.request('/acervo.js')).status).toBe(200);
  });

  it('API do acervo exige sessão e devolve ideias, relações e o detalhe', async () => {
    expect((await t.app.request('/api/acervo')).status).toBe(401);
    const [{ id }] = await sql`INSERT INTO ideia (titulo, descricao, teste) VALUES ('Lembrete por WhatsApp', 'd', 'falar com 5 clínicas') RETURNING id`;
    const g = await (await t.app.request('/api/acervo', t.comSessao())).json();
    expect(g.ideias).toContainEqual({ id: Number(id), titulo: 'Lembrete por WhatsApp', estado: 'nova', forca: 0 });
    expect(Array.isArray(g.relacoes)).toBe(true);
    const d = await (await t.app.request(`/api/ideias/${id}`, t.comSessao())).json();
    expect(d).toMatchObject({ id: Number(id), teste: 'falar com 5 clínicas', eventos: [], itens: [], relacoes: [] });
  });

  it('detalhe: 404 para id inexistente ou que não é número', async () => {
    expect((await t.app.request('/api/ideias/999999', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/abc', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/-1', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/1e2', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/0x10', t.comSessao())).status).toBe(404);
  });
});

describe('ajustes', () => {
  it('grava contexto aparado e números no intervalo; vazio mantém o valor atual', async () => {
    const f = new URLSearchParams({ contexto_dono: '  Sou dev <Java>, não sugerir curso.  ', max_itens_rodada: '99', max_ideias_debate: '0', rodadas_diaria: '' });
    const r = await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: f }));
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/ajustes?salvo=1');
    expect(await lerAjustesRodada(sql)).toEqual({ contextoDono: 'Sou dev <Java>, não sugerir curso.', maxItensRodada: 40, maxIdeiasDebate: 1, rodadasDiaria: 2 });
  });

  it('a página mostra o contexto escapado e o aviso de salvo', async () => {
    const p = await pagina('/ajustes?salvo=1');
    expect(p).toContain('Sou dev &lt;Java&gt;, não sugerir curso.');
    expect(p).toContain('Salvo.');
    expect(p).toContain('value="40"');
  });

  it('recusa contexto gigante e POST sem sessão', async () => {
    const grande = new URLSearchParams({ contexto_dono: 'x'.repeat(20_001), max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2' });
    expect((await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: grande }))).status).toBe(413);
    expect((await t.app.request('/ajustes', { method: 'POST', body: new URLSearchParams({ contexto_dono: 'x' }) })).status).toBe(401);
    expect((await lerAjustesRodada(sql)).contextoDono).toBe('Sou dev <Java>, não sugerir curso.');
  });
});

describe('tela do monitor', () => {
  const NOME = 'feed<script>alert(1)</script>';

  it('exige sessão, traz a navegação e o script, e não escreve dado do retrato no HTML', async () => {
    const sem = await t.app.request('/monitor');
    expect(sem.status).toBe(303);
    expect(sem.headers.get('location')).toBe('/entrar');
    await gravarEstado(sql, { origem: 'coletor', totalItens: 1, itens24h: 1, fontes: [{ fonte: NOME, tema: 't', ok: false, lidos: 0, erro: null, lidaEm: null, itens24h: 0, itensTotal: 0 }] });
    const p = await pagina('/monitor');
    expect(p).toContain('href="/monitor"');
    expect(p).toContain('<script type="module" src="/monitor.js"></script>');
    expect(p).toContain('id="monitor-resumo"');
    // A região viva é só a do aviso de falha; o "atualizado às" de cada 15 s não é anunciado.
    expect(p).toMatch(/<p id="monitor-sem-contato"[^>]*aria-live="polite"/);
    expect(p).not.toMatch(/<p id="monitor-aviso"[^>]*aria-live/);
    expect(p).not.toContain('<script>alert(1)');
    expect(p).not.toContain('feed&lt;script');
  });

  it('a API exige sessão e devolve o nome intacto como texto; o script é servido sem innerHTML', async () => {
    expect((await t.app.request('/api/monitor')).status).toBe(401);
    const r = await t.app.request('/api/monitor', t.comSessao());
    expect(r.status).toBe(200);
    const m = await r.json();
    expect(m.coletores[0].fontes[0].fonte).toBe(NOME);
    const js = await t.app.request('/monitor.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toMatch(/javascript/);
    const texto = await js.text();
    expect(texto).not.toContain('innerHTML');
    expect(texto).toContain('AbortSignal.timeout(10_000)');
  });
});
