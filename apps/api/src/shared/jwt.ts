import { UserRole } from '@eventx/shared-types';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { UnauthorizedError } from './errors';

const accessTokenPayloadSchema = z.object({
  sub: z.string().uuid(),
  role: z.nativeEnum(UserRole),
  type: z.literal('access'),
});

export type AccessTokenPayload = z.infer<typeof accessTokenPayloadSchema>;

export function signAccessToken(
  input: { userId: string; role: UserRole },
  secret: string,
  expiresIn: string,
): string {
  const payload: AccessTokenPayload = {
    sub: input.userId,
    role: input.role,
    type: 'access',
  };

  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn: expiresIn as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string, secret: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
    });

    const parsed = accessTokenPayloadSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new UnauthorizedError('Invalid access token claims');
    }

    return parsed.data;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    throw new UnauthorizedError('Invalid or expired access token');
  }
}
