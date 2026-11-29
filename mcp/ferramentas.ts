// Ferramentas do MCP de operação: cada uma chama uma rota do app e devolve JSON em tamanho controlado.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ErroApi, type Api } from './api.js';
import {
  cortarExportacao, formatarAcervo, formatarIdeia, formatarRodada, formatarSala, formatarSalas, formatarSintese,
  type GrafoApi, type IdeiaApi, type ResumoSalaApi, type RodadaApi, type SalaComFalas, type SinteseApi,
} from './formato.js';

export type Relogio = { agora: () => number; dormir: (ms: number) => Promise<void> };
const RELOGIO_REAL: Relogio = { agora: Date.now, dormir: (ms) => new Promise((ok) => setTimeout(ok, ms)) };

/** Só leem: o .claude/settings.json libera estas sem perguntar. */
export const LEITURA = [
  'listar_salas', 'ver_sala', 'esperar_sala', 'ver_ultima_rodada', 'ver_acervo', 'ver_ideia',
  'saude', 'diagnostico', 'ver_ajustes', 'ver_precos', 'ver_sintese', 'exportar_sala',
] as const;
/** Gastam crédito da DeepSeek: a descrição começa com 💰. */
export const GASTAM = ['iniciar_sala', 'mais_uma_rodada', 'mandar_mensagem', 'disparar_rodada_diaria', 'sintetizar_sala', 'consultar_sala'] as const;
/** Mudam algo sem gastar crédito. */
export const MUDAM = [
  'criar_sala', 'pausar_sala', 'encerrar_sala', 'pular_membro', 'enviar_itens', 'registrar_resultado', 'mudar_ajuste', 'cadastrar_preco',
] as const;

/** Mesmas chaves de `src/web/ajustes.ts` (o teste confere). */
export const CHAVES_AJUSTE = [
  'max_paralelo', 'limite_eco', 'rodadas_padrao', 'tamanho_max_assunto_kb', 'max_itens_rodada', 'max_ideias_debate', 'rodadas_diaria', 'contexto_dono',
] as const;

const GASTA = '💰 Gasta crédito da DeepSeek. ';
const ESPERA_PASSO_MS = 2000;
const ESPERA_MAX_S = 50;
// Maior id que a rota aceita: lê só o estado da sala, sem falas.
const SEM_FALAS = '?desde=999999999999999';
const CONSULTA_MAX_MS = 8 * 60_000;

type Resultado = { content: { type: 'text'; text: string }[]; isError?: boolean };
const resposta = (t: string, erro = false): Resultado => ({ content: [{ type: 'text', text: t }], ...(erro ? { isError: true } : {}) });

async function rodar(fn: () => Promise<unknown>): Promise<Resultado> {
  try {
    const r = await fn();
    return resposta(typeof r === 'string' ? r : JSON.stringify(r, null, 1));
  } catch (e) {
    return resposta(e instanceof ErroApi ? e.message : `erro inesperado: ${(e as Error).message}`, true);
  }
}

/** Lê a sala a cada 2 s até ela sair de `rodando`, chegarem `novas` falas depois de `desde`, ou acabar o tempo. */
export async function esperarSala(api: Api, id: number, op: { desde?: number; novas: number; segundos: number }, relogio: Relogio) {
  const fim = relogio.agora() + op.segundos * 1000;
  const desde = op.desde ?? ((await api.get<SalaComFalas>(`/api/salas/${id}`)).falas.at(-1)?.id ?? 0);
  for (;;) {
    const d = await api.get<SalaComFalas>(`/api/salas/${id}?desde=${desde}`);
    const restante = fim - relogio.agora();
    let motivo: string | null = null;
    if (d.sala.estado !== 'rodando') motivo = `a sala está ${d.sala.estado}${d.sala.motivoPausa ? ` (${d.sala.motivoPausa})` : ''}`;
    else if (d.falas.length >= op.novas) motivo = `chegaram ${d.falas.length} falas novas`;
    else if (restante <= 0) motivo = `tempo esgotado (${op.segundos} s) com a sala ainda rodando: chame de novo`;
    if (motivo) return { motivo, desdeFala: desde, ...formatarSala(d, false) };
    await relogio.dormir(Math.min(ESPERA_PASSO_MS, restante));
  }
}

type Consulta = {
  titulo: string; assuntos: { titulo: string; texto: string }[];
  membros?: { nome: string; papel: string; personalidade?: string; modelo?: string; raciocinio?: boolean }[]; rodadas?: number;
};

