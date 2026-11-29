import type { Sql } from './conexao.js';
import type { Preco } from '../deepseek/custo.js';
import type { Uso } from '../deepseek/cliente.js';
import { novoSufixo, type Assunto, type Comprimento, type MembroSala } from '../motor/prompt.js';
import type { FalaTurno } from '../motor/turno.js';

export type Ajustes = { maxParalelo: number; limiteEco: number; rodadasPadrao: number; tamanhoMaxAssuntoKb: number };
export type NovoMembro = Omit<MembroSala, 'id' | 'ordem'>;
export type EstadoSala = 'rodando' | 'pausada' | 'encerrada';
export type SalaCompleta = {
  id: number; titulo: string; rodadas: number; estado: EstadoSala; motivoPausa: string | null; sufixo: string;
  membros: MembroSala[]; assuntos: Assunto[]; criadaEm: Date;
};
export type ResumoSala = { id: number; titulo: string; estado: EstadoSala; falas: number; custoUsd: number | null; comSintese: boolean; criadaEm: Date };
export type FalaRegistro = FalaTurno & {
  id: number; salaId: number; autorNome: string; motivo: string | null; rodada: number | null;
  uso: Uso; custoUsd: number | null; modelo: string | null; criadaEm: Date;
};
export type NovaFala = {
  salaId: number; autorTipo: FalaTurno['autorTipo']; salaMembroId: number | null; texto: string;
  estado?: FalaTurno['estado']; motivo?: string | null; extra?: boolean; rodada?: number | null;
  uso?: Uso; custoUsd?: number | null; modelo?: string | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));

export async function lerAjustes(sql: Sql): Promise<Ajustes> {
  const linhas = await sql`SELECT chave, valor FROM ajuste`;
  const v = Object.fromEntries(linhas.map((l) => [l.chave, Number(l.valor)]));
  return {
    maxParalelo: v.max_paralelo ?? 3,
    limiteEco: v.limite_eco ?? 0.6,
    rodadasPadrao: v.rodadas_padrao ?? 3,
    tamanhoMaxAssuntoKb: v.tamanho_max_assunto_kb ?? 200,
  };
}

export async function precoVigente(sql: Sql, modelo: string): Promise<Preco | null> {
  const [p] = await sql`
    SELECT usd_por_milhao_entrada e, usd_por_milhao_entrada_cache c, usd_por_milhao_saida s
    FROM preco WHERE modelo = ${modelo} AND vigente_desde <= now()
    ORDER BY vigente_desde DESC LIMIT 1`;
  return p ? { entrada: Number(p.e), entradaCache: Number(p.c), saida: Number(p.s) } : null;
}

export async function criarSala(sql: Sql, d: { titulo: string; rodadas: number; assuntos: Assunto[]; membros: NovoMembro[] }): Promise<number> {
  return sql.begin(async (tx) => {
    const [s] = await tx`INSERT INTO sala (titulo, rodadas, sufixo) VALUES (${d.titulo}, ${d.rodadas}, ${novoSufixo()}) RETURNING id`;
    const id = Number(s.id);
    for (const [ordem, m] of d.membros.entries()) {
      await tx`
        INSERT INTO sala_membro (sala_id, ordem, nome, papel, personalidade_texto, temperatura, comprimento, modelo, raciocinio)
        VALUES (${id}, ${ordem}, ${m.nome}, ${m.papel}, ${m.personalidadeTexto}, ${m.temperatura}, ${m.comprimento}, ${m.modelo}, ${m.raciocinio})`;
    }
    for (const [ordem, a] of d.assuntos.entries()) {
      await tx`INSERT INTO assunto (sala_id, ordem, titulo, texto) VALUES (${id}, ${ordem}, ${a.titulo}, ${a.texto})`;
    }
    return id;
  });
}

export async function lerSala(sql: Sql, id: number): Promise<SalaCompleta | null> {
  const [s] = await sql`SELECT * FROM sala WHERE id = ${id}`;
  if (!s) return null;
  const membros = await sql`SELECT * FROM sala_membro WHERE sala_id = ${id} ORDER BY ordem`;
  const assuntos = await sql`SELECT titulo, texto FROM assunto WHERE sala_id = ${id} ORDER BY ordem`;
  return {
    id: Number(s.id), titulo: s.titulo, rodadas: s.rodadas, estado: s.estado, motivoPausa: s.motivo_pausa, sufixo: s.sufixo,
    membros: membros.map((m) => ({
      id: Number(m.id), ordem: m.ordem, nome: m.nome, papel: m.papel, personalidadeTexto: m.personalidade_texto,
      temperatura: num(m.temperatura), comprimento: m.comprimento as Comprimento, modelo: m.modelo, raciocinio: m.raciocinio,
    })),
    assuntos: assuntos.map((a) => ({ titulo: a.titulo, texto: a.texto })),
    criadaEm: s.criada_em,
  };
}

