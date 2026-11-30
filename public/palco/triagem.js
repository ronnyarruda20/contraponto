// Segunda triagem (contrato de GET /api/triagem2): 20 perfis avaliam, em separado, cada ideia acima do corte
// do ranking. Aqui ficam a leitura e os textos; quem desenha é a página do Acervo. Só lê.
// Objeção e "o que mudaria" são texto de IA: quem desenha usa textContent.

const VEREDITOS = { barra: 'barra', ressalva: 'ressalva', avanca: 'avança' };
const ORDEM = { barra: 0, ressalva: 1, avanca: 2 };

export const vereditoTexto = (v) => VEREDITOS[v] ?? 'sem resposta';

// Marca curta para a linha do ranking. null = nada a mostrar (ideia nunca triada).
export function marcaDaTriagem(t) {
  if (!t) return null;
  if (t.estado === 'gerando') return { texto: 'avaliando', classe: 'andando' };
  if (t.estado === 'falhou') return { texto: 'avaliação falhou', classe: 'falhou' };
  const responderam = (t.avancam ?? 0) + (t.ressalvas ?? 0) + (t.barram ?? 0);
  const total = responderam + (t.semResposta ?? 0);
  // Barrada sem ninguém ter barrado de fato: menos de 10 perfis responderam no formato.
  if (t.resultado === 'barrada' && responderam < 10) return { texto: `barrada · só ${responderam} de ${total} responderam`, classe: 'barrada' };
  if (t.resultado === 'barrada') return { texto: `barrada · ${t.barram ?? 0} ${t.barram === 1 ? 'barra' : 'barram'}`, classe: 'barrada' };
  // Ressalva não é aprovação: a marca mostra as três contagens em vez de somar quem "não barrou". Com mais
  // ressalvas do que aprovações, o próprio rótulo diz isso, e a cor deixa de ser a de aprovado.
  const a = t.avancam ?? 0, r = t.ressalvas ?? 0, b = t.barram ?? 0, partes = [];
  if (a) partes.push(`${a} ${a === 1 ? 'avança' : 'avançam'}`);
  if (r) partes.push(`${r} ${r === 1 ? 'ressalva' : 'ressalvas'}`);
  if (b) partes.push(`${b} ${b === 1 ? 'barra' : 'barram'}`);
  const comRessalvas = r > a;
  return { texto: [comRessalvas ? 'passou com ressalvas' : 'passou', ...partes].join(' · '), classe: comRessalvas ? 'ressalvas' : 'passou' };
}

// "3 avançam · 2 ressalvas · 1 barra", omitindo o que é zero.
export function contagemTexto(c) {
  if (!c) return '';
  const partes = [];
  if (c.barram) partes.push(`${c.barram} ${c.barram === 1 ? 'barra' : 'barram'}`);
  if (c.ressalvas) partes.push(`${c.ressalvas} ${c.ressalvas === 1 ? 'ressalva' : 'ressalvas'}`);
  if (c.avancam) partes.push(`${c.avancam} ${c.avancam === 1 ? 'avança' : 'avançam'}`);
  if (c.semResposta) partes.push(`${c.semResposta} sem resposta`);
  return partes.join(' · ');
}

// Os votos de uma triagem pronta, agrupados na ordem dos grupos. Dentro do grupo, quem barra vem primeiro,
// depois as ressalvas, depois quem avança; sem resposta por último. É o que o dono mais quer ler: quem barrou.
export function votosPorGrupo(triagem, grupos, perfis) {
  if (!triagem?.votos?.length) return [];
  const perfilDe = new Map((perfis ?? []).map((p) => [p.chave, p]));
  const contagemDe = new Map((triagem.porGrupo ?? []).map((g) => [g.grupo, g]));
  const chaves = [...(grupos ?? []).map((g) => g.chave)];
  for (const v of triagem.votos) if (!chaves.includes(v.grupo)) chaves.push(v.grupo);
  return chaves.map((chave) => {
    const votos = triagem.votos
      .map((v, i) => ({ ...v, i }))
      .filter((v) => v.grupo === chave)
      .sort((a, b) => (ORDEM[a.veredito] ?? 3) - (ORDEM[b.veredito] ?? 3) || a.i - b.i)
      .map((v) => ({ nome: perfilDe.get(v.perfil)?.nome ?? v.perfil, julga: perfilDe.get(v.perfil)?.julga ?? '', veredito: v.veredito ?? null, nota: v.nota ?? null, objecao: v.objecao ?? '', mudaria: v.mudaria ?? '' }));
    return { chave, nome: (grupos ?? []).find((g) => g.chave === chave)?.nome ?? chave, contagem: contagemDe.get(chave) ?? null, votos };
  }).filter((g) => g.votos.length);
}

