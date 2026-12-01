// Tests for the login routes: bad input gets a validation error, the old phone and Firebase
// login routes are gone, and /me needs a login.
import { describe, it, expect } from 'vitest';
import request from 'supertest';

describe('auth route shapes', () => {
  it('rejects a bad email on sign in', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = buildApp();
    const r = await request(app).post('/auth/email/signin').send({ email: 'not-an-email', password: 'x' });
    expect(r.status).toBe(400);
    expect(r.body?.error?.code).toBe('VALIDATION_ERROR');
  });

  it('the old phone OTP and Firebase login routes no longer exist', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = buildApp();
    for (const path of ['/auth/send-otp', '/auth/verify-otp', '/auth/firebase-verify']) {
      const r = await request(app)
        .post(path)
        .send({ phone: '+919999999999', otp: '123456', idToken: 'x'.repeat(20) });
      // Unknown routes are refused by the login check before 'not found', so 401 or 404 both mean gone.
      expect([401, 404], path).toContain(r.status);
    }
  });

  it('Continue with Google answers 503 when no Google client id is set, and rejects a bad body', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = buildApp();
    expect(
      (
        await request(app)
          .post('/auth/google')
          .send({ credential: 'x'.repeat(200) })
      ).status,
    ).toBe(503);
    expect((await request(app).post('/auth/google').send({})).status).toBe(400);
  });

  it('rejects unauth on /me', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = buildApp();
    const r = await request(app).get('/me');
    expect(r.status).toBe(401);
  });
});
