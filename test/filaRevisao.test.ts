// test/filaRevisao.test.ts — a fila revê as ideias do ranking quando não tem proposta nova (Plano 10).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { lerEstadoSintese } from '../src/db/sintese.js';
import { criarFila } from '../src/fila/fila.js';
import { criarExecutor } from '../src/sala/executor.js';
import { gravarAjustesFila, lerAjustesFila, prenderFila } from '../src/web/ajustes.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada, SINTESE_FALSA } from './ajuda/clienteRodada.js';

let sql: Sql;
let reverInicial: string | undefined;
beforeAll(async () => {
  sql = await bancoDeTeste();
  reverInicial = (await sql`SELECT valor FROM ajuste WHERE chave = 'fila_rever_ranking'`)[0]?.valor;
  await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day'), ('deepseek-v4-pro', 2, 0.2, 4, now() - interval '1 day')`;
});
afterAll(() => sql.end());

const modelos = { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' };
// Segunda 12:00 UTC (09:00 em São Paulo): fora do pico.
const T = new Date('2026-12-21T12:00:00Z');
const min = (n: number) => new Date(T.getTime() + n * 60_000);

type Rk = { pedir(origem: 'fila'): Promise<void> };
function montar(cli = clienteRodada(), agora = () => T, op: { ranking?: Rk; executor?: ReturnType<typeof criarExecutor> } = {}) {
  const executor = op.executor ?? criarExecutor({ sql, cliente: cli, agora, modeloRelator: 'deepseek-v4-pro' });
  return { fila: criarFila({ sql, cliente: cli, executor, modelos, agora, ...(op.ranking ? { ranking: op.ranking } : {}) }), executor, cli };
}
const ligar = (intervaloMin = 15, tetoUsdDia = 1) => gravarAjustesFila(sql, { ligada: true, intervaloMin, tetoUsdDia });
const rever = (v: boolean) => sql`UPDATE ajuste SET valor = ${v ? '1' : '0'} WHERE chave = 'fila_rever_ranking'`;

async function novaIdeia(titulo: string, estado = 'nova', forca = 2) {
  const [l] = await sql`INSERT INTO ideia (titulo, descricao, teste, estado, forca) VALUES (${titulo}, ${`descrição de ${titulo}`}, 'falar com 5 donos', ${estado}, ${forca}) RETURNING id`;
  await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${l.id}, 'nasceu', ${`nasceu ${titulo}`}, 'curador')`;
  return Number(l.id);
}
const notas = (p: Record<string, number | null> = {}) => ({ pagador: 7, tamanho: 7, diferencial: 7, teste: 7, encaixe: 7, ...p });
/** Um ranking pronto com as ideias na ordem dada. */
async function rankingPronto(ideias: { id: number; criterios?: Record<string, number | null> }[], concluidoEm = min(-60)) {
  const [r] = await sql`INSERT INTO ranking (origem, estado, custo_usd, criado_em, concluido_em) VALUES ('rodada', 'pronto', 0.01, ${concluidoEm}, ${concluidoEm}) RETURNING id`;
  for (const [n, i] of ideias.entries()) {
    const criterios = notas(i.criterios);
    const porMembro = ['Caçador', 'Cético'].map((membro) => ({ membro, notas: criterios, motivo: `${membro} acha que falta prova da ideia ${i.id}` }));
    await sql`INSERT INTO ranking_ideia (ranking_id, ideia_id, posicao, pontos, criterios, por_membro)
      VALUES (${r.id}, ${i.id}, ${n + 1}, 60, ${sql.json(criterios)}, ${sql.json(porMembro)})`;
  }
  return Number(r.id);
}
async function enfileirar(titulo: string) {
  const [l] = await sql`INSERT INTO fila_analise (chave, titulo, descricao) VALUES (${`c${Math.floor(Math.random() * 1e9)}`}, ${titulo}, ${`descrição de ${titulo}`}) RETURNING id`;
  return Number(l.id);
}
const revisoes = () => sql`SELECT * FROM fila_analise WHERE tipo = 'revisao' ORDER BY id`;
const item = async (id: number) => (await sql`SELECT * FROM fila_analise WHERE id = ${id}`)[0];
const eventos = (ideiaId: number) => sql`SELECT tipo, autor, motivo, rodada_id FROM ideia_evento WHERE ideia_id = ${ideiaId} ORDER BY id`;
const curadorCria = (titulo: string) => () => ({ relatorio: `Nasceu ${titulo}.`, destaques: ['n1'], operacoes: [{ op: 'criar', ref: 'n1', titulo, descricao: 'D', teste: 't', motivo: 'm', itens: [], relacoes: [] }] });

beforeEach(async () => {
  await sql`DELETE FROM fila_analise`;
  await sql`DELETE FROM rodada`;
  await sql`DELETE FROM ranking`;
  await sql`DELETE FROM ideia`;
  await gravarAjustesFila(sql, { ligada: false, intervaloMin: 15, tetoUsdDia: 1 });
  await rever(true);
  await repo.gravarTexto(sql, 'fila_motivo_parada', '');
});

describe('migração 007', () => {
  it('o ajuste nasce ligado; ideia_evento aceita revisao e fila sem perder os valores de antes', async () => {
    expect(reverInicial).toBe('1');
    await sql`DELETE FROM ajuste WHERE chave = 'fila_rever_ranking'`;
    // Sem a linha (banco de antes da migração, por exemplo), vale o padrão: ligado.
    expect((await lerAjustesFila(sql)).reverRanking).toBe(true);
    await sql`INSERT INTO ajuste (chave, valor) VALUES ('fila_rever_ranking', '1')`;
    const [i] = await sql`INSERT INTO ideia (titulo, descricao, teste) VALUES ('I', 'd', 't') RETURNING id`;
    for (const tipo of ['nasceu', 'reforcada', 'contestada', 'fundida_em', 'recebeu_fusao', 'mudou_estado', 'resultado_teste', 'revisao']) {
      await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${i.id}, ${tipo}, 'm', 'curador')`;
    }
    for (const autor of ['curador', 'dono', 'fila']) await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${i.id}, 'revisao', 'm', ${autor})`;
    await expect(sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${i.id}, 'outro', 'm', 'curador')`).rejects.toThrow();
    await expect(sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${i.id}, 'revisao', 'm', 'ninguem')`).rejects.toThrow();
    const [f] = await sql`INSERT INTO fila_analise (chave, titulo, descricao) VALUES ('k', 't', 'd') RETURNING tipo, ideia_id, foco`;
    expect(f).toEqual({ tipo: 'nova', ideia_id: null, foco: null });
    await expect(sql`INSERT INTO fila_analise (chave, titulo, descricao, tipo) VALUES ('k2', 't', 'd', 'outro')`).rejects.toThrow();
  });
});

describe('tick: quando a fila está vazia', () => {
  it('ajuste ligado e ranking pronto: cria e começa uma revisão do critério mais fraco da primeira ideia', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    const b = await novaIdeia('Marmita fit');
    await rankingPronto([{ id: a, criterios: { teste: 3, diferencial: 4 } }, { id: b }]);
    const { fila } = montar();
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const [r, ...resto] = await revisoes();
    expect(resto).toHaveLength(0);
    expect(r).toMatchObject({
      tipo: 'revisao', ideia_id: String(a), foco: 'teste', rodada_id: null, chave: `r${a}-teste-2026-12-21`,
      titulo: 'Kit escolar', descricao: 'descrição de Kit escolar', estado: 'ok', tentativas: 1,
    });
    expect(new Date(r.criada_em).toISOString()).toBe(T.toISOString());
  });

  it('ajuste desligado: responde "fila vazia" e não cria nada', async () => {
    await ligar();
    await rever(false);
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const { fila, cli } = montar();
    expect(await fila.tick()).toBe('fila vazia');
    expect(await revisoes()).toHaveLength(0);
    expect(cli.chamadas.falas).toBe(0);
    expect(await fila.estado()).toMatchObject({ reverRanking: false, motivoParada: 'fila vazia' });
  });

  it('sem ranking, ou com ranking de mais de 48 horas: motivo próprio, nada criado', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    const { fila } = montar();
    expect(await fila.tick()).toBe('fila vazia: sem ranking recente para rever');
    expect((await fila.estado()).motivoParada).toBe('fila vazia: sem ranking recente para rever');
    await rankingPronto([{ id: a }], new Date(T.getTime() - 49 * 3_600_000));
    expect(await fila.tick()).toBe('fila vazia: sem ranking recente para rever');
    expect(await revisoes()).toHaveLength(0);
  });

  it('item novo aguardando tem precedência sobre a revisão, mesmo sobre uma revisão que já esperava', async () => {
    await ligar(5);
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const nova = await enfileirar('Proposta do brainstorm');
    let agora = T;
    const { fila } = montar(clienteRodada({ curador: curadorCria('Ideia da proposta') }), () => agora);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect(await item(nova)).toMatchObject({ tipo: 'nova', estado: 'ok' });
    expect(await revisoes()).toHaveLength(0);

    // Uma revisão esperando (de antes) e uma proposta que chegou depois: a proposta vai primeiro.
    const [rv] = await sql`INSERT INTO fila_analise (chave, titulo, descricao, tipo, ideia_id, foco, criada_em)
      VALUES (${`r${a}-pagador-2026-12-21`}, 'Kit escolar', 'd', 'revisao', ${a}, 'pagador', ${T}) RETURNING id`;
    const depois = await enfileirar('Outra proposta');
    agora = min(10);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await item(depois)).estado).toBe('ok');
    expect((await item(Number(rv.id))).estado).toBe('aguardando');
  });

  it('teto do dia e intervalo valem para a revisão: nada é criado', async () => {
    await ligar(15, 1);
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const feito = await enfileirar('Feito');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${min(-10)}, concluida_em = now(), custo_usd = 0.1 WHERE id = ${feito}`;
    expect(await montar().fila.tick()).toBe('esperando o intervalo');
    expect(await revisoes()).toHaveLength(0);
    await sql`UPDATE fila_analise SET custo_usd = 1 WHERE id = ${feito}`;
    expect(await montar(clienteRodada(), () => min(30)).fila.tick()).toBe('teto do dia atingido');
    expect(await revisoes()).toHaveLength(0);
  });

  it('rodada diária em andamento e fila desligada também seguram a revisão', async () => {
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    expect(await montar().fila.tick()).toBe('desligada');
    await ligar();
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-21', 'debatendo')`;
    expect(await montar().fila.tick()).toBe('rodada diária em andamento');
    expect(await revisoes()).toHaveLength(0);
  });

  it('dois ticks ao mesmo tempo na mesma instância: uma revisão só', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    const b = await novaIdeia('Marmita fit');
    await rankingPronto([{ id: a }, { id: b }]);
    const { fila } = montar();
    const r = await Promise.all([fila.tick(), fila.tick()]);
    expect(r.filter((x) => x === 'iniciou')).toHaveLength(1);
    await fila.aguardar();
    expect(await revisoes()).toHaveLength(1);
  });

  it('dois ticks ao mesmo tempo em duas instâncias sobre o mesmo banco: uma revisão só', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    const b = await novaIdeia('Marmita fit');
    await rankingPronto([{ id: a }, { id: b }]);
    const um = montar().fila;
    const dois = montar().fila;
    const r = await Promise.all([um.tick(), dois.tick()]);
    expect(r.filter((x) => x === 'iniciou')).toHaveLength(1);
    await Promise.all([um.aguardar(), dois.aguardar()]);
    expect(await revisoes()).toHaveLength(1);
    expect((await sql`SELECT count(*)::int n FROM fila_analise`)[0].n).toBe(1);
  });

  it('a mesma ideia não é revista duas vezes no mesmo dia; no dia seguinte, outro critério', async () => {
    await ligar(5);
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a, criterios: { teste: 3, encaixe: 4 } }]);
    let agora = T;
    const { fila } = montar(clienteRodada(), () => agora);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    agora = min(20);
    expect(await fila.tick()).toBe('fila vazia: todas as ideias do ranking já foram revistas hoje');
    expect((await fila.estado()).motivoParada).toBe('fila vazia: todas as ideias do ranking já foram revistas hoje');
    expect(await revisoes()).toHaveLength(1);
    // Dia seguinte (ranking ainda com menos de 48 horas): "teste" foi revisto há menos de 7 dias, vai "encaixe".
    agora = min(24 * 60);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    expect((await revisoes()).map((r) => r.foco)).toEqual(['teste', 'encaixe']);
  });
});

