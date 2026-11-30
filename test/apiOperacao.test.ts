import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerAjustesRodada } from '../src/db/acervo.js';
import type { Sql } from '../src/db/conexao.js';
import { listarPrecos, validarPreco } from '../src/db/precos.js';
import * as repo from '../src/db/repositorio.js';
import { CHAVES, validarAjustes } from '../src/web/ajustes.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql, { deepseekEmUso: () => 2 }); });
afterAll(() => sql.end());

const pedir = async (url: string, init: RequestInit = {}) => {
  const r = await t.app.request(url, t.comOperador(init));
  return { status: r.status, corpo: await r.json() };
};
const membro = (nome: string): repo.NovoMembro => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto', modelo: 'deepseek-flash', raciocinio: false });

describe('GET /api/diagnostico', () => {
  it('salas rodando e pausadas, falhas e gasto dos últimos 7 dias, DeepSeek em uso e migrações', async () => {
    const nova = (titulo: string) => repo.criarSala(sql, { titulo, rodadas: 1, assuntos: [{ titulo: 'a', texto: 'b' }], membros: [membro('Um'), membro('Dois')] });
    const rodando = await nova('Rodando');
    await repo.mudarEstado(sql, rodando, 'rodando');
    const pausada = await nova('Pausada');
    const s = (await repo.lerSala(sql, pausada))!;
    await repo.gravarFala(sql, { salaId: pausada, autorTipo: 'membro', salaMembroId: s.membros[0].id, texto: 'oi', custoUsd: 0.25, modelo: 'deepseek-flash' });
    const falha = await repo.gravarFala(sql, { salaId: pausada, autorTipo: 'membro', salaMembroId: s.membros[1].id, texto: '', estado: 'falhou', motivo: 'erro na API da DeepSeek' });
    await repo.mudarEstado(sql, pausada, 'pausada', 'erro na API da DeepSeek');
    await sql`INSERT INTO rodada (dia, estado, custo_triagem, custo_curador) VALUES (current_date, 'pronta', 0.01, 0.02)`;

    const { status, corpo } = await pedir('/api/diagnostico');
    expect(status).toBe(200);
    expect(corpo.migracoes).toEqual(['001_inicial.sql', '002_rodada_acervo.sql', '003_monitor.sql', '004_sintese.sql', '005_fila.sql', '006_ranking.sql', '007_revisao.sql', '008_triagem2.sql', '009_radar.sql']);
    expect(corpo.salas.rodando).toEqual([{ id: rodando, titulo: 'Rodando' }]);
    expect(corpo.salas.pausadas).toContainEqual({ id: pausada, titulo: 'Pausada', motivo: 'erro na API da DeepSeek' });
    expect(corpo.falhas7d).toEqual([expect.objectContaining({ falaId: falha.id, salaId: pausada, autor: 'Dois', motivo: 'erro na API da DeepSeek' })]);
    const porModelo = Object.fromEntries(corpo.gasto7d.map((g: { modelo: string; usd: number }) => [g.modelo, g.usd]));
    expect(porModelo['deepseek-flash']).toBeCloseTo(0.25);
    expect(porModelo['rodada (triagem, brainstorm, curador)']).toBeCloseTo(0.03);
    expect(corpo.gasto7d[0].dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(corpo.deepseekEmUso).toBe(2);
    await repo.mudarEstado(sql, rodando, 'encerrada');
  });

  it('exige sessão ou token', async () => {
    expect((await t.app.request('/api/diagnostico')).status).toBe(401);
  });
});

describe('/api/ajustes', () => {
  it('GET traz todos os ajustes com os padrões', async () => {
    const { corpo } = await pedir('/api/ajustes');
    expect(corpo).toEqual({
      max_paralelo: 3, limite_eco: 0.6, rodadas_padrao: 3, tamanho_max_assunto_kb: 200,
      max_itens_rodada: 12, max_ideias_debate: 5, rodadas_diaria: 2, contexto_dono: '',
    });
    expect(Object.keys(corpo).sort()).toEqual([...CHAVES].sort());
  });

  it('PUT parcial grava e devolve tudo; número em texto também vale', async () => {
    const { status, corpo } = await pedir('/api/ajustes', { method: 'PUT', body: JSON.stringify({ max_paralelo: 5, limite_eco: '0.75', contexto_dono: '  Sou dev.  ' }) });
    expect(status).toBe(200);
    expect(corpo).toMatchObject({ max_paralelo: 5, limite_eco: 0.75, contexto_dono: 'Sou dev.', rodadas_diaria: 2 });
    expect((await repo.lerAjustes(sql)).maxParalelo).toBe(5);
    expect((await lerAjustesRodada(sql)).contextoDono).toBe('Sou dev.');
  });

  it('chave desconhecida, fora do intervalo ou JSON ruim: 400 e nada muda', async () => {
    const casos = [
      { max_paralelo: 4, voar: 1 }, { max_paralelo: 0 }, { max_paralelo: 11 }, { max_paralelo: 2.5 }, { limite_eco: 0 },
      { rodadas_diaria: 7 }, { max_itens_rodada: '' }, { contexto_dono: 5 }, { contexto_dono: 'x'.repeat(20_001) }, { toString: 1 },
    ];
    for (const c of casos) {
      const r = await pedir('/api/ajustes', { method: 'PUT', body: JSON.stringify(c) });
      expect(r.status, JSON.stringify(c)).toBe(400);
      expect(typeof r.corpo.erro).toBe('string');
    }
    for (const ruim of ['nada', '[]', 'null']) expect((await pedir('/api/ajustes', { method: 'PUT', body: ruim })).status).toBe(400);
    expect((await repo.lerAjustes(sql)).maxParalelo).toBe(5);
  });

  it('a tela de ajustes continua prendendo no mesmo intervalo', () => {
    expect(validarAjustes({ max_itens_rodada: 40 })).toEqual({ mudancas: [['max_itens_rodada', '40']] });
    expect(validarAjustes({ max_itens_rodada: 41 })).toHaveProperty('erro');
  });
});

describe('byte NUL (o Postgres recusaria com 22021: tem de ser 400, não 500)', () => {
  it('POST /api/salas, PUT /api/ajustes e POST /api/precos respondem 400 com { erro }', async () => {
    const sala = { titulo: 'Ok', assuntos: [{ titulo: 'a', texto: 'b' }], membros: [{ nome: 'Ana', papel: 'p' }, { nome: 'Bia', papel: 'q' }] };
    for (const c of [{ ...sala, titulo: 'x\u0000y' }, { ...sala, assuntos: [{ titulo: 'a', texto: 'b\u0000' }] }, { ...sala, membros: [{ nome: 'A\u0000', papel: 'p' }, { nome: 'Bia', papel: 'q' }] }]) {
      const r = await pedir('/api/salas', { method: 'POST', body: JSON.stringify(c) });
      expect(r.status, JSON.stringify(c)).toBe(400);
      expect(typeof r.corpo.erro).toBe('string');
    }
    const aj = await pedir('/api/ajustes', { method: 'PUT', body: JSON.stringify({ contexto_dono: 'oi\u0000tchau' }) });
    expect(aj.status).toBe(400);
    expect(typeof aj.corpo.erro).toBe('string');
    const pr = await pedir('/api/precos', { method: 'POST', body: JSON.stringify({ modelo: 'm\u0000', entrada: 1, entradaCache: 0, saida: 2 }) });
    expect(pr.status).toBe(400);
    expect(typeof pr.corpo.erro).toBe('string');
  });
});

describe('/api/precos', () => {
  it('POST grava (201) e GET lista, mais recente primeiro', async () => {
    const r = await pedir('/api/precos', { method: 'POST', body: JSON.stringify({ modelo: 'deepseek-flash', entrada: 0.27, entradaCache: 0.07, saida: '1.1' }) });
    expect(r.status).toBe(201);
    expect(r.corpo).toMatchObject({ modelo: 'deepseek-flash', entrada: 0.27, entradaCache: 0.07, saida: 1.1 });
    await pedir('/api/precos', { method: 'POST', body: JSON.stringify({ modelo: 'deepseek-flash', entrada: 0.3, entradaCache: 0.08, saida: 1.2 }) });
    const { corpo } = await pedir('/api/precos');
    expect(corpo.map((p: { entrada: number }) => p.entrada)).toEqual([0.3, 0.27]);
    expect(await repo.precoVigente(sql, 'deepseek-flash')).toEqual({ entrada: 0.3, entradaCache: 0.08, saida: 1.2 });
  });

  it('mesma regra do script: modelo e três números finitos >= 0', async () => {
    const ok = { modelo: 'm', entrada: 1, entradaCache: 0, saida: 2 };
    for (const c of [{ ...ok, modelo: ' ' }, { ...ok, entrada: -1 }, { ...ok, saida: '' }, { ...ok, entradaCache: 'abc' }, { ...ok, saida: null }, { modelo: 'm' }]) {
      const r = await pedir('/api/precos', { method: 'POST', body: JSON.stringify(c) });
      expect(r.status, JSON.stringify(c)).toBe(400);
    }
    expect((await pedir('/api/precos', { method: 'POST', body: 'nada' })).status).toBe(400);
    expect(validarPreco({ modelo: 'm', entrada: '1e400', entradaCache: '0', saida: '0' })).toHaveProperty('erro');
    expect((await listarPrecos(sql)).filter((p) => p.modelo === 'm')).toEqual([]);
  });
});
