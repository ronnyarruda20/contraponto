# Agendamento: como o sistema de fora alimenta o Contraponto

O Contraponto não tem relógio próprio. Um sistema de fora (n8n, cron, o que for) faz, uma vez por dia,
três coisas: manda os itens, dispara a rodada e lê o relatório. Todas as chamadas usam o mesmo token:

```
Authorization: Bearer <ENTRADA_TOKEN>
```

Sem `ENTRADA_TOKEN` no `.env` do Contraponto, as três rotas respondem `503` ("entrada desligada").
Token errado ou ausente: `401`.

## 1. Mandar os itens

`POST /api/entrada/itens` com `content-type: application/json`, **até 2.000 itens por chamada**
(lotes maiores: dividir em várias chamadas).

```json
{
  "origem": "coletor",
  "itens": [
    {
      "id_origem": "abc-123",
      "fonte": "hn",
      "tema": "dinheiro",
      "titulo": "Título do item",
      "link": "https://exemplo.com/materia",
      "resumo": "Duas ou três frases.",
      "publicado_em": "2026-12-01T09:30:00Z"
    }
  ]
}
```

- `origem`: nome curto e fixo do sistema de fora (letras, números, `-` e `_`).
- `id_origem`: o id do item no sistema de fora, estável entre envios. O par `(origem, id_origem)` é único:
  reenviar não duplica.
- `link` só é mostrado como link se começar com `https://` ou `http://`.
- Resposta `200`: `{"recebidos": N, "novos": M}`. Lote fora do formato: `400 {"erro": "..."}`.
  Corpo acima de **8 MB**: `413` (dividir em lotes menores). Item com data ilegível não derruba o lote:
  a data vira nula.

## 2. Disparar a rodada do dia

`POST /api/rodadas/diaria` (sem corpo).

- `202` e `"nova": true`: a rodada começou agora, em segundo plano.
- `200` e `"nova": false`: a rodada de hoje (fuso `America/Sao_Paulo`) já existe; nada é gasto de novo.
- Se a rodada de hoje **falhou**, chamar de novo refaz (volta `202`), **até 3 tentativas no dia** (campo
  `tentativas`). Depois disso volta `200`, `"nova": false` e `"estado": "falhou"`: o sistema de fora avisa o
  dono e **não** insiste em laço.

A rodada considera os itens que chegaram **desde a última rodada que não falhou**. Sem item novo, ela
termina `vazia` sem gastar nada.

## 3. Esperar e ler o relatório

`GET /api/rodadas/ultima`. Repetir a cada **60 s** até `estado` ser `pronta`, `vazia` ou `falhou`.

A rodada é um brainstorm em etapas, e o `estado` mostra em qual ela está:

| `estado` | O que acontece |
|---|---|
| `triando` | uma chamada escolhe até 12 itens do dia |
| `divergindo` | cada membro propõe ideias às cegas; depois agrupam e votam |
| `debatendo` | um fio (sala) por ideia escolhida, até 5, rodando ao mesmo tempo |
| `convergindo` | cada membro dá nota às ideias debatidas; o curador atualiza o acervo |
| `pronta` · `vazia` · `falhou` | fim |

São cerca de 41 chamadas à IA por dia. Medir o tempo da primeira rodada real; até lá, esperar até
**45 min** antes de desistir.

```json
{
  "id": 12, "dia": "2026-12-01", "estado": "pronta", "motivo": null, "tentativas": 1,
  "itensConsiderados": 230, "itensTriados": [{"id": 991, "motivo": "..."}],
  "candidatas": [{"chave": "c1", "ideiaId": null, "titulo": "...", "descricao": "...", "itens": [991], "autores": ["Caçador"]}],
  "fios": [{"chave": "c1", "ideiaId": null, "titulo": "...", "votos": 3, "salaId": 40, "estado": "ok"}],
  "custoTriagem": 0.0011, "custoBrainstorm": 0.0040, "custoCurador": 0.0213,
  "relatorio": {
    "texto": "Até 5 frases para ler de manhã.",
    "contagens": {"nasceram": 2, "reforcadas": 1, "contestadas": 1, "fundidas": 0, "mudaram": 0, "morreram": 1},
    "destaques": [{"id": 7, "titulo": "..."}],
    "notas": [{"chave": "c1", "membro": "Cético", "nota": 4, "motivo": "..."}],
    "descartes": []
  }
}
```

