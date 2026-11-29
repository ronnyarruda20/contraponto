# Contraponto — Plano 3: tela do acervo, relatório da manhã e contexto do dono

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O dono abre o Contraponto de manhã e vê o relatório da rodada do dia na página inicial (texto do curador, os fios de debate com link para cada conversa e a tabela de notas de cada membro); em `/acervo` vê o grafo das ideias no visual Palco, clica numa ideia para ler histórico, itens e teste, e registra o resultado do teste; em `/ajustes` escreve o contexto dele.

**Architecture:** Só leitura e tela sobre o que o Plano 2 grava. Peças novas: leituras do acervo e das rodadas (`src/db/acervo.ts`, `src/db/rodadas.ts`), layout compartilhado (`src/web/layout.ts`), cartão do relatório (`src/web/relatorio.ts`), páginas do acervo e dos ajustes (`src/web/paginasAcervo.ts`) e o JS do grafo (`public/acervo.js`, Cytoscape.js servido do `node_modules`). A rota de resultado de teste já existe (Plano 2, Task 9).

> **Revisado em 29/11 para o brainstorm do Plano 2:** a rodada não tem mais uma sala só. Ela tem até 5 fios
> (`rodada_fio`, uma sala por ideia debatida) e as notas de cada membro (`relatorio.notas`). O relatório mostra os
> fios e as notas; o custo soma triagem, brainstorm, curador e as falas de todos os fios.

**Tech Stack:** o mesmo dos Planos 1 e 2 + **Cytoscape.js 3** (MIT) como dependência de produção.

**Spec:** `docs/superpowers/specs/2026-11-29-contraponto-design.md` §9 (visual Palco), §10.2 (relatório da manhã), §10.3 (acervo vivo e tela), §10.4 (contexto do dono). **Pré-requisito:** Planos 1 e 2 concluídos e verdes (`npx vitest run`).

## Global Constraints

- Tudo das Global Constraints dos Planos 1 e 2 continua valendo.
- Dado de terceiros (título de item, motivo do curador, texto do relatório) **nunca** vira HTML: no servidor passa pelo `html`/`esc`; no navegador só `textContent`. Link de item só vira `<a>` se começar com `https://` ou `http://` (conferido de novo no navegador).
- Cytoscape.js servido de `/vendor/cytoscape.min.js`, lido de `node_modules/cytoscape/dist/`. ⛔ Nenhum script de CDN.
- Cor do estado da ideia (nó e etiqueta): `nova` `#7FB2FF` · `em_teste` `#FFB547` · `forte` `#3EE68B` · `morta` `#6B6488`.
- Tamanho do nó: `min(90, 26 + 8 × max(0, força))` px.
- Arestas: `apoia` `#3EE68B`, `contradiz` `#FF4D6D`, `fundida` tracejada e apagada.
- Filtro por estado; `morta` começa **desligado**.
- Resultado de teste: efeitos `reforca` (+2), `contesta` (−2), `mata` (pede confirmação). Só aparece em ideia que não está morta.
- Contexto do dono: até **20.000 caracteres**, guardado em `ajuste.contexto_dono`. Também editáveis na mesma tela: `max_itens_rodada` (1 a 40), `max_ideias_debate` (1 a 8) e `rodadas_diaria` (1 a 6).
- Relatório da manhã: última rodada em destaque, com as 6 anteriores em lista curta. Custo da rodada = triagem + brainstorm + curador + falas de **todos os fios**; sem nenhum preço → "sem preço".
- Fios no relatório: título, votos, estado (`debatendo`, `ok`, `falhou`) e link para a sala, mais votados primeiro.
- Notas no relatório: uma linha por ideia debatida, uma coluna por membro e a média; nota a **mais de 3 pontos da média** da linha fica marcada (quem discordou). Nota nula aparece como "–" e fica fora da média.

---

## Estrutura de arquivos

```
dev/semente-acervo.sql · dev/limpar-semente.sql   # ideias de exemplo para conferir a tela
src/
  db/acervo.ts              # (modifica) grafoAcervo, lerIdeia
  db/rodadas.ts             # resumoRodadas
  web/layout.ts             # layout, topo (navegação), dinheiro
  web/relatorio.ts          # cartão do relatório da manhã
  web/paginasAcervo.ts      # páginas do acervo e dos ajustes
  web/paginas.ts            # (modifica) usa layout.ts; página inicial com o relatório
  web/app.ts                # (modifica) rotas novas e arquivos estáticos
public/acervo.js · public/palco.css (modifica)
test/
  ajuda/app.ts              # app de teste com sessão
  leituraAcervo.test.ts · telas.test.ts
```

---

### Task 1: Leituras do acervo e das rodadas

**Files:**
- Create: `src/db/rodadas.ts`
- Modify: `src/db/acervo.ts`
- Test: `test/leituraAcervo.test.ts`

**Interfaces:**
- Consumes: `EstadoIdeia` (Plano 2, Task 4) · `Rodada`, `Relatorio`, `membrosRodada` (Plano 2, Task 7) · `criarSala`, `gravarFala` (Plano 1) · `Sql`.
- Produces:
  - `type Grafo = { ideias: { id: number; titulo: string; estado: EstadoIdeia; forca: number }[]; relacoes: { de: number; para: number; tipo: 'apoia' | 'contradiz' | 'fundida' }[] }`
  - `grafoAcervo(sql): Promise<Grafo>` (todas as ideias, mortas inclusive, por id)
  - `type IdeiaDetalhe = { id: number; titulo: string; descricao: string; teste: string; estado: EstadoIdeia; forca: number; criadaEm: Date; atualizadaEm: Date; eventos: { tipo: string; motivo: string; autor: 'curador' | 'dono'; criadaEm: Date; dia: string | null }[]; itens: { id: number; fonte: string; titulo: string; link: string | null; resumo: string }[]; relacoes: { id: number; titulo: string; tipo: 'apoia' | 'contradiz' | 'fundida'; sentido: 'saida' | 'entrada' }[] }`
  - `lerIdeia(sql, id: number): Promise<IdeiaDetalhe | null>` (eventos do mais antigo ao mais novo; `dia` = dia da rodada do evento, `AAAA-MM-DD`)
  - `type ResumoRodada = { id: number; dia: string; estado: Rodada['estado']; motivo: string | null; relatorio: Relatorio | null; itensConsiderados: number; itensTriados: number; fios: FioRodada[]; custoUsd: number | null }`
  - `resumoRodadas(sql, limite?: number): Promise<ResumoRodada[]>` (por dia, mais recente primeiro; padrão 7; fios por votos e depois chave)
  - Consome também `FioRodada` (Plano 2, Task 8).

- [ ] **Step 1: Testes (falham)**

