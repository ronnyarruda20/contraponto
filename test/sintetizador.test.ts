// Síntese no executor (banco de teste, DeepSeek falsa): gatilhos, custo, falhas e uma por vez.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { lerEstadoSintese } from '../src/db/sintese.js';
import { ErroDeepSeek, type Pedido, type Resposta } from '../src/deepseek/cliente.js';
import { criarExecutor, type Evento } from '../src/sala/executor.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => {
  sql = await bancoDeTeste();
  await sql`INSERT INTO preco VALUES ('deepseek-flash', 1, 0.1, 2, now() - interval '1 day'), ('deepseek-v4-pro', 2, 0.2, 4, now() - interval '1 day')`;
});
afterAll(() => sql.end());

const uso = { entrada: 10, entradaCache: 0, saida: 5, raciocinio: 0 };
const PICO = () => new Date(Date.UTC(2026, 10, 30, 2, 0));
const FORA = () => new Date(Date.UTC(2026, 10, 30, 5, 0));
const SINTESE = { acordos: ['preço importa'], divergencias: ['canal'], veredito: 'Testar com cinco clientes.' };
const json = (d: unknown): Resposta => ({ texto: typeof d === 'string' ? d : JSON.stringify(d), uso, cortada: false });

type Resp = Resposta | Error;
function clienteSintese(op: { relator?: () => Resp; nota?: (membro: string) => Resp; travarRelator?: Promise<void> } = {}) {
  const pedidos: Pedido[] = [];
  let falas = 0;
  return {
    pedidos,
    relator: () => pedidos.filter((p) => p.mensagens[0].content.startsWith('Você é o relator')),
    notas: () => pedidos.filter((p) => p.json && !p.mensagens[0].content.startsWith('Você é o relator')),
    async chamar(p: Pedido): Promise<Resposta> {
      pedidos.push(p);
      const sys = p.mensagens[0].content;
      let r: Resp;
      if (sys.startsWith('Você é o relator')) {
        await op.travarRelator;
        r = op.relator ? op.relator() : json(SINTESE);
      } else if (p.json) {
        r = op.nota ? op.nota(sys.match(/^Você é ([^,]+),/)![1]) : json({ nota: 7, motivo: 'vale testar' });
      } else {
        falas++;
        // Frases sem palavra em comum: o anti-eco não dispara.
        r = { texto: `fala ${falas} ${'k'.repeat(falas * 4)}`, uso, cortada: false };
      }
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

const membro = (nome: string, modelo = 'deepseek-flash'): repo.NovoMembro => ({ nome, papel: `papel de ${nome}`, personalidadeTexto: null, temperatura: 0.4, comprimento: 'curto', modelo, raciocinio: false });
const novaSala = (membros = [membro('Um'), membro('Dois', 'deepseek-v4-pro')], rodadas = 1) =>
  repo.criarSala(sql, { titulo: 'S', rodadas, assuntos: [{ titulo: 'Oferta', texto: 'Vale cobrar R$ 50?' }], membros });

describe('síntese automática', () => {
  it('no fim das rodadas: relator com o modelo forte, nota com o modelo de cada membro, custo com o fator, evento e fora do fio', async () => {
    const id = await novaSala();
    const cli = clienteSintese();
    const ex = criarExecutor({ sql, cliente: cli, agora: PICO, modeloRelator: 'deepseek-v4-pro' });
    const eventos: Evento[] = [];
    ex.ouvir(id, (e) => eventos.push(e));
    await ex.iniciar(id);
    await ex.ocioso(id);

    expect(cli.relator()).toHaveLength(1);
    expect(cli.relator()[0]).toMatchObject({ modelo: 'deepseek-v4-pro', raciocinio: false, json: true });
    expect(cli.notas().map((p) => [p.modelo, p.temperatura, p.raciocinio])).toEqual([['deepseek-flash', 0.4, false], ['deepseek-v4-pro', 0.4, false]]);
    const e = await lerEstadoSintese(sql, id);
    expect(e.andamento).toBeNull();
    expect(e.sintese!.conteudo).toEqual(SINTESE);
    expect(e.sintese!.notas.map((n) => `${n.nome}:${n.nota}`)).toEqual(['Um:7', 'Dois:7']);
    expect(e.sintese).toMatchObject({ media: 7, isolados: [], modelo: 'deepseek-v4-pro' });
    // relator (pro) 40 + nota do Um (flash) 20 + nota do Dois (pro) 40, em milionésimos de dólar, no pico
    expect(e.sintese!.custoUsd).toBeCloseTo(100 / 1e6, 12);
    const falas = await repo.listarFalas(sql, id);
    expect(falas).toHaveLength(2);
    expect(e.sintese!.ateFalaId).toBe(falas[1].id);
    expect((await repo.lerSala(sql, id))!).toMatchObject({ estado: 'pausada', motivoPausa: 'rodadas concluídas' });
    const sinteses = eventos.filter((x) => x.tipo === 'sintese');
    expect(sinteses[0]).toMatchObject({ tipo: 'sintese', andamento: 'gerando', sintese: null });
    expect(sinteses.at(-1)).toMatchObject({ tipo: 'sintese', andamento: null, sintese: { media: 7 } });
  });

  it('fora do pico a síntese custa a metade', async () => {
    const id = await novaSala();
    const ex = criarExecutor({ sql, cliente: clienteSintese(), agora: FORA, modeloRelator: 'deepseek-v4-pro' });
    await ex.iniciar(id);
    await ex.ocioso(id);
    expect((await lerEstadoSintese(sql, id)).sintese!.custoUsd).toBeCloseTo(50 / 1e6, 12);
  });

  it('não refaz sozinha: começar de novo a sala concluída ou encerrar a já sintetizada não gera outra', async () => {
    const id = await novaSala();
    const cli = clienteSintese();
    const ex = criarExecutor({ sql, cliente: cli, modeloRelator: 'deepseek-v4-pro' });
    await ex.iniciar(id);
    await ex.ocioso(id);
    await ex.iniciar(id);
    await ex.ocioso(id);
    await ex.mensagemDoDono(id, 'obrigado'); // mensagem do dono não deixa a síntese para trás
    await ex.encerrar(id);
    await ex.ocioso(id);
    expect(cli.relator()).toHaveLength(1);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
  });

  it('ao encerrar, gera quando falta síntese ou há fala de membro depois dela', async () => {
    const cli = clienteSintese();
    const ex = criarExecutor({ sql, cliente: cli, modeloRelator: 'deepseek-v4-pro' });
    const semSintese = await novaSala();
    const s = (await repo.lerSala(sql, semSintese))!;
    await repo.gravarFala(sql, { salaId: semSintese, autorTipo: 'membro', salaMembroId: s.membros[0].id, texto: 'uma fala', estado: 'ok' });
    await ex.encerrar(semSintese);
    await ex.ocioso(semSintese);
    expect((await lerEstadoSintese(sql, semSintese)).sintese).not.toBeNull();

    const atrasada = await novaSala();
    await ex.iniciar(atrasada);
    await ex.ocioso(atrasada);
    const m = (await repo.lerSala(sql, atrasada))!.membros[0].id;
    const nova = await repo.gravarFala(sql, { salaId: atrasada, autorTipo: 'membro', salaMembroId: m, texto: 'fala atrasada', estado: 'cortada' });
    await ex.encerrar(atrasada);
    await ex.ocioso(atrasada);
    expect((await lerEstadoSintese(sql, atrasada)).sintese!.ateFalaId).toBe(nova.id);
    expect(cli.relator()).toHaveLength(3);

    const vazia = await novaSala();
    await ex.encerrar(vazia); // sem conversa: nada a sintetizar
    await ex.ocioso(vazia);
    expect(await lerEstadoSintese(sql, vazia)).toEqual({ sintese: null, andamento: null, motivo: null });
    expect(cli.relator()).toHaveLength(3);
  });
});

describe('falhas', () => {
  it('relator com JSON inválido duas vezes: falhou com o motivo, notas e custo gravados, a sala não muda', async () => {
    const id = await novaSala();
    const cli = clienteSintese({ relator: () => json('não é json') });
    const ex = criarExecutor({ sql, cliente: cli, agora: PICO, modeloRelator: 'deepseek-v4-pro' });
    await ex.iniciar(id);
    await ex.ocioso(id);
    expect(cli.relator()).toHaveLength(2);
    expect(await lerEstadoSintese(sql, id)).toEqual({ sintese: null, andamento: 'falhou', motivo: 'o relator devolveu uma resposta inválida' });
    const [linha] = await sql`SELECT notas, custo_usd, tokens_entrada FROM sala_sintese WHERE sala_id = ${id}`;
    expect(linha.notas).toHaveLength(2);
    expect(linha.tokens_entrada).toBe(40); // 2 do relator + 2 notas
    expect(Number(linha.custo_usd)).toBeCloseTo(140 / 1e6, 12);
    expect((await repo.lerSala(sql, id))!).toMatchObject({ estado: 'pausada', motivoPausa: 'rodadas concluídas' });
  });

  it('erro da DeepSeek no relator: falhou com o mesmo texto das falas', async () => {
    const id = await novaSala();
    const ex = criarExecutor({ sql, cliente: clienteSintese({ relator: () => new ErroDeepSeek('sem_saldo', '402', false) }), modeloRelator: 'deepseek-v4-pro' });
    await ex.iniciar(id);
    await ex.ocioso(id);
    expect(await lerEstadoSintese(sql, id)).toMatchObject({ sintese: null, andamento: 'falhou', motivo: 'sem saldo na DeepSeek' });
  });

  it('nota inválida ou com erro vira nula com o motivo; o resto do placar segue', async () => {
    const id = await novaSala([membro('Um'), membro('Dois'), membro('Três')]);
    const nota = (m: string): Resp => (m === 'Dois' ? json({ nota: 11, motivo: 'demais' }) : m === 'Três' ? new ErroDeepSeek('rede', 'caiu', true) : json({ nota: 6, motivo: 'dá para testar' }));
    const ex = criarExecutor({ sql, cliente: clienteSintese({ nota }), modeloRelator: 'deepseek-v4-pro' });
    await ex.iniciar(id);
    await ex.ocioso(id);
    const s = (await lerEstadoSintese(sql, id)).sintese!;
    expect(s.notas.map(({ nome, nota, motivo }) => ({ nome, nota, motivo }))).toEqual([
      { nome: 'Um', nota: 6, motivo: 'dá para testar' },
      { nome: 'Dois', nota: null, motivo: 'resposta inválida' },
      { nome: 'Três', nota: null, motivo: 'sem conexão com a DeepSeek' },
    ]);
    expect(s).toMatchObject({ media: 6, isolados: [] });
  });
});

describe('pedido manual', () => {
  it('sem conversa não chama ninguém; com uma gerando, em_andamento; sala encerrada aceita uma nova', async () => {
    let soltar!: () => void;
    const travar = new Promise<void>((ok) => { soltar = ok; });
    const cli = clienteSintese({ travarRelator: travar });
    const ex = criarExecutor({ sql, cliente: cli, modeloRelator: 'deepseek-v4-pro' });

    const muda = await novaSala();
    await ex.mensagemDoDono(muda, 'só eu falei');
    expect(await ex.sintetizar(muda)).toBe('sem_conversa');
    expect(cli.pedidos).toHaveLength(0);

    const id = await novaSala();
    const m = (await repo.lerSala(sql, id))!.membros[0].id;
    await repo.gravarFala(sql, { salaId: id, autorTipo: 'membro', salaMembroId: m, texto: 'uma fala', estado: 'ok' });
    expect(await ex.sintetizar(id)).toBe('comecou');
    expect(await ex.sintetizar(id)).toBe('em_andamento');
    expect((await lerEstadoSintese(sql, id)).andamento).toBe('gerando');
    soltar();
    await ex.ocioso(id);
    expect((await lerEstadoSintese(sql, id)).andamento).toBeNull();

    await ex.encerrar(id);
    expect(await ex.sintetizar(id)).toBe('comecou');
    await ex.ocioso(id);
    expect(cli.relator()).toHaveLength(2);
    expect((await repo.lerSala(sql, id))!.estado).toBe('encerrada');
  });
});
