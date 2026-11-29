// test/revisao.test.ts — a escolha da próxima revisão (função pura).
import { describe, expect, it } from 'vitest';
import { escolherRevisao, type IdeiaRanqueada } from '../src/fila/revisao.js';

// 12:00 UTC = 09:00 em São Paulo, dia 21.
const HOJE = new Date('2026-12-21T12:00:00Z');
const horasAntes = (h: number) => new Date(HOJE.getTime() - h * 3_600_000).toISOString();

const notas = (p: Partial<Record<'pagador' | 'tamanho' | 'diferencial' | 'teste' | 'encaixe', number | null>> = {}) =>
  ({ pagador: 7, tamanho: 7, diferencial: 7, teste: 7, encaixe: 7, ...p });
const ideia = (ideiaId: number, criterios = notas(), estado = 'nova'): IdeiaRanqueada => ({ ideiaId, estado, criterios });
const ranking = (ideias: IdeiaRanqueada[], geradoEm = horasAntes(1)) => ({ geradoEm, ideias });

describe('escolherRevisao', () => {
  it('lista vazia, ranking ausente ou sem data: nulo', () => {
    expect(escolherRevisao(ranking([]), [], HOJE)).toBeNull();
    expect(escolherRevisao(null, [], HOJE)).toBeNull();
    expect(escolherRevisao({ geradoEm: null, ideias: [ideia(1)] }, [], HOJE)).toBeNull();
  });

  it('ranking com mais de 48 horas não serve', () => {
    expect(escolherRevisao(ranking([ideia(1)], horasAntes(48.01)), [], HOJE)).toBeNull();
    expect(escolherRevisao(ranking([ideia(1)], horasAntes(47.99)), [], HOJE)).toEqual({ ideiaId: 1, foco: 'pagador' });
  });

  it('segue a ordem do ranking: a primeira posição que couber', () => {
    expect(escolherRevisao(ranking([ideia(5), ideia(2), ideia(9)]), [], HOJE)?.ideiaId).toBe(5);
  });

  it('foco: o critério de menor média', () => {
    expect(escolherRevisao(ranking([ideia(1, notas({ diferencial: 3.2, teste: 4 }))]), [], HOJE)).toEqual({ ideiaId: 1, foco: 'diferencial' });
  });

  it('empate na média: o de maior peso; novo empate, a ordem dos critérios', () => {
    // teste (peso 1) e tamanho (peso 3) empatados em 2: vence tamanho.
    expect(escolherRevisao(ranking([ideia(1, notas({ teste: 2, tamanho: 2 }))]), [], HOJE)?.foco).toBe('tamanho');
    // pagador e tamanho, ambos peso 3: vence o primeiro da lista, pagador.
    expect(escolherRevisao(ranking([ideia(1, notas({ tamanho: 2, pagador: 2 }))]), [], HOJE)?.foco).toBe('pagador');
    // teste e encaixe, ambos peso 1: teste vem antes.
    expect(escolherRevisao(ranking([ideia(1, notas({ encaixe: 1, teste: 1 }))]), [], HOJE)?.foco).toBe('teste');
  });

  it('critério sem nota não é foco', () => {
    expect(escolherRevisao(ranking([ideia(1, notas({ pagador: null, tamanho: 6 }))]), [], HOJE)?.foco).toBe('tamanho');
  });

  it('ideia morta e ideia sem nenhuma nota ficam de fora', () => {
    const semNota = notas({ pagador: null, tamanho: null, diferencial: null, teste: null, encaixe: null });
    expect(escolherRevisao(ranking([ideia(1, notas(), 'morta'), ideia(2, semNota), ideia(3, notas(), 'forte')]), [], HOJE)?.ideiaId).toBe(3);
    expect(escolherRevisao(ranking([ideia(1, notas(), 'morta'), ideia(2, semNota)]), [], HOJE)).toBeNull();
  });

  it('uma revisão por ideia por dia de São Paulo, em qualquer estado: passa para a ideia seguinte', () => {
    const r = ranking([ideia(1, notas({ teste: 2 })), ideia(2)]);
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'teste', dia: '2026-12-21' }], HOJE)).toEqual({ ideiaId: 2, foco: 'pagador' });
    // Revisão de outro critério da mesma ideia, hoje, também conta.
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'encaixe', dia: '2026-12-21' }], HOJE)?.ideiaId).toBe(2);
    // 02:30 UTC do dia 22 ainda é dia 21 em São Paulo.
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'encaixe', dia: '2026-12-21' }], new Date('2026-12-22T02:30:00Z'))?.ideiaId).toBe(2);
    expect(escolherRevisao(ranking([ideia(1)]), [{ ideiaId: 1, foco: 'pagador', dia: '2026-12-21' }], HOJE)).toBeNull();
  });

  it('par revisto há menos de 7 dias é pulado e cai no próximo critério mais fraco; com 7 dias, volta', () => {
    const r = ranking([ideia(1, notas({ teste: 2, encaixe: 3 }))]);
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'teste', dia: '2026-12-15' }], HOJE)).toEqual({ ideiaId: 1, foco: 'encaixe' });
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'teste', dia: '2026-12-14' }], HOJE)).toEqual({ ideiaId: 1, foco: 'teste' });
    // Outra ideia com o mesmo critério não conta.
    expect(escolherRevisao(r, [{ ideiaId: 9, foco: 'teste', dia: '2026-12-20' }], HOJE)?.foco).toBe('teste');
  });

  it('sem critério disponível na ideia, passa para a seguinte', () => {
    const r = ranking([ideia(1, notas({ pagador: null, tamanho: null, diferencial: null, encaixe: null, teste: 4 })), ideia(2)]);
    expect(escolherRevisao(r, [{ ideiaId: 1, foco: 'teste', dia: '2026-12-18' }], HOJE)).toEqual({ ideiaId: 2, foco: 'pagador' });
  });
});
