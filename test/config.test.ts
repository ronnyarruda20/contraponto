import { describe, expect, it } from 'vitest';
import { lerConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgres://x',
  DEEPSEEK_API_KEY: 'k',
  SENHA_HASH_B64: Buffer.from('$2a$12$abc').toString('base64'),
  SEGREDO_SESSAO: 'a'.repeat(32),
};

describe('lerConfig', () => {
  it('lê tudo e aplica padrões', () => {
    const c = lerConfig(base);
    expect(c.senhaHash).toBe('$2a$12$abc');
    expect(c.porta).toBe(3000);
    expect(c.cookieSeguro).toBe(true);
    expect(c.modelos).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
  });

  it('acusa todas as variáveis que faltam de uma vez', () => {
    expect(() => lerConfig({})).toThrow(/DATABASE_URL.*DEEPSEEK_API_KEY.*SENHA_HASH_B64.*SEGREDO_SESSAO/);
  });

  it('recusa segredo de sessão curto', () => {
    expect(() => lerConfig({ ...base, SEGREDO_SESSAO: 'curto' })).toThrow(/32/);
  });

  it('COOKIE_SEGURO=0 desliga o Secure e MODELOS é lido em lista', () => {
    const c = lerConfig({ ...base, COOKIE_SEGURO: '0', MODELOS: ' a , b ' });
    expect(c.cookieSeguro).toBe(false);
    expect(c.modelos).toEqual(['a', 'b']);
  });

  it('DEEPSEEK_URL é opcional, aparada, e só aceita http(s)', () => {
    expect(lerConfig(base).deepseekUrl).toBeNull();
    expect(lerConfig({ ...base, DEEPSEEK_URL: '  http://localhost:9000/chat \n' }).deepseekUrl).toBe('http://localhost:9000/chat');
    expect(lerConfig({ ...base, DEEPSEEK_URL: '   ' }).deepseekUrl).toBeNull();
    expect(() => lerConfig({ ...base, DEEPSEEK_URL: 'ftp://x' })).toThrow(/DEEPSEEK_URL/);
    expect(() => lerConfig({ ...base, DEEPSEEK_URL: 'http://' })).toThrow(/DEEPSEEK_URL/);
  });

  it('ENTRADA_TOKEN é opcional, mas curto é recusado', () => {
    expect(lerConfig(base).entradaToken).toBeNull();
    expect(lerConfig({ ...base, ENTRADA_TOKEN: 't'.repeat(32) }).entradaToken).toBe('t'.repeat(32));
    expect(() => lerConfig({ ...base, ENTRADA_TOKEN: 'curto' })).toThrow(/ENTRADA_TOKEN/);
    expect(lerConfig({ ...base, ENTRADA_TOKEN: `${'t'.repeat(32)} \r\n` }).entradaToken).toBe('t'.repeat(32));
    expect(lerConfig({ ...base, ENTRADA_TOKEN: '   ' }).entradaToken).toBeNull();
    expect(() => lerConfig({ ...base, ENTRADA_TOKEN: `${'t'.repeat(31)} ` })).toThrow(/ENTRADA_TOKEN/);
  });

  it('OPERADOR_TOKEN é opcional, curto é recusado e não pode repetir o ENTRADA_TOKEN', () => {
    expect(lerConfig(base).operadorToken).toBeNull();
    expect(lerConfig({ ...base, OPERADOR_TOKEN: '   ' }).operadorToken).toBeNull();
    expect(lerConfig({ ...base, OPERADOR_TOKEN: ` ${'o'.repeat(32)}
` }).operadorToken).toBe('o'.repeat(32));
    expect(() => lerConfig({ ...base, OPERADOR_TOKEN: 'curto' })).toThrow(/OPERADOR_TOKEN/);
    expect(() => lerConfig({ ...base, OPERADOR_TOKEN: 't'.repeat(32), ENTRADA_TOKEN: 't'.repeat(32) })).toThrow(/diferente do ENTRADA_TOKEN/);
  });
});
