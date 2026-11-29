import type { Ajustes, NovoMembro } from '../db/repositorio.js';
import type { Assunto } from '../motor/prompt.js';

/** O que chega do formulário ou do JSON, ainda sem conferir. */
export type SalaBruta = {
  titulo: unknown;
  rodadas: unknown;
  assuntos: { titulo: unknown; texto: unknown }[];
  membros: { nome: unknown; papel: unknown; personalidade: unknown; modelo: unknown; raciocinio: boolean }[];
};
export type SalaValida = { titulo: string; rodadas: number; assuntos: Assunto[]; membros: NovoMembro[] };

/**
 * Como tratar `rodadas` fora do intervalo:
 * - 'prender' (formulário, como sempre foi): vazio ou ilegível vira o padrão; o resto é preso em 1–50.
 * - 'recusar' (API): ausente vira o padrão; o que não for inteiro de 1 a 50 é 400.
 */
export type ModoRodadas = 'prender' | 'recusar';

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** O Postgres recusa o byte NUL em texto (erro 22021): barrar na validação evita um 500. */
const temNul = (v: unknown) => typeof v === 'string' && v.includes('\u0000');

/**
 * Regras da sala nova, as mesmas para o formulário (POST /salas) e para a API (POST /api/salas).
 * Assunto sem título ou texto e membro sem nome ou papel são descartados antes de contar.
 */
export function validarSala(
  b: SalaBruta, modelos: string[], ajustes: Ajustes, modo: ModoRodadas,
): { sala: SalaValida } | { erro: string; status: 400 | 413 } {
  const textos = [b.titulo, ...b.assuntos.flatMap((a) => [a.titulo, a.texto]), ...b.membros.flatMap((m) => [m.nome, m.papel, m.personalidade, m.modelo])];
  if (textos.some(temNul)) return { erro: 'Os textos não podem conter o caractere nulo (\\u0000).', status: 400 };
  const assuntos = b.assuntos.map((a) => ({ titulo: texto(a.titulo), texto: texto(a.texto) })).filter((a) => a.titulo && a.texto);
  const membros: NovoMembro[] = b.membros
    .map((m) => {
      const modelo = texto(m.modelo);
      return {
        nome: texto(m.nome), papel: texto(m.papel), personalidadeTexto: texto(m.personalidade) || null,
        temperatura: 0.8, comprimento: 'medio' as const,
        modelo: modelos.includes(modelo) ? modelo : modelos[0], raciocinio: m.raciocinio,
      };
    })
    .filter((m) => m.nome && m.papel);
  const titulo = texto(b.titulo);
  if (!titulo || !assuntos.length || membros.length < 2) return { erro: 'Preencha título, ao menos um assunto e dois membros.', status: 400 };
  if (new Set(membros.map((m) => m.nome.toLowerCase())).size !== membros.length) return { erro: 'Os membros precisam de nomes diferentes.', status: 400 };
  const bytes = assuntos.reduce((n, a) => n + Buffer.byteLength(a.titulo + a.texto), 0);
  if (bytes > ajustes.tamanhoMaxAssuntoKb * 1024) return { erro: `Os assuntos passam de ${ajustes.tamanhoMaxAssuntoKb} KB.`, status: 413 };
  let rodadas: number;
  if (modo === 'prender') {
    rodadas = Math.min(50, Math.max(1, Number(b.rodadas) || ajustes.rodadasPadrao));
  } else {
    rodadas = b.rodadas == null ? ajustes.rodadasPadrao : typeof b.rodadas === 'number' ? b.rodadas : NaN;
    if (!Number.isInteger(rodadas) || rodadas < 1 || rodadas > 50) return { erro: 'rodadas precisa ser um número inteiro de 1 a 50', status: 400 };
  }
  return { sala: { titulo, rodadas, assuntos, membros } };
}
