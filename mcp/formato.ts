// Cortes de tamanho: o que volta para o Claude cabe numa resposta.
export const CORTE_FALA = 1500;
export const MAX_FALAS = 40;
export const MAX_SALAS = 50;
export const MAX_IDEIAS = 150;
export const MAX_LIGACOES = 10;

export type FalaApi = {
  id: number; autorNome: string; estado: string; motivo: string | null; rodada: number | null; custoUsd: number | null; texto: string;
};
export type SalaApi = {
  id: number; titulo: string; rodadas: number; estado: string; motivoPausa: string | null;
  membros: { id: number; nome: string; papel: string; modelo: string; raciocinio: boolean }[];
  assuntos: { titulo: string; texto: string }[];
};
export type SalaComFalas = { sala: SalaApi; falas: FalaApi[] };
export type ResumoSalaApi = { id: number; titulo: string; estado: string; falas: number; custoUsd: number | null };
export type GrafoApi = {
  ideias: { id: number; titulo: string; estado: string; forca: number }[];
  relacoes: { de: number; para: number; tipo: string }[];
};
export type RodadaApi = {
  id: number; dia: string; estado: string; motivo: string | null; itensConsiderados: number; itensTriados: unknown[];
  fios: unknown[]; custoTriagem: number | null; custoBrainstorm: number | null; custoCurador: number | null;
  relatorio: { texto: string; descartes?: string[]; [k: string]: unknown } | null;
};
export type IdeiaApi = {
  id: number; titulo: string; descricao: string; teste: string; estado: string; forca: number;
  eventos: { tipo: string; motivo: string; autor: string; criadaEm: string; dia: string | null }[];
  itens: { id: number; fonte: string; titulo: string; link: string | null; resumo: string }[];
  relacoes: { id: number; titulo: string; tipo: string; sentido: string }[];
};

export function cortar(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, max)}… [+${texto.length - max} caracteres]`;
}

export function formatarSalas(salas: ResumoSalaApi[]) {
  return {
    total: salas.length,
    salas: salas.slice(0, MAX_SALAS).map((s) => ({ id: s.id, titulo: s.titulo, estado: s.estado, falas: s.falas, custoUsd: s.custoUsd })),
    ...(salas.length > MAX_SALAS ? { omitidas: `${salas.length - MAX_SALAS} salas mais antigas fora da lista` } : {}),
  };
}

export function formatarSala(d: SalaComFalas, completo: boolean) {
  const falas = d.falas.slice(0, MAX_FALAS);
  const ultima = falas.at(-1)?.id ?? null;
  return {
    sala: {
      id: d.sala.id, titulo: d.sala.titulo, estado: d.sala.estado, motivoPausa: d.sala.motivoPausa, rodadas: d.sala.rodadas,
      membros: d.sala.membros.map((m) => ({ salaMembroId: m.id, nome: m.nome, papel: m.papel, modelo: m.modelo, raciocinio: m.raciocinio })),
      assuntos: d.sala.assuntos.map((a) => ({ titulo: a.titulo, caracteres: a.texto.length })),
    },
    falas: falas.map((f) => ({
      id: f.id, autor: f.autorNome, estado: f.estado, ...(f.motivo ? { motivo: f.motivo } : {}), rodada: f.rodada, custoUsd: f.custoUsd,
      texto: completo ? f.texto : cortar(f.texto, CORTE_FALA),
    })),
    ultimaFalaId: ultima,
    ...(d.falas.length > MAX_FALAS ? { maisFalas: `há mais ${d.falas.length - MAX_FALAS} falas: chame de novo com desde_fala = ${ultima}` } : {}),
  };
}

export function formatarAcervo(g: GrafoApi) {
  const ligacoes = new Map<number, string[]>();
  const ligar = (id: number, s: string) => ligacoes.set(id, [...(ligacoes.get(id) ?? []), s]);
  for (const r of g.relacoes) {
    ligar(r.de, `${r.tipo} → #${r.para}`);
    ligar(r.para, `${r.tipo} ← #${r.de}`);
  }
  const porEstado: Record<string, number> = {};
  for (const i of g.ideias) porEstado[i.estado] = (porEstado[i.estado] ?? 0) + 1;
  const mostradas = [...g.ideias].sort((a, b) => b.forca - a.forca || b.id - a.id).slice(0, MAX_IDEIAS);
  return {
    total: g.ideias.length,
    porEstado,
    ideias: mostradas.map((i) => ({
      id: i.id, titulo: cortar(i.titulo, 120), estado: i.estado, forca: i.forca, ligacoes: (ligacoes.get(i.id) ?? []).slice(0, MAX_LIGACOES),
    })),
    ...(g.ideias.length > MAX_IDEIAS ? { omitidas: `${g.ideias.length - MAX_IDEIAS} ideias mais fracas fora da lista: use ver_ideia com o id` } : {}),
  };
}

export function formatarRodada(r: RodadaApi) {
  return {
    id: r.id, dia: r.dia, estado: r.estado, motivo: r.motivo,
    itensConsiderados: r.itensConsiderados, itensTriados: r.itensTriados.length, fios: r.fios,
    custoUsd: { triagem: r.custoTriagem, brainstorm: r.custoBrainstorm, curador: r.custoCurador },
    relatorio: r.relatorio
      ? { ...r.relatorio, texto: cortar(r.relatorio.texto, 4000), ...(r.relatorio.descartes ? { descartes: r.relatorio.descartes.slice(0, 20) } : {}) }
      : null,
  };
}

export function formatarIdeia(i: IdeiaApi) {
  return {
    id: i.id, titulo: i.titulo, estado: i.estado, forca: i.forca, descricao: cortar(i.descricao, 2000), teste: cortar(i.teste, 1000),
    eventos: i.eventos.slice(-30).map((e) => ({ tipo: e.tipo, autor: e.autor, dia: e.dia, motivo: cortar(e.motivo, 500) })),
    itens: i.itens.slice(0, 20).map((x) => ({ id: x.id, fonte: x.fonte, titulo: x.titulo, link: x.link, resumo: cortar(x.resumo, 300) })),
    relacoes: i.relacoes,
  };
}

// ---- Síntese e exportação (Plano 7)
export const CORTE_EXPORTACAO = 30_000;

export type SinteseApi = {
  sintese: {
    conteudo: { acordos: string[]; divergencias: string[]; veredito: string };
    notas: { salaMembroId: number; nome: string; nota: number | null; motivo: string }[];
    media: number | null; isolados: number[]; custoUsd: number | null; criadaEm: string; ateFalaId: number | null;
  } | null;
  andamento: 'gerando' | 'falhou' | null;
  motivo: string | null;
};

export function formatarSintese(e: SinteseApi) {
  const s = e.sintese;
  return {
    andamento: e.andamento,
    ...(e.motivo ? { motivo: e.motivo } : {}),
    sintese: s
      ? {
        acordos: s.conteudo.acordos, divergencias: s.conteudo.divergencias, veredito: s.conteudo.veredito,
        placar: s.notas.map((n) => ({ nome: n.nome, nota: n.nota, motivo: n.motivo, isolado: s.isolados.includes(n.salaMembroId) })),
        media: s.media, custoUsd: s.custoUsd, criadaEm: s.criadaEm, ateFalaId: s.ateFalaId,
      }
      : null,
  };
}

export function cortarExportacao(md: string): string {
  if (md.length <= CORTE_EXPORTACAO) return md;
  return `${md.slice(0, CORTE_EXPORTACAO)}\n\n[exportação cortada: mostrei 30.000 de ${md.length} caracteres. O .md inteiro sai pelo botão "Exportar .md" da sala.]`;
}
