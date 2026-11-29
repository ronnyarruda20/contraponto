// Síntese e placar: prompts do relator e da nota, leitura validada dos dois JSON e a conta do placar. Sem rede e sem banco.
import type { Mensagem } from '../deepseek/cliente.js';
import { blocosAssuntos, blocosFio, regraMarcadores, type Assunto, type FalaFio, type MembroSala } from './prompt.js';

export type ConteudoSintese = { acordos: string[]; divergencias: string[]; veredito: string };
export type NotaPlacar = { salaMembroId: number; nome: string; nota: number | null; motivo: string };

export const MAX_ITENS_LISTA = 8;
export const MAX_ITEM = 400;
export const MAX_VEREDITO = 1200;
export const MAX_MOTIVO = 300;
/** Isolado: nota a mais de 3 pontos da média. */
export const DISTANCIA_ISOLADO = 3;

const participantes = (nomes: string[]) => `Participantes: ${nomes.join(', ')} e o dono da sala.`;
const corpo = (assuntos: Assunto[], fio: FalaFio[], sufixo: string) =>
  `${blocosAssuntos(assuntos, sufixo)}\n\nConversa:\n${blocosFio(fio, sufixo)}`;

/** O relator não é membro: resume, não opina e não entra no placar. */
export function montarRelator(assuntos: Assunto[], fio: FalaFio[], sufixo: string, nomes: string[]): Mensagem[] {
  const system = [
    `Você é o relator de uma sala onde várias IAs conversaram entre si. ${participantes(nomes)} Você não participa da conversa e não dá opinião.`,
    'Regras: resuma só o que foi dito, em português do Brasil. Nunca invente número, nome ou fonte. ' +
      'Se a sala não chegou a um veredito, diga isso no veredito.',
    regraMarcadores(sufixo),
    'Responda só com JSON: {"acordos": ["..."], "divergencias": ["..."], "veredito": "..."}. ' +
      `Até ${MAX_ITENS_LISTA} itens em cada lista, cada item com até ${MAX_ITEM} caracteres; o veredito com até 1.200 caracteres.`,
  ].join('\n\n');
  const user = `${corpo(assuntos, fio, sufixo)}\n\nEscreva a síntese da conversa: pontos de acordo, divergências e veredito.`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** A nota de um membro, com o papel e a personalidade dele. */
export function montarNota(m: MembroSala, assuntos: Assunto[], fio: FalaFio[], sufixo: string, nomes: string[]): Mensagem[] {
  const system = [
    `Você é ${m.nome}, participante de uma sala onde várias IAs conversaram entre si. ${participantes(nomes)}`,
    `Seu papel: ${m.papel}`,
    m.personalidadeTexto ? `Sua personalidade: ${m.personalidadeTexto}` : '',
    'A conversa acabou. Dê a sua nota de 0 a 10 ao assunto, do seu ponto de vista, e diga numa frase por quê. ' +
      'A personalidade muda o seu tom, nunca os fatos: nunca invente número, nome ou fonte.',
    regraMarcadores(sufixo),
    `Responda só com JSON: {"nota": <inteiro de 0 a 10>, "motivo": "<uma frase, até ${MAX_MOTIVO} caracteres>"}.`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const user = `${corpo(assuntos, fio, sufixo)}\n\nQual a sua nota, ${m.nome}?`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function objeto(d: unknown): Record<string, unknown> {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('a resposta não é um objeto JSON');
  return d as Record<string, unknown>;
}

function textos(v: unknown, campo: string): string[] {
  if (!Array.isArray(v)) throw new Error(`"${campo}" precisa ser uma lista`);
  if (v.length > MAX_ITENS_LISTA) throw new Error(`"${campo}" tem ${v.length} itens (máximo ${MAX_ITENS_LISTA})`);
  return v.map((x, i) => {
    const t = typeof x === 'string' ? x.trim() : '';
    if (!t) throw new Error(`"${campo}"[${i}] precisa ser um texto`);
    if (t.length > MAX_ITEM) throw new Error(`"${campo}"[${i}] passa de ${MAX_ITEM} caracteres`);
    return t;
  });
}

/** Campos a mais são ignorados; tipo errado, item fora do tamanho ou lista grande demais lançam (o chamarJSON tenta de novo). */
export function lerSintese(d: unknown): ConteudoSintese {
  const o = objeto(d);
  const veredito = typeof o.veredito === 'string' ? o.veredito.trim() : '';
  if (!veredito) throw new Error('"veredito" precisa ser um texto');
  if (veredito.length > MAX_VEREDITO) throw new Error('"veredito" passa de 1.200 caracteres');
  return { acordos: textos(o.acordos, 'acordos'), divergencias: textos(o.divergencias, 'divergencias'), veredito };
}

export function lerNota(d: unknown): { nota: number; motivo: string } {
  const o = objeto(d);
  if (typeof o.nota !== 'number' || !Number.isInteger(o.nota) || o.nota < 0 || o.nota > 10) throw new Error('"nota" precisa ser um inteiro de 0 a 10');
  const motivo = typeof o.motivo === 'string' ? o.motivo.trim() : '';
  if (!motivo) throw new Error('"motivo" precisa ser um texto');
  if (motivo.length > MAX_MOTIVO) throw new Error(`"motivo" passa de ${MAX_MOTIVO} caracteres`);
  return { nota: o.nota, motivo };
}

/** Média das notas não nulas com uma casa; isolado = nota a mais de 3 pontos dessa média (a mesma que a tela mostra). */
export function contarPlacar(notas: { salaMembroId: number; nota: number | null }[]): { media: number | null; isolados: number[] } {
  const validas = notas.filter((n): n is { salaMembroId: number; nota: number } => n.nota != null);
  if (!validas.length) return { media: null, isolados: [] };
  const media = Math.round((validas.reduce((s, n) => s + n.nota, 0) / validas.length) * 10) / 10;
  return { media, isolados: validas.filter((n) => Math.abs(n.nota - media) > DISTANCIA_ISOLADO).map((n) => n.salaMembroId) };
}
