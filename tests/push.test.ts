// Notification texts and the quiet hours for daily nudges.
import { describe, it, expect } from 'vitest';
import { pushFor, NUDGES, sendDailyNudges } from '../src/services/push.js';

describe('push', () => {
  it('uses the first name and the right page', () => {
    expect(pushFor('like', 'Priya Sharma').title).toContain('Priya ');
    expect(pushFor('match', 'Priya Sharma').url).toBe('/matches');
    expect(pushFor('message', 'Ravi K', 'x'.repeat(300)).body.length).toBe(120);
  });
  it('has friendly nudges', () => expect(NUDGES.length).toBeGreaterThanOrEqual(5));
  it('sends nothing at night (2 am India time) or without keys', async () => {
    expect(await sendDailyNudges(new Date('2026-12-03T20:30:00Z'))).toBe(0);
  });
});
