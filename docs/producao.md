# Produção

Dois contêineres (`app` e `db`) com teto de CPU e memória, porque o app divide o servidor com outros
serviços. O banco fica só numa rede interna, sem porta publicada e sem saída para a internet. O app ouve
só em `127.0.0.1`, atrás de um proxy reverso com HTTPS.

| Contêiner | Teto | Redes |
|---|---|---|
| `app` | 0,5 CPU · 384 MB | `interna` (banco) e `saida` (DeepSeek e proxy) |
| `db` (Postgres 17) | 0,25 CPU · 256 MB | só `interna` |

## Primeiro deploy: a ordem em que se aperta

**Dono** = só o dono faz (conta, DNS, segredos). **Claude** = um agente pode fazer, **se** o dono der acesso
ao servidor e autorizar naquela conversa. ⛔ Segredo nenhum passa pelo chat: o dono gera e cola no servidor.

| # | Quem | O quê |
|---|---|---|
| 1 | Dono | Escolher o servidor e o subdomínio. Conferir folga: `free -m` (640 MB livres além do que já roda), `nproc`, Docker com Compose v2 (`docker compose version`). |
| 2 | Dono | Criar o registro DNS `A` do subdomínio apontando para o servidor. |
| 3 | Dono | No computador, no repo: `npm run senha` → guarda a linha `SENHA_HASH_B64=...`. |
| 4 | Dono ou Claude | No servidor: `git clone` do repo, `cd contraponto`, `mkdir backups`, `cp .env.producao.exemplo .env`. Escolher `PORTA_PUBLICA` livre (`ss -ltn`). |
| 5 | Dono | Preencher o `.env` no servidor: `POSTGRES_PASSWORD`, `SEGREDO_SESSAO` e `ENTRADA_TOKEN` gerados ali (`openssl rand -hex 32`), `DEEPSEEK_API_KEY` e o `SENHA_HASH_B64` do passo 3. Guardar o `ENTRADA_TOKEN` para o passo 12. |
| 6 | Dono ou Claude | `docker compose up -d --build`, esperar os dois `healthy` em `docker compose ps`, `curl -s 127.0.0.1:<PORTA_PUBLICA>/saude` → `{"ok":true}`. |
| 7 | Dono ou Claude | Preços dos dois modelos (seção "Subir", passo 4), lidos na página oficial de preços da DeepSeek. |
| 8 | Dono ou Claude | Proxy reverso com o bloco do Caddy (seção "Subir", passo 5), trocando `3000` pela `PORTA_PUBLICA`, e recarregar o Caddy. |
| 9 | Dono | Fumaça pela internet: `https://<subdominio>/saude`; entrar no navegador; cookie `sessao` com `HttpOnly`, `Secure`, `SameSite=Lax`; seis senhas erradas → a sexta dá `429`. |
| 10 | Dono | **Ajustes**: colar o contexto do dono. |
| 11 | Dono ou Claude | Backup diário no `crontab` e um teste de restauração (seção "Backup"). |
| 12 | Dono | No sistema de fora, guardar o `ENTRADA_TOKEN` como credencial (no n8n: *Header Auth*, `Authorization: Bearer <token>`). |
| 13 | Dono ou Claude | Montar o workflow diário seguindo [agendamento.md](agendamento.md): 01:30 de São Paulo (fora do pico de preço da DeepSeek; ver agendamento.md), itens em lotes de até 2.000, disparo, espera de 60 s até o fim (até 45 min), relatório entregue ao dono como texto puro, aviso em caso de erro. **Com o gatilho agendado desligado** até o passo 14 passar. |
| 14 | Dono | **Primeira rodada disparada à mão e acompanhada** (`curl` de [agendamento.md](agendamento.md) ou execução manual do workflow), olhando `/api/rodadas/ultima` a cada etapa. ⚠️ Ponto a confirmar na prática: o curador chama o modelo forte com raciocínio **e** modo JSON ao mesmo tempo. A documentação da DeepSeek lista JSON Output nos dois modelos, com e sem raciocínio, mas avisa que saída não reconhecida como JSON volta em branco (o cliente tenta de novo, e o `chamarJSON` tenta duas vezes). Se mesmo assim não funcionar, a rodada falha no último passo depois de pagar triagem, brainstorm e debates; o ideal é já ter visto isso na prova real local do Plano 2 (Task 10). Se falhar no `convergindo`, parar aqui e corrigir antes de gastar de novo (o dia aceita só 3 tentativas). Passou: rodada `pronta`, relatório na página inicial, custo total (página inicial, que soma as falas dos fios) conferido contra a queda do saldo na DeepSeek. Rodar de novo no mesmo dia: `nova: false` e nenhum custo novo. Só então ligar o gatilho agendado. |
| 15 | Dono | Deixar rodar sozinho no dia seguinte e conferir a mensagem de manhã. Anotar servidor, domínio, porta, horário e custos em `docs/00-estado.md` (fora do git). |

