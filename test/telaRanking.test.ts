import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
// @ts-expect-error módulo de navegador, sem tipos
import { andamentoDoPedido, estadoDoRanking, fracaoDaNota, notaTexto, pontosTexto, primeiras, quandoGerado, semAnterior, setaDe } from '../public/palco/ranking.js';

const base = { estado: 'pronto', geradoEm: '2026-11-30T04:33:10.000Z', origem: 'rodada', gerando: false, pendente: false, criterios: [], ideias: [] };

describe('ranking: textos da tela', () => {
  it('seta: subiu, caiu, igual e nova', () => {
    expect(setaDe(2)).toMatchObject({ texto: '▲ 2', classe: 'subiu' });
    expect(setaDe(-3)).toMatchObject({ texto: '▼ 3', classe: 'caiu' });
    expect(setaDe(0)).toMatchObject({ texto: '=', classe: 'igual' });
    // "estreia", para não repetir o estado "nova" da ideia, que aparece ao lado
    expect(setaDe(null)).toMatchObject({ texto: 'estreia', classe: 'nova' });
    expect(setaDe(undefined)).toMatchObject({ texto: 'estreia' });
    // no primeiro ranking da vida ninguém tem variação: não há o que marcar
    expect(setaDe(null, true)).toMatchObject({ texto: '', classe: 'sem' });
    expect(setaDe(2, true)).toMatchObject({ texto: '▲ 2' });
    expect(semAnterior([{ variacao: null }, { variacao: null }])).toBe(true);
    expect(semAnterior([{ variacao: null }, { variacao: 0 }])).toBe(false);
    expect(semAnterior([])).toBe(false);
    expect(semAnterior(undefined)).toBe(false);
  });

  it('pontos com uma casa, nota sem casa quando inteira, e traço para o que não tem nota', () => {
    expect(pontosTexto(71.5)).toBe('71,5');
    expect(pontosTexto(80)).toBe('80,0');
    expect(pontosTexto(null)).toBe('–');
    expect(notaTexto(8)).toBe('8');
    expect(notaTexto(7.3)).toBe('7,3');
    expect(notaTexto(null)).toBe('–');
  });

  it('fração da barrinha: de 0 a 1, presa nos extremos', () => {
    expect(fracaoDaNota(7.5)).toBe(0.75);
    expect(fracaoDaNota(null)).toBe(0);
    expect(fracaoDaNota(14)).toBe(1);
    expect(fracaoDaNota(-2)).toBe(0);
  });

  it('data e hora no fuso de Brasília', () => {
    expect(quandoGerado('2026-11-30T04:33:10.000Z')).toBe('30/11 01:33');
    expect(quandoGerado('lixo')).toBe('');
  });

  it('estado: pronto, gerando, pendente e vazio', () => {
    expect(estadoDoRanking(null)).toBeNull();
    expect(estadoDoRanking(base)).toBe('ranqueado em 30/11 01:33 · depois da rodada diária');
    expect(estadoDoRanking({ ...base, gerando: true })).toBe('ranqueando agora… · ranqueado em 30/11 01:33 · depois da rodada diária');
    // pendente sem clique de ninguém (pedido da fila esperando o intervalo): texto neutro, com o motivo se vier
    expect(estadoDoRanking({ ...base, pendente: true, origem: 'outra' })).toBe('novo ranking a caminho · ranqueado em 30/11 01:33 · outra');
    expect(estadoDoRanking({ ...base, pendente: true, motivoEspera: 'espera o intervalo de 60 min entre rankings pedidos pela fila' })).toBe('novo ranking a caminho: espera o intervalo de 60 min entre rankings pedidos pela fila · ranqueado em 30/11 01:33 · depois da rodada diária');
    const vazio = { ...base, estado: 'vazio', geradoEm: null, origem: null };
    expect(estadoDoRanking(vazio)).toBe('Ainda não há ranking: ele sai depois da próxima rodada diária.');
    expect(estadoDoRanking({ ...vazio, gerando: true })).toBe('ranqueando agora…');
  });

  it('estado: parado depois de duas falhas vem antes do pendente; detalhe traz motivo, última falha e custo', () => {
    const falha = { em: '2026-11-30T05:10:00.000Z', motivo: 'todas as IAs falharam' };
    expect(estadoDoRanking({ ...base, parado: true, pendente: true, ultimaFalha: falha })).toBe('o ranking parou depois de duas falhas seguidas · ranqueado em 30/11 01:33 · depois da rodada diária');
    expect(estadoDoRanking({ ...base, parado: true, pendente: true, ultimaFalha: falha }, { detalhe: true })).toBe('o ranking parou depois de duas falhas seguidas: todas as IAs falharam · ranqueado em 30/11 01:33 · depois da rodada diária');
    expect(estadoDoRanking({ ...base, ultimaFalha: falha, custoUsd: 0.0123 }, { detalhe: true })).toBe('a última tentativa falhou em 30/11 02:10: todas as IAs falharam · ranqueado em 30/11 01:33 · depois da rodada diária · US$ 0,0123');
    // sem detalhe (tela Ao vivo) nada de falha nem de custo
    expect(estadoDoRanking({ ...base, ultimaFalha: falha, custoUsd: 0.0123 })).toBe('ranqueado em 30/11 01:33 · depois da rodada diária');
    expect(estadoDoRanking({ ...base, estado: 'vazio', geradoEm: null, origem: null, parado: true, ultimaFalha: falha }, { detalhe: true })).toBe('o ranking parou depois de duas falhas seguidas: todas as IAs falharam');
  });

  it('pedido com o ranking parado: só é dado como falho depois de o servidor reabrir', () => {
    const antes = base.geradoEm;
    const parado = { ...base, parado: true, pendente: true };
    expect(andamentoDoPedido(antes, parado, false, false)).toBe('esperando');
    expect(andamentoDoPedido(antes, { ...base, gerando: true, parado: true }, true, false)).toBe('esperando');
    expect(andamentoDoPedido(antes, parado, true, true)).toBe('falhou');
    expect(andamentoDoPedido(antes, { ...parado, geradoEm: '2026-11-30T05:00:00.000Z' }, true, false)).toBe('cumprido');
  });

  it('pedido de ranquear: espera enquanto pendente ou gerando, cumpre com ranking novo, falha se o andamento acaba sem um', () => {
    const antes = base.geradoEm;
    expect(andamentoDoPedido(antes, null, false)).toBe('esperando');
    // logo depois do clique o servidor ainda não marcou nada
    expect(andamentoDoPedido(antes, base, false)).toBe('esperando');
    expect(andamentoDoPedido(antes, { ...base, pendente: true }, true)).toBe('esperando');
    expect(andamentoDoPedido(antes, { ...base, gerando: true }, true)).toBe('esperando');
    expect(andamentoDoPedido(antes, { ...base, geradoEm: '2026-11-30T05:00:00.000Z' }, true)).toBe('cumprido');
    // as IAs falharam: pendente e gerando voltaram a false e o ranking é o mesmo de antes
    expect(andamentoDoPedido(antes, base, true)).toBe('falhou');
    // primeiro ranking da vida
    expect(andamentoDoPedido(null, { ...base, estado: 'vazio', geradoEm: null }, true)).toBe('falhou');
    expect(andamentoDoPedido(null, base, false)).toBe('cumprido');
  });

  it('primeiras: só as que têm pontos, na ordem em que vieram', () => {
    const ideias = [{ posicao: 1, pontos: 80 }, { posicao: 2, pontos: 70 }, { posicao: 3, pontos: null }, { posicao: 4, pontos: 60 }];
    expect(primeiras({ ideias }, 2).map((i: { posicao: number }) => i.posicao)).toEqual([1, 2]);
    expect(primeiras({ ideias }).map((i: { posicao: number }) => i.posicao)).toEqual([1, 2, 4]);
    expect(primeiras(null)).toEqual([]);
  });
});

