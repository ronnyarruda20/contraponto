import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Sql } from './conexao.js';

// Funciona de src/db (tsx) e de dist/src/db (build): sobe até a raiz que contém migracoes/.
const DIR = fileURLToPath(new URL(import.meta.url.includes('/dist/') ? '../../../migracoes/' : '../../migracoes/', import.meta.url));

export async function migrar(sql: Sql): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS _migracao (nome text PRIMARY KEY, em timestamptz NOT NULL DEFAULT now())`;
  const feitas = new Set((await sql`SELECT nome FROM _migracao`).map((r) => r.nome as string));
  const arquivos = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
  const aplicadas: string[] = [];
  for (const nome of arquivos) {
    if (feitas.has(nome)) continue;
    const texto = await readFile(DIR + nome, 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(texto);
      await tx`INSERT INTO _migracao (nome) VALUES (${nome})`;
    });
    aplicadas.push(nome);
  }
  return aplicadas;
}