```ts
// test/leituraAcervo.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grafoAcervo, lerIdeia } from '../src/db/acervo.js';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { resumoRodadas } from '../src/db/rodadas.js';
import { membrosRodada } from '../src/rodada/rodada.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('leituras do acervo', () => {
  let a = 0, b = 0, item = 0;

  beforeAll(async () => {
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia) VALUES ('2026-12-01') RETURNING id`;
    item = Number((await sql`INSERT INTO item_externo (origem, id_origem, fonte, titulo, link, resumo) VALUES ('t', 'x1', 'hn', 'Sinal', 'https://ex.com/1', 'r') RETURNING id`)[0].id);
    a = Number((await sql`INSERT INTO ideia (titulo, descricao, teste, forca) VALUES ('A', 'desc A', 'falar com 5', 2) RETURNING id`)[0].id);
    b = Number((await sql`INSERT INTO ideia (titulo, descricao, estado) VALUES ('B', 'desc B', 'morta') RETURNING id`)[0].id);
    const [{ id: ev }] = await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, rodada_id, autor) VALUES (${a}, 'nasceu', 'item 1', ${rod}, 'curador') RETURNING id`;
    await sql`INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor) VALUES (${a}, 'resultado_teste', '2 pagariam', 'dono')`;
    await sql`INSERT INTO ideia_item (ideia_id, item_externo_id, evento_id) VALUES (${a}, ${item}, ${ev})`;
    await sql`INSERT INTO ideia_relacao (de, para, tipo) VALUES (${b}, ${a}, 'fundida')`;
  });

  it('grafo traz todas as ideias, mortas inclusive, e as relações', async () => {
    expect(await grafoAcervo(sql)).toEqual({
      ideias: [
        { id: a, titulo: 'A', estado: 'nova', forca: 2 },
        { id: b, titulo: 'B', estado: 'morta', forca: 0 },
      ],
      relacoes: [{ de: b, para: a, tipo: 'fundida' }],
    });
  });

  it('detalhe traz histórico com o dia da rodada, itens e relações nos dois sentidos', async () => {
    const i = (await lerIdeia(sql, a))!;
    expect(i).toMatchObject({ id: a, titulo: 'A', descricao: 'desc A', teste: 'falar com 5', estado: 'nova', forca: 2 });
    expect(i.eventos).toEqual([
      expect.objectContaining({ tipo: 'nasceu', motivo: 'item 1', autor: 'curador', dia: '2026-12-01' }),
      expect.objectContaining({ tipo: 'resultado_teste', motivo: '2 pagariam', autor: 'dono', dia: null }),
    ]);
    expect(i.itens).toEqual([{ id: item, fonte: 'hn', titulo: 'Sinal', link: 'https://ex.com/1', resumo: 'r' }]);
    expect(i.relacoes).toEqual([{ id: b, titulo: 'B', tipo: 'fundida', sentido: 'entrada' }]);
    expect((await lerIdeia(sql, b))!.relacoes).toEqual([{ id: a, titulo: 'A', tipo: 'fundida', sentido: 'saida' }]);
    expect(await lerIdeia(sql, 999999)).toBeNull();
  });
});

describe('resumo das rodadas', () => {
  it('soma triagem, brainstorm, curador e as falas de todos os fios; traz os fios; sem preço nenhum dá null', async () => {
    const sala = () => repo.criarSala(sql, { titulo: 'Fio', rodadas: 1, assuntos: [{ titulo: 'x', texto: 'y' }], membros: membrosRodada('deepseek-flash') });
    const s1 = await sala(), s2 = await sala();
    await repo.gravarFala(sql, { salaId: s1, autorTipo: 'membro', salaMembroId: null, texto: 'f1', custoUsd: 0.01 });
    await repo.gravarFala(sql, { salaId: s2, autorTipo: 'membro', salaMembroId: null, texto: 'f2', custoUsd: 0.005 });
    await repo.gravarFala(sql, { salaId: s2, autorTipo: 'membro', salaMembroId: null, texto: 'f3', custoUsd: null });
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia, estado, custo_triagem, custo_brainstorm, custo_curador, itens_considerados, itens_triados)
      VALUES ('2026-12-03', 'pronta', 0.001, 0.004, 0.02, 40, ${sql.json([{ id: 1, motivo: 'm' }, { id: 2, motivo: 'm' }])}) RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, ideia_id, titulo, votos, sala_id, estado) VALUES
      (${rod}, 'c1', NULL, 'Menos votada', 1, ${s1}, 'ok'),
      (${rod}, 'c2', NULL, 'Mais votada', 3, ${s2}, 'falhou')`;
    await sql`INSERT INTO rodada (dia, estado) VALUES ('2026-12-02', 'vazia')`;
    const [hoje, ontem, anteontem] = await resumoRodadas(sql);
    expect(hoje).toMatchObject({ dia: '2026-12-03', estado: 'pronta', itensConsiderados: 40, itensTriados: 2 });
    expect(hoje.custoUsd).toBeCloseTo(0.04, 6);
    expect(hoje.fios).toEqual([
      { chave: 'c2', ideiaId: null, titulo: 'Mais votada', votos: 3, salaId: s2, estado: 'falhou' },
      { chave: 'c1', ideiaId: null, titulo: 'Menos votada', votos: 1, salaId: s1, estado: 'ok' },
    ]);
    expect(ontem).toMatchObject({ dia: '2026-12-02', estado: 'vazia', custoUsd: null, fios: [], itensTriados: 0 });
    expect(anteontem.dia).toBe('2026-12-01');
    expect(await resumoRodadas(sql, 1)).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run test/leituraAcervo.test.ts`
Expected: FAIL — `grafoAcervo` não exportado e `../src/db/rodadas.js` não encontrado

- [ ] **Step 3: Implementar as leituras do acervo (fim de `src/db/acervo.ts`)**

```ts
export type TipoRelacao = 'apoia' | 'contradiz' | 'fundida';
export type Grafo = {
  ideias: { id: number; titulo: string; estado: EstadoIdeia; forca: number }[];
  relacoes: { de: number; para: number; tipo: TipoRelacao }[];
};
export type IdeiaDetalhe = {
  id: number; titulo: string; descricao: string; teste: string; estado: EstadoIdeia; forca: number; criadaEm: Date; atualizadaEm: Date;
  eventos: { tipo: string; motivo: string; autor: 'curador' | 'dono'; criadaEm: Date; dia: string | null }[];
  itens: { id: number; fonte: string; titulo: string; link: string | null; resumo: string }[];
  relacoes: { id: number; titulo: string; tipo: TipoRelacao; sentido: 'saida' | 'entrada' }[];
};

export async function grafoAcervo(sql: Sql): Promise<Grafo> {
  const ideias = await sql`SELECT id, titulo, estado, forca FROM ideia ORDER BY id`;
  const relacoes = await sql`SELECT de, para, tipo FROM ideia_relacao ORDER BY de, para, tipo`;
  return {
    ideias: ideias.map((i) => ({ id: Number(i.id), titulo: i.titulo, estado: i.estado, forca: i.forca })),
    relacoes: relacoes.map((r) => ({ de: Number(r.de), para: Number(r.para), tipo: r.tipo })),
  };
}

export async function lerIdeia(sql: Sql, id: number): Promise<IdeiaDetalhe | null> {
  const [i] = await sql`SELECT id, titulo, descricao, teste, estado, forca, criada_em, atualizada_em FROM ideia WHERE id = ${id}`;
  if (!i) return null;
  const eventos = await sql`
    SELECT e.tipo, e.motivo, e.autor, e.criada_em, r.dia::text AS dia
    FROM ideia_evento e LEFT JOIN rodada r ON r.id = e.rodada_id
    WHERE e.ideia_id = ${id} ORDER BY e.id`;
  const itens = await sql`
    SELECT x.id, x.fonte, x.titulo, x.link, x.resumo
    FROM ideia_item ii JOIN item_externo x ON x.id = ii.item_externo_id
    WHERE ii.ideia_id = ${id} ORDER BY x.id`;
  const relacoes = await sql`
    SELECT r.para AS outra, o.titulo, r.tipo, 'saida' AS sentido FROM ideia_relacao r JOIN ideia o ON o.id = r.para WHERE r.de = ${id}
    UNION ALL
    SELECT r.de, o.titulo, r.tipo, 'entrada' FROM ideia_relacao r JOIN ideia o ON o.id = r.de WHERE r.para = ${id}
    ORDER BY 3, 1`;
  return {
    id: Number(i.id), titulo: i.titulo, descricao: i.descricao, teste: i.teste, estado: i.estado, forca: i.forca,
    criadaEm: i.criada_em, atualizadaEm: i.atualizada_em,
    eventos: eventos.map((e) => ({ tipo: e.tipo, motivo: e.motivo, autor: e.autor, criadaEm: e.criada_em, dia: e.dia ?? null })),
    itens: itens.map((x) => ({ id: Number(x.id), fonte: x.fonte, titulo: x.titulo, link: x.link ?? null, resumo: x.resumo })),
    relacoes: relacoes.map((r) => ({ id: Number(r.outra), titulo: r.titulo, tipo: r.tipo, sentido: r.sentido })),
  };
}
```

- [ ] **Step 4: Implementar `src/db/rodadas.ts`**

```ts
import type { FioRodada, Relatorio, Rodada } from '../rodada/rodada.js';
import type { Sql } from './conexao.js';

export type ResumoRodada = {
  id: number; dia: string; estado: Rodada['estado']; motivo: string | null; relatorio: Relatorio | null;
  itensConsiderados: number; itensTriados: number; fios: FioRodada[]; custoUsd: number | null;
};

/**
 * Custo da rodada = triagem + brainstorm (propor, votar, notas) + curador + falas de todos os fios.
 * Parte sem preço não soma; nada com preço → null.
 */
