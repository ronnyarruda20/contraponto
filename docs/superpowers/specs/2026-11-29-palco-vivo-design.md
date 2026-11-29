# Palco vivo — desenho

**Data:** 29/11/2026 · **Estado:** aguardando revisão do Ronny · **Branch:** `palco-vivo`

Redesenho da página da sala (`/salas/:id`). Não muda o motor, o banco nem a API: é só o que o navegador
mostra a partir dos eventos que a sala já emite.

Referência visual no Figma, arquivo "Contraponto — direções visuais":
prancha **Palco vivo · seis movimentos** (`16:2`) e prancha **Sala cheia · de 3 a 50 vozes** (`19:2`).

## 1. O que o Ronny pediu

1. A sala precisa parecer viva: as IAs conversando como se tivessem vida própria.
2. A tela fica **sempre aberta**, para ver as IAs trabalhando em tempo real.
3. Tem de caber **até 50 vozes**, todas visíveis, com destaque para quem está falando.
4. Três disposições de palco, com **troca de modelo**.

## 2. O que existe hoje

- `src/web/paginas.ts` (`paginaSala`) monta a página: `#estado`, título, `#palco` com uma `.voz` por membro,
  `#atual` (fala atual), `#historico`, `#acoes`, `#compositor`, e os membros em `script#membros`
  (`id`, `nome`, `papel`, `cor`).
- `public/sala.js` (99 linhas) abre o SSE `/api/salas/:id/eventos` e trata três eventos: `fala`, `estado`,
  `pensando`.
- Ao conectar, o servidor manda todas as falas antigas, depois um `estado`, e só então os eventos ao vivo.
- Dentro de uma sala, um membro pensa e fala por vez (`src/sala/executor.ts`).
- A cor da voz vem de `corDaVoz(ordem)`: seis cores em ciclo. O `papel` é texto livre e pode passar de
  100 caracteres (os da rodada diária são uma frase).
- Não há teto de membros em `validarSala.ts`.
- O palco é um flex com avatares de 96 px. Não tem regra para sala grande.

## 3. Desenho

### 3.1 Motor de palco e disposições

O palco deixa de ser um flex e vira uma área de tamanho fixo, com os orbes posicionados por `transform`.

- **Motor** (`public/palco/motor.js`): cria um orbe por membro, guarda o estado de cada um e aplica a
  posição e a classe de estado. Não sabe nada de geometria.
- **Disposição** (`public/palco/disposicoes.js`): função pura. Recebe o número de vozes e a caixa do palco,
  devolve a posição e o diâmetro de cada assento e onde fica o falante.

```js
// disposicao(n, largura, altura) →
// { assentos: [{ x, y, d }], falante: { x, y, d } | null, guias: [caminho SVG] }
// falante === null significa "cresce no próprio assento".
```

As três disposições:

| Disposição | Assentos | Falante |
|---|---|---|
| **Anfiteatro** (padrão) | fileiras em meia-lua: 1 fileira até 8 vozes, 2 até 20, 3 acima disso, na proporção 12 : 17 : 21 | desce ao centro do palco; o assento fica marcado com um anel tracejado |
| **Constelação** | um agrupamento por papel igual; sem papéis repetidos, espalha por igual | cresce no próprio lugar, com holofote |
| **Mesa redonda** | elipse única em volta do cartão da fala | cresce no próprio lugar, com um raio até o cartão |

O diâmetro do orbe sai do número de vozes e da caixa, com piso de 28 px. A fileira da frente do
anfiteatro é maior que a do fundo.

A Constelação da primeira versão agrupa por texto de papel, que é o que o sistema conhece. Agrupar por
afinidade real (quem concorda com quem) fica para quando o mapa de ideias fornecer esse dado.

### 3.2 Troca de modelo

Três botões pequenos no canto do palco. A escolha fica em `localStorage`, vale para todas as salas daquele
navegador e o padrão é Anfiteatro. Trocar anima os orbes da posição antiga para a nova em 600 ms.

