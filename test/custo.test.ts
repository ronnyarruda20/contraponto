import { describe, expect, it } from 'vitest';
import { custoUsd } from '../src/deepseek/custo.js';

describe('custoUsd', () => {
  it('multiplica tokens pelo preço por milhão', () => {
    const uso = { entrada: 1_000_000, entradaCache: 500_000, saida: 200_000, raciocinio: 50_000 };
    expect(custoUsd(uso, { entrada: 0.3, entradaCache: 0.03, saida: 1.2 })).toBeCloseTo(0.3 + 0.015 + 0.24, 10);
  });
  it('sem preço cadastrado devolve null', () => {
    expect(custoUsd({ entrada: 1, entradaCache: 0, saida: 1, raciocinio: 0 }, null)).toBeNull();
  });
});
