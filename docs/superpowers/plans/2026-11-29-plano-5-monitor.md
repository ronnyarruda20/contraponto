# Contraponto — Plano 5: monitor do coletor e acertos da prova do servidor

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O sistema de fora manda um retrato da saúde das fontes do coletor, e o Contraponto mostra numa tela que se atualiza sozinha: fontes saudáveis e com falha, o que já chegou e a etapa da rodada do dia. No mesmo plano entram três acertos pequenos achados ao rodar o servidor real contra uma DeepSeek falsa.

**Architecture:** O Contraponto continua sem ler o banco do coletor: o estado chega por `POST /api/entrada/estado` (token), é validado como dado de terceiros e guardado como último retrato por origem (`coletor_estado`, `coletor_fonte`). A tela `/monitor` (sessão) desenha a partir de `GET /api/monitor` e consulta de novo a cada 15 s. Leitura e escrita ficam em módulos próprios (`src/externo/estado.ts`, `src/db/monitor.ts`), e as rotas só ligam as peças.

**Tech Stack:** o mesmo dos Planos 1 a 4 (Node 22, TypeScript, Hono, postgres.js, Vitest, Postgres 17). JavaScript puro no navegador, sem biblioteca nova.

**Spec:** `docs/superpowers/specs/2026-11-29-contraponto-design.md` §12. **Pré-requisito:** branch `plano-4-producao` (Planos 1 a 4), 137 testes verdes.

## Global Constraints

- Tudo das Global Constraints dos Planos 1 a 4 continua valendo.
- `POST /api/entrada/estado`: mesmo `ENTRADA_TOKEN` (comparação em tempo constante, já feita pelo middleware de `/api/entrada/*`); corpo de até **1 MB** (`413` acima); até **500 fontes**; sem `ENTRADA_TOKEN` responde **503** como as outras.
- Cada envio é um **retrato completo** da origem: grava em **uma transação**, e fonte que não veio sai da tabela daquela origem. Outra origem não é tocada.
- Texto de terceiros (`fonte`, `tema`, `erro`): sem `\u0000`, quebras de linha viram um espaço, cortado (`fonte` e `tema` 100, `erro` 300). Nunca vira HTML: no servidor passa pelo `html` que já escapa, no navegador só por `textContent`. ⛔ `innerHTML` com dado do retrato.
- Data ilegível ou fora de 1970–2100 vira nula, como na entrada de itens. Número ausente, negativo ou não inteiro vira 0.
- Retrato **atrasado** = recebido há mais de **90 min** (`ATRASO_MIN = 90`).
- A tela consulta a cada **15 s** e para de consultar quando a aba está escondida (`document.hidden`).
- ⛔ Repo público: nada do coletor real (nomes de fonte, domínio, workflow) em arquivo rastreado. Exemplos usam `origem: "coletor"` e fontes inventadas.
- Migração nova: **`003_monitor.sql`**. ⛔ Não editar a 001 nem a 002 (a 002 já foi aplicada num servidor).
- Arquivos de outra frente, mexer só o mínimo descrito: `src/web/app.ts`, `src/web/layout.ts`, `public/palco.css`.

---

## Estrutura de arquivos

```
migracoes/003_monitor.sql
src/
  config.ts                  # (modifica) deepseekUrl opcional
  servidor.ts                # (modifica) repassa a url ao cliente
  externo/estado.ts          # validar e gravar o retrato do coletor
  db/monitor.ts              # leitura para a tela
  rodada/curador.ts          # (modifica) não cria ideia com título repetido
  rodada/rodada.ts           # (modifica) fios da rodada que falha; títulos abertos para o curador
  web/app.ts                 # (modifica) rota de estado, /monitor, /api/monitor, /monitor.js
  web/layout.ts              # (modifica) link "Monitor"
  web/paginaMonitor.ts       # casca da tela
public/
  monitor.js                 # desenha e consulta a cada 15 s
  palco.css                  # (acrescenta no fim) classes monitor-*
docs/agendamento.md          # (acrescenta) seção do estado
.env.exemplo · .env.producao.exemplo   # (acrescenta) DEEPSEEK_URL comentada
test/
  estado.test.ts · monitor.test.ts
  rotas.test.ts · telas.test.ts · config.test.ts · curador.test.ts · rodada.test.ts   # (acrescenta casos)
```

---

