import bcrypt from 'bcryptjs';
import { stdin, stdout } from 'node:process';

if (!stdin.isTTY) {
  console.error('Rode em um terminal interativo (PowerShell ou o terminal do VS Code).');
  process.exit(1);
}

stdout.write('Senha do Contraponto (não aparece na tela): ');
stdin.setRawMode(true);
stdin.resume();
let senha = '';
stdin.on('data', (b: Buffer) => {
  for (const ch of b.toString('utf8')) {
    if (ch === '\u0003') process.exit(1); // Ctrl+C
    if (ch === '\r' || ch === '\n') {
      stdin.setRawMode(false);
      stdout.write('\n');
      if (senha.length < 12) {
        console.error('Use pelo menos 12 caracteres.');
        process.exit(1);
      }
      const b64 = Buffer.from(bcrypt.hashSync(senha, 12)).toString('base64');
      console.log(`\nCole no .env:\nSENHA_HASH_B64=${b64}`);
      process.exit(0);
    }
    senha = ch === '\u007f' || ch === '\b' ? senha.slice(0, -1) : senha + ch;
  }
});
