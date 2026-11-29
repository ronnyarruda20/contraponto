import type { Uso } from './cliente.js';

/** Preço cheio (de pico), US$ por milhão de tokens. O raciocínio já vem somado em `saida`. */
export type Preco = { entrada: number; entradaCache: number; saida: number };

/**
 * Fator do horário: 1 no pico (seg-sex, 01:00-04:00 e 06:00-10:00 UTC, fim excluído), 0.5 fora dele.
 * Feriados chineses (que a DeepSeek também trata como fora de pico) não são modelados: cobrar como
 * pico num feriado só superestima o gasto.
 */
export function fatorHorario(quando: Date): number {
  const dia = quando.getUTCDay();
  const h = quando.getUTCHours();
  const util = dia >= 1 && dia <= 5;
  const pico = (h >= 1 && h < 4) || (h >= 6 && h < 10);
  return util && pico ? 1 : 0.5;
}

export function custoUsd(uso: Uso, preco: Preco | null, fator = 1): number | null {
  if (!preco) return null;
  return ((uso.entrada * preco.entrada + uso.entradaCache * preco.entradaCache + uso.saida * preco.saida) / 1_000_000) * fator;
}
