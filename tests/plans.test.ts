// Tests for swipe packs, the Unlimited plan, boosts, payment signatures and demo matches.

import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  quotaFrom,
  boostQuotaFrom,
  hasUnlimited,
  effectivePlan,
  nextPlanExpiry,
  PLAN_PERIOD_MS,
  PLAN_GRANTS,
  FREE_DAILY_SWIPES,
  FREE_DAILY_BOOSTS,
} from '../src/lib/limits.js';
import { safeEqualHex, PLAN_PRICES } from '../src/services/payments.js';
import { isMilestoneSwipe, firstDemoMatchAt } from '../src/services/bot.js';

const now = new Date('2026-12-01T10:00:00Z');
const later = new Date(now.getTime() + 1000);
const earlier = new Date(now.getTime() - 1000);

describe('swipe quota', () => {
  it('free users get 10 a day, then bonus swipes', () => {
    expect(quotaFrom({ unlimited: false, recentCount: 0, bonusSwipes: 0 }).left).toBe(FREE_DAILY_SWIPES);
    expect(quotaFrom({ unlimited: false, recentCount: 10, bonusSwipes: 0 }).left).toBe(0);
    const pack = quotaFrom({ unlimited: false, recentCount: 10, bonusSwipes: 40 });
    expect(pack).toEqual({ freeLeft: 0, bonusLeft: 40, left: 40 });
    expect(quotaFrom({ unlimited: false, recentCount: 3, bonusSwipes: 40 }).left).toBe(47);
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

describe('demo matches', () => {
  it('first at swipe 3 or 4 (fixed per user), then every 10th', () => {
    const first = firstDemoMatchAt('user-abc');
    expect([3, 4]).toContain(first);
    expect(firstDemoMatchAt('user-abc')).toBe(first);
    const hits = Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => isMilestoneSwipe(n, 'user-abc'));
    expect(hits).toEqual([first, 10, 20, 30]);
    expect(isMilestoneSwipe(0, 'user-abc')).toBe(false);
  });
});

describe('boosts', () => {
  it('2 free per day, then bought boosts', () => {
    expect(FREE_DAILY_BOOSTS).toBe(2);
    expect(boostQuotaFrom({ recentBoosts: 0, bonusBoosts: 0 }).left).toBe(2);
    expect(boostQuotaFrom({ recentBoosts: 2, bonusBoosts: 0 }).left).toBe(0);
    expect(boostQuotaFrom({ recentBoosts: 2, bonusBoosts: 4 })).toEqual({
      freeLeft: 0,
      bonusLeft: 4,
      left: 4,
    });
  });
  it('boost packs give 2, 4 and 8 boosts for Rs 49, 89 and 149', () => {
    expect([
      PLAN_GRANTS.BOOSTS_2.bonusBoosts,
      PLAN_GRANTS.BOOSTS_4.bonusBoosts,
      PLAN_GRANTS.BOOSTS_8.bonusBoosts,
    ]).toEqual([2, 4, 8]);
    expect([PLAN_PRICES.BOOSTS_2, PLAN_PRICES.BOOSTS_4, PLAN_PRICES.BOOSTS_8]).toEqual([4900, 8900, 14900]);
    expect(PLAN_GRANTS.VERIFIED.bonusSwipes).toBe(40);
  });
});

describe('agreement rules', () => {
  it('same rules in any order do not count as a change', async () => {
    const { sameRules } = await import('../src/controllers/agreement.js');
    expect(sameRules(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameRules(['a'], ['a', 'b'])).toBe(false);
    expect(sameRules(null, ['a'])).toBe(false);
  });
});

describe('demo mode switch (DEMO_USERS)', () => {
  it('is on for everyone by default and only for listed emails otherwise', async () => {
    const { env } = await import('../src/config/env.js');
    const { demoOn } = await import('../src/services/bot.js');
    const before = env.DEMO_USERS;
    try {
      env.DEMO_USERS = 'all';
      expect(demoOn('anyone@example.com')).toBe(true);
      env.DEMO_USERS = 'interview@example.com, other@example.com';
      expect(demoOn('Interview@Example.com')).toBe(true);
      expect(demoOn('real@example.com')).toBe(false);
      expect(demoOn(null)).toBe(false);
    } finally {
      env.DEMO_USERS = before;
    }
  });
});

describe('match request emails and demo requests', () => {
  it('builds a like email and a match email with the first names only', async () => {
    const { emailFor } = await import('../src/services/email.js');
    const like = emailFor('like', 'Aman Verma', 'Rahul <b>Singh');
    expect(like.subject).toBe('Rahul wants to match with you on FlatFit');
    expect(like.html).toContain('Hi Aman,');
    expect(like.html).toContain('/discover');
    expect(emailFor('match', 'Aman', 'Rahul').html).toContain('/matches');
    // Names are escaped before they go into the HTML.
    expect(emailFor('like', 'A', '<i>x').html).not.toContain('<i>x');
  });

  it('reads the sender name and address from EMAIL_FROM', async () => {
    const { parseSender } = await import('../src/services/email.js');
    expect(parseSender('FlatFit <hello@site.com>')).toEqual({ name: 'FlatFit', email: 'hello@site.com' });
    expect(parseSender('me@gmail.com')).toEqual({ name: 'FlatFit', email: 'me@gmail.com' });
  });

  it('sends a demo request on swipe 2, 7, 17, never on a demo match swipe', async () => {
    const { isDemoRequestSwipe, isMilestoneSwipe } = await import('../src/services/bot.js');
    expect([1, 2, 3, 7, 10, 17, 20].map(isDemoRequestSwipe)).toEqual([false, true, false, true, false, true, false]);
    for (let n = 1; n <= 60; n++) expect(isDemoRequestSwipe(n) && isMilestoneSwipe(n, 'abc')).toBe(false);
  });
});

describe('test and live payment modes', () => {
  it('uses live keys only for non-demo accounts, and only once live keys exist', async () => {
    const { env } = await import('../src/config/env.js');
    const pay = await import('../src/services/payments.js');
    const before = { ...env };
    try {
      env.RAZORPAY_LIVE_KEY_ID = '';
      env.RAZORPAY_LIVE_KEY_SECRET = '';
      expect(pay.payModeFor('someone@gmail.com')).toBe('test');
      env.RAZORPAY_LIVE_KEY_ID = 'rzp_live_x';
      env.RAZORPAY_LIVE_KEY_SECRET = 'live_secret';
      env.TEST_PAYMENT_USERS = 'Owner@Gmail.com';
      expect(pay.payModeFor('someone@gmail.com')).toBe('live');
      expect(pay.payModeFor('kabir@flatfit.app')).toBe('test');
      expect(pay.payModeFor('owner@gmail.com')).toBe('test');
      // A made-up flatfit.app address is not a demo account.
      expect(pay.payModeFor('hacker@flatfit.app')).toBe('live');
      expect(pay.payModeFor(null)).toBe('live');
    } finally {
      Object.assign(env, before);
    }
  });

  it('checks each signature with the secret of its own mode only', async () => {
    const { env } = await import('../src/config/env.js');
    const pay = await import('../src/services/payments.js');
    const before = { ...env };
    try {
      env.RAZORPAY_KEY_SECRET = 'test_secret';
      env.RAZORPAY_LIVE_KEY_SECRET = 'live_secret';
      env.RAZORPAY_WEBHOOK_SECRET = 'test_hook';
      env.RAZORPAY_LIVE_WEBHOOK_SECRET = 'live_hook';
      const sign = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('hex');
      const testSig = sign('test_secret', 'order_1|pay_1');
      const liveSig = sign('live_secret', 'order_1|pay_1');
      expect(pay.verifyCheckoutSignature('order_1', 'pay_1', testSig, 'test')).toBe(true);
      expect(pay.verifyCheckoutSignature('order_1', 'pay_1', liveSig, 'live')).toBe(true);
      // A test signature can never confirm a live order, and the other way round.
      expect(pay.verifyCheckoutSignature('order_1', 'pay_1', testSig, 'live')).toBe(false);
      expect(pay.verifyCheckoutSignature('order_1', 'pay_1', liveSig, 'test')).toBe(false);
      // Webhooks: the signature says which mode sent it.
      expect(pay.webhookMode('{"a":1}', sign('test_hook', '{"a":1}'))).toBe('test');
      expect(pay.webhookMode('{"a":1}', sign('live_hook', '{"a":1}'))).toBe('live');
      expect(pay.webhookMode('{"a":1}', sign('wrong', '{"a":1}'))).toBe(null);
      // A mode without a secret never passes.
      env.RAZORPAY_LIVE_KEY_SECRET = '';
      expect(pay.verifyCheckoutSignature('order_1', 'pay_1', sign('', 'order_1|pay_1'), 'live')).toBe(false);
    } finally {
      Object.assign(env, before);
    }
  });
});
