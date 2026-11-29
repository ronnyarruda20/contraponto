// Ponto de entrada do MCP (stdio). stdout é o protocolo: nada de console.log aqui.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { criarApi, lerToken, lerUrl } from './api.js';
import { criarServidorMcp } from './ferramentas.js';

const api = criarApi({ url: lerUrl(process.env.CONTRAPONTO_URL), token: lerToken(process.env.CONTRAPONTO_TOKEN) });
await criarServidorMcp(api).connect(new StdioServerTransport());
