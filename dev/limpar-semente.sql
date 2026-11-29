-- dev/limpar-semente.sql
DELETE FROM ideia WHERE titulo LIKE '[exemplo]%';
DELETE FROM item_externo WHERE origem = 'exemplo';
DELETE FROM rodada WHERE dia = '2000-01-01';
