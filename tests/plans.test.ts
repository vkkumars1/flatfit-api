// Tests for swipe packs, the Unlimited plan, payment signatures and the every-10-swipes demo match.

import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  quotaFrom,
  hasUnlimited,
  effectivePlan,
  nextPlanExpiry,
  PLAN_PERIOD_MS,
  FREE_DAILY_SWIPES,
} from '../src/lib/limits.js';
import { safeEqualHex } from '../src/services/payments.js';
import { isMilestoneSwipe } from '../src/services/bot.js';

const now = new Date('2026-12-01T10:00:00Z');
const later = new Date(now.getTime() + 1000);
const earlier = new Date(now.getTime() - 1000);

describe('swipe quota', () => {
  it('free users get 10 a day, then bonus swipes', () => {
    expect(quotaFrom({ unlimited: false, recentCount: 0, bonusSwipes: 0 }).left).toBe(FREE_DAILY_SWIPES);
    expect(quotaFrom({ unlimited: false, recentCount: 10, bonusSwipes: 0 }).left).toBe(0);
    const pack = quotaFrom({ unlimited: false, recentCount: 10, bonusSwipes: 100 });
    expect(pack).toEqual({ freeLeft: 0, bonusLeft: 100, left: 100 });
    expect(quotaFrom({ unlimited: false, recentCount: 3, bonusSwipes: 100 }).left).toBe(107);
  });
  it('unlimited users have no limit', () => {
    expect(quotaFrom({ unlimited: true, recentCount: 50, bonusSwipes: 0 }).left).toBeNull();
  });
});

describe('plans', () => {
  it('Unlimited lasts until its end date; no end date means forever (demo accounts)', () => {
    expect(hasUnlimited({ plan: 'BOOST', planExpiresAt: later }, now)).toBe(true);
    expect(hasUnlimited({ plan: 'BOOST', planExpiresAt: earlier }, now)).toBe(false);
    expect(hasUnlimited({ plan: 'BOOST', planExpiresAt: null }, now)).toBe(true);
    expect(hasUnlimited({ plan: 'VERIFIED', planExpiresAt: null }, now)).toBe(false);
  });
  it('an ended Unlimited plan shows as the Verified badge', () => {
    expect(effectivePlan({ plan: 'BOOST', planExpiresAt: earlier }, now)).toBe('VERIFIED');
    expect(effectivePlan({ plan: 'FREE', planExpiresAt: null }, now)).toBe('FREE');
  });
  it('buying Unlimited again adds 30 days to the current end, or starts from now', () => {
    expect(nextPlanExpiry(null, now).getTime()).toBe(now.getTime() + PLAN_PERIOD_MS);
    expect(nextPlanExpiry(earlier, now).getTime()).toBe(now.getTime() + PLAN_PERIOD_MS);
    expect(nextPlanExpiry(later, now).getTime()).toBe(later.getTime() + PLAN_PERIOD_MS);
  });
});

describe('payment signatures', () => {
  it('accepts the right signature and rejects wrong or short ones without throwing', () => {
    const sig = createHmac('sha256', 'secret').update('order_1|pay_1').digest('hex');
    expect(safeEqualHex(sig, sig)).toBe(true);
    expect(safeEqualHex(sig, sig.replace(/.$/, sig.endsWith('a') ? 'b' : 'a'))).toBe(false);
    expect(safeEqualHex(sig, 'short')).toBe(false);
  });
});

describe('every 10th swipe is a demo match', () => {
  it('fires on 10, 20, 30 only', () => {
    expect([1, 9, 10, 11, 19, 20, 30].map(isMilestoneSwipe)).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
      true,
    ]);
    expect(isMilestoneSwipe(0)).toBe(false);
  });
});
