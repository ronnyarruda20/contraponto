import { createHash, timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';

const resumo = (s: string) => createHash('sha256').update(s).digest();

/** Confere `Authorization: Bearer <token>` em tempo constante (o hash iguala os tamanhos). */
export function conferirBearer(token: string): (c: Context) => boolean {
  const alvo = resumo(token);
  return (c) => {
    const h = c.req.header('authorization') ?? '';
    const dado = h.startsWith('Bearer ') ? h.slice(7) : '';
    return dado !== '' && timingSafeEqual(resumo(dado), alvo);
  };
}

/** Middleware: sem o Bearer certo, 401. */
export function exigirToken(token: string): MiddlewareHandler {
  const confere = conferirBearer(token);
  return async (c, next) => {
    if (!confere(c)) return c.json({ erro: 'token inválido' }, 401);
    await next();
  };
}
