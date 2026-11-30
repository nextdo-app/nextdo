import {
  daysBetweenDateKeys,
  isHabitCatchUpAvailable,
  localDateKey,
  parseIso,
  type Habit,
  type HabitDay,
} from '@nextdo/core';
import { habitCycleDay } from '@nextdo/db';

export type HabitCellStatus =
  | 'done'
  | 'today'
  | 'catchup'
  | 'missed'
  | 'future'
  | 'unscheduled'
  | 'unrecorded';

export interface HabitGridDay {
  dayNumber: number;
  localDate: string;
  isToday: boolean;
  status: HabitCellStatus;
  day?: HabitDay;
}

/**
 * Display a habit localDate as `YYYY-MM-DD`.
 *
 * Canonical keys are 8 digits (`localDateKey`). Older/manual rows may carry
 * a hyphenated date; slicing those by fixed positions adds extra hyphens
 * (`2026-1-1` → `2026---1--1`). Parse the hyphenated shape instead, and
 * return an unknown shape untouched — the same "show the stored value
 * rather than a lie" rule as `lib/format.ts`.
 */
export function formatHabitDate(key: string): string {
  if (/^\d{8}$/.test(key)) {
    return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
  }
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(key);
  if (match !== null) {
    const year = match[1];
    const month = match[2];
    const day = match[3];
    if (year !== undefined && month !== undefined && day !== undefined) {
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  return key;
}

/** Shared calendar view; retained rows outside this cycle remain history only. */
export function habitHistory(habit: Habit, days: HabitDay[], now: Date) {
  const todayKey = localDateKey(now);
  const start = parseIso(habit.startedAt);
  const daysByDate = new Map(days.map((day) => [day.localDate, day]));
  const grid: HabitGridDay[] = [];
  let today: HabitDay | null = null;
  let yesterday: HabitDay | null = null;

  for (let offset = 0; offset < habit.cycleDays; offset++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, 12);
    const dateKey = localDateKey(date);
    const day = daysByDate.get(dateKey);
    const scheduled = habit.windowDays === undefined || habit.windowDays.includes(date.getDay());
    const isToday = dateKey === todayKey;
    const canCatchUp = habit.status === 'active' && day?.status === 'open' && isHabitCatchUpAvailable(dateKey, now);
    let status: HabitCellStatus;
    if (day?.status === 'done') status = 'done';
    else if (!scheduled) status = 'unscheduled';
    else if (day === undefined) status = 'unrecorded';
    else if (isToday) status = 'today';
    else if (dateKey > todayKey) status = 'future';
    else if (canCatchUp) status = 'catchup';
    else status = 'missed';

    if (habit.status === 'active' && scheduled) {
      if (isToday) today = day ?? null;
      else if (canCatchUp) yesterday = day ?? null;
    }
    grid.push({ dayNumber: offset + 1, localDate: dateKey, isToday, status, day });
  }

  const gap = daysBetweenDateKeys(todayKey, localDateKey(start));
  return {
    cycleDay: habitCycleDay(habit.startedAt, habit.cycleDays, todayKey),
    doneCount: grid.filter((cell) => cell.status === 'done').length,
    startsInDays: gap > 0 ? gap : null,
    today,
    yesterday,
    extendedDays: Math.max(0, habit.cycleDays - 21),
    grid,
    priorCompletions: days
      .filter((day) => day.status === 'done' &&
        habitCycleDay(habit.startedAt, habit.cycleDays, day.localDate) === null)
      .sort((a, b) => b.localDate.localeCompare(a.localDate)),
  };
}
