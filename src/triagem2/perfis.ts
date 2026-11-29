// Segunda triagem: os 20 perfis que avaliam, cada um em separado, as ideias com mais de 50 pontos no ranking.
// Valores do dono (Plano 11): a ordem aqui é a ordem dos votos na tela.

export type GrupoTriagem2 = 'compradores' | 'mercado' | 'execucao' | 'contestadores';
export type Perfil = { chave: string; grupo: GrupoTriagem2; nome: string; julga: string };

export const GRUPOS: { chave: GrupoTriagem2; nome: string }[] = [
  { chave: 'compradores', nome: 'Quem compraria' },
  { chave: 'mercado', nome: 'Quem entende de mercado' },
  { chave: 'execucao', nome: 'Quem entende de execução' },
  { chave: 'contestadores', nome: 'Quem contesta' },
];

export const PERFIS: Perfil[] = [
  { chave: 'dono_sem_tempo', grupo: 'compradores', nome: 'Dono de pequeno negócio sem tempo', julga: 'Resolve uma dor de hoje? Dá para entender em um minuto?' },
  { chave: 'gestor_orcamento', grupo: 'compradores', nome: 'Gestor de PME que controla orçamento', julga: 'Cabe no caixa do mês? Compara com o que já paga.' },
  { chave: 'comprador_desconfiado', grupo: 'compradores', nome: 'Comprador desconfiado', julga: 'Já foi enganado por software; quer prova e garantia.' },
  { chave: 'usuario_final', grupo: 'compradores', nome: 'Usuário que não é quem paga', julga: 'Vai usar todo dia ou largar na primeira semana?' },
  { chave: 'cliente_concorrente', grupo: 'compradores', nome: 'Cliente que já usa um concorrente', julga: 'O que o faria trocar, e quanto custa trocar.' },
  { chave: 'sensivel_preco', grupo: 'compradores', nome: 'Cliente sensível a preço', julga: 'Quanto pagaria de verdade e o que acha caro.' },

  { chave: 'investidor_anjo', grupo: 'mercado', nome: 'Investidor-anjo', julga: 'Tamanho do mercado e por que agora.' },
  { chave: 'concorrente_direto', grupo: 'mercado', nome: 'Concorrente direto', julga: 'Como copiaria ou esmagaria a ideia em três meses.' },
  { chave: 'vendedor_b2b', grupo: 'mercado', nome: 'Vendedor B2B experiente', julga: 'Quem decide a compra, quanto dura a venda e quais as objeções.' },
  { chave: 'aquisicao', grupo: 'mercado', nome: 'Especialista em aquisição de clientes', julga: 'Por qual canal o primeiro cliente chega, e a que custo.' },
  { chave: 'preco_recorrencia', grupo: 'mercado', nome: 'Analista de preço e recorrência', julga: 'Modelo de cobrança, cancelamento e margem.' },

  { chave: 'engenheiro_senior', grupo: 'execucao', nome: 'Engenheiro sênior', julga: 'Uma pessoa só consegue construir e manter isso?' },
  { chave: 'suporte_operacao', grupo: 'execucao', nome: 'Pessoa de suporte e operação', julga: 'Quanto trabalho manual cada cliente gera por mês.' },
  { chave: 'tributarista', grupo: 'execucao', nome: 'Contador ou tributarista', julga: 'Impostos, nota fiscal e formalização no Brasil.' },
  { chave: 'advogado_dados', grupo: 'execucao', nome: 'Advogado de dados e contratos', julga: 'LGPD, responsabilidade e termos de uso.' },
  { chave: 'seguranca', grupo: 'execucao', nome: 'Especialista em segurança', julga: 'O que acontece se vazar ou cair.' },

  { chave: 'advogado_diabo', grupo: 'contestadores', nome: 'Advogado do diabo', julga: 'O argumento mais forte contra a ideia.' },
  { chave: 'fundador_quebrou', grupo: 'contestadores', nome: 'Fundador que já quebrou com algo parecido', julga: 'Por que isso costuma morrer.' },
  { chave: 'recrutador', grupo: 'contestadores', nome: 'Recrutador técnico', julga: 'Vale como peça de portfólio para vaga de tecnologia no Brasil?' },
  { chave: 'dono_um_ano', grupo: 'contestadores', nome: 'O próprio dono daqui a um ano', julga: 'Ainda vai querer tocar isso depois de doze meses?' },
];
