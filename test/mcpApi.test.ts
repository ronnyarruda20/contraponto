import { describe, expect, it } from 'vitest';
import { criarApi, ErroApi, lerToken, lerUrl, SEM_TOKEN, type Fetch } from '../mcp/api.js';

type Chamada = { url: string; metodo: string; headers: Record<string, string>; corpo: string | undefined };

function fetchFalso(responder: (c: Chamada) => Response | Error) {
  const chamadas: Chamada[] = [];
  const f: Fetch = async (url, init = {}) => {
    const c = { url, metodo: String(init.method), headers: init.headers as Record<string, string>, corpo: init.body as string | undefined };
    chamadas.push(c);
    const r = responder(c);
    if (r instanceof Error) throw r;
    return r;
  };
  return { f, chamadas };
}
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const erroDe = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e as ErroApi; }
  throw new Error('não lançou');
};

describe('mcp/api', () => {
  it('manda o Bearer, junta a URL sem barra dupla e serializa o corpo', async () => {
    const { f, chamadas } = fetchFalso(() => json({ id: 7 }, 201));
    const api = criarApi({ url: 'http://app.teste/', token: 'tok', fetch: f });
    expect(await api.post('/api/salas', { titulo: 'x' })).toEqual({ id: 7 });
    expect(chamadas[0]).toMatchObject({ url: 'http://app.teste/api/salas', metodo: 'POST', corpo: '{"titulo":"x"}' });
    expect(chamadas[0].headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    await api.get('/api/acervo');
    expect(chamadas[1].headers).toEqual({ authorization: 'Bearer tok' });
    expect(chamadas[1].corpo).toBeUndefined();
  });

  it('sem token, nada sai e o erro diz para definir CONTRAPONTO_TOKEN', async () => {
    const { f, chamadas } = fetchFalso(() => json({}));
    const api = criarApi({ url: 'http://app.teste', token: null, fetch: f });
    expect((await erroDe(api.get('/api/salas'))).message).toBe(SEM_TOKEN);
    expect((await erroDe(api.saude())).message).toBe(SEM_TOKEN);
    expect(chamadas).toHaveLength(0);
  });

  it('traduz os erros: 401, 404, 400 com { erro }, texto puro e app fora do ar', async () => {
    const respostas: Record<string, Response | Error> = {
      '/a': new Response('não autenticado', { status: 401 }),
      '/b': json({ erro: 'sala não encontrada' }, 404),
      '/c': new Response('404 Not Found', { status: 404 }),
      '/d': json({ erro: 'Os membros precisam de nomes diferentes.' }, 400),
      '/e': new Response('Internal Server Error', { status: 500 }),
      '/f': new TypeError('fetch failed'),
    };
    const { f } = fetchFalso((c) => respostas[new URL(c.url).pathname]);
    const api = criarApi({ url: 'http://app.teste', token: 'tok', fetch: f });
    const e401 = await erroDe(api.get('/a'));
    expect([e401.status, e401.message]).toEqual([401, expect.stringMatching(/CONTRAPONTO_TOKEN.*OPERADOR_TOKEN/)]);
    expect((await erroDe(api.get('/b'))).message).toBe('sala não encontrada');
    expect((await erroDe(api.get('/c'))).message).toBe('não encontrado: GET /c');
    expect((await erroDe(api.post('/d', {}))).message).toBe('400: Os membros precisam de nomes diferentes.');
    expect((await erroDe(api.get('/e'))).message).toBe('500: Internal Server Error');
    const rede = await erroDe(api.get('/f'));
    expect([rede.status, rede.message]).toEqual([0, 'o app não respondeu em http://app.teste: fetch failed']);
  });

  it('texto devolve o corpo cru (mesmo que pareça JSON) e traduz os erros igual', async () => {
    const respostas: Record<string, Response> = {
      '/md': new Response('# Sala\n\n{"a":1}', { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8' } }),
      '/json': json({ a: 1 }),
      '/nada': json({ erro: 'sala não encontrada' }, 404),
    };
    const { f, chamadas } = fetchFalso((c) => respostas[new URL(c.url).pathname]);
    const api = criarApi({ url: 'http://app.teste', token: 'tok', fetch: f });
    expect(await api.texto('/md')).toBe('# Sala\n\n{"a":1}');
    expect(await api.texto('/json')).toBe('{"a":1}');
    expect((await erroDe(api.texto('/nada'))).message).toBe('sala não encontrada');
    expect(chamadas[0]).toMatchObject({ metodo: 'GET', headers: { authorization: 'Bearer tok' } });
  });

  it('saude não lança por status: devolve ok e o código', async () => {
    const { f } = fetchFalso(() => json({ ok: false }, 503));
    expect(await criarApi({ url: 'http://app.teste', token: 'tok', fetch: f }).saude()).toEqual({ ok: false, status: 503 });
  });

  it('variável vazia ou não expandida pelo Claude Code conta como ausente', () => {
    expect(lerToken(undefined)).toBeNull();
    expect(lerToken('  ')).toBeNull();
    expect(lerToken('${CONTRAPONTO_TOKEN}')).toBeNull();
    expect(lerToken(' abc ')).toBe('abc');
    expect(lerUrl('')).toBe('http://localhost:3000');
    expect(lerUrl('${CONTRAPONTO_URL}')).toBe('http://localhost:3000');
    expect(lerUrl('http://127.0.0.1:4000')).toBe('http://127.0.0.1:4000');
  });
});