export async function resumoRodadas(sql: Sql, limite = 7): Promise<ResumoRodada[]> {
  const linhas = await sql`
    SELECT r.id, r.dia::text AS dia, r.estado, r.motivo, r.relatorio, r.itens_considerados,
           jsonb_array_length(r.itens_triados) AS n_triados, r.custo_triagem, r.custo_brainstorm, r.custo_curador,
           (SELECT sum(f.custo_usd) FROM fala f JOIN rodada_fio rf ON rf.sala_id = f.sala_id WHERE rf.rodada_id = r.id) AS custo_falas
    FROM rodada r ORDER BY r.dia DESC LIMIT ${limite}`;
  if (!linhas.length) return [];
  const fios = await sql`
    SELECT rodada_id, chave, ideia_id, titulo, votos, sala_id, estado FROM rodada_fio
    WHERE rodada_id IN ${sql(linhas.map((l) => l.id))} ORDER BY votos DESC, chave`;
  return linhas.map((l) => {
    const partes = [l.custo_triagem, l.custo_brainstorm, l.custo_curador, l.custo_falas].filter((v) => v != null).map(Number);
    return {
      id: Number(l.id), dia: l.dia, estado: l.estado, motivo: l.motivo, relatorio: l.relatorio ?? null,
      itensConsiderados: l.itens_considerados, itensTriados: l.n_triados,
      fios: fios.filter((f) => f.rodada_id === l.id).map((f) => ({
        chave: f.chave, ideiaId: f.ideia_id == null ? null : Number(f.ideia_id), titulo: f.titulo, votos: f.votos,
        salaId: f.sala_id == null ? null : Number(f.sala_id), estado: f.estado,
      })),
      custoUsd: partes.length ? partes.reduce((s, v) => s + v, 0) : null,
    };
  });
}
```

- [ ] **Step 5: Rodar e ver passar**

Run: `npx vitest run test/leituraAcervo.test.ts`
Expected: PASS (3 testes)

- [ ] **Step 6: Commit**

```bash
git add src/db/acervo.ts src/db/rodadas.ts test/leituraAcervo.test.ts
git commit -m "Leituras do acervo (grafo e detalhe da ideia) e resumo das rodadas com fios e custo"
```

---

### Task 2: Layout compartilhado e relatório da manhã na página inicial

**Files:**
- Create: `src/web/layout.ts`, `src/web/relatorio.ts`, `test/ajuda/app.ts`
- Modify: `src/web/paginas.ts`, `src/web/app.ts`, `public/palco.css`
- Test: `test/telas.test.ts`

**Interfaces:**
- Consumes: `html`, `Html` (Plano 1) · `ResumoRodada`, `resumoRodadas` (Task 1) · `FioRodada`, `membrosRodada` (Plano 2, Task 8) · `NotaMembro` (Plano 2, Task 6) · `criarApp` com `rodadas` (Plano 2, Task 9) · `criarRodadas` (Plano 2) · `clienteRodada` (ajuda de teste do Plano 2).
- Produces:
  - `layout(titulo: string, corpo: Html, scripts?: Html | ''): string` · `dinheiro(v: number | null): string` · `type Secao = 'salas' | 'acervo' | 'ajustes'` · `topo(atual: Secao): Html` (em `src/web/layout.ts`)
  - `cartaoRodadas(rodadas: ResumoRodada[]): Html` (em `src/web/relatorio.ts`)
  - `paginaInicio(salas, modelos, rodadasPadrao, rodadas?: ResumoRodada[])` — novo último parâmetro
  - ajuda de teste `appDeTeste(sql: Sql): Promise<{ app: Hono; rodadas: ReturnType<typeof criarRodadas>; comSessao(init?: RequestInit): RequestInit }>`

- [ ] **Step 1: Ajuda de teste `test/ajuda/app.ts`**

```ts
// test/ajuda/app.ts — app completo com cliente falso e um cookie de sessão válido.
import bcrypt from 'bcryptjs';
import type { Config } from '../../src/config.js';
import type { Sql } from '../../src/db/conexao.js';
import { criarRodadas } from '../../src/rodada/rodada.js';
import { criarExecutor } from '../../src/sala/executor.js';
import { criarApp } from '../../src/web/app.js';
import { clienteRodada } from './clienteRodada.js';

export async function appDeTeste(sql: Sql) {
  const cfg: Config = {
    databaseUrl: '', deepseekApiKey: 'k', senhaHash: bcrypt.hashSync('certa', 4), segredoSessao: 's'.repeat(32),
    porta: 0, cookieSeguro: false, modelos: ['deepseek-flash', 'deepseek-v4-pro'], entradaToken: 'e'.repeat(40),
  };
  const cli = clienteRodada();
  const executor = criarExecutor({ sql, cliente: cli });
  const rodadas = criarRodadas({ sql, cliente: cli, executor, modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' } });
  const app = criarApp({ sql, executor, cfg, rodadas });
  const r = await app.request('/entrar', { method: 'POST', body: new URLSearchParams({ senha: 'certa' }) });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const comSessao = (init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as object), cookie } });
  return { app, rodadas, comSessao };
}
```

- [ ] **Step 2: Testes da página inicial (falham)**

```ts
// test/telas.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import * as repo from '../src/db/repositorio.js';
import { membrosRodada } from '../src/rodada/rodada.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
let t: Awaited<ReturnType<typeof appDeTeste>>;
beforeAll(async () => { sql = await bancoDeTeste(); t = await appDeTeste(sql); });
afterAll(() => sql.end());

const pagina = async (url: string) => (await t.app.request(url, t.comSessao())).text();

describe('página inicial', () => {
  it('sem rodada, explica de onde ela vem e mostra a navegação', async () => {
    const p = await pagina('/');
    expect(p).toContain('Nenhuma rodada ainda');
    expect(p).toContain('href="/acervo"');
    expect(p).toContain('href="/ajustes"');
  });

  it('mostra o relatório da última rodada escapado, com contagens, destaques, fios, notas e as anteriores', async () => {
    const [{ id: ideia }] = await sql`INSERT INTO ideia (titulo, descricao) VALUES ('x', 'd') RETURNING id`;
    const salaId = await repo.criarSala(sql, { titulo: 'Fio', rodadas: 1, assuntos: [{ titulo: 'x', texto: 'y' }], membros: membrosRodada('deepseek-flash') });
    const rel = {
      texto: 'Dia <script>alert(1)</script> bom.',
      contagens: { nasceram: 2, reforcadas: 1, contestadas: 0, fundidas: 0, mudaram: 0, morreram: 1 },
      destaques: [{ id: Number(ideia), titulo: 'Ideia <b>forte</b>' }],
      notas: [
        { chave: 'c1', membro: 'Caçador', nota: 9, motivo: 'vende' },
        { chave: 'c1', membro: 'Cético', nota: 2, motivo: 'quem paga?' },
        { chave: 'c1', membro: 'Pragmático', nota: 8, motivo: 'teste barato' },
        { chave: 'c2', membro: 'Caçador', nota: null, motivo: '' },
      ],
      descartes: ['operação 3 (voar): operação desconhecida'],
    };
    const [{ id: rod }] = await sql`INSERT INTO rodada (dia, estado, relatorio, itens_considerados, itens_triados, custo_triagem)
      VALUES ('2026-12-02', 'pronta', ${sql.json(rel)}, 40, ${sql.json([{ id: 1, motivo: 'm' }])}, 0.002) RETURNING id`;
    await sql`INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, sala_id, estado) VALUES
      (${rod}, 'c1', 'Lembrete <i>por</i> WhatsApp', 3, ${salaId}, 'ok'),
      (${rod}, 'c2', 'Painel de faltas', 2, NULL, 'falhou')`;
    await sql`INSERT INTO rodada (dia, estado, motivo) VALUES ('2026-12-01', 'falhou', 'curador falhou: x')`;
    const p = await pagina('/');
    expect(p).toContain('RELATÓRIO DA MANHÃ · 02/12/2026');
    expect(p).toContain('Dia &lt;script&gt;alert(1)&lt;/script&gt; bom.');
    expect(p).not.toContain('<script>alert(1)');
    expect(p).toContain(`<a href="/acervo?ideia=${ideia}">Ideia &lt;b&gt;forte&lt;/b&gt;</a>`);
    expect(p).toContain('+2 nasceram');
    expect(p).toContain('1 de 40 itens · 2 fios');
    expect(p).toContain('US$ 0,0020');
    expect(p).toContain(`<a href="/salas/${salaId}">Lembrete &lt;i&gt;por&lt;/i&gt; WhatsApp</a>`);
    expect(p).toContain('3 votos · ok');
    expect(p).toContain('2 votos · falhou');
    // Média de c1 = (9 + 2 + 8) / 3 = 6,3: o 2 do Cético está a mais de 3 pontos e fica marcado.
    expect(p).toContain('<td class="mono isolada" title="quem paga?">2</td>');
    expect(p).toContain('<td class="mono" title="vende">9</td>');
    expect(p).toContain('<td class="mono media">6,3</td>');
    expect(p).toContain('<td class="mono" title="">–</td>');
    expect(p).toContain('01/12/2026 · falhou');
    expect(p).toContain('1 operação(ões) do curador descartada(s)');
  });
});
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `npx vitest run test/telas.test.ts`
Expected: FAIL — `Nenhuma rodada ainda` e `RELATÓRIO DA MANHÃ` ausentes da página

