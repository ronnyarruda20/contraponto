// A sala inteira em Markdown: o mesmo texto no download da tela e na API. O que veio das IAs e do assunto vai tal como foi dito.
import type { FalaRegistro, SalaCompleta } from '../db/repositorio.js';
import type { EstadoSintese } from '../db/sintese.js';
import { dinheiro } from './layout.js';

const DATA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
export const quando = (d: Date) => DATA.format(d);
const decimal = (v: number) => v.toFixed(1).replace('.', ',');
// Campo de uma linha só: quebras viram espaço, para não escapar da linha em que está.
const linha = (t: string) => t.replace(/\s*\r?\n\s*/g, ' ').trim();
// Texto de terceiros vai em citação; cerca de código no começo da linha perde o efeito (cada ` ou ~ escapado).
const citar = (t: string) => t.split(/\r?\n/).map((l) => {
  const seguro = l.replace(/^(\s*)(`{3,}|~{3,})/, (_m, e: string, c: string) => e + [...c].map((x) => `\\${x}`).join(''));
  return seguro ? `> ${seguro}` : '>';
}).join('\n');
// Só a célula da tabela muda: barra vertical e quebra de linha quebrariam a tabela.
const celula = (t: string) => t.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const somar = (vs: (number | null)[]) => {
  const com = vs.filter((v): v is number => v != null);
  return com.length ? com.reduce((a, b) => a + b, 0) : null;
};

export function montarMarkdown(d: { sala: SalaCompleta; falas: FalaRegistro[]; estado: EstadoSintese; custoSinteses: number | null }): string {
  const { sala, falas } = d;
  const s = d.estado.sintese;
  const modelos = [...new Set(sala.membros.map((m) => m.modelo))].join(', ') + (s?.modelo ? `, ${s.modelo} (relator da síntese)` : '');
  const linhas: string[] = [
    `# ${linha(sala.titulo)}`,
    '',
    `- Criada em: ${quando(sala.criadaEm)} (horário de São Paulo)`,
    `- Estado: ${sala.estado}${sala.motivoPausa ? ` (${sala.motivoPausa})` : ''}`,
    `- Modelos: ${modelos}`,
    '',
    '## Assuntos',
  ];
  sala.assuntos.forEach((a, i) => linhas.push('', `### ${i + 1}. ${linha(a.titulo)}`, '', citar(a.texto)));

  linhas.push('', '## Membros', '');
  for (const m of sala.membros) {
    linhas.push(`- **${m.nome}** · papel: ${linha(m.papel)} · personalidade: ${linha(m.personalidadeTexto ?? '') || 'nenhuma'} · modelo: ${m.modelo} · raciocínio: ${m.raciocinio ? 'sim' : 'não'}`);
  }

  linhas.push('', '## Fio');
  if (!falas.length) linhas.push('', 'Ninguém falou.');
  for (const f of falas) {
    const marca = f.estado === 'falhou' || f.estado === 'pulada' ? ` · ${f.estado}: ${linha(f.motivo ?? '') || 'sem motivo'}` : f.estado === 'cortada' ? ' · cortada' : '';
    linhas.push('', `**${f.autorNome}** · ${quando(f.criadaEm)}${marca}`);
    if (f.texto) linhas.push('', citar(f.texto));
  }

  linhas.push('', '## Síntese', '');
  if (!s) linhas.push('Sem síntese.');
  else {
    const itens = (xs: string[]) => (xs.length ? xs.map((x) => `- ${linha(x)}`) : ['Nenhum.']);
    linhas.push(`Gerada em ${quando(s.criadaEm)}.`, '', '### Acordos', '', ...itens(s.conteudo.acordos), '', '### Divergências', '',
      ...itens(s.conteudo.divergencias), '', '### Veredito', '', citar(s.conteudo.veredito));
  }

  linhas.push('', '## Placar', '');
  if (!s) linhas.push('Sem placar.');
  else {
    linhas.push('| Membro | Nota | Motivo |', '|---|---|---|');
    for (const n of s.notas) linhas.push(`| ${celula(n.nome)} | ${n.nota ?? 'sem nota'} | ${celula(n.motivo)} |`);
    const isolados = s.notas.filter((n) => s.isolados.includes(n.salaMembroId)).map((n) => n.nome);
    linhas.push('', `Média: ${s.media == null ? 'sem média (nenhuma nota válida)' : decimal(s.media)} · Isolados: ${isolados.length ? isolados.join(', ') : 'nenhum'}`);
  }

  const conversa = somar(falas.map((f) => f.custoUsd));
  linhas.push('', '## Custo', '', `- Conversa: ${dinheiro(conversa)}`, `- Síntese: ${dinheiro(d.custoSinteses)}`,
    `- Total: ${dinheiro(somar([conversa, d.custoSinteses]))}`, '');
  return linhas.join('\n');
}
