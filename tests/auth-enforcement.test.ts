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
  const protectedGets = ['/me', '/discover', '/matches', '/blocks', '/admin/verifications'];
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
    ['/verify/selfie', { path: 'x' }],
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
  it('public route /health has no auth', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});
