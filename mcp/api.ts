// Camada fina entre as ferramentas e a API HTTP do app. O `fetch` é injetável para teste.
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class ErroApi extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem);
  }
}

export type Api = {
  get<T = unknown>(caminho: string): Promise<T>;
  post<T = unknown>(caminho: string, corpo?: unknown): Promise<T>;
  put<T = unknown>(caminho: string, corpo: unknown): Promise<T>;
  /** GET que devolve o corpo como texto (ex.: o Markdown da exportação), com os mesmos erros traduzidos. */
  texto(caminho: string): Promise<string>;
  /** GET /saude: diz se o app e o banco responderam, sem lançar por status. */
  saude(): Promise<{ ok: boolean; status: number }>;
};

export const SEM_TOKEN = 'defina CONTRAPONTO_TOKEN (o OPERADOR_TOKEN do app) no ambiente do Claude Code';
export const URL_PADRAO = 'http://localhost:3000';

// Variável vazia ou que o Claude Code não expandiu (ainda com `${`) conta como ausente.
const valor = (v: string | undefined) => {
  const t = v?.trim() ?? '';
  return !t || t.startsWith('${') ? null : t;
};
export const lerToken = (v: string | undefined): string | null => valor(v);
export const lerUrl = (v: string | undefined): string => valor(v) ?? URL_PADRAO;

export function criarApi(op: { url: string; token: string | null; fetch?: Fetch; tempoMs?: number }): Api {
  const base = op.url.replace(/\/+$/, '');
  const f: Fetch = op.fetch ?? ((u, i) => fetch(u, i));
  const tempo = op.tempoMs ?? 30_000;

  async function chamar(metodo: string, caminho: string, corpo?: unknown): Promise<Response> {
    if (!op.token) throw new ErroApi(0, SEM_TOKEN);
    const headers: Record<string, string> = { authorization: `Bearer ${op.token}` };
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    try {
      return await f(base + caminho, {
        method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: AbortSignal.timeout(tempo),
      });
    } catch (e) {
      throw new ErroApi(0, `o app não respondeu em ${base}: ${(e as Error).message}`);
    }
  }

  async function pedirTexto(metodo: string, caminho: string, corpo?: unknown): Promise<{ texto: string; dado: unknown }> {
    const r = await chamar(metodo, caminho, corpo);
    const texto = await r.text();
    let dado: unknown = texto;
    try {
      dado = texto ? JSON.parse(texto) : null;
    } catch {
      // resposta em texto puro (ex.: o 401 do login, o Markdown da exportação)
    }
    if (r.ok) return { texto, dado };
    const erroJson = dado && typeof dado === 'object' && 'erro' in dado ? String((dado as { erro: unknown }).erro) : '';
    if (r.status === 401) {
      throw new ErroApi(401, 'token recusado (401): confira se CONTRAPONTO_TOKEN é igual ao OPERADOR_TOKEN do app e se o app tem OPERADOR_TOKEN definido');
    }
    if (r.status === 404) throw new ErroApi(404, erroJson || `não encontrado: ${metodo} ${caminho}`);
    const detalhe = erroJson || (typeof dado === 'string' && dado ? dado.slice(0, 300) : 'sem detalhe');
    throw new ErroApi(r.status, `${r.status}: ${detalhe}`);
  }
  const pedir = async <T>(metodo: string, caminho: string, corpo?: unknown) => (await pedirTexto(metodo, caminho, corpo)).dado as T;

  return {
    get: (caminho) => pedir('GET', caminho),
    post: (caminho, corpo) => pedir('POST', caminho, corpo),
    put: (caminho, corpo) => pedir('PUT', caminho, corpo),
    texto: async (caminho) => (await pedirTexto('GET', caminho)).texto,
    async saude() {
      const r = await chamar('GET', '/saude');
      await r.text();
      return { ok: r.ok, status: r.status };
    },
  };
}
