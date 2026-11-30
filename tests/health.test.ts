// Test for the /health endpoint, which uptime checks and deploy scripts call.
import { describe, it, expect } from 'vitest';
import request from 'supertest';

// A small self-contained check. It needs no database, it only proves the route exists
// and returns the expected fields.
describe('GET /health', () => {
  it('returns ok shape', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = buildApp();
    const r = await request(app).get('/health');
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty('status', 'ok');
    expect(r.body).toHaveProperty('db');
    expect(r.body).toHaveProperty('time');
  });
});
