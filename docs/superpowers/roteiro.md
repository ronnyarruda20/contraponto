# Roteiro de implementação — fase 1

Quatro planos, um depois do outro. Cada plano entrega software funcionando e só começa quando o anterior
passou no portão.

## Ver o status

```bash
bash docs/superpowers/status.sh
```

Uma task conta como pronta quando o commit que ela manda fazer (`git commit -m "..."` no último passo)
existe em qualquer branch. As tasks manuais, sem commit, contam os checkboxes do plano: quem fizer uma
delas marca `- [x]` nos passos. O script também diz qual é a **próxima** task.

## Ordem e portões

| # | Plano | Branch | Portão para seguir |
|---|---|---|---|
| 1 | [Núcleo: sala em rodízio](plans/2026-11-29-plano-1-nucleo.md) | `plano-1-nucleo` | `npx vitest run` verde · `npm run build` sem erro · **prova real** (Task 9, Step 6) feita pelo dono, com o custo conferido contra o saldo |
| 2 | [Rodada diária e acervo](plans/2026-11-29-plano-2-rodada-e-acervo.md) | `plano-2-rodada` | suíte verde · uma rodada real `pronta` local (Task 9) e ideias com teste em gente real |
| 3 | [Tela do acervo](plans/2026-11-29-plano-3-tela-do-acervo.md) | `plano-3-acervo` | suíte verde · conferência no navegador (Task 3, Step 10) · prova com dados reais (Task 5) |
| 4 | [Produção](plans/2026-11-29-plano-4-producao.md) | `plano-4-producao` | `/saude` pela internet · primeira rodada real em produção · agendamento rodando sozinho um dia |

Cada branch volta para a `main` (merge) antes de o plano seguinte começar.

## O que só o dono faz

Estes passos usam crédito, segredo ou acesso que fica fora do repo. A execução para neles e espera.

| Onde | O quê |
|---|---|
| Plano 1, Task 9, Step 6 | chave da DeepSeek no `.env`, preços, prova real com 3 membros e 2 rodadas |
| Plano 2, Task 9 | `ENTRADA_TOKEN`, contexto do dono, um lote real do coletor, primeira rodada |
| Plano 3, Task 5 | conferir relatório, acervo e um resultado de teste com dados reais |
| Plano 4, Task 5 | servidor, DNS, `.env` de produção, proxy, backup |
| Plano 4, Task 6 | workflow agendado no sistema de fora, entrega do relatório |

Números e detalhes da instância (custos medidos, servidor, domínio, ids) vão para `docs/00-estado.md`,
que nunca entra no git.

## Regras durante a execução

- Uma task por vez, na ordem do plano; um subagente por task, com revisão entre elas.
- Uma sessão por vez executando: duas sessões na mesma pasta disputam o mesmo branch.
- O passo de commit de cada task usa **exatamente** a mensagem do plano, porque o status depende dela.
- Se a execução desviar do plano (nome de função, arquivo, mensagem), corrigir o plano no mesmo commit,
  para os planos seguintes continuarem batendo.
