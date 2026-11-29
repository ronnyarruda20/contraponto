// test/ajuda/clienteRodada.ts
import { ErroDeepSeek, type Pedido, type Resposta } from '../../src/deepseek/cliente.js';

const FRASES = [
  'achei demanda clara nesse sinal',
  'quem pagaria isso de verdade',
  'teste com cinco donos antes',
  'existe canal barato pelo whatsapp',
  'concorrente grande já fracassou ali',
  'oferta manual resolve primeira semana',
];

// Descrições sem palavra em comum: as três propostas padrão não são fundidas no agrupamento.
const DESCRICOES: Record<string, string> = {
  Caçador: 'vender diagnóstico pago para clínicas pequenas',
  Cético: 'cobrar assinatura mensal por relatório fiscal',
  Pragmático: 'oferecer oficina presencial sobre automação',
};

// Placar padrão dos 3 membros da tela: a Cética fica isolada (média 6,3).
const NOTAS: Record<string, number> = { Cética: 2, Pragmático: 8, Provocadora: 9 };
export const SINTESE_FALSA = { acordos: ['o preço precisa caber no bolso do cliente'], divergencias: ['canal de venda'], veredito: 'Testar com cinco clientes antes de construir.' };

export function clienteRodada(
  op: {
    triagem?: (ids: number[]) => unknown; divergir?: (membro: string, itens: number[]) => unknown; curador?: (user: string) => unknown;
    falhaFala?: (user: string) => boolean;
    /** Resposta do relator da síntese (padrão: SINTESE_FALSA). */
    relator?: () => unknown;
    /** Resposta da nota de um membro (padrão: NOTAS, ou 7). */
    nota?: (membro: string) => unknown;
    /** Resposta da nota da etapa 4 do brainstorm, por membro (padrão: 7 para cada debate). Pode lançar ou demorar. */
    notaBrainstorm?: (membro: string, user: string) => unknown;
    /** Segura cada fala da sala até a promessa resolver (para o limite de tempo do consultar_sala). */
    segurarFala?: () => Promise<void>;
    /** Resposta do ranking do acervo, por membro (padrão: 7 em tudo). Recebe os ids das ideias do prompt. Pode lançar ou demorar. */
    ranking?: (membro: string, ids: number[], user: string) => unknown;
  } = {},
) {
  const chamadas = { triagem: 0, divergir: 0, votos: 0, falas: 0, notas: 0, curador: 0 };
  // À parte: os testes da rodada comparam `chamadas` inteiro.
  const sintese = { relator: 0, placar: 0 };
  // Também à parte, pelo mesmo motivo.
  const ranking = { chamadas: 0 };
  const uso = { entrada: 100, entradaCache: 0, saida: 50, raciocinio: 0 };
  const json = (d: unknown): Resposta => ({ texto: typeof d === 'string' ? d : JSON.stringify(d), uso, cortada: false });
  return {
    chamadas,
    sintese,
    ranking,
    async chamar(p: Pedido): Promise<Resposta> {
      const sys = p.mensagens[0].content;
      const user = p.mensagens[1].content;
      const membro = sys.match(/Você é ([^:,]+)[:,]/)?.[1] ?? '';
      if (sys.startsWith('Ranking do acervo')) {
        ranking.chamadas++;
        const ids = [...user.matchAll(/^\[ideia #(\d+) /gm)].map((m) => Number(m[1]));
        if (op.ranking) return json(await op.ranking(membro, ids, user));
        return json({ notas: ids.map((ideia) => ({ ideia, pagador: 7, tamanho: 7, diferencial: 7, teste: 7, encaixe: 7, motivo: `nota de ${membro}` })) });
      }
      if (sys.startsWith('Você faz a triagem')) {
        chamadas.triagem++;
        const ids = [...user.matchAll(/^#(\d+) \|/gm)].map((m) => Number(m[1]));
        return json(op.triagem ? op.triagem(ids) : { escolhidos: ids.slice(0, 2).map((id) => ({ id, motivo: 'sinal de demanda' })) });
      }
      if (sys.startsWith('Brainstorm, etapa 1')) {
        chamadas.divergir++;
        const itens = [...user.matchAll(/\[item #(\d+)\]/g)].map((m) => Number(m[1]));
        return json(
          op.divergir
            ? op.divergir(membro, itens)
            : { ideias: [{ titulo: `Ideia de ${membro}`, descricao: DESCRICOES[membro] ?? 'outra coisa qualquer', itens: itens.slice(0, 1) }] },
        );
      }
      if (sys.startsWith('Brainstorm, etapa 2')) {
        chamadas.votos++;
        return json({ votos: [...user.matchAll(/^\[([ci]\d+)[\] ]/gm)].map((m) => m[1]) });
      }
      if (sys.startsWith('Brainstorm, etapa 4')) {
        chamadas.notas++;
        if (op.notaBrainstorm) return json(await op.notaBrainstorm(membro, user));
        return json({ notas: [...user.matchAll(/^Debate de \[(\w+)\]:/gm)].map((m) => ({ ideia: m[1], nota: 7, motivo: 'vale o teste' })) });
      }
      if (sys.startsWith('Você é o curador')) {
        chamadas.curador++;
        const item = Number(user.match(/\[item #(\d+)\]/)?.[1]);
        return json(
          op.curador
            ? op.curador(user)
            : { relatorio: 'Uma ideia nova.', destaques: ['n1'], operacoes: [{ op: 'criar', ref: 'n1', titulo: 'Ideia do dia', descricao: 'D', teste: 'falar com 5 donos', motivo: `item ${item}`, itens: [item], relacoes: [] }] },
        );
      }
      if (sys.startsWith('Você é o relator')) {
        sintese.relator++;
        return json(op.relator ? op.relator() : SINTESE_FALSA);
      }
      if (sys.includes('A conversa acabou. Dê a sua nota')) {
        sintese.placar++;
        return json(op.nota ? op.nota(membro) : { nota: NOTAS[membro] ?? 7, motivo: `nota de ${membro}` });
      }
      chamadas.falas++;
      await op.segurarFala?.();
      if (op.falhaFala?.(user)) throw new ErroDeepSeek('api', 'falha simulada', false);
      const jaFalaram = user.match(/<<<FALA-/g)?.length ?? 0;
      return { texto: FRASES[jaFalaram % FRASES.length], uso, cortada: false };
    },
  };
}