- [ ] **Step 4: Criar `src/web/layout.ts`** (o `layout` sai de `paginas.ts` sem mudar)

```ts
import { html, type Html } from './html.js';

export function layout(titulo: string, corpo: Html, scripts: Html | '' = ''): string {
  return String(html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo} · Contraponto</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Geist+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/palco.css">
</head>
<body>${corpo}${scripts}</body>
</html>`);
}

export const dinheiro = (v: number | null) => (v == null ? 'sem preço' : `US$ ${v.toFixed(4).replace('.', ',')}`);

export type Secao = 'salas' | 'acervo' | 'ajustes';

export function topo(atual: Secao): Html {
  const link = (href: string, nome: string, chave: Secao) =>
    html`<a class="nav${atual === chave ? ' ativo' : ''}" href="${href}">${nome}</a>`;
  return html`<header class="topo"><a class="marca" href="/">contraponto</a>
  <nav class="navegacao">${link('/', 'Salas', 'salas')}${link('/acervo', 'Acervo', 'acervo')}${link('/ajustes', 'Ajustes', 'ajustes')}
    <form method="post" action="/sair"><button class="botao-fantasma">Sair</button></form></nav></header>`;
}
```

- [ ] **Step 5: Criar `src/web/relatorio.ts`**

```ts
import type { ResumoRodada } from '../db/rodadas.js';
import type { NotaMembro } from '../rodada/brainstorm.js';
import type { FioRodada } from '../rodada/rodada.js';
import { html, type Html } from './html.js';
import { dinheiro } from './layout.js';

const ESTADO: Record<ResumoRodada['estado'], string> = {
  triando: 'triando os itens…',
  divergindo: 'os membros estão propondo ideias…',
  debatendo: 'as ideias estão em debate…',
  convergindo: 'notas e curador…',
  pronta: 'pronta',
  vazia: 'sem debate hoje',
  falhou: 'falhou',
};
const data = (dia: string) => dia.split('-').reverse().join('/');
const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;
const umaCasa = (v: number) => v.toFixed(1).replace('.', ',');

function listaFios(fios: FioRodada[]): Html | '' {
  if (!fios.length) return '';
  return html`<ol class="fios">${fios.map((f) => html`<li>${f.salaId ? html`<a href="/salas/${f.salaId}">${f.titulo}</a>` : html`<span>${f.titulo}</span>`}
    <span class="mono mudo">${plural(f.votos, 'voto')} · ${f.estado}</span></li>`)}</ol>`;
}

/** Uma linha por ideia debatida, uma coluna por membro. Nota a mais de 3 pontos da média da linha fica marcada. */
function tabelaNotas(notas: NotaMembro[], fios: FioRodada[]): Html | '' {
  if (!notas.length) return '';
  const membros = [...new Set(notas.map((n) => n.membro))];
  const chaves = [...new Set([...fios.map((f) => f.chave), ...notas.map((n) => n.chave)])].filter((c) => notas.some((n) => n.chave === c));
  const titulo = (c: string) => fios.find((f) => f.chave === c)?.titulo ?? c;
  return html`<table class="notas">
  <thead><tr><th>Ideia</th>${membros.map((m) => html`<th>${m}</th>`)}<th>média</th></tr></thead>
  <tbody>${chaves.map((c) => {
    const daLinha = membros.map((m) => notas.find((n) => n.chave === c && n.membro === m));
    const validas = daLinha.map((n) => n?.nota).filter((v): v is number => typeof v === 'number');
    const media = validas.length ? validas.reduce((s, v) => s + v, 0) / validas.length : null;
    return html`<tr><th scope="row">${titulo(c)}</th>${daLinha.map((n) => {
      const v = n?.nota;
      if (typeof v !== 'number') return html`<td class="mono" title="${n?.motivo ?? ''}">–</td>`;
      const isolada = media != null && Math.abs(v - media) > 3;
      return html`<td class="mono${isolada ? ' isolada' : ''}" title="${n!.motivo}">${v}</td>`;
    })}<td class="mono media">${media == null ? '–' : umaCasa(media)}</td></tr>`;
  })}</tbody></table>`;
}

