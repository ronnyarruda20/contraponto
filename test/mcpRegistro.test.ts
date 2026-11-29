// O registro do MCP no Claude Code: sem segredo nem domínio, e permissões batendo com as ferramentas.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GASTAM, LEITURA, MUDAM } from '../mcp/ferramentas.js';

const ler = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const SERVIDORES = ['contraponto', 'contraponto-prod'];

describe('registro no Claude Code', () => {
  it('.mcp.json: só localhost como padrão e token vindo do ambiente', () => {
    const texto = readFileSync('.mcp.json', 'utf8');
    expect(ler('.mcp.json')).toEqual({
      mcpServers: {
        contraponto: {
          command: 'npx',
          args: ['tsx', 'mcp/servidor.ts'],
          env: { CONTRAPONTO_URL: '${CONTRAPONTO_URL:-http://localhost:3000}', CONTRAPONTO_TOKEN: '${CONTRAPONTO_TOKEN:-}' },
        },
      },
    });
    expect(texto.match(/https?:\/\/[^\s"}]+/g)).toEqual(['http://localhost:3000']);
  });

  it('.claude/settings.json: leitura liberada, o resto pede confirmação, nos dois servidores', () => {
    const { permissions } = ler('.claude/settings.json');
    const nomes = (lista: readonly string[]) => SERVIDORES.flatMap((s) => lista.map((t) => `mcp__${s}__${t}`));
    expect(permissions.allow).toEqual(nomes(LEITURA));
    expect(permissions.ask).toEqual(nomes([...GASTAM, ...MUDAM]));
  });
});