## Subir

1. No servidor (Docker com Compose v2): `git clone` do repo e `cd contraponto`.
2. `cp .env.producao.exemplo .env` e preencher (instruções dentro do arquivo). O `SENHA_HASH_B64` sai de
   `npm run senha` no seu computador. ⛔ Os segredos ficam só nesse `.env`.
3. `docker compose up -d --build` e `docker compose ps` até os dois ficarem `healthy`.
   `curl -s 127.0.0.1:3000/saude` → `{"ok":true}`.
4. Preços dos modelos (US$ por milhão de tokens, da página de preços da DeepSeek):
   `docker compose exec app node dist/scripts/preco.js deepseek-flash <entrada> <cache> <saida>`
   (e o mesmo para `deepseek-v4-pro`).
5. Proxy reverso. Com Caddy no próprio servidor (ele cuida do certificado):

   ```
   contraponto.exemplo.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

   O limite de tentativas de login usa o **último** IP do `X-Forwarded-For`, que é o que o proxy
   acrescenta: com o Caddy direto na frente, é o IP real de quem tenta entrar. ⚠️ Se houver outro proxy
   antes do Caddy (Cloudflare, por exemplo), o último IP passa a ser o desse proxy e o limite vira um só
   para todo mundo: nesse caso, configure no Caddy os `trusted_proxies` desse serviço. Se o proxy roda **em contêiner**, ele não alcança o `127.0.0.1` do servidor: ponha os
   dois numa rede Docker em comum (`docker-compose.override.yml` com uma rede `external: true` no
   serviço `app`) e aponte o proxy para `app:3000`.
6. Entrar pelo `https://`, abrir **Ajustes** e escrever o contexto do dono.
7. Configurar o sistema de fora seguindo [agendamento.md](agendamento.md).

## Operar pelo Claude (MCP, opcional)

⛔ O token não passa pelo chat e o domínio não vai para o repositório: os dois ficam no `.env` do servidor e na
configuração de usuário do Claude Code do dono.

1. No servidor: gerar o token (`openssl rand -hex 32`), pôr em `OPERADOR_TOKEN=` no `.env` (diferente do
   `ENTRADA_TOKEN`) e `docker compose up -d` (recria o app com a variável nova).
2. Conferir: `curl -s -H "Authorization: Bearer <token>" 127.0.0.1:<PORTA_PUBLICA>/api/diagnostico` devolve JSON;
   sem o cabeçalho, `401`.
3. No computador do dono, uma vez, em escopo de usuário (fora do repo), com caminhos absolutos para valer de
   qualquer pasta:

   ```bash
   claude mcp add contraponto-prod --scope user \
     -e CONTRAPONTO_URL=https://<subdominio> -e CONTRAPONTO_TOKEN=<token> \
     -- <node-22> <pasta-do-repo>/node_modules/tsx/dist/cli.mjs <pasta-do-repo>/mcp/servidor.ts
   ```

   Cuidado com o token: ele fica em texto puro na configuração do Claude (`~/.claude.json`) e, se for digitado
   na linha de comando, também no histórico do shell. Rode o comando com um espaço na frente (no bash com
   `HISTCONTROL=ignorespace` a linha não entra no histórico) ou, melhor, leia o token de uma variável de
   ambiente ou de um prompt de senha em vez de digitá-lo inline (por exemplo `read -rs TOKEN` e depois
   `-e CONTRAPONTO_TOKEN="$TOKEN"`). Nunca cole o token numa conversa.

   `<node-22>` é o caminho completo do `node` 22 (no Windows sem node no PATH, o do nvm, anotado em
   `docs/00-estado.md`). As permissões do `.claude/settings.json` do repo já cobrem `contraponto-prod`.

## Atualizar

`git pull && docker compose up -d --build`. As migrações rodam na subida; salas e rodadas que estavam no
meio voltam pausadas ou marcadas como falhou, e o sistema de fora pode chamar a rodada de novo.

## Backup

