# Contraponto — Plano 4: produção (imagem, compose com tetos, deploy e agendamento)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O Contraponto roda no servidor do dono em dois contêineres com teto de CPU e memória, atrás de HTTPS, com banco próprio fora da internet, e o sistema de fora manda os itens e dispara a rodada todo dia sozinho.

**Architecture:** Imagem multi-stage (`node:22-alpine`: compila TypeScript, depois só dependências de produção, usuário `node`). Compose de produção com duas redes: `interna` (sem saída, só app e banco) e `saida` (o app fala com a DeepSeek e recebe o proxy reverso pelo `127.0.0.1`). O app ganha `/saude` para o healthcheck e desliga limpo no `SIGTERM`. O agendamento fica **fora do repo**, no sistema de fora, seguindo um contrato documentado em `docs/agendamento.md`.

**Tech Stack:** Docker + Compose v2 · Postgres 17 (`postgres:17-alpine`) · Caddy (exemplo de proxy no README) · o mesmo do app.

**Spec:** `docs/superpowers/specs/2026-11-29-contraponto-design.md` §2 (infra e publicação), §10.1–10.2 (entrada e rodada agendada), §10.5 (ordem). **Pré-requisito:** Planos 1, 2 e 3 concluídos e verdes (`npx vitest run`).

## Global Constraints

- Tudo das Global Constraints dos Planos 1–3 continua valendo.
- Tetos (spec §2): app **0,5 CPU / 384 MB**, banco **0,25 CPU / 256 MB**, declarados no compose (`cpus`, `mem_limit`). Node com `--max-old-space-size=256` para caber no teto.
- Banco **só na rede interna** (`internal: true`): porta não publicada e sem saída para a internet.
- App publicado **só em `127.0.0.1:${PORTA_PUBLICA:-3000}`**, para o proxy reverso do mesmo servidor. HTTPS no proxy; cookie sempre `Secure` em produção (`COOKIE_SEGURO` fica de fora do `.env`).
- `GET /saude` sem login: `200 {"ok":true}` se o banco responde, senão `503 {"ok":false}`. Nada além disso na resposta.
- `SIGTERM`/`SIGINT`: fecha o HTTP e o banco; sai em no máximo **5 s**. Sala e rodada no meio já se recuperam na subida (Planos 1 e 2).
- ⛔ Repo público: nada de domínio, IP, nome de servidor ou caminho da máquina do dono em arquivo rastreado. Exemplos usam `contraponto.exemplo.com`. O real vai para `docs/00-estado.md` (nunca rastreado).
- ⛔ Segredos só no `.env` do servidor. A imagem não leva `.env`, `docs/` nem `test/`.
- Na máquina do dono existe o compose de **dev** com o mesmo nome de pasta: todo teste local do compose de produção usa **`-p contraponto-prova`**, senão o Compose mexe no banco de dev.

---

## Registro da execução (29/11)

Tasks 1 a 4 feitas no branch `plano-4-producao` (worktree em `.claude/worktrees/plano-4-producao`), sobre o
Plano 1 já concluído; Planos 2 e 3 ainda não existiam. Desvios e resultados:

- **Task 1:** o teste de `/saude` monta o app direto (sem `appDeTeste`, que só nasce no Plano 3) e roda num
  banco de teste próprio, `TEST_DATABASE_URL=postgres://contraponto:contraponto@localhost:5433/contraponto_teste_p4`,
  porque outra sessão usava o `contraponto_teste` ao mesmo tempo e o `bancoDeTeste()` apaga o schema.
- **Task 2:** imagem com 247 MB; `docker stop` em **0,4 s** sem conexão aberta. A prova da imagem usou um banco
  separado (`contraponto_prova_img`, apagado depois) e segredos de mentira, para o boot não pausar salas do banco
  de dev. O Cytoscape só aparece na imagem depois do Plano 3.
- **Task 3:** `.env` de mentira com senha gerada na hora (nunca o `.env` do dono). Tetos, redes, `127.0.0.1:3002`,
  usuário `node`, banco sem saída e app com rede conferidos. **Parada com SSE aberto: 5,6 s** (o relógio de 5 s
  agiu; sem ele o Docker mataria em 10 s). Dados sobreviveram a `down` + `up`.
