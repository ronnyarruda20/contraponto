CREATE TABLE ajuste (
  chave text PRIMARY KEY,
  valor text NOT NULL
);
INSERT INTO ajuste (chave, valor) VALUES
  ('max_paralelo', '3'),
  ('limite_eco', '0.6'),
  ('rodadas_padrao', '3'),
  ('tamanho_max_assunto_kb', '200');

CREATE TABLE preco (
  modelo text NOT NULL,
  usd_por_milhao_entrada numeric NOT NULL,
  usd_por_milhao_entrada_cache numeric NOT NULL,
  usd_por_milhao_saida numeric NOT NULL,
  vigente_desde timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (modelo, vigente_desde)
);

CREATE TABLE personalidade (
  id bigserial PRIMARY KEY,
  nome text NOT NULL UNIQUE,
  texto text NOT NULL,
  temperatura numeric,
  comprimento text NOT NULL DEFAULT 'medio' CHECK (comprimento IN ('curto', 'medio', 'longo')),
  pronta boolean NOT NULL DEFAULT false
);

CREATE TABLE membro (
  id bigserial PRIMARY KEY,
  nome text NOT NULL,
  papel text NOT NULL,
  personalidade_id bigint REFERENCES personalidade(id) ON DELETE SET NULL,
  modelo text NOT NULL,
  raciocinio boolean NOT NULL DEFAULT false
);

CREATE TABLE sala (
  id bigserial PRIMARY KEY,
  titulo text NOT NULL,
  modo_turno text NOT NULL DEFAULT 'rodizio' CHECK (modo_turno IN ('rodizio', 'moderador', 'todos')),
  rodadas int NOT NULL DEFAULT 3 CHECK (rodadas BETWEEN 1 AND 50),
  estado text NOT NULL DEFAULT 'pausada' CHECK (estado IN ('rodando', 'pausada', 'encerrada')),
  motivo_pausa text,
  sufixo text NOT NULL,
  criada_em timestamptz NOT NULL DEFAULT now(),
  encerrada_em timestamptz,
  sintese text
);

-- Cópia do membro no momento da sala: editar um membro depois não reescreve salas antigas.
CREATE TABLE sala_membro (
  id bigserial PRIMARY KEY,
  sala_id bigint NOT NULL REFERENCES sala(id) ON DELETE CASCADE,
  membro_id bigint REFERENCES membro(id) ON DELETE SET NULL,
  ordem int NOT NULL,
  moderador boolean NOT NULL DEFAULT false,
  nome text NOT NULL,
  papel text NOT NULL,
  personalidade_texto text,
  temperatura numeric,
  comprimento text NOT NULL DEFAULT 'medio' CHECK (comprimento IN ('curto', 'medio', 'longo')),
  modelo text NOT NULL,
  raciocinio boolean NOT NULL DEFAULT false,
  UNIQUE (sala_id, ordem),
  UNIQUE (sala_id, nome)
);

CREATE TABLE assunto (
  id bigserial PRIMARY KEY,
  sala_id bigint NOT NULL REFERENCES sala(id) ON DELETE CASCADE,
  ordem int NOT NULL,
  titulo text NOT NULL,
  texto text NOT NULL,
  UNIQUE (sala_id, ordem)
);

CREATE TABLE fala (
  id bigserial PRIMARY KEY,
  sala_id bigint NOT NULL REFERENCES sala(id) ON DELETE CASCADE,
  autor_tipo text NOT NULL CHECK (autor_tipo IN ('membro', 'dono', 'sintese', 'sistema')),
  sala_membro_id bigint REFERENCES sala_membro(id) ON DELETE SET NULL,
  texto text NOT NULL,
  estado text NOT NULL DEFAULT 'ok' CHECK (estado IN ('ok', 'falhou', 'cortada', 'pulada')),
  motivo text,
  extra boolean NOT NULL DEFAULT false,
  rodada int,
  tokens_entrada int NOT NULL DEFAULT 0,
  tokens_entrada_cache int NOT NULL DEFAULT 0,
  tokens_saida int NOT NULL DEFAULT 0,
  tokens_raciocinio int NOT NULL DEFAULT 0,
  custo_usd numeric,
  modelo text,
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fala_por_sala ON fala (sala_id, id);
