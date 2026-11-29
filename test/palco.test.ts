import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo de navegador, sem tipos
import { DISPOSICOES, PISO } from '../public/palco/disposicoes.js';
// @ts-expect-error módulo de navegador, sem tipos
import { calor, citados, palavras, pesoDaFala } from '../public/palco/texto.js';

type Orbe = { x: number; y: number; d: number };
type Resultado = { assentos: Orbe[]; falante: Orbe | null; guias: string[] };
type Disposicao = (n: number, l: number, a: number, o?: { grupos?: number[] }) => Resultado;

const TAMANHOS = [2, 3, 5, 8, 9, 20, 21, 50];
const CAIXAS: Record<string, [number, number]> = { larga: [1100, 440], baixa: [1180, 240], estreita: [360, 300] };

describe.each(Object.entries(DISPOSICOES as Record<string, Disposicao>))('disposição %s', (_nome, disposicao) => {
  for (const n of TAMANHOS) for (const [caixa, [l, a]] of Object.entries(CAIXAS)) {
    it(`${n} vozes, caixa ${caixa}: um assento por voz, sem sobrepor, dentro da caixa`, () => {
      const r = disposicao(n, l, a, { grupos: Array.from({ length: n }, (_, i) => i % 3) });
      expect(r.assentos).toHaveLength(n);
      const todos = r.falante ? [...r.assentos, r.falante] : r.assentos;
      for (const o of todos) {
        expect(o.d).toBeGreaterThan(0);
        expect(o.x - o.d / 2).toBeGreaterThanOrEqual(0);
        expect(o.x + o.d / 2).toBeLessThanOrEqual(l);
        expect(o.y - o.d / 2).toBeGreaterThanOrEqual(0);
        expect(o.y + o.d / 2).toBeLessThanOrEqual(a);
      }
      for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) {
        const dist = Math.hypot(todos[i].x - todos[j].x, todos[i].y - todos[j].y);
        expect(dist).toBeGreaterThanOrEqual((todos[i].d + todos[j].d) / 2);
      }
      if (caixa === 'larga') for (const o of r.assentos) expect(o.d).toBeGreaterThanOrEqual(PISO);
    });
  }
});

describe('disposições: regras próprias', () => {
  const d = DISPOSICOES as Record<string, Disposicao>;
  it('anfiteatro: uma fileira até 8, duas até 20, três acima', () => {
    const fileiras = (n: number) => d.anfiteatro(n, 1100, 440).guias.length;
    expect([fileiras(8), fileiras(9), fileiras(20), fileiras(21), fileiras(50)]).toEqual([1, 2, 2, 3, 3]);
  });
  it('só o anfiteatro tira o falante do assento', () => {
    expect(d.anfiteatro(5, 1100, 440).falante).not.toBeNull();
    expect(d.constelacao(5, 1100, 440).falante).toBeNull();
    expect(d.mesa(5, 1100, 440).falante).toBeNull();
  });
  it('constelação sem grupos e com cada voz num grupo próprio continua válida', () => {
    expect(d.constelacao(50, 1100, 440).assentos).toHaveLength(50);
    expect(d.constelacao(50, 1100, 440, { grupos: Array.from({ length: 50 }, (_, i) => i) }).assentos).toHaveLength(50);
  });
  it('é determinística', () => {
    expect(d.constelacao(21, 1100, 440, { grupos: Array(21).fill(0) })).toEqual(d.constelacao(21, 1100, 440, { grupos: Array(21).fill(0) }));
  });
});

const M = [{ id: 1, nome: 'Cética' }, { id: 2, nome: 'Pragmático' }, { id: 3, nome: 'Ana' }, { id: 4, nome: 'Ana Paula' }];

describe('citados', () => {
  it('acha o nome no meio da frase e com pontuação colada', () => {
    expect(citados('Concordo com a Cética, mas…', M, 2)).toEqual([{ id: 1, inicio: 15, fim: 21 }]);
  });
  it('não diferencia maiúsculas e ignora o próprio autor', () => {
    expect(citados('eu, pragmático, digo: cética tem razão', M, 2).map((c: { id: number }) => c.id)).toEqual([1]);
  });
  it('nome que é prefixo de outro: vale o mais longo', () => {
    expect(citados('A Ana Paula discorda da Ana.', M, 1).map((c: { id: number }) => c.id)).toEqual([4, 3]);
  });
  it('não casa pedaço de palavra', () => {
    expect(citados('Banana e céticas', M, 2)).toEqual([]);
  });
  it('texto vazio, sem nome, e nome com caractere de regex', () => {
    expect(citados('', M, 1)).toEqual([]);
    expect(citados('nada aqui', M, 1)).toEqual([]);
    expect(citados('fala, C++ (dev)!', [{ id: 9, nome: 'C++ (dev)' }], 1)).toEqual([{ id: 9, inicio: 6, fim: 15 }]);
  });
});

describe('texto', () => {
  it('calor: cheio para quem acabou de falar, piso de 0,34', () => {
    expect(calor(0)).toBe(1);
    expect(calor(3)).toBeCloseTo(0.7);
    expect(calor(50)).toBe(0.34);
  });
  it('pesoDaFala: piso de 40 e cresce com o texto', () => {
    expect(pesoDaFala({ texto: 'oi' })).toBe(40);
    expect(pesoDaFala({ texto: 'x'.repeat(300) })).toBe(300);
    expect(pesoDaFala({})).toBe(40);
  });
  it('palavras: remonta o texto e marca os espaços', () => {
    const p = palavras('Oi,  tudo\nbem?') as { texto: string; inicio: number; fim: number; espaco: boolean }[];
    expect(p.map((x) => x.texto).join('')).toBe('Oi,  tudo\nbem?');
    expect(p.filter((x) => !x.espaco).map((x) => x.texto)).toEqual(['Oi,', 'tudo', 'bem?']);
    expect(p[2]).toMatchObject({ texto: 'tudo', inicio: 5, fim: 9, espaco: false });
    expect(palavras('')).toEqual([]);
  });
});