- **Reconferido sobre os Planos 2 e 3 (merge `a6d3e8e`, 137 testes):** imagem com Cytoscape, `acervo.js` e as
  migrações 001 e 002; no compose de prova, as duas migrações na primeira subida, `/saude` ok, entrada de itens
  com token (200) e sem token (401), `/api/rodadas/ultima` 404 sem rodada, `/acervo`, `/api/acervo`, Cytoscape
  e `/ajustes` servidos, app 25 MB e banco 34 MB, parada em 1,1 s. A rodada em si não foi disparada (chamaria
  a DeepSeek): fica para a prova real do Plano 2 e a primeira rodada em produção.

---

## Estrutura de arquivos

```
.dockerignore · Dockerfile · docker-compose.yml · .env.producao.exemplo
docs/agendamento.md            # contrato para o sistema de fora (entrada, rodada, relatório)
docs/producao.md               # subir, proxy, atualizar, backup
README.md                      # (modifica) linhas na tabela de documentos
src/web/app.ts                 # (modifica) GET /saude
src/servidor.ts                # (modifica) desligamento limpo
test/saude.test.ts
```

---

### Task 1: Saúde e desligamento limpo

**Files:**
- Modify: `src/web/app.ts`, `src/servidor.ts`
- Test: `test/saude.test.ts`

**Interfaces:**
- Consumes: `criarApp` (Planos 1–3) · `appDeTeste` (ajuda de teste do Plano 3) · `conectar` (Plano 1).
- Produces: `GET /saude` (sem sessão) → `200 { ok: true }` · `503 { ok: false }`.

- [x] **Step 1: Teste (falha)**

```ts
// test/saude.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conectar, type Sql } from '../src/db/conexao.js';
import { appDeTeste } from './ajuda/app.js';
import { bancoDeTeste } from './ajuda/banco.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('/saude', () => {
  it('responde sem login quando o banco responde', async () => {
    const { app } = await appDeTeste(sql);
    const r = await app.request('/saude');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it('dá 503 sem detalhe quando o banco não responde', async () => {
    const ruim = conectar('postgres://ninguem:nada@127.0.0.1:1/nada');
    const { app } = await appDeTeste(ruim);
    const r = await app.request('/saude');
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false });
    await ruim.end();
  });
});
```

- [x] **Step 2: Rodar e ver falhar**

Run: `npx vitest run test/saude.test.ts`
Expected: FAIL — `/saude` sem sessão redireciona para `/entrar` (303)

- [x] **Step 3: Rota em `src/web/app.ts`, antes de `app.use('*', exigir)`**

```ts
  app.get('/saude', async (c) => {
    try {
      await sql`SELECT 1`;
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });
```

- [x] **Step 4: Rodar e ver passar**

Run: `npx vitest run test/saude.test.ts`
Expected: PASS (2 testes)

- [x] **Step 5: Desligamento limpo em `src/servidor.ts`**

Trocar a última linha (`serve(...)`) por:

```ts
const servidor = serve({ fetch: app.fetch, port: cfg.porta }, (i) => console.log(`Contraponto em http://localhost:${i.port}`));

