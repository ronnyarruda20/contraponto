import { describe, expect, it } from 'vitest';
import { Semaforo } from '../src/deepseek/semaforo.js';

const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('Semaforo', () => {
  it('nunca passa do limite e lê o limite a cada entrada', async () => {
    let limite = 2;
    const s = new Semaforo(() => limite);
    let maximo = 0;
    const tarefa = () => s.usar(async () => { maximo = Math.max(maximo, s.emUso); await dormir(20); });
    await Promise.all([tarefa(), tarefa(), tarefa(), tarefa(), tarefa()]);
    expect(maximo).toBe(2);
    limite = 4;
    maximo = 0;
    await Promise.all([tarefa(), tarefa(), tarefa(), tarefa(), tarefa()]);
    expect(maximo).toBe(4);
  });

  it('libera a vaga mesmo quando a tarefa falha', async () => {
    const s = new Semaforo(() => 1);
    await expect(s.usar(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(s.emUso).toBe(0);
    expect(await s.usar(async () => 7)).toBe(7);
  });
});
