-- Plano 12: que itens do radar cada rodada leu. Até aqui a rodada guardava só a contagem (itens_considerados)
-- e os escolhidos (itens_triados); com isto a página /radar diz, item a item, o que aconteceu. Só aditiva.
CREATE TABLE rodada_item (
  rodada_id bigint NOT NULL REFERENCES rodada(id) ON DELETE CASCADE,
  item_externo_id bigint NOT NULL REFERENCES item_externo(id) ON DELETE CASCADE,
  -- true = linha refeita por esta migração para uma rodada antiga, pela mesma regra de escolha (aproximado).
  reconstruido boolean NOT NULL DEFAULT false,
  PRIMARY KEY (rodada_id, item_externo_id)
);
CREATE INDEX rodada_item_por_item ON rodada_item (item_externo_id);

-- Rodadas já feitas: a mesma regra da rodada (o que chegou depois da rodada anterior, do mais recente para o
-- mais antigo), cortada na contagem que a rodada gravou.
INSERT INTO rodada_item (rodada_id, item_externo_id, reconstruido)
SELECT r.id, i.id, true
FROM rodada r
CROSS JOIN LATERAL (
  SELECT e.id FROM item_externo e
  WHERE e.recebido_em > coalesce((SELECT max(p.criada_em) FROM rodada p WHERE p.estado <> 'falhou' AND p.criada_em < r.criada_em), '-infinity'::timestamptz)
    AND e.recebido_em <= r.criada_em
  ORDER BY coalesce(e.publicado_em, e.recebido_em) DESC
  LIMIT r.itens_considerados
) i
WHERE r.estado <> 'falhou' AND r.itens_considerados > 0
ON CONFLICT DO NOTHING;

-- Os escolhidos são certos (estão gravados na rodada): entram mesmo que a reconstrução acima os tenha perdido.
INSERT INTO rodada_item (rodada_id, item_externo_id, reconstruido)
SELECT r.id, e.id, true
FROM rodada r
CROSS JOIN LATERAL jsonb_array_elements(r.itens_triados) t
JOIN item_externo e ON e.id = (t->>'id')::bigint
WHERE r.estado <> 'falhou'
ON CONFLICT DO NOTHING;
