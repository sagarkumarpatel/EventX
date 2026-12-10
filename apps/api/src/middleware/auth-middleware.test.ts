import { UserRole } from '@eventx/shared-types';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createErrorHandler } from './error-handler';
import { requestIdMiddleware } from './request-id';
import { createAuthenticateMiddleware } from './authenticate';
import { requireRole } from './authorize';
import { signAccessToken } from '../shared/jwt';

const SECRET = 'test-jwt-secret-that-is-over-32-characters';
const USER_ID = '22222222-2222-4222-8222-222222222222';

function buildProtectedTestApp() {
  const app = express();
  app.use(requestIdMiddleware);

  const authenticate = createAuthenticateMiddleware(SECRET);

  app.get('/me', authenticate, (req, res) => {
    res.json({ success: true, data: req.user });
  });

  app.get('/admin-only', authenticate, requireRole(UserRole.ADMIN), (_req, res) => {
    res.json({ success: true, data: { ok: true } });
  });

  app.use(createErrorHandler(pino({ level: 'silent' }), false));
  return app;
}

describe('authenticate and requireRole middleware', () => {
  it('allows request with valid Bearer access token', async () => {
    const app = buildProtectedTestApp();
    const token = signAccessToken({ userId: USER_ID, role: UserRole.ORGANIZER }, SECRET, '15m');

    const res = await request(app).get('/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: USER_ID, role: UserRole.ORGANIZER });
  });

  it('rejects missing or malformed Authorization header with 401', async () => {
    const app = buildProtectedTestApp();

    const missing = await request(app).get('/me');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHORIZED');

    const basic = await request(app).get('/me').set('Authorization', 'Basic abc');
    expect(basic.status).toBe(401);
  });

  it('enforces RBAC roles with 403 Forbidden for unauthorized role and 200 for allowed role', async () => {
    const app = buildProtectedTestApp();
    const customerToken = signAccessToken(
      { userId: USER_ID, role: UserRole.CUSTOMER },
      SECRET,
      '15m',
    );
    const adminToken = signAccessToken({ userId: USER_ID, role: UserRole.ADMIN }, SECRET, '15m');

    const forbiddenRes = await request(app)
      .get('/admin-only')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    const okRes = await request(app)
      .get('/admin-only')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(okRes.status).toBe(200);
  });
});
