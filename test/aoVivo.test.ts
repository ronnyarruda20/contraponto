import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
// @ts-expect-error módulo de navegador, sem tipos
import { colunas, contagem, dataCurta, dinheiroCurto, ehRevisao, esperaDaFila, estadoDaFila, rotuloDoItem, filaTemConteudo, falasDeReprise, filaDeReprise, frases, MAX_TELAS, notaCurta, ordenarVozes, salasAoVivo, tempoDeLeitura, vozDoMembro } from '../public/palco/roteiro.js';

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

describe('fila de análise na tela', () => {
  const agora = Date.parse('2026-11-30T12:00:00Z');
  const base = { ligada: true, intervaloMin: 15, tetoUsdDia: 1, gastoHojeUsd: 0.021, motivoParada: null, proximaEm: null, atual: null, aguardando: { total: 0, itens: [] }, recentes: [] };

  it('contagem: minutos e segundos abaixo de uma hora, horas acima, nada se já passou', () => {
    expect(contagem('2026-11-30T12:12:34Z', agora)).toBe('12:34');
    expect(contagem('2026-11-30T12:00:05Z', agora)).toBe('00:05');
    expect(contagem('2026-11-30T14:05:00Z', agora)).toBe('2 h 05 min');
    expect(contagem('2026-11-30T11:59:00Z', agora)).toBeNull();
    expect(contagem(null as unknown as string, agora)).toBeNull();
  });

  it('estado: analisando, parada com motivo (teto e falha pedem atenção), contando ou pronta', () => {
    expect(estadoDaFila(null)).toBeNull();
    expect(estadoDaFila({ ...base, atual: { id: 1, titulo: 't', salaId: 4 } }, agora)).toEqual({ texto: 'analisando agora', alerta: false });
    expect(estadoDaFila({ ...base, motivoParada: 'teto do dia atingido' }, agora)).toEqual({ texto: 'teto do dia atingido', alerta: true });
    expect(estadoDaFila({ ...base, motivoParada: 'desligada sozinha depois de 3 falhas seguidas: x' }, agora)!.alerta).toBe(true);
    expect(estadoDaFila({ ...base, motivoParada: 'fila vazia' }, agora)).toEqual({ texto: 'fila vazia', alerta: false });
    expect(estadoDaFila({ ...base, proximaEm: '2026-11-30T12:13:00Z' }, agora)).toEqual({ texto: 'próxima análise em 13:00', alerta: false });
    expect(estadoDaFila(base, agora)).toEqual({ texto: 'pronta para a próxima', alerta: false });
  });

  it('painel só aparece quando a fila tem o que mostrar', () => {
    expect(filaTemConteudo(null)).toBe(false);
    expect(filaTemConteudo({ ...base, ligada: false, motivoParada: 'desligada' })).toBe(false);
    expect(filaTemConteudo({ ...base, motivoParada: 'fila vazia' })).toBe(false);
    expect(filaTemConteudo({ ...base, proximaEm: '2026-11-30T12:13:00Z' })).toBe(true);
    expect(filaTemConteudo({ ...base, atual: { id: 1, titulo: 't', salaId: 4 } })).toBe(true);
    expect(filaTemConteudo({ ...base, motivoParada: 'desligada', aguardando: { total: 3, itens: [] } })).toBe(true);
    expect(filaTemConteudo({ ...base, motivoParada: 'fila vazia', recentes: [{ id: 1 }] })).toBe(true);
  });

  it('revisão: item com tipo "revisao" leva o rótulo do ponto fraco; sem o campo, é ideia nova', () => {
    const foco = { chave: 'pagador', nome: 'Quem paga' };
    expect(ehRevisao({ tipo: 'revisao' })).toBe(true);
    expect(ehRevisao({ tipo: 'nova' })).toBe(false);
    expect(ehRevisao({ titulo: 'servidor antigo, sem o campo' })).toBe(false);
    expect(ehRevisao(null)).toBe(false);
    expect(rotuloDoItem({ tipo: 'revisao', foco })).toBe('revisão · Quem paga');
    expect(rotuloDoItem({ tipo: 'revisao', foco: null })).toBe('revisão');
    expect(rotuloDoItem({ tipo: 'nova', foco })).toBeNull();
    expect(rotuloDoItem({})).toBeNull();
  });

  it('espera da fila: diz se a próxima é análise de ideia nova ou revisão, e de quê', () => {
    expect(esperaDaFila({ titulo: 'Painel de comissão' })).toEqual({ chamada: 'próxima análise em', titulo: 'Painel de comissão', detalhe: '' });
    expect(esperaDaFila({ titulo: 'Painel de comissão', tipo: 'revisao', foco: { chave: 'tamanho', nome: 'Tamanho' } }))
      .toEqual({ chamada: 'próxima revisão em', titulo: 'Painel de comissão', detalhe: 'ponto fraco: Tamanho' });
    expect(esperaDaFila({ titulo: 'x', tipo: 'revisao', foco: null })).toEqual({ chamada: 'próxima revisão em', titulo: 'x', detalhe: '' });
    expect(esperaDaFila(undefined)).toEqual({ chamada: 'próxima análise em', titulo: '', detalhe: '' });
  });

  it('fila vazia com explicação continua sendo fila vazia, sem alerta', () => {
    for (const motivo of [
      'fila vazia: todas as ideias do ranking já foram revistas hoje', 'fila vazia: sem ranking recente para rever',
      // cita o teto, mas é a reserva das revisões, não o teto do dia estourado
      'fila vazia: as revisões de hoje já usaram a parte delas do teto', 'fila vazia: as revisões esperam a rodada de hoje',
    ]) {
      expect(estadoDaFila({ ...base, motivoParada: motivo }, agora)).toEqual({ texto: motivo, alerta: false });
    }
  });

  it('os alarmes de verdade seguem em vermelho', () => {
    for (const motivo of ['teto do dia atingido', 'desligada sozinha depois de 3 falhas seguidas: x', 'sem preço cadastrado para deepseek-flash: o teto não tem como ser conferido']) {
      expect(estadoDaFila({ ...base, motivoParada: motivo }, agora)!.alerta, motivo).toBe(true);
    }
    for (const motivo of ['desligada', 'rodada diária em andamento', 'fila vazia']) {
      expect(estadoDaFila({ ...base, motivoParada: motivo }, agora)!.alerta, motivo).toBe(false);
    }
  });

  it('dinheiro com três casas e nota com vírgula', () => {
    expect(dinheiroCurto(0.021)).toBe('US$ 0,021');
    expect(dinheiroCurto(1)).toBe('US$ 1,000');
    expect(notaCurta(6.3)).toBe('6,3');
    expect(notaCurta(null)).toBeNull();
  });
});