Diário, no `crontab` do servidor, guardando 14 dias (criar a pasta `backups/` antes):

```
30 3 * * * cd /caminho/do/contraponto && docker compose exec -T db pg_dump -U contraponto contraponto | gzip > backups/contraponto-$(date +\%F).sql.gz && find backups -name '*.sql.gz' -mtime +14 -delete
```

Restaurar num banco vazio:
`gunzip -c backups/<arquivo>.sql.gz | docker compose exec -T db psql -U contraponto contraponto`.

Teste de restauração sem tocar no banco de verdade:

```bash
docker run --rm -d --name restauro -e POSTGRES_PASSWORD=x postgres:17-alpine && sleep 5
gunzip -c backups/<arquivo>.sql.gz | docker exec -i restauro psql -U postgres
docker exec restauro psql -U postgres -tAc "SELECT count(*) FROM ideia"
docker stop restauro
```

## Testar o compose de produção na máquina de dev

O compose de dev (`docker-compose.dev.yml`) mora na mesma pasta. Para não mexer no banco de dev, todo
teste local do compose de produção usa outro nome de projeto e outra porta:

```bash
export POSTGRES_PASSWORD=provalocal123 PORTA_PUBLICA=3002
docker compose -p contraponto-prova up -d --build
# ... conferir ...
docker compose -p contraponto-prova down -v
```

## Proxy em contêiner, sem build no servidor

Quando o proxy reverso roda em outro projeto Docker do mesmo servidor, use a variante
`docker-compose.proxy.yml`: ela tira a porta publicada e liga o app à rede do proxy, que chega nele por
`contraponto-app:3000`.

1. Descobrir a rede do proxy: `docker inspect <contêiner do proxy> --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}'`
   e pôr no `.env`: `REDE_PROXY=<nome>`.
2. Em servidor com pouca folga de CPU, **não construir a imagem lá**. Construir no computador e enviar:
   `docker build -t contraponto:local . && docker save contraponto:local | gzip | ssh <servidor> 'gunzip | docker load'`.
3. Subir sem build: `docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --no-build`.
4. No proxy, o destino é `contraponto-app:3000` (por exemplo, `reverse_proxy contraponto-app:3000` no Caddy).
   Validar a configuração do proxy antes de recarregar: uma config inválida derruba tudo o que ele serve.
5. Preços: o script recebe o preço de **pico** (tabela cheia); fora do pico o app cobra metade.
   No contêiner: `docker exec contraponto-app node dist/scripts/preco.js <modelo> <entrada> <cache> <saida>`.

## Deploy automático (push na `main`)

`.github/workflows/deploy.yml`: a cada push na `main`, roda os testes (com um Postgres do próprio Actions),
constrói a imagem, publica em `ghcr.io/<dono>/contraponto:<sha>` e chama a VPS. A VPS não compila nada.

Na VPS, uma chave SSH só de deploy fica presa a um script no `authorized_keys`:

```
command="/opt/contraponto/atualizar.sh",restrict ssh-ed25519 AAAA... contraponto-deploy
```

Essa chave não abre shell: o único "comando" que ela manda é o SHA do commit. O `deploy/atualizar.sh` baixa a
imagem daquela versão, troca a etiqueta `contraponto:local`, recria só o app e espera a `/saude` por até 2 minutos.
Se não ficar saudável, volta sozinho para a imagem anterior e o job falha. A versão no ar fica em
`/opt/contraponto/versao-no-ar`.

Segredos do repositório (Settings → Secrets → Actions): `VPS_CHAVE` (chave privada de deploy), `VPS_HOST` e
`VPS_KNOWN_HOSTS` (saída do `ssh-keyscan` do servidor). A imagem no GHCR precisa ser pública, ou a VPS precisa de
`docker login ghcr.io`.

⚠️ A volta para a imagem anterior não desfaz migração de banco: migrações novas precisam continuar compatíveis com o
código anterior (acrescentar coluna ou tabela, nunca apagar no mesmo deploy).

Voltar para uma versão de antes da fila de revisões (Plano 10) com revisão pendente: a versão antiga não sabe o que é
uma revisão e analisaria o item como proposta nova (sala, notas e curador, que pode mexer no acervo). Antes de subir a
imagem antiga, marque como falhas as revisões aguardando ou analisando:

```sql
UPDATE fila_analise SET estado='falhou', motivo='volta de versão', concluida_em=now() WHERE tipo='revisao' AND estado IN ('aguardando','analisando');
```
