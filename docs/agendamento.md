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

## 2. Disparar a rodada do dia

`POST /api/rodadas/diaria` (sem corpo).

- `202` e `"nova": true`: a rodada começou agora, em segundo plano.
- `200` e `"nova": false`: a rodada de hoje (fuso `America/Sao_Paulo`) já existe; nada é gasto de novo.
- Se a rodada de hoje **falhou**, chamar de novo refaz (volta `202`).

A rodada considera os itens que chegaram **desde a última rodada que não falhou**. Sem item novo, ela
termina `vazia` sem gastar nada.

## 3. Esperar e ler o relatório

`GET /api/rodadas/ultima`. Repetir a cada **60 s** até `estado` ser `pronta`, `vazia` ou `falhou`
(uma rodada normal leva poucos minutos; desistir depois de **30 min**).

```json
{
  "id": 12, "dia": "2026-12-01", "estado": "pronta", "motivo": null, "salaId": 40,
  "itensConsiderados": 230, "itensTriados": [{"id": 991, "motivo": "..."}],
  "custoTriagem": 0.0011, "custoCurador": 0.0213,
  "relatorio": {
    "texto": "Até 5 frases para ler de manhã.",
    "contagens": {"nasceram": 2, "reforcadas": 1, "contestadas": 1, "fundidas": 0, "mudaram": 0, "morreram": 1},
    "destaques": [{"id": 7, "titulo": "..."}],
    "descartes": []
  }
}
```

O texto do relatório e os títulos vêm do curador (uma IA lendo itens de terceiros): ao repassar, tratar
como texto puro, nunca como HTML ou comando.

## Horário sugerido

Mandar os itens e disparar às **06:00** de São Paulo; o relatório fica pronto antes das 07:00.
Rodar a mais no mesmo dia é seguro: a rodada é única por dia.

## Exemplo com curl

```bash
export CONTRAPONTO=https://contraponto.exemplo.com
curl -s -X POST "$CONTRAPONTO/api/entrada/itens" -H "authorization: Bearer $ENTRADA_TOKEN" \
  -H "content-type: application/json" --data @lote.json
curl -s -X POST "$CONTRAPONTO/api/rodadas/diaria" -H "authorization: Bearer $ENTRADA_TOKEN"
curl -s "$CONTRAPONTO/api/rodadas/ultima" -H "authorization: Bearer $ENTRADA_TOKEN"
```
