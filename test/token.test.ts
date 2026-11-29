import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { exigirToken } from '../src/web/token.js';

const TOKEN = 't'.repeat(40);
const app = new Hono();
app.use('/x', exigirToken(TOKEN));
app.get('/x', (c) => c.text('ok'));

describe('exigirToken', () => {
  it('aceita só o Bearer certo', async () => {
    expect((await app.request('/x')).status).toBe(401);
    expect((await app.request('/x', { headers: { authorization: 'Bearer errado' } })).status).toBe(401);
    expect((await app.request('/x', { headers: { authorization: TOKEN } })).status).toBe(401);
    expect(await (await app.request('/x', { headers: { authorization: `Bearer ${TOKEN}` } })).text()).toBe('ok');
  });
});
