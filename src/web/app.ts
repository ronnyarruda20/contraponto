import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import type { Config } from '../config.js';
import type { Sql } from '../db/conexao.js';
import { grafoAcervo, lerAjustesRodada, lerIdeia, registrarResultadoTeste, type Efeito } from '../db/acervo.js';
import { lerMonitor } from '../db/monitor.js';
import * as repo from '../db/repositorio.js';
import { resumoRodadas } from '../db/rodadas.js';
import { gravarItens, validarEntrada } from '../externo/entrada.js';
import { gravarEstado, validarEstado } from '../externo/estado.js';
import type { Comprimento } from '../motor/prompt.js';
import type { criarRodadas } from '../rodada/rodada.js';
import type { Evento, Executor } from '../sala/executor.js';
import { criarAuth } from './auth.js';
import { paginaEntrar, paginaInicio, paginaSala } from './paginas.js';
import { paginaAcervo, paginaAjustes } from './paginasAcervo.js';
import { paginaMonitor } from './paginaMonitor.js';
import { exigirToken } from './token.js';

const lista = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);

export function criarApp(dep: { sql: Sql; executor: Executor; cfg: Config; rodadas: ReturnType<typeof criarRodadas> }) {
  const { sql, executor, cfg, rodadas } = dep;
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
    return r ? c.json(r) : c.json({ erro: 'nenhuma rodada ainda' }, 404);
  });

  app.use('*', exigir);

  const MAX_CONTEXTO = 20_000;
  const inteiro = (v: unknown, min: number, max: number, atual: number) => {
    const n = Math.round(Number(v));
    return v === '' || v == null || !Number.isFinite(n) ? atual : Math.min(max, Math.max(min, n));
  };

  app.get('/ajustes', async (c) => c.html(paginaAjustes(await lerAjustesRodada(sql), c.req.query('salvo') === '1')));

  // 20.000 caracteres acentuados viram até ~240 KB no formulário (UTF-8 + percent-encoding): 512 KB dá folga.
  app.post('/ajustes', bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.text('Formulário grande demais.', 413) }), async (c) => {
    const f = await c.req.parseBody();
    const contexto = String(f.contexto_dono ?? '').trim();
    if (contexto.length > MAX_CONTEXTO) return c.text(`O contexto passa de ${MAX_CONTEXTO} caracteres.`, 413);
    const atuais = await lerAjustesRodada(sql);
    await repo.gravarTexto(sql, 'contexto_dono', contexto);
    await repo.gravarTexto(sql, 'max_itens_rodada', String(inteiro(f.max_itens_rodada, 1, 40, atuais.maxItensRodada)));
    await repo.gravarTexto(sql, 'max_ideias_debate', String(inteiro(f.max_ideias_debate, 1, 8, atuais.maxIdeiasDebate)));
    await repo.gravarTexto(sql, 'rodadas_diaria', String(inteiro(f.rodadas_diaria, 1, 6, atuais.rodadasDiaria)));
    return c.redirect('/ajustes?salvo=1', 303);
  });

  app.get('/acervo', (c) => c.html(paginaAcervo()));
  app.get('/api/acervo', async (c) => c.json(await grafoAcervo(sql)));
  app.get('/monitor', (c) => c.html(paginaMonitor()));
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
    const assuntos = titulos.map((t, i) => ({ titulo: t.trim(), texto: (textos[i] ?? '').trim() })).filter((a) => a.titulo && a.texto);
    const nomes = lista(f.membro_nome), papeis = lista(f.membro_papel), pers = lista(f.membro_personalidade);
    const modelosEsc = lista(f.membro_modelo), racs = lista(f.membro_raciocinio);
    const membros = nomes.map((nome, i) => ({
      nome: nome.trim(), papel: (papeis[i] ?? '').trim(), personalidadeTexto: (pers[i] ?? '').trim() || null,
      temperatura: 0.8, comprimento: 'medio' as Comprimento,
      modelo: cfg.modelos.includes(modelosEsc[i]) ? modelosEsc[i] : cfg.modelos[0], raciocinio: racs[i] === '1',
    })).filter((m) => m.nome && m.papel);
    const titulo = String(f.titulo ?? '').trim();
    if (!titulo || !assuntos.length || membros.length < 2) return c.text('Preencha título, ao menos um assunto e dois membros.', 400);
    if (new Set(membros.map((m) => m.nome.toLowerCase())).size !== membros.length) return c.text('Os membros precisam de nomes diferentes.', 400);
    const ajustes = await repo.lerAjustes(sql);
    const bytes = assuntos.reduce((n, a) => n + Buffer.byteLength(a.titulo + a.texto), 0);
    if (bytes > ajustes.tamanhoMaxAssuntoKb * 1024) return c.text(`Os assuntos passam de ${ajustes.tamanhoMaxAssuntoKb} KB.`, 413);
    const rodadas = Math.min(50, Math.max(1, Number(f.rodadas) || ajustes.rodadasPadrao));
    const id = await repo.criarSala(sql, { titulo, rodadas, assuntos, membros });
    return c.redirect(`/salas/${id}`, 303);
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

  return app;
}
