-- Síntese e placar de cada sala. Várias versões por sala: a tela mostra a mais recente pronta.
-- A coluna antiga sala.sintese (texto, nunca preenchida) fica como está.
CREATE TABLE sala_sintese (
  id bigserial PRIMARY KEY,
  sala_id bigint NOT NULL REFERENCES sala(id) ON DELETE CASCADE,
  estado text NOT NULL CHECK (estado IN ('gerando', 'pronta', 'falhou')),
  motivo text,
  ate_fala_id bigint,
  conteudo jsonb,
  notas jsonb,
  modelo text,
  tokens_entrada int NOT NULL DEFAULT 0,
  tokens_entrada_cache int NOT NULL DEFAULT 0,
  tokens_saida int NOT NULL DEFAULT 0,
  tokens_raciocinio int NOT NULL DEFAULT 0,
  custo_usd numeric,
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sala_sintese_por_sala ON sala_sintese (sala_id, id);
-- Uma síntese em andamento por sala: o segundo pedido não consegue reivindicar (vira 409).
CREATE UNIQUE INDEX sala_sintese_uma_gerando ON sala_sintese (sala_id) WHERE estado = 'gerando';
