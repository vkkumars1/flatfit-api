// Tests for city names: spelling variants map to one city, and every city has local details.

import { describe, it, expect } from 'vitest';
import { normalizeCity, cityInfo, CITY_INFO } from '../src/lib/cities.js';

describe('cities', () => {
  it('maps spellings and case to one name', () => {
    expect(normalizeCity(' bengaluru ')).toBe('Bangalore');
    expect(normalizeCity('Gurgaon')).toBe('Gurugram');
    expect(normalizeCity('new  delhi')).toBe('Delhi');
    expect(normalizeCity('pune')).toBe('Pune');
    expect(normalizeCity('all')).toBe('ALL');
  });
  it('keeps an unknown city as typed', () => {
    expect(normalizeCity('Shimla')).toBe('Shimla');
    expect(cityInfo('Shimla')).toBeNull();
  });
  it('every city has areas and offices', () => {
    for (const [name, info] of Object.entries(CITY_INFO)) {
      expect(info.areas.length, name).toBeGreaterThan(2);
      expect(info.offices.length, name).toBeGreaterThan(2);
    }
  });
});
