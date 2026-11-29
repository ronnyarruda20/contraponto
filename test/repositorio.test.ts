import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const membro = (nome: string): repo.NovoMembro => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto', modelo: 'deepseek-flash', raciocinio: false });

describe('repositório', () => {
  it('cria e lê a sala com membros copiados em ordem e assuntos', async () => {
    const id = await repo.criarSala(sql, { titulo: 'T', rodadas: 2, assuntos: [{ titulo: 'A', texto: 'a' }, { titulo: 'B', texto: 'b' }], membros: [membro('Um'), membro('Dois')] });
    const s = await repo.lerSala(sql, id);
    expect(s).toMatchObject({ titulo: 'T', rodadas: 2, estado: 'pausada' });
    expect(s!.sufixo).toMatch(/^[0-9a-f]{6}$/);
    expect(s!.membros.map((m) => [m.nome, m.ordem])).toEqual([['Um', 0], ['Dois', 1]]);
    expect(s!.assuntos.map((a) => a.titulo)).toEqual(['A', 'B']);
  });

  it('grava falas com uso e custo e lista com o nome do autor', async () => {
    const id = await repo.criarSala(sql, { titulo: 'F', rodadas: 1, assuntos: [{ titulo: 'A', texto: 'a' }], membros: [membro('Um')] });
    const s = (await repo.lerSala(sql, id))!;
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto: 'oi' });
    const f = await repo.gravarFala(sql, { salaId: id, autorTipo: 'membro', salaMembroId: s.membros[0].id, texto: 'olá', rodada: 1, uso: { entrada: 10, entradaCache: 5, saida: 3, raciocinio: 0 }, custoUsd: 0.00012, modelo: 'deepseek-flash' });
    expect(f).toMatchObject({ autorNome: 'Um', estado: 'ok', custoUsd: 0.00012, uso: { entrada: 10, entradaCache: 5, saida: 3, raciocinio: 0 } });
    const falas = await repo.listarFalas(sql, id);
    expect(falas.map((x) => x.autorNome)).toEqual(['Você', 'Um']);
    const [resumo] = (await repo.listarSalas(sql)).filter((r) => r.id === id);
    expect(resumo).toMatchObject({ falas: 2, custoUsd: 0.00012 });
  });

  it('lê e grava textos de ajuste', async () => {
    expect(await repo.lerTexto(sql, 'contexto_dono')).toBe('');
    await repo.gravarTexto(sql, 'contexto_dono', 'sou dev Java sênior');
    expect(await repo.lerTexto(sql, 'contexto_dono')).toBe('sou dev Java sênior');
    expect(await repo.lerTexto(sql, 'nao_existe')).toBe('');
  });

  it('estado, mais uma rodada, recuperação e ajustes', async () => {
    const id = await repo.criarSala(sql, { titulo: 'E', rodadas: 1, assuntos: [{ titulo: 'A', texto: 'a' }], membros: [membro('Um')] });
    await repo.mudarEstado(sql, id, 'rodando');
    expect(await repo.pausarRodando(sql)).toBeGreaterThanOrEqual(1);
    const s = (await repo.lerSala(sql, id))!;
    expect(s.estado).toBe('pausada');
    expect(s.motivoPausa).toMatch(/reiniciou/);
    await repo.maisUmaRodada(sql, id);
    expect((await repo.lerSala(sql, id))!.rodadas).toBe(2);
    expect(await repo.lerAjustes(sql)).toEqual({ maxParalelo: 3, limiteEco: 0.6, rodadasPadrao: 3, tamanhoMaxAssuntoKb: 200 });
  });

  it('preço vigente é o mais recente já em vigor', async () => {
    expect(await repo.precoVigente(sql, 'deepseek-flash')).toBeNull();
    await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '2 days')`;
    await sql`INSERT INTO preco VALUES ('deepseek-flash', 3, 0.3, 4, now() - interval '1 day')`;
    expect(await repo.precoVigente(sql, 'deepseek-flash')).toEqual({ entrada: 3, entradaCache: 0.3, saida: 4 });
  });

  it('encerrada é terminal: mudarEstado não a reabre e devolve false', async () => {
    const id = await repo.criarSala(sql, { titulo: 'F', rodadas: 1, assuntos: [{ titulo: 'A', texto: 'a' }], membros: [membro('Um')] });
    expect(await repo.mudarEstado(sql, id, 'encerrada')).toBe(true);
    expect(await repo.mudarEstado(sql, id, 'pausada', 'x')).toBe(false);
    expect(await repo.mudarEstado(sql, id, 'rodando')).toBe(false);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
  });
});
