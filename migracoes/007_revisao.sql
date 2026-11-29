-- Revisão: com a fila vazia, ela revê as ideias do ranking, atacando o critério mais fraco de cada uma. Só aditiva.
ALTER TABLE fila_analise
  ADD COLUMN tipo text NOT NULL DEFAULT 'nova' CHECK (tipo IN ('nova', 'revisao')),
  ADD COLUMN ideia_id bigint REFERENCES ideia(id) ON DELETE SET NULL,
  ADD COLUMN foco text; -- a chave do critério atacado (CRITERIOS de src/ranking/motor.ts)

-- A revisão não tem rodada (rodada_id nulo), e UNIQUE (rodada_id, chave) não segura nulos: a chave da revisão
-- (r<ideia>-<foco>-<dia>) é única por este índice, que o ON CONFLICT DO NOTHING da criação usa.
CREATE UNIQUE INDEX fila_analise_revisao_chave ON fila_analise (chave) WHERE tipo = 'revisao';
CREATE INDEX fila_analise_revisao_ideia ON fila_analise (ideia_id, criada_em) WHERE tipo = 'revisao';

-- Nomes conferidos no banco (pg_constraint): as restrições inline da 002 se chamam assim.
ALTER TABLE ideia_evento DROP CONSTRAINT ideia_evento_tipo_check;
ALTER TABLE ideia_evento ADD CONSTRAINT ideia_evento_tipo_check
  CHECK (tipo IN ('nasceu', 'reforcada', 'contestada', 'fundida_em', 'recebeu_fusao', 'mudou_estado', 'resultado_teste', 'revisao'));
ALTER TABLE ideia_evento DROP CONSTRAINT ideia_evento_autor_check;
ALTER TABLE ideia_evento ADD CONSTRAINT ideia_evento_autor_check CHECK (autor IN ('curador', 'dono', 'fila'));

-- Ligado por padrão: só age com a fila ligada, e dentro do teto e do intervalo dela.
INSERT INTO ajuste (chave, valor) VALUES ('fila_rever_ranking', '1') ON CONFLICT (chave) DO NOTHING;
