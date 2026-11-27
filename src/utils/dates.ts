import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from 'date-fns';
import { de, enUS } from 'date-fns/locale';
import type { Language } from '../types/models';

export function getDateLocale(language: Language) {
  return language === 'de' ? de : enUS;
}

/**
 * Formats a `Date` as a local `YYYY-MM-DD` storage/route key.
 */
export function toDateKey(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

/**
 * Returns today's local calendar date normalized to midnight.
 */
export function getToday(referenceDate: Date = new Date()): Date {
  return startOfDay(referenceDate);
}

/**
 * Safely parses a `YYYY-MM-DD` route key into a local Date, clamping future dates
 * to today so users never navigate past the current date.
 */
export function parseSafeDateKey(
  dateKey: string | undefined,
  today: Date = getToday(),
): Date {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return today;
  }
  const parsed = startOfDay(parseISO(dateKey));
  if (Number.isNaN(parsed.getTime())) {
    return today;
  }
  return isAfter(parsed, today) ? today : parsed;
}

/**
 * Formats a date with weekday and full localized date (e.g., "Freitag, 27.11.2026" or "Friday, Nov 27, 2026").
 */
export function formatWeekdayAndDate(date: Date, language: Language): string {
  const locale = getDateLocale(language);
  const pattern = language === 'de' ? 'EEEE, dd.MM.yyyy' : 'EEEE, MMM d, yyyy';
  return format(date, pattern, { locale });
}

export function formatMonthName(date: Date, language: Language): string {
  return format(date, 'MMMM', { locale: getDateLocale(language) });
}

export function getPreviousDayKey(date: Date): string {
  return toDateKey(subDays(date, 1));
}

export function getNextDayKey(date: Date, today: Date = getToday()): string | null {
  const next = startOfDay(addDays(date, 1));
  if (isAfter(next, today)) {
    return null;
  }
  return toDateKey(next);
}

export function isFutureDate(date: Date, today: Date = getToday()): boolean {
  return isAfter(startOfDay(date), startOfDay(today));
}

/**
 * Checks whether the calendar view can advance one month forward without entering the future.
 */
export function canGoToNextMonth(viewMonth: Date, today: Date = getToday()): boolean {
  const nextMonthStart = startOfMonth(addMonths(viewMonth, 1));
  const currentMonthStart = startOfMonth(today);
  return !isAfter(nextMonthStart, currentMonthStart);
}

export function stepMonth(
  viewMonth: Date,
  delta: -1 | 1,
  today: Date = getToday(),
): Date {
  if (delta === -1) {
    return startOfMonth(subMonths(viewMonth, 1));
  }
  const next = startOfMonth(addMonths(viewMonth, 1));
  const currentMonthStart = startOfMonth(today);
  return isAfter(next, currentMonthStart) ? currentMonthStart : next;
}

/**
 * Switches the calendar view to a selected year while clamping the month so
 * the resulting year+month is never in the future.
 */
export function selectCalendarYear(
  viewMonth: Date,
  year: number,
  today: Date = getToday(),
): Date {
  const clampedYear = Math.min(year, today.getFullYear());
  const candidate = startOfMonth(new Date(clampedYear, viewMonth.getMonth(), 1));
  const currentMonthStart = startOfMonth(today);
  return isAfter(candidate, currentMonthStart) ? currentMonthStart : candidate;
}

/**
 * Generates a list of selectable years from the earliest tracked year (or 2020) up to today's year.
 */
export function getSelectableYears(
  earliestTrackedYear?: number,
  today: Date = getToday(),
): number[] {
  const currentYear = today.getFullYear();
  const minYear = Math.min(earliestTrackedYear ?? currentYear - 5, currentYear - 5);
  const years: number[] = [];
  for (let y = currentYear; y >= minYear; y--) {
    years.push(y);
  }
  return years;
}

/**
 * Builds the 6-row / full-week calendar grid starting on Monday (German ISO standard).
 */
export function buildCalendarMonthGrid(viewMonth: Date): Date[] {
  const monthStart = startOfMonth(viewMonth);
  const monthEnd = endOfMonth(viewMonth);
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  return eachDayOfInterval({ start: gridStart, end: gridEnd });
}

/**
 * Returns localized short weekday labels starting on Monday (Mo..So / Mon..Sun).
 */
export function getWeekdayHeaders(language: Language): string[] {
  const locale = getDateLocale(language);
  const monday = startOfWeek(new Date(2026, 0, 5), { weekStartsOn: 1 });
  return Array.from({ length: 7 }, (_, idx) =>
    format(addDays(monday, idx), 'EEEEEE', { locale }),
  );
}

export { isSameDay, isSameMonth };