// docker stop manda SIGTERM. Conexões SSE abertas seguram o close(): o relógio de 5 s garante a saída.
let saindo = false;
function sair(sinal: string) {
  if (saindo) return;
  saindo = true;
  console.log(`${sinal}: desligando`);
  setTimeout(() => process.exit(0), 5_000).unref();
  servidor.close(() => {
    sql.end({ timeout: 2 }).finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => sair('SIGTERM'));
process.on('SIGINT', () => sair('SIGINT'));
```

- [x] **Step 6: Conferir o desligamento à mão** (no Windows os sinais são emulados: a prova valeu no `docker stop`, Task 2 Step 5 e Task 3 Step 6)

Run: `npm run build && node --env-file=.env dist/src/servidor.js`, abrir `http://localhost:3000/saude` (→ `{"ok":true}`), abrir uma sala no navegador (mantém um SSE aberto) e apertar `Ctrl+C` no terminal.
Expected: aparece `SIGINT: desligando` e o processo termina em até 5 s.

- [x] **Step 7: Suíte e commit**

Run: `npx vitest run`
Expected: PASS em todos os arquivos

```bash
git add src/web/app.ts src/servidor.ts test/saude.test.ts
git commit -m "Rota /saude para o healthcheck e desligamento limpo no SIGTERM"
```

---

### Task 2: Imagem Docker

**Files:**
- Create: `.dockerignore`, `Dockerfile`

**Interfaces:**
- Consumes: `npm run build` → `dist/src/servidor.js` e `dist/scripts/*.js` (o `tsconfig` do Plano 1 inclui `src` e `scripts`) · `migrar` acha `migracoes/` subindo de `dist/src/db/` · `serveStatic` lê `./public` e `./node_modules/cytoscape/dist` a partir de `/app`.
- Produces: imagem `contraponto:local` que sobe com `node dist/src/servidor.js` como usuário `node`, porta 3000, `HEALTHCHECK` em `/saude`.

- [x] **Step 1: `.dockerignore`** (feito em 29/11, antes do app existir; inclui também `.claude`)

```
node_modules
dist
coverage
.git
.env
*.env
.env.*
docs
test
dev
*.md
docker-compose*.yml
```

- [x] **Step 2: `Dockerfile`** (feito em 29/11; a verificação, Steps 3 a 5, espera o app dos Planos 1 a 3 e a Task 1)

```dockerfile
# Etapa 1: compila o TypeScript.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

# Etapa 2: só o necessário para rodar.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migracoes ./migracoes
COPY public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/saude || exit 1
CMD ["node", "dist/src/servidor.js"]
```

- [x] **Step 3: Construir e conferir o conteúdo**

Run: `docker build -t contraponto:local . && docker run --rm --entrypoint sh contraponto:local -c "whoami; ls; ls dist/src dist/scripts; test -f node_modules/cytoscape/dist/cytoscape.min.js && echo cytoscape-ok; test ! -e node_modules/vitest && echo sem-dev; test ! -e .env && echo sem-env"`
Expected: `node`; `dist migracoes node_modules package-lock.json package.json public`; `servidor.js` e `preco.js contexto.js gerar-senha.js`; `cytoscape-ok`; `sem-dev`; `sem-env`

- [x] **Step 4: Subir a imagem contra o banco de dev**

Run (Git Bash; o banco de dev precisa estar no ar com `npm run db:dev`):

```bash
docker run --rm -d --name cp-teste --env-file .env \
  -e DATABASE_URL=postgres://contraponto:contraponto@host.docker.internal:5433/contraponto \
  -e COOKIE_SEGURO=0 -p 3001:3000 contraponto:local
sleep 8 && curl -s localhost:3001/saude && docker logs cp-teste
```

Expected: `{"ok":true}`; o log mostra `Contraponto em http://localhost:3000` e nenhum erro.

- [x] **Step 5: Healthcheck e parada**

Run: `sleep 30 && docker inspect --format '{{.State.Health.Status}}' cp-teste && time docker stop cp-teste`
Expected: `healthy`; `docker stop` termina em menos de 6 s (o app atendeu o `SIGTERM`; sem ele, o Docker esperaria 10 s e mataria)

- [x] **Step 6: Commit**

```bash
git add .dockerignore Dockerfile
git commit -m "Imagem Docker multi-stage: só dependências de produção, usuário node e healthcheck"
```

---

### Task 3: Compose de produção com tetos e redes

**Files:**
- Create: `docker-compose.yml`, `.env.producao.exemplo`

**Interfaces:**
- Consumes: imagem da Task 2 · variáveis de `lerConfig` (Planos 1 e 2): `DATABASE_URL`, `DEEPSEEK_API_KEY`, `SENHA_HASH_B64`, `SEGREDO_SESSAO`, `PORTA`, `COOKIE_SEGURO`, `MODELOS`, `ENTRADA_TOKEN`.
- Produces: `docker compose up -d --build` no servidor sobe `app` e `db`; `.env` lido de `POSTGRES_PASSWORD`, `PORTA_PUBLICA` e dos segredos do app.

- [x] **Step 1: `docker-compose.yml`** (feito em 29/11)

```yaml
# Produção. Segredos no .env ao lado deste arquivo (fora do git); modelo em .env.producao.exemplo.
name: contraponto
services:
  app:
    build: .
    image: contraponto:local
    restart: unless-stopped
    env_file: .env
    environment:
      DATABASE_URL: postgres://contraponto:${POSTGRES_PASSWORD:?defina POSTGRES_PASSWORD no .env}@db:5432/contraponto
      PORTA: "3000"
      NODE_OPTIONS: --max-old-space-size=256
    ports:
      - "127.0.0.1:${PORTA_PUBLICA:-3000}:3000"
    depends_on:
      db:
        condition: service_healthy
    cpus: 0.5
    mem_limit: 384m
    networks: [interna, saida]

  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: contraponto
      POSTGRES_DB: contraponto
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?defina POSTGRES_PASSWORD no .env}
    command: ["postgres", "-c", "shared_buffers=64MB", "-c", "effective_cache_size=128MB", "-c", "max_connections=20"]
    volumes:
      - contraponto-db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U contraponto -d contraponto"]
      interval: 10s
      timeout: 5s
      retries: 5
    cpus: 0.25
    mem_limit: 256m
    networks: [interna]

networks:
  interna:
    internal: true
  saida: {}

volumes:
  contraponto-db:
```

- [x] **Step 2: `.env.producao.exemplo`** (feito em 29/11)

```dotenv
# .env de produção: copie para .env no servidor, ao lado do docker-compose.yml, e preencha.
# O .env nunca vai para o git. Gere os aleatórios no próprio servidor com:
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# (sem Node no servidor: openssl rand -hex 32)

# Senha do Postgres próprio do Contraponto. Só letras e números: ela entra numa URL.
POSTGRES_PASSWORD=
DEEPSEEK_API_KEY=
# Gere no seu computador, no repo, com: npm run senha
SENHA_HASH_B64=
# 32+ caracteres aleatórios.
SEGREDO_SESSAO=
# Token do sistema de fora (entrada de itens e rodada diária). 32+ caracteres aleatórios.
ENTRADA_TOKEN=
# Porta no 127.0.0.1 do servidor, só para o proxy reverso. Troque se a 3000 já estiver em uso.
PORTA_PUBLICA=3000
MODELOS=deepseek-flash,deepseek-v4-pro
# COOKIE_SEGURO fica de fora de propósito: em produção o cookie é sempre Secure (HTTPS pelo proxy).
```

- [x] **Step 3: A config acusa a senha que falta** (conferido em 29/11 com um `.env` de mentira, sem segredo: o Compose recusa e cita a variável)

Run: `env -u POSTGRES_PASSWORD docker compose -p contraponto-prova config --quiet; echo "saida=$?"`
Expected: mensagem com `defina POSTGRES_PASSWORD no .env` e `saida=1` (o `.env` de dev não tem essa variável)

- [x] **Step 4: Subir a prova local** (com um `.env` de mentira na pasta, ignorado pelo git; `-p contraponto-prova` separa do compose de dev)

```bash
export POSTGRES_PASSWORD=provalocal123 PORTA_PUBLICA=3002
docker compose -p contraponto-prova up -d --build
sleep 25 && docker compose -p contraponto-prova ps && curl -s localhost:3002/saude
```

Expected: `app` e `db` com `(healthy)`; `{"ok":true}`

- [x] **Step 5: Conferir tetos, redes e migrações**

```bash
docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' | grep contraponto-prova
docker inspect --format '{{.Name}} cpus={{.HostConfig.NanoCpus}} mem={{.HostConfig.Memory}}' $(docker compose -p contraponto-prova ps -q)
docker compose -p contraponto-prova port db 5432; echo "porta-do-banco=$?"
docker compose -p contraponto-prova exec db sh -c "wget -T 3 -qO- https://api.deepseek.com >/dev/null 2>&1 && echo banco-com-saida || echo banco-sem-saida"
docker compose -p contraponto-prova exec app node -e "fetch('https://api.deepseek.com').then(r=>console.log('app-com-rede', r.status)).catch(e=>console.log('app-sem-rede', e.message))"
docker compose -p contraponto-prova exec db psql -U contraponto -c "SELECT nome FROM _migracao ORDER BY nome"
```

Expected: limites `384MiB` e `256MiB`; `cpus=500000000` no app e `cpus=250000000` no banco, `mem=402653184` e `mem=268435456`; `invalid IP:0` na linha da porta do banco (Compose v5: porta não publicada; a saída é 0 mesmo assim); `banco-sem-saida`; `app-com-rede` com algum status HTTP; `001_inicial.sql` e `002_rodada_acervo.sql`

- [x] **Step 6: Os dados sobrevivem a recriar os contêineres**

```bash
docker compose -p contraponto-prova exec db psql -U contraponto -c "INSERT INTO ajuste (chave, valor) VALUES ('prova_volume', 'sim')"
docker compose -p contraponto-prova down && docker compose -p contraponto-prova up -d
sleep 20 && docker compose -p contraponto-prova exec db psql -U contraponto -tAc "SELECT valor FROM ajuste WHERE chave = 'prova_volume'"
docker compose -p contraponto-prova logs app | grep -c "migrações aplicadas"
```

Expected: `sim`; o `grep -c` conta `1` (só a primeira subida aplicou migração)

- [x] **Step 7: Desmontar a prova (apaga o volume da prova, nunca o de dev)**

Run: `docker compose -p contraponto-prova down -v && docker volume ls | grep contraponto`
Expected: sobra só o volume de dev (`contraponto_contraponto-dev`); nenhum `contraponto-prova_*`

- [x] **Step 8: Commit**

```bash
git add docker-compose.yml .env.producao.exemplo
git commit -m "Compose de produção: tetos de CPU e memória, banco só na rede interna, app só no 127.0.0.1"
```

---

### Task 4: Documentação de produção e contrato do agendamento

> **Desvio do plano original (29/11):** o roteiro de produção foi para `docs/producao.md`, não para uma
> seção do `README.md`. O README virou página de apresentação e o Plano 1 ainda mexe nele; o README só
> ganha as linhas na tabela de documentos. Os dois documentos estão no repo: o texto deles é a referência.

**Files:**
- Create: `docs/agendamento.md`, `docs/producao.md`
- Modify: `README.md` (só a tabela "Documentação")

**Interfaces:**
- Consumes: rotas do Plano 2 (`POST /api/entrada/itens`, `POST /api/rodadas/diaria`, `GET /api/rodadas/ultima`) e o formato `Rodada`/`Relatorio` (Plano 2, Task 7).
- Produces: o contrato que o sistema de fora segue (Task 6) e o roteiro de deploy (Task 5).

- [x] **Step 1: `docs/agendamento.md`** — token, `POST /api/entrada/itens` (até 2.000 por chamada, único por `(origem, id_origem)`), `POST /api/rodadas/diaria` (202 nova · 200 já existe · refaz se falhou), espera de 60 s em `GET /api/rodadas/ultima` até `pronta`/`vazia`/`falhou` (desiste em 45 min; revisado em 29/11 para o brainstorm: tabela de estados por etapa, `candidatas`, `fios`, `custoBrainstorm` e `notas` na resposta), relatório como texto puro, horário 06:00 de São Paulo, exemplo com curl.

- [x] **Step 2: `docs/producao.md`** — tabela de tetos e redes, subir (clone, `.env`, `up -d --build`, `/saude`, preços com `node dist/scripts/preco.js`, Caddy com `reverse_proxy 127.0.0.1:3000` e a variante de proxy em contêiner, Ajustes, agendamento), atualizar, backup diário com `pg_dump` (14 dias), restauração e teste de restauração, teste local com `-p contraponto-prova`.

- [x] **Step 3: Linhas novas na tabela "Documentação" do `README.md`** — Planos 3 e 4, roteiro, produção e agendamento.

- [x] **Step 4: Conferir que nada privado entrou**

Run: `grep -inE "ronny|@gmail|[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|\.com\.br|C:\\\\|/home/" README.md docs/agendamento.md docs/producao.md .env.producao.exemplo docker-compose.yml Dockerfile | grep -v "127\.0\.0\.1" || echo limpo`
Expected: `limpo`

- [x] **Step 5: Commit**

```bash
git add README.md docs/agendamento.md docs/producao.md
git commit -m "Documentação de produção (deploy, proxy, backup) e contrato do agendamento"
```

---

### Task 5: Deploy no servidor (manual, com o dono)

Sem arquivo novo no repo. Tudo que for da instância real (servidor, domínio, porta, caminho) vai para `docs/00-estado.md`.

- [ ] **Step 1:** O dono escolhe o servidor e o subdomínio, cria o registro DNS `A` apontando para o servidor e anota os dois em `docs/00-estado.md`.
- [ ] **Step 2:** No servidor: confirmar `docker compose version` (v2) e a folga de recursos para os tetos (`free -m`: pelo menos 640 MB livres além do que já roda; `nproc`). Escolher `PORTA_PUBLICA` livre (`ss -ltn`).
- [ ] **Step 3:** Seguir `docs/producao.md`, seção "Subir", passos 1 a 5. ⛔ Os segredos são gerados e colados **direto no servidor**, nunca no chat.
- [ ] **Step 4: Fumaça pela internet**, de outra máquina:
  - `curl -s https://<subdominio>/saude` → `{"ok":true}`
  - `curl -sI https://<subdominio>/` → `303` para `/entrar`
  - Entrar no navegador; no DevTools, o cookie `sessao` tem `HttpOnly`, `Secure` e `SameSite=Lax`.
  - Seis senhas erradas seguidas → a sexta responde `429`.
  - `curl -s -o /dev/null -w '%{http_code}' -X POST https://<subdominio>/api/rodadas/diaria` (sem token) → `401`.
  - Do servidor: `nc -zv 127.0.0.1 5432` falha (o banco não está publicado).
- [ ] **Step 5:** Abrir **Ajustes** e colar o contexto do dono; cadastrar os preços (`docs/producao.md`, passo 4).
- [ ] **Step 6: Primeira rodada real em produção**, com um lote do coletor mandado à mão (`docs/agendamento.md`, "Exemplo com curl"): `202`, os fios do dia aparecem como salas em `/`, a rodada passa por `divergindo` → `debatendo` → `convergindo` e termina `pronta`, o relatório com fios e notas aparece na página inicial. Anotar quanto tempo a rodada levou (ajusta a espera do Step 5 da Task 6). Conferir o custo da rodada contra a queda do saldo no painel da DeepSeek.
- [ ] **Step 7:** Ligar o backup diário e **testar uma restauração** num banco descartável, como em `docs/producao.md`, seção "Backup".
- [ ] **Step 8:** `docker stats --no-stream` depois de uma rodada: app e banco abaixo dos tetos. Anotar os números e tudo acima em `docs/00-estado.md`.

---

### Task 6: Agendamento no sistema de fora (fora do repo, com o dono)

O workflow vive no sistema de fora do dono, não neste repo. Ele segue `docs/agendamento.md`. Os detalhes do coletor (de onde vêm os itens, nomes dos campos, onde o relatório é entregue) ficam em `docs/00-estado.md`.

- [ ] **Step 1: Credencial.** No sistema de fora, guardar o `ENTRADA_TOKEN` como credencial (no n8n: *Header Auth*, nome `Authorization`, valor `Bearer <token>`). ⛔ O token não fica escrito em nó, expressão nem export do workflow.
- [ ] **Step 2: Gatilho.** Agendamento diário às **01:30**, fuso `America/Sao_Paulo` (fora do pico de preço da DeepSeek) (no n8n: *Schedule Trigger* com o fuso definido nas configurações do workflow).
- [ ] **Step 3: Itens.** Ler os itens do coletor das últimas 24 h e mapear cada um para o formato de `docs/agendamento.md` §1, olhando um item real do coletor para os nomes dos campos. `id_origem` tem que ser estável (o id do coletor, nunca um número sequencial do lote). Dividir em lotes de até 2.000 (no n8n: nó *Code*, `for (let i = 0; i < itens.length; i += 2000) lotes.push({ json: { origem: 'coletor', itens: itens.slice(i, i + 2000) } })`).
- [ ] **Step 4: Envio.** Um `POST /api/entrada/itens` por lote. Resposta diferente de `200` → parar e avisar o dono (passo 7).
- [ ] **Step 5: Disparo e espera.** `POST /api/rodadas/diaria`; depois laço de *espera 60 s* + `GET /api/rodadas/ultima` até `estado` ∈ {`pronta`, `vazia`, `falhou`}, no máximo 45 voltas (ou o tempo medido na primeira rodada real, com folga).
- [ ] **Step 6: Entrega.** Mandar ao dono, como **texto puro**: dia, `relatorio.texto`, contagens, títulos dos `destaques` e o link `https://<subdominio>/` (onde o relatório e o acervo estão). Em `falhou`, mandar o `motivo`.
- [ ] **Step 7: Erros.** Workflow de erro do sistema de fora avisa o dono se qualquer passo quebrar (rede, `401`, `503`, tempo esgotado).
- [ ] **Step 8: Prova.**
  - Rodar o workflow à mão uma vez: itens chegam (`novos` > 0), rodada `pronta`, mensagem chega ao dono.
  - Rodar à mão de novo no mesmo dia: `novos` = 0, `nova: false`, **nenhum** custo novo no painel da DeepSeek.
  - Deixar rodar sozinho no dia seguinte à 01:30 e conferir a mensagem de manhã.
  - Anotar no `docs/00-estado.md`: id do workflow, horário, canal de entrega e o custo do primeiro dia automático.

---

## Depois deste plano (fim da fase 1)

A fase 1 da spec (§10) está completa: entrada, rodada diária, acervo vivo, tela, contexto do dono e produção.
O que vem a seguir é o resto da §7, um plano por vez: modos de turno (moderador, todos de uma vez) ·
biblioteca de personalidades, membros e modelos de sala · síntese, placar e exportação em Markdown ·
grafo por sala (cartógrafo) · página de gasto e saldo · vitrine pública · README de case.
