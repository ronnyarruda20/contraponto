import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
// @ts-expect-error módulo de navegador, sem tipos
import { andamentoDaTriagem, contagemTexto, estadoDaTriagem, marcaDaTriagem, roteiroDaTriagem, triagensProntas, vereditoTexto, votosPorGrupo } from '../public/palco/triagem.js';

const pronta = { id: 3, estado: 'pronta', resultado: 'passou', media: 6.4, avancam: 9, ressalvas: 7, barram: 4, semResposta: 0 };
const base = { ligada: false, corte: 50, gerando: false, pedidoManual: null, parado: false, ultimaFalha: null, perfis: [], grupos: [], ideias: [] };

describe('segunda triagem: textos da tela', () => {
  it('marca da linha: passou com as três contagens, barrada com quantos barram, avaliando, falha e nada', () => {
    expect(marcaDaTriagem(null)).toBeNull();
    expect(marcaDaTriagem(pronta)).toEqual({ texto: 'passou · 9 avançam · 7 ressalvas · 4 barram', classe: 'passou' });
    // a primeira triagem real: 18 ressalvas não são aprovação quase unânime
    expect(marcaDaTriagem({ ...pronta, avancam: 1, ressalvas: 18, barram: 1 })).toEqual({ texto: 'passou com ressalvas · 1 avança · 18 ressalvas · 1 barra', classe: 'ressalvas' });
    expect(marcaDaTriagem({ ...pronta, avancam: 20, ressalvas: 0, barram: 0 })).toEqual({ texto: 'passou · 20 avançam', classe: 'passou' });
    expect(marcaDaTriagem({ ...pronta, avancam: 10, ressalvas: 10, barram: 0 })).toEqual({ texto: 'passou · 10 avançam · 10 ressalvas', classe: 'passou' });
    expect(marcaDaTriagem({ ...pronta, resultado: 'barrada', avancam: 8, ressalvas: 6, barram: 6 })).toEqual({ texto: 'barrada · 6 barram', classe: 'barrada' });
    expect(marcaDaTriagem({ ...pronta, resultado: 'barrada', barram: 1 })).toEqual({ texto: 'barrada · 1 barra', classe: 'barrada' });
    expect(marcaDaTriagem({ id: 4, estado: 'gerando', resultado: null, avancam: null })).toEqual({ texto: 'avaliando', classe: 'andando' });
    expect(marcaDaTriagem({ id: 4, estado: 'falhou', motivo: 'x' })).toEqual({ texto: 'avaliação falhou', classe: 'falhou' });
    // barrada por falta de resposta, e não porque alguém barrou
    expect(marcaDaTriagem({ ...pronta, resultado: 'barrada', avancam: 5, ressalvas: 2, barram: 1, semResposta: 12 })).toEqual({ texto: 'barrada · só 8 de 20 responderam', classe: 'barrada' });
    expect(marcaDaTriagem({ ...pronta, avancam: 7, ressalvas: 5, barram: 4, semResposta: 4 })).toEqual({ texto: 'passou · 7 avançam · 5 ressalvas · 4 barram', classe: 'passou' });
  });

  it('contagem: quem barra primeiro, singular e plural, sem o que é zero', () => {
    expect(contagemTexto({ avancam: 3, ressalvas: 2, barram: 1, semResposta: 0 })).toBe('1 barra · 2 ressalvas · 3 avançam');
    expect(contagemTexto({ avancam: 1, ressalvas: 1, barram: 2, semResposta: 1 })).toBe('2 barram · 1 ressalva · 1 avança · 1 sem resposta');
    expect(contagemTexto({ avancam: 0, ressalvas: 0, barram: 0, semResposta: 0 })).toBe('');
    expect(contagemTexto(null)).toBe('');
  });

  it('veredito por extenso', () => {
    expect([vereditoTexto('avanca'), vereditoTexto('ressalva'), vereditoTexto('barra'), vereditoTexto(null)]).toEqual(['avança', 'ressalva', 'barra', 'sem resposta']);
  });

  it('votos por grupo: na ordem dos grupos, com quem barra primeiro e o nome do perfil', () => {
    const grupos = [{ chave: 'compradores', nome: 'Quem compraria' }, { chave: 'contestam', nome: 'Quem contesta' }];
    const perfis = [
      { chave: 'dono', grupo: 'compradores', nome: 'Dono sem tempo', julga: 'se compraria' }, { chave: 'gerente', grupo: 'compradores', nome: 'Gerente' },
      { chave: 'cetico', grupo: 'contestam', nome: 'Cético de mercado' },
    ];
    const triagem = {
      ...pronta,
      porGrupo: [{ grupo: 'compradores', avancam: 1, ressalvas: 0, barram: 1, semResposta: 0 }],
      votos: [
        { perfil: 'dono', grupo: 'compradores', veredito: 'avanca', nota: 7, objecao: 'a', mudaria: 'b' },
        { perfil: 'gerente', grupo: 'compradores', veredito: 'barra', nota: 3, objecao: 'c', mudaria: 'd' },
        { perfil: 'cetico', grupo: 'contestam', veredito: null, nota: null, objecao: null, mudaria: null },
        { perfil: 'fantasma', grupo: 'contestam', veredito: 'ressalva', nota: 5, objecao: 'e', mudaria: 'f' },
      ],
    };
    const g = votosPorGrupo(triagem, grupos, perfis);
    expect(g.map((x: { nome: string }) => x.nome)).toEqual(['Quem compraria', 'Quem contesta']);
    expect(g[0].votos.map((v: { nome: string }) => v.nome)).toEqual(['Gerente', 'Dono sem tempo']);
    expect(g[0].votos[1]).toEqual({ nome: 'Dono sem tempo', julga: 'se compraria', veredito: 'avanca', nota: 7, objecao: 'a', mudaria: 'b' });
    expect(g[0].contagem).toMatchObject({ barram: 1, avancam: 1 });
    // perfil que não veio na lista aparece pela chave; sem resposta vai por último, sem texto nulo
    expect(g[1].votos).toEqual([
      { nome: 'fantasma', julga: '', veredito: 'ressalva', nota: 5, objecao: 'e', mudaria: 'f' },
      { nome: 'Cético de mercado', julga: '', veredito: null, nota: null, objecao: '', mudaria: '' },
    ]);
    expect(g[1].contagem).toBeNull();
    expect(votosPorGrupo(null, grupos, perfis)).toEqual([]);
    expect(votosPorGrupo({ ...pronta, votos: [] }, grupos, perfis)).toEqual([]);
  });

  it('estado geral: desligada, ligada, avaliando, pedido feito e parada', () => {
    expect(estadoDaTriagem(null)).toBeNull();
    expect(estadoDaTriagem(base)).toEqual({ texto: 'Segunda triagem automática desligada: os 20 perfis só avaliam a pedido (ideias com mais de 50 pontos).', alerta: false });
    expect(estadoDaTriagem({ ...base, ligada: true, corte: 60 })).toEqual({ texto: 'Segunda triagem ligada: 20 perfis avaliam as ideias com mais de 60 pontos.', alerta: false });
    expect(estadoDaTriagem({ ...base, gerando: true })!.texto).toBe('Segunda triagem: os 20 perfis estão avaliando agora…');
    expect(estadoDaTriagem({ ...base, pedidoManual: 7 })!.texto).toBe('Segunda triagem: pedido feito, sai quando a rodada, a fila e o ranking pararem.');
    expect(estadoDaTriagem({ ...base, pedidoManual: 7, motivoEspera: 'ranking sendo gerado' })!.texto).toBe('Segunda triagem: pedido feito, esperando: ranking sendo gerado.');
    expect(estadoDaTriagem({ ...base, ligada: true, motivoEspera: 'as avaliações automáticas esperam a rodada de hoje' })).toEqual({ texto: 'Segunda triagem esperando: as avaliações automáticas esperam a rodada de hoje.', alerta: false });
    expect(estadoDaTriagem({ ...base, ligada: true, motivoEspera: 'parte da triagem no teto do dia já usada' })!.alerta).toBe(false);
    expect(estadoDaTriagem({ ...base, ligada: true, motivoEspera: 'teto do dia atingido' })!.alerta).toBe(true);
    expect(estadoDaTriagem({ ...base, ligada: true, motivoEspera: 'sem preço cadastrado para deepseek-flash' })!.alerta).toBe(true);
    expect(estadoDaTriagem({ ...base, parado: true, ultimaFalha: { em: 'x', motivo: 'menos de 10 responderam' } }))
      .toEqual({ texto: 'Segunda triagem parou depois de duas falhas seguidas: menos de 10 responderam. Peça a avaliação de uma ideia para tentar de novo.', alerta: true });
  });

  it('pedido de avaliar: espera, cumpre com triagem nova pronta, falha com triagem nova falha ou andamento que acaba sem nada', () => {
    const com = (triagem: unknown, extra = {}) => ({ ...base, ...extra, ideias: [{ ideiaId: 7, triagem }] });
    expect(andamentoDaTriagem(3, 7, null, false)).toBe('esperando');
    // logo depois do clique: a triagem ainda é a antiga e o servidor não marcou nada
    expect(andamentoDaTriagem(3, 7, com(pronta), false)).toBe('esperando');
    expect(andamentoDaTriagem(3, 7, com(pronta, { pedidoManual: 7 }), true)).toBe('esperando');
    // durante a geração o pedidoManual já voltou a null: o que vale é a triagem de id novo
    expect(andamentoDaTriagem(3, 7, com({ id: 4, estado: 'gerando' }, { gerando: true, pedidoManual: null }), true)).toBe('esperando');
    expect(andamentoDaTriagem(3, 7, com({ ...pronta, id: 4 }), true)).toBe('cumprido');
    expect(andamentoDaTriagem(3, 7, com({ id: 4, estado: 'falhou', motivo: 'x' }), true)).toBe('falhou');
    // o pedido sumiu sem triagem nova: a ideia morreu antes da vez dela
    expect(andamentoDaTriagem(3, 7, com(pronta), true)).toBe('nao_atendido');
    // outra ideia sendo avaliada não segura o pedido desta
    expect(andamentoDaTriagem(3, 7, com(pronta, { gerando: true }), true)).toBe('nao_atendido');
    // primeira avaliação da ideia
    expect(andamentoDaTriagem(null, 7, com(null, { pedidoManual: 7 }), true)).toBe('esperando');
    expect(andamentoDaTriagem(null, 7, com({ ...pronta, id: 1 }), false)).toBe('cumprido');
    // ideia que nem está na lista (abaixo do corte, nunca triada)
    expect(andamentoDaTriagem(null, 99, base, false)).toBe('esperando');
    expect(andamentoDaTriagem(null, 99, base, true)).toBe('nao_atendido');
  });
});

