import { describe, expect, it } from 'vitest';
import type { Pedido } from '../src/deepseek/cliente.js';
import { chamarJSON, ErroJSON, extrairJSON } from '../src/deepseek/json.js';

const pedido: Pedido = { modelo: 'm', mensagens: [{ role: 'user', content: 'x' }], raciocinio: false, maxTokens: 100 };
const uso = { entrada: 10, entradaCache: 0, saida: 5, raciocinio: 0 };

function cliente(textos: string[]) {
  const pedidos: Pedido[] = [];
  return { pedidos, chamar: async (p: Pedido) => { pedidos.push(p); return { texto: textos[pedidos.length - 1], uso, cortada: false }; } };
}

describe('JSON', () => {
  it('extrai o objeto de dentro de cercas e texto em volta', () => {
    expect(extrairJSON('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extrairJSON('Aqui está: {"a":{"b":2}} pronto')).toBe('{"a":{"b":2}}');
  });

  it('pede JSON ao cliente e devolve o valor lido', async () => {
    const c = cliente(['{"n":3}']);
    const r = await chamarJSON(c, pedido, (d) => (d as { n: number }).n);
    expect(r).toEqual({ valor: 3, uso });
    expect(c.pedidos[0].json).toBe(true);
  });

  it('tenta de novo quando a leitura falha e soma o uso', async () => {
    const c = cliente(['não é json', '{"n":4}']);
    const r = await chamarJSON(c, pedido, (d) => {
      if (typeof (d as any).n !== 'number') throw new Error('sem n');
      return (d as any).n;
    });
    expect(r.valor).toBe(4);
    expect(r.uso.entrada).toBe(20);
  });

  it('desiste depois das tentativas, levando o uso gasto no erro', async () => {
    const c = cliente(['x', 'y']);
    const e = await chamarJSON(c, pedido, (d) => d).catch((x) => x);
    expect(e).toBeInstanceOf(ErroJSON);
    expect(e.uso.entrada).toBe(20);
  });
});
