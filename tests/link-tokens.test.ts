// Emailed link tokens: a reset link dies once the password changes, and links cannot be swapped between purposes.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { signLink, verifyLink, linkSubject } from '../src/lib/jwt.js';
import { accountEmailFor } from '../src/services/email.js';
import { buildApp } from '../src/app.js';

describe('link tokens', () => {
  it('verifies with the same fingerprint and purpose', () => {
    const t = signLink('u1', 'reset', 'hashA', '30m');
    expect(linkSubject(t)).toBe('u1');
    expect(() => verifyLink(t, 'reset', 'hashA')).not.toThrow();
  });
  it('a reset link stops working after the password changes', () => {
    const t = signLink('u1', 'reset', 'hashA', '30m');
    expect(() => verifyLink(t, 'reset', 'hashB')).toThrow();
  });
  it('a verify link cannot be used as a reset link', () => {
    const t = signLink('u1', 'verify', 'a@b.com', '3d');
    expect(() => verifyLink(t, 'reset', 'a@b.com')).toThrow();
  });
  it('emails link to the right page and escape the name', () => {
    const { html } = accountEmailFor('reset', '<b>Eve</b>', 'tok');
    expect(html).toContain('/account/reset?token=tok');
    expect(html).not.toContain('<b>Eve');
  });
  it('rejects a junk reset token with 400', async () => {
    const res = await request(buildApp())
      .post('/auth/password/reset')
      .send({ token: 'x'.repeat(40), password: 'secret123' });
    expect(res.status).toBe(400);
  });
});