/**
 * Cria a sala, começa e lê a cada 2 s até ela sair de "rodando" e a síntese sair de "gerando" (pronta ou falhou).
 * Passou de 8 minutos: devolve o id e o estado para seguir com esperar_sala e ver_sintese.
 */
export async function consultarSala(api: Api, a: Consulta, relogio: Relogio) {
  const fim = relogio.agora() + CONSULTA_MAX_MS;
  const { id: salaId } = await api.post<{ id: number }>('/api/salas', { ...a, rodadas: a.rodadas ?? 2 });
  // Daqui em diante a sala existe (e pode gastar crédito): nenhum erro pode esconder o id.
  const PRAZO = Symbol('prazo');
  // O prazo vale antes de CADA chamada HTTP, não só entre as leituras.
  const http = <T>(f: () => Promise<T>): Promise<T> => (relogio.agora() >= fim ? Promise.reject(PRAZO) : f());
  const comId = (e: unknown, o: string) =>
    new ErroApi(e instanceof ErroApi ? e.status : 0, `falhou ${o} na sala ${salaId} (ela existe): ${e instanceof Error ? e.message : String(e)}. Continue com ver_sala ${salaId} / ver_sintese ${salaId}`);
  let ultimo: { estado: string; motivoPausa: string | null } = { estado: 'rodando', motivoPausa: null };
  try {
    await http(() => api.post(`/api/salas/${salaId}/iniciar`));
  } catch (e) {
    if (e !== PRAZO) throw comId(e, 'ao iniciar');
  }
  let falhas = 0;
  for (;;) {
    try {
      const { sala } = await http(() => api.get<SalaComFalas>(`/api/salas/${salaId}${SEM_FALAS}`));
      ultimo = { estado: sala.estado, motivoPausa: sala.motivoPausa };
      if (sala.estado !== 'rodando') {
        const e = await http(() => api.get<SinteseApi>(`/api/salas/${salaId}/sintese`));
        if (e.andamento !== 'gerando') {
          const custoUsd = (await http(() => api.get<ResumoSalaApi[]>('/api/salas'))).find((s) => s.id === salaId)?.custoUsd ?? null;
          // Só o fim das rodadas gera síntese sozinho: parada por falha ou eco volta sem ela.
          const sem = !e.sintese && !e.andamento ? { aviso: 'a sala parou sem síntese (veja motivoPausa e ver_sala); siga com iniciar_sala ou peça sintetizar_sala' } : {};
          return { salaId, ...ultimo, custoUsd, ...formatarSintese(e), ...sem };
        }
      }
      falhas = 0;
    } catch (e) {
      if (e !== PRAZO) {
        // Queda passageira (app reiniciando, 5xx): tenta de novo, até 3 seguidas.
        if (!(e instanceof ErroApi) || ++falhas >= 3) throw comId(e, 'ao acompanhar');
      }
    }
    const restante = fim - relogio.agora();
    if (restante <= 0) return { salaId, ...ultimo, aviso: 'passou de 8 minutos: continue com esperar_sala e ver_sintese usando o salaId' };
    await relogio.dormir(Math.min(ESPERA_PASSO_MS, restante));
  }
}

const id = (o: string) => z.number().int().positive().describe(o);
const ASSUNTOS = z.array(z.object({ titulo: z.string().min(1).max(200), texto: z.string().min(1) })).min(1);
const MEMBROS = z.array(z.object({
  nome: z.string().min(1).max(40),
  papel: z.string().min(1).max(300),
  personalidade: z.string().max(1000).optional(),
  modelo: z.string().optional(),
  raciocinio: z.boolean().optional(),
})).min(2).max(8);

