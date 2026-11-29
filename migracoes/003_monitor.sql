-- Último retrato que o sistema de fora mandou sobre o coletor. Sem histórico: o monitor mostra o agora.
CREATE TABLE coletor_estado (
  origem text PRIMARY KEY,
  total_itens int NOT NULL DEFAULT 0,
  itens_24h int NOT NULL DEFAULT 0,
  recebido_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE coletor_fonte (
  origem text NOT NULL REFERENCES coletor_estado(origem) ON DELETE CASCADE,
  fonte text NOT NULL,
  tema text NOT NULL DEFAULT '',
  ok boolean NOT NULL,
  lidos int NOT NULL DEFAULT 0,
  erro text,
  lida_em timestamptz,
  itens_24h int NOT NULL DEFAULT 0,
  itens_total int NOT NULL DEFAULT 0,
  PRIMARY KEY (origem, fonte)
);
