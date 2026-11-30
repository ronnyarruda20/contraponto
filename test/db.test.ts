import { afterAll, describe, expect, it } from 'vitest';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';
import { URL_TESTE } from './ajuda/banco.js';

const sql = conectar(URL_TESTE);
afterAll(() => sql.end());

describe('migrar', () => {
  it('aplica 001 num banco vazio e não reaplica', async () => {
    await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    expect(await migrar(sql)).toEqual(['001_inicial.sql', '002_rodada_acervo.sql', '003_monitor.sql', '004_sintese.sql', '005_fila.sql', '006_ranking.sql', '007_revisao.sql', '008_triagem2.sql', '009_radar.sql']);
    expect(await migrar(sql)).toEqual([]);
    const [a] = await sql`SELECT valor FROM ajuste WHERE chave = 'max_paralelo'`;
    expect(a.valor).toBe('3');
  });

  it('005: fila desligada por padrão, 15 min, US$ 1 por dia; no máximo uma análise em andamento', async () => {
    const aj = Object.fromEntries((await sql`SELECT chave, valor FROM ajuste WHERE chave LIKE 'fila_%'`).map((l) => [l.chave, l.valor]));
    // fila_rever_ranking vem da 007 (ligado por padrão; só age com a fila ligada).
    expect(aj).toEqual({ fila_ligada: '0', fila_intervalo_min: '15', fila_teto_usd_dia: '1', fila_rever_ranking: '1' });
    await sql`INSERT INTO fila_analise (chave, titulo, descricao, estado) VALUES ('c1', 'A', 'a', 'analisando'), ('c2', 'B', 'b', 'aguardando')`;
    await expect(sql`UPDATE fila_analise SET estado = 'analisando' WHERE chave = 'c2'`).rejects.toThrow(/fila_analise_uma_analisando/);
    await expect(sql`INSERT INTO fila_analise (chave, titulo, descricao, estado) VALUES ('c3', 'C', 'c', 'pensando')`).rejects.toThrow(/check/i);
    await sql`DELETE FROM fila_analise`;
  });
});
