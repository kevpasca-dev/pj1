import { describe, expect, it } from 'vitest';
import { uuidv7 } from './uuid.js';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidv7', () => {
  it('berformat UUID versi 7', () => {
    expect(uuidv7()).toMatch(UUID_V7);
  });

  it('menyandikan timestamp di 48 bit pertama', () => {
    const ms = Date.UTC(2027, 0, 1);
    const id = uuidv7(ms);
    expect(Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBe(ms);
  });

  it('berurutan menurut waktu', () => {
    const earlier = uuidv7(1_000);
    const later = uuidv7(2_000);
    expect(earlier < later).toBe(true);
  });
});
