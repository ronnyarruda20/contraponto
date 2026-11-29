import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
    expect(p).toContain('1 de 40 itens · 2 fios');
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