export function criarServidorMcp(api: Api, relogio: Relogio = RELOGIO_REAL): McpServer {
  const s = new McpServer({ name: 'contraponto', version: '0.1.0' });
  const leitura = { readOnlyHint: true, openWorldHint: false };

  // ---- Salas
  s.registerTool('listar_salas', {
    description: 'Lista as salas (mais novas primeiro, até 50): id, título, estado, número de falas e gasto em US$.',
    annotations: leitura,
  }, async () => rodar(async () => formatarSalas(await api.get<ResumoSalaApi[]>('/api/salas'))));

  s.registerTool('criar_sala', {
    description: 'Cria uma sala PAUSADA (não começa a conversa nem gasta crédito). Sem `membros`, usa os 3 membros padrão. '
      + 'Modelo fora da lista do app vira o primeiro da lista. Depois use iniciar_sala.',
    inputSchema: {
      titulo: z.string().min(1).max(200),
      rodadas: z.number().int().min(1).max(50).optional().describe('padrão: o ajuste rodadas_padrao'),
      assuntos: ASSUNTOS,
      membros: MEMBROS.optional().describe('nomes diferentes entre si; omita para usar os 3 padrão'),
    },
  }, async (a) => rodar(async () => {
    const r = await api.post<{ id: number }>('/api/salas', a);
    return { id: r.id, estado: 'pausada', proximo: 'iniciar_sala (💰) para começar; ver_sala para conferir' };
  }));

  s.registerTool('ver_sala', {
    description: 'Estado, motivo da pausa, membros e falas de uma sala. Cada fala vem cortada em ~1.500 caracteres (completo: true traz inteira); '
      + 'no máximo 40 falas por chamada. Com desde_fala, traz só as falas de id maior (use ultimaFalaId para paginar).',
    inputSchema: { sala_id: id('id da sala'), desde_fala: z.number().int().min(0).optional(), completo: z.boolean().optional() },
    annotations: leitura,
  }, async ({ sala_id, desde_fala, completo }) => rodar(async () =>
    formatarSala(await api.get<SalaComFalas>(`/api/salas/${sala_id}${desde_fala ? `?desde=${desde_fala}` : ''}`), completo === true)));

  const acao = (nome: string, rota: string, descricao: string) =>
    s.registerTool(nome, { description: descricao, inputSchema: { sala_id: id('id da sala') } }, async ({ sala_id }) =>
      rodar(async () => {
        await api.post(`/api/salas/${sala_id}/${rota}`);
        const { sala } = await api.get<SalaComFalas>(`/api/salas/${sala_id}${SEM_FALAS}`);
        return { ok: true, estado: sala.estado, motivoPausa: sala.motivoPausa, rodadas: sala.rodadas };
      }));
  acao('iniciar_sala', 'iniciar', `${GASTA}Começa ou retoma a sala (cada fala é uma chamada paga). Acompanhe com esperar_sala.`);
  acao('pausar_sala', 'pausar', 'Pausa a sala; a fala que estiver no ar ainda chega e fica registrada.');
  acao('encerrar_sala', 'encerrar', 'Encerra a sala de vez (encerrada não volta a rodar). Se a sala ainda não tem síntese, ou se ela está desatualizada, encerrar gera uma (gasta um pouco de crédito da DeepSeek).');
  acao('mais_uma_rodada', 'mais-rodada', `${GASTA}Soma uma rodada à sala (máximo 50). Rodando, a rodada extra também é falada.`);

  s.registerTool('mandar_mensagem', {
    description: `${GASTA}Fala com a sala como o dono. "@Nome" no texto chama aquele membro para responder a seguir. `
      + 'Só gasta se a sala estiver rodando (pausada, a mensagem fica registrada para quando voltar).',
    inputSchema: { sala_id: id('id da sala'), texto: z.string().min(1).max(4000) },
  }, async ({ sala_id, texto }) => rodar(async () => {
    const f = await api.post<{ id: number }>(`/api/salas/${sala_id}/mensagem`, { texto });
    return { ok: true, falaId: f.id };
  }));

  s.registerTool('pular_membro', {
    description: 'Pula o membro cuja última fala falhou (a sala precisa estar pausada por essa falha). Use o salaMembroId de ver_sala.',
    inputSchema: { sala_id: id('id da sala'), sala_membro_id: id('salaMembroId do membro, de ver_sala') },
  }, async ({ sala_id, sala_membro_id }) => rodar(async () => {
    await api.post(`/api/salas/${sala_id}/pular`, { salaMembroId: sala_membro_id });
    return { ok: true };
  }));

  s.registerTool('esperar_sala', {
    description: `Espera (no máximo ${ESPERA_MAX_S} s, lendo a cada 2 s) até a sala sair de "rodando" ou chegarem \`novas\` falas `
      + 'depois de desde_fala, e devolve o que chegou. Sem desde_fala, conta a partir da última fala atual. Não gasta crédito.',
    inputSchema: {
      sala_id: id('id da sala'),
      desde_fala: z.number().int().min(0).optional(),
      novas: z.number().int().min(1).max(40).optional().describe('padrão 3'),
      segundos: z.number().int().min(1).max(ESPERA_MAX_S).optional().describe(`padrão ${ESPERA_MAX_S}`),
    },
    annotations: leitura,
  }, async ({ sala_id, desde_fala, novas, segundos }) => rodar(() =>
    esperarSala(api, sala_id, { desde: desde_fala, novas: novas ?? 3, segundos: segundos ?? ESPERA_MAX_S }, relogio)));

  // ---- Síntese e exportação
  s.registerTool('ver_sintese', {
    description: 'A síntese mais recente pronta da sala (acordos, divergências e veredito), o placar (nota de 0 a 10 e motivo de cada membro, '
      + 'quem ficou isolado), a média e o custo; andamento diz se há uma "gerando" ou se a última "falhou" (com o motivo).',
    inputSchema: { sala_id: id('id da sala') },
    annotations: leitura,
  }, async ({ sala_id }) => rodar(async () => formatarSintese(await api.get<SinteseApi>(`/api/salas/${sala_id}/sintese`))));

  s.registerTool('exportar_sala', {
    description: 'A sala inteira em Markdown (assuntos, membros, fio, síntese, placar e custo), cortada em 30.000 caracteres com aviso.',
    inputSchema: { sala_id: id('id da sala') },
    annotations: leitura,
  }, async ({ sala_id }) => rodar(async () => cortarExportacao(await api.texto(`/api/salas/${sala_id}/exportar`))));

  s.registerTool('sintetizar_sala', {
    description: `${GASTA}Pede uma síntese nova (relator + uma nota por membro), em segundo plano; vale também para sala encerrada. `
      + 'Erro 409 se já houver uma em andamento, 400 se a sala ainda não tem fala de membro. Leia com ver_sintese.',
    inputSchema: { sala_id: id('id da sala') },
  }, async ({ sala_id }) => rodar(async () => {
    await api.post(`/api/salas/${sala_id}/sintetizar`);
    return { ok: true, andamento: 'gerando', proximo: 'ver_sintese para ler quando ficar pronta' };
  }));

  s.registerTool('consultar_sala', {
    description: `${GASTA}Roda uma sala de ponta a ponta: cria (sem membros, os 3 padrão; rodadas padrão 2), começa, espera as rodadas `
      + 'e a síntese e devolve síntese, placar, custo e o salaId. Espera no máximo 8 minutos; se passar, devolve o salaId e o estado '
      + 'para seguir com esperar_sala e ver_sintese. Se o Claude Code cortar antes, aumente MCP_TOOL_TIMEOUT (ms) para pelo menos 540000.',
    inputSchema: {
      titulo: z.string().min(1).max(200),
      assuntos: ASSUNTOS,
      membros: MEMBROS.optional().describe('nomes diferentes entre si; omita para usar os 3 padrão'),
      rodadas: z.number().int().min(1).max(50).optional().describe('padrão 2'),
    },
  }, async (a) => rodar(() => consultarSala(api, a, relogio)));

  // ---- Rodada diária e acervo
  s.registerTool('enviar_itens', {
    description: 'Manda um lote de itens externos (sinais) para a próxima rodada diária. Item repetido (mesma origem e id_origem) é ignorado.',
    inputSchema: {
      origem: z.string().regex(/^[a-z0-9_-]{1,60}$/),
      itens: z.array(z.object({
        id_origem: z.string().min(1).max(200),
        titulo: z.string().min(1).max(500),
        fonte: z.string().max(100).optional(),
        tema: z.string().max(100).optional(),
        link: z.string().max(2000).optional(),
        resumo: z.string().max(2000).optional(),
        publicado_em: z.string().optional().describe('data ISO 8601'),
      })).min(1).max(2000),
    },
  }, async (a) => rodar(() => api.post('/api/entrada/itens', a)));

  s.registerTool('disparar_rodada_diaria', {
    description: `${GASTA}Dispara a rodada do dia (triagem, brainstorm, debates e curador, em segundo plano). Se a de hoje já existe, devolve a existente sem gastar.`,
  }, async () => rodar(async () => {
    const r = await api.post<RodadaApi & { nova: boolean }>('/api/rodadas/diaria');
    return { nova: r.nova, ...formatarRodada(r) };
  }));

  s.registerTool('ver_ultima_rodada', {
    description: 'A rodada diária mais recente: estado, fios de debate, notas e relatório (texto cortado em 4.000 caracteres).',
    annotations: leitura,
  }, async () => rodar(async () => formatarRodada(await api.get<RodadaApi>('/api/rodadas/ultima'))));

  s.registerTool('ver_acervo', {
    description: 'Resumo do mapa de ideias: id, título, estado, força e ligações (até 150 ideias, as mais fortes primeiro).',
    annotations: leitura,
  }, async () => rodar(async () => formatarAcervo(await api.get<GrafoApi>('/api/acervo'))));

  s.registerTool('ver_ideia', {
    description: 'Detalhe de uma ideia do acervo: descrição, teste sugerido, histórico (últimos 30 eventos), itens de origem e ligações.',
    inputSchema: { ideia_id: id('id da ideia') },
    annotations: leitura,
  }, async ({ ideia_id }) => rodar(async () => formatarIdeia(await api.get<IdeiaApi>(`/api/ideias/${ideia_id}`))));

  s.registerTool('registrar_resultado', {
    description: 'Registra o resultado de um teste de ideia feito no mundo real. efeito: reforca (+2 de força), contesta (-2) ou mata (a ideia morre).',
    inputSchema: { ideia_id: id('id da ideia'), texto: z.string().min(1).max(2000), efeito: z.enum(['reforca', 'contesta', 'mata']) },
  }, async ({ ideia_id, texto, efeito }) => rodar(() => api.post(`/api/ideias/${ideia_id}/resultado`, { texto, efeito })));

  // ---- Diagnóstico
  s.registerTool('saude', {
    description: 'O app está no ar, o banco responde e quais migrações foram aplicadas.',
    annotations: leitura,
  }, async () => rodar(async () => {
    const r = await api.saude();
    if (!r.ok) return { app: 'no ar', banco: `sem resposta (/saude deu ${r.status})` };
    const d = await api.get<{ migracoes: string[] }>('/api/diagnostico');
    return { app: 'no ar', banco: 'respondendo', migracoes: d.migracoes };
  }));

  s.registerTool('diagnostico', {
    description: 'Salas rodando e pausadas (com motivo), falas que falharam nos últimos 7 dias, gasto por dia e modelo nos últimos 7 dias, '
      + 'chamadas à DeepSeek em andamento e migrações aplicadas.',
    annotations: leitura,
  }, async () => rodar(() => api.get('/api/diagnostico')));

  // ---- Configuração
  s.registerTool('ver_ajustes', {
    description: 'Todos os ajustes: max_paralelo, limite_eco, rodadas_padrao, tamanho_max_assunto_kb, max_itens_rodada, max_ideias_debate, rodadas_diaria e contexto_dono.',
    annotations: leitura,
  }, async () => rodar(() => api.get('/api/ajustes')));

  s.registerTool('mudar_ajuste', {
    description: 'Muda um ajuste. Intervalos: max_paralelo 1–10 (vale em até 30 s), limite_eco 0,1–1, rodadas_padrao 1–50, tamanho_max_assunto_kb 1–1024, '
      + 'max_itens_rodada 1–40, max_ideias_debate 1–8, rodadas_diaria 1–6; contexto_dono é texto de até 20.000 caracteres.',
    inputSchema: { chave: z.enum(CHAVES_AJUSTE), valor: z.union([z.number(), z.string()]) },
  }, async ({ chave, valor }) => rodar(() => api.put('/api/ajustes', { [chave]: valor })));

  s.registerTool('ver_precos', {
    description: 'Tabela de preços (US$ por milhão de tokens, preço de PICO = tabela cheia; o app cobra metade fora do pico), com a data de vigência.',
    annotations: leitura,
  }, async () => rodar(() => api.get('/api/precos')));

  s.registerTool('cadastrar_preco', {
    description: 'Cadastra o preço de um modelo, vigente a partir de agora. Valores em US$ por milhão de tokens, preço de PICO (tabela cheia).',
    inputSchema: {
      modelo: z.string().min(1).max(100),
      entrada: z.number().min(0),
      entrada_cache: z.number().min(0),
      saida: z.number().min(0),
    },
  }, async ({ modelo, entrada, entrada_cache, saida }) =>
    rodar(() => api.post('/api/precos', { modelo, entrada, entradaCache: entrada_cache, saida })));

  return s;
}
