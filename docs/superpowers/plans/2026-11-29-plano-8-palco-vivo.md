# Plano 8 — Palco vivo

> **Para quem executa:** execução inline na sessão que escreveu o plano (superpowers:executing-plans), tarefa
> por tarefa, com commit ao fim de cada uma. Os passos usam caixas (`- [ ]`).

**Objetivo:** trocar o palco da página da sala por um palco animado que cabe de 2 a 50 vozes, com três
disposições trocáveis e seis movimentos, sem tocar no motor, no banco nem na API.

**Arquitetura:** o servidor passa a emitir um `#palco` vazio; o navegador cria um orbe por membro e os
posiciona por `transform`. A geometria mora em funções puras (`disposicoes.js`), o estado dos orbes num
motor (`motor.js`) e os movimentos ligados ao texto em `efeitos.js`. `sala.js` vira módulo ES e orquestra.

**Pilha:** JS de navegador sem build (módulos ES servidos por `serveStatic`), CSS puro, Web Animations API,
SVG para fios e guias; vitest para as funções puras e para a marcação.

**Spec:** `docs/superpowers/specs/2026-11-29-palco-vivo-design.md`.

## Regras gerais

- Sem dependência nova, sem migração, sem mudança em `src/sala/`, `src/rodada/`, `src/db/`.
- Ficam como estão: `data-sala`, `#estado`, `#atual`, `#historico`, `#acoes`, `#compositor`,
  `script#membros`, os eventos SSE e tudo do Plano 7 (`cartaoSintese`, `.sintese-*`, `.placar-*`, o bloco
  do fim de `sala.js`).
- Animação só em `transform` e `opacity`. Nada de `innerHTML` com texto de fala: sempre `textContent`.
- `prefers-reduced-motion` e aba escondida: a fala entra inteira, sem fios viajando, sem respiração.
- Piso do orbe: 28 px sempre que a caixa comporta; em caixa pequena demais, vale não sobrepor.
- Sem push na main. Ao fim: suíte verde, `npm run build` limpo e relatório para a contraponto-38.

## Arquivos

| Arquivo | Papel |
|---|---|
| `public/palco/disposicoes.js` | novo · `anfiteatro`, `constelacao`, `mesa`, `DISPOSICOES`, `PISO` |
| `public/palco/texto.js` | novo · `citados`, `calor`, `pesoDaFala`, `palavras` |
| `public/palco/motor.js` | novo · `criarPalco` |
| `public/palco/efeitos.js` | novo · `revelar`, `criarPartitura`, `criarFundo`, `voarParaHistorico` |
| `public/palco/palco-vivo.css` | novo · todo o estilo do palco |
| `public/sala.js` | vira módulo; `destacar` sai, entra o motor |
| `public/palco.css` | sai o bloco `.palco` / `.voz` |
| `src/web/paginas.ts` | `paginaSala`: `#cena`, `#palco` vazio com SVG, `#modelos`, `#partitura` |
| `src/web/app.ts` | rota estática `/palco/*` |
| `test/palco.test.ts` | novo · disposições e texto |
| `test/paginaSala.test.ts` | novo · marcação da página |

---

### Tarefa 1 — Disposições (funções puras)

**Arquivos:** criar `public/palco/disposicoes.js`, `test/palco.test.ts`.

**Produz:**

```js
export const PISO = 28;
// Todas: (n, largura, altura, opcoes?) → { assentos: [{x, y, d}], falante: {x, y, d} | null, guias: [string] }
// x,y = centro do orbe em px dentro da caixa; d = diâmetro; guias = atributos "d" de <path>.
export function anfiteatro(n, largura, altura) {}
export function constelacao(n, largura, altura, { grupos } = {}) {} // grupos: índice do grupo por assento
export function mesa(n, largura, altura) {}
export const DISPOSICOES = { anfiteatro, constelacao, mesa };
```

Regras de geometria:

- **Anfiteatro.** Fileiras: `n ≤ 8` → `[n]`; `n ≤ 20` → proporção 12 : 17; acima → 12 : 17 : 21 (a última
  fileira leva o resto). Cada fileira é um arco de elipse de 15° a 165° (uma fileira só: abertura de
  `min(130°, 26° × (n − 1))` centrada em 90°). `rxMax = min(largura/2 − 24, 560)`; raios horizontais
  `rxMax × (0,64 · 0,82 · 1)` e verticais `altura × (0,40 · 0,55 · 0,70)`, centro em `0,80 × altura`
  (duas fileiras: `(0,72 · 1)`, `(0,42 · 0,62)`, centro em `0,78`; uma: `rx = min(largura/2 − 60, 340)`,
  `ry = 0,36 × altura`, centro em `0,5`). O falante fica no eixo, abaixo da primeira fileira, com
  diâmetro `min(132, 0,85 × 2 × folga)`, sem sair da caixa.