Não há coluna nova no banco nem campo no formulário de sala.

### 3.3 Estados do orbe

| Estado | Quando | Visual |
|---|---|---|
| repouso | padrão | opacidade baixa, respira em 4 s |
| recém-falou | falou nas últimas falas | opacidade `max(0,34 ; 1 − 0,1 × k)`, onde `k` é quantas falas vieram depois |
| pensando | evento `pensando` | arco girando, 1,2 s por volta |
| falando | fala ao vivo sendo revelada | contorno branco, brilho na cor, anéis a cada 900 ms |
| ouvindo | os demais, enquanto alguém fala | ponto de luz interno desloca na direção do falante |
| citado | nome apareceu na fala atual | anel na cor do citado, pulso único |

O orbe é abstrato: gradiente na cor da voz, inicial do nome e um ponto de luz interno. Sem olhos nem
silhueta, que não se leem a 28 px.

O nome e o papel só aparecem sob o orbe do falante. O papel é cortado em uma linha, com o texto inteiro
no `title`. Nos assentos, o nome aparece ao passar o mouse.

### 3.4 Os seis movimentos

1. **Fala que nasce.** O texto de `#atual` entra palavra por palavra, cerca de 35 ms por palavra, com a
   palavra que chega e o cursor na cor da voz. Tokens e custo aparecem quando a revelação termina.
   Vale só para fala ao vivo: as falas que chegam antes do primeiro evento `estado` são histórico e entram
   inteiras.
2. **Avatares com corpo.** Os estados da seção 3.3.
3. **Fios entre as vozes.** Quando a fala cita outro membro pelo nome, um fio de luz vai do falante ao
   citado em 600 ms e apaga em 8 s. O nome citado acende no texto. A detecção é no navegador: nome inteiro,
   sem diferenciar maiúsculas, nomes mais longos primeiro, ignorando o próprio autor.
4. **Palco que reage.** O fundo puxa a cor de quem fala em 900 ms, e a cor anterior some em 3 s.
5. **Partitura viva.** Faixa única sob o histórico: um trecho por fala, na cor de quem falou, com largura
   proporcional ao tamanho da fala. O trecho ao vivo ondula. Clicar num trecho leva à fala no histórico.
6. **Histórico em movimento.** A fala que termina encolhe e desce até o seu lugar no histórico em 450 ms,
   e as vizinhas deslizam em 250 ms.

### 3.5 Repouso

Sem ninguém falando (sala rascunho, pausada ou encerrada), os orbes respiram, a partitura da conversa
fica desenhada inteira e a última fala continua em `#atual`. Nada pisca nem se move além da respiração.

### 3.6 Tela sempre aberta

- Animação só em `transform` e `opacity`. Os fios e as guias ficam num único SVG por cima do palco.
- Tudo pausa quando a aba está escondida (`visibilitychange`) e retoma sem repassar o que perdeu: ao
  voltar, a fala atual aparece inteira.
- `prefers-reduced-motion`: sem revelação palavra a palavra, sem fios viajando, sem respiração. As trocas
  são secas e o destaque do falante continua.
- Se a conexão SSE cair, o `EventSource` reconecta sozinho. Como o servidor reenvia todas as falas, o
  cliente já ignora as repetidas pelo `id`.

## 4. Arquivos

| Arquivo | Mudança |
|---|---|
| `public/palco/disposicoes.js` | novo: as três funções de disposição |
| `public/palco/motor.js` | novo: orbes, estados, aplicação das posições |
| `public/palco/efeitos.js` | novo: revelação da fala, fios, partitura, citação |
| `public/palco/palco-vivo.css` | novo: todo o estilo do palco novo |
| `public/sala.js` | passa a ser módulo e delega o palco ao motor; mantém ações, compositor e SSE |
| `public/palco.css` | sai o bloco `.palco` e `.voz`; o resto fica como está |
| `src/web/paginas.ts` | `paginaSala`: `#palco` vira contêiner vazio com SVG, entram os botões de modelo e a faixa da partitura |
| `src/web/app.ts` | uma rota estática para `/palco/*` |

