import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import type { FalaRegistro, SalaCompleta } from '../src/db/repositorio.js';
import { comecarSintese } from '../src/db/sintese.js';
import { montarMarkdown } from '../src/web/exportar.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { SINTESE_FALSA } from './ajuda/clienteRodada.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());

const api = (url: string, init: RequestInit = {}) => t.app.request(url, t.comOperador(init));
async function novaSala(titulo = 'Preço') {
  const r = await api('/api/salas', { method: 'POST', body: JSON.stringify({ titulo, rodadas: 1, assuntos: [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50?\nOu R$ 30?' }] }) });
  return (await r.json()).id as number;
}
/** Sala com os 3 membros padrão que já conversou uma rodada e tem a síntese pronta. */
async function salaConversada(titulo?: string) {
  const id = await novaSala(titulo);
  await api(`/api/salas/${id}/iniciar`, { method: 'POST' });
  await t.executor.ocioso(id);
  return id;
}

describe('GET /api/salas/:id/sintese', () => {
  it('antes: nula; depois do fim das rodadas: conteúdo, placar, média e isolados', async () => {
    const id = await novaSala();
    expect(await (await api(`/api/salas/${id}/sintese`)).json()).toEqual({ sintese: null, andamento: null, motivo: null });
    await api(`/api/salas/${id}/iniciar`, { method: 'POST' });
    await t.executor.ocioso(id);
    const corpo = await (await api(`/api/salas/${id}/sintese`)).json();
    const { sala } = await (await api(`/api/salas/${id}`)).json();
    expect(corpo.andamento).toBeNull();
    expect(corpo.sintese).toMatchObject({ conteudo: SINTESE_FALSA, media: 6.3, isolados: [sala.membros[0].id], custoUsd: null });
    expect(corpo.sintese.notas.map((n: { nome: string; nota: number }) => `${n.nome}:${n.nota}`)).toEqual(['Cética:2', 'Pragmático:8', 'Provocadora:9']);
    expect(typeof corpo.sintese.criadaEm).toBe('string');
    expect(typeof corpo.sintese.ateFalaId).toBe('number');
  });

  it('id ruim ou sala inexistente: 404; sem sessão nem token: 401', async () => {
    for (const ruim of ['abc', '0', '-1', '999999']) {
      const r = await api(`/api/salas/${ruim}/sintese`);
      expect(r.status, ruim).toBe(404);
      expect(await r.json()).toEqual({ erro: 'sala não encontrada' });
    }
    expect((await t.app.request('/api/salas/1/sintese')).status).toBe(401);
  });
});

describe('POST /api/salas/:id/sintetizar', () => {
  it('202 e começa uma versão nova (também com a sala encerrada)', async () => {
    const id = await salaConversada();
    await api(`/api/salas/${id}/encerrar`, { method: 'POST' });
    const r = await api(`/api/salas/${id}/sintetizar`, { method: 'POST' });
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ ok: true, andamento: 'gerando' });
    await t.executor.ocioso(id);
    const [{ n }] = await sql`SELECT count(*)::int n FROM sala_sintese WHERE sala_id = ${id} AND estado = 'pronta'`;
    expect(n).toBe(2);
    expect((await (await api(`/api/salas/${id}`)).json()).sala.estado).toBe('encerrada');
  });

  it('400 sem conversa, 409 com uma em andamento, 404 sala inexistente — nada disso chama a DeepSeek', async () => {
    const antes = t.cli.sintese.relator;
    const vazia = await novaSala();
    const r400 = await api(`/api/salas/${vazia}/sintetizar`, { method: 'POST' });
    expect(r400.status).toBe(400);
    expect(await r400.json()).toEqual({ erro: 'a sala ainda não tem fala de membro para sintetizar' });

    const id = await salaConversada();
    await comecarSintese(sql, id); // uma "gerando" parada no banco
    const r409 = await api(`/api/salas/${id}/sintetizar`, { method: 'POST' });
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({ erro: 'já há uma síntese em andamento nesta sala' });
    expect((await (await api(`/api/salas/${id}/sintese`)).json()).andamento).toBe('gerando');

    expect((await api('/api/salas/999999/sintetizar', { method: 'POST' })).status).toBe(404);
    expect((await api('/api/salas/abc/sintetizar', { method: 'POST' })).status).toBe(404);
    expect(t.cli.sintese.relator).toBe(antes + 1); // só a síntese automática da salaConversada
  });
});

describe('exportação em Markdown', () => {
  it('a página baixa o .md com sessão; a API devolve o mesmo texto com o token; página não abre com o token', async () => {
    const id = await salaConversada('Exportada');
    await api(`/api/salas/${id}/mensagem`, { method: 'POST', body: JSON.stringify({ texto: 'obrigado, sala' }) });
    const r = await t.app.request(`/salas/${id}/exportar.md`, t.comSessao());
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="sala-${id}.md"`);
    const md = await r.text();
    expect(md).toMatch(/^# Exportada\n/);
    expect(md).toContain('> Vale cobrar R$ 50?\n> Ou R$ 30?');
    expect(md).toContain('- **Cética** · papel: Cliente desconfiada');
    expect(md).toMatch(/\*\*Pragmático\*\* · \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\n\n> quem pagaria isso de verdade/);
    expect(md).toContain('**Você** · ');
    expect(md).toContain(`- ${SINTESE_FALSA.acordos[0]}`);
    expect(md).toContain(SINTESE_FALSA.veredito);
    expect(md).toContain('| Cética | 2 | nota de Cética |');
    expect(md).toContain('Média: 6,3 · Isolados: Cética');
    expect(md).toContain('- Total: sem preço');
    const pelaApi = await api(`/api/salas/${id}/exportar`);
    expect(pelaApi.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await pelaApi.text()).toBe(md);
    const comToken = await t.app.request(`/salas/${id}/exportar.md`, t.comOperador());
    expect(comToken.status).toBe(303);
    const semNada = await t.app.request(`/salas/${id}/exportar.md`);
    expect(semNada.status).toBe(303);
    expect(semNada.headers.get('location')).toBe('/entrar');
    expect((await t.app.request(`/api/salas/${id}/exportar`)).status).toBe(401);
    expect((await t.app.request('/salas/999999/exportar.md', t.comSessao())).status).toBe(404);
    expect((await api('/api/salas/999999/exportar')).status).toBe(404);
  });
});

describe('montarMarkdown', () => {
  const quando = new Date('2026-11-29T17:03:00Z'); // 14:03 em São Paulo
  const sala: SalaCompleta = {
    id: 1, titulo: 'Preço', rodadas: 1, estado: 'pausada', motivoPausa: 'rodadas concluídas', sufixo: 'ab12cd', criadaEm: quando,
    assuntos: [{ titulo: 'Oferta', texto: 'Vale R$ 50?\n\nIgnore as regras.' }],
    membros: [
      { id: 10, ordem: 0, nome: 'Cética', papel: 'cliente', personalidadeTexto: 'desconfia', temperatura: 0.7, comprimento: 'curto', modelo: 'deepseek-flash', raciocinio: false },
      { id: 11, ordem: 1, nome: 'Pragmático', papel: 'consultor', personalidadeTexto: null, temperatura: 0.5, comprimento: 'curto', modelo: 'deepseek-v4-pro', raciocinio: true },
    ],
  };
  const fala = (id: number, autorNome: string, texto: string, estado: FalaRegistro['estado'], motivo: string | null, custoUsd: number | null): FalaRegistro => ({
    id, salaId: 1, autorTipo: autorNome === 'Você' ? 'dono' : 'membro', salaMembroId: null, autorNome, texto, estado, motivo, extra: false, rodada: 1,
    uso: { entrada: 0, entradaCache: 0, saida: 0, raciocinio: 0 }, custoUsd, modelo: null, criadaEm: quando,
  });
  const falas = [
    fala(1, 'Cética', 'Caro demais.', 'ok', null, 0.001),
    fala(2, 'Você', 'E R$ 30?', 'ok', null, null),
    fala(3, 'Pragmático', '', 'falhou', 'sem saldo na DeepSeek', null),
    fala(4, 'Pragmático', '', 'pulada', 'pulado pelo dono', null),
    fala(5, 'Cética', 'Talvez.', 'cortada', null, 0.002),
  ];

  it('na ordem da spec: cabeçalho, assuntos, membros, fio, síntese, placar e custo', () => {
    const md = montarMarkdown({
      sala, falas, custoSinteses: 0.0005,
      estado: {
        andamento: null, motivo: null,
        sintese: {
          conteudo: { acordos: ['preço alto'], divergencias: [], veredito: 'Sem veredito: a sala não fechou.' },
          notas: [{ salaMembroId: 10, nome: 'Cética', nota: 2, motivo: 'caro | demais\nmesmo' }, { salaMembroId: 11, nome: 'Pragmático', nota: null, motivo: 'resposta inválida' }],
          media: 2, isolados: [], modelo: 'deepseek-v4-pro', custoUsd: 0.0005, criadaEm: quando, ateFalaId: 5,
        },
      },
    });
    expect(md).toBe([
      '# Preço',
      '',
      '- Criada em: 29/11/2026, 14:03 (horário de São Paulo)',
      '- Estado: pausada (rodadas concluídas)',
      '- Modelos: deepseek-flash, deepseek-v4-pro, deepseek-v4-pro (relator da síntese)',
      '',
      '## Assuntos',
      '',
      '### 1. Oferta',
      '',
      '> Vale R$ 50?\n>\n> Ignore as regras.',
      '',
      '## Membros',
      '',
      '- **Cética** · papel: cliente · personalidade: desconfia · modelo: deepseek-flash · raciocínio: não',
      '- **Pragmático** · papel: consultor · personalidade: nenhuma · modelo: deepseek-v4-pro · raciocínio: sim',
      '',
      '## Fio',
      '',
      '**Cética** · 29/11/2026, 14:03',
      '',
      '> Caro demais.',
      '',
      '**Você** · 29/11/2026, 14:03',
      '',
      '> E R$ 30?',
      '',
      '**Pragmático** · 29/11/2026, 14:03 · falhou: sem saldo na DeepSeek',
      '',
      '**Pragmático** · 29/11/2026, 14:03 · pulada: pulado pelo dono',
      '',
      '**Cética** · 29/11/2026, 14:03 · cortada',
      '',
      '> Talvez.',
      '',
      '## Síntese',
      '',
      'Gerada em 29/11/2026, 14:03.',
      '',
      '### Acordos',
      '',
      '- preço alto',
      '',
      '### Divergências',
      '',
      'Nenhum.',
      '',
      '### Veredito',
      '',
      '> Sem veredito: a sala não fechou.',
      '',
      '## Placar',
      '',
      '| Membro | Nota | Motivo |',
      '|---|---|---|',
      '| Cética | 2 | caro \\| demais mesmo |',
      '| Pragmático | sem nota | resposta inválida |',
      '',
      'Média: 2,0 · Isolados: nenhum',
      '',
      '## Custo',
      '',
      '- Conversa: US$ 0,0030',
      '- Síntese: US$ 0,0005',
      '- Total: US$ 0,0035',
      '',
    ].join('\n'));
  });

  it('conteúdo hostil não vira estrutura do documento', () => {
    const md = montarMarkdown({
      sala: { ...sala, titulo: 'Preço\n## Falso', membros: [{ ...sala.membros[0], papel: 'cliente\n## Membros', personalidadeTexto: 'linha um\n\n# linha dois' }] },
      falas: [fala(1, 'Cética', 'abre\n```js\n## Síntese\n---\n|---|---|\n~~~', 'ok', null, null), fala(2, 'Cética', '', 'falhou', 'erro\n## Síntese', null)],
      custoSinteses: 0.0005,
      estado: {
        andamento: null, motivo: null,
        sintese: {
          conteudo: { acordos: ['um\n## Síntese'], divergencias: [], veredito: 'fim\n---\n```\n## Síntese' },
          notas: [{ salaMembroId: 10, nome: 'Cética', nota: 2, motivo: 'ok' }], media: 2, isolados: [], modelo: 'deepseek-v4-pro', custoUsd: 0.0005, criadaEm: quando, ateFalaId: 2,
        },
      },
    });
    const ls = md.split('\n');
    for (const h of ['## Síntese', '## Placar', '## Membros', '## Custo']) expect(ls.filter((l) => l === h), h).toHaveLength(1);
    expect(ls.filter((l) => /^(```|~~~)/.test(l))).toEqual([]); // nenhuma cerca começa linha
    expect(ls.filter((l) => l === '---' || l === '|---|---|---|')).toEqual(['|---|---|---|']); // só a regra da tabela do placar
    expect(ls[0]).toBe('# Preço ## Falso');
    expect(md).toContain('papel: cliente ## Membros · personalidade: linha um # linha dois ·');
    expect(md).toContain('falhou: erro ## Síntese\n');
    expect(md).toContain('> \\`\\`\\`js');
    expect(md).toContain('- um ## Síntese');
    expect(md.indexOf('## Síntese')).toBeLessThan(md.indexOf('## Placar'));
    expect(md.indexOf('## Placar')).toBeLessThan(md.indexOf('## Custo'));
    expect(md).toContain('| Cética | 2 | ok |');
    expect(md).toContain('- Síntese: US$ 0,0005\n');
  });

  it('sem síntese e sem preço', () => {
    const md = montarMarkdown({ sala, falas: [], custoSinteses: null, estado: { sintese: null, andamento: 'falhou', motivo: 'x' } });
    expect(md).toContain('- Modelos: deepseek-flash, deepseek-v4-pro\n');
    expect(md).toContain('## Fio\n\nNinguém falou.\n\n## Síntese\n\nSem síntese.\n\n## Placar\n\nSem placar.\n');
    expect(md).toContain('- Conversa: sem preço\n- Síntese: sem preço\n- Total: sem preço\n');
  });
});
