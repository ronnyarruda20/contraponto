# Contraponto — MCP de operação

Data: 29/11/2026 · Estado: aprovado em conversa, aguardando revisão da spec escrita.

## 1. Objetivo

Um servidor MCP para o Claude operar o Contraponto: rodar salas, acompanhar a rodada diária e o acervo,
diagnosticar problemas e ajustar configuração — no app local e no de produção, com o mesmo código.

Hoje isso é feito com `curl`, cookie gerado à mão e consultas ao banco. O MCP troca isso por ferramentas
tipadas, com resposta em tamanho controlado e confirmação do dono antes de gastar crédito.

## 2. Pré-requisito e momento

A implementação começa **depois que os Planos 2, 3 e 4 estiverem na `main`**: as rotas novas mexem em
`src/web/app.ts`, `src/web/auth.ts` e `src/config.ts`, que esses planos também alteram. A pasta `mcp/` é nova
e pode começar antes se a integração atrasar; as rotas do app entram depois dela.

## 3. Arquitetura

```
Claude Code ──stdio──> mcp/servidor.ts ──HTTP + Bearer──> app Contraponto (local ou produção)
```

- O MCP **só fala com a API HTTP** do app. O laço das salas vive na memória do processo do app, e o banco
  de produção fica em rede interna; acesso direto ao banco está fora de escopo.
- O MCP lê duas variáveis de ambiente:
  - `CONTRAPONTO_URL` — padrão `http://localhost:3000`.
  - `CONTRAPONTO_TOKEN` — o token de operador. Obrigatório; sem ele o MCP sobe e toda ferramenta
    responde "defina CONTRAPONTO_TOKEN".
- Código em `mcp/` (TypeScript, rodado com `tsx`), dependências `@modelcontextprotocol/sdk` e `zod`.
  Não entra na imagem Docker (o build de produção só compila `src/` e `scripts/`).
- Uma camada fina `mcp/api.ts` faz as chamadas HTTP (recebe `fetch` injetável, para teste); `mcp/ferramentas.ts`
  declara as ferramentas e formata as respostas; `mcp/servidor.ts` só liga o transporte stdio.

## 4. Acesso: token de operador

- Variável nova no app: `OPERADOR_TOKEN`, opcional, mínimo 32 caracteres (mesma regra do `ENTRADA_TOKEN`).
  Vazia → acesso por token desligado; tudo segue como hoje.
- `Authorization: Bearer <OPERADOR_TOKEN>` vale como sessão em **todas** as rotas `/api/*`, inclusive
  `/api/entrada/*` e `/api/rodadas/*`, que hoje só aceitam o `ENTRADA_TOKEN` (que continua valendo para
  quem manda itens de fora).
- Páginas HTML continuam exigindo login por senha; o token não abre página.
- Comparação em tempo constante, reaproveitando `src/web/token.ts`.
- Cabeçalho `Authorization` não é mandado sozinho pelo navegador, então o token não abre caminho para CSRF.
- O limite de 5 erros por IP por hora do login não se aplica ao token; token errado responde 401.

## 5. Ferramentas

💰 = gasta crédito da DeepSeek; a descrição da ferramenta diz isso e o Claude Code pede confirmação.

### Salas
| Ferramenta | Faz | Rota |
|---|---|---|
| `listar_salas` | título, estado, nº de falas, gasto | `GET /api/salas` (nova) |
| `criar_sala` | título, rodadas, assuntos, membros (nome, papel, personalidade, modelo, raciocínio); sem membros usa os 3 padrão; não começa a sala | `POST /api/salas` (nova) |
| `ver_sala` | estado, motivo da pausa, membros, falas; `desde_fala` traz só as novas; texto de cada fala cortado em ~1.500 caracteres salvo `completo: true` | `GET /api/salas/:id` (nova) |
| `iniciar_sala` 💰 | começa ou retoma | `POST /api/salas/:id/iniciar` |
| `pausar_sala`, `encerrar_sala` | pausa / encerra | rotas existentes |
| `mais_uma_rodada` 💰 | +1 rodada | `POST /api/salas/:id/mais-rodada` |
| `mandar_mensagem` 💰 | fala com a sala; `@Nome` chama alguém (só gasta se a sala estiver rodando) | `POST /api/salas/:id/mensagem` |
| `pular_membro` | pula quem falhou | `POST /api/salas/:id/pular` |
| `esperar_sala` | espera até a sala sair de `rodando` ou chegarem N falas novas, no máximo 50 s; devolve o que chegou | lê `GET /api/salas/:id` a cada 2 s |

### Rodada diária e acervo
| Ferramenta | Faz | Rota |
|---|---|---|
| `enviar_itens` | lote de itens externos | `POST /api/entrada/itens` |
| `disparar_rodada_diaria` 💰 | dispara a rodada do dia (se já existe, devolve a existente) | `POST /api/rodadas/diaria` |
| `ver_ultima_rodada` | estado, fios, notas, relatório | `GET /api/rodadas/ultima` |
| `ver_acervo` | resumo do mapa de ideias (id, título, estado, ligações) | `GET /api/acervo` |
| `ver_ideia` | detalhe e histórico | `GET /api/ideias/:id` |
| `registrar_resultado` | resultado de um teste de ideia | `POST /api/ideias/:id/resultado` |