describe('análise de uma revisão', () => {
  it('completa: sala com os dois assuntos, evento "revisao" da fila, força e estado intactos, sem notas nem curador', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar', 'em_teste', 3);
    await rankingPronto([{ id: a, criterios: { diferencial: 3.5 } }]);
    const pedidos: string[] = [];
    const ranking = { pedir: async (o: 'fila') => { pedidos.push(`${o}:${(await revisoes())[0].estado}`); } };
    const { fila, cli } = montar(clienteRodada(), () => T, { ranking });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();

    const [r] = await revisoes();
    expect(r).toMatchObject({ estado: 'ok', motivo: null });
    expect(r.resultado).toEqual({ texto: SINTESE_FALSA.veredito, foco: 'diferencial', ideiaId: a });
    const sala = (await repo.lerSala(sql, Number(r.sala_id)))!;
    expect(sala.titulo).toBe('Revisão · Kit escolar');
    expect(sala.membros.map((m) => m.nome)).toEqual(['Caçador', 'Cético', 'Pragmático']);
    expect(sala.assuntos.map((x) => x.titulo)).toEqual(['Ideia em revisão', 'Ponto fraco a atacar']);
    expect(sala.assuntos[0].texto).toContain(`[ideia #${a} · em_teste · força 3] Kit escolar`);
    expect(sala.assuntos[0].texto).toContain('- curador · nasceu: nasceu Kit escolar');
    const ponto = sala.assuntos[1].texto;
    expect(ponto).toContain('Diferencial');
    expect(ponto).toContain('por que não é mais do mesmo');
    expect(ponto).toContain('3,5');
    expect(ponto).toContain(`Cético acha que falta prova da ideia ${a}`);
    expect(ponto).toMatch(/derrubaria/);
    expect(ponto).toMatch(/sem inventar número, empresa ou fonte/);
    expect(cli.chamadas).toMatchObject({ notas: 0, curador: 0, triagem: 0 });
    expect(cli.chamadas.falas).toBeGreaterThan(0);

    const ev = await eventos(a);
    expect(ev.at(-1)).toEqual({ tipo: 'revisao', autor: 'fila', rodada_id: null, motivo: `Revisão de "Diferencial" (média 3,5 no ranking): ${SINTESE_FALSA.veredito}` });
    expect(await sql`SELECT estado, forca FROM ideia WHERE id = ${a}`).toEqual([{ estado: 'em_teste', forca: 3 }]);

    const s = await lerEstadoSintese(sql, Number(r.sala_id));
    expect(Number(r.nota_media)).toBe(s.sintese!.media);
    const [c] = await sql`SELECT (SELECT sum(custo_usd) FROM fala WHERE sala_id = ${r.sala_id}) f, (SELECT sum(custo_usd) FROM sala_sintese WHERE sala_id = ${r.sala_id}) x`;
    expect(Number(c.x)).toBeGreaterThan(0);
    expect(Number(r.custo_usd)).toBeCloseTo(Number(c.f) + Number(c.x), 12);
    expect(pedidos).toEqual(['fila:ok']);

    const e = await fila.estado();
    expect(e.recentes[0]).toMatchObject({ id: Number(r.id), tipo: 'revisao', ideiaId: a, foco: { chave: 'diferencial', nome: 'Diferencial' }, resumo: SINTESE_FALSA.veredito });
  });

  it('motivo do evento cortado em 600 caracteres', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const longo = 'x'.repeat(1100);
    const { fila } = montar(clienteRodada({ relator: () => ({ ...SINTESE_FALSA, veredito: longo }) }));
    await fila.tick();
    await fila.aguardar();
    const ev = (await eventos(a)).at(-1)!;
    expect(ev.tipo).toBe('revisao');
    expect(ev.motivo).toHaveLength(600);
  });

  it('sem síntese pronta: o evento registra isso e a nota fica nula', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const { fila } = montar(clienteRodada({ relator: () => 'não é json' }));
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const [r] = await revisoes();
    expect(r).toMatchObject({ estado: 'ok', nota_media: null });
    expect(r.resultado.texto).toMatch(/sem síntese/);
    const ev = (await eventos(a)).at(-1)!;
    expect(ev).toMatchObject({ tipo: 'revisao', autor: 'fila' });
    expect(ev.motivo).toMatch(/^Revisão de "Quem paga" \(média 7 no ranking\): .*sem síntese/);
    expect(r.custo_usd).not.toBeNull();
  });

  it('ideia que morre no meio: item ok sem evento, com o texto dizendo isso, e sem pedir ranking', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    let matou = false;
    const cli = clienteRodada({ segurarFala: async () => { if (!matou) { matou = true; await sql`UPDATE ideia SET estado = 'morta' WHERE id = ${a}`; } } });
    const pedidos: string[] = [];
    const { fila } = montar(cli, () => T, { ranking: { pedir: async (o) => { pedidos.push(o); } } });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const [r] = await revisoes();
    expect(r.estado).toBe('ok');
    expect(r.resultado.texto).toMatch(/morta/);
    expect((await eventos(a)).map((e) => e.tipo)).toEqual(['nasceu']);
    expect(pedidos).toEqual([]);
  });

  it('ideia morta antes de começar: item ok sem sala e sem gasto', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    await sql`INSERT INTO fila_analise (chave, titulo, descricao, tipo, ideia_id, foco, criada_em)
      VALUES (${`r${a}-pagador-2026-12-21`}, 'Kit escolar', 'd', 'revisao', ${a}, 'pagador', ${T})`;
    await sql`UPDATE ideia SET estado = 'morta' WHERE id = ${a}`;
    const { fila, cli } = montar();
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const [r] = await revisoes();
    expect(r).toMatchObject({ estado: 'ok', sala_id: null });
    expect(r.resultado.texto).toMatch(/morta/);
    expect(cli.chamadas.falas).toBe(0);
    expect((await eventos(a)).map((e) => e.tipo)).toEqual(['nasceu']);
  });

  it('falha da IA: o item falha com motivo e custo, sem evento e sem nova tentativa', async () => {
    await ligar(5);
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    let agora = T;
    const { fila, cli } = montar(clienteRodada({ falhaFala: () => true }), () => agora);
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const [r] = await revisoes();
    expect(r.estado).toBe('falhou');
    expect(r.motivo).toMatch(/falha da IA/);
    expect(r.custo_usd).not.toBeNull();
    expect((await eventos(a)).map((e) => e.tipo)).toEqual(['nasceu']);
    expect(cli.chamadas.notas + cli.chamadas.curador).toBe(0);
    agora = min(10);
    expect(await fila.tick()).toBe('fila vazia: todas as ideias do ranking já foram revistas hoje');
    expect(await revisoes()).toHaveLength(1);
  });

  it('três revisões que falham seguidas desligam a fila, como as propostas', async () => {
    await ligar(5);
    const ids = [await novaIdeia('A'), await novaIdeia('B'), await novaIdeia('C'), await novaIdeia('D')];
    await rankingPronto(ids.map((id) => ({ id })));
    let agora = T;
    const { fila } = montar(clienteRodada({ falhaFala: () => true }), () => agora);
    for (let i = 0; i < 3; i++) {
      agora = min(10 * i);
      expect(await fila.tick()).toBe('iniciou');
      await fila.aguardar();
    }
    expect((await lerAjustesFila(sql)).ligada).toBe(false);
    agora = min(60);
    expect(await fila.tick()).toMatch(/^desligada sozinha depois de 3 falhas seguidas/);
    expect(await revisoes()).toHaveLength(3);
  });

  it('recuperar: a revisão interrompida volta para a fila e é analisada de novo como revisão, sem somar a sala antiga duas vezes', async () => {
    await ligar();
    const a = await novaIdeia('Kit escolar');
    await rankingPronto([{ id: a }]);
    const [rv] = await sql`INSERT INTO fila_analise (chave, titulo, descricao, tipo, ideia_id, foco, criada_em)
      VALUES (${`r${a}-pagador-2026-12-21`}, 'Kit escolar', 'd', 'revisao', ${a}, 'pagador', ${T}) RETURNING id`;
    const antiga = await repo.criarSala(sql, { titulo: 'Revisão · Kit escolar', rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: [] });
    await repo.gravarFala(sql, { salaId: antiga, autorTipo: 'sistema', salaMembroId: null, texto: 'x', custoUsd: 0.01 });
    await sql`UPDATE fila_analise SET estado = 'analisando', tentativas = 1, sala_id = ${antiga}, iniciada_em = ${min(-60)} WHERE id = ${rv.id}`;
    const { fila } = montar();
    expect(await fila.recuperar()).toBe(1);
    expect(await item(Number(rv.id))).toMatchObject({ estado: 'aguardando', tipo: 'revisao' });
    expect(await fila.tick()).toBe('iniciou');
    await fila.aguardar();
    const r = await item(Number(rv.id));
    expect(r).toMatchObject({ estado: 'ok', tentativas: 2 });
    expect(Number(r.sala_id)).not.toBe(antiga);
    const [c] = await sql`SELECT (SELECT sum(custo_usd) FROM fala WHERE sala_id = ${r.sala_id}) f, (SELECT sum(custo_usd) FROM sala_sintese WHERE sala_id = ${r.sala_id}) x`;
    expect(Number(r.custo_usd)).toBeCloseTo(0.01 + Number(c.f) + Number(c.x ?? 0), 12);
    expect((await eventos(a)).at(-1)!.tipo).toBe('revisao');
  });
});

