-- Segunda triagem: 20 perfis avaliam, cada um em separado, as ideias com mais de 50 pontos no ranking. Só aditiva.
-- O resultado fica ao lado do ranking: não muda pontos, força nem estado da ideia.
CREATE TABLE triagem2 (
  id bigserial PRIMARY KEY,
  ideia_id bigint NOT NULL REFERENCES ideia(id) ON DELETE CASCADE,
  ranking_id bigint REFERENCES ranking(id) ON DELETE SET NULL,
  pontos numeric, -- os pontos da ideia no ranking que a qualificou
  origem text NOT NULL CHECK (origem IN ('ranking', 'manual')),
  estado text NOT NULL CHECK (estado IN ('gerando', 'pronta', 'falhou')),
  motivo text,
  resultado text CHECK (resultado IN ('passou', 'barrada')),
  custo_usd numeric,
  criada_em timestamptz NOT NULL DEFAULT now(),
  concluida_em timestamptz
);
-- No máximo uma triagem em andamento no sistema: a segunda reivindicação esbarra aqui.
CREATE UNIQUE INDEX triagem2_uma_gerando ON triagem2 ((true)) WHERE estado = 'gerando';
CREATE INDEX triagem2_ideia ON triagem2 (ideia_id, id);

CREATE TABLE triagem2_voto (
  triagem_id bigint NOT NULL REFERENCES triagem2(id) ON DELETE CASCADE,
  perfil text NOT NULL,
  grupo text NOT NULL,
  veredito text CHECK (veredito IN ('avanca', 'ressalva', 'barra')), -- nulo: o perfil não respondeu no formato
  nota int CHECK (nota BETWEEN 0 AND 10),
  objecao text,
  mudaria text,
  PRIMARY KEY (triagem_id, perfil)
);

-- Desligada por padrão: o dono liga em Ajustes. Pedido manual: '' = nada; senão o id da ideia pedida.
INSERT INTO ajuste (chave, valor) VALUES ('triagem2_ligada', '0') ON CONFLICT (chave) DO NOTHING;
INSERT INTO ajuste (chave, valor) VALUES ('triagem2_pedido', '') ON CONFLICT (chave) DO NOTHING;