/** Gasto da sala = falas + todas as versões da síntese (relator e placar); nada com preço → null. */
export async function listarSalas(sql: Sql): Promise<ResumoSala[]> {
  const linhas = await sql`
    SELECT s.id, s.titulo, s.estado, s.criada_em,
      (SELECT count(*)::int FROM fala f WHERE f.sala_id = s.id) falas,
      (SELECT sum(f.custo_usd) FROM fala f WHERE f.sala_id = s.id) custo_falas,
      (SELECT sum(x.custo_usd) FROM sala_sintese x WHERE x.sala_id = s.id) custo_sintese,
      EXISTS (SELECT 1 FROM sala_sintese x WHERE x.sala_id = s.id AND x.estado = 'pronta') com_sintese
    FROM sala s ORDER BY s.criada_em DESC`;
  return linhas.map((l) => {
    const partes = [l.custo_falas, l.custo_sintese].filter((v) => v != null).map(Number);
    return {
      id: Number(l.id), titulo: l.titulo, estado: l.estado, falas: l.falas,
      custoUsd: partes.length ? partes.reduce((a, b) => a + b, 0) : null, comSintese: l.com_sintese, criadaEm: l.criada_em,
    };
  });
}

const SELECT_FALA = (sql: Sql) => sql`
  SELECT f.*, CASE f.autor_tipo WHEN 'dono' THEN 'Você' WHEN 'sintese' THEN 'Síntese' WHEN 'sistema' THEN 'Sistema' ELSE sm.nome END autor_nome
  FROM fala f LEFT JOIN sala_membro sm ON sm.id = f.sala_membro_id`;

function paraRegistro(l: Record<string, any>): FalaRegistro {
  return {
    id: Number(l.id), salaId: Number(l.sala_id), autorTipo: l.autor_tipo, salaMembroId: num(l.sala_membro_id), autorNome: l.autor_nome,
    texto: l.texto, estado: l.estado, motivo: l.motivo, extra: l.extra, rodada: l.rodada,
    uso: { entrada: l.tokens_entrada, entradaCache: l.tokens_entrada_cache, saida: l.tokens_saida, raciocinio: l.tokens_raciocinio },
    custoUsd: num(l.custo_usd), modelo: l.modelo, criadaEm: l.criada_em,
  };
}

export async function gravarFala(sql: Sql, f: NovaFala): Promise<FalaRegistro> {
  const u = f.uso ?? { entrada: 0, entradaCache: 0, saida: 0, raciocinio: 0 };
  const [{ id }] = await sql`
    INSERT INTO fala (sala_id, autor_tipo, sala_membro_id, texto, estado, motivo, extra, rodada,
      tokens_entrada, tokens_entrada_cache, tokens_saida, tokens_raciocinio, custo_usd, modelo)
    VALUES (${f.salaId}, ${f.autorTipo}, ${f.salaMembroId}, ${f.texto}, ${f.estado ?? 'ok'}, ${f.motivo ?? null}, ${f.extra ?? false},
      ${f.rodada ?? null}, ${u.entrada}, ${u.entradaCache}, ${u.saida}, ${u.raciocinio}, ${f.custoUsd ?? null}, ${f.modelo ?? null})
    RETURNING id`;
  const [l] = await sql`${SELECT_FALA(sql)} WHERE f.id = ${id}`;
  return paraRegistro(l);
}

/** Falas da sala em ordem; com `desde`, só as de id maior. */
export async function listarFalas(sql: Sql, salaId: number, desde = 0): Promise<FalaRegistro[]> {
  const linhas = await sql`${SELECT_FALA(sql)} WHERE f.sala_id = ${salaId} AND f.id > ${desde} ORDER BY f.id`;
  return linhas.map(paraRegistro);
}

export async function mudarEstado(sql: Sql, salaId: number, estado: EstadoSala, motivo: string | null = null): Promise<boolean> {
  // `encerrada` é terminal: nada a tira de lá.
  const r = await sql`
    UPDATE sala SET estado = ${estado}, motivo_pausa = ${estado === 'pausada' ? motivo : null},
      encerrada_em = CASE WHEN ${estado} = 'encerrada' THEN now() ELSE encerrada_em END
    WHERE id = ${salaId} AND estado <> 'encerrada'`;
  return r.count > 0;
}

export async function maisUmaRodada(sql: Sql, salaId: number): Promise<void> {
  await sql`UPDATE sala SET rodadas = LEAST(rodadas + 1, 50) WHERE id = ${salaId}`;
}

/** Na subida do app: o que estava rodando volta como pausada (o laço morreu com o processo). */
export async function pausarRodando(sql: Sql): Promise<number> {
  const r = await sql`UPDATE sala SET estado = 'pausada', motivo_pausa = 'o app reiniciou no meio da conversa' WHERE estado = 'rodando'`;
  return r.count;
}

export async function lerTexto(sql: Sql, chave: string): Promise<string> {
  const [l] = await sql`SELECT valor FROM ajuste WHERE chave = ${chave}`;
  return l ? String(l.valor) : '';
}

export async function gravarTexto(sql: Sql, chave: string, valor: string): Promise<void> {
  await sql`INSERT INTO ajuste (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
}
