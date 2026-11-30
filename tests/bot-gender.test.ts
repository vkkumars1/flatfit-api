import { describe, it, expect } from 'vitest';
import { normGender, isBinaryGender } from '../src/lib/gender.js';
import { composeReply, isHinglish } from '../src/services/bot.js';

const facts = { first: 'Arjun', job: 'Backend developer', city: 'Pune', cooking: true, pets: false, early: true };
const replyFor = (t: string) => composeReply(t, facts).join(' ');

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
  it('never uses em dashes', () => {
    for (let i = 0; i < 50; i++) expect(replyFor('hey, what is your budget and do you cook?')).not.toMatch(/[—–]/);
  });
  it('always returns something with an emoji', () => {
    for (const t of ['hello', 'do you cook?', 'random words', '😂']) expect(replyFor(t)).toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('language mirroring', () => {
  it('detects Hinglish vs English', () => {
    expect(isHinglish('kya haal hai bhai')).toBe(true);
    expect(isHinglish('tum khana banate ho?')).toBe(true);
    expect(isHinglish('do you cook?')).toBe(false);
    expect(isHinglish('what is your budget?')).toBe(false);
  });
  it('replies in Hinglish with gendered verbs resolved', () => {
    const female = { ...facts, female: true };
    for (let i = 0; i < 30; i++) {
      const r = composeReply('yaar tum khana banati ho kya?', female).join(' ');
      expect(r).not.toMatch(/\b[a-z]+\/[a-z]+\b/i);         // no "karta/karti" leftovers
      expect(r).toMatch(/hai|hoon|yaar|mujhe|main|tum|kar|bana|order/i);
    }
  });
});
