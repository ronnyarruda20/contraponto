// O servidor MCP de verdade, num processo próprio, falando por stdio.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { GASTAM, LEITURA, MUDAM } from '../mcp/ferramentas.js';

describe('mcp/servidor.ts', () => {
  it('sobe por stdio, lista as 26 ferramentas e, sem token, pede CONTRAPONTO_TOKEN', async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] != null));
    const transporte = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'mcp/servidor.ts'],
      cwd: process.cwd(),
      env: { ...env, CONTRAPONTO_URL: 'http://127.0.0.1:9', CONTRAPONTO_TOKEN: '' },
      stderr: 'pipe',
    });
    const c = new Client({ name: 'teste', version: '0.0.0' });
    await c.connect(transporte);
    try {
      const { tools } = await c.listTools();
      expect(tools.map((x) => x.name).sort()).toEqual([...LEITURA, ...GASTAM, ...MUDAM].sort());
      const r = await c.callTool({ name: 'listar_salas', arguments: {} });
      expect(r.isError).toBe(true);
      expect((r.content as { text: string }[])[0].text).toMatch(/^defina CONTRAPONTO_TOKEN/);
    } finally {
      await c.close();
    }
  }, 30_000);
});