// Uma linha sobre a triagem como um todo, para o topo da lista: parada, avaliando, ligada ou só por pedido.
export function estadoDaTriagem(r) {
  if (!r) return null;
  const corte = `ideias com mais de ${r.corte ?? 50} pontos`;
  if (r.parado) return { texto: 'Segunda triagem parou depois de duas falhas seguidas' + (r.ultimaFalha?.motivo ? ': ' + r.ultimaFalha.motivo : '') + '. Peça a avaliação de uma ideia para tentar de novo.', alerta: true };
  if (r.gerando) return { texto: 'Segunda triagem: os 20 perfis estão avaliando agora…', alerta: false };
  if (r.pedidoManual != null) return { texto: 'Segunda triagem: pedido feito' + (r.motivoEspera ? ', esperando: ' + r.motivoEspera + '.' : ', sai quando a rodada, a fila e o ranking pararem.'), alerta: false };
  if (r.motivoEspera) return { texto: `Segunda triagem esperando: ${r.motivoEspera}.`, alerta: /teto do dia atingido|sem preço/i.test(r.motivoEspera) };
  return { texto: r.ligada ? `Segunda triagem ligada: 20 perfis avaliam as ${corte}.` : `Segunda triagem automática desligada: os 20 perfis só avaliam a pedido (${corte}).`, alerta: false };
}

// O que aconteceu com um pedido de avaliar uma ideia. Como no ranking, o servidor não gera na hora.
// idAntes = id da triagem que a ideia tinha quando o pedido foi feito (null se nenhuma).
// O pedido atendido se reconhece pela triagem de id novo: `pedidoManual` já volta a null quando ela nasce.
// Se `pedidoManual` some sem triagem nova (a ideia morreu antes da vez dela), o pedido não foi atendido.
export function andamentoDaTriagem(idAntes, ideiaId, r, viuAndamento) {
  if (!r) return 'esperando';
  const t = r.ideias?.find((i) => i.ideiaId === ideiaId)?.triagem ?? null;
  if (t && t.id !== idAntes) {
    if (t.estado === 'pronta') return 'cumprido';
    if (t.estado === 'falhou') return 'falhou';
    return 'esperando';
  }
  if (r.pedidoManual === ideiaId) return 'esperando';
  return viuAndamento ? 'nao_atendido' : 'esperando';
}

// existe = false quando a rota ainda não está no servidor (404): quem chama esconde tudo e tenta depois.
export async function lerTriagem() {
  try {
    const r = await fetch('/api/triagem2', { headers: { accept: 'application/json' } });
    if (r.status === 404) return { existe: false, dados: null };
    if (!r.ok || r.redirected) return { existe: true, dados: null };
    return { existe: true, dados: await r.json() };
  } catch {
    return { existe: true, dados: null };
  }
}

// As triagens prontas, da mais recente para a mais antiga, para a reprise da tela Ao vivo.
export function triagensProntas(r) {
  return (r?.ideias ?? [])
    .filter((i) => i.triagem?.estado === 'pronta' && i.triagem.votos?.length)
    .sort((a, b) => (Date.parse(b.triagem.feitaEm) || 0) - (Date.parse(a.triagem.feitaEm) || 0));
}

const notaDoVoto = (v) => (Number.isInteger(Number(v)) ? String(v) : Number(v).toFixed(1).replace('.', ','));

// Uma triagem pronta contada como se fosse uma sala, para o palco: os 20 perfis viram as vozes (a cor é a
// do grupo, e o papel é o nome do grupo, que é como a constelação os agrupa) e cada voto vira uma fala com o
// veredito, a nota, a objeção e o que faria o perfil mudar de opinião. Perfil sem resposta não fala.
export function roteiroDaTriagem(ideia, perfis, grupos) {
  const t = ideia?.triagem;
  if (!t || t.estado !== 'pronta' || !t.votos?.length) return null;
  const grupoDe = new Map((grupos ?? []).map((g, i) => [g.chave, { nome: g.nome, i }]));
  const membros = (perfis ?? []).map((p, i) => ({ id: i + 1, chave: p.chave, nome: p.nome, papel: grupoDe.get(p.grupo)?.nome ?? p.grupo, ordem: grupoDe.get(p.grupo)?.i ?? 0 }));
  const porChave = new Map(membros.map((m) => [m.chave, m]));
  const falas = [];
  for (const v of t.votos) {
    const m = porChave.get(v.perfil);
    if (!m || !v.veredito) continue;
    falas.push({
      id: falas.length + 1, autorTipo: 'membro', salaMembroId: m.id, estado: 'ok', veredito: v.veredito,
      autorNome: `${m.nome} · ${vereditoTexto(v.veredito)}` + (v.nota == null ? '' : ` · nota ${notaDoVoto(v.nota)}`),
      texto: [v.objecao, v.mudaria ? 'Mudaria de opinião: ' + v.mudaria : ''].filter(Boolean).join('\n'),
    });
  }
  if (!falas.length) return null;
  const [rotulo, ...contagens] = marcaDaTriagem(t).texto.split(' · ');
  const desfecho = rotulo.charAt(0).toUpperCase() + rotulo.slice(1) + (contagens.length ? ': ' + contagens.join(', ') : '') + '.';
  return {
    sala: { id: 'triagem-' + t.id, titulo: 'Segunda triagem · ' + ideia.titulo, criadaEm: t.feitaEm, membros },
    falas, desfecho, media: t.media ?? null, link: '/acervo?ideia=' + Number(ideia.ideiaId),
  };
}
