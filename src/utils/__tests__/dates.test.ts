import { describe, expect, it } from 'vitest';
import {
  buildCalendarMonthGrid,
  canGoToNextMonth,
  formatWeekdayAndDate,
  getNextDayKey,
  getPreviousDayKey,
  getSelectableYears,
  parseSafeDateKey,
  selectCalendarYear,
  stepMonth,
  toDateKey,
} from '../dates';

describe('date & calendar utilities', () => {
  const today = new Date(2026, 10, 27); // Friday, 27 Nov 2026

  it('formats weekday and date in both German and English', () => {
    expect(formatWeekdayAndDate(today, 'de')).toBe('Freitag, 27.11.2026');
    expect(formatWeekdayAndDate(today, 'en')).toBe('Friday, Nov 27, 2026');
  });

  it('prevents navigating past today on daily tracking', () => {
    expect(getPreviousDayKey(today)).toBe('2026-11-26');
    expect(getNextDayKey(today, today)).toBeNull();
    expect(getNextDayKey(new Date(2026, 10, 26), today)).toBe('2026-11-27');

    // Parsing a future date key clamps back to today
    expect(toDateKey(parseSafeDateKey('2027-01-01', today))).toBe('2026-11-27');
  });

  it('never allows navigating to future months or future years in the calendar', () => {
    const nov2026 = new Date(2026, 10, 1);
    const oct2026 = new Date(2026, 9, 1);
    const dec2025 = new Date(2025, 11, 1);

    expect(canGoToNextMonth(nov2026, today)).toBe(false);
    expect(canGoToNextMonth(oct2026, today)).toBe(true);

    // Stepping forward from current month stays clamped at current month
    expect(toDateKey(stepMonth(nov2026, 1, today))).toBe('2026-11-01');
    expect(toDateKey(stepMonth(nov2026, -1, today))).toBe('2026-10-01');

    // Selecting current year while viewing December 2025 clamps to November 2026
    expect(toDateKey(selectCalendarYear(dec2025, 2026, today))).toBe('2026-11-01');
    // Selecting a future year also clamps to current year & month
    expect(toDateKey(selectCalendarYear(dec2025, 2030, today))).toBe('2026-11-01');

    const years = getSelectableYears(2024, today);
    expect(years[0]).toBe(2026);
    expect(years.every((y) => y <= 2026)).toBe(true);
  });

  it('builds a full Monday-to-Sunday calendar grid', () => {
    const grid = buildCalendarMonthGrid(new Date(2026, 10, 1));
    expect(grid.length % 7).toBe(0);
    // First cell must be Monday (getDay() === 1)
    expect(grid[0].getDay()).toBe(1);
    // Last cell must be Sunday (getDay() === 0)
    expect(grid[grid.length - 1].getDay()).toBe(0);
  });
});
