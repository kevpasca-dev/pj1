import { RedisThrottlerStorage } from './redis-throttler.storage.js';

describe('RedisThrottlerStorage', () => {
  it('mengonversi hasil skrip Lua (ms) menjadi detik', async () => {
    const redis = { eval: vi.fn().mockResolvedValue([3, 59_500, 0, 0]) };
    const storage = new RedisThrottlerStorage(redis as never);
    await expect(storage.increment('ip', 60_000, 10, 0, 'default')).resolves.toEqual({
      totalHits: 3,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    // blockDuration 0 → blokir selama sisa window (ttl).
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'throttle:default:ip:hits',
      'throttle:default:ip:block',
      60_000,
      10,
      60_000,
    );
  });

  it('melaporkan status terblokir', async () => {
    const redis = { eval: vi.fn().mockResolvedValue([11, 1000, 1, 30_000]) };
    const result = await new RedisThrottlerStorage(redis as never).increment(
      'ip',
      60_000,
      10,
      30_000,
      'x',
    );
    expect(result.isBlocked).toBe(true);
    expect(result.timeToBlockExpire).toBe(30);
  });
});
