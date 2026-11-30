// Tests de componentes (vitest + Testing Library sobre jsdom).
//
// Archivo propio y no un bloque `test` en vite.config.js: así el build y el modo hosting no
// cambian. Solo toma `src/**/*.test.{js,jsx}`; los tests de `tests/*.test.mjs` siguen corriendo
// con `node --test` (test:preparation y test:lint-baseline).
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['./src/test/setup.js'],
    css: false,
  },
})
