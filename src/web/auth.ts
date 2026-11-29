import bcrypt from 'bcryptjs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { conferirBearer } from './token.js';

const HORA = 3_600_000;
const MAX_ERROS = 5;

// Em produção o app roda atrás de um proxy que ACRESCENTA o IP do cliente ao
// X-Forwarded-For (ou sobrescreve o cabeçalho). Por isso o IP confiável é o último
// valor, não o primeiro, que o próprio cliente pode forjar.
function ipDoCliente(c: Context): string {
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const partes = xff.split(',').map((p) => p.trim()).filter(Boolean);
    if (partes.length) return partes[partes.length - 1];
  }
  try {
    return getConnInfo(c).remote.address ?? 'local';
  } catch {
    return 'local'; // sem socket (ex.: app.request nos testes)
  }
}

export function criarAuth(
  cfg: { senhaHash: string; segredo: string; seguro: boolean; operadorToken?: string | null },
  agora: () => number = Date.now,
) {
  const erros = new Map<string, number[]>();
  // Token de operador: não passa pelo limite de erros do login (token errado é só 401).
  const ehOperador: (c: Context) => boolean = cfg.operadorToken ? conferirBearer(cfg.operadorToken) : () => false;
  const rotas = new Hono();

  rotas.post('/entrar', async (c) => {
    const ip = ipDoCliente(c);
    // Reserva a tentativa ANTES do await: requisições concorrentes veem a contagem certa.
    const reservas = (erros.get(ip) ?? []).filter((t) => agora() - t < HORA);
    if (reservas.length >= MAX_ERROS) {
      erros.set(ip, reservas);
      return c.text('Muitas tentativas. Tente de novo em uma hora.', 429);
    }
    const reserva = agora();
    reservas.push(reserva);
    erros.set(ip, reservas);

    const corpo = await c.req.parseBody();
    const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
    if (!(await bcrypt.compare(senha, cfg.senhaHash))) {
      return c.redirect('/entrar?erro=1', 303); // a reserva fica contada
    }
    erros.delete(ip); // sucesso zera o histórico deste IP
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
    // O token vale como sessão só na API: página continua pedindo a senha.
    if (c.req.path.startsWith('/api/') && ehOperador(c)) return next();
    const sessao = await getSignedCookie(c, cfg.segredo, 'sessao');
    if (!sessao) {
      if (c.req.path.startsWith('/api/') || c.req.method !== 'GET') return c.text('não autenticado', 401);
      return c.redirect('/entrar', 303);
    }
    await next();
  };

  return { rotas, exigir, ehOperador };
}