describe('ranking: páginas', () => {
  let sql: Sql;
  let t: Awaited<ReturnType<typeof appDeTeste>>;
  beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
  afterAll(() => sql.end());

  it('Acervo: a seção do ranking vem escondida, acima do grafo, com o botão de ranquear', async () => {
    const p = await (await t.app.request('/acervo', t.comSessao())).text();
    expect(p).toContain('<section class="vidro ranking" id="ranking" aria-label="Ranking das ideias" hidden>');
    expect(p).toContain('<button type="button" class="botao-fantasma" id="ranquear">Ranquear agora</button>');
    expect(p).toContain('id="ranking-lista"');
    expect(p).toContain('/palco/ranking.css');
    expect(p.indexOf('id="ranking"')).toBeLessThan(p.indexOf('id="grafo"'));
    expect(p.indexOf('id="grafo"')).toBeLessThan(p.indexOf('id="painel"'));
  });

  it('Ao vivo: o quadro das cinco primeiras vem escondido, antes do painel da fila', async () => {
    const p = await (await t.app.request('/ao-vivo', t.comSessao())).text();
    expect(p).toContain('<aside class="vidro rk-quadro" id="ranking-top" aria-label="Ranking das ideias" hidden></aside>');
    expect(p).toContain('<div class="lateral" id="lateral" hidden>');
    expect(p.indexOf('id="ranking-top"')).toBeLessThan(p.indexOf('id="fila"'));
  });

  it('os arquivos são servidos; quem lê o ranking não escreve HTML de IA nem pede nada ao servidor além de ler', async () => {
    const css = await t.app.request('/palco/ranking.css');
    expect(css.status).toBe(200);
    const modulo = await (await t.app.request('/palco/ranking.js')).text();
    expect(modulo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(modulo).not.toMatch(/method:\s*'POST'/);
    const aoVivo = await (await t.app.request('/palco/ao-vivo.js')).text();
    expect(aoVivo).not.toMatch(/method:\s*'POST'|ranking\/refazer/);
    // Só a página do Acervo pede para refazer, e escreve os motivos por textContent.
    const acervo = await (await t.app.request('/acervo.js')).text();
    expect(acervo).toContain("fetch('/api/ranking/refazer', { method: 'POST' })");
    expect(acervo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it('o histórico da ideia sabe ler a revisão feita pela fila', async () => {
    const acervo = await (await t.app.request('/acervo.js')).text();
    expect(acervo).toContain("revisao: 'revisão do ponto fraco'");
    expect(acervo).toContain("fila: 'fila'");
    // autor desconhecido aparece como veio, em vez de virar "curador"
    expect(acervo).toContain('AUTORES[e.autor] ?? e.autor');
  });
});