describe('voz', () => {
  const v = (name: string, lang: string, localService: boolean) => ({ name, lang, localService });

  it('ordenarVozes: só português, pt-BR antes de pt-PT, Francisca e Antonio primeiro, locais separadas das online', () => {
    const r = ordenarVozes([
      v('Microsoft David', 'en-US', true), v('Microsoft Maria', 'pt-BR', true), v('Microsoft Helia', 'pt-PT', true),
      v('Microsoft Thalita Online (Natural)', 'pt-BR', false), v('Microsoft Antonio Online (Natural)', 'pt-BR', false),
      v('Microsoft Francisca Online (Natural)', 'pt-BR', false), v('Google português do Brasil', 'pt-BR', false),
    ]);
    expect(r.locais.map((x: { name: string }) => x.name)).toEqual(['Microsoft Maria', 'Microsoft Helia']);
    expect(r.online.map((x: { name: string }) => x.name)).toEqual([
      'Microsoft Francisca Online (Natural)', 'Microsoft Antonio Online (Natural)', 'Microsoft Thalita Online (Natural)', 'Google português do Brasil',
    ]);
    expect(ordenarVozes([])).toEqual({ locais: [], online: [] });
  });

  it('vozDoMembro: estável por índice; com menos vozes que membros, repete a voz e muda o tom', () => {
    expect(vozDoMembro(0, 2)).toEqual(vozDoMembro(0, 2));
    expect(vozDoMembro(0, 2).voz).toBe(0);
    expect(vozDoMembro(1, 2).voz).toBe(1);
    expect(vozDoMembro(2, 2).voz).toBe(0);
    expect(vozDoMembro(2, 2).tom).not.toBe(vozDoMembro(0, 2).tom);
    const tres = [0, 1, 2].map((i) => vozDoMembro(i, 1));
    expect(new Set(tres.map((t) => t.tom)).size).toBe(3);
    expect(vozDoMembro(-1, 3)).toEqual({ voz: 0, tom: 1, ritmo: 1 });
    expect(vozDoMembro(5, 0).voz).toBe(0);
  });

  it('frases: corta em fim de frase, respeita o teto e não perde texto', () => {
    expect(frases('')).toEqual([]);
    expect(frases('Uma frase só.')).toEqual(['Uma frase só.']);
    const longo = 'Primeira frase bem curta. ' + 'Segunda frase um pouco maior que a primeira, com vírgula. '.repeat(6) + 'Fim!';
    const partes = frases(longo, 120) as string[];
    expect(partes.length).toBeGreaterThan(2);
    for (const p of partes) expect(p.length).toBeLessThanOrEqual(120);
    expect(partes.join(' ').replace(/\s+/g, ' ')).toBe(longo.replace(/\s+/g, ' ').trim());
    const semPonto = frases('palavra '.repeat(80), 100) as string[];
    for (const p of semPonto) expect(p.length).toBeLessThanOrEqual(100);
    expect(semPonto.join(' ').split(' ')).toHaveLength(80);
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
    expect([...p.matchAll(/data-tema-opcao="(\w+)"/g)].map((m) => m[1])).toEqual(['palco', 'vidro', 'comando', 'plasma']);
    expect(p).toContain('<aside class="vidro fila" id="fila" aria-label="Fila de análise" hidden></aside>');
    expect(p).toContain('<button type="button" class="som" id="som" aria-pressed="false">som desligado</button>');
    expect(p).toContain('<a class="nav ativo" href="/ao-vivo">Ao vivo</a>');
  });

  it('o menu das outras páginas leva à tela ao vivo', async () => {
    const p = await (await t.app.request('/', t.comSessao())).text();
    expect(p).toContain('<a class="nav" href="/ao-vivo">Ao vivo</a>');
  });

  it('o módulo é servido, não chama a IA e não escreve HTML de terceiros', async () => {
    for (const arquivo of ['ao-vivo.js', 'roteiro.js', 'voz.js']) {
      const r = await t.app.request('/palco/' + arquivo);
      expect(r.status, arquivo).toBe(200);
      const js = await r.text();
      expect(js, arquivo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
      // Só lê: nenhum POST, nada de iniciar, sintetizar ou mandar mensagem.
      expect(js, arquivo).not.toMatch(/method:\s*'POST'|sintetizar|\/iniciar|\/mensagem/);
    }
  });
});