Os custos acima (`custoTriagem`, `custoBrainstorm`, `custoCurador`) **não incluem as falas dos fios**, que são
a maior parte das chamadas: cada fala guarda o próprio custo, e a página inicial do Contraponto mostra o total
da rodada. Se o sistema de fora reportar custo, deixar claro que é parcial, ou mandar o link da página inicial.

O texto do relatório, os títulos e os motivos vêm das IAs lendo itens de terceiros: ao repassar, tratar
como texto puro, nunca como HTML ou comando.

## Horário sugerido

Mandar os itens e disparar à **01:30** de São Paulo (04:30 UTC). O preço da DeepSeek dobra no pico, que nos dias úteis vai de 01:00 a 04:00 e de 06:00 a 10:00 UTC (22:00 a 01:00 e 03:00 a 07:00 em São Paulo); 01:30 fica fora dele com folga para a espera de até 45 min, e o relatório está pronto bem antes da manhã. Não agendar entre 03:00 e 07:00 de São Paulo.
Rodar a mais no mesmo dia é seguro: a rodada é única por dia.

## Exemplo com curl

```bash
export CONTRAPONTO=https://contraponto.exemplo.com
curl -s -X POST "$CONTRAPONTO/api/entrada/itens" -H "authorization: Bearer $ENTRADA_TOKEN" \
  -H "content-type: application/json" --data @lote.json
curl -s -X POST "$CONTRAPONTO/api/rodadas/diaria" -H "authorization: Bearer $ENTRADA_TOKEN"
curl -s "$CONTRAPONTO/api/rodadas/ultima" -H "authorization: Bearer $ENTRADA_TOKEN"
```

## Mandar o estado do coletor (opcional)

Para o Contraponto mostrar a saúde do coletor (tela de monitor), o sistema de fora pode mandar um retrato do estado das fontes:

```bash
curl -s -X POST "$CONTRAPONTO/api/entrada/estado" -H "authorization: Bearer $ENTRADA_TOKEN" \
  -H "content-type: application/json" --data @estado.json
```

```json
{
  "origem": "coletor",
  "total_itens": 1240,
  "itens_24h": 87,
  "fontes": [
    {"fonte": "feed-exemplo", "tema": "dinheiro", "ok": true, "lidos": 25, "erro": null,
     "lida_em": "2026-11-29T10:00:00Z", "itens_24h": 12, "itens_total": 410},
    {"fonte": "outro-feed", "tema": "tecnologia", "ok": false, "lidos": 0, "erro": "timeout ao ler o feed",
     "lida_em": "2026-11-29T10:00:03Z", "itens_24h": 0, "itens_total": 95}
  ]
}
```

- `origem` segue a regra da entrada de itens. `ok` só vale `true` se vier o booleano `true`; números ausentes, negativos ou não inteiros viram 0; `lida_em` ilegível vira nulo. Nomes de fonte, tema e erro são cortados em 100, 100 e 300 caracteres, em uma linha só. Até 500 fontes e 1 MB por envio.
- Respostas: `200 {"fontes": N}` gravou; `400 {"erro": "..."}` fora do formato; `413 {"erro": "retrato grande demais"}`; `401` token errado; `503` entrada desligada (sem `ENTRADA_TOKEN`).
- Cada envio é um **retrato completo** da origem: fonte que não veio sai do monitor, e o envio anterior é substituído (não há histórico). Outra origem não é tocada.
- Cadência sugerida: depois de cada coleta, ou a cada 30 minutos. Um retrato parado há mais de 90 minutos aparece como atrasado.
- Falha neste envio **não deve parar o coletor**: ignorar o erro e tentar de novo no próximo ciclo.
