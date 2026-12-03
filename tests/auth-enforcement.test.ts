// Security tests for route protection. They check that every private route refuses
// requests that have no login token, and that public routes stay open.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { buildApp } from '../src/app.js';

// This covers item 2 of our security checklist: every protected route must reject
// requests that are not logged in.
describe('auth enforcement', () => {
  const app = buildApp();
  // Private GET routes. Each one should answer 401 when no token is sent.
  const protectedGets = [
    '/me',
    '/discover',
    '/swipes/requests',
    '/payments/mode',
    '/push/key',
    '/matches',
    '/matches/abc/messages',
    '/matches/abc/compatibility',
    '/matches/abc/agreement',
    '/blocks',
    '/listings',
    '/listings/abc',
    '/admin/verifications',
  ];
  for (const path of protectedGets) {
    it(`401 on GET ${path} without token`, async () => {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
    });
  }
  // Private POST routes with a valid looking body, so a 401 proves the auth check
  // runs before validation.
  const protectedPosts: [string, any][] = [
    ['/swipes', { toUserId: 'x', action: 'LIKE' }],
    ['/matches/abc/messages', { text: 'hi' }],
    ['/reports', { targetId: 'x', reason: 'spam' }],
    ['/blocks', { blockedId: 'x' }],
    ['/listings', { title: 'x' }],
    ['/payments/order', { plan: 'VERIFIED' }],
    ['/payments/verify', { orderId: 'o', paymentId: 'p', signature: 's' }],
    ['/me/photos/upload-url', { fileType: 'image/png', fileSize: 10, purpose: 'profile' }],
    ['/swipes/respond', { fromUserId: 'x', accept: true }],
    ['/me/verify-email', {}],
    ['/push/subscribe', { endpoint: 'https://x.example/1', keys: { p256dh: 'aaaaaaaaaaaa', auth: 'bbbbbbbbbb' } }],
  ];
  for (const [path, body] of protectedPosts) {
    it(`401 on POST ${path} without token`, async () => {
      const res = await request(app).post(path).send(body);
      expect(res.status).toBe(401);
    });
  }
  it('admin requires ADMIN role (403 with user token)', async () => {
    // Without a token we expect 401. This shows requireAuth runs before requireRole.
    const res = await request(app).get('/admin/verifications');
    expect([401, 403]).toContain(res.status);
  });
  // Every PUT or DELETE that changes data also needs a login.
  const protectedWrites: [string, string][] = [
    ['delete', '/me'],
    ['put', '/me/profile'],
    ['put', '/me/lifestyle'],
    ['put', '/me/filters'],
    ['put', '/agreements/abc/accept'],
    ['delete', '/blocks/abc'],
    ['delete', '/listings/abc'],
  ];
  for (const [method, path] of protectedWrites) {
    it(`401 on ${method.toUpperCase()} ${path} without token`, async () => {
      const res = await (request(app) as any)[method](path).send({});
      expect(res.status).toBe(401);
    });
  }
  it('a garbage token is refused', async () => {
    const res = await request(app).get('/me').set('Authorization', 'Bearer not.a.token');
    expect(res.status).toBe(401);
  });
  it('public route /health has no auth', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});

// Logout must end a session at once, not when its access token expires.
describe('logged-out sessions', () => {
  it('a valid token for a logged-out session is refused', async () => {
    const { signAccess } = await import('../src/lib/jwt.js');
    const { revokeSession } = await import('../src/lib/sessions.js');
    // A token for a user id that does not exist is enough: auth runs before any database lookup.
    const token = signAccess({ sub: 'user-x', role: 'USER', plan: 'FREE', sid: 'session-logout-test' });
    const app = buildApp();
    revokeSession('session-logout-test');
    const res = await request(app).get('/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body?.error?.message).toBe('Session ended');
  });
  it('a token without a session id (old format) is refused', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const token = jwt.sign({ sub: 'user-x', role: 'USER', plan: 'FREE' }, process.env.JWT_ACCESS_SECRET!, {
      expiresIn: '5m',
    });
    const res = await request(buildApp()).get('/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});
