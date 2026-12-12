import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { baseConfig } from './base.js';

/**
 * Konfigurasi ESLint untuk aplikasi NestJS (type-aware).
 * `consistent-type-imports` dimatikan: NestJS membutuhkan import nilai (bukan `import type`)
 * untuk kelas yang dipakai pada dependency injection & metadata dekorator.
 */
export const nestConfig = defineConfig([
  ...baseConfig,
  {
    files: ['**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    files: ['**/*.spec.ts', '**/*.e2e-spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    files: ['*.config.ts', '*.config.mjs', 'eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
  },
]);

export default nestConfig;
