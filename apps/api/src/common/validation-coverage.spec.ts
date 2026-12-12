import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * T-10.03: semua input controller wajib divalidasi skema zod (`@Body({ schema })`, dst.) dan
 * semua unggahan wajib dibatasi ukurannya. Test ini gagal bila ada endpoint baru yang lupa.
 */
const root = join(import.meta.dirname, '..');
const controllers = (function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith('.controller.ts') ? [path] : [];
  });
})(root);

describe('cakupan validasi input', () => {
  it('menemukan controller', () => {
    expect(controllers.length).toBeGreaterThanOrEqual(10);
    const uploads = controllers.flatMap((path) => [
      ...readFileSync(path, 'utf8').matchAll(/Files?Interceptor\(/g),
    ]);
    // Pemeriksaan ukuran di bawah tidak boleh lolos karena regex tidak menemukan apa pun.
    expect(uploads.length).toBeGreaterThanOrEqual(6);
  });

  it.each(controllers.map((path) => [relative(root, path), path]))(
    '%s: @Body/@Query/@Param memakai skema, tanpa @Req mentah',
    (_name, path) => {
      const source = readFileSync(path, 'utf8');
      const offenders = [
        ...source.matchAll(/@(Body|Query|Param)\((?!\{\s*schema:)[^)]*\)/g),
        ...source.matchAll(/@Req\(\)/g),
      ].map((m) => m[0]);
      expect(offenders).toEqual([]);
    },
  );

  it.each(controllers.map((path) => [relative(root, path), path]))(
    '%s: unggahan file dibatasi ukurannya',
    (_name, path) => {
      const source = readFileSync(path, 'utf8');
      const uploads = [...source.matchAll(/Files?Interceptor\(([\s\S]*?)\)\s*[;,)]/g)].map(
        (m) => m[1]!,
      );
      for (const options of uploads) expect(options).toMatch(/fileSize/);
    },
  );
});
