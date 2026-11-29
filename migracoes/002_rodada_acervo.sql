INSERT INTO ajuste (chave, valor) VALUES
  ('max_itens_rodada', '12'),
  ('rodadas_diaria', '2'),
  ('max_ideias_debate', '5'),
  ('contexto_dono', '')
ON CONFLICT (chave) DO NOTHING;

CREATE TABLE item_externo (
  id bigserial PRIMARY KEY,
  origem text NOT NULL,
  id_origem text NOT NULL,
  fonte text NOT NULL DEFAULT '',
  tema text NOT NULL DEFAULT '',
  titulo text NOT NULL,
  link text,
  resumo text NOT NULL DEFAULT '',
  publicado_em timestamptz,
  recebido_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (origem, id_origem)
);
CREATE INDEX item_externo_recebido ON item_externo (recebido_em DESC);

CREATE TABLE rodada (
  id bigserial PRIMARY KEY,
  dia date NOT NULL UNIQUE,
  estado text NOT NULL DEFAULT 'triando'
    CHECK (estado IN ('triando', 'divergindo', 'debatendo', 'convergindo', 'pronta', 'vazia', 'falhou')),
  motivo text,
  itens_considerados int NOT NULL DEFAULT 0,
  itens_triados jsonb NOT NULL DEFAULT '[]',
  candidatas jsonb NOT NULL DEFAULT '[]',
  custo_triagem numeric,
  custo_brainstorm numeric,
  custo_curador numeric,
  relatorio jsonb,
  tentativas int NOT NULL DEFAULT 1,
  criada_em timestamptz NOT NULL DEFAULT now(),
  concluida_em timestamptz
);

CREATE TABLE ideia (
  id bigserial PRIMARY KEY,
  titulo text NOT NULL,
  descricao text NOT NULL,
  teste text NOT NULL DEFAULT '',
  estado text NOT NULL DEFAULT 'nova' CHECK (estado IN ('nova', 'em_teste', 'forte', 'morta')),
  forca int NOT NULL DEFAULT 0,
  criada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ideia_evento (
  id bigserial PRIMARY KEY,
  ideia_id bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('nasceu', 'reforcada', 'contestada', 'fundida_em', 'recebeu_fusao', 'mudou_estado', 'resultado_teste')),
  motivo text NOT NULL,
  rodada_id bigint REFERENCES rodada(id) ON DELETE SET NULL,
  autor text NOT NULL CHECK (autor IN ('curador', 'dono')),
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ideia_evento_por_ideia ON ideia_evento (ideia_id, id);

CREATE TABLE ideia_item (
  ideia_id bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  item_externo_id bigint NOT NULL REFERENCES item_externo(id) ON DELETE CASCADE,
  evento_id bigint REFERENCES ideia_evento(id) ON DELETE SET NULL,
  PRIMARY KEY (ideia_id, item_externo_id)
);

CREATE TABLE ideia_relacao (
  de bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  para bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('apoia', 'contradiz', 'fundida')),
  rodada_id bigint REFERENCES rodada(id) ON DELETE SET NULL,
  PRIMARY KEY (de, para, tipo),
  CHECK (de <> para)
);

-- Um fio de debate por ideia escolhida no brainstorm do dia. chave: 'i<id>' (ideia do acervo) ou 'c<n>' (proposta nova).
CREATE TABLE rodada_fio (
  rodada_id bigint NOT NULL REFERENCES rodada(id) ON DELETE CASCADE,
  chave text NOT NULL,
  ideia_id bigint REFERENCES ideia(id) ON DELETE SET NULL,
  titulo text NOT NULL,
  votos int NOT NULL DEFAULT 0,
  sala_id bigint REFERENCES sala(id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'debatendo' CHECK (estado IN ('debatendo', 'ok', 'falhou')),
  PRIMARY KEY (rodada_id, chave)
);

CREATE TABLE rodada_nota (
  rodada_id bigint NOT NULL,
  chave text NOT NULL,
  membro text NOT NULL,
  nota int CHECK (nota BETWEEN 0 AND 10),
  motivo text NOT NULL DEFAULT '',
  PRIMARY KEY (rodada_id, chave, membro),
  FOREIGN KEY (rodada_id, chave) REFERENCES rodada_fio (rodada_id, chave) ON DELETE CASCADE
);
