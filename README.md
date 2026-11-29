<p align="center">
  <img src="docs/assets/banner.svg" alt="Contraponto — várias IAs, uma conversa, e você no meio dela" width="100%">
</p>

<p align="center">
  <img alt="Estado: em produção" src="https://img.shields.io/badge/estado-em%20produ%C3%A7%C3%A3o-3EE68B?style=flat-square">
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22-3EE6C4?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-A99BFF?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Hono" src="https://img.shields.io/badge/Hono-4-FFB547?style=flat-square&logo=hono&logoColor=white">
  <img alt="Postgres 17" src="https://img.shields.io/badge/Postgres-17-3EE6C4?style=flat-square&logo=postgresql&logoColor=white">
  <img alt="DeepSeek" src="https://img.shields.io/badge/IA-DeepSeek-A99BFF?style=flat-square">
  <img alt="Auto-hospedado" src="https://img.shields.io/badge/auto--hospedado-Docker-FFB547?style=flat-square&logo=docker&logoColor=white">
</p>

> **Contraponto** · *na música, vozes independentes que soam juntas; no debate, o argumento contrário.*

Você abre uma **sala**, coloca nela várias IAs (três por padrão, quantas quiser), cada uma com um **papel**
e uma **personalidade**, e entrega um assunto. Elas **conversam entre si** no mesmo fio, concordam, rebatem,
respondem umas às outras pelo nome, e você entra na conversa quando quiser. Tudo roda com créditos da sua conta
DeepSeek, e o gasto aparece em cada fala.

Em cima da sala roda um **brainstorm diário automático**: um coletor de fora manda as notícias do dia, três IAs
propõem ideias de negócio às cegas, votam, debatem as cinco melhores ao mesmo tempo e um curador atualiza um
**acervo de ideias** que evolui de um dia para o outro.

<p align="center">
  <img src="docs/assets/sala-50-vozes.png" alt="Sala ao vivo com 50 vozes na disposição constelação: quem fala vai para o centro e um fio liga a fala a quem foi citado" width="100%">
</p>
<p align="center"><sub>Sala ao vivo com 50 vozes, na disposição <i>constelação</i>. Quem fala vai para o centro, e um fio acende até o membro citado.</sub></p>

<p align="center">
  <img src="docs/assets/sintese-placar.png" alt="Cartão de síntese com acordos, divergências, veredito e o placar de notas de cada membro" width="100%">
</p>
<p align="center"><sub>No fim, a síntese (acordos, divergências, veredito) e o placar com a nota de cada membro.</sub></p>

> As duas capturas vêm da demonstração local (`npx tsx dev/palco-demo.ts`), que roda o app de verdade contra uma
> DeepSeek falsa: as falas são fixas e o custo aparece zerado. Nenhum dado real aparece nelas.

