import { UserRole } from '@eventx/shared-types';
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { UnauthorizedError } from './errors';
import { signAccessToken, verifyAccessToken } from './jwt';

const SECRET = 'test-jwt-secret-that-is-over-32-characters';
const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('JWT access token helpers', () => {
  it('signs and verifies a valid access token', () => {
    const token = signAccessToken({ userId: USER_ID, role: UserRole.CUSTOMER }, SECRET, '15m');
    const decoded = verifyAccessToken(token, SECRET);

    expect(decoded).toEqual({
      sub: USER_ID,
      role: UserRole.CUSTOMER,
      type: 'access',
    });
  });

  it('rejects tokens signed with wrong secret', () => {
    const token = signAccessToken({ userId: USER_ID, role: UserRole.ADMIN }, SECRET, '15m');
    expect(() => verifyAccessToken(token, 'wrong-secret-over-32-characters-long')).toThrow(
      UnauthorizedError,
    );
  });

  it('rejects expired tokens', () => {
    const expired = jwt.sign({ sub: USER_ID, role: UserRole.CUSTOMER, type: 'access' }, SECRET, {
      algorithm: 'HS256',
      expiresIn: '-1s',
    });
    expect(() => verifyAccessToken(expired, SECRET)).toThrow(UnauthorizedError);
  });

  it('rejects tokens with invalid or missing claims', () => {
    const invalidClaims = jwt.sign(
      { sub: 'not-a-uuid', role: 'CUSTOMER', type: 'refresh' },
      SECRET,
      {
        algorithm: 'HS256',
        expiresIn: '5m',
      },
    );
    expect(() => verifyAccessToken(invalidClaims, SECRET)).toThrow(UnauthorizedError);
  });
});
