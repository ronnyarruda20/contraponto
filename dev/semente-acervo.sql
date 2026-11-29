-- dev/semente-acervo.sql — ideias de exemplo para conferir a tela do acervo e o relatório.
-- Aplicar: docker compose -f docker-compose.dev.yml exec -T db psql -U contraponto contraponto < dev/semente-acervo.sql
-- Apagar:  docker compose -f docker-compose.dev.yml exec -T db psql -U contraponto contraponto < dev/limpar-semente.sql
INSERT INTO item_externo (origem, id_origem, fonte, tema, titulo, link, resumo) VALUES
  ('exemplo', 'e1', 'hn', 'dinheiro', '[exemplo] Pequenos negócios trocam planilha por WhatsApp', 'https://example.com/1', 'Resumo de exemplo.'),
  ('exemplo', 'e2', 'reddit', 'dinheiro', '[exemplo] Clínicas reclamam de faltas em consultas', 'https://example.com/2', 'Resumo de exemplo.'),
  ('exemplo', 'e3', 'blog', 'dinheiro', '[exemplo] Link inseguro não pode virar link', 'javascript:alert(1)', 'Este item testa o filtro de link.')
ON CONFLICT (origem, id_origem) DO NOTHING;

INSERT INTO ideia (titulo, descricao, teste, estado, forca) VALUES
  ('[exemplo] Lembrete de consulta por WhatsApp', 'Serviço manual de lembrete para clínicas pequenas.', 'Oferecer a 5 clínicas por uma semana e cobrar no fim.', 'em_teste', 3),
  ('[exemplo] Painel de faltas para clínicas', 'Relatório semanal de faltas por profissional.', 'Mostrar um relatório feito à mão a 3 gestores.', 'nova', 1),
  ('[exemplo] Agenda compartilhada por WhatsApp', 'Mesmo público, outra dor.', 'Perguntar a 5 donos se pagariam.', 'nova', 0),
  ('[exemplo] Atendimento <b>automático</b> 24h', 'Ideia contestada: já existe e é barato.', 'Conversar com 5 donos.', 'forte', 6),
  ('[exemplo] Revenda de software de clínica', 'Fundida no lembrete.', '', 'morta', 0);

INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor)
  SELECT id, 'nasceu', 'Exemplo: nasceu do item sobre faltas em consultas.', 'curador' FROM ideia WHERE titulo LIKE '[exemplo]%';
INSERT INTO ideia_evento (ideia_id, tipo, motivo, autor)
  SELECT id, 'resultado_teste', 'Exemplo: conversei com 5, 2 pagariam.', 'dono' FROM ideia WHERE titulo = '[exemplo] Lembrete de consulta por WhatsApp';

INSERT INTO ideia_item (ideia_id, item_externo_id)
  SELECT i.id, x.id FROM ideia i, item_externo x
  WHERE i.titulo = '[exemplo] Lembrete de consulta por WhatsApp' AND x.origem = 'exemplo'
ON CONFLICT DO NOTHING;

INSERT INTO ideia_relacao (de, para, tipo)
  SELECT a.id, b.id, r.tipo FROM (VALUES
    ('[exemplo] Painel de faltas para clínicas', '[exemplo] Lembrete de consulta por WhatsApp', 'apoia'),
    ('[exemplo] Agenda compartilhada por WhatsApp', '[exemplo] Lembrete de consulta por WhatsApp', 'apoia'),
    ('[exemplo] Atendimento <b>automático</b> 24h', '[exemplo] Lembrete de consulta por WhatsApp', 'contradiz'),
    ('[exemplo] Revenda de software de clínica', '[exemplo] Lembrete de consulta por WhatsApp', 'fundida')
  ) AS r(de, para, tipo)
  JOIN ideia a ON a.titulo = r.de JOIN ideia b ON b.titulo = r.para
ON CONFLICT DO NOTHING;

-- Rodada de exemplo com data antiga: não bloqueia a rodada de hoje nem muda o "desde a última rodada".
INSERT INTO rodada (dia, estado, itens_considerados, itens_triados, relatorio, criada_em, concluida_em) VALUES
  ('2000-01-01', 'pronta', 3, '[{"id":1,"motivo":"exemplo"}]',
   '{"texto":"[exemplo] Duas ideias ganharam força com o resultado do teste.","contagens":{"nasceram":1,"reforcadas":2,"contestadas":1,"fundidas":1,"mudaram":0,"morreram":0},"destaques":[],"notas":[{"chave":"c1","membro":"Caçador","nota":9,"motivo":"vende"},{"chave":"c1","membro":"Cético","nota":2,"motivo":"quem paga?"},{"chave":"c1","membro":"Pragmático","nota":8,"motivo":"teste barato"},{"chave":"c2","membro":"Caçador","nota":5,"motivo":"talvez"},{"chave":"c2","membro":"Cético","nota":6,"motivo":"já existe"},{"chave":"c2","membro":"Pragmático","nota":null,"motivo":""}],"descartes":["operação 4 (voar): operação desconhecida"]}',
   '2000-01-01', '2000-01-01')
ON CONFLICT (dia) DO NOTHING;

-- Dois fios de exemplo, sem sala (aparecem sem link).
INSERT INTO rodada_fio (rodada_id, chave, titulo, votos, estado)
  SELECT id, f.chave, f.titulo, f.votos, f.estado FROM rodada,
    (VALUES ('c1', '[exemplo] Lembrete de consulta por WhatsApp', 3, 'ok'), ('c2', '[exemplo] Painel de faltas para clínicas', 2, 'falhou')) AS f(chave, titulo, votos, estado)
  WHERE dia = '2000-01-01'
ON CONFLICT DO NOTHING;
