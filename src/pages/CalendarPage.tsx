import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { startOfMonth } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { getDayCalorieStatus } from '../services/nutrition';
import {
  buildCalendarMonthGrid,
  canGoToNextMonth,
  formatMonthName,
  formatWeekdayAndDate,
  getSelectableYears,
  getWeekdayHeaders,
  isFutureDate,
  isSameDay,
  isSameMonth,
  parseSafeDateKey,
  selectCalendarYear,
  stepMonth,
  toDateKey,
} from '../utils/dates';

/**
 * Calendar Page (`calendar-page`).
 *
 * - Shows current weekday and date, month navigation arrows (never into the future),
 *   and a clickable year dropdown (present year or earlier).
 * - Displays the month visually: green for days within calorie limit, red for days
 *   over limit, and unmarked for days with no entries.
 * - Clicking any past/present day navigates to `daily-tracking-page` for that date.
 */
export function CalendarPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, today, playSound } = useApp();

  const initialDate = parseSafeDateKey(searchParams.get('date') ?? undefined, today);
  const [viewMonth, setViewMonth] = useState<Date>(() => startOfMonth(initialDate));

  const earliestTrackedYear = useMemo(() => {
    if (!profile) return undefined;
    const years = Object.keys(profile.logs)
      .map((k) => Number(k.slice(0, 4)))
      .filter((y) => Number.isFinite(y));
    return years.length > 0 ? Math.min(...years) : undefined;
  }, [profile]);

  const handleBack = () => {
    playSound('click');
    navigate(`/day/${toDateKey(initialDate)}`);
  };

  useHardwareBackButton(handleBack, Boolean(profile));

  if (!profile) return null;

  const language = profile.preferences.language;
  const dailyLimit = profile.preferences.dailyCalorieLimit;
  const canGoNext = canGoToNextMonth(viewMonth, today);
  const selectableYears = getSelectableYears(earliestTrackedYear, today);
  const weekdayHeaders = getWeekdayHeaders(language);
  const gridDays = buildCalendarMonthGrid(viewMonth);

  return (
    <PageShell
      title={t('calendar.title')}
      onBack={() => {
        playSound('click');
        navigate(`/day/${toDateKey(initialDate)}`);
      }}
    >
      {/* Top current weekday & date + month arrows + clickable year dropdown */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <p
          data-testid="calendar-current-date"
          className="text-center text-xs font-medium text-slate-500 dark:text-slate-400"
        >
          {formatWeekdayAndDate(today, language)}
        </p>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              playSound('click');
              setViewMonth((prev) => stepMonth(prev, -1, today));
            }}
            aria-label={t('calendar.prevMonth')}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-2">
            <span
              data-testid="calendar-month-label"
              className="text-lg font-bold capitalize text-slate-900 dark:text-white"
            >
              {formatMonthName(viewMonth, language)}
            </span>

            <select
              aria-label={t('calendar.selectYear')}
              value={viewMonth.getFullYear()}
              onChange={(e) => {
                playSound('click');
                setViewMonth((prev) => selectCalendarYear(prev, Number(e.target.value), today));
              }}
              className="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-base font-bold text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {selectableYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={!canGoNext}
            onClick={() => {
              if (!canGoNext) return;
              playSound('click');
              setViewMonth((prev) => stepMonth(prev, 1, today));
            }}
            aria-label={t('calendar.nextMonth')}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </section>

      {/* Monthly calendar grid */}
      <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2 grid grid-cols-7 gap-1.5 text-center">
          {weekdayHeaders.map((label) => (
            <div
              key={label}
              className="py-1 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              {label}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5" data-testid="calendar-grid">
          {gridDays.map((day) => {
            const key = toDateKey(day);
            const inCurrentMonth = isSameMonth(day, viewMonth);
            const future = isFutureDate(day, today);
            const isToday = isSameDay(day, today);
            const status = future ? 'future' : getDayCalorieStatus(profile.logs[key], dailyLimit);

            let statusClasses =
              'bg-transparent text-slate-800 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800';
            if (future) {
              statusClasses = 'cursor-not-allowed text-slate-300 dark:text-slate-700';
            } else if (status === 'within') {
              statusClasses =
                'bg-emerald-500/20 font-semibold text-emerald-900 ring-1 ring-emerald-500/50 hover:bg-emerald-500/30 dark:bg-emerald-500/25 dark:text-emerald-200';
            } else if (status === 'over') {
              statusClasses =
                'bg-rose-500/20 font-semibold text-rose-900 ring-1 ring-rose-500/50 hover:bg-rose-500/30 dark:bg-rose-500/25 dark:text-rose-200';
            }

            return (
              <button
                key={key}
                type="button"
                disabled={future}
                data-date={key}
                data-status={status}
                onClick={() => {
                  if (future) return;
                  playSound('click');
                  navigate(`/day/${key}`);
                }}
                className={`relative flex aspect-square flex-col items-center justify-center rounded-xl text-sm transition ${statusClasses} ${
                  !inCurrentMonth ? 'opacity-35' : ''
                } ${isToday ? 'ring-2 ring-slate-900 dark:ring-white' : ''}`}
              >
                <span>{day.getDate()}</span>
              </button>
            );
          })}
        </div>

        {/* Status legend */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-4 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-emerald-500/40 ring-1 ring-emerald-500" />
            <span>{t('calendar.legendWithin')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-rose-500/40 ring-1 ring-rose-500" />
            <span>{t('calendar.legendOver')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-slate-300 dark:border-slate-600" />
            <span>{t('calendar.legendEmpty')}</span>
          </div>
        </div>
      </section>
    </PageShell>
  );
}
