// A rodada só olha os itens que chegaram depois da rodada anterior. Essa comparação precisa dos microssegundos
// do banco: passando pelo JavaScript, sobra só o milissegundo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db/conexao.js';
import { criarRodadas } from '../src/rodada/rodada.js';
import { criarExecutor } from '../src/sala/executor.js';
import { bancoDeTeste } from './ajuda/banco.js';
import { clienteRodada } from './ajuda/clienteRodada.js';

let sql: Sql;
beforeAll(async () => { sql = await bancoDeTeste(); });
afterAll(() => sql.end());

describe('itens novos desde a rodada anterior', () => {
  it('item recebido no mesmo milissegundo, antes de a rodada anterior nascer, não é contado de novo', async () => {
    await sql`INSERT INTO item_externo (origem, id_origem, titulo, recebido_em) VALUES ('t', 'antes', 'Item de antes', '2026-12-10 12:00:00.123200+00')`;
    await sql`INSERT INTO rodada (dia, estado, criada_em) VALUES ('2026-12-09', 'vazia', '2026-12-10 12:00:00.123456+00')`;
    const cli = clienteRodada();
    const r = criarRodadas({
      sql, cliente: cli, executor: criarExecutor({ sql, cliente: cli }),
      modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' }, agora: () => new Date('2026-12-10T15:00:00Z'),
    });
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'vazia', itensConsiderados: 0 });
    expect(cli.chamadas.triagem).toBe(0);
  });

  it('item recebido um microssegundo depois de a rodada anterior nascer entra', async () => {
    await sql`INSERT INTO item_externo (origem, id_origem, titulo, recebido_em) VALUES ('t', 'depois', 'Item de depois', '2026-12-10 12:00:00.123457+00')`;
    const cli = clienteRodada({ triagem: () => ({ escolhidos: [] }) });
    const r = criarRodadas({
      sql, cliente: cli, executor: criarExecutor({ sql, cliente: cli }),
      modelos: { rapido: 'deepseek-flash', forte: 'deepseek-v4-pro' }, agora: () => new Date('2026-12-11T15:00:00Z'),
    });
    const { rodada } = await r.diaria();
    await r.aguardar(rodada.id);
    expect(await r.ultima()).toMatchObject({ estado: 'vazia', itensConsiderados: 1 });
    expect(cli.chamadas.triagem).toBe(1);
  });
});
