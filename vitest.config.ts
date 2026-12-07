import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  // tsconfig `jsx: preserve` (Next.js) Vite 8'de JSX'i dönüştürmüyor; testlerde
  // .tsx bileşen içe aktaran dosyalar için otomatik JSX runtime.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
    exclude: ['node_modules', '.next', 'mobile']
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.')
    }
  }
});
