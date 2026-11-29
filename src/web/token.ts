import { createHash, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';

const resumo = (s: string) => createHash('sha256').update(s).digest();

/** Bearer token comparado em tempo constante (o hash iguala os tamanhos). */
export function exigirToken(token: string): MiddlewareHandler {
  const alvo = resumo(token);
  return async (c, next) => {
    const h = c.req.header('authorization') ?? '';
    const dado = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!dado || !timingSafeEqual(resumo(dado), alvo)) return c.json({ erro: 'token inválido' }, 401);
    await next();
  };
}