### Task 1: Retrato do coletor — migração, validação, gravação e rota

**Files:**
- Create: `migracoes/003_monitor.sql`, `src/externo/estado.ts`, `test/estado.test.ts`
- Modify: `src/web/app.ts`, `test/rotas.test.ts`, `test/db.test.ts` (lista de migrações), `docs/agendamento.md`

**Interfaces:**
- Consumes: `Sql` · o middleware `token` e o padrão de rota de `/api/entrada/itens` em `src/web/app.ts` · o jeito de cortar texto e ler data de `src/externo/entrada.ts` (reusar exportando o que for preciso de lá, sem duplicar a lógica).
- Produces:
  - `type FonteEstado = { fonte: string; tema: string; ok: boolean; lidos: number; erro: string | null; lidaEm: Date | null; itens24h: number; itensTotal: number }`
  - `type EstadoColetor = { origem: string; totalItens: number; itens24h: number; fontes: FonteEstado[] }`
  - `validarEstado(corpo: unknown): EstadoColetor | { erro: string }`
  - `gravarEstado(sql: Sql, e: EstadoColetor): Promise<{ fontes: number }>`
  - Rota `POST /api/entrada/estado` (token) → `200 { fontes: N }` · `400 { erro }` · `413 { erro: 'retrato grande demais' }`

**Migração `003_monitor.sql`:**

```sql
-- Último retrato que o sistema de fora mandou sobre o coletor. Sem histórico: o monitor mostra o agora.
CREATE TABLE coletor_estado (
  origem text PRIMARY KEY,
  total_itens int NOT NULL DEFAULT 0,
  itens_24h int NOT NULL DEFAULT 0,
  recebido_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE coletor_fonte (
  origem text NOT NULL REFERENCES coletor_estado(origem) ON DELETE CASCADE,
  fonte text NOT NULL,
  tema text NOT NULL DEFAULT '',
  ok boolean NOT NULL,
  lidos int NOT NULL DEFAULT 0,
  erro text,
  lida_em timestamptz,
  itens_24h int NOT NULL DEFAULT 0,
  itens_total int NOT NULL DEFAULT 0,
  PRIMARY KEY (origem, fonte)
);
```

**Regras de `validarEstado` (nunca lança; devolve `{ erro }`):**

- Corpo: `{ origem, total_itens?, itens_24h?, fontes: [...] }`. `origem` segue a mesma regra da entrada de itens (`/^[a-z0-9_-]{1,60}$/`).
- `fontes` precisa ser lista (pode ser vazia: um coletor sem fonte ainda é um retrato válido); mais de 500 → erro.
- Cada fonte: `fonte` obrigatória depois de limpa (sem ela → erro citando o índice); `tema` opcional; `ok` só é `true` se vier o booleano `true` (qualquer outra coisa é `false`); `lidos`, `itens_24h`, `itens_total` são inteiros ≥ 0 (senão 0); `erro` vira `null` se vazio; `lida_em` → `lidaEm` pela mesma leitura de data da entrada de itens.
- Fonte repetida no mesmo retrato: fica a última.
- `total_itens` e `itens_24h` do topo: inteiros ≥ 0, senão 0.

**Regras de `gravarEstado`:** uma transação: upsert em `coletor_estado` com `recebido_em = now()`; apaga de `coletor_fonte` as linhas daquela origem; insere as do retrato (em lote). Devolve a contagem inserida.

- [ ] **Step 1: Testes (falham)** — `test/estado.test.ts`:
  - `validarEstado` normaliza um retrato válido (inclui uma fonte com `ok: "sim"` → `false`, `lidos: -3` → 0, `erro: "  "` → `null`, `lida_em` ilegível → `null`, `fonte` com quebra de linha e `\u0000` saindo limpa em uma linha).
  - Recusa: corpo nulo, origem inválida, `fontes` que não é lista, 501 fontes, fonte sem nome.
  - Fonte repetida: fica a última.
  - `gravarEstado`: grava; um segundo retrato da mesma origem com menos fontes **remove** as que saíram e atualiza `recebido_em`; um retrato de outra origem não toca a primeira.
  - Em `test/rotas.test.ts`: sem token `401`; com token grava e responde `{ fontes: N }`; fora do formato `400` com o motivo; corpo acima de 1 MB `413`; com `entradaToken: null` responde `503`.
  - Em `test/db.test.ts`: a lista esperada de migrações ganha `003_monitor.sql`.
- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run test/estado.test.ts test/rotas.test.ts test/db.test.ts`
- [ ] **Step 3: Implementar** a migração, `src/externo/estado.ts` e a rota. A rota fica junto de `/api/entrada/itens`, **antes** do `app.use('*', exigir)`, com `bodyLimit` de 1 MB só nela.
- [ ] **Step 4: Documentar** em `docs/agendamento.md`, numa seção nova no fim ("Mandar o estado do coletor (opcional)"): o corpo com um exemplo inventado, as respostas, que cada envio é um retrato completo, a cadência sugerida (depois de cada coleta ou a cada 30 min) e que falha neste envio não deve parar o coletor. Não reescrever o resto do arquivo.
- [ ] **Step 5: Rodar tudo** — `npx vitest run` e `npm run build`.
- [ ] **Step 6: Commit** — `Retrato do coletor: migração 003, validação, gravação em transação e rota com token`

---

### Task 2: Tela do monitor

**Files:**
- Create: `src/db/monitor.ts`, `src/web/paginaMonitor.ts`, `public/monitor.js`, `test/monitor.test.ts`
- Modify: `src/web/app.ts`, `src/web/layout.ts`, `public/palco.css`, `test/telas.test.ts`

**Interfaces:**
- Consumes: tabelas da Task 1 · `item_externo`, `rodada`, `rodada_fio` (Plano 2) · `layout`, `topo` (`src/web/layout.ts`) · `html` (`src/web/html.ts`).
- Produces:
  - `ATRASO_MIN = 90`
  - `type Monitor = { agora: string; coletores: ColetorMonitor[]; entrada: { total: number; ultimas24h: number; ultimoRecebidoEm: string | null }; rodada: RodadaMonitor | null }`
  - `type ColetorMonitor = { origem: string; totalItens: number; itens24h: number; recebidoEm: string; atrasado: boolean; saudaveis: number; comFalha: number; temas: { tema: string; itens24h: number }[]; fontes: { fonte: string; tema: string; ok: boolean; lidos: number; erro: string | null; lidaEm: string | null; itens24h: number; itensTotal: number }[] }`
  - `type RodadaMonitor = { dia: string; estado: string; motivo: string | null; tentativas: number; fios: { titulo: string; estado: string; salaId: number | null }[] }`
  - `lerMonitor(sql: Sql, agora?: Date): Promise<Monitor>`
  - `paginaMonitor(): string`
  - Rotas (sessão): `GET /monitor` (HTML) · `GET /api/monitor` (JSON `Monitor`). Estático: `/monitor.js`.

**Regras de `lerMonitor`:**

- `coletores`: um por linha de `coletor_estado`, em ordem de `origem`. `atrasado` = `recebido_em` há mais de `ATRASO_MIN` minutos de `agora`. `fontes` ordenadas com as que falharam primeiro (`ok = false`), depois por nome. `saudaveis`/`comFalha` contam `ok`. `temas` soma `itens_24h` das fontes por tema, do maior para o menor, sem tema vazio.
- `entrada`: de `item_externo` (total, recebidos nas últimas 24 h de `agora`, maior `recebido_em`).
- `rodada`: a de maior `dia`, ou `null`. `fios` de `rodada_fio`, em ordem de votos e chave.
- Datas saem como texto ISO. Sem N+1: uma consulta para os estados, uma para todas as fontes, uma para a entrada, uma para a rodada e uma para os fios dela.

**A tela:**

- `paginaMonitor()` devolve só a casca: `topo('monitor')`, um `<main class="monitor">` com os contêineres vazios (`id="monitor-resumo"`, `id="monitor-rodada"`, `id="monitor-fontes"`), um texto "carregando" e `<script type="module" src="/monitor.js">`. Nenhum dado do retrato é escrito no HTML pelo servidor.
- `public/monitor.js`: busca `/api/monitor`, desenha e agenda a próxima consulta para 15 s depois; com a aba escondida não consulta, e consulta na hora quando ela volta (`visibilitychange`). Constrói os elementos com `document.createElement` e `textContent` (⛔ `innerHTML` com dado). Se a consulta falhar, mantém o último desenho e mostra "sem contato com o servidor desde HH:MM". Resposta `401` → manda para `/entrar`.
- O que aparece:
  - **Resumo** (cartões): fontes saudáveis · fontes com falha · itens nas últimas 24 h no coletor · itens que já chegaram ao Contraponto (total e 24 h) · "último retrato há N min", com um selo **atrasado** quando `atrasado`.
  - **Rodada de hoje**: a etapa (`triando`, `divergindo`, `debatendo`, `convergindo`, `pronta`, `vazia`, `falhou`) como uma trilha em que a etapa atual fica acesa; o motivo quando falhou; a tentativa (`n de 3`); os fios com título, estado e link para `/salas/<id>` quando houver sala. Sem rodada: "nenhuma rodada ainda".
  - **Fontes** (tabela): estado (ponto verde ou vermelho com o texto "ok"/"falhou", não só a cor), fonte, tema, lidos na última leitura, "há N min", itens 24 h, total, e o erro. Falhas primeiro.
  - Sem nenhum retrato: "O coletor ainda não mandou o estado", com uma linha dizendo que ele chega por `POST /api/entrada/estado`.
- `src/web/layout.ts`: `Secao` ganha `'monitor'`; `topo()` ganha o link `Monitor` (`/monitor`) entre Acervo e Ajustes.
- `public/palco.css`: só acréscimo no fim, classes com prefixo `monitor-`, reaproveitando `.vidro`, `.pilula`, `.ponto`, `.mono`, `.mudo`. Tabela rola na horizontal dentro do próprio cartão em tela estreita; nada com largura fixa maior que a tela.

- [ ] **Step 1: Testes (falham)** — `test/monitor.test.ts` (banco real):
  - sem nada: `coletores: []`, `entrada` zerada, `rodada: null`;
  - com um retrato de 3 fontes (uma com falha, dois temas): contagens, ordem com a falha primeiro, `temas` somados e ordenados, `atrasado: false` com `agora` logo depois e `true` com `agora` 91 min depois (o teste passa `agora`);
  - `entrada` conta itens de `item_externo` das últimas 24 h e o total;
  - `rodada` traz o estado, as tentativas e os fios da rodada de maior dia.
  - Em `test/telas.test.ts`: `/monitor` exige sessão (sem cookie redireciona como as outras), traz a navegação com `href="/monitor"` e o script `/monitor.js`, e **não** contém o nome de uma fonte gravada com `<script>` no nome (prova de que o servidor não escreve dado do retrato no HTML); `GET /api/monitor` sem sessão `401`, com sessão devolve o JSON com esse mesmo nome intacto como texto; `/monitor.js` é servido e não contém `innerHTML`.
- [ ] **Step 2: Rodar e ver falhar**
- [ ] **Step 3: Implementar** `src/db/monitor.ts`, a página, o script, a navegação, o CSS e as rotas (depois do `exigir`; o `serveStatic` de `/monitor.js` junto dos outros estáticos).
- [ ] **Step 4: Conferir no navegador**, com o servidor local e um banco descartável (nunca o `contraponto` de dev do dono; segredos de mentira; sem chave real da DeepSeek, que esta tela não usa): mandar um retrato inventado por `curl`, abrir `/monitor`, ver os cartões, a tabela com a falha primeiro e o texto escapado; mandar outro retrato e ver a tela mudar sozinha em até 15 s; estreitar a janela para ~400 px e ver que nada estoura. Registrar no relatório o que foi visto. Se não houver como abrir um navegador, dizer isso no relatório em vez de afirmar que conferiu.
- [ ] **Step 5: Rodar tudo** — `npx vitest run` e `npm run build`.
- [ ] **Step 6: Commit** — `Monitor do coletor: leitura, tela que se atualiza sozinha e navegação`

---

### Task 3: Acertos da prova do servidor

**Files:**
- Modify: `src/config.ts`, `src/servidor.ts`, `.env.exemplo`, `.env.producao.exemplo`, `src/rodada/curador.ts`, `src/rodada/rodada.ts`
- Test: `test/config.test.ts`, `test/curador.test.ts`, `test/rodada.test.ts` (casos novos)

**1. `DEEPSEEK_URL` opcional.** `Config.deepseekUrl: string | null`: aparada; vazia → `null`; se definida precisa começar com `http://` ou `https://`, senão o `lerConfig` lança citando `DEEPSEEK_URL`. `src/servidor.ts` repassa ao `criarCliente` só quando não é nula (o cliente já aceita `url`; ler `src/deepseek/cliente.ts` para o nome exato do parâmetro e o que ele espera: URL completa do endpoint ou base). Nos dois arquivos de exemplo de `.env`, uma linha comentada e vazia dizendo para que serve (provas locais com um servidor falso; em produção fica vazia). Atualizar os objetos `Config` montados à mão nos testes e em `test/ajuda/app.ts` para o tipo novo compilar.

