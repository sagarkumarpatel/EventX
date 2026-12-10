import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

export async function hashPassword(plainPassword: string, rounds: number): Promise<string> {
  return bcrypt.hash(plainPassword, rounds);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
