import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import type { Config } from '../config.js';
import type { Sql } from '../db/conexao.js';
import { grafoAcervo, lerAjustesRodada, lerIdeia, registrarResultadoTeste, type Efeito } from '../db/acervo.js';
import { lerDiagnostico } from '../db/diagnostico.js';
import { lerMonitor } from '../db/monitor.js';
import { filtroDaConsulta, lerRadar } from '../db/radar.js';
import { gravarPreco, listarPrecos, validarPreco } from '../db/precos.js';
import * as repo from '../db/repositorio.js';
import { resumoRodadas } from '../db/rodadas.js';
import { custoSinteses, lerEstadoSintese } from '../db/sintese.js';
import { gravarItens, validarEntrada } from '../externo/entrada.js';
import { gravarEstado, validarEstado } from '../externo/estado.js';
import type { Fila } from '../fila/fila.js';
import { lerEstadoRanking, pedirRanking, topRanking } from '../ranking/ranking.js';
import type { criarRodadas } from '../rodada/rodada.js';
import type { Evento, Executor } from '../sala/executor.js';
import { lerEstadoTriagem2, lerParadaTriagem2, MOTIVO_TRIAGEM2, pedirTriagem2 } from '../triagem2/triagem2.js';
import { gravarAjustes, gravarAjustesFila, lerAjustesFila, lerTodosAjustes, MAX_CONTEXTO, prender, prenderFila, validarAjustes } from './ajustes.js';
import { gravarAjustesTriagem2, lerAjustesTriagem2, prenderTriagem2 } from './ajustes.js';
import { criarAuth } from './auth.js';
import { montarMarkdown } from './exportar.js';
import { MEMBROS_PADRAO, paginaEntrar, paginaInicio, paginaSala } from './paginas.js';
import { paginaAcervo, paginaAjustes } from './paginasAcervo.js';
import { paginaAoVivo } from './paginaAoVivo.js';
import { paginaMonitor } from './paginaMonitor.js';
import { paginaRadar } from './paginaRadar.js';
import { exigirToken } from './token.js';
import { validarSala } from './validarSala.js';

const lista = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
// Id de rota: inteiro positivo de até 15 dígitos; o resto é 404.
const idValido = (t: string) => /^\d{1,15}$/.test(t) && Number(t) > 0;

