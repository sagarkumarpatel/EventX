import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashPassword, hashToken, verifyPassword } from './crypto';

describe('crypto helpers', () => {
  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass!123', 4);
    expect(hash).not.toBe('StrongPass!123');
    expect(hash.startsWith('$2')).toBe(true);

    await expect(verifyPassword('StrongPass!123', hash)).resolves.toBe(true);
    await expect(verifyPassword('WrongPass!123', hash)).resolves.toBe(false);
  });

  it('generates unique opaque tokens and deterministic SHA-256 hashes', () => {
    const tokenA = generateOpaqueToken();
    const tokenB = generateOpaqueToken();

    expect(tokenA).toHaveLength(64);
    expect(tokenB).toHaveLength(64);
    expect(tokenA).not.toBe(tokenB);

    const hash1 = hashToken(tokenA);
    const hash2 = hashToken(tokenA);
    expect(hash1).toHaveLength(64);
    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(tokenA);
  });
});
