# Contraponto — Síntese, placar e exportação

Data: 29/11/2026 · Estado: aprovado em conversa, aguardando revisão da spec escrita.
Detalha o §3.3 da spec principal (`2026-11-29-contraponto-design.md`) e fecha o item do roteiro
"Servidor MCP: chamar uma sala a partir de um agente e receber a síntese".

## 1. Objetivo

Hoje uma sala termina e nada resume a conversa. Esta entrega faz cada sala terminar com:
- **síntese** — pontos de acordo, divergências e veredito, escritos por um relator neutro;
- **placar** — cada membro dá nota de 0 a 10 ao assunto, com uma frase de motivo, e a tela mostra a concordância;
- **exportação** — um `.md` com a sala inteira;
- e o MCP ganha uma ferramenta que roda uma sala de ponta a ponta e devolve síntese e placar.

## 2. Quando a síntese é gerada

- **Automática no fim das rodadas:** quando o executor pausa a sala com "rodadas concluídas", dispara a síntese
  em segundo plano.
- **Ao encerrar:** se a sala não tem síntese, ou se há fala de membro depois da última síntese, gera uma ao
  encerrar.
- **A pedido:** botão "Refazer síntese" na tela e `POST /api/salas/:id/sintetizar` (💰). Gera uma versão nova.
- Sala sem nenhuma fala de membro com estado `ok` ou `cortada` não gera síntese (pedido manual → 400, sem custo).
- Uma síntese por sala por vez: um pedido enquanto outra está em andamento → 409, sem custo. O gatilho
  automático simplesmente não dispara se já houver uma em andamento.
- Se o app reiniciar no meio, a síntese em andamento fica `falhou` com "o app reiniciou" (na subida, junto com
  `pausarRodando`); o botão resolve.

## 3. O que é gerado

### 3.1 Síntese (relator)
- Uma chamada ao **modelo forte** (`cfg.modelos[1] ?? cfg.modelos[0]`, hoje `deepseek-v4-pro`), sem raciocínio.
- O relator não é membro da sala e não entra no placar.
- Entrada: os assuntos e o fio (falas `ok`/`cortada` de membros e mensagens do dono), entre os mesmos marcadores
  com sufixo do §3.4 da spec principal; o dono aparece como "Dono da sala".
- Saída: JSON `{ "acordos": string[], "divergencias": string[], "veredito": string }`, validado:
  até 8 itens em cada lista, cada item até 400 caracteres, veredito de 1 a 1.200 caracteres. Reaproveita a chamada
  JSON validada com nova tentativa (`src/deepseek/json.ts`). Inválido duas vezes → a síntese `falhou`.
- Regra do relator: resume o que foi dito; não inventa número, nome ou fonte; se a sala não chegou a um
  veredito, diz isso.

### 3.2 Placar (cada membro)
- Uma chamada por membro, em paralelo (respeitando `max_paralelo`), com o **modelo, a personalidade e o papel
  do próprio membro**, sem raciocínio.
- Entrada: os assuntos e o fio, delimitados como acima.
- Saída: JSON `{ "nota": inteiro 0–10, "motivo": "uma frase, até 300 caracteres" }`.
  Inválido ou falha → nota `null` e o motivo registrado (ex.: "resposta inválida"); o resto do placar segue.
- Conta na tela e na exportação: média das notas não nulas (uma casa decimal); **isolado** = membro com nota
  a mais de 3 pontos da média. Sem nenhuma nota válida → sem média.

### 3.3 Custo
- Síntese e notas gravam tokens e custo (preço vigente × fator de horário, como as falas).
- O custo da síntese entra no gasto da sala: lista de salas, `/api/salas`, diagnóstico (gasto por dia e modelo)
  e exportação. Sala típica (3 membros, 3 rodadas): menos de US$ 0,01 por síntese.

## 4. Dados

Migração `004_sintese.sql`, **só aditiva**:

```
sala_sintese
  id              bigserial PK
  sala_id         bigint NOT NULL REFERENCES sala(id) ON DELETE CASCADE
  estado          text NOT NULL CHECK (estado IN ('gerando','pronta','falhou'))
  motivo          text            -- motivo da falha
  ate_fala_id     bigint          -- última fala coberta
  conteudo        jsonb           -- { acordos, divergencias, veredito }
  notas           jsonb           -- [{ salaMembroId, nome, nota, motivo }]
  modelo          text            -- modelo do relator
  tokens_entrada, tokens_entrada_cache, tokens_saida, tokens_raciocinio  int NOT NULL DEFAULT 0  -- soma relator + notas
  custo_usd       numeric          -- soma relator + notas; nulo se faltar preço
  criada_em       timestamptz NOT NULL DEFAULT now()
  INDEX (sala_id, id)
```

- A versão mostrada é a mais recente com `estado = 'pronta'`; a mais recente de todas diz se há uma `gerando`
  ou se a última `falhou`.
- A síntese **não entra no fio**: as próximas falas (depois de +1 rodada) não a leem.
- A coluna antiga `sala.sintese` (texto, nunca preenchida) fica como está.

