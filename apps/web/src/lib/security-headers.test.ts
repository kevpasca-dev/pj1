import { describe, expect, it } from 'vitest';
import { buildCsp } from './security-headers';

describe('CSP', () => {
  it('produksi: ketat, origin storage disertakan, tanpa unsafe-eval', () => {
    const csp = buildCsp({
      dev: false,
      storageOrigin: 'https://files.contoh.id/bucket',
      https: true,
    });
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toMatch(/img-src [^;]*https:\/\/files\.contoh\.id(;| )/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/files\.contoh\.id/);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('development: unsafe-eval & websocket HMR, tanpa upgrade di HTTP', () => {
    const csp = buildCsp({ dev: true, https: false });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