describe('GET /api/fila com revisão', () => {
  it('campos novos em atual, aguardando e recentes, e reverRanking no topo; chaves de antes intactas', async () => {
    const t = await appDeTeste(sql, { agora: () => T });
    await ligar();
    const a = await novaIdeia('Kit escolar');
    const feita = await enfileirar('Proposta feita');
    await sql`UPDATE fila_analise SET estado = 'ok', iniciada_em = ${min(-30)}, concluida_em = now(), resultado = ${sql.json({ texto: 'ok' })} WHERE id = ${feita}`;
    const [rv] = await sql`INSERT INTO fila_analise (chave, titulo, descricao, tipo, ideia_id, foco, estado, iniciada_em, criada_em)
      VALUES (${`r${a}-teste-2026-12-21`}, 'Kit escolar', 'd', 'revisao', ${a}, 'teste', 'analisando', ${min(-1)}, ${T}) RETURNING id`;
    const espera = await enfileirar('Esperando');

    const c = await (await t.app.request('/api/fila', t.comSessao())).json();
    expect(Object.keys(c).sort()).toEqual(['aguardando', 'atual', 'gastoHojeUsd', 'intervaloMin', 'ligada', 'motivoParada', 'proximaEm', 'recentes', 'reverRanking', 'tetoUsdDia']);
    expect(c.reverRanking).toBe(true);
    expect(c.atual).toEqual({ id: Number(rv.id), titulo: 'Kit escolar', salaId: null, iniciadaEm: min(-1).toISOString(), tipo: 'revisao', ideiaId: a, foco: { chave: 'teste', nome: 'Teste' } });
    expect(c.aguardando.itens).toEqual([{ id: espera, titulo: 'Esperando', tipo: 'nova', ideiaId: null, foco: null }]);
    expect(c.recentes).toEqual([
      { id: feita, titulo: 'Proposta feita', estado: 'ok', salaId: null, notaMedia: null, resumo: 'ok', concluidaEm: expect.any(String), tipo: 'nova', ideiaId: null, foco: null },
    ]);
  });
});

