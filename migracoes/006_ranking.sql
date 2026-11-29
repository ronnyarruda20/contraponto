-- Ranking das ideias abertas do acervo: nota por critério de cada membro, posição pela média ponderada.
CREATE TABLE ranking (
  id bigserial PRIMARY KEY,
  origem text NOT NULL CHECK (origem IN ('rodada', 'fila', 'manual')),
  estado text NOT NULL CHECK (estado IN ('gerando', 'pronto', 'falhou')),
  motivo text,
  custo_usd numeric,
  criado_em timestamptz NOT NULL DEFAULT now(),
  concluido_em timestamptz
);
-- No máximo um ranking em andamento: a segunda reivindicação esbarra aqui.
CREATE UNIQUE INDEX ranking_um_gerando ON ranking ((true)) WHERE estado = 'gerando';

CREATE TABLE ranking_ideia (
  ranking_id bigint NOT NULL REFERENCES ranking(id) ON DELETE CASCADE,
  ideia_id bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  posicao int NOT NULL,
  pontos numeric,
  criterios jsonb NOT NULL, -- média por critério, uma casa
  por_membro jsonb NOT NULL, -- [{membro, notas: {critério: nota}, motivo}]
  PRIMARY KEY (ranking_id, ideia_id)
);

-- Pedido esperando o próximo tick: '' = nada pendente; senão a origem que pediu.
INSERT INTO ajuste (chave, valor) VALUES ('ranking_pendente', '') ON CONFLICT (chave) DO NOTHING;
