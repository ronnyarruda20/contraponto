// Ferramentas do MCP de operação: cada uma chama uma rota do app e devolve JSON em tamanho controlado.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ErroApi, type Api } from './api.js';
import {
  formatarAcervo, formatarIdeia, formatarRodada, formatarSala, formatarSalas,
  type GrafoApi, type IdeiaApi, type ResumoSalaApi, type RodadaApi, type SalaComFalas,
} from './formato.js';

export type Relogio = { agora: () => number; dormir: (ms: number) => Promise<void> };
const RELOGIO_REAL: Relogio = { agora: Date.now, dormir: (ms) => new Promise((ok) => setTimeout(ok, ms)) };

/** Só leem: o .claude/settings.json libera estas sem perguntar. */
export const LEITURA = [
  'listar_salas', 'ver_sala', 'esperar_sala', 'ver_ultima_rodada', 'ver_acervo', 'ver_ideia',
  'saude', 'diagnostico', 'ver_ajustes', 'ver_precos',
] as const;
/** Gastam crédito da DeepSeek: a descrição começa com 💰. */
export const GASTAM = ['iniciar_sala', 'mais_uma_rodada', 'mandar_mensagem', 'disparar_rodada_diaria'] as const;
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

const id = (o: string) => z.number().int().positive().describe(o);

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
      assuntos: z.array(z.object({ titulo: z.string().min(1).max(200), texto: z.string().min(1) })).min(1),
      membros: z.array(z.object({
        nome: z.string().min(1).max(40),
        papel: z.string().min(1).max(300),
        personalidade: z.string().max(1000).optional(),
        modelo: z.string().optional(),
        raciocinio: z.boolean().optional(),
      })).min(2).max(8).optional().describe('nomes diferentes entre si; omita para usar os 3 padrão'),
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
  acao('encerrar_sala', 'encerrar', 'Encerra a sala de vez (encerrada não volta a rodar).');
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