export function criarApp(dep: {
  sql: Sql; executor: Executor; cfg: Config; rodadas: ReturnType<typeof criarRodadas>;
  /** Chamadas à DeepSeek no ar agora (o `emUso` do cliente), para o diagnóstico. */
  deepseekEmUso?: () => number;
  /** Fila de análise contínua; sem ela, GET /api/fila responde 503. */
  fila?: Fila;
}) {
  const { sql, executor, cfg, rodadas } = dep;
  const deepseekEmUso = dep.deepseekEmUso ?? (() => 0);
  const app = new Hono();
  const { rotas, exigir, ehOperador } = criarAuth({
    senhaHash: cfg.senhaHash, segredo: cfg.segredoSessao, seguro: cfg.cookieSeguro, operadorToken: cfg.operadorToken,
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Frame-Options', 'DENY');
  });
  app.use('/palco.css', serveStatic({ root: './public' }));
  app.use('/sala.js', serveStatic({ root: './public' }));
  app.use('/palco/*', serveStatic({ root: './public' }));
  app.use('/acervo.js', serveStatic({ root: './public' }));
  app.use('/monitor.js', serveStatic({ root: './public' }));
  app.use('/vendor/cytoscape.min.js', serveStatic({
    root: './node_modules/cytoscape/dist',
    rewriteRequestPath: (p) => p.replace(/^\/vendor/, ''),
  }));
  app.get('/entrar', (c) => c.html(paginaEntrar(c.req.query('erro') === '1')));
  app.route('/', rotas);

  // Healthcheck do Docker: sem login e sem detalhe do erro.
  app.get('/saude', async (c) => {
    try {
      await sql`SELECT 1`;
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  const entrada: MiddlewareHandler = cfg.entradaToken
    ? exigirToken(cfg.entradaToken)
    : async (c) => c.json({ erro: 'entrada desligada: defina ENTRADA_TOKEN' }, 503);
  // O operador também passa aqui; o ENTRADA_TOKEN segue valendo para o sistema de fora.
  const token: MiddlewareHandler = async (c, next) => (ehOperador(c) ? next() : entrada(c, next));
  app.use('/api/entrada/*', token);
  app.use('/api/rodadas/*', token);
  app.use('/api/entrada/itens', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ erro: 'lote grande demais' }, 413) }));

  app.post('/api/entrada/itens', async (c) => {
    const v = validarEntrada(await c.req.json().catch(() => null));
    if ('erro' in v) return c.json({ erro: v.erro }, 400);
    return c.json(await gravarItens(sql, v.origem, v.itens));
  });

  app.post('/api/entrada/estado', bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ erro: 'retrato grande demais' }, 413) }), async (c) => {
    const v = validarEstado(await c.req.json().catch(() => null));
    if ('erro' in v) return c.json({ erro: v.erro }, 400);
    return c.json(await gravarEstado(sql, v));
  });

  app.post('/api/rodadas/diaria', async (c) => {
    const { rodada, nova } = await rodadas.diaria();
    return c.json({ ...rodada, nova }, nova ? 202 : 200);
  });

  app.get('/api/rodadas/ultima', async (c) => {
    const r = await rodadas.ultima();
    // `ranking`: as 3 primeiras do último ranking pronto, para o relatório da manhã (null se nunca houve).
    // Se a consulta do ranking falhar, a rota do sistema de fora segue respondendo, com `ranking: null`.
    return r ? c.json({ ...r, ranking: await topRanking(sql).catch(() => null) }) : c.json({ erro: 'nenhuma rodada ainda' }, 404);
  });

  app.use('*', exigir);

  const ajustesTriagem2 = async () => ({ ...(await lerAjustesTriagem2(sql)), ...(await lerParadaTriagem2(sql)) });
  app.get('/ajustes', async (c) => c.html(paginaAjustes(await lerAjustesRodada(sql), c.req.query('salvo') === '1', await lerAjustesFila(sql), await ajustesTriagem2())));

  // 20.000 caracteres acentuados viram até ~240 KB no formulário (UTF-8 + percent-encoding): 512 KB dá folga.
  app.post('/ajustes', bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.text('Formulário grande demais.', 413) }), async (c) => {
    const f = await c.req.parseBody();
    const contexto = String(f.contexto_dono ?? '').trim();
    if (contexto.length > MAX_CONTEXTO) return c.text(`O contexto passa de ${MAX_CONTEXTO} caracteres.`, 413);
    const atuais = await lerAjustesRodada(sql);
    await repo.gravarTexto(sql, 'contexto_dono', contexto);
    await repo.gravarTexto(sql, 'max_itens_rodada', String(prender('max_itens_rodada', f.max_itens_rodada, atuais.maxItensRodada)));
    await repo.gravarTexto(sql, 'max_ideias_debate', String(prender('max_ideias_debate', f.max_ideias_debate, atuais.maxIdeiasDebate)));
    await repo.gravarTexto(sql, 'rodadas_diaria', String(prender('rodadas_diaria', f.rodadas_diaria, atuais.rodadasDiaria)));
    // Só mexe na fila quando o formulário traz a seção dela (a caixa desmarcada não manda nada).
    if (f.fila_form === '1') await gravarAjustesFila(sql, prenderFila(f, await lerAjustesFila(sql)));
    // Idem para a segunda triagem: a caixa só muda algo quando o dono a mexeu.
    if (f.triagem2_form === '1') await gravarAjustesTriagem2(sql, prenderTriagem2(f, await ajustesTriagem2()));
    return c.redirect('/ajustes?salvo=1', 303);
  });

  app.get('/acervo', (c) => c.html(paginaAcervo()));
  app.get('/api/acervo', async (c) => c.json(await grafoAcervo(sql)));
  app.get('/monitor', (c) => c.html(paginaMonitor()));
  // Radar: o que aconteceu com cada item que chegou de fora. Página pronta no servidor, filtros pela query.
  app.get('/radar', async (c) => {
    const f = filtroDaConsulta(c.req.query());
    const r = await lerRadar(sql, f);
    return c.html(paginaRadar(r, { ...f, pagina: r.pagina }));
  });
  app.get('/api/radar', async (c) => c.json(await lerRadar(sql, filtroDaConsulta(c.req.query()))));
  app.get('/ao-vivo', (c) => c.html(paginaAoVivo()));
  app.get('/api/monitor', async (c) => c.json(await lerMonitor(sql)));
  app.get('/api/ideias/:id', async (c) => {
    const texto = c.req.param('id');
    if (!/^\d{1,15}$/.test(texto) || Number(texto) === 0) return c.notFound();
    const i = await lerIdeia(sql, Number(texto));
    return i ? c.json(i) : c.notFound();
  });

  app.get('/', async (c) =>
    c.html(paginaInicio(await repo.listarSalas(sql), cfg.modelos, (await repo.lerAjustes(sql)).rodadasPadrao, await resumoRodadas(sql, 7))));

  app.post('/salas', async (c) => {
    const f = await c.req.parseBody({ all: true });
    const titulos = lista(f.assunto_titulo), textos = lista(f.assunto_texto);
    const nomes = lista(f.membro_nome), papeis = lista(f.membro_papel), pers = lista(f.membro_personalidade);
    const modelosEsc = lista(f.membro_modelo), racs = lista(f.membro_raciocinio);
    const v = validarSala({
      titulo: f.titulo, rodadas: f.rodadas,
      assuntos: titulos.map((titulo, i) => ({ titulo, texto: textos[i] ?? '' })),
      membros: nomes.map((nome, i) => ({ nome, papel: papeis[i] ?? '', personalidade: pers[i] ?? '', modelo: modelosEsc[i] ?? '', raciocinio: racs[i] === '1' })),
    }, cfg.modelos, await repo.lerAjustes(sql), 'prender');
    if ('erro' in v) return c.text(v.erro, v.status);
    const id = await repo.criarSala(sql, v.sala);
    return c.redirect(`/salas/${id}`, 303);
  });

  app.get('/api/salas', async (c) => c.json(await repo.listarSalas(sql)));

  // Mesmas regras do formulário; sem `membros`, os 3 membros padrão da tela.
  app.post('/api/salas', async (c) => {
    const corpo = await c.req.json().catch(() => null);
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return c.json({ erro: 'corpo precisa ser um objeto JSON' }, 400);
    const b = corpo as Record<string, unknown>;
    if (!Array.isArray(b.assuntos) || (b.membros != null && !Array.isArray(b.membros))) {
      return c.json({ erro: 'assuntos precisa ser uma lista, e membros também (ou ausente)' }, 400);
    }
    const membros = b.membros == null
      ? MEMBROS_PADRAO.map((m) => ({ nome: m.nome, papel: m.papel, personalidade: m.personalidade, modelo: cfg.modelos[0], raciocinio: false }))
      : (b.membros as unknown[]).map(objeto).map((m) => ({ nome: m.nome, papel: m.papel, personalidade: m.personalidade, modelo: m.modelo, raciocinio: m.raciocinio === true }));
    const v = validarSala({
      titulo: b.titulo, rodadas: b.rodadas,
      assuntos: (b.assuntos as unknown[]).map(objeto).map((a) => ({ titulo: a.titulo, texto: a.texto })),
      membros,
    }, cfg.modelos, await repo.lerAjustes(sql), 'recusar');
    if ('erro' in v) return c.json({ erro: v.erro }, v.status);
    return c.json({ id: await repo.criarSala(sql, v.sala) }, 201);
  });

  app.get('/api/salas/:id', async (c) => {
    if (!idValido(c.req.param('id'))) return c.json({ erro: 'sala não encontrada' }, 404);
    const desde = c.req.query('desde') ?? '';
    if (desde !== '' && !/^\d{1,15}$/.test(desde)) return c.json({ erro: 'desde precisa ser o id de uma fala' }, 400);
    const sala = await repo.lerSala(sql, Number(c.req.param('id')));
    if (!sala) return c.json({ erro: 'sala não encontrada' }, 404);
    return c.json({ sala, falas: await repo.listarFalas(sql, sala.id, Number(desde || 0)) });
  });

  app.get('/salas/:id', async (c) => {
    const s = await repo.lerSala(sql, Number(c.req.param('id')));
    return s ? c.html(paginaSala(s)) : c.notFound();
  });

  app.get('/api/salas/:id/eventos', async (c) => {
    const id = Number(c.req.param('id'));
    const s = await repo.lerSala(sql, id);
    if (!s) return c.notFound();
    return streamSSE(c, async (stream) => {
      const fila: Evento[] = [];
      let acordar: (() => void) | null = null;
      const parar = executor.ouvir(id, (e) => { fila.push(e); acordar?.(); });
      stream.onAbort(() => { parar(); acordar?.(); });
      for (const fala of await repo.listarFalas(sql, id)) await stream.writeSSE({ event: 'fala', data: JSON.stringify(fala) });
      const atual = (await repo.lerSala(sql, id)) ?? s;
      await stream.writeSSE({ event: 'estado', data: JSON.stringify({ estado: atual.estado, motivo: atual.motivoPausa }) });
      await stream.writeSSE({ event: 'sintese', data: JSON.stringify({ tipo: 'sintese', ...(await lerEstadoSintese(sql, id)) }) });
      while (!stream.aborted) {
        if (!fila.length) {
          await Promise.race([new Promise<void>((ok) => (acordar = ok)), stream.sleep(25_000)]);
          acordar = null;
          if (!fila.length) { await stream.writeSSE({ event: 'ping', data: '' }); continue; }
        }
        const e = fila.shift()!;
        await stream.writeSSE({ event: e.tipo, data: JSON.stringify(e.tipo === 'fala' ? e.fala : e) });
      }
    });
  });

  // ---- Síntese e exportação
  const salaDaRota = async (texto: string) => (idValido(texto) ? repo.lerSala(sql, Number(texto)) : null);
  const markdown = async (sala: repo.SalaCompleta) => montarMarkdown({
    sala, falas: await repo.listarFalas(sql, sala.id), estado: await lerEstadoSintese(sql, sala.id), custoSinteses: await custoSinteses(sql, sala.id),
  });

  app.get('/api/salas/:id/sintese', async (c) => {
    const sala = await salaDaRota(c.req.param('id'));
    if (!sala) return c.json({ erro: 'sala não encontrada' }, 404);
    return c.json(await lerEstadoSintese(sql, sala.id));
  });

  app.post('/api/salas/:id/sintetizar', async (c) => {
    const sala = await salaDaRota(c.req.param('id'));
    if (!sala) return c.json({ erro: 'sala não encontrada' }, 404);
    const r = await executor.sintetizar(sala.id);
    if (r === 'sem_conversa') return c.json({ erro: 'a sala ainda não tem fala de membro para sintetizar' }, 400);
    if (r === 'em_andamento') return c.json({ erro: 'já há uma síntese em andamento nesta sala' }, 409);
    return c.json({ ok: true, andamento: 'gerando' }, 202);
  });

  app.get('/api/salas/:id/exportar', async (c) => {
    const sala = await salaDaRota(c.req.param('id'));
    if (!sala) return c.json({ erro: 'sala não encontrada' }, 404);
    return c.body(await markdown(sala), 200, { 'content-type': 'text/markdown; charset=utf-8' });
  });

  app.get('/salas/:id/exportar.md', async (c) => {
    const sala = await salaDaRota(c.req.param('id'));
    if (!sala) return c.notFound();
    return c.body(await markdown(sala), 200, {
      'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="sala-${sala.id}.md"`,
    });
  });

  const acao = (nome: string, fn: (id: number) => Promise<void>) =>
    app.post(`/api/salas/:id/${nome}`, async (c) => {
      const id = Number(c.req.param('id'));
      if (!(await repo.lerSala(sql, id))) return c.notFound();
      await fn(id);
      return c.json({ ok: true });
    });
  acao('iniciar', (id) => executor.iniciar(id));
  acao('pausar', (id) => executor.pausar(id));
  acao('encerrar', (id) => executor.encerrar(id));
  acao('mais-rodada', (id) => executor.maisUmaRodada(id));

  app.post('/api/salas/:id/mensagem', async (c) => {
    const id = Number(c.req.param('id'));
    const { texto } = await c.req.json<{ texto?: string }>();
    const t = String(texto ?? '').trim().slice(0, 4000);
    if (!t) return c.json({ erro: 'mensagem vazia' }, 400);
    if (!(await repo.lerSala(sql, id))) return c.notFound();
    return c.json(await executor.mensagemDoDono(id, t));
  });

  app.post('/api/salas/:id/pular', async (c) => {
    const id = Number(c.req.param('id'));
    const { salaMembroId } = await c.req.json<{ salaMembroId?: number }>();
    const s = await repo.lerSala(sql, id);
    if (!s || !s.membros.some((m) => m.id === Number(salaMembroId))) return c.notFound();
    await executor.pular(id, Number(salaMembroId));
    return c.json({ ok: true });
  });

  const EFEITOS: Efeito[] = ['reforca', 'contesta', 'mata'];
  app.post('/api/ideias/:id/resultado', async (c) => {
    const idIdeia = c.req.param('id');
    if (!/^\d{1,18}$/.test(idIdeia)) return c.notFound();
    const { texto, efeito } = await c.req.json<{ texto?: string; efeito?: string }>().catch(() => ({}) as { texto?: string; efeito?: string });
    const t = String(texto ?? '').trim().slice(0, 2000);
    if (!t || !EFEITOS.includes(efeito as Efeito)) return c.json({ erro: 'texto e efeito (reforca, contesta ou mata) são obrigatórios' }, 400);
    const ok = await registrarResultadoTeste(sql, Number(idIdeia), t, efeito as Efeito);
    return ok ? c.json({ ok: true }) : c.notFound();
  });

  app.get('/api/diagnostico', async (c) => c.json(await lerDiagnostico(sql, deepseekEmUso())));
  app.get('/api/fila', async (c) => (dep.fila ? c.json(await dep.fila.estado()) : c.json({ erro: 'fila de análise indisponível neste servidor' }, 503)));
  app.get('/api/ranking', async (c) => c.json(await lerEstadoRanking(sql)));
  // Só grava o pedido: quem gera é o tick do servidor (src/ranking/ranking.ts), um por vez.
  app.post('/api/ranking/refazer', async (c) => {
    await pedirRanking(sql, 'manual');
    return c.json({ pedido: true }, 202);
  });
  // Segunda triagem: o estado e o pedido manual. Quem tria é o tick do servidor (src/triagem2/triagem2.ts), um por vez.
  app.get('/api/triagem2', async (c) => c.json(await lerEstadoTriagem2(sql, { rapido: cfg.modelos[0] })));
  app.post('/api/triagem2/refazer', async (c) => {
    const ideiaId = objeto(await c.req.json().catch(() => null)).ideiaId;
    if (typeof ideiaId !== 'number' || !Number.isSafeInteger(ideiaId) || ideiaId <= 0) return c.json({ erro: 'corpo precisa ser {"ideiaId": <id da ideia>}' }, 400);
    // Idempotente para a mesma ideia; com o pedido de outra esperando, recusa (não troca nem enfileira).
    const r = await pedirTriagem2(sql, ideiaId);
    if (r === 'inexistente') return c.json({ erro: 'ideia não encontrada ou morta' }, 404);
    if (r === 'ocupado') return c.json({ erro: MOTIVO_TRIAGEM2.ocupado }, 409);
    return c.json({ pedido: true }, 202);
  });

  app.get('/api/ajustes', async (c) => c.json(await lerTodosAjustes(sql)));
  app.put('/api/ajustes', bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ erro: 'corpo grande demais' }, 413) }), async (c) => {
    const v = validarAjustes(await c.req.json().catch(() => null));
    if ('erro' in v) return c.json({ erro: v.erro }, 400);
    await gravarAjustes(sql, v.mudancas);
    return c.json(await lerTodosAjustes(sql));
  });

  app.get('/api/precos', async (c) => c.json(await listarPrecos(sql)));
  app.post('/api/precos', async (c) => {
    const v = validarPreco(await c.req.json().catch(() => null));
    if ('erro' in v) return c.json({ erro: v.erro }, 400);
    return c.json(await gravarPreco(sql, v.preco), 201);
  });

  return app;
}