export function cartaoRodadas(rodadas: ResumoRodada[]): Html {
  if (!rodadas.length) {
    return html`<section class="vidro relatorio"><span class="mono mudo">RELATÓRIO DA MANHÃ</span>
  <p class="mudo">Nenhuma rodada ainda. Ela começa quando o sistema de fora manda os itens e chama a rodada do dia.</p></section>`;
  }
  const [u, ...antes] = rodadas;
  const r = u.relatorio;
  const c = r?.contagens;
  return html`<section class="vidro relatorio">
  <header class="relatorio-topo">
    <span class="mono mudo">RELATÓRIO DA MANHÃ · ${data(u.dia)}</span>
    <span class="mono mudo">${ESTADO[u.estado]} · ${u.itensTriados} de ${u.itensConsiderados} itens · ${plural(u.fios.length, 'fio')} · ${dinheiro(u.custoUsd)}</span>
  </header>
  ${u.estado === 'falhou' ? html`<p class="erro">${u.motivo ?? 'falhou sem motivo registrado'}</p>` : ''}
  ${r ? html`<p class="relatorio-texto">${r.texto}</p>` : ''}
  ${c ? html`<p class="contagens mono"><span>+${c.nasceram} nasceram</span><span>${c.reforcadas} ganharam força</span><span>${c.contestadas} contestadas</span><span>${c.fundidas} fundidas</span><span>${c.morreram} morreram</span></p>` : ''}
  ${r?.destaques.length ? html`<ol class="destaques">${r.destaques.map((d) => html`<li><a href="/acervo?ideia=${d.id}">${d.titulo}</a></li>`)}</ol>` : ''}
  ${listaFios(u.fios)}
  ${tabelaNotas(r?.notas ?? [], u.fios)}
  <p class="relatorio-links"><a class="botao-fantasma" href="/acervo">Abrir o acervo</a></p>
  ${r?.descartes.length ? html`<details><summary class="mono mudo">${r.descartes.length} operação(ões) do curador descartada(s)</summary>
    <ul class="mono mudo">${r.descartes.map((d) => html`<li>${d}</li>`)}</ul></details>` : ''}
  ${antes.length ? html`<ol class="rodadas-antes mono mudo">${antes.map((a) => html`<li>${data(a.dia)} · ${ESTADO[a.estado]} · ${plural(a.fios.length, 'fio')} · ${dinheiro(a.custoUsd)}</li>`)}</ol>` : ''}
</section>`;
}
```

- [ ] **Step 6: Ajustar `src/web/paginas.ts`**

1. Apagar a `function layout(...)` e a `const DINHEIRO` (foram para `layout.ts`).
2. Trocar o import do topo por:

```ts
import type { ResumoRodada } from '../db/rodadas.js';
import type { ResumoSala, SalaCompleta } from '../db/repositorio.js';
import { html, type Html } from './html.js';
import { dinheiro, layout, topo } from './layout.js';
import { cartaoRodadas } from './relatorio.js';
```

3. Trocar todo `DINHEIRO(` por `dinheiro(`.
4. Em `paginaInicio`, mudar a assinatura para `paginaInicio(salas: ResumoSala[], modelos: string[], rodadasPadrao: number, rodadas: ResumoRodada[] = [])` e trocar o começo do corpo, do `<header class="topo">` até o `<main class="duas">` inclusive, por:

```ts
${topo('salas')}
<div class="faixa">${cartaoRodadas(rodadas)}</div>
<main class="duas">
```

- [ ] **Step 7: Passar as rodadas na rota `GET /` de `src/web/app.ts`**

Import: `import { resumoRodadas } from '../db/rodadas.js';`. Trocar a rota por:

```ts
  app.get('/', async (c) =>
    c.html(paginaInicio(await repo.listarSalas(sql), cfg.modelos, (await repo.lerAjustes(sql)).rodadasPadrao, await resumoRodadas(sql, 7))));
```

- [ ] **Step 8: CSS (fim de `public/palco.css`)**

```css
/* Plano 3: navegação, relatório da manhã, acervo e ajustes */
.navegacao { display: flex; gap: 6px; align-items: center; }
.nav { padding: 8px 14px; border-radius: 999px; color: var(--mudo); font-weight: 500; font-size: 14px; }
.nav:hover, .nav.ativo { color: var(--texto); background: var(--vidro-forte); }
.navegacao form { margin-left: 8px; }
.faixa { padding: 0 40px 24px; }
.relatorio { padding: 22px 26px; display: grid; gap: 12px; }
.relatorio-topo { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.relatorio-texto { font-size: 20px; line-height: 1.45; margin: 0; white-space: pre-wrap; }
.contagens { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; }
.contagens span { padding: 4px 10px; border-radius: 999px; background: var(--vidro-forte); }
.destaques { margin: 0; padding-left: 20px; display: grid; gap: 4px; }
.destaques a { border-bottom: 1px solid color-mix(in srgb, #FFB547 60%, transparent); }
.relatorio-links { display: flex; gap: 8px; flex-wrap: wrap; margin: 0; }
.rodadas-antes { list-style: none; padding: 10px 0 0; margin: 0; border-top: 1px solid var(--linha); display: grid; gap: 4px; }
.fios { margin: 0; padding-left: 20px; display: grid; gap: 4px; }
.fios a { border-bottom: 1px solid var(--linha); }
.notas { border-collapse: collapse; width: 100%; font-size: 14px; }
.notas th, .notas td { padding: 6px 10px; text-align: center; border-bottom: 1px solid var(--linha); }
.notas th[scope="row"] { text-align: left; font-weight: 500; }
.notas thead th { color: var(--mudo); font: 500 12px var(--mono); text-transform: uppercase; letter-spacing: .08em; }
.notas td.isolada { color: #FF4D6D; font-weight: 700; }
.notas td.media { color: var(--mudo); }
```

- [ ] **Step 9: Rodar a suíte inteira e ver passar** (`paginas.ts` mudou: as telas do Plano 1 também precisam passar)

Run: `npx vitest run`
Expected: PASS em todos os arquivos

- [ ] **Step 10: Commit**

```bash
git add src/web/layout.ts src/web/relatorio.ts src/web/paginas.ts src/web/app.ts public/palco.css test/ajuda/app.ts test/telas.test.ts
git commit -m "Relatório da manhã na página inicial e navegação entre salas, acervo e ajustes"
```

---

### Task 3: Tela do acervo (grafo, detalhe da ideia e resultado do teste)

**Files:**
- Create: `src/web/paginasAcervo.ts`, `public/acervo.js`, `dev/semente-acervo.sql`, `dev/limpar-semente.sql`
- Modify: `src/web/app.ts`, `public/palco.css`, `package.json`
- Test: `test/telas.test.ts` (acrescenta casos)

**Interfaces:**
- Consumes: `layout`, `topo` (Task 2) · `grafoAcervo`, `lerIdeia` (Task 1) · `ESTADOS`, `EstadoIdeia` (Plano 2) · `POST /api/ideias/:id/resultado` (Plano 2, Task 9).
- Produces:
  - `COR_ESTADO: Record<EstadoIdeia, string>` · `paginaAcervo(): string` (em `src/web/paginasAcervo.ts`)
  - Rotas: `GET /acervo` (sessão) · `GET /api/acervo` (sessão) → `Grafo` · `GET /api/ideias/:id` (sessão) → `IdeiaDetalhe` · `404` · `GET /vendor/cytoscape.min.js` e `GET /acervo.js` (estáticos, sem sessão)

- [ ] **Step 1: Instalar o Cytoscape**

Run: `npm install cytoscape@^3.30.0`
Expected: `cytoscape` aparece em `dependencies` do `package.json` e existe `node_modules/cytoscape/dist/cytoscape.min.js`

- [ ] **Step 2: Acrescentar os testes (falham)**

No fim de `test/telas.test.ts`:

```ts
describe('tela do acervo', () => {
  it('a página traz o grafo, os filtros, o Cytoscape local e o script', async () => {
    const p = await pagina('/acervo');
    expect(p).toContain('id="grafo"');
    expect(p).toContain('<script src="/vendor/cytoscape.min.js"></script>');
    expect(p).toContain('<script type="module" src="/acervo.js"></script>');
    expect(p).toContain('value="morta"');
    expect(p).not.toMatch(/value="morta" checked/);
    expect(p).toMatch(/value="nova" checked/);
  });

  it('o Cytoscape e o acervo.js são servidos sem login', async () => {
    const cy = await t.app.request('/vendor/cytoscape.min.js');
    expect(cy.status).toBe(200);
    expect(cy.headers.get('content-type')).toMatch(/javascript/);
    expect((await cy.text()).length).toBeGreaterThan(100_000);
    expect((await t.app.request('/acervo.js')).status).toBe(200);
  });

  it('API do acervo exige sessão e devolve ideias, relações e o detalhe', async () => {
    expect((await t.app.request('/api/acervo')).status).toBe(401);
    const [{ id }] = await sql`INSERT INTO ideia (titulo, descricao, teste) VALUES ('Lembrete por WhatsApp', 'd', 'falar com 5 clínicas') RETURNING id`;
    const g = await (await t.app.request('/api/acervo', t.comSessao())).json();
    expect(g.ideias).toContainEqual({ id: Number(id), titulo: 'Lembrete por WhatsApp', estado: 'nova', forca: 0 });
    expect(Array.isArray(g.relacoes)).toBe(true);
    const d = await (await t.app.request(`/api/ideias/${id}`, t.comSessao())).json();
    expect(d).toMatchObject({ id: Number(id), teste: 'falar com 5 clínicas', eventos: [], itens: [], relacoes: [] });
  });

  it('detalhe: 404 para id inexistente ou que não é número', async () => {
    expect((await t.app.request('/api/ideias/999999', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/abc', t.comSessao())).status).toBe(404);
    expect((await t.app.request('/api/ideias/-1', t.comSessao())).status).toBe(404);
  });
});
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `npx vitest run test/telas.test.ts`
Expected: FAIL — `/acervo` e `/api/acervo` dão 404

- [ ] **Step 4: Criar `src/web/paginasAcervo.ts`** (a página dos ajustes entra aqui na Task 4)

```ts
import { ESTADOS, type EstadoIdeia } from '../db/acervo.js';
import { html } from './html.js';
import { layout, topo } from './layout.js';

/** As mesmas cores estão em public/acervo.js (o Cytoscape precisa do valor, não de uma classe CSS). */
export const COR_ESTADO: Record<EstadoIdeia, string> = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOME_ESTADO: Record<EstadoIdeia, string> = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };

export function paginaAcervo(): string {
  return layout('Acervo', html`
${topo('acervo')}
<main class="acervo">
  <section class="vidro mapa">
    <div class="filtros">${ESTADOS.map((e) => html`
      <label class="filtro" style="--cor:${COR_ESTADO[e]}"><input type="checkbox" name="estado" value="${e}"${e === 'morta' ? '' : html` checked`}> ${NOME_ESTADO[e]}</label>`)}
    </div>
    <div id="grafo" role="img" aria-label="Grafo das ideias do acervo"></div>
    <p id="vazio" class="mudo vazio" hidden>Acervo vazio: as ideias nascem na primeira rodada diária.</p>
  </section>
  <aside class="vidro painel" id="painel" aria-live="polite">
    <p class="mudo">Clique numa ideia para ver o histórico, os itens que a sustentam e o teste.</p>
  </aside>
</main>`, html`<script src="/vendor/cytoscape.min.js"></script><script type="module" src="/acervo.js"></script>`);
}
```

- [ ] **Step 5: Rotas em `src/web/app.ts`**

Imports:

```ts
import { grafoAcervo, lerIdeia } from '../db/acervo.js';
import { paginaAcervo } from './paginasAcervo.js';
```

Junto dos outros `serveStatic` (antes de `app.use('*', exigir)`):

```ts
  app.use('/acervo.js', serveStatic({ root: './public' }));
  app.use('/vendor/cytoscape.min.js', serveStatic({
    root: './node_modules/cytoscape/dist',
    rewriteRequestPath: (p) => p.replace(/^\/vendor/, ''),
  }));
```

Depois de `app.use('*', exigir)`:

```ts
  app.get('/acervo', (c) => c.html(paginaAcervo()));
  app.get('/api/acervo', async (c) => c.json(await grafoAcervo(sql)));
  app.get('/api/ideias/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return c.notFound();
    const i = await lerIdeia(sql, id);
    return i ? c.json(i) : c.notFound();
  });
```

- [ ] **Step 6: Rodar e ver passar**

Run: `npx vitest run test/telas.test.ts`
Expected: PASS (falha só se `acervo.js` ainda não existe: o passo seguinte cria; rodar de novo depois dele)

- [ ] **Step 7: JS do acervo (`public/acervo.js`) — só `textContent`, nunca `innerHTML` com dado**

```js
// Grafo do acervo. Dado do curador e dos itens é de terceiros: só textContent, link só http(s).
const CORES = { nova: '#7FB2FF', em_teste: '#FFB547', forte: '#3EE68B', morta: '#6B6488' };
const NOMES = { nova: 'nova', em_teste: 'em teste', forte: 'forte', morta: 'morta' };
const EVENTOS = {
  nasceu: 'nasceu', reforcada: 'reforçada', contestada: 'contestada', fundida_em: 'fundida em outra',
  recebeu_fusao: 'recebeu uma fusão', mudou_estado: 'mudou de estado', resultado_teste: 'resultado do teste',
};
const RELACOES = { apoia: 'apoia', contradiz: 'contradiz', fundida: 'fundida' };
const EFEITOS = [['reforca', 'reforça (+2)'], ['contesta', 'contesta (−2)'], ['mata', 'mata a ideia']];

const ESTILO = [
  { selector: 'node', style: {
    'background-color': 'data(cor)', 'background-opacity': 0.35, 'border-width': 2, 'border-color': 'data(cor)',
    width: 'data(tamanho)', height: 'data(tamanho)', label: 'data(titulo)', color: '#F4F1FF',
    'font-family': 'Space Grotesk, system-ui, sans-serif', 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': '140px',
    'text-valign': 'bottom', 'text-margin-y': 6 } },
  { selector: 'node:selected', style: { 'border-color': '#FFFFFF', 'border-width': 3, 'background-opacity': 0.6 } },
  { selector: 'edge', style: {
    width: 2, 'curve-style': 'unbundled-bezier', 'control-point-distances': 30, 'line-color': '#9A93B8',
    'target-arrow-shape': 'triangle', 'target-arrow-color': '#9A93B8', 'arrow-scale': 0.8, opacity: 0.8 } },
  { selector: 'edge[tipo = "apoia"]', style: { 'line-color': '#3EE68B', 'target-arrow-color': '#3EE68B', 'underlay-color': '#3EE68B', 'underlay-opacity': 0.15, 'underlay-padding': 3 } },
  { selector: 'edge[tipo = "contradiz"]', style: { 'line-color': '#FF4D6D', 'target-arrow-color': '#FF4D6D', 'underlay-color': '#FF4D6D', 'underlay-opacity': 0.15, 'underlay-padding': 3 } },
  { selector: 'edge[tipo = "fundida"]', style: { 'line-style': 'dashed', opacity: 0.45 } },
];

const $ = (s) => document.querySelector(s);
const tamanho = (forca) => Math.min(90, 26 + 8 * Math.max(0, forca));
const quando = (e) => (e.dia ? e.dia.split('-').reverse().join('/') : new Date(e.criadaEm).toLocaleDateString('pt-BR'));
const linkSeguro = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
let cy = null;
let selecionada = null;

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}

function visiveis() {
  return new Set([...document.querySelectorAll('input[name=estado]:checked')].map((i) => i.value));
}

function filtrar() {
  const on = visiveis();
  cy.nodes().forEach((n) => n.style('display', on.has(n.data('estado')) ? 'element' : 'none'));
}

async function carregarGrafo() {
  const r = await fetch('/api/acervo');
  if (!r.ok) {
    $('#painel').replaceChildren(el('p', 'erro', 'Não consegui ler o acervo.'));
    return;
  }
  const { ideias, relacoes } = await r.json();
  $('#vazio').hidden = ideias.length > 0;
  const elementos = [
    ...ideias.map((i) => ({ data: { id: 'i' + i.id, ideia: i.id, titulo: i.titulo, estado: i.estado, cor: CORES[i.estado], tamanho: tamanho(i.forca) } })),
    ...relacoes.map((x) => ({ data: { id: `r${x.de}-${x.para}-${x.tipo}`, source: 'i' + x.de, target: 'i' + x.para, tipo: x.tipo } })),
  ];
  if (cy) cy.destroy();
  cy = cytoscape({
    container: $('#grafo'), elements: elementos, style: ESTILO, wheelSensitivity: 0.2, minZoom: 0.3, maxZoom: 2.5,
    layout: { name: 'cose', animate: false, padding: 40, nodeRepulsion: () => 9000, idealEdgeLength: () => 120 },
  });
  cy.on('tap', 'node', (ev) => abrir(ev.target.data('ideia')));
  filtrar();
  if (selecionada) cy.$id('i' + selecionada).select();
}

function formResultado(id) {
  const f = el('form', 'resultado');
  const rotulo = el('label', null, 'Resultado do teste');
  const t = el('textarea');
  t.name = 'texto'; t.rows = 3; t.required = true; t.maxLength = 2000;
  t.placeholder = 'O que aconteceu? Ex.: conversei com 5, 2 pagariam';
  rotulo.append(t);
  const s = el('select');
  for (const [v, n] of EFEITOS) {
    const o = el('option', null, n);
    o.value = v;
    s.append(o);
  }
  const b = el('button', 'botao', 'Registrar resultado do teste');
  const msg = el('p', 'mono mudo');
  f.append(rotulo, s, b, msg);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (s.value === 'mata' && !confirm('Matar esta ideia? Ela sai do acervo aberto.')) return;
    b.disabled = true;
    const r = await fetch(`/api/ideias/${id}/resultado`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: t.value, efeito: s.value }),
    });
    b.disabled = false;
    if (!r.ok) {
      msg.textContent = 'Não gravou: ' + ((await r.json().catch(() => ({}))).erro ?? 'erro ' + r.status);
      return;
    }
    await carregarGrafo();
    await abrir(id);
  };
  return f;
}

async function abrir(id) {
  selecionada = id;
  history.replaceState(null, '', '/acervo?ideia=' + id);
  if (cy) {
    cy.elements().unselect();
    cy.$id('i' + id).select();
  }
  const p = $('#painel');
  const r = await fetch('/api/ideias/' + id);
  if (!r.ok) {
    p.replaceChildren(el('p', 'erro', 'Ideia não encontrada.'));
    return;
  }
  const i = await r.json();
  const estado = el('span', 'estado-pilula mono', `${NOMES[i.estado] ?? i.estado} · força ${i.forca}`);
  estado.style.setProperty('--cor', CORES[i.estado] ?? '#9A93B8');
  p.replaceChildren(estado, el('h2', null, i.titulo), el('p', 'descricao', i.descricao));

  if (i.teste) {
    const t = el('div', 'teste');
    t.append(el('span', 'mono mudo', 'TESTE DE UMA SEMANA'), el('p', null, i.teste));
    p.append(t);
  }
  if (i.estado !== 'morta') p.append(formResultado(i.id));

  p.append(el('h3', null, 'Histórico'));
  const eventos = el('ol', 'eventos');
  for (const e of i.eventos) {
    const li = el('li', e.autor === 'dono' ? 'do-dono' : null);
    li.append(el('span', 'mono mudo', `${quando(e)} · ${e.autor === 'dono' ? 'você' : 'curador'} · ${EVENTOS[e.tipo] ?? e.tipo}`), el('p', null, e.motivo));
    eventos.append(li);
  }
  p.append(eventos);

  if (i.itens.length) {
    p.append(el('h3', null, 'Itens que sustentam'));
    const itens = el('ul', 'itens');
    for (const x of i.itens) {
      const li = el('li');
      li.append(el('span', 'mono mudo', (x.fonte || 'fonte?') + ' · '));
      const link = linkSeguro(x.link);
      if (link) {
        const a = el('a', null, x.titulo);
        a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
        li.append(a);
      } else li.append(el('span', null, x.titulo));
      itens.append(li);
    }
    p.append(itens);
  }

  if (i.relacoes.length) {
    p.append(el('h3', null, 'Relações'));
    const rel = el('ul', 'relacoes');
    for (const x of i.relacoes) {
      const li = el('li');
      const seta = x.sentido === 'saida' ? '→' : '←';
      li.append(el('span', 'mono mudo', `${RELACOES[x.tipo] ?? x.tipo} ${seta} `));
      const b = el('button', null, x.titulo);
      b.type = 'button';
      b.onclick = () => abrir(x.id);
      li.append(b);
      rel.append(li);
    }
    p.append(rel);
  }
}

document.querySelectorAll('input[name=estado]').forEach((i) => (i.onchange = () => cy && filtrar()));
const inicial = Number(new URLSearchParams(location.search).get('ideia'));
await carregarGrafo();
if (Number.isInteger(inicial) && inicial > 0) await abrir(inicial);
```

- [ ] **Step 8: CSS do acervo (fim de `public/palco.css`)**

```css
.acervo { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 20px; padding: 0 40px 40px; }
@media (max-width: 900px) { .acervo { grid-template-columns: 1fr; } }
.mapa { position: relative; padding: 12px; }
#grafo { width: 100%; height: calc(100vh - 190px); min-height: 480px; }
.filtros { display: flex; gap: 8px; flex-wrap: wrap; }
.filtro { display: inline-flex; gap: 6px; align-items: center; padding: 5px 12px; border-radius: 999px; background: var(--vidro-forte); color: var(--texto); cursor: pointer; }
.filtro::before { content: ''; width: 9px; height: 9px; border-radius: 50%; background: var(--cor); }
.filtro input { width: auto; margin: 0; }
.vazio { position: absolute; left: 0; right: 0; top: 50%; text-align: center; }
.painel { padding: 22px; display: grid; gap: 12px; align-content: start; max-height: calc(100vh - 110px); overflow: auto; }
.painel h2 { margin: 0; font-weight: 500; line-height: 1.2; }
.painel h3 { margin: 8px 0 0; font-size: 12px; color: var(--mudo); text-transform: uppercase; letter-spacing: .12em; font-weight: 500; }
.estado-pilula { justify-self: start; padding: 4px 10px; border-radius: 999px; color: var(--escuro); background: var(--cor); }
.descricao { margin: 0; white-space: pre-wrap; }
.teste { padding: 12px 14px; border-radius: 14px; background: rgba(0,0,0,.22); border-left: 3px solid #FFB547; }
.teste p { margin: 4px 0 0; }
.resultado { display: grid; gap: 8px; }
.eventos, .itens, .relacoes { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.eventos li { padding: 8px 12px; border-radius: 12px; background: rgba(255,255,255,.035); }
.eventos li.do-dono { border: 1px solid rgba(169,155,255,.5); }
.eventos p { margin: 2px 0 0; white-space: pre-wrap; }
.itens a { border-bottom: 1px solid var(--linha); }
.relacoes button { all: unset; cursor: pointer; border-bottom: 1px dashed var(--linha); }
```

- [ ] **Step 9: Semente de exemplo para conferir a tela (só dev; títulos com `[exemplo]`)**

```sql
-- dev/semente-acervo.sql — ideias de exemplo para conferir a tela do acervo e o relatório.
-- Aplicar: docker compose -f docker-compose.dev.yml exec -T db psql -U contraponto contraponto < dev/semente-acervo.sql
-- Apagar:  docker compose -f docker-compose.dev.yml exec -T db psql -U contraponto contraponto < dev/limpar-semente.sql
INSERT INTO item_externo (origem, id_origem, fonte, tema, titulo, link, resumo) VALUES
  ('exemplo', 'e1', 'hn', 'dinheiro', '[exemplo] Pequenos negócios trocam planilha por WhatsApp', 'https://example.com/1', 'Resumo de exemplo.'),
  ('exemplo', 'e2', 'reddit', 'dinheiro', '[exemplo] Clínicas reclamam de faltas em consultas', 'https://example.com/2', 'Resumo de exemplo.'),
  ('exemplo', 'e3', 'blog', 'dinheiro', '[exemplo] Link inseguro não pode virar link', 'javascript:alert(1)', 'Este item testa o filtro de link.')
ON CONFLICT (origem, id_origem) DO NOTHING;

INSERT INTO ideia (titulo, descricao, teste, estado, forca) VALUES
  ('[exemplo] Lembrete de consulta por WhatsApp', 'Serviço manual de lembrete para clínicas pequenas.', 'Oferecer a 5 clínicas por uma semana e cobrar no fim.', 'em_teste', 3),
  ('[exemplo] Painel de faltas para clínicas', 'Relatório semanal de faltas por profissional.', 'Mostrar um relatório feito à mão a 3 gestores.', 'nova', 1),
  ('[exemplo] Agenda compartilhada por WhatsApp', 'Mesmo público, outra dor.', 'Perguntar a 5 donos se pagariam.', 'nova', 0),
  ('[exemplo] Atendimento <b>automático</b> 24h', 'Ideia contestada: já existe e é barato.', 'Conversar com 5 donos.', 'forte', 6),
  ('[exemplo] Revenda de software de clínica', 'Fundida no lembrete.', '', 'morta', 0);

INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor)
  SELECT id, 'nasceu', 'Exemplo: nasceu do item sobre faltas em consultas.', 'curador' FROM ideia WHERE titulo LIKE '[exemplo]%';
INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor)
  SELECT id, 'resultado_teste', 'Exemplo: conversei com 5, 2 pagariam.', 'dono' FROM ideia WHERE titulo = '[exemplo] Lembrete de consulta por WhatsApp';

INSERT INTO ideia_item (ideia_id, item_externo_id)
  SELECT i.id, x.id FROM ideia i, item_externo x
  WHERE i.titulo = '[exemplo] Lembrete de consulta por WhatsApp' AND x.origem = 'exemplo'
ON CONFLICT DO NOTHING;

INSERT INTO ideia_relacao (de, para, tipo)
  SELECT a.id, b.id, r.tipo FROM (VALUES
    ('[exemplo] Painel de faltas para clínicas', '[exemplo] Lembrete de consulta por WhatsApp', 'apoia'),
    ('[exemplo] Agenda compartilhada por WhatsApp', '[exemplo] Lembrete de consulta por WhatsApp', 'apoia'),
    ('[exemplo] Atendimento <b>automático</b> 24h', '[exemplo] Lembrete de consulta por WhatsApp', 'contradiz'),
    ('[exemplo] Revenda de software de clínica', '[exemplo] Lembrete de consulta por WhatsApp', 'fundida')
  ) AS r(de, para, tipo)
  JOIN ideia a ON a.titulo = r.de JOIN ideia b ON b.titulo = r.para
ON CONFLICT DO NOTHING;

-- Rodada de exemplo com data antiga: não bloqueia a rodada de hoje nem muda o "desde a última rodada".
INSERT INTO rodada (dia, estado, itens_considerados, itens_triados, relatorio, criada_em, concluida_em) VALUES
  ('2000-01-01', 'pronta', 3, '[{"id":1,"motivo":"exemplo"}]',
   '{"texto":"[exemplo] Duas ideias ganharam força com o resultado do teste.","contagens":{"nasceram":1,"reforcadas":2,"contestadas":1,"fundidas":1,"mudaram":0,"morreram":0},"destaques":[],"notas":[{"chave":"c1","membro":"Caçador","nota":9,"motivo":"vende"},{"chave":"c1","membro":"Cético","nota":2,"motivo":"quem paga?"},{"chave":"c1","membro":"Pragmático","nota":8,"motivo":"teste barato"},{"chave":"c2","membro":"Caçador","nota":5,"motivo":"talvez"},{"chave":"c2","membro":"Cético","nota":6,"motivo":"já existe"},{"chave":"c2","membro":"Pragmático","nota":null,"motivo":""}],"descartes":["operação 4 (voar): operação desconhecida"]}',
   '2000-01-01', '2000-01-01')
ON CONFLICT (dia) DO NOTHING;

-- Dois fios de exemplo, sem sala (aparecem sem link).
INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, estado)
  SELECT id, f.chave, f.titulo, f.votos, f.estado FROM rodada,
    (VALUES ('c1', '[exemplo] Lembrete de consulta por WhatsApp', 3, 'ok'), ('c2', '[exemplo] Painel de faltas para clínicas', 2, 'falhou')) AS f(chave, titulo, votos, estado)
  WHERE dia = '2000-01-01'
ON CONFLICT DO NOTHING;
```

```sql
-- dev/limpar-semente.sql
DELETE FROM ideia WHERE titulo LIKE '[exemplo]%';
DELETE FROM item_externo WHERE origem = 'exemplo';
DELETE FROM rodada WHERE dia = '2000-01-01';
```

- [ ] **Step 10: Suíte e conferência no navegador**

Run: `npx vitest run`
Expected: PASS em todos os arquivos

Depois: `npm run db:dev`, aplicar a semente (comando no topo do arquivo), `npm run dev`, entrar e abrir `http://localhost:3000/acervo`. Conferir, com captura de tela:
1. Fundo e vidro do Palco; 4 nós visíveis (a morta escondida); ligar "morta" mostra o 5º nó com a aresta tracejada.
2. "Atendimento <b>automático</b> 24h" aparece **com os sinais `<b>` como texto**, não em negrito, no grafo e no painel.
3. O nó "Lembrete" é o maior depois do "Atendimento" (força 3 contra 6); aresta verde do "Painel", vermelha do "Atendimento".
4. Clicar no "Lembrete": painel mostra estado "em teste · força 3", o teste, o histórico com o evento "você · resultado do teste" com borda lilás, 3 itens; o item `javascript:` aparece **sem link**.
5. Registrar resultado "reforça" com um texto: o nó cresce (força 5) e o evento novo aparece no histórico. "Mata" pede confirmação.
6. Abrir `http://localhost:3000/acervo?ideia=<id do Painel>` abre direto o painel dele.
7. Console do navegador sem erro. Em `/` com a semente e sem rodada real: o cartão mostra "RELATÓRIO DA MANHÃ · 01/01/2000", os dois fios sem link (3 votos · ok, 2 votos · falhou) e a tabela de notas com o 2 do Cético em vermelho na primeira linha.

Depois de conferir, aplicar `dev/limpar-semente.sql`.

- [ ] **Step 11: Commit**

```bash
git add package.json package-lock.json src/web/paginasAcervo.ts src/web/app.ts public/acervo.js public/palco.css dev/semente-acervo.sql dev/limpar-semente.sql test/telas.test.ts
git commit -m "Tela do acervo: grafo no Palco, detalhe da ideia, filtro por estado e resultado do teste"
```

---

### Task 4: Ajustes da rodada e contexto do dono na tela

**Files:**
- Modify: `src/web/paginasAcervo.ts`, `src/web/app.ts`, `public/palco.css`
- Test: `test/telas.test.ts` (acrescenta casos)

**Interfaces:**
- Consumes: `lerAjustesRodada` (Plano 2, Task 4) · `gravarTexto` (Plano 2, Task 1) · `layout`, `topo` (Task 2).
- Produces: `paginaAjustes(a: { contextoDono: string; maxItensRodada: number; maxIdeiasDebate: number; rodadasDiaria: number }, salvo: boolean): string` · Rotas: `GET /ajustes` (sessão) · `POST /ajustes` (sessão; form `contexto_dono`, `max_itens_rodada`, `max_ideias_debate`, `rodadas_diaria`) → `303 /ajustes?salvo=1` · `413` se o contexto passa de 20.000 caracteres.

- [ ] **Step 1: Acrescentar os testes (falham)**

No topo de `test/telas.test.ts`: `import { lerAjustesRodada } from '../src/db/acervo.js';`. No fim:

```ts
describe('ajustes', () => {
  it('grava contexto aparado e números no intervalo; vazio mantém o valor atual', async () => {
    const f = new URLSearchParams({ contexto_dono: '  Sou dev <Java>, não sugerir curso.  ', max_itens_rodada: '99', max_ideias_debate: '0', rodadas_diaria: '' });
    const r = await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: f }));
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/ajustes?salvo=1');
    expect(await lerAjustesRodada(sql)).toEqual({ contextoDono: 'Sou dev <Java>, não sugerir curso.', maxItensRodada: 40, maxIdeiasDebate: 1, rodadasDiaria: 2 });
  });

  it('a página mostra o contexto escapado e o aviso de salvo', async () => {
    const p = await pagina('/ajustes?salvo=1');
    expect(p).toContain('Sou dev &lt;Java&gt;, não sugerir curso.');
    expect(p).toContain('Salvo.');
    expect(p).toContain('value="40"');
  });

  it('recusa contexto gigante e POST sem sessão', async () => {
    const grande = new URLSearchParams({ contexto_dono: 'x'.repeat(20_001), max_itens_rodada: '12', max_ideias_debate: '5', rodadas_diaria: '2' });
    expect((await t.app.request('/ajustes', t.comSessao({ method: 'POST', body: grande }))).status).toBe(413);
    expect((await t.app.request('/ajustes', { method: 'POST', body: new URLSearchParams({ contexto_dono: 'x' }) })).status).toBe(401);
    expect((await lerAjustesRodada(sql)).contextoDono).toBe('Sou dev <Java>, não sugerir curso.');
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run test/telas.test.ts`
Expected: FAIL — `/ajustes` dá 404

- [ ] **Step 3: Página (fim de `src/web/paginasAcervo.ts`)**

```ts
export function paginaAjustes(a: { contextoDono: string; maxItensRodada: number; maxIdeiasDebate: number; rodadasDiaria: number }, salvo: boolean): string {
  return layout('Ajustes', html`
${topo('ajustes')}
<main class="ajustes">
  <form class="vidro form" method="post" action="/ajustes">
    <h2>Rodada diária</h2>
    ${salvo ? html`<p class="ok">Salvo.</p>` : ''}
    <label>Contexto do dono
      <textarea name="contexto_dono" rows="14" maxlength="20000"
        placeholder="Quem você é, o que já tem, frentes em andamento, o que não sugerir e o que não escrever.">${a.contextoDono}</textarea></label>
    <p class="mono mudo">Entra na triagem, nos membros da rodada e no curador, e vai para a DeepSeek a cada rodada.
      Fica só no banco deste servidor, nunca no código. Não ponha senha, chave nem dado de terceiros aqui.</p>
    <label>Itens por rodada (1 a 40) <input name="max_itens_rodada" type="number" min="1" max="40" value="${a.maxItensRodada}"></label>
    <label>Ideias em debate por dia (1 a 8) <input name="max_ideias_debate" type="number" min="1" max="8" value="${a.maxIdeiasDebate}"></label>
    <label>Rodadas de conversa por dia (1 a 6) <input name="rodadas_diaria" type="number" min="1" max="6" value="${a.rodadasDiaria}"></label>
    <button class="botao">Salvar</button>
  </form>
</main>`);
}
```

- [ ] **Step 4: Rotas em `src/web/app.ts`**

Imports: acrescentar `lerAjustesRodada` ao import de `../db/acervo.js`, `gravarTexto` ao uso de `repo` (já importado como `* as repo`) e `paginaAjustes` ao import de `./paginasAcervo.js`. Depois de `app.use('*', exigir)`:

```ts
  const MAX_CONTEXTO = 20_000;
  const inteiro = (v: unknown, min: number, max: number, atual: number) => {
    const n = Math.round(Number(v));
    return v === '' || v == null || !Number.isFinite(n) ? atual : Math.min(max, Math.max(min, n));
  };

  app.get('/ajustes', async (c) => c.html(paginaAjustes(await lerAjustesRodada(sql), c.req.query('salvo') === '1')));

  app.post('/ajustes', async (c) => {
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
```

- [ ] **Step 5: CSS (fim de `public/palco.css`)**

```css
.ajustes { max-width: 760px; margin: 0 auto; padding: 0 24px 60px; }
.ajustes h2 { margin: 0; font-weight: 500; }
.ok { color: #3EE68B; margin: 0; }
```

- [ ] **Step 6: Rodar tudo e o build**

Run: `npx vitest run && npm run build`
Expected: todos PASS; build sem erro

- [ ] **Step 7: Commit**

```bash
git add src/web/paginasAcervo.ts src/web/app.ts public/palco.css test/telas.test.ts
git commit -m "Ajustes: contexto do dono, itens por rodada e rodadas por dia editáveis na tela"
```

---

### Task 5: Prova com dados reais (manual, com o dono)

Sem arquivo novo no repo. Usa o banco de dev que já passou pela prova real do Plano 2 (Task 9), com ideias de verdade.

- [ ] **Step 1:** O dono abre `/ajustes`, cola o contexto real dele e salva. Conferir no banco que o texto chegou: `docker compose -f docker-compose.dev.yml exec db psql -U contraponto -c "SELECT length(valor) FROM ajuste WHERE chave = 'contexto_dono'"`.
- [ ] **Step 2:** Em `/`, o cartão mostra a rodada real: texto do curador legível, contagens que batem com `SELECT count(*) FROM ideia_evento WHERE rodada_id = <id>` por tipo, 3 destaques que abrem a ideia certa no acervo, os fios do dia com votos e link para cada conversa, a tabela de notas com quem discordou marcado, custo igual ao somado à mão (triagem + brainstorm + curador + falas de todos os fios).
- [ ] **Step 3:** Em `/acervo`, o dono lê 3 ideias pelo painel e confirma: o teste termina em gente real; os itens com link abrem a fonte certa; o histórico conta a história da ideia em ordem.
- [ ] **Step 4:** O dono registra um resultado de teste real (ou um combinado para a prova) e dispara a rodada do dia seguinte (Plano 2, Task 10). Na rodada seguinte, o evento do dono chega como evidência: se a ideia for debatida, a linha `- DONO · resultado_teste: …` aparece no assunto do fio dela; o curador a considera em qualquer caso (conferir no relatório e no histórico da ideia).
- [ ] **Step 5:** Abrir `/acervo` no celular (ou com a janela estreita): grafo em cima, painel embaixo, nada cortado.
- [ ] **Step 6:** Anotar no `docs/00-estado.md` (privado) o que ficou estranho na tela, para virar ajuste antes do deploy.

---

## Depois deste plano

- **Plano 4 — produção:** Dockerfile, compose com tetos, `.env` de produção, `/saude`, desligamento limpo, deploy pelo dono e o agendamento do sistema de fora.