- **Constelação.** Grupos com menos de 2 membros viram um grupo "avulsos"; se sobrar um grupo só com mais
  de 12 vozes, ele é repartido em `ceil(largura/altura)` pedaços pela ordem. Cada grupo é uma espiral de
  girassol (`r = c√(i + 0,5)`, ângulo `i × 137,5°`), os centros em linha com um desvio vertical alternado.
  `falante = null`.
- **Mesa.** Elipse única com margem de 30 px, primeiro assento no topo. `falante = null`.
- **Diâmetro.** Por fileira ou grupo: `0,72 ×` a menor distância ao vizinho mais próximo, com teto de 88
  (uma fileira), 52 (demais). Se der menos que o piso: `min(PISO, 0,95 × distância)`.

- [ ] **Passo 1: teste que falha**

```ts
import { describe, expect, it } from 'vitest';
import { DISPOSICOES, PISO } from '../public/palco/disposicoes.js';

const TAMANHOS = [2, 3, 5, 8, 9, 20, 21, 50];
const CAIXAS = { larga: [1100, 440], estreita: [360, 300] } as const;

describe.each(Object.entries(DISPOSICOES))('disposição %s', (_nome, disposicao) => {
  for (const n of TAMANHOS) for (const [caixa, [l, a]] of Object.entries(CAIXAS)) {
    it(`${n} vozes, caixa ${caixa}: um assento por voz, sem sobrepor, dentro da caixa`, () => {
      const r = disposicao(n, l, a, { grupos: Array.from({ length: n }, (_, i) => i % 3) });
      expect(r.assentos).toHaveLength(n);
      const todos = r.falante ? [...r.assentos, r.falante] : r.assentos;
      for (const o of todos) {
        expect(o.x - o.d / 2).toBeGreaterThanOrEqual(0);
        expect(o.x + o.d / 2).toBeLessThanOrEqual(l);
        expect(o.y - o.d / 2).toBeGreaterThanOrEqual(0);
        expect(o.y + o.d / 2).toBeLessThanOrEqual(a);
      }
      for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) {
        const dist = Math.hypot(todos[i].x - todos[j].x, todos[i].y - todos[j].y);
        expect(dist).toBeGreaterThanOrEqual((todos[i].d + todos[j].d) / 2);
      }
      if (caixa === 'larga') for (const o of r.assentos) expect(o.d).toBeGreaterThanOrEqual(PISO);
    });
  }
});

it('anfiteatro: uma fileira até 8, duas até 20, três acima; falante só nele', () => {
  const ys = (n: number) => new Set(DISPOSICOES.anfiteatro(n, 1100, 440).guias).size;
  expect([ys(8), ys(20), ys(50)]).toEqual([1, 2, 3]);
  expect(DISPOSICOES.anfiteatro(5, 1100, 440).falante).not.toBeNull();
  expect(DISPOSICOES.constelacao(5, 1100, 440).falante).toBeNull();
  expect(DISPOSICOES.mesa(5, 1100, 440).falante).toBeNull();
});
```

- [ ] **Passo 2:** `npx vitest run test/palco.test.ts` → falha por módulo inexistente.
- [ ] **Passo 3:** implementar `disposicoes.js` pelas regras acima.
- [ ] **Passo 4:** `npx vitest run test/palco.test.ts` → passa.
- [ ] **Passo 5:** commit `Palco vivo: disposições (anfiteatro, constelação, mesa)`.

### Tarefa 2 — Texto: citação, calor e peso

**Arquivos:** criar `public/palco/texto.js`; acrescentar a `test/palco.test.ts`.

**Produz:**

```js
export function citados(texto, membros, autorId) {} // → [{ id, inicio, fim }] em ordem de posição
export const calor = (k) => Math.max(0.34, 1 - 0.1 * k); // k = falas depois da dele
export const pesoDaFala = (f) => Math.max(40, (f.texto || '').length);
export function palavras(texto) {} // → [{ texto, inicio, fim, espaco: boolean }]
```

`citados`: nomes mais longos primeiro, sem diferenciar maiúsculas, nome inteiro (sem letra ou número
colado antes ou depois, com `\p{L}\p{N}`), ignora `autorId`, não devolve trechos sobrepostos.

- [ ] **Passo 1: teste que falha**

