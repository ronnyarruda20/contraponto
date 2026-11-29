import { describe, expect, it } from 'vitest';
import { emEco, jaccard, palavras } from '../src/motor/eco.js';

describe('anti-eco', () => {
  it('normaliza acento e caixa e ignora palavras curtas', () => {
    expect([...palavras('Ação é BOA, ação!')]).toEqual(['acao', 'boa']);
  });
  it('jaccard de conjuntos iguais é 1 e de disjuntos é 0', () => {
    expect(jaccard(new Set(['a1', 'b2']), new Set(['a1', 'b2']))).toBe(1);
    expect(jaccard(new Set(['aaa']), new Set(['bbb']))).toBe(0);
  });
  it('acusa repetição acima do limite e deixa passar fala nova', () => {
    const antes = ['o desconto precisa aparecer no primeiro boleto do cliente'];
    expect(emEco('o desconto precisa aparecer no primeiro boleto do cliente sempre', antes, 0.6)).toBe(true);
    expect(emEco('quem pediu plano anual? testem com cinco clientes antes', antes, 0.6)).toBe(false);
  });
});
