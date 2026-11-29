import { somarUso, USO_ZERO, type Pedido, type Uso } from './cliente.js';

type Cliente = { chamar(p: Pedido): Promise<{ texto: string; uso: Uso; cortada: boolean }> };

/** Tira cercas de markdown e o que vier em volta do objeto. O modo JSON da DeepSeek garante JSON, não formato. */
export function extrairJSON(texto: string): string {
  const t = texto.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const ini = t.indexOf('{');
  const fim = t.lastIndexOf('}');
  return ini >= 0 && fim > ini ? t.slice(ini, fim + 1) : t;
}

export class ErroJSON extends Error {
  constructor(mensagem: string, public uso: Uso) {
    super(mensagem);
  }
}

export async function chamarJSON<T>(cliente: Cliente, pedido: Pedido, ler: (dados: unknown) => T, tentativas = 2): Promise<{ valor: T; uso: Uso }> {
  let uso = { ...USO_ZERO };
  let ultimo = '';
  for (let i = 0; i < tentativas; i++) {
    const r = await cliente.chamar({ ...pedido, json: true });
    uso = somarUso(uso, r.uso);
    try {
      return { valor: ler(JSON.parse(extrairJSON(r.texto))), uso };
    } catch (e) {
      ultimo = (e as Error).message;
    }
  }
  throw new ErroJSON(`resposta fora do formato depois de ${tentativas} tentativas: ${ultimo}`, uso);
}
