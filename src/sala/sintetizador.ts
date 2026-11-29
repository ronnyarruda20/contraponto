// Síntese de uma sala: o relator (modelo forte) e uma nota por membro, todos ao mesmo tempo (a fila do cliente segura o
// max_paralelo). Roda em segundo plano; a sala não muda de estado por causa dela.
import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import type { FalaRegistro, SalaCompleta } from '../db/repositorio.js';
import { comecarSintese, fecharSintese, lerEstadoSintese, type EstadoSintese } from '../db/sintese.js';
import { AVISO, ErroDeepSeek, somarUso, USO_ZERO, type Pedido, type Resposta, type Uso } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { chamarJSON, ErroJSON } from '../deepseek/json.js';
import { escolherSufixo } from '../motor/prompt.js';
import { lerNota, lerSintese, montarNota, montarRelator, type ConteudoSintese, type NotaPlacar } from '../motor/sintese.js';

export type PedidoSintese = 'comecou' | 'sem_conversa' | 'em_andamento';
export type Sintetizador = ReturnType<typeof criarSintetizador>;

const motivoDe = (e: unknown) => (e instanceof ErroDeepSeek ? AVISO[e.motivo] : `erro inesperado: ${(e as Error).message}`);
const conversou = (f: FalaRegistro) => f.autorTipo === 'membro' && (f.estado === 'ok' || f.estado === 'cortada');

export function criarSintetizador(dep: {
  sql: Sql;
  cliente: { chamar(p: Pedido): Promise<Resposta> };
  /** Modelo do relator: o forte (`cfg.modelos[1] ?? cfg.modelos[0]`). */
  modelo: string;
  agora: () => Date;
  /** Chamado a cada mudança (gerando, pronta, falhou) com o estado que a tela mostra. */
  avisar: (salaId: number, e: EstadoSintese) => void;
}) {
  const { sql, cliente, modelo } = dep;
  const emCurso = new Map<number, Promise<void>>();

  /** Soma relator + notas; parte que gastou token e não tem preço → null. */
  async function custo(partes: { uso: Uso; modelo: string }[]): Promise<number | null> {
    const fator = fatorHorario(dep.agora());
    let total = 0;
    for (const p of partes) {
      if (p.uso.entrada + p.uso.entradaCache + p.uso.saida === 0) continue;
      const c = custoUsd(p.uso, await repo.precoVigente(sql, p.modelo), fator);
      if (c == null) return null;
      total += c;
    }
    return total;
  }

  async function avisar(salaId: number) {
    dep.avisar(salaId, await lerEstadoSintese(sql, salaId));
  }

  async function gerar(id: number, s: SalaCompleta, falas: FalaRegistro[]) {
    const fio = falas
      .filter((f) => f.estado === 'ok' || f.estado === 'cortada')
      .map((f) => ({ autor: f.autorTipo === 'dono' ? 'Dono da sala' : f.autorNome, texto: f.texto }));
    // Todo texto que entra nos prompts conta na colisão do sufixo: assuntos, falas e autores, e a ficha dos membros.
    const sufixo = escolherSufixo(
      [
        ...s.assuntos.flatMap((a) => [a.titulo, a.texto]),
        ...fio.flatMap((f) => [f.texto, f.autor]),
        ...s.membros.flatMap((m) => [m.nome, m.papel, m.personalidadeTexto ?? '']),
      ],
      s.sufixo,
    );
    const nomes = s.membros.map((m) => m.nome);
    const partes: { uso: Uso; modelo: string }[] = [];

    const relator = chamarJSON(
      cliente,
      { modelo, raciocinio: false, temperatura: 0.3, maxTokens: 3000, mensagens: montarRelator(s.assuntos, fio, sufixo, nomes) },
      lerSintese,
    ).then(
      (r): { conteudo: ConteudoSintese | null; motivo: string | null } => {
        partes.push({ uso: r.uso, modelo });
        return { conteudo: r.valor, motivo: null };
      },
      (e) => {
        if (e instanceof ErroJSON) partes.push({ uso: e.uso, modelo });
        return { conteudo: null, motivo: e instanceof ErroJSON ? 'o relator devolveu uma resposta inválida' : motivoDe(e) };
      },
    );
    const notas = Promise.all(s.membros.map(async (m): Promise<NotaPlacar> => {
      try {
        const r = await chamarJSON(
          cliente,
          { modelo: m.modelo, raciocinio: false, temperatura: m.temperatura, maxTokens: 300, mensagens: montarNota(m, s.assuntos, fio, sufixo, nomes) },
          lerNota,
        );
        partes.push({ uso: r.uso, modelo: m.modelo });
        return { salaMembroId: m.id, nome: m.nome, nota: r.valor.nota, motivo: r.valor.motivo };
      } catch (e) {
        if (e instanceof ErroJSON) partes.push({ uso: e.uso, modelo: m.modelo });
        return { salaMembroId: m.id, nome: m.nome, nota: null, motivo: e instanceof ErroJSON ? 'resposta inválida' : motivoDe(e) };
      }
    }));
    const [r, placar] = await Promise.all([relator, notas]);
    await fecharSintese(sql, id, {
      estado: r.conteudo ? 'pronta' : 'falhou', motivo: r.motivo, ateFalaId: falas.at(-1)?.id ?? null, conteudo: r.conteudo,
      notas: placar, modelo, uso: partes.reduce((a, p) => somarUso(a, p.uso), { ...USO_ZERO }), custoUsd: await custo(partes),
    });
  }

  /** Começa uma síntese nova em segundo plano. Sem fala de membro ok/cortada → sem_conversa; já há uma gerando → em_andamento. */
  async function sintetizar(salaId: number): Promise<PedidoSintese> {
    const s = await repo.lerSala(sql, salaId);
    if (!s) return 'sem_conversa';
    const falas = await repo.listarFalas(sql, salaId);
    if (!falas.some(conversou)) return 'sem_conversa';
    const id = await comecarSintese(sql, salaId);
    if (id == null) return 'em_andamento';
    const p: Promise<void> = (async () => {
      await avisar(salaId).catch(() => {});
      await gerar(id, s, falas);
    })()
      .catch((e) => fecharSintese(sql, id, {
        estado: 'falhou', motivo: motivoDe(e), ateFalaId: null, conteudo: null, notas: [], modelo, uso: { ...USO_ZERO }, custoUsd: null,
      }))
      // Último recurso: a tarefa de fundo não pode rejeitar solta (o Node derrubaria o app).
      .catch((e) => console.error(`Síntese ${id}: não consegui gravar a falha:`, e))
      .then(() => avisar(salaId))
      .catch(() => {})
      .finally(() => {
        if (emCurso.get(salaId) === p) emCurso.delete(salaId);
      });
    emCurso.set(salaId, p);
    return 'comecou';
  }

  return {
    sintetizar,
    emCurso: (salaId: number) => emCurso.has(salaId),
    /** Espera a síntese desta sala terminar (para testes e para o executor.ocioso). */
    async aguardar(salaId: number) {
      while (emCurso.has(salaId)) await emCurso.get(salaId);
    },
  };
}
