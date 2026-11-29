#!/usr/bin/env bash
# Status da implementação da fase 1.
# Uma Task está pronta quando o commit que ela manda fazer (git commit -m "...") existe em qualquer branch.
# Tasks sem commit (as manuais) contam os checkboxes - [x] do plano.
# Commit feito com outra mensagem: registrar em docs/superpowers/status-apelidos.txt.
# Uso (Git Bash, na raiz do repo): bash docs/superpowers/status.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

assuntos="$(mktemp)"
trap 'rm -f "$assuntos"' EXIT
git log --all --format='%s' > "$assuntos"

awk '
  FILENAME == ARGV[1] { feito[$0] = 1; next }
  FILENAME == ARGV[2] {
    if ($0 ~ /^#/ || index($0, "|") == 0) next
    k = substr($0, 1, index($0, "|") - 1); gsub(/[ \t]/, "", k)
    m = substr($0, index($0, "|") + 1); sub(/^[ \t]+/, "", m); sub(/[ \t\r]+$/, "", m)
    apelido[k] = m; next
  }
  FNR == 1 {
    if (match(FILENAME, /plano-[0-9]+/)) plano = substr(FILENAME, RSTART + 6, RLENGTH - 6)
    task = ""; cerca = 0
  }
  # Blocos de código (``` ou ````) não contam: dentro deles há títulos e listas de exemplo.
  /^```/ {
    match($0, /^`+/); n_crase = RLENGTH
    if (task != "" && cerca == 0 && msg[chave] == "" && $0 ~ /^```bash/) em_bash = 1
    if (cerca == 0) cerca = n_crase
    else if (n_crase == cerca && $0 ~ /^`+[ \t]*$/) { cerca = 0; em_bash = 0 }
    next
  }
  cerca > 0 {
    if (em_bash && task != "" && msg[chave] == "" && match($0, /git commit -m "[^"]+"/)) {
      m = substr($0, RSTART + 15, RLENGTH - 16); msg[chave] = m
    }
    next
  }
  /^### Task [0-9]+:/ {
    task = $3; sub(":", "", task)
    titulo = $0; sub(/^### Task [0-9]+: */, "", titulo)
    chave = plano "." task
    ordem[++n] = chave; nome[chave] = titulo; feitos[chave] = 0; total[chave] = 0; msg[chave] = ""
    next
  }
  /^## / { task = "" }
  task != "" && /^- \[[ xX]\] / {
    total[chave]++
    if ($0 ~ /^- \[[xX]\]/) feitos[chave]++
  }
  END {
    proxima = ""; atual = ""; prontas = 0
    for (i = 1; i <= n; i++) {
      k = ordem[i]; split(k, p, ".")
      if (p[1] != atual) { atual = p[1]; printf "\nPlano %s\n", atual }
      if (msg[k] != "") {
        ok = (msg[k] in feito) || ((k in apelido) && (apelido[k] in feito))
        detalhe = ok ? "commit" : "sem commit"
      } else {
        ok = (total[k] > 0 && feitos[k] == total[k])
        detalhe = "manual " feitos[k] "/" total[k]
      }
      if (ok) { marca = "[x]"; prontas++ }
      else if (msg[k] == "" && feitos[k] > 0) marca = "[~]"
      else marca = "[ ]"
      if (proxima == "" && !ok) proxima = "Plano " p[1] " · Task " p[2] ": " nome[k]
      printf "  %s Task %-2s %-12s %s\n", marca, p[2], detalhe, nome[k]
    }
    printf "\n%d de %d tasks prontas.\nPróxima: %s\n", prontas, n, (proxima == "" ? "nada: fase 1 concluída" : proxima)
  }
' "$assuntos" docs/superpowers/status-apelidos.txt docs/superpowers/plans/*-plano-*.md

echo
echo "Branch: $(git branch --show-current) · último commit: $(git log -1 --format='%h %s (%cr)')"
if [ -n "$(git status --porcelain)" ]; then echo "Há mudanças não commitadas."; fi
