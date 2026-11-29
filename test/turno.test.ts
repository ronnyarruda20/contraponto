import { describe, expect, it } from 'vitest';
import { chamadoPendente, extrairChamado, proximoRodizio, type FalaTurno } from '../src/motor/turno.js';

const membros = [{ id: 10, nome: 'Cética' }, { id: 20, nome: 'Pragmático' }, { id: 30, nome: 'Ana Paula' }];
const fala = (salaMembroId: number | null, o: Partial<FalaTurno> = {}): FalaTurno =>
  ({ autorTipo: salaMembroId ? 'membro' : 'dono', salaMembroId, texto: 't', estado: 'ok', extra: false, ...o });

describe('proximoRodizio', () => {
  it('segue a ordem e conta as rodadas', () => {
    expect(proximoRodizio(membros, [], 2, null)).toEqual({ tipo: 'falar', membroId: 10, rodada: 1, extra: false });
    expect(proximoRodizio(membros, [fala(10), fala(20), fala(30), fala(10)], 2, null)).toEqual({ tipo: 'falar', membroId: 20, rodada: 2, extra: false });
  });
  it('termina depois de N rodadas', () => {
    const seis = [10, 20, 30, 10, 20, 30].map((id) => fala(id));
    expect(proximoRodizio(membros, seis, 2, null)).toEqual({ tipo: 'fim' });
  });
  it('falhou não conta (o membro repete); pulada conta; extra não conta; dono não conta', () => {
    const falas = [fala(10, { estado: 'falhou' }), fala(null), fala(10, { estado: 'pulada' }), fala(30, { extra: true })];
    expect(proximoRodizio(membros, falas, 3, null)).toMatchObject({ membroId: 20 });
  });
  it('chamado fura a fila como fala extra', () => {
    expect(proximoRodizio(membros, [fala(10)], 3, 30)).toEqual({ tipo: 'falar', membroId: 30, rodada: 1, extra: true });
  });
});

describe('@Nome', () => {
  it('acha o nome, sem diferenciar caixa, preferindo o mais longo', () => {
    expect(extrairChamado('@pragmático e aí?', membros)).toBe(20);
    expect(extrairChamado('quero ouvir @Ana Paula agora', membros)).toBe(30);
    expect(extrairChamado('sem chamado', membros)).toBeNull();
  });
  it('chamado fica pendente até o membro chamado falar', () => {
    const pedido = fala(null, { texto: '@Cética e se for no 1º mês?' });
    expect(chamadoPendente([fala(20), pedido], membros)).toBe(10);
    expect(chamadoPendente([fala(20), pedido, fala(10, { extra: true })], membros)).toBeNull();
    expect(chamadoPendente([pedido, fala(10, { extra: true, estado: 'falhou' })], membros)).toBe(10);
  });
});