**2. Fios de rodada que falha.** Hoje, quando a rodada falha depois de abrir os fios (ou o app cai no meio), as linhas de `rodada_fio` ficam `debatendo` para sempre. Passa a valer: toda vez que uma rodada é marcada `falhou` — no `catch` de `disparar` e em `recuperar()` — os fios dela que estão `debatendo` viram `falhou`, na mesma instrução ou transação da marca da rodada. Fios `ok` continuam `ok`.

**3. Curador não cria ideia repetida.** `validarCurador` ganha um último parâmetro opcional `titulosAbertos: string[] = []`. Uma operação `criar` é descartada (com registro em `descartes`, citando "título repetido") quando o título, normalizado, é igual ao de uma ideia aberta ou ao de um `criar` já aceito no mesmo lote. Normalizar = o conjunto de `palavras()` de `src/motor/eco.ts` em ordem, unido por espaço (ignora maiúsculas, acentos, pontuação e palavras de até 2 letras); título que normaliza para vazio não é comparado. Uma `ref` de um `criar` descartado não pode ser usada depois em `relacoes` nem em `destaques` (já é o comportamento para ref desconhecida: conferir que continua). Em `rodada.ts`, passar os títulos de **todas** as ideias com `estado <> 'morta'` (uma consulta só de títulos; o acervo carregado para os prompts traz só 20).