## 5. Tela da sala

- **Cartão "Síntese"** abaixo do fio: Acordos, Divergências, Veredito, data, custo e "Refazer síntese".
  Estados: "gerando síntese…" · pronta · falhou (motivo + "Tentar de novo"). Chega ao vivo pelo SSE
  (evento `sintese` com o estado e, quando pronta, o conteúdo e o placar).
- **Placar:** uma barra horizontal por membro (0–10) na cor da voz, com o motivo abaixo; uma linha vertical na
  média; etiqueta "isolado" quando for o caso; "sem nota" com o motivo quando a nota for nula. HTML e CSS no
  visual Palco (spec principal §9), sem biblioteca de gráfico; dados só por `textContent`.
- **"Exportar .md"** baixa o arquivo.
- **Lista de salas:** marcador "com síntese" quando houver uma pronta.

## 6. Exportação em Markdown

`GET /salas/:id/exportar.md` (sessão; `Content-Disposition: attachment; filename="sala-<id>.md"`) e
`GET /api/salas/:id/exportar` (sessão ou token de operador; `text/markdown`). Mesmo conteúdo, nesta ordem:

1. `# <título>` · data de criação · estado · modelos usados.
2. **Assuntos:** cada um com o título e o texto em bloco de citação.
3. **Membros:** nome, papel, personalidade, modelo, raciocínio.
4. **Fio:** cada fala com autor e hora (fuso de São Paulo); falas `falhou`/`pulada` marcadas com o motivo;
   mensagens do dono como "Você".
5. **Síntese** mais recente pronta (ou "sem síntese").
6. **Placar** em tabela (membro, nota, motivo), média e isolados.
7. **Custo:** conversa, síntese e total; "sem preço" quando faltar.

O texto vindo das IAs e do assunto é escrito tal como foi dito; nada de dado do servidor nem segredo.

## 7. API

Todas exigem sessão ou token de operador; erros no padrão do Plano 6 (id inválido → 404, inexistente → 404).

- `GET /api/salas/:id/sintese` → a síntese mais recente pronta (`{ conteudo, notas, media, isolados, custoUsd, criadaEm, ateFalaId }`)
  ou `null`, mais `andamento: 'gerando' | 'falhou' | null` e `motivo`.
- `POST /api/salas/:id/sintetizar` → 202 e começa (💰); 400 sem conversa; 409 se já houver uma `gerando`.
- `GET /api/salas/:id/exportar` → o Markdown.

## 8. MCP

- `ver_sintese` (leitura) — síntese, placar, média, isolados, custo, andamento.
- `exportar_sala` (leitura) — o Markdown, cortado em 30.000 caracteres com aviso quando cortar.
- `sintetizar_sala` 💰 — pede uma síntese nova.
- `consultar_sala` 💰 — recebe título, assuntos, membros (opcional, padrão os 3) e rodadas (padrão 2);
  cria a sala, começa, espera em partes até as rodadas acabarem e a síntese ficar pronta (ou falhar) e devolve
  síntese, placar, custo e o id. Limite de 8 minutos; se passar, devolve o id e o estado para continuar com
  `esperar_sala` e `ver_sintese`. Relógio injetável para teste.
- `.claude/settings.json`: `ver_sintese` e `exportar_sala` liberadas; `sintetizar_sala` e `consultar_sala`
  pedem confirmação (nos dois servidores, `contraponto` e `contraponto-prod`).

## 9. Erros

- Falha da DeepSeek na síntese (saldo, chave, rede) → síntese `falhou` com o motivo em português (mesmos textos
  das falas); a sala não muda de estado.
- JSON inválido do relator duas vezes → `falhou` ("o relator devolveu uma resposta inválida").
- Nota de membro com falha ou inválida → nota nula com o motivo; não derruba a síntese.
- Sala encerrada aceita "Refazer síntese" (não muda o estado da sala).

## 10. Testes

- **Motor:** prompt do relator e da nota com assunto e falas dentro dos marcadores; validação dos dois JSON
  (válido, campos a mais, tipos errados, fora de faixa, listas grandes); média e isolados.
- **Executor/banco (banco de teste, DeepSeek falsa):** síntese automática no fim das rodadas; ao encerrar só
  quando falta ou está desatualizada; nenhuma nova ao encerrar sala já sintetizada; falha do relator; nota
  inválida de um membro; 409; custo somado na lista de salas e no diagnóstico; `gerando` vira `falhou` na subida.
- **Rotas:** `sintese`, `sintetizar` (202/400/404/409), exportação `.md` contém fio, síntese, placar e custo;
  página da sala mostra o cartão.
- **MCP:** as quatro ferramentas, `consultar_sala` de ponta a ponta e o limite de tempo com relógio injetável;
  permissões no `.claude/settings.json` batem com as listas.
- **Fumaça do MCP** ganha o passo da síntese. **Prova real com o dono:** uma sala curta com crédito de verdade.

## 11. Fora de escopo

Placar por rodada; editar a síntese à mão; a síntese entrar no fio; vitrine; exportar em outro formato.
