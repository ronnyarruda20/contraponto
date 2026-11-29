import bcrypt from 'bcryptjs';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { criarAuth } from '../src/web/auth.js';

const hash = bcrypt.hashSync('certa', 4);

function app(agora = () => Date.now()) {
  const { rotas, exigir } = criarAuth({ senhaHash: hash, segredo: 's'.repeat(32), seguro: false }, agora);
  const a = new Hono();
  a.route('/', rotas);
  a.use('/painel', exigir);
  a.use('/api/*', exigir);
  a.get('/painel', (c) => c.text('dentro'));
  a.get('/api/x', (c) => c.text('dados'));
  return a;
}

const entrar = (a: Hono, senha: string, ip = '1.1.1.1') =>
  a.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha }), headers: { 'x-forwarded-for': ip } });

describe('login', () => {
  it('sem sessão: página redireciona, API dá 401', async () => {
    const a = app();
    expect((await a.request('/painel')).headers.get('location')).toBe('/entrar');
    expect((await a.request('/api/x')).status).toBe(401);
  });

  it('senha certa dá cookie HttpOnly que abre a página', async () => {
    const a = app();
    const r = await entrar(a, 'certa');
    expect(r.status).toBe(303);
    const cookie = r.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const dentro = await a.request('/painel', { headers: { cookie: cookie.split(';')[0] } });
    expect(await dentro.text()).toBe('dentro');
  });

  it('cookie adulterado não entra', async () => {
    const a = app();
    const r = await a.request('/api/x', { headers: { cookie: 'sessao=123.assinaturafalsa' } });
    expect(r.status).toBe(401);
  });

  it('5 erros por IP por hora bloqueiam, outro IP segue livre, e a janela expira', async () => {
    let t = 0;
    const a = app(() => t);
    for (let i = 0; i < 5; i++) expect((await entrar(a, 'errada')).headers.get('location')).toBe('/entrar?erro=1');
    expect((await entrar(a, 'certa')).status).toBe(429);
    expect((await entrar(a, 'certa', '2.2.2.2')).status).toBe(303);
    t = 3_600_001;
    expect((await entrar(a, 'certa')).status).toBe(303);
  });

  it('IP é o último X-Forwarded-For: trocar a primeira entrada não burla o limite', async () => {
    const a = app();
    const xff = (primeiro: string) => ({ 'x-forwarded-for': `${primeiro}, 1.1.1.1` });
    for (let i = 0; i < 5; i++) {
      const r = await a.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'errada' }), headers: xff(`9.9.9.${i}`) });
      expect(r.headers.get('location')).toBe('/entrar?erro=1');
    }
    const r = await a.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'certa' }), headers: xff('9.9.9.99') });
    expect(r.status).toBe(429);
  });

  it('tentativas concorrentes não furam o limite', async () => {
    const a = app();
    const rs = await Promise.all(Array.from({ length: 6 }, () => entrar(a, 'errada')));
    const erradas = rs.filter((r) => r.status === 303 && r.headers.get('location') === '/entrar?erro=1');
    const bloqueadas = rs.filter((r) => r.status === 429);
    expect(erradas).toHaveLength(5);
    expect(bloqueadas.length).toBeGreaterThanOrEqual(1);
    expect((await entrar(a, 'certa')).status).toBe(429);
  });

  it('login certo após 4 erros funciona e zera o contador', async () => {
    const a = app();
    for (let i = 0; i < 4; i++) await entrar(a, 'errada');
    const r = await entrar(a, 'certa');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/');
    for (let i = 0; i < 5; i++) expect((await entrar(a, 'errada')).headers.get('location')).toBe('/entrar?erro=1');
    expect((await entrar(a, 'certa')).status).toBe(429);
  });
});