describe('segunda triagem no palco da tela Ao vivo', () => {
  const grupos = [{ chave: 'compradores', nome: 'Quem compraria' }, { chave: 'contestam', nome: 'Quem contesta' }];
  const perfis = [
    { chave: 'dono', grupo: 'compradores', nome: 'Dono sem tempo' }, { chave: 'gerente', grupo: 'compradores', nome: 'Gerente' },
    { chave: 'diabo', grupo: 'contestam', nome: 'Advogado do diabo' }, { chave: 'cetico', grupo: 'contestam', nome: 'Cético' },
  ];
  const ideia = {
    ideiaId: 7, titulo: 'Extensão de margem real',
    triagem: {
      id: 3, estado: 'pronta', resultado: 'passou', feitaEm: '2026-11-30T00:05:54.000Z', media: 5.7, avancam: 1, ressalvas: 1, barram: 1, semResposta: 1,
      votos: [
        { perfil: 'dono', grupo: 'compradores', veredito: 'avanca', nota: 7, objecao: 'Só pago se instalar rápido.', mudaria: 'Teste grátis.' },
        { perfil: 'gerente', grupo: 'compradores', veredito: 'ressalva', nota: 5.5, objecao: 'Já tenho isso no ERP.', mudaria: '' },
        { perfil: 'diabo', grupo: 'contestam', veredito: 'barra', nota: 3, objecao: 'O nicho está saturado.', mudaria: 'Um diferencial fiscal.' },
        { perfil: 'cetico', grupo: 'contestam', veredito: null, nota: null, objecao: null, mudaria: null },
      ],
    },
  };

  it('vira uma sala: os perfis são as vozes, coloridas e agrupadas pelo grupo, e cada voto é uma fala', () => {
    const r = roteiroDaTriagem(ideia, perfis, grupos);
    expect(r.sala).toMatchObject({ id: 'triagem-3', titulo: 'Segunda triagem · Extensão de margem real', criadaEm: '2026-11-30T00:05:54.000Z' });
    expect(r.sala.membros.map((m: { id: number; nome: string; papel: string; ordem: number }) => [m.id, m.nome, m.papel, m.ordem])).toEqual([
      [1, 'Dono sem tempo', 'Quem compraria', 0], [2, 'Gerente', 'Quem compraria', 0], [3, 'Advogado do diabo', 'Quem contesta', 1], [4, 'Cético', 'Quem contesta', 1],
    ]);
    // quem não respondeu não fala
    expect(r.falas.map((f: { salaMembroId: number }) => f.salaMembroId)).toEqual([1, 2, 3]);
    expect(r.falas[0]).toMatchObject({ autorTipo: 'membro', estado: 'ok', autorNome: 'Dono sem tempo · avança · nota 7', texto: 'Só pago se instalar rápido.\nMudaria de opinião: Teste grátis.' });
    expect(r.falas[1]).toMatchObject({ autorNome: 'Gerente · ressalva · nota 5,5', texto: 'Já tenho isso no ERP.' });
    expect(r.falas[2].autorNome).toBe('Advogado do diabo · barra · nota 3');
    expect(r.desfecho).toBe('Passou: 1 avança, 1 ressalva, 1 barra.');
    expect(r.media).toBe(5.7);
    expect(r.link).toBe('/acervo?ideia=7');
  });

  it('desfecho com ressalvas e de barrada', () => {
    const com = (t: object) => roteiroDaTriagem({ ...ideia, triagem: { ...ideia.triagem, ...t } }, perfis, grupos).desfecho;
    expect(com({ avancam: 1, ressalvas: 18, barram: 1, semResposta: 0 })).toBe('Passou com ressalvas: 1 avança, 18 ressalvas, 1 barra.');
    expect(com({ resultado: 'barrada', avancam: 8, ressalvas: 6, barram: 6, semResposta: 0 })).toBe('Barrada: 6 barram.');
  });

  it('sem triagem pronta, sem votos ou sem ninguém que respondeu, não há o que mostrar', () => {
    expect(roteiroDaTriagem(null, perfis, grupos)).toBeNull();
    expect(roteiroDaTriagem({ ...ideia, triagem: null }, perfis, grupos)).toBeNull();
    expect(roteiroDaTriagem({ ...ideia, triagem: { ...ideia.triagem, estado: 'gerando', votos: [] } }, perfis, grupos)).toBeNull();
    expect(roteiroDaTriagem({ ...ideia, triagem: { ...ideia.triagem, votos: [ideia.triagem.votos[3]] } }, perfis, grupos)).toBeNull();
    // perfil que não está na lista é ignorado, em vez de quebrar
    expect(roteiroDaTriagem({ ...ideia, triagem: { ...ideia.triagem, votos: [{ perfil: 'fantasma', veredito: 'barra', nota: 1, objecao: 'x', mudaria: '' }] } }, perfis, grupos)).toBeNull();
  });

  it('triagens prontas: só as prontas e com votos, da mais recente para a mais antiga', () => {
    const r = { ideias: [
      { ideiaId: 1, triagem: { id: 1, estado: 'pronta', feitaEm: '2026-11-29T10:00:00Z', votos: [{}] } },
      { ideiaId: 2, triagem: null }, { ideiaId: 3, triagem: { id: 3, estado: 'gerando', votos: [] } },
      { ideiaId: 4, triagem: { id: 4, estado: 'pronta', feitaEm: '2026-11-30T10:00:00Z', votos: [{}] } },
      { ideiaId: 5, triagem: { id: 5, estado: 'falhou', votos: [] } },
    ] };
    expect(triagensProntas(r).map((i: { ideiaId: number }) => i.ideiaId)).toEqual([4, 1]);
    expect(triagensProntas(null)).toEqual([]);
  });
});

