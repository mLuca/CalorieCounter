import { describe, expect, it } from 'vitest';
import { isIdleTooLong } from '../autoLock';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

describe('isIdleTooLong', () => {
  it.each([
    ['just before the limit', NOW - 5 * MINUTE + 1, false],
    ['exactly at the limit', NOW - 5 * MINUTE, true],
    ['a clock corrected by seconds', NOW + 10_000, false],
    ['a time in the future', NOW + 2 * MINUTE, true],
    ['an unknown time', null, true],
    ['a damaged time', Number.NaN, true],
  ])('%s', (_label, lastActivity, expected) => {
    expect(isIdleTooLong(lastActivity, 5, NOW)).toBe(expected);
  });
});
