import { describe, expect, it } from 'vitest';
import { criarCliente, ErroDeepSeek, lerUso, type Pedido } from '../src/deepseek/cliente.js';

type Roteiro = (corpo: any, n: number) => Response | Promise<Response>;

function falso(roteiro: Roteiro) {
  const pedidos: any[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    const corpo = JSON.parse(String(init.body));
    pedidos.push(corpo);
    return roteiro(corpo, pedidos.length);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, pedidos };
}

const ok = (texto: string, fim = 'stop', usage: object = { prompt_tokens: 100, prompt_cache_hit_tokens: 40, completion_tokens: 20 }) =>
  new Response(JSON.stringify({ choices: [{ message: { content: texto }, finish_reason: fim }], usage }), { status: 200 });

const pedido: Pedido = { modelo: 'deepseek-flash', mensagens: [{ role: 'user', content: 'oi' }], raciocinio: false, temperatura: 0.7, maxTokens: 400 };

describe('cliente DeepSeek', () => {
  it('manda o raciocínio desligado explicitamente e devolve texto e uso', async () => {
    const f = falso(() => ok('olá'));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    const r = await c.chamar(pedido);
    expect(r).toEqual({ texto: 'olá', cortada: false, uso: { entrada: 60, entradaCache: 40, saida: 20, raciocinio: 0 } });
    expect(f.pedidos[0]).toMatchObject({ model: 'deepseek-flash', max_tokens: 400, temperature: 0.7, thinking: { type: 'disabled' } });
  });

  it('com raciocínio ligado não manda temperatura', async () => {
    const f = falso(() => ok('ok'));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    await c.chamar({ ...pedido, raciocinio: true });
    expect(f.pedidos[0].thinking).toEqual({ type: 'enabled' });
    expect(f.pedidos[0].temperature).toBeUndefined();
  });

  it('tenta de novo em 429 e 5xx, até 3 vezes', async () => {
    const f = falso((_c, n) => (n < 3 ? new Response('ocupado', { status: n === 1 ? 429 : 500 }) : ok('enfim')));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    expect((await c.chamar(pedido)).texto).toBe('enfim');
    expect(f.pedidos).toHaveLength(3);
  });

  it('desiste depois de 3 tentativas', async () => {
    const f = falso(() => new Response('x', { status: 503 }));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    await expect(c.chamar(pedido)).rejects.toMatchObject({ motivo: 'limite' });
    expect(f.pedidos).toHaveLength(3);
  });

  it('402 e 401 não repetem', async () => {
    for (const [status, motivo] of [[402, 'sem_saldo'], [401, 'chave_invalida']] as const) {
      const f = falso(() => new Response('x', { status }));
      const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
      const e = await c.chamar(pedido).catch((x) => x);
      expect(e).toBeInstanceOf(ErroDeepSeek);
      expect(e.motivo).toBe(motivo);
      expect(f.pedidos).toHaveLength(1);
    }
  });

  it('corte: uma nova tentativa com o dobro de max_tokens, somando o uso', async () => {
    const f = falso((_c, n) => (n === 1 ? ok('metade', 'length') : ok('inteira')));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    const r = await c.chamar(pedido);
    expect(r.texto).toBe('inteira');
    expect(r.cortada).toBe(false);
    expect(f.pedidos[1].max_tokens).toBe(800);
    expect(r.uso.saida).toBe(40);
  });

  it('corta de novo: devolve o parcial marcado como cortado', async () => {
    const f = falso(() => ok('parcial', 'length'));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    const r = await c.chamar(pedido);
    expect(r).toMatchObject({ texto: 'parcial', cortada: true });
    expect(f.pedidos).toHaveLength(2);
  });

  it('vazia duas vezes vira erro "vazia"', async () => {
    const f = falso(() => ok('   '));
    const c = criarCliente({ chave: 'k', limite: () => 3, fetch: f.fetch, esperaBase: 0 });
    await expect(c.chamar(pedido)).rejects.toMatchObject({ motivo: 'vazia' });
  });

  it('respeita o limite de chamadas abertas', async () => {
    let abertas = 0;
    let maximo = 0;
    const fetch = (async () => {
      abertas++;
      maximo = Math.max(maximo, abertas);
      await new Promise((ok) => setTimeout(ok, 15));
      abertas--;
      return ok('x');
    }) as unknown as typeof globalThis.fetch;
    const c = criarCliente({ chave: 'k', limite: () => 2, fetch, esperaBase: 0 });
    await Promise.all(Array.from({ length: 6 }, () => c.chamar(pedido)));
    expect(maximo).toBe(2);
  });

  it('lerUso aceita campos ausentes', () => {
    expect(lerUso(undefined)).toEqual({ entrada: 0, entradaCache: 0, saida: 0, raciocinio: 0 });
    expect(lerUso({ prompt_tokens: 10, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 3 } }))
      .toEqual({ entrada: 10, entradaCache: 0, saida: 5, raciocinio: 3 });
  });
});
