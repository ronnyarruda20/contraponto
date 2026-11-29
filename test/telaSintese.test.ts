import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { SINTESE_FALSA } from './ajuda/clienteRodada.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
let conversada: number;
let vazia: number;
beforeAll(async () => {
  sql = await bancoDeTeste();
  t = await appDeTeste(sql);
  const criar = async (titulo: string) => {
    const r = await t.app.request('/api/salas', t.comOperador({ method: 'POST', body: JSON.stringify({ titulo, rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }] }) }));
    return (await r.json()).id as number;
  };
  conversada = await criar('Conversada');
  vazia = await criar('Vazia');
  await t.app.request(`/api/salas/${conversada}/iniciar`, t.comOperador({ method: 'POST' }));
  await t.executor.ocioso(conversada);
});
afterAll(() => sql.end());

describe('tela da sala: síntese', () => {
  it('a página traz o cartão, "Refazer síntese" e "Exportar .md"', async () => {
    const p = await (await t.app.request(`/salas/${vazia}`, t.comSessao())).text();
    expect(p).toContain('id="sintese"');
    expect(p).toContain('Sem síntese ainda');
    expect(p).toContain('id="placar"');
    expect(p).toContain('<button class="botao-fantasma" id="refazer">Refazer síntese</button>');
    expect(p).toContain(`<a class="botao-fantasma" href="/salas/${vazia}/exportar.md">Exportar .md</a>`);
    expect(p).toContain('<script type="module" src="/sala.js"></script>');
    // O cartão vem logo depois do #historico e antes do #acoes, que não mudam.
    expect(p.indexOf('id="historico"')).toBeLessThan(p.indexOf('id="sintese"'));
    expect(p.indexOf('id="sintese"')).toBeLessThan(p.indexOf('id="acoes"'));
    expect(p).toContain('<ol class="historico" id="historico"></ol>');
  });

  it('o SSE manda o estado da síntese ao conectar, com conteúdo e placar', async () => {
    const r = await t.app.request(`/api/salas/${conversada}/eventos`, t.comSessao());
    const leitor = r.body!.getReader();
    let texto = '';
    while (!/event: sintese\ndata: .*\n/.test(texto)) texto += new TextDecoder().decode((await leitor.read()).value);
    await leitor.cancel();
    const dado = JSON.parse(texto.match(/event: sintese\ndata: (.*)\n/)![1]);
    expect(dado).toMatchObject({ tipo: 'sintese', andamento: null, sintese: { conteudo: SINTESE_FALSA, media: 6.3 } });
    expect(dado.sintese.notas).toHaveLength(3);
    expect(texto.indexOf('event: sintese')).toBeGreaterThan(texto.indexOf('event: estado'));
  });

  it('o sala.js desenha a síntese e o placar só com textContent e pede a síntese pela rota', async () => {
    const js = await (await t.app.request('/sala.js')).text();
    const parte = js.split('// ---- Síntese e placar')[1];
    expect(parte).toBeDefined();
    expect(parte).toContain("fonte.addEventListener('sintese'");
    expect(parte).toContain("post('sintetizar')");
    expect(parte).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    const css = await (await t.app.request('/palco.css')).text();
    // Estilos novos só no fim do arquivo e só com prefixo .sintese-* / .placar-*.
    const novos = css.split('/* Plano 7: síntese e placar')[1];
    expect(novos).toContain('.placar-media');
    expect(novos).toContain('.placar-isolado');
    const seletores = [...novos.matchAll(/^([^\s{}][^{]*)\{/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim()));
    expect(seletores.length).toBeGreaterThan(10);
    for (const sel of seletores) expect(sel, sel).toMatch(/^\.(sintese|placar)(-[a-z]+)?([ :[]|$)/);
  });

  it('a lista de salas marca "com síntese" só na que tem uma pronta', async () => {
    const p = await (await t.app.request('/', t.comSessao())).text();
    const item = (id: number) => p.slice(p.indexOf(`href="/salas/${id}"`), p.indexOf('</li>', p.indexOf(`href="/salas/${id}"`)));
    expect(item(conversada)).toContain('<span class="sintese-marcador">com síntese</span>');
    expect(item(vazia)).not.toContain('com síntese');
  });
});
