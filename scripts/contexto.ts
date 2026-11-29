// scripts/contexto.ts — grava o contexto do dono (fica só no banco, nunca no repo).
// Uso: npm run contexto -- caminho/para/contexto.txt
import { readFile } from 'node:fs/promises';
import { lerConfig } from '../src/config.js';
import { conectar } from '../src/db/conexao.js';
import { migrar } from '../src/db/migrar.js';
import { gravarTexto } from '../src/db/repositorio.js';

const arquivo = process.argv[2];
if (!arquivo) {
  console.error('uso: npm run contexto -- <arquivo.txt>');
  process.exit(1);
}
const texto = (await readFile(arquivo, 'utf8')).trim();
const sql = conectar(lerConfig().databaseUrl);
await migrar(sql);
await gravarTexto(sql, 'contexto_dono', texto);
console.log(`contexto do dono gravado (${texto.length} caracteres)`);
await sql.end();