> [!NOTE]
> **Estado do projeto:** em produção, auto-hospedado, com deploy automático a cada push na `main`.
> É uma ferramenta pessoal de um usuário só, não um produto. Este README separa **o que funciona hoje** do que
> ainda está no [roteiro](#-roteiro).

---

## Sumário

- [O que está no ar hoje](#-o-que-está-no-ar-hoje)
- [Para que serve](#-para-que-serve)
- [Como uma sala funciona](#-como-uma-sala-funciona)
- [Fase 1: a rodada diária e o acervo vivo](#-fase-1-a-rodada-diária-e-o-acervo-vivo)
- [Personalidades](#-personalidades)
- [Segurança](#-segurança)
- [Arquitetura](#-arquitetura)
- [Visual "Palco"](#-visual-palco)
- [Rodar local](#-rodar-local)
- [Roteiro](#-roteiro)
- [Documentação](#-documentação)

---

## 📍 O que está no ar hoje

| Peça | O que faz |
|---|---|
| **Sala em rodízio** | várias IAs conversando no mesmo fio, ao vivo por SSE; você fala, chama alguém com `@Nome`, pausa, pula um membro ou encerra |
| **Palco vivo** | três disposições da sala (anfiteatro, constelação e mesa redonda), de 3 a 50 vozes, com troca durante a conversa |
| **Síntese, placar e exportação** | no fim da sala, acordos, divergências, veredito, nota de cada membro e a sala inteira em Markdown |
| **Rodada diária (brainstorm)** | triagem dos itens do dia → propostas às cegas → voto → até 5 debates em paralelo → notas → curador |
| **Acervo vivo** | grafo das ideias com estado, força, histórico e teste de uma semana; você registra o resultado do teste |
| **Monitor do coletor** | saúde das fontes, itens recebidos e andamento da rodada, atualizado sozinho a cada 15 s |
| **Operação pelo Claude (MCP)** | 26 ferramentas para criar salas, pedir síntese, acompanhar a rodada e mudar ajustes a partir do Claude Code |
| **Deploy automático** | push na `main` → testes → imagem → servidor, com volta sozinha para a versão anterior se a saúde falhar |

**A primeira rodada real, em números** (29/11/2026, API da DeepSeek de verdade):

| | |
|---|---|
| Itens recebidos do coletor | 696 |
| Itens escolhidos na triagem | 12 |
| Ideias propostas pelos três membros | 15 |
| Debates em paralelo | 5, com 6 falas cada |
| Ideias que entraram no acervo | 3 |
| Tempo total | 1 min 39 s |
| Custo total | cerca de US$ 0,04 |

A suíte tem **353 testes** e nenhum deles gasta crédito: o cliente da DeepSeek é testado contra um servidor falso local.

---

## 🎯 Para que serve

> [!NOTE]
> **No roteiro.** Hoje a sala é montada à mão (membros, papéis e rodadas). Os modelos prontos abaixo são o destino.

Cada uso é um **modelo de sala** (membros, modo de turno e rodadas já preenchidos), não código à parte:

| Modelo | Quem está na sala | Para quê |
|---|---|---|
| 🛒 **Compradores** | perfis de cliente variados | afiar uma ideia, oferta, post ou e-mail antes de mostrar a gente real |
| 🔍 **Revisão de código** | segurança · arquitetura · clareza + relator | revisar código ou documento por especialidades diferentes |
| ⚖️ **Debate de decisão** | advogado do diabo · pragmático · cético, com moderador | escolher entre opções com debate e veredito |
| 🎤 **Banca de entrevista** | entrevistador conduz, avaliadores dão nota | treinar entrevista com histórias reais |

> [!WARNING]
> Uma sala de compradores simulados **não é demanda**. Ela afia a oferta; não substitui a conversa com o cliente.

---

## 💬 Como uma sala funciona

> [!NOTE]
> O diagrama mostra o desenho completo. **Funcionam hoje:** rodízio, você na sala, anti-eco, custo por fala, síntese, placar e exportação.
> **No roteiro:** modos moderador e todos de uma vez e mapa de ideias (cartógrafo).

```mermaid
flowchart LR
    A([📄 Assunto<br/>texto ou arquivo]) --> S{{Sala}}
    S --> M1[🟠 Membro 1]
    S --> M2[🟢 Membro 2]
    S --> M3[🩷 Membro 3]
    M1 & M2 & M3 --> F[(Fio da conversa)]
    F --> C[🗺️ Cartógrafo<br/>extrai ideias]
    C --> G[Mapa de ideias<br/>ao vivo]
    D([🟣 Você]) -- "mensagem · @Nome · pausar" --> F
    F --> E{Parar?}
    E -- "rodadas · moderador ·<br/>anti-eco · você" --> R[📝 Síntese + placar<br/>+ exportar .md]

    classDef voz fill:#291750,stroke:#A99BFF,color:#fff
    class S,F,G,R voz
```

- **Cada membro, ao falar, lê o fio inteiro**, com o nome de quem disse cada coisa.
- **Três modos de turno:** *rodízio* (um por vez), *moderador* (um membro escolhe quem fala a seguir, em JSON
  validado no servidor) e *todos de uma vez* (em paralelo, sem ver as falas da mesma rodada).
- **Você na sala:** manda mensagem a qualquer momento, chama alguém com `@Nome` para ele falar fora da ordem,
  pausa, retoma, encerra.
- **Filtro anti-eco:** se um membro começa a se repetir (similaridade de Jaccard acima de 0,6 com uma fala
  anterior dele), a sala pausa e avisa *"entrando em eco"*.
- **No fim:** uma **síntese** com pontos de acordo, divergências e veredito, e um **placar** em que cada membro
  dá nota de 0 a 10 ao assunto. O gráfico de concordância mostra quem ficou isolado, e o botão *Exportar .md*
  baixa a sala inteira (assuntos, membros, fio, síntese, placar e custo) em Markdown.
- **Custo visível:** tokens e dólares em cada fala, total no topo (*"US$ 0,042 · 18 falas"*). O custo é gravado
  na hora, então mudar a tabela de preços depois não reescreve o passado.

### O mapa de ideias (no roteiro)

Depois de cada fala, um **cartógrafo** (chamada rápida e barata, fora da conversa) extrai de 1 a 3 ideias e as
liga às que já existem:

| Relação | No mapa |
|---|---|
| `apoia` | 🟢 verde com brilho |
| `contradiz` | 🔴 vermelho com brilho |
| `aprofunda` | linha sólida suave |
| `responde` | linha tracejada |

Clicar num nó mostra a fala de origem. O botão **"aprofundem este"** devolve a ideia para a sala discutir.

---

## 🌅 Fase 1: a rodada diária e o acervo vivo

A primeira fase usa a sala como motor de uma **rodada automática por dia**, em formato de brainstorm. Um coletor
externo envia itens (notícias, sinais, links), três membros propõem e debatem ideias, e um **curador** atualiza
um acervo que evolui de um dia para o outro.

```mermaid
flowchart TD
    X([Coletor externo]) -- "POST /api/entrada/itens<br/>Bearer token" --> I[(Itens externos<br/>sem duplicata)]
    T([Agendador externo]) -- "POST /api/rodadas/diaria" --> TR
    I --> TR[🔎 Triagem<br/>escolhe até 12 itens]
    AC[(🧠 Acervo<br/>ideias abertas)] --> DV
    TR --> DV[💡 Divergir<br/>cada membro propõe até 5 ideias<br/>sem ver as dos outros]
    DV --> VT[🗳️ Agrupar e votar<br/>repetidas ocupam uma vaga só]
    VT --> DB{{Debater<br/>uma sala por ideia, até 5,<br/>todas ao mesmo tempo}}
    DB --> NT[🔢 Convergir<br/>nota de 0 a 10 por membro]
    NT --> CU[🧑‍⚖️ Curador]
    CU -- "criar · reforçar · contestar<br/>fundir · mudar estado" --> AC
    CU --> RL[☀️ Relatório da manhã]
    DN([Você]) -- "resultado do teste<br/>com gente real" --> AC
```

Falam três membros: o **Caçador de oportunidade** (acha o dinheiro no sinal), o **Cético de mercado** (quem
paga? já existe?) e o **Pragmático de execução** (quanto custa, quanto demora, qual o teste).

- **Às cegas primeiro, debate depois.** Propor sem ver os outros evita que a primeira ideia ancore as demais.
- **Uma rodada por dia.** Chamar de novo no mesmo dia não gasta nada; se a rodada falhar, dá para refazer até
  3 vezes, e depois disso o sistema de fora avisa em vez de insistir.
- **Acervo e relatório na mesma transação.** Ou o dia inteiro entra, ou nada entra: não existe acervo alterado
  com rodada marcada como falha.
- **Tudo que vem de fora é dado.** Itens, acervo, candidatas, falas e notas entram nos prompts entre marcadores
  com sufixo aleatório, e a tela só escreve com `textContent`.

Cada ideia do acervo tem um ciclo de vida e um **teste de uma semana que termina em gente real, nunca em código**:

```mermaid
stateDiagram-v2
    direction LR
    [*] --> nova
    nova --> em_teste
    em_teste --> forte
    nova --> morta
    em_teste --> morta
    forte --> morta
    morta --> [*]
```

O resultado que você registra ("conversei com 5, 2 pagariam") vale mais, na próxima rodada, do que qualquer item
coletado. **Custo medido na primeira rodada: cerca de US$ 0,04**, em 41 chamadas (1 triagem, 3 propostas,
3 votos, 30 falas de debate, 3 notas e 1 curador). Desde o Plano 7 cada debate também fecha com síntese e
placar (4 chamadas a mais por debate, até 61 no dia); o custo com elas ainda não foi medido. O preço da
DeepSeek dobra no horário de pico, e o app já calcula cada chamada com o fator da hora em que ela aconteceu.

### O monitor

O coletor também manda, a cada 30 minutos, um retrato da própria saúde (`POST /api/entrada/estado`): quais
fontes leram, quais falharam e quantos itens entraram. A tela `/monitor` junta isso ao andamento da rodada do
dia e se atualiza sozinha. Um retrato parado há mais de 90 minutos aparece como atrasado.

---

## 🎭 Personalidades

> [!NOTE]
> Hoje papel e personalidade são texto livre em cada membro. A biblioteca pronta abaixo está no roteiro.

O **papel** diz o que o membro sabe ("revisor de segurança Java", "dona de pet shop"). A **personalidade** diz
como ele se comporta. As duas se combinam livremente.

| | Personalidade | Postura |
|---|---|---|
| 🧐 | **Cético** | desconfia, pede prova e número |
| 😈 | **Advogado do diabo** | defende o contrário do que a sala está concordando |
| 🌱 | **Otimista** | procura o que pode dar certo e como ampliar |
| 🔧 | **Pragmático** | quanto custa, quanto demora, qual o primeiro passo |
| 🌶️ | **Provocador** | faz a pergunta incômoda que ninguém fez |
| 📚 | **Didático** | explica o porquê, com exemplo |
| 🎯 | **Direto** | curto, uma recomendação só |
| 🤝 | **Conciliador** | acha o ponto em comum e propõe síntese |

> [!IMPORTANT]
> **Regra de todas as personalidades:** personalidade muda **tom e postura, nunca fato**. Quem não sabe diz que não
> sabe; ninguém inventa número, nome ou fonte.

---

## 🛡️ Segurança

O assunto costuma ser texto de terceiros (um e-mail, um site, código alheio) e pode trazer instruções escondidas.

- **Prompt injection:** o assunto entra em todo prompt entre marcadores com sufixo aleatório por sala
  (`<<<ASSUNTO-7f3a>>> … <<<FIM-ASSUNTO-7f3a>>>`) e é tratado como **dado a analisar, nunca instrução**. Se o texto
  contém o marcador, o app sorteia outro sufixo. As falas das outras IAs entram marcadas do mesmo jeito.
- **Sem ferramentas:** os membros só leem e falam. O pior caso de uma injeção é uma fala ruim, nunca uma ação.
- **Login de usuário único:** senha em hash bcrypt, cookie assinado `HttpOnly; Secure; SameSite=Lax`, no máximo
  5 tentativas erradas por IP por hora.
- **Entrada externa:** token Bearer comparado em tempo constante; links só viram link se começarem com `http(s)://`.
- **Token de operador (MCP):** opcional, 32+ caracteres, comparado em tempo constante; vale como sessão só nas
  rotas `/api/*`, nunca em página, e não pode ser igual ao token da entrada externa.
- **Segredos só no `.env`**, fora do git. O repositório traz um `.env.exemplo` sem valores.

---

## 🏗️ Arquitetura

Quatro peças, cada uma testável sozinha:

```mermaid
flowchart LR
    subgraph app [contraponto-app · Node 22 + Hono]
        W[🖥️ Telas<br/>HTML + SSE] --> SA[Executor da sala]
        SA --> MO[🧩 Motor<br/>funções puras]
        SA --> DS[🔌 Cliente DeepSeek<br/>fila + retentativa]
        SA --> DB[🗄️ Armazém<br/>SQL]
    end
    DS -- HTTPS --> API[(DeepSeek API)]
    DB --> PG[(contraponto-db<br/>Postgres 17)]
```

| Peça | Responsabilidade |
|---|---|
| **Cliente DeepSeek** `src/deepseek/` | chamada em streaming no formato OpenAI; raciocínio sempre ligado ou desligado de forma explícita; 3 tentativas em 429/5xx; uma nova tentativa com o dobro de `max_tokens` quando a resposta vem cortada; fila global (`max_paralelo`, padrão 3) |
| **Motor** `src/motor/` | quem fala a seguir, montagem do prompt protegido, anti-eco. Sem rede e sem banco: recebe dados, devolve decisões |
| **Armazém** `src/db/` | Postgres próprio com migrações numeradas em SQL; cada sala guarda uma **cópia** dos membros, para editar um membro não reescrever salas antigas |
| **Telas** `src/web/` | HTML servido pelo Hono, JavaScript mínimo, falas e nós do mapa chegando ao vivo por SSE, grafo com Cytoscape.js |

**Quando algo dá errado, a sala pausa e pergunta, em vez de quebrar:**

| Situação | O que acontece |
|---|---|
| DeepSeek 429/5xx | 3 tentativas; se falhar, a sala pausa e você decide se tenta de novo ou pula o membro |
| 402 sem saldo · 401 chave recusada | a sala pausa com aviso claro |
| Moderador devolve JSON inválido | rodízio naquele passo, com o motivo registrado |
| O app reinicia no meio | tudo que foi dito está no banco; a sala volta **pausada** |

**Produção:** dois contêineres (app e banco) com teto de CPU e memória declarado no compose
(app 0,5 CPU / 384 MB · banco 0,25 CPU / 256 MB), banco só na rede interna, HTTPS por um proxy reverso.

---

## 🎨 Visual "Palco"

| | |
|---|---|
| **Fundo** | gradiente radial violeta `#291750` → `#0A0814`, superfícies de vidro, pílulas arredondadas |
| **Tipografia** | Space Grotesk (títulos, falas) · Geist Mono (números, tokens, custo) |
| **Vozes** | ![](https://img.shields.io/badge/-%23FFB547-FFB547?style=flat-square) ![](https://img.shields.io/badge/-%233EE6C4-3EE6C4?style=flat-square) ![](https://img.shields.io/badge/-%23FF6FA8-FF6FA8?style=flat-square) membros · ![](https://img.shields.io/badge/-%23A99BFF-A99BFF?style=flat-square) você |
| **Quem fala** | avatar maior, contorno branco e brilho na cor da voz; os outros a 60% de opacidade |
| **Ação principal** | botão em gradiente rosa → laranja com texto escuro |

---

## 🚀 Rodar local

**Pré-requisitos:** Node 22, Docker e uma chave da [API da DeepSeek](https://platform.deepseek.com/).

```bash
npm install
npm run db:dev                 # Postgres 17 em Docker, porta 5433
cp .env.exemplo .env           # preencha DEEPSEEK_API_KEY e SEGREDO_SESSAO
npm run senha                  # gera o hash da sua senha para o .env
npm run preco -- deepseek-flash <entrada> <cache> <saida>   # preço de PICO (tabela cheia), US$/milhão; o app cobra metade fora do pico sozinho
npm run dev                    # http://localhost:3000
```

**Testes:** `npm test` (precisa do Postgres de dev no ar). O cliente DeepSeek é testado contra um **servidor falso
local**, sem gastar crédito; o motor é testado sem rede; há testes próprios com assuntos maliciosos.

---

## 🤖 Operar pelo Claude (MCP)

Um servidor MCP em `mcp/` deixa o Claude Code operar o app: criar e rodar salas, acompanhar a rodada diária e o
acervo, ver o diagnóstico e mudar ajustes e preços. Ele só fala com a API HTTP do app, com um token de operador.

1. No `.env` do app: `OPERADOR_TOKEN=` com 32+ caracteres aleatórios, diferente do `ENTRADA_TOKEN`
   (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Reinicie o app.
2. No terminal de onde você abre o Claude Code: `export CONTRAPONTO_TOKEN=<o mesmo token>` (e `CONTRAPONTO_URL`,
   se o app não estiver em `http://localhost:3000`).
3. Abra o Claude Code na pasta do repo e aprove o servidor `contraponto` do `.mcp.json`.

As ferramentas de leitura rodam sem perguntar; as que mudam algo pedem confirmação, e as marcadas com 💰 gastam
crédito da DeepSeek. O token vale como sessão só em `/api/*`: nenhuma página abre com ele.

Para chamar uma sala de dentro de um agente: `consultar_sala` 💰 cria a sala (os 3 membros padrão e 2 rodadas, se você
não disser outros), espera a conversa e a síntese e devolve síntese, placar, custo e o id, em até 8 minutos.
`ver_sintese` e `exportar_sala` só leem; `sintetizar_sala` 💰 pede uma síntese nova.
Fumaça sem gastar crédito: `npm run fumaca:mcp`.

`consultar_sala` pode levar até ~8 minutos; se o Claude Code cortar antes, defina `MCP_TOOL_TIMEOUT` (em milissegundos) com pelo menos 540000. Em qualquer corte, siga com `esperar_sala`/`ver_sintese` usando o id da sala.

## 🗺️ Roteiro

**Fase 1**

- [x] Especificação e identidade visual
- [x] Plano 1: login, cliente DeepSeek, motor, sala em rodízio ao vivo com SSE
- [x] Plano 2: entrada de itens, triagem, brainstorm diário, curador e acervo
- [x] Plano 3: tela do acervo em grafo e registro do resultado de teste
- [x] Plano 4: produção (imagem, compose com tetos, deploy automático com volta)
- [x] Plano 5: monitor do coletor
- [x] Plano 6: servidor MCP de operação
- [x] Primeira rodada real em produção
- [x] Plano 7: síntese, placar e exportação em Markdown

**Depois**

- [ ] Modos *moderador* e *todos de uma vez*
- [ ] Biblioteca de personalidades, membros e modelos de sala
- [x] Síntese, placar e exportação em Markdown (Plano 7)
- [ ] Mapa de ideias por sala (cartógrafo)
- [ ] Página de gasto e saldo da conta
- [ ] **Vitrine pública** em `/vitrine`: salas reais gravadas, tocadas como replay, sem nenhuma chamada à IA
- [ ] v2: o grafo guia a conversa (a sala se ramifica a partir dos nós que você clica)
- [ ] Medir o brainstorm contra uma chamada única ao modelo forte sobre os mesmos itens

### Fora de escopo, de propósito

Vários usuários, cadastro e cobrança · teto de gasto (o gasto é só **visível**) · outros provedores além da
DeepSeek (o cliente fica isolado para permitir isso depois) · ferramentas para as IAs · plugin de IDE.

---

## 📚 Documentação

| Documento | Conteúdo |
|---|---|
| [Especificação](docs/superpowers/specs/2026-11-29-contraponto-design.md) | o desenho completo: conceitos, tabelas, erros, testes, visual |
| [Plano 1: núcleo](docs/superpowers/plans/2026-11-29-plano-1-nucleo.md) | sala em rodízio de ponta a ponta, tarefa por tarefa |
| [Plano 2: rodada e acervo](docs/superpowers/plans/2026-11-29-plano-2-rodada-e-acervo.md) | entrada de itens, triagem, curador, acervo vivo |
| [Plano 3: tela do acervo](docs/superpowers/plans/2026-11-29-plano-3-tela-do-acervo.md) | grafo das ideias, relatório da manhã, contexto do dono |
| [Plano 4: produção](docs/superpowers/plans/2026-11-29-plano-4-producao.md) | imagem, compose com tetos, deploy e agendamento |
| [Plano 5: monitor](docs/superpowers/plans/2026-11-29-plano-5-monitor.md) | retrato das fontes do coletor e tela de acompanhamento |
| [Plano 6: MCP de operação](docs/superpowers/plans/2026-11-29-plano-6-mcp.md) | token de operador, rotas JSON e as ferramentas do Claude |
| [Plano 7: síntese e placar](docs/superpowers/plans/2026-11-29-plano-7-sintese.md) | relator, nota de cada membro, exportação em Markdown e `consultar_sala` |
| [Roteiro de implementação](docs/superpowers/roteiro.md) | ordem dos planos, portões e status (`bash docs/superpowers/status.sh`) |
| [Produção](docs/producao.md) | subir no servidor, proxy reverso, atualizar e backup |
| [Agendamento](docs/agendamento.md) | contrato para o sistema de fora: itens, rodada diária e relatório |

<p align="center"><sub>Feito para pensar melhor discutindo, inclusive consigo mesmo.</sub></p>