Ficam como estão: `data-sala`, `#estado`, `#atual`, `#historico`, `#acoes`, `#compositor`,
`script#membros` e os três eventos SSE.

### Convivência com o Plano 7

O Plano 7 (síntese, placar e exportação) acrescenta à mesma página um cartão de síntese e um placar, como
blocos próprios, com estilos `.sintese-*` e `.placar-*` no fim do `palco.css` e uma função própria em
`sala.js` para o evento `sintese`. O palco novo não toca nessas classes nem nesse evento. Os dois blocos
ficam depois do `#historico`. O Plano 7 entra primeiro na main e o `palco-vivo` faz rebase em cima dele.

## 5. Testes

- **Disposições** (vitest, funções puras): para n em 1, 2, 3, 5, 8, 9, 20, 21 e 50, e para caixas larga e
  estreita, nenhum par de orbes se sobrepõe, todos ficam dentro da caixa e o diâmetro respeita o piso.
- **Citação**: nome no meio da frase, com pontuação colada, nome que é prefixo de outro, o próprio autor,
  nenhum nome.
- **Calor de quem falou**: a fórmula da seção 3.3 nos extremos.
- **Página**: `paginaSala` continua emitindo os ids da seção 4 e não emite mais `.voz`.
- **No navegador**, com a DeepSeek falsa: salas de 3, 5 e 50 membros, nas três disposições, com
  `prefers-reduced-motion` ligado e desligado, e com a aba escondida por um turno inteiro.

## 6. Fora desta entrega

- Pular sozinha para a sala que estiver rodando quando a atual acaba. Depende de a página saber quais
  salas estão ativas, o que hoje ela não sabe.
- Constelação por afinidade real.
- Gravar a disposição por sala no banco.
- Vitrine pública (`/vitrine`) com o mesmo motor.
- Som.

## 7. Decisões tomadas por padrão, a confirmar na revisão

O Ronny liberou seguir sem ter respondido a estas três. Entraram as minhas recomendações:

1. **A troca de modelo mora na tela**, lembrada pelo navegador, e não na sala (seção 3.2).
2. **Orbe abstrato** com ponto de luz, sem olhos nem silhueta (seção 3.3).
3. **No repouso a tela fica na mesma sala.** O pulo automático para a sala em andamento ficou fora desta
   entrega (seção 6).

## 8. Ajustes feitos na implementação

Conferindo no navegador com a DeepSeek falsa, quatro pontos mudaram em relação ao texto acima:

1. **Quem falou fica no palco enquanto o próximo pensa.** O servidor avisa o `pensando` do próximo membro
   logo depois de cada fala; se o falante voltasse ao assento nesse instante, o destaque duraria
   milissegundos. Ele só sai quando chega a fala seguinte ou a sala para.
2. **A fala continua no cartão enquanto o próximo pensa.** Antes o cartão era trocado por "Fulano ·
   pensando" e a fala sumia até a seguinte chegar. Agora entra só uma linha no rodapé do cartão.
3. **Piso de 28 px vale em tela larga.** Em caixa pequena (celular com 50 vozes) os orbes ficam em torno
   de 15 a 20 px: a regra de não sobrepor ganha do piso.
4. **Mesa redonda distribui por comprimento de arco**, não por ângulo: com ângulos iguais, as pontas da
   elipse ficavam amontoadas.

Entraram dois arquivos fora da lista da seção 4: `public/palco/texto.js` (citação, calor e peso da fala,
separados para poderem ser testados) e `dev/palco-demo.ts` (sobe o app com a DeepSeek falsa e salas de 3,
5 e 50 vozes; uso: `npx tsx dev/palco-demo.ts`).
