import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { lerDiagnostico } from '../src/db/diagnostico.js';
import * as repo from '../src/db/repositorio.js';
import {
  comecarSintese, custoSinteses, falharGerando, fecharSintese, lerEstadoSintese, sinteseDesatualizada, type FechoSintese,
} from '../src/db/sintese.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

const uso = { entrada: 100, entradaCache: 0, saida: 50, raciocinio: 0 };
const membro = (nome: string): repo.NovoMembro => ({ nome, papel: 'p', personalidadeTexto: null, temperatura: 0.7, comprimento: 'curto', modelo: 'deepseek-flash', raciocinio: false });
const novaSala = () => repo.criarSala(sql, { titulo: 'S', rodadas: 1, assuntos: [{ titulo: 'A', texto: 'a' }], membros: [membro('Um'), membro('Dois')] });
const conteudo = { acordos: ['preço importa'], divergencias: ['canal'], veredito: 'Testar com 5 clientes.' };
const pronta = (ateFalaId: number | null, custoUsd: number | null = 0.002): FechoSintese => ({
  estado: 'pronta', motivo: null, ateFalaId, conteudo, modelo: 'deepseek-v4-pro', uso, custoUsd,
  notas: [{ salaMembroId: 1, nome: 'Um', nota: 2, motivo: 'caro' }, { salaMembroId: 2, nome: 'Dois', nota: 8, motivo: 'vende' }, { salaMembroId: 3, nome: 'Três', nota: 9, motivo: 'ótimo' }],
});

describe('sala_sintese', () => {
  it('uma gerando por sala; a mostrada é a mais recente pronta; andamento e motivo vêm da última de todas', async () => {
    const id = await novaSala();
    expect(await lerEstadoSintese(sql, id)).toEqual({ sintese: null, andamento: null, motivo: null });
    const s1 = (await comecarSintese(sql, id))!;
    expect(s1).toBeGreaterThan(0);
    expect(await comecarSintese(sql, id)).toBeNull();
    expect(await lerEstadoSintese(sql, id)).toEqual({ sintese: null, andamento: 'gerando', motivo: null });

    await fecharSintese(sql, s1, pronta(42));
    const e = await lerEstadoSintese(sql, id);
    expect(e.andamento).toBeNull();
    expect(e.sintese).toMatchObject({ conteudo, media: 6.3, isolados: [1], modelo: 'deepseek-v4-pro', custoUsd: 0.002, ateFalaId: 42 });
    expect(e.sintese!.notas.map((n) => n.nome)).toEqual(['Um', 'Dois', 'Três']);
    expect(e.sintese!.criadaEm).toBeInstanceOf(Date);

    const s2 = (await comecarSintese(sql, id))!;
    expect((await lerEstadoSintese(sql, id)).andamento).toBe('gerando');
    await fecharSintese(sql, s2, { ...pronta(50, 0.001), estado: 'falhou', motivo: 'sem saldo na DeepSeek', conteudo: null });
    const depois = await lerEstadoSintese(sql, id);
    expect(depois).toMatchObject({ andamento: 'falhou', motivo: 'sem saldo na DeepSeek' });
    expect(depois.sintese!.ateFalaId).toBe(42); // a falha não apaga a pronta anterior
    expect(await custoSinteses(sql, id)).toBeCloseTo(0.003, 12);
    // outra sala não é afetada pelo índice de "uma gerando"
    expect(await comecarSintese(sql, await novaSala())).not.toBeNull();
  });

  it('desatualizada: sem pronta, ou com fala de membro ok/cortada depois dela (dono e falhou não contam)', async () => {
    const id = await novaSala();
    const s = (await repo.lerSala(sql, id))!;
    const fala = (estado: 'ok' | 'cortada' | 'falhou', autorTipo: 'membro' | 'dono' = 'membro') =>
      repo.gravarFala(sql, { salaId: id, autorTipo, salaMembroId: autorTipo === 'membro' ? s.membros[0].id : null, texto: 'x', estado });
    expect(await sinteseDesatualizada(sql, id)).toBe(true);
    const f1 = await fala('ok');
    const sid = (await comecarSintese(sql, id))!;
    await fecharSintese(sql, sid, pronta(f1.id));
    expect(await sinteseDesatualizada(sql, id)).toBe(false);
    await fala('ok', 'dono');
    await fala('falhou');
    expect(await sinteseDesatualizada(sql, id)).toBe(false);
    await fala('cortada');
    expect(await sinteseDesatualizada(sql, id)).toBe(true);
  });

  it('na subida, gerando vira falhou com "o app reiniciou"', async () => {
    const id = await novaSala();
    await comecarSintese(sql, id);
    expect(await falharGerando(sql)).toBeGreaterThanOrEqual(1);
    expect(await lerEstadoSintese(sql, id)).toEqual({ sintese: null, andamento: 'falhou', motivo: 'o app reiniciou' });
    expect(await falharGerando(sql)).toBe(0);
    expect(await comecarSintese(sql, id)).not.toBeNull();
  });
});

describe('custo da síntese no gasto', () => {
  it('lista de salas soma falas e sínteses e marca a que tem síntese pronta', async () => {
    const comTudo = await novaSala();
    const s = (await repo.lerSala(sql, comTudo))!;
    await repo.gravarFala(sql, { salaId: comTudo, autorTipo: 'membro', salaMembroId: s.membros[0].id, texto: 'oi', custoUsd: 0.01, modelo: 'deepseek-flash' });
    await fecharSintese(sql, (await comecarSintese(sql, comTudo))!, pronta(null, 0.002));
    const soSintese = await novaSala();
    await fecharSintese(sql, (await comecarSintese(sql, soSintese))!, { ...pronta(null, 0.004), estado: 'falhou', motivo: 'x', conteudo: null });
    const nada = await novaSala();
    const lista = await repo.listarSalas(sql);
    const de = (id: number) => lista.find((l) => l.id === id)!;
    expect(de(comTudo).custoUsd).toBeCloseTo(0.012, 12);
    expect(de(comTudo).comSintese).toBe(true);
    expect(de(soSintese)).toMatchObject({ custoUsd: 0.004, comSintese: false, falas: 0 });
    expect(de(nada)).toMatchObject({ custoUsd: null, comSintese: false });
  });

  it('diagnóstico: as sínteses entram no gasto por dia numa linha própria', async () => {
    const id = await novaSala();
    await fecharSintese(sql, (await comecarSintese(sql, id))!, pronta(null, 0.5));
    const d = await lerDiagnostico(sql, 0);
    const linha = d.gasto7d.find((g) => g.modelo === 'síntese (relator e placar)')!;
    expect(linha.dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(linha.usd).toBeGreaterThanOrEqual(0.5);
  });
});
