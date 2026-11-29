import bcrypt from 'bcryptjs';
import { Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';

const HORA = 3_600_000;
const MAX_ERROS = 5;

export function criarAuth(cfg: { senhaHash: string; segredo: string; seguro: boolean }, agora: () => number = Date.now) {
  const erros = new Map<string, number[]>();
  const rotas = new Hono();

  rotas.post('/entrar', async (c) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0].trim() || 'local';
    const recentes = (erros.get(ip) ?? []).filter((t) => agora() - t < HORA);
    if (recentes.length >= MAX_ERROS) return c.text('Muitas tentativas. Tente de novo em uma hora.', 429);
    const corpo = await c.req.parseBody();
    const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
    if (!(await bcrypt.compare(senha, cfg.senhaHash))) {
      erros.set(ip, [...recentes, agora()]);
      return c.redirect('/entrar?erro=1', 303);
    }
    erros.delete(ip);
    await setSignedCookie(c, 'sessao', String(agora()), cfg.segredo, {
      httpOnly: true, secure: cfg.seguro, sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 30,
    });
    return c.redirect('/', 303);
  });

  rotas.post('/sair', (c) => {
    deleteCookie(c, 'sessao', { path: '/' });
    return c.redirect('/entrar', 303);
  });

  const exigir: MiddlewareHandler = async (c, next) => {
    const sessao = await getSignedCookie(c, cfg.segredo, 'sessao');
    if (!sessao) {
      if (c.req.path.startsWith('/api/') || c.req.method !== 'GET') return c.text('não autenticado', 401);
      return c.redirect('/entrar', 303);
    }
    await next();
  };

  return { rotas, exigir };
}
