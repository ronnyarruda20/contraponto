import { Semaforo } from './semaforo.js';

export type Mensagem = { role: 'system' | 'user' | 'assistant'; content: string };
export type Uso = { entrada: number; entradaCache: number; saida: number; raciocinio: number };
export type Pedido = {
  modelo: string;
  mensagens: Mensagem[];
  raciocinio: boolean;
  temperatura?: number | null;
  maxTokens: number;
  json?: boolean;
};
export type Resposta = { texto: string; uso: Uso; cortada: boolean };
export type Motivo = 'sem_saldo' | 'chave_invalida' | 'limite' | 'api' | 'rede' | 'vazia';

/** O aviso em português de cada falha: o mesmo texto na fala, na pausa da sala e na síntese. */
export const AVISO: Record<Motivo, string> = {
  sem_saldo: 'sem saldo na DeepSeek',
  chave_invalida: 'chave da DeepSeek recusada',
  limite: 'DeepSeek ocupada depois de 3 tentativas',
  api: 'erro na API da DeepSeek',
  rede: 'sem conexão com a DeepSeek',
  vazia: 'a DeepSeek devolveu resposta vazia',
};

export class ErroDeepSeek extends Error {
  constructor(public motivo: Motivo, detalhe: string, public repete: boolean) {
    super(`${motivo}: ${detalhe}`);
  }
}

const URL_PADRAO = 'https://api.deepseek.com/chat/completions';
const TENTATIVAS = 3;

export function lerUso(u: unknown): Uso {
  const x = (u ?? {}) as Record<string, any>;
  const prompt = Number(x.prompt_tokens ?? 0);
  const cache = Number(x.prompt_cache_hit_tokens ?? 0);
  return {
    entrada: Math.max(0, prompt - cache),
    entradaCache: cache,
    saida: Number(x.completion_tokens ?? 0),
    raciocinio: Number(x.completion_tokens_details?.reasoning_tokens ?? 0),
  };
}

export const USO_ZERO: Uso = { entrada: 0, entradaCache: 0, saida: 0, raciocinio: 0 };

export const somarUso = (a: Uso, b: Uso): Uso => ({
  entrada: a.entrada + b.entrada,
  entradaCache: a.entradaCache + b.entradaCache,
  saida: a.saida + b.saida,
  raciocinio: a.raciocinio + b.raciocinio,
});

const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export function criarCliente(op: {
  chave: string;
  limite: () => number;
  fetch?: typeof fetch;
  url?: string;
  esperaBase?: number;
}) {
  const f = op.fetch ?? fetch;
  const url = op.url ?? URL_PADRAO;
  const base = op.esperaBase ?? 1000;
  const fila = new Semaforo(op.limite);

  async function umaVez(p: Pedido): Promise<Resposta> {
    const corpo: Record<string, unknown> = {
      model: p.modelo,
      messages: p.mensagens,
      max_tokens: p.maxTokens,
      thinking: { type: p.raciocinio ? 'enabled' : 'disabled' },
    };
    if (p.temperatura != null && !p.raciocinio) corpo.temperature = p.temperatura;
    if (p.json) corpo.response_format = { type: 'json_object' };
    let r: Response;
    try {
      r = await f(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${op.chave}` },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(p.raciocinio ? 240_000 : 90_000),
      });
    } catch (e) {
      throw new ErroDeepSeek('rede', String((e as Error).message), true);
    }
    if (!r.ok) {
      const d = `${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`;
      if (r.status === 401) throw new ErroDeepSeek('chave_invalida', d, false);
      if (r.status === 402) throw new ErroDeepSeek('sem_saldo', d, false);
      if (r.status === 429 || r.status === 503) throw new ErroDeepSeek('limite', d, true);
      throw new ErroDeepSeek('api', d, r.status >= 500);
    }
    const j = (await r.json()) as any;
    const escolha = j.choices?.[0];
    return {
      texto: String(escolha?.message?.content ?? '').trim(),
      uso: lerUso(j.usage),
      cortada: escolha?.finish_reason === 'length',
    };
  }

  async function chamar(p: Pedido): Promise<Resposta> {
    return fila.usar(async () => {
      let pedido = p;
      let dobrou = false;
      let uso: Uso = { ...USO_ZERO };
      for (let t = 1; ; t++) {
        try {
          const r = await umaVez(pedido);
          uso = somarUso(uso, r.uso);
          if ((r.cortada || !r.texto) && !dobrou) {
            dobrou = true;
            pedido = { ...p, maxTokens: p.maxTokens * 2 };
            continue;
          }
          if (!r.texto) throw new ErroDeepSeek('vazia', 'resposta vazia duas vezes', false);
          return { ...r, uso };
        } catch (e) {
          if (!(e instanceof ErroDeepSeek) || !e.repete || t >= TENTATIVAS) throw e;
          await dormir(base * 2 ** (t - 1));
        }
      }
    });
  }

  return { chamar, emUso: () => fila.emUso };
}
