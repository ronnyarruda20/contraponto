# Produção

Dois contêineres (`app` e `db`) com teto de CPU e memória, porque o app divide o servidor com outros
serviços. O banco fica só numa rede interna, sem porta publicada e sem saída para a internet. O app ouve
só em `127.0.0.1`, atrás de um proxy reverso com HTTPS.

| Contêiner | Teto | Redes |
|---|---|---|
| `app` | 0,5 CPU · 384 MB | `interna` (banco) e `saida` (DeepSeek e proxy) |
| `db` (Postgres 17) | 0,25 CPU · 256 MB | só `interna` |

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
