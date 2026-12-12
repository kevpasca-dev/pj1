import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import { baseConfig } from './base.js';

/**
 * Konfigurasi ESLint untuk paket React murni (mis. @hris/ui).
 * Aplikasi Next.js memakai eslint-config-next dan menambahkan baseConfig.
 */
export const reactConfig = defineConfig([
  ...baseConfig,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
]);

export default reactConfig;
