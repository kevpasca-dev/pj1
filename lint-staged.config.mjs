/** Dijalankan pada file yang di-stage sebelum commit (lihat .husky/pre-commit). */
export default {
  '*.{ts,tsx,js,mjs,cjs,json,css,yml,yaml}': 'prettier --write',
  '*.md': 'prettier --write --prose-wrap preserve',
};
