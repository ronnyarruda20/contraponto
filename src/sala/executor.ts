import type { Sql } from '../db/conexao.js';
import * as repo from '../db/repositorio.js';
import type { EstadoSala, FalaRegistro } from '../db/repositorio.js';
import { sinteseDesatualizada, type EstadoSintese } from '../db/sintese.js';
import { AVISO, ErroDeepSeek, type Pedido, type Resposta } from '../deepseek/cliente.js';
import { custoUsd, fatorHorario } from '../deepseek/custo.js';
import { emEco } from '../motor/eco.js';
import { escolherSufixo, MAX_TOKENS, montarPrompt } from '../motor/prompt.js';
import { chamadoPendente, proximoRodizio } from '../motor/turno.js';
import { criarSintetizador } from './sintetizador.js';

export type Evento =
  | { tipo: 'fala'; fala: FalaRegistro }
  | { tipo: 'estado'; estado: EstadoSala; motivo: string | null }
  | { tipo: 'pensando'; salaMembroId: number; nome: string }
  | ({ tipo: 'sintese' } & EstadoSintese);

export type Executor = ReturnType<typeof criarExecutor>;

export function criarExecutor(dep: {
  sql: Sql; cliente: { chamar(p: Pedido): Promise<Resposta> }; agora?: () => Date;
  /** Modelo do relator da síntese; o servidor passa `cfg.modelos[1] ?? cfg.modelos[0]` (o mesmo padrão do config). */
  modeloRelator?: string;
}) {
  const { sql, cliente } = dep;
  const agora = dep.agora ?? (() => new Date());
  const ouvintes = new Map<number, Set<(e: Evento) => void>>();
  const lacos = new Map<number, Promise<void>>();
  const sintetizador = criarSintetizador({
    sql, cliente, agora, modelo: dep.modeloRelator ?? 'deepseek-v4-pro',
    avisar: (id, e) => emitir(id, { tipo: 'sintese', ...e }),
  });

  /** Gatilho automático (fim das rodadas e encerrar): só quando falta síntese ou ela ficou para trás; se já há uma gerando, não faz nada.
   *  Nunca lança: uma falha aqui não pode mudar o resultado do fio nem da rodada (a síntese só fica marcada como falhou). */
  async function sintetizarSeFaltar(id: number) {
    try {
      if (await sinteseDesatualizada(sql, id)) await sintetizador.sintetizar(id);
    } catch (e) {
      console.error(`Síntese da sala ${id} não começou:`, e);
    }
  }

  function emitir(id: number, e: Evento) {
    for (const fn of ouvintes.get(id) ?? []) fn(e);
  }

  function ouvir(id: number, fn: (e: Evento) => void): () => void {
    if (!ouvintes.has(id)) ouvintes.set(id, new Set());
    ouvintes.get(id)!.add(fn);
    return () => ouvintes.get(id)?.delete(fn);
  }

  /** Só emite o evento se o estado mudou de fato (`encerrada` é terminal). */
  async function mudar(id: number, estado: EstadoSala, motivo: string | null = null): Promise<boolean> {
    const mudou = await repo.mudarEstado(sql, id, estado, motivo);
    if (mudou) emitir(id, { tipo: 'estado', estado, motivo });
    return mudou;
  }

  /** Dono encerrou ou pausou enquanto a chamada estava no ar? */
  async function seguiRodando(id: number): Promise<boolean> {
    return (await repo.lerSala(sql, id))?.estado === 'rodando';
  }

  async function umPasso(id: number): Promise<boolean> {
    const s = await repo.lerSala(sql, id);
    if (!s || s.estado !== 'rodando') return false;
    const falas = await repo.listarFalas(sql, id);
    const passo = proximoRodizio(s.membros, falas, s.rodadas, chamadoPendente(falas, s.membros));
    if (passo.tipo === 'fim') {
      // A síntese é reivindicada antes da pausa: quem vê "rodadas concluídas" já a encontra gerando (ou pronta).
      await sintetizarSeFaltar(id);
      await mudar(id, 'pausada', 'rodadas concluídas');
      return false;
    }
    const m = s.membros.find((x) => x.id === passo.membroId)!;
    emitir(id, { tipo: 'pensando', salaMembroId: m.id, nome: m.nome });
    const fio = falas.filter((f) => f.estado === 'ok' || f.estado === 'cortada').map((f) => ({ autor: f.autorTipo === 'dono' ? 'Dono da sala' : f.autorNome, texto: f.texto }));
    const sufixo = escolherSufixo([...s.assuntos.flatMap((a) => [a.titulo, a.texto]), ...fio.map((f) => f.texto)], s.sufixo);
    const base = { salaId: id, autorTipo: 'membro' as const, salaMembroId: m.id, extra: passo.extra, rodada: passo.rodada, modelo: m.modelo };
    let fala: FalaRegistro;
    try {
      const r = await cliente.chamar({
        modelo: m.modelo,
        mensagens: montarPrompt(m, s.assuntos, fio, sufixo, s.membros.map((x) => x.nome), (await repo.lerTexto(sql, 'contexto_dono')) || null),
        raciocinio: m.raciocinio,
        temperatura: m.temperatura,
        // Com raciocínio, o pensamento entra no max_tokens: folga de 8x (só se paga o que for usado).
        maxTokens: MAX_TOKENS[m.comprimento] * (m.raciocinio ? 8 : 1),
      });
      fala = await repo.gravarFala(sql, {
        ...base, texto: r.texto, uso: r.uso,
        estado: r.cortada ? 'cortada' : 'ok',
        motivo: r.cortada ? 'cortou mesmo com o dobro de max_tokens' : null,
        custoUsd: custoUsd(r.uso, await repo.precoVigente(sql, m.modelo), fatorHorario(agora())),
      });
    } catch (e) {
      const motivo = e instanceof ErroDeepSeek ? AVISO[e.motivo] : `erro inesperado: ${(e as Error).message}`;
      fala = await repo.gravarFala(sql, { ...base, texto: '', estado: 'falhou', motivo });
      emitir(id, { tipo: 'fala', fala });
      // Se o dono já pausou/encerrou, o estado dele prevalece.
      if (await seguiRodando(id)) await mudar(id, 'pausada', motivo);
      return false;
    }
    emitir(id, { tipo: 'fala', fala });
    // A fala atrasada fica registrada (foi paga), mas não mexe no estado que o dono escolheu.
    if (!(await seguiRodando(id))) return false;
    const anteriores = falas.filter((f) => f.salaMembroId === m.id && f.estado === 'ok').map((f) => f.texto);
    if (emEco(fala.texto, anteriores, (await repo.lerAjustes(sql)).limiteEco)) {
      await mudar(id, 'pausada', `${m.nome} entrando em eco`);
      return false;
    }
    return true;
  }

  function garantirLaco(id: number) {
    if (lacos.has(id)) return;
    const p = (async () => {
      try {
        while (await umPasso(id)) { /* segue */ }
      } catch (e) {
        await mudar(id, 'pausada', `erro inesperado: ${(e as Error).message}`).catch(() => {});
      } finally {
        lacos.delete(id);
      }
      // Alguém pode ter apertado "iniciar" enquanto o laço saía.
      const s = await repo.lerSala(sql, id).catch(() => null);
      if (s?.estado === 'rodando') garantirLaco(id);
    })();
    lacos.set(id, p);
  }

  return {
    ouvir,
    async iniciar(id: number) {
      if (await mudar(id, 'rodando')) garantirLaco(id);
    },
    async pausar(id: number, motivo: string | null = 'pausada pelo dono') {
      await mudar(id, 'pausada', motivo);
    },
    async encerrar(id: number) {
      if (await mudar(id, 'encerrada')) await sintetizarSeFaltar(id);
    },
    /** Pedido do dono ("Refazer síntese"): sempre uma versão nova, também com a sala encerrada. */
    sintetizar: (id: number) => sintetizador.sintetizar(id),
    async mensagemDoDono(id: number, texto: string) {
      const fala = await repo.gravarFala(sql, { salaId: id, autorTipo: 'dono', salaMembroId: null, texto });
      emitir(id, { tipo: 'fala', fala });
      return fala;
    },
    /** Só pula se a sala está pausada e a última fala é um `falhou` deste membro; a pulada herda `extra` e `rodada`. */
    async pular(id: number, salaMembroId: number): Promise<void> {
      const s = await repo.lerSala(sql, id);
      if (!s || s.estado !== 'pausada') return;
      const ultima = (await repo.listarFalas(sql, id)).at(-1);
      if (!ultima || ultima.estado !== 'falhou' || ultima.salaMembroId !== salaMembroId) return;
      const fala = await repo.gravarFala(sql, {
        salaId: id, autorTipo: 'membro', salaMembroId, texto: '', estado: 'pulada', motivo: 'pulado pelo dono',
        extra: ultima.extra, rodada: ultima.rodada,
      });
      emitir(id, { tipo: 'fala', fala });
    },
    async maisUmaRodada(id: number) {
      await repo.maisUmaRodada(sql, id);
    },
    /** Espera o laço e a síntese desta sala terminarem (para testes e para a rodada diária). */
    async ocioso(id: number) {
      for (;;) {
        if (lacos.has(id)) await lacos.get(id);
        else if (sintetizador.emCurso(id)) await sintetizador.aguardar(id);
        else return;
      }
    },
  };
}
