export class Semaforo {
  emUso = 0;
  private fila: (() => void)[] = [];

  constructor(private limite: () => number) {}

  async usar<T>(fn: () => Promise<T>): Promise<T> {
    while (this.emUso >= Math.max(1, this.limite())) {
      await new Promise<void>((ok) => this.fila.push(ok));
    }
    this.emUso++;
    try {
      return await fn();
    } finally {
      this.emUso--;
      // Acorda todos: cada um reconfere o limite (que pode ter subido).
      const acordar = this.fila.splice(0);
      for (const ok of acordar) ok();
    }
  }
}