- [ ] **Step 1: Testes (falham):**
  - config: `DEEPSEEK_URL` ausente → `null`; com espaço em volta → aparada; `ftp://x` → lança.
  - curador: `criar` com título igual ao de uma ideia aberta (variando caixa e acento) é descartado e aparece em `descartes`; dois `criar` iguais no lote → só o primeiro entra; um `destaque` ou relação apontando para a ref descartada some; sem o parâmetro novo, o comportamento antigo se mantém (os testes existentes não mudam).
  - rodada: (a) rodada que falha no curador depois de debater → os fios `ok` seguem `ok` e nenhum fica `debatendo`; (b) `recuperar()` com uma rodada `debatendo` que tem dois fios `debatendo` → rodada `falhou` e os dois fios `falhou`; (c) com o curador falso respondendo um `criar` de título igual ao de uma ideia já no acervo, a rodada termina `pronta`, a contagem de ideias não sobe e o relatório traz o descarte. Usar datas novas, depois das existentes, e manter o teste do preço de pico como o último do arquivo (ele depende disso).
- [ ] **Step 2: Rodar e ver falhar**
- [ ] **Step 3: Implementar** os três acertos.
- [ ] **Step 4: Rodar tudo** — `npx vitest run` e `npm run build`.
- [ ] **Step 5: Commit** — `Acertos da prova do servidor: DEEPSEEK_URL, fios de rodada que falha e curador sem ideia repetida`

---

### Task 4: Estado do coletor no sistema de fora (fora do repo, com o dono)

Sem arquivo no repo. O workflow vive no sistema de fora do dono e segue a seção nova de `docs/agendamento.md`.

- [ ] **Step 1:** Workflow separado do coletor (se o Contraponto cair, a coleta não para), a cada 30 min: lê a saúde das fontes e as contagens de itens, monta o retrato e faz `POST /api/entrada/estado` com a mesma credencial do token.
- [ ] **Step 2:** Falha no envio não gera alerta nem para nada: o monitor mostra "atrasado" sozinho depois de 90 min.
- [ ] **Step 3:** Rodar à mão uma vez com o Contraponto no ar e ver `/monitor` desenhar as fontes reais; só então publicar.

---

## Depois deste plano

- Segundo deploy: imagem nova (leva a migração 003 e o `monitor.js`), pelo mesmo caminho do primeiro.
- Fica para depois, se fizer falta: histórico do estado das fontes (gráfico por dia) e aviso ao dono quando uma fonte falha várias leituras seguidas.
