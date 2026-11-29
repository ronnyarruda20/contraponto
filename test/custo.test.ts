import { describe, expect, it } from 'vitest';
import { custoUsd, fatorHorario } from '../src/deepseek/custo.js';

describe('custoUsd', () => {
  it('multiplica tokens pelo preço por milhão', () => {
    const uso = { entrada: 1_000_000, entradaCache: 500_000, saida: 200_000, raciocinio: 50_000 };
    expect(custoUsd(uso, { entrada: 0.3, entradaCache: 0.03, saida: 1.2 })).toBeCloseTo(0.3 + 0.015 + 0.24, 10);
  });
  it('sem preço cadastrado devolve null', () => {
    expect(custoUsd({ entrada: 1, entradaCache: 0, saida: 1, raciocinio: 0 }, null)).toBeNull();
  });
  it('fator 0.5 dá metade do custo cheio', () => {
    const uso = { entrada: 1_000_000, entradaCache: 500_000, saida: 200_000, raciocinio: 0 };
    const preco = { entrada: 0.3, entradaCache: 0.03, saida: 1.2 };
    expect(custoUsd(uso, preco, 0.5)).toBeCloseTo(custoUsd(uso, preco)! / 2, 12);
    expect(custoUsd(uso, null, 0.5)).toBeNull();
  });
});

describe('fatorHorario', () => {
  // 2026-11-30 é segunda-feira (UTC); 12-04 sexta; 12-05 sábado; 12-06 domingo.
  const f = (mes: number, dia: number, h: number, m = 0) => fatorHorario(new Date(Date.UTC(2026, mes, dia, h, m)));
  it('pico em dia útil: 01-04 e 06-10 UTC (fim excluído)', () => {
    expect(f(10, 30, 2)).toBe(1);
    expect(f(10, 30, 6)).toBe(1);
    expect(f(11, 4, 9, 59)).toBe(1);
  });
  it('fora de pico: horas vagas, limites finais e fim de semana', () => {
    expect(f(10, 30, 5)).toBe(0.5);
    expect(f(10, 30, 10)).toBe(0.5);
    expect(f(10, 30, 0, 59)).toBe(0.5);
    expect(f(11, 5, 2)).toBe(0.5);
    expect(f(11, 6, 7)).toBe(0.5);
  });
});
