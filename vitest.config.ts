import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Os testes de banco limpam o mesmo banco de teste: um arquivo por vez.
    fileParallelism: false,
    testTimeout: 15_000,
    // Worktrees de outras sessões ficam em .claude/worktrees: não são testes deste checkout.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
});
