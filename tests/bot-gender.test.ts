import { describe, it, expect } from 'vitest';
import { normGender, isBinaryGender } from '../src/lib/gender.js';
import { replyFor } from '../src/services/bot.js';

describe('normGender', () => {
  it('maps UI and seed spellings to one canonical value', () => {
    expect(['Man', 'male', ' M '].map(normGender)).toEqual(['male', 'male', 'male']);
    expect(['Woman', 'FEMALE'].map(normGender)).toEqual(['female', 'female']);
    expect(normGender('Non-binary')).toBe('non-binary');
    expect(normGender(null)).toBe('unspecified');
    expect(isBinaryGender('non-binary')).toBe(false);
  });
});

describe('buddy replyFor', () => {
  it('answers the topic before the greeting', () => {
    expect(replyFor('hey! what is your budget?')).toMatch(/budget|rent|15-30k|50\/50/i);
  });
  it('always returns something with an emoji', () => {
    for (const t of ['hello', 'do you cook?', 'random words', '😂']) expect(replyFor(t)).toMatch(/\p{Extended_Pictographic}/u);
  });
});
