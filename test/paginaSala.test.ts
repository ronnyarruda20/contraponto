import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import type { SalaCompleta } from '../src/db/repositorio.js';
import { paginaSala } from '../src/web/paginas.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

const PAPEL_LONGO = 'Dona de pet shop de bairro que já tentou três sistemas de assinatura e desistiu de todos por causa do suporte ruim';
const sala = {
  id: 7, titulo: 'Plano anual', rodadas: 3, estado: 'rascunho', motivoPausa: null, sufixo: '', assuntos: [], criadaEm: new Date(),
  membros: ['Cética', 'Pragmático', 'Provocadora'].map((nome, i) => ({
    id: 10 + i, ordem: i, nome, papel: i === 0 ? PAPEL_LONGO : 'Papel', personalidadeTexto: '', temperatura: 1, comprimento: 'medio', modelo: 'm', raciocinio: false,
  })),
} as unknown as SalaCompleta;

describe('página da sala: palco vivo', () => {
  const p = paginaSala(sala);

  it('emite a cena, o palco vazio com o SVG dos fios, os três modelos e a partitura', () => {
    expect(p).toContain('<div class="cena" id="cena">');
    expect(p).toContain('<div class="palco" id="palco" aria-label="Vozes da sala"><svg class="palco-fios" id="fios" aria-hidden="true"></svg></div>');
    expect([...p.matchAll(/data-disposicao="(\w+)"/g)].map((m) => m[1])).toEqual(['anfiteatro', 'constelacao', 'mesa']);
    expect(p).toContain('<div class="partitura" id="partitura"');
    expect(p).toContain('<link rel="stylesheet" href="/palco/palco-vivo.css">');
    expect(p).toContain('<script type="module" src="/sala.js"></script>');
  });

  it('traz os três visuais para alternar e aplica o guardado antes de desenhar', () => {
    expect([...p.matchAll(/data-tema-opcao="(\w+)"/g)].map((m) => m[1])).toEqual(['palco', 'vidro', 'comando', 'plasma']);
    expect(p).toContain('<link rel="stylesheet" href="/palco/temas.css">');
    expect(p).toContain('<script type="module" src="/palco/tema.js"></script>');
    // O script do <head> só aceita os dois nomes conhecidos: nada do que está no navegador vira atributo livre.
    expect(p).toContain("if(t==='vidro'||t==='comando'||t==='plasma')document.documentElement.dataset.tema=t");
    expect(p.indexOf('dataset.tema=t')).toBeLessThan(p.indexOf('<body'));
  });

  it('não emite mais as vozes prontas: quem cria os orbes é o navegador', () => {
    expect(p).not.toContain('class="voz"');
    expect(p).not.toContain('class="avatar"');
  });

  it('mantém os ganchos de que o sala.js e o Plano 7 dependem, na ordem', () => {
    for (const gancho of ['data-sala="7"', 'id="estado"', 'id="atual"', 'id="historico"', 'id="acoes"', 'id="compositor"', 'id="sintese"', 'id="gasto"', 'id="nfalas"']) {
      expect(p, gancho).toContain(gancho);
    }
    const ordem = ['id="modelos"', 'id="palco"', 'id="atual"', 'id="historico"', 'id="partitura"', 'id="sintese"', 'id="acoes"', 'id="compositor"'].map((g) => p.indexOf(g));
    expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
  });

  it('manda os membros ao navegador com id, nome, papel inteiro e cor', () => {
    const bruto = p.match(/<script id="membros" type="application\/json">(.*?)<\/script>/s)![1];
    const membros = JSON.parse(bruto.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
    expect(membros).toHaveLength(3);
    expect(membros[0]).toEqual({ id: 10, nome: 'Cética', papel: PAPEL_LONGO, cor: '#FFB547' });
  });
});

describe('arquivos do palco', () => {
  let sql: Sql;
  let t: Awaited<ReturnType<typeof appDeTeste>>;
  beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
  afterAll(() => sql.end());

  it.each(['disposicoes.js', 'texto.js', 'motor.js', 'efeitos.js', 'tema.js', 'plasma.js'])('serve /palco/%s como JavaScript', async (arquivo) => {
    const r = await t.app.request('/palco/' + arquivo);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/javascript/);
  });

  it('serve o CSS do palco e não deixa sair da pasta', async () => {
    const css = await t.app.request('/palco/palco-vivo.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toMatch(/css/);
    expect((await t.app.request('/palco/../../package.json')).status).not.toBe(200);
    const temas = await (await t.app.request('/palco/temas.css')).text();
    expect(temas).toContain(':root[data-tema="vidro"]');
    expect(temas).toContain(':root[data-tema="comando"]');
    expect(temas).toContain(':root[data-tema="plasma"]');
    // Tema é só aparência: não esconde nem reposiciona os ganchos da página.
    expect(temas).not.toMatch(/#(atual|historico|acoes|compositor|estado|sintese)\b/);
  });

  it('o sala.js é módulo, importa o palco e não usa innerHTML com fala', async () => {
    const js = await (await t.app.request('/sala.js')).text();
    expect(js).toContain("from '/palco/motor.js'");
    expect(js).toContain("from '/palco/efeitos.js'");
    for (const arquivo of ['motor.js', 'efeitos.js', 'plasma.js']) {
      const fonte = await (await t.app.request('/palco/' + arquivo)).text();
      expect(fonte, arquivo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    }
  });
});
