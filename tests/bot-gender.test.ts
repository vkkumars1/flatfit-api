// Tests for gender normalization and the rule-based demo flatmate chat. They check
// language detection, that each common flat question gets answered, and that replies
// read naturally (right language, correct Hindi verb forms, no dash characters).
import { describe, it, expect } from 'vitest';
import { normGender, isBinaryGender } from '../src/lib/gender.js';
import { composeChatReply, isHinglish, lifeOf, type Persona } from '../src/services/chat-engine.js';

// Two sample demo personas: Neel (male, has a flat) and Sneha (female, looking for one).
const neel: Persona = {
  first: 'Neel',
  female: false,
  city: 'Gurugram',
  job: 'Mechanical engineer',
  hasFlat: true,
  cooking: true,
  pets: false,
  smoking: false,
  drinking: false,
  early: true,
  cleanliness: 4,
  guests: 2,
  veg: true,
  budgetMin: 15000,
  budgetMax: 30000,
  seed: 42,
};
const sneha: Persona = {
  ...neel,
  first: 'Sneha',
  female: true,
  job: 'Software engineer',
  hasFlat: false,
  seed: 7,
};
// Helpers that build a reply with a fixed clock hour. rand is pinned to 0.99 so there
// are no random typos or follow-ups and the output is the same every run.
const reply = (t: string, p = neel, hour = 14) => composeChatReply(t, p, { hour, rand: () => 0.99 }); // rand 0.99: no typos/follow-ups, deterministic
const text = (t: string, p = neel, hour = 14) => reply(t, p, hour).lines.join(' ');

describe('normGender', () => {
  it('maps UI and seed spellings to one canonical value', () => {
    expect(['Man', 'male', ' M '].map(normGender)).toEqual(['male', 'male', 'male']);
    expect(['Woman', 'FEMALE'].map(normGender)).toEqual(['female', 'female']);
    expect(normGender('Non-binary')).toBe('non-binary');
    expect(normGender(null)).toBe('unspecified');
    expect(isBinaryGender('non-binary')).toBe(false);
  });
});

describe('language detection', () => {
  it('detects Hinglish vs English', () => {
    for (const t of [
      'kya haal hai bhai',
      'tum khana banate ho?',
      'kya krte ho',
      'kitna budget hain',
      'kya kr rhe ho',
    ])
      expect(isHinglish(t)).toBe(true);
    for (const t of ['do you cook?', 'what is your budget?', 'where is your office', 'hey'])
      expect(isHinglish(t)).toBe(false);
  });
});

describe('demo flatmate answers every kind of flat conversation', () => {
  // [message, intent we expect to be answered]
  const cases: [string, string][] = [
    ['what do you do?', 'job'],
    ['kya krte ho', 'job'],
    ['which company?', 'company'],
    ['what are you doing', 'doing_now'],
    ['kya kr rhe ho', 'doing_now'],
    ['how are you?', 'how_are_you'],
    ['kaise ho', 'how_are_you'],
    ['what is your budget?', 'budget'],
    ['kitna budget hain', 'budget'],
    ['how much is the rent', 'budget'],
    ['where is your office', 'office'],
    ['office kahan hai', 'office'],
    ['do you wfh', 'wfh'],
    ['how big is the flat', 'flat'],
    ['flat kaisa hai', 'flat'],
    ['which area is it in', 'area'],
    ['is there wifi and ac?', 'amenities'],
    ['is there a maid', 'maid'],
    ['how much is the deposit', 'deposit'],
    ['any brokerage?', 'broker'],
    ['electricity bill?', 'bills'],
    ['when can I move in', 'move'],
    ['kab shift kar sakte hai', 'move'],
    ['lease kitne ka hai', 'lease'],
    ['can we meet this weekend', 'visit'],
    ['send pics of the flat', 'photos'],
    ['where are you from?', 'hometown'],
    ['kahan se ho', 'hometown'],
    ['do you cook?', 'food'],
    ['tum khana banate ho?', 'food'],
    ['are you veg?', 'diet'],
    ['how clean are you', 'clean'],
    ['what is your routine', 'schedule'],
    ['gym jaate ho?', 'gym'],
    ['what do you do on weekends', 'weekend'],
    ['do you smoke', 'smoke'],
    ['do you drink', 'drink'],
    ['friends coming over ok?', 'guests'],
    ['do you have pets', 'pets'],
    ['are you a bot?', 'bot'],
    ['thanks!', 'thanks'],
    ['ok bye', 'bye'],
  ];
  it.each(cases)('"%s" -> %s', (message, intent) => {
    const r = reply(message);
    expect(r.intents).toContain(intent);
    expect(r.lines.length).toBeGreaterThan(0);
  });

  it('replies in the language it was asked in', () => {
    expect(text('kitna budget hain')).toMatch(/budget|share|rent|hai/);
    expect(text('kitna budget hain')).toMatch(/\b(hai|hoon|ka|se|mein)\b/);
    expect(text('what is your budget?')).not.toMatch(/\b(hai|hoon|mein)\b/);
  });

  it('time-of-day aware "what are you doing"', () => {
    expect(text('kya kr rhe ho', neel, 7)).toMatch(/gym|utha|chai/);
    expect(text('kya kr rhe ho', neel, 11)).toMatch(/office|meeting/);
    expect(text('what are you doing', neel, 23)).toMatch(/netflix|chill/);
  });

  it('resolves gendered Hindi verbs, never leaves "karta/karti"', () => {
    for (const p of [neel, sneha])
      for (const m of [
        'kya kr rhe ho',
        'tum khana banate ho?',
        'safai kaisi hai',
        'kaise ho',
        'routine kya hai',
      ]) {
        for (let i = 0; i < 20; i++)
          expect(composeChatReply(m, p, { hour: 20 }).lines.join(' ')).not.toMatch(/\b[a-z]+\/[a-z]+\b/i);
      }
    expect(text('kaise ho', sneha)).toMatch(/gayi|hoon/);
  });

  it('never uses em or en dashes', () => {
    for (let i = 0; i < 200; i++) {
      const m = [
        'hey what do you do and what is your budget?',
        'kya krte ho aur kitna budget hai',
        'flat kaisa hai',
        'random words here',
      ][i % 4]!;
      expect(composeChatReply(m, i % 2 ? neel : sneha).lines.join(' ')).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('keeps facts consistent within a persona', () => {
    const life = lifeOf(neel);
    expect(text('where is your office')).toContain(life.office);
    expect(text('which company?')).toContain(life.company);
    expect(lifeOf(neel)).toEqual(life);
  });

  it('a repeated question gets acknowledged instead of a robotic repeat', () => {
    // Mark "budget" as already answered and use a low rand so the "like I said" path is picked.
    const r = composeChatReply('what is your budget?', neel, {
      answered: new Set(['budget']),
      rand: () => 0.1,
      hour: 14,
    });
    expect(r.lines.join(' ')).toMatch(/like I said/);
  });
});
