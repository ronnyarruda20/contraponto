// Ranking das ideias (contrato de GET /api/ranking): leitura e textos, usados pela página do Acervo e pela
// tela Ao vivo. Só lê. Os motivos são texto de IA: quem desenha usa textContent.

// Primeiro ranking da vida: nenhuma ideia tem variação, porque não há ranking anterior para comparar.
export const semAnterior = (ideias) => !!ideias?.length && ideias.every((i) => i.variacao == null);

// Quanto a ideia subiu ou caiu desde o ranking anterior. null = não estava nele: "estreia" (e não "nova",
// que é um estado da ideia e aparece ao lado). No primeiro ranking não há o que marcar.
export function setaDe(variacao, primeiro = false) {
  if (variacao == null) return primeiro ? { texto: '', classe: 'sem', leitura: '' } : { texto: 'estreia', classe: 'nova', leitura: 'entrou agora no ranking' };
  if (variacao > 0) return { texto: '▲ ' + variacao, classe: 'subiu', leitura: `subiu ${variacao}` };
  if (variacao < 0) return { texto: '▼ ' + -variacao, classe: 'caiu', leitura: `caiu ${-variacao}` };
  return { texto: '=', classe: 'igual', leitura: 'manteve a posição' };
}

// Pontos de 0 a 100, sempre com uma casa. null = ideia sem nota válida.
export const pontosTexto = (p) => (p == null ? '–' : Number(p).toFixed(1).replace('.', ','));

// Nota de um critério, de 0 a 10: sem casa quando é inteira.
export const notaTexto = (v) => (v == null ? '–' : Number.isInteger(Number(v)) ? String(v) : Number(v).toFixed(1).replace('.', ','));

// Fração de 0 a 1 para a barrinha de uma nota.
export const fracaoDaNota = (v) => (v == null ? 0 : Math.max(0, Math.min(10, Number(v))) / 10);

// "30/11 01:33" no fuso de Brasília.
export function quandoGerado(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const data = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  const hora = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `${data} ${hora}`;
}

const ORIGENS = { rodada: 'depois da rodada diária', fila: 'depois da fila', manual: 'pedido manual' };

const custoTexto = (v) => 'US$ ' + Number(v).toFixed(4).replace('.', ',');

// Uma linha sobre o estado do ranking: se está sendo feito, se há pedido esperando e de quando é o último.
// `parado` = desistiu de gerar sozinho depois de duas falhas seguidas; nesse estado `pendente` fica true sem
// nada acontecer, então ele vem antes. Com detalhe, entram o motivo da última falha e o custo (página do Acervo).
export function estadoDoRanking(r, { detalhe = false } = {}) {
  if (!r) return null;
  const partes = [];
  const falha = detalhe && r.ultimaFalha?.motivo ? ': ' + r.ultimaFalha.motivo : '';
  if (r.gerando) partes.push('ranqueando agora…');
  else if (r.parado) partes.push('o ranking parou depois de duas falhas seguidas' + falha);
  // `pendente` também fica true quando o pedido veio da fila e só espera o intervalo entre rankings: ninguém
  // clicou em nada. Por isso o texto é neutro; o "pedido feito" é de quem apertou o botão, na página do Acervo.
  else if (r.pendente) partes.push('novo ranking a caminho' + (r.motivoEspera ? ': ' + r.motivoEspera : ''));
  if (detalhe && !r.parado && r.ultimaFalha?.em) partes.push('a última tentativa falhou em ' + quandoGerado(r.ultimaFalha.em) + falha);
  if (r.estado === 'pronto' && r.geradoEm) {
    partes.push('ranqueado em ' + quandoGerado(r.geradoEm) + (r.origem ? ' · ' + (ORIGENS[r.origem] ?? r.origem) : '') + (detalhe && r.custoUsd != null ? ' · ' + custoTexto(r.custoUsd) : ''));
  } else if (!r.gerando && !r.pendente && !r.parado) partes.push('Ainda não há ranking: ele sai depois da próxima rodada diária.');
  return partes.join(' · ');
}

// O que aconteceu com um pedido de "ranquear agora". O servidor não gera na hora: um relógio pega o pedido e
// espera a rodada e a fila pararem, então `pendente` pode durar minutos. Se as IAs falharem, `geradoEm` não
// muda nunca: o pedido acaba quando `pendente` e `gerando` voltam a false depois de terem sido true.
// `reaberto`: o ranking não estava parado na hora do pedido, ou já foi visto fora desse estado depois dele.
// Sem isso, um pedido feito com o ranking parado seria dado como falho antes de o servidor reagir.
export function andamentoDoPedido(geradoEmAntes, r, viuAndamento, reaberto = true) {
  if (!r) return 'esperando';
  if (r.geradoEm && r.geradoEm !== geradoEmAntes) return 'cumprido';
  if (r.gerando) return 'esperando';
  if (r.parado) return reaberto ? 'falhou' : 'esperando';
  if (r.pendente) return 'esperando';
  return viuAndamento ? 'falhou' : 'esperando';
}

// As primeiras `n` com pontos, para o quadro da tela Ao vivo.
export const primeiras = (r, n = 5) => (r?.ideias ?? []).filter((i) => i.pontos != null).slice(0, n);

// existe = false quando a rota ainda não está no servidor (404): quem chama esconde o ranking e tenta depois.
export async function lerRanking() {
  try {
    const r = await fetch('/api/ranking', { headers: { accept: 'application/json' } });
    if (r.status === 404) return { existe: false, dados: null };
    if (!r.ok || r.redirected) return { existe: true, dados: null };
    return { existe: true, dados: await r.json() };
  } catch {
    return { existe: true, dados: null };
  }
}
