import type { Uso } from './cliente.js';

/** Preço em US$ por milhão de tokens. O raciocínio já vem somado em `saida`. */
export type Preco = { entrada: number; entradaCache: number; saida: number };

export function custoUsd(uso: Uso, preco: Preco | null): number | null {
  if (!preco) return null;
  return (uso.entrada * preco.entrada + uso.entradaCache * preco.entradaCache + uso.saida * preco.saida) / 1_000_000;
}