describe('ajustes: rever o ranking', () => {
  const atual = { ligada: true, intervaloMin: 15, tetoUsdDia: 1, motivoParada: '', reverRanking: true };

  it('a caixa só muda quando o dono mexeu nela; formulário antigo (sem o campo escondido) nunca muda', () => {
    expect(prenderFila({ fila_rever_ranking_antes: '1' }, atual).reverRanking).toBe(false);
    expect(prenderFila({ fila_rever_ranking: '1', fila_rever_ranking_antes: '0' }, { ...atual, reverRanking: false }).reverRanking).toBe(true);
    // Igual ao de quando a página foi montada: vale o banco.
    expect(prenderFila({ fila_rever_ranking_antes: '0' }, atual).reverRanking).toBe(true);
    expect(prenderFila({ fila_rever_ranking: '1', fila_rever_ranking_antes: '1' }, { ...atual, reverRanking: false }).reverRanking).toBe(false);
    // Sem o campo escondido: nunca muda, nos dois sentidos.
    expect(prenderFila({}, atual).reverRanking).toBe(true);
    expect(prenderFila({ fila_rever_ranking: '1' }, { ...atual, reverRanking: false }).reverRanking).toBe(false);
  });

  it('a página mostra a caixa e grava; salvar sem mexer não muda o que mudou no banco enquanto a página estava aberta', async () => {
    const t = await appDeTeste(sql);
    const p = await (await t.app.request('/ajustes', t.comSessao())).text();
    expect(p).toContain('Rever as ideias do ranking quando a fila estiver vazia');
    expect(p).toMatch(/name="fila_rever_ranking" type="checkbox" value="1" checked/);
    expect(p).toContain('name="fila_rever_ranking_antes" value="1"');
    const base = { contexto_dono: '', max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2', fila_form: '1', fila_ligada_antes: '0', fila_intervalo_min: '15', fila_teto_usd_dia: '1' };

    // Desmarca a caixa: desliga.
    await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: new URLSearchParams({ ...base, fila_rever_ranking_antes: '1' }) }));
    expect((await lerAjustesFila(sql)).reverRanking).toBe(false);
    expect((await (await t.app.request('/ajustes', t.comSessao())).text())).toContain('name="fila_rever_ranking_antes" value="0"');

    // Página montada com a caixa desligada; outra aba liga; esta salva sem mexer na caixa: continua ligada.
    await rever(true);
    await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: new URLSearchParams({ ...base, fila_rever_ranking_antes: '0' }) }));
    expect((await lerAjustesFila(sql)).reverRanking).toBe(true);

    // Formulário de antes do Plano 10 (sem os campos da caixa): não desliga.
    await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: new URLSearchParams(base) }));
    expect((await lerAjustesFila(sql)).reverRanking).toBe(true);
    // Mexer só na caixa da revisão não liga a fila.
    expect((await lerAjustesFila(sql)).ligada).toBe(false);
  });
});
