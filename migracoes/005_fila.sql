-- Fila de análise contínua: as propostas do brainstorm diário que não foram a debate, uma análise por vez.
CREATE TABLE fila_analise (
  id bigserial PRIMARY KEY,
  rodada_id bigint REFERENCES rodada(id) ON DELETE SET NULL,
  chave text NOT NULL,
  titulo text NOT NULL,
  descricao text NOT NULL,
  itens jsonb NOT NULL DEFAULT '[]', -- ids de item_externo
  estado text NOT NULL DEFAULT 'aguardando' CHECK (estado IN ('aguardando', 'analisando', 'ok', 'falhou')),
  tentativas int NOT NULL DEFAULT 0,
  sala_id bigint REFERENCES sala(id) ON DELETE SET NULL,
  nota_media numeric,
  resultado jsonb,
  motivo text,
  custo_usd numeric,
  criada_em timestamptz NOT NULL DEFAULT now(),
  iniciada_em timestamptz,
  concluida_em timestamptz,
  UNIQUE (rodada_id, chave)
);
CREATE INDEX fila_analise_estado ON fila_analise (estado, id);
-- No máximo uma análise em andamento: a segunda reivindicação esbarra aqui.
CREATE UNIQUE INDEX fila_analise_uma_analisando ON fila_analise ((true)) WHERE estado = 'analisando';

-- Desligada por padrão: só começa a gastar quando o dono ligar na página de ajustes.
INSERT INTO ajuste (chave, valor) VALUES
  ('fila_ligada', '0'),
  ('fila_intervalo_min', '15'),
  ('fila_teto_usd_dia', '1')
ON CONFLICT (chave) DO NOTHING;
