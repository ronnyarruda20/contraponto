// Decisões da tela /ao-vivo que não dependem do navegador: funções puras, testadas em test/aoVivo.test.ts.

export const MAX_TELAS = 6;      // salas ao vivo lado a lado, no máximo
export const MAX_REPRISES = 10;  // quantas salas gravadas entram no laço da reprise

// Colunas do mosaico conforme o número de salas na tela.
export const colunas = (n) => (n <= 1 ? 1 : n <= 4 ? 2 : 3);

// Quanto tempo uma fala fica na tela depois de aparecer inteira: ritmo de leitura, entre 2,5 s e 9 s.
export function tempoDeLeitura(texto) {
  const n = (texto || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.min(9000, Math.max(2500, n * 220));
}

const criada = (s) => Date.parse(s.criadaEm) || 0;

// Salas rodando agora, as mais novas primeiro, até o limite do mosaico.
export function salasAoVivo(salas) {
  return salas.filter((s) => s.estado === 'rodando').sort((a, b) => criada(b) - criada(a)).slice(0, MAX_TELAS).map((s) => s.id);
}

// Salas gravadas que valem reprise: têm fala e não estão rodando. As mais recentes primeiro.
export function filaDeReprise(salas, max = MAX_REPRISES) {
  return salas.filter((s) => s.falas > 0 && s.estado !== 'rodando').sort((a, b) => criada(b) - criada(a)).slice(0, max).map((s) => s.id);
}

// Falas que entram na reprise: as que têm texto e não falharam nem foram puladas.
export const falasDeReprise = (falas) => falas.filter((f) => f.texto && f.estado !== 'falhou' && f.estado !== 'pulada');

// "29/11" no fuso de Brasília.
export function dataCurta(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
}

// ---- Fila de análise (contrato de GET /api/fila)

// Quanto falta para um instante: "12:34" abaixo de uma hora, "2 h 05 min" acima. null se já passou.
export function contagem(iso, agora = Date.now()) {
  const ms = Date.parse(iso) - agora;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
  const dois = (n) => String(n).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)} h ${dois(m % 60)} min` : `${dois(m)}:${dois(s % 60)}`;
}

// Uma linha sobre o estado da fila. alerta = parou por algo que pede atenção (teto ou falhas).
// Fila vazia nunca é alerta, mesmo quando a explicação cita o teto (a reserva das revisões, por exemplo).
export function estadoDaFila(f, agora = Date.now()) {
  if (!f) return null;
  if (f.atual) return { texto: 'analisando agora', alerta: false };
  if (f.motivoParada) return { texto: f.motivoParada, alerta: !/^fila vazia/i.test(f.motivoParada) && /teto|falha/i.test(f.motivoParada) };
  const falta = f.proximaEm ? contagem(f.proximaEm, agora) : null;
  return { texto: falta ? 'próxima análise em ' + falta : 'pronta para a próxima', alerta: false };
}

// A fila tem algo para mostrar no painel? Desligada (ou parada) e sem nada na espera nem no histórico, não:
// o estado dela cabe na faixa do pé e o palco fica com a largura toda.
export const filaTemConteudo = (f) => !!f && !!(f.atual || f.proximaEm || f.aguardando?.total || f.recentes?.length);

// Item da fila que é revisão de uma ideia do acervo (e não ideia nova): "revisão · Quem paga".
// Sem o campo `tipo` (servidor antigo) o item é tratado como ideia nova.
export const ehRevisao = (item) => item?.tipo === 'revisao';
export const rotuloDoItem = (item) => (ehRevisao(item) ? 'revisão' + (item.foco?.nome ? ' · ' + item.foco.nome : '') : null);

// O que a tela diz enquanto espera a próxima da fila, sem sala no palco.
export function esperaDaFila(proximo) {
  if (!ehRevisao(proximo)) return { chamada: 'próxima análise em', titulo: proximo?.titulo || '', detalhe: '' };
  return { chamada: 'próxima revisão em', titulo: proximo.titulo || '', detalhe: proximo.foco?.nome ? 'ponto fraco: ' + proximo.foco.nome : '' };
}

export const dinheiroCurto = (v) => 'US$ ' + Number(v || 0).toFixed(3).replace('.', ',');
export const notaCurta = (v) => (v == null ? null : Number(v).toFixed(1).replace('.', ','));

// ---- Voz (síntese do navegador)

// Separa as vozes em português das demais e ordena: pt-BR antes de pt-PT; Francisca e Antonio primeiro.
// locais = instaladas na máquina; online = o navegador manda o texto ao serviço de voz.
export function ordenarVozes(lista) {
  const nota = (v) => (/^pt[-_]br/i.test(v.lang) ? 0 : 10) + (/francisca/i.test(v.name) ? 0 : /antonio/i.test(v.name) ? 1 : /natural|neural/i.test(v.name) ? 2 : 3);
  const pt = [...lista].filter((v) => /^pt/i.test(v.lang || '')).sort((a, b) => nota(a) - nota(b) || a.name.localeCompare(b.name));
  return { locais: pt.filter((v) => v.localService), online: pt.filter((v) => !v.localService) };
}

const TONS = [1, 0.8, 1.2, 0.9, 1.1, 0.7, 1.3];
const RITMOS = [1.05, 1, 1.1];

// Voz, tom e ritmo de um membro, sempre os mesmos para o mesmo índice. Com menos vozes que membros,
// a voz se repete e o tom muda. i < 0 é o narrador (veredito, mensagem do dono).
export function vozDoMembro(i, nVozes) {
  const n = Math.max(1, nVozes);
  if (i < 0) return { voz: 0, tom: 1, ritmo: 1 };
  const volta = Math.floor(i / n);
  return { voz: i % n, tom: TONS[volta % TONS.length], ritmo: RITMOS[(i + volta) % RITMOS.length] };
}

// Quebra o texto em pedaços de até `max` caracteres, em fim de frase quando dá. Alguns navegadores cortam
// a fala longa no meio; pedaços curtos evitam isso.
export function frases(texto, max = 200) {
  const limpo = (texto || '').replace(/\s+/g, ' ').trim();
  if (!limpo) return [];
  const saida = [];
  let atual = '';
  const guardar = () => { if (atual.trim()) saida.push(atual.trim()); atual = ''; };
  for (const frase of limpo.match(/[^.!?…]+[.!?…]*\s*/g) || [limpo]) {
    if ((atual + frase).length > max) guardar();
    if (frase.length <= max) { atual += frase; continue; }
    for (const palavra of frase.split(' ')) {
      if ((atual + palavra).length + 1 > max) guardar();
      atual += palavra + ' ';
    }
  }
  guardar();
  return saida;
}