```ts
import { calor, citados, palavras, pesoDaFala } from '../public/palco/texto.js';

const M = [{ id: 1, nome: 'Cética' }, { id: 2, nome: 'Pragmático' }, { id: 3, nome: 'Ana' }, { id: 4, nome: 'Ana Paula' }];

describe('citados', () => {
  it('acha o nome no meio da frase e com pontuação colada', () => {
    expect(citados('Concordo com a Cética, mas…', M, 2)).toEqual([{ id: 1, inicio: 15, fim: 21 }]);
  });
  it('não diferencia maiúsculas e ignora o próprio autor', () => {
    expect(citados('eu, pragmático, digo: cética tem razão', M, 2).map((c) => c.id)).toEqual([1]);
  });
  it('nome que é prefixo de outro: vale o mais longo', () => {
    expect(citados('A Ana Paula discorda da Ana.', M, 1).map((c) => c.id)).toEqual([4, 3]);
  });
  it('não casa pedaço de palavra', () => {
    expect(citados('Banana e céticas', M, 2)).toEqual([]);
  });
  it('texto vazio ou sem nome', () => {
    expect(citados('', M, 1)).toEqual([]);
    expect(citados('nada aqui', M, 1)).toEqual([]);
  });
});

it('calor: cheio para quem acabou de falar, piso de 0,34', () => {
  expect(calor(0)).toBe(1);
  expect(calor(3)).toBeCloseTo(0.7);
  expect(calor(50)).toBe(0.34);
});

it('pesoDaFala: piso de 40 e cresce com o texto', () => {
  expect(pesoDaFala({ texto: 'oi' })).toBe(40);
  expect(pesoDaFala({ texto: 'x'.repeat(300) })).toBe(300);
  expect(pesoDaFala({})).toBe(40);
});

it('palavras: remonta o texto e marca os espaços', () => {
  const p = palavras('Oi,  tudo\nbem?');
  expect(p.map((x) => x.texto).join('')).toBe('Oi,  tudo\nbem?');
  expect(p.filter((x) => !x.espaco).map((x) => x.texto)).toEqual(['Oi,', 'tudo', 'bem?']);
  expect(p[2]).toMatchObject({ texto: 'tudo', inicio: 5, fim: 9 });
});
```

- [ ] **Passo 2:** rodar → falha. **Passo 3:** implementar. **Passo 4:** rodar → passa.
- [ ] **Passo 5:** commit `Palco vivo: citação, calor e peso da fala`.

### Tarefa 3 — Marcação e rota estática

**Arquivos:** `src/web/paginas.ts` (`paginaSala`), `src/web/app.ts`, `public/palco.css`, criar
`test/paginaSala.test.ts` e `public/palco/palco-vivo.css` (vazio por ora, só para a rota responder).

Marcação nova, no lugar do `#palco` atual e do `#atual`:

```html
<link rel="stylesheet" href="/palco/palco-vivo.css">           <!-- primeiro filho do corpo -->
<div class="cena" id="cena">
  <div class="palco-modelos" id="modelos" role="group" aria-label="Disposição do palco">
    <button type="button" data-disposicao="anfiteatro" aria-pressed="true">Anfiteatro</button>
    <button type="button" data-disposicao="constelacao" aria-pressed="false">Constelação</button>
    <button type="button" data-disposicao="mesa" aria-pressed="false">Mesa redonda</button>
  </div>
  <div class="palco" id="palco" aria-label="Vozes da sala"><svg class="palco-fios" id="fios" aria-hidden="true"></svg></div>
  <article class="vidro fala-atual" id="atual">…</article>
</div>
<ol class="historico" id="historico"></ol>
<div class="partitura" id="partitura" aria-label="Partitura da conversa"></div>
${cartaoSintese(s.id)}
```

O script passa a `<script type="module" src="/sala.js">`. Em `app.ts`, junto das outras rotas estáticas:
`app.use('/palco/*', serveStatic({ root: './public' }));`. Em `palco.css` saem as regras `.palco`, `.voz`,
`.voz .avatar`, `.voz.falando`, `.voz.falando .avatar` e o comentário do `max-width`.

- [ ] **Passo 1: teste que falha** — `paginaSala` com 3 membros: contém `id="cena"`, `id="palco"`,
  `id="fios"`, `id="modelos"`, três `data-disposicao`, `id="partitura"`, `id="atual"`, `id="historico"`,
  `id="acoes"`, `id="compositor"`, `id="estado"`, `data-sala="7"`, `type="module"`,
  `/palco/palco-vivo.css`; não contém `class="voz"`; o JSON de `script#membros` traz `id`, `nome`,
  `papel`, `cor`; o cartão de síntese vem depois da partitura. E, com o app de teste, `GET
  /palco/disposicoes.js` responde 200 com tipo JavaScript.
