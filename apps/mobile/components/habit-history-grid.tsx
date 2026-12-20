import { Pressable, Text, View } from 'react-native';
import { cn } from '@nextdo/ui';
import type { HabitDay } from '@nextdo/core';
import { formatHabitDate, type HabitCellStatus, type HabitGridDay } from '@/lib/habit-history';

const STATUS_LABELS: Record<HabitCellStatus, string> = {
  done: '已完成',
  today: '今日未打卡',
  catchup: '可补卡',
  missed: '未打卡',
  future: '未到',
  unscheduled: '未安排',
  unrecorded: '无记录',
};

/** Text shown inside a cell: a phone fits seven ~41px cells per row, so the
 *  one five-character status is shortened on screen. The accessibility
 *  label keeps the full wording from STATUS_LABELS. */
const CELL_LABELS: Record<HabitCellStatus, string> = { ...STATUS_LABELS, today: '待打卡' };

/** One row per cycle week (days 1–7, 8–14, …), so a 21-day cycle is 3 × 7. */
const DAYS_PER_ROW = 7;

export interface HabitHistoryGridProps {
  grid: HabitGridDay[];
  priorCompletions: HabitDay[];
  onComplete?: (dayId: string) => void;
}

function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

export function HabitHistoryGrid({ grid, priorCompletions, onComplete }: HabitHistoryGridProps) {
  const first = grid[0];
  const last = grid.at(-1);
  return (
    <View className="gap-2">
      <Text className="text-xs font-medium text-muted dark:text-muted-dark">
        本期打卡记录
        {first && last
          ? ` · ${formatHabitDate(first.localDate)} 至 ${formatHabitDate(last.localDate)}`
          : ''}
      </Text>
      <View className="gap-1.5">
        {chunk(grid, DAYS_PER_ROW).map((week) => (
          <View key={week[0]?.localDate} className="flex-row gap-1.5">
            {week.map((cell) => {
              const dayId = cell.day?.id;
              const canComplete =
                dayId !== undefined &&
                onComplete !== undefined &&
                cell.day?.status === 'open' &&
                (cell.status === 'today' || cell.status === 'catchup');
              const label = `${formatHabitDate(cell.localDate)} ${STATUS_LABELS[cell.status]}`;
              const content = (
                <>
                  <Text
                    className={cn(
                      'text-xs font-semibold',
                      cell.status === 'done' ? 'text-on-accent' : 'text-ink dark:text-ink-dark',
                    )}
                  >
                    {`${cell.localDate.slice(4, 6)}/${cell.localDate.slice(6, 8)}`}
                  </Text>
                  <Text
                    className={cn(
                      'text-[10px]',
                      cell.status === 'done' ? 'text-on-accent' : 'text-muted dark:text-muted-dark',
                    )}
                  >
                    {CELL_LABELS[cell.status]}
                  </Text>
                </>
              );
              const className = cn(
                'min-h-11 min-w-0 flex-1 items-center justify-center rounded-lg border px-0.5 py-1.5',
                cell.status === 'done'
                  ? 'border-accent bg-accent dark:border-accent-dark dark:bg-accent-dark'
                  : cell.isToday
                    ? 'border-accent bg-accent/10 dark:border-accent-dark dark:bg-accent-dark/10'
                    : 'border-border/70 bg-surface dark:border-border-dark dark:bg-surface-dark',
              );
              return canComplete ? (
                <Pressable
                  key={cell.localDate}
                  accessibilityRole="button"
                  accessibilityLabel={`${label}，${cell.status === 'catchup' ? '补打卡' : '今日打卡'}`}
                  // ~41px wide on a phone row of seven: the slop reaches 44pt.
                  hitSlop={{ left: 2, right: 2 }}
                  className={className}
                  onPress={() => onComplete?.(dayId)}
                >
                  {content}
                </Pressable>
              ) : (
                <View
                  key={cell.localDate}
                  accessible
                  accessibilityLabel={label}
                  className={className}
                >
                  {content}
                </View>
              );
            })}
            {/* Keep a short last week's cells the same width as full ones. */}
            {Array.from({ length: DAYS_PER_ROW - week.length }, (_, i) => (
              <View key={`${week[0]?.localDate}-pad-${i}`} className="flex-1" />
            ))}
          </View>
        ))}
      </View>
      <Text className="text-xs text-muted dark:text-muted-dark">
        已完成：有打卡记录 · 待打卡：今日可打卡 · 未打卡：错过记录 · 未到 / 未安排：暂不执行
      </Text>
      {priorCompletions.length > 0 ? (
        <View className="gap-1">
          <Text className="text-xs font-medium text-muted dark:text-muted-dark">
            其他日期的完成记录（不计入本期）
          </Text>
          <Text className="text-sm text-ink dark:text-ink-dark">
            {priorCompletions.map((day) => formatHabitDate(day.localDate)).join('、')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
