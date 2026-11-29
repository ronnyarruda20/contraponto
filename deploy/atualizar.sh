#!/usr/bin/env bash
# Atualiza o Contraponto na VPS para uma versão (SHA do commit) já publicada no GHCR.
# Chamado pela chave de deploy do GitHub Actions, presa a este script no authorized_keys:
#   command="/opt/contraponto/atualizar.sh",restrict ssh-ed25519 AAAA... contraponto-deploy
# A versão chega em SSH_ORIGINAL_COMMAND. À mão: /opt/contraponto/atualizar.sh <sha>
# Se o app novo não ficar saudável em 2 minutos, volta sozinho para a imagem anterior.
set -euo pipefail

PASTA=${PASTA:-/opt/contraponto}
IMAGEM=${IMAGEM:-ghcr.io/ronnyarruda20/contraponto}
VERSAO=${SSH_ORIGINAL_COMMAND:-${1:-}}

if ! [[ "$VERSAO" =~ ^[0-9a-f]{40}$ ]]; then
  echo "versão inválida: esperava o SHA de 40 caracteres do commit" >&2
  exit 2
fi

cd "$PASTA"
exec 9>/tmp/contraponto-deploy.lock
flock -n 9 || { echo "outro deploy em andamento" >&2; exit 3; }

C="docker compose -f docker-compose.yml -f docker-compose.proxy.yml"

saudavel() {
  for _ in $(seq 1 24); do
    if [ "$(docker inspect contraponto-app --format '{{.State.Health.Status}}' 2>/dev/null)" = healthy ] \
      && docker exec contraponto-app wget -qO- http://127.0.0.1:3000/saude 2>/dev/null | grep -q '"ok":true'; then
      return 0
    fi
    sleep 5
  done
  return 1
}

echo "baixando $IMAGEM:$VERSAO"
docker image inspect "$IMAGEM:$VERSAO" >/dev/null 2>&1 || docker pull -q "$IMAGEM:$VERSAO"

# Guarda a imagem em uso para poder voltar. O compose usa sempre a etiqueta contraponto:local.
docker image inspect contraponto:local >/dev/null 2>&1 && docker tag contraponto:local contraponto:anterior
docker tag "$IMAGEM:$VERSAO" contraponto:local

$C up -d --no-build --force-recreate app
if saudavel; then
  echo "$VERSAO" > "$PASTA/versao-no-ar"
  docker image prune -f >/dev/null
  echo "no ar: $VERSAO"
  exit 0
fi

echo "a versão $VERSAO não ficou saudável; voltando para a anterior" >&2
docker logs --tail 30 contraponto-app >&2 || true
if docker image inspect contraponto:anterior >/dev/null 2>&1; then
  docker tag contraponto:anterior contraponto:local
  $C up -d --no-build --force-recreate app
  saudavel && echo "anterior de volta no ar" >&2 || echo "ATENÇÃO: a anterior também não ficou saudável" >&2
fi
exit 1
