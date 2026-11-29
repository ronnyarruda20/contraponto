import type { IdeiaAberta } from '../db/acervo.js';

export type ItemDia = { id: number; fonte: string; titulo: string; resumo: string; link: string | null; motivo?: string };

export function descreverItens(itens: ItemDia[]): string {
  return itens
    .map((i) =>
      [`[item #${i.id}] (${i.fonte}) ${i.titulo}`, i.resumo, i.motivo ? `Por que entrou: ${i.motivo}` : '', i.link ? `Link: ${i.link}` : '']
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

export function descreverAcervo(ideias: IdeiaAberta[]): string {
  if (!ideias.length) return '(acervo vazio: nenhuma ideia ainda)';
  return ideias
    .map((i) =>
      [
        `[ideia #${i.id} · ${i.estado} · força ${i.forca}] ${i.titulo}`,
        i.descricao,
        i.teste ? `Teste: ${i.teste}` : '',
        ...i.eventos.map((e) => `- ${e.autor === 'dono' ? 'DONO' : e.autor === 'fila' ? 'fila' : 'curador'} · ${e.tipo}: ${e.motivo}`),
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}