- [ ] **Passo 2:** rodar → falha. **Passo 3:** implementar. **Passo 4:** `npx vitest run` inteira → passa.
- [ ] **Passo 5:** commit `Palco vivo: marcação da sala e rota /palco`.

### Tarefa 4 — Motor e estilo do palco

**Arquivos:** criar `public/palco/motor.js`; escrever `public/palco/palco-vivo.css`.

**Consome:** `DISPOSICOES`. **Produz:**

```js
// membros: [{ id, nome, papel, cor }]
export function criarPalco({ palco, fios, membros, reduzido }) {
  return {
    disposicao(nome),          // 'anfiteatro' | 'constelacao' | 'mesa'; reposiciona animando
    pensando(id),              // arco no orbe; limpa o falante anterior
    falando(id),               // leva o orbe ao lugar do falante (ou cresce no assento)
    citar(ids),                // fio do falante a cada citado + pulso
    calor(porId),              // { [id]: k } → opacidade de quem falou há pouco
    repouso(),                 // ninguém pensa nem fala
  };
}
```

Cada orbe é um `<button class="orbe" style="--cor" title="Nome · papel">` com a inicial e um
`<i class="orbe-luz">`. Posição e tamanho por variáveis CSS (`--x`, `--y`, `--d`) usadas num `transform`.
Classes de estado: `pensando`, `falando`, `citado`. O assento do falante no anfiteatro ganha um
`.assento-vazio`. A legenda do falante (`.palco-legenda`: nome e papel em uma linha, com `title`) fica sob
o orbe. O ponto de luz dos demais aponta para o falante por `--lx`/`--ly`. `ResizeObserver` recalcula. Na
constelação, o grupo de cada membro é o índice do seu `papel` entre os papéis distintos. Os fios são
`<path>` no SVG com um ponto que percorre a curva por keyframes de `transform` (600 ms) e somem em 8 s.

- [ ] **Passo 1:** implementar motor e CSS.
- [ ] **Passo 2:** `node --check public/palco/motor.js`.
- [ ] **Passo 3:** commit `Palco vivo: motor de orbes e estilo`.

### Tarefa 5 — Efeitos e ligação em `sala.js`

**Arquivos:** criar `public/palco/efeitos.js`; mudar `public/sala.js` (acima do bloco do Plano 7).

**Produz:**

```js
export function revelar(p, texto, { marcas, instantaneo, aoTerminar }) {} // → { terminar() }
export function criarPartitura(raiz, aoClicar) {}  // → { adicionar(fala, cor), aoVivo(id | null) }
export function criarFundo() {}                    // → { cor(hex | null) }
export function voarParaHistorico(de, lista, antes) {} // FLIP: `de` = DOMRect do cartão antigo
```

Em `sala.js`: `aoVivo` começa falso e vira verdadeiro no primeiro evento `estado`. Fala ao vivo, de membro
e com `estado === 'ok'` é revelada palavra a palavra; as demais entram inteiras. Ao chegar uma fala:
`palco.falando`, `palco.citar(citados(...))`, `palco.calor`, `fundo.cor`, `partitura.adicionar`, e o cartão
antigo voa para o histórico. `pensando` → `palco.pensando`. Estado diferente de `rodando` →
`palco.repouso()` e `fundo.cor(null)`. Os botões de `#modelos` gravam `localStorage['contraponto.palco']`.
Cada `li` do histórico ganha `data-id`, para a partitura rolar até ele.

- [ ] **Passo 1:** implementar. **Passo 2:** `node --check` nos dois arquivos; `npx vitest run`; `npm run build`.
- [ ] **Passo 3:** commit `Palco vivo: fala que nasce, fios, partitura, fundo e histórico em movimento`.

### Tarefa 6 — Conferência no navegador

- [ ] Subir o app local com a DeepSeek falsa e o banco de desenvolvimento.
- [ ] Salas de 3, 5 e 50 membros; em cada uma, as três disposições; trocar de disposição com a sala rodando.
- [ ] Conferir: fala nascendo, fio ao citar, calor, partitura clicável, histórico em movimento, síntese e
  placar do Plano 7 intactos, papel de 100+ caracteres sem quebrar o palco.
- [ ] `prefers-reduced-motion` ligado; aba escondida por um turno; largura de celular (390 px).
- [ ] Corrigir o que aparecer, rodar a suíte e o build, commit, e mandar o relatório à contraponto-38.