### Diagnóstico
| Ferramenta | Faz | Rota |
|---|---|---|
| `saude` | app no ar, banco respondendo, migrações aplicadas | `GET /saude` + `GET /api/diagnostico` |
| `diagnostico` | salas rodando/pausadas com motivo; falas `falhou` dos últimos 7 dias com motivo; gasto por dia e por modelo nos últimos 7 dias; chamadas DeepSeek em andamento; migrações aplicadas | `GET /api/diagnostico` (nova) |

### Configuração
| Ferramenta | Faz | Rota |
|---|---|---|
| `ver_ajustes`, `mudar_ajuste` | todos os ajustes (paralelismo, limite de eco, rodadas padrão, tamanho de assunto e os da rodada diária) | `GET /api/ajustes`, `PUT /api/ajustes` (novas) |
| `ver_precos`, `cadastrar_preco` | tabela de preço (preço de pico, tabela cheia) | `GET /api/precos`, `POST /api/precos` (novas) |

`PUT /api/ajustes` valida cada chave com a mesma regra da tela de ajustes do Plano 3 e recusa chave desconhecida.
`POST /api/precos` valida como o `scripts/preco.ts` (número finito, ≥ 0).

### Fora de escopo, de propósito
Apagar sala ou ideia; mexer em migração; ler segredo ou `.env`; qualquer coisa de servidor ou deploy;
acesso direto ao banco.

## 6. Rotas novas do app — contrato

Todas exigem sessão (cookie) ou o token de operador.

- `GET /api/salas` → `ResumoSala[]` (mesmo dado da lista da página inicial).
- `POST /api/salas` (JSON) → `201 { id }`. Mesmas validações do formulário: título, ≥ 1 assunto, ≥ 2 membros
  com nomes diferentes, modelo fora de `MODELOS` vira o primeiro, rodadas 1–50 inteiras, limite de tamanho dos assuntos.
- `GET /api/salas/:id?desde=<falaId>` → `{ sala: SalaCompleta, falas: FalaRegistro[] }` (falas com `id > desde`).
- `GET /api/diagnostico` → `{ migracoes, salas: { rodando, pausadas: [{ id, titulo, motivo }] }, falhas7d, gasto7d: [{ dia, modelo, usd }], deepseekEmUso }`.
- `GET /api/ajustes` → `Record<chave, valor>`; `PUT /api/ajustes` (JSON parcial) → ajustes atualizados.
- `GET /api/precos` → linhas da tabela; `POST /api/precos` `{ modelo, entrada, entradaCache, saida }` → `201`.

Erros: id que não é número inteiro → 404; JSON malformado ou campo inválido → 400 com `{ erro }` em português;
sala/ideia inexistente → 404. Nenhuma das rotas novas responde 500 por entrada ruim.

## 7. Registro no Claude Code

- `.mcp.json` na raiz do repositório registra `contraponto`:
  `command: npx`, `args: ["tsx", "mcp/servidor.ts"]`, `env: { CONTRAPONTO_URL: "${CONTRAPONTO_URL:-http://localhost:3000}", CONTRAPONTO_TOKEN: "${CONTRAPONTO_TOKEN}" }`.
  Nenhum segredo nem domínio no arquivo.
- Produção: o dono registra uma vez, em escopo de usuário (fora do repositório), um `contraponto-prod` com a
  URL e o token de produção. O domínio nunca vai para o repositório público.
- `.claude/settings.json` do projeto libera as ferramentas de leitura (`listar_*`, `ver_*`, `esperar_sala`,
  `saude`, `diagnostico`) e deixa as demais pedindo confirmação.

## 8. Testes

- App (Vitest, banco de teste): o token de operador abre `/api/*` (inclusive entrada e rodadas) e não abre
  página; token errado, ausente ou curto é recusado; cada rota nova cobre sucesso, 400 e 404.
- MCP (Vitest): cada ferramenta contra o `criarApp` real em memória, com DeepSeek falsa (o `fetch` do
  `mcp/api.ts` é ligado ao `app.fetch`); o servidor MCP sobe por stdio e lista as ferramentas; cortes de
  tamanho do `ver_sala` e do `ver_acervo`.
- Fumaça: processo real do app com DeepSeek falsa (mesmo desvio da fumaça do Plano 2) e o MCP real
  operando uma sala do começo ao fim.
- Prova com o dono: no Claude Code, usando o MCP registrado, criar e rodar uma sala curta.

## 9. Produção

O dono gera o `OPERADOR_TOKEN` (32+ caracteres), coloca no `.env` de produção, reinicia o app e registra o
`contraponto-prod` no seu Claude. O token nunca passa pelo chat.