describe('segunda triagem: página do Acervo', () => {
  let sql: Sql;
  let t: Awaited<ReturnType<typeof appDeTeste>>;
  beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
  afterAll(() => sql.end());

  it('a página traz a linha de estado da triagem, escondida, junto do ranking', async () => {
    const p = await (await t.app.request('/acervo', t.comSessao())).text();
    expect(p).toContain('<p class="mono mudo" id="triagem-estado" role="status" aria-live="polite" hidden></p>');
    expect(p.indexOf('id="ranking-estado"')).toBeLessThan(p.indexOf('id="triagem-estado"'));
    expect(p.indexOf('id="triagem-estado"')).toBeLessThan(p.indexOf('id="grafo"'));
  });

  it('o módulo só lê; quem pede a avaliação é a página do Acervo, e os textos dos perfis vão por textContent', async () => {
    const modulo = await (await t.app.request('/palco/triagem.js')).text();
    expect(modulo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(modulo).not.toMatch(/method:\s*'POST'/);
    const acervo = await (await t.app.request('/acervo.js')).text();
    expect(acervo).toContain("fetch('/api/triagem2/refazer', { method: 'POST'");
    expect(acervo).toContain('JSON.stringify({ ideiaId })');
    expect(acervo).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    const css = await (await t.app.request('/palco/ranking.css')).text();
    expect(css).toContain('.tr-voto.barra');
  });
});
