/**
 * The Review tab (design.md §4.5 — PRD R7): the two entry cards (今日回顾
 * / 本周回顾 → the /review/daily and /review/weekly routes) + the
 * append-only history (newest first — the tab's list query orders by
 * `at` ascending, so the trail is reversed client-side).
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { Button, EmptyState, Tag, colors } from '@nextdo/ui';
import { FlatList, Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import type { ReviewRecord } from '@nextdo/core';
import { useReviewRecords } from '@/hooks/use-review-records';
import { formatLocalDate } from '@/lib/format';
import { groupedRowClass } from '@/lib/grouped-row';
import { useAppTheme } from '@/lib/theme';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import { ScreenHeader } from '@/components/screen-header';

const REVIEW_KIND_LABELS: Record<ReviewRecord['kind'], string> = {
  daily: '日常',
  weekly: '每周',
};

/** A compact one-line digest of what the review decided. */
function recordSummary(record: ReviewRecord): string {
  if (record.kind === 'daily') {
    return `完成 ${record.answers.completedActionIds.length} · 排期 ${record.answers.rescheduled.length} · 安排明日 ${record.answers.tomorrowMustDo.length} · 暂不处理 ${record.answers.skippedNoted.length}`;
  }
  return `项目 ${record.snapshot.projects.length} · 待跟进 ${record.snapshot.waitingFollowUps.length} · Someday ${record.snapshot.somedayCount}`;
}

/** One entry card (今日回顾 / 本周回顾 / 专注历史): icon badge, title,
 *  one-line hint. Phones stack the three as full-width rows (icon · text ·
 *  arrow) — a two-plus-one wrap left the third card twice as wide as the
 *  others. md+ lays them out as three equal cards on one row, arrow in the
 *  top-right corner. */
function ReviewEntryCard({
  icon,
  title,
  hint,
  accessibilityLabel,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  hint: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-2xl border border-border/70 bg-surface p-4 shadow-2xs transition-colors hover:border-accent/30 active:bg-subtle dark:border-border-dark/70 dark:bg-surface-dark dark:hover:border-accent-dark/40 dark:active:bg-surface-container-dark md:flex-1 md:flex-col md:items-start md:gap-3"
    >
      <View className="h-9 w-9 items-center justify-center rounded-xl bg-accent-soft dark:bg-accent-soft-dark">
        <Ionicons name={icon} size={17} color={isDark ? colors.accentDark : colors.accent} />
      </View>
      <View className="min-w-0 flex-1 gap-1 md:flex-none">
        <Text className="font-sans text-[15px] font-semibold text-ink dark:text-ink-dark">
          {title}
        </Text>
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">{hint}</Text>
      </View>
      <View className="md:absolute md:right-4 md:top-4">
        <Ionicons
          name="arrow-forward"
          size={15}
          color={isDark ? colors.faintDark : colors.faint}
        />
      </View>
    </Pressable>
  );
}

export default function ReviewScreen() {
  const { enabled: focusEnabled } = useFocusPreferences();
  const { data, error, loading, reload } = useReviewRecords();
  // Newest first — the watch query orders by `at` ascending.
  const records = data.slice().reverse();
  const topPadding = useScreenTopPadding();
  const { isDark } = useAppTheme();

  return (
    <View
      style={{ paddingTop: topPadding }}
      className="w-full flex-1 bg-canvas px-4 dark:bg-canvas-dark lg:px-8"
    >
      <View className="mx-auto w-full max-w-6xl flex-1">
      <ScreenHeader title="回顾" subtitle="定期回顾，让系统保持可信、头脑保持清爽。" />

      {/* Entry cards */}
      <View className="gap-2.5 md:flex-row md:gap-3">
        <ReviewEntryCard
          icon="sunny-outline"
          title="今日回顾"
          hint="清点完成 · 规划明日"
          accessibilityLabel="今日回顾"
          onPress={() => router.push('/review/daily')}
        />
        <ReviewEntryCard
          icon="calendar-outline"
          title="本周回顾"
          hint="纵览项目 · 检视等待"
          accessibilityLabel="本周回顾"
          onPress={() => router.push('/review/weekly')}
        />
        {/* Focus history & stats (issue #96). */}
        {focusEnabled ? (
          <ReviewEntryCard
            icon="bar-chart-outline"
            title="专注历史"
            hint="专注时长 · 每日/每周趋势 · 热力图"
            accessibilityLabel="专注历史与统计"
            onPress={() => router.push('/focus-history')}
          />
        ) : null}
      </View>

      <View className="mt-8 flex-1">
        <Text className="mb-2.5 pl-1 font-sans text-[13px] font-semibold text-ink dark:text-ink-dark">
          历史记录
        </Text>
        {error !== null ? (
          <View><EmptyState title="加载回顾记录失败" hint={error} /><Button label="重试加载" onPress={reload} /></View>
        ) : loading ? (
          <Text className="font-sans text-sm text-muted dark:text-muted-dark">加载中…</Text>
        ) : records.length === 0 ? (
          <EmptyState
            title="还没有回顾记录"
            hint="做一次日常回顾或周回顾后，记录会留在这里。"
            icon={
              <Ionicons
                name="time-outline"
                size={22}
                color={isDark ? colors.mutedDark : colors.muted}
              />
            }
            className="flex-initial rounded-2xl border border-dashed border-border py-10 dark:border-border-dark"
          />
        ) : (
          <FlatList
            data={records}
            keyExtractor={(item) => item.id}
            contentContainerClassName="pb-8"
            renderItem={({ item, index }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`查看${REVIEW_KIND_LABELS[item.kind]}回顾：${formatLocalDate(item.at)}`}
                onPress={() => router.push(`/review/${item.id}`)}
                className={groupedRowClass(
                  index,
                  records.length,
                  'flex-row items-center gap-3 transition-colors hover:bg-subtle/50 dark:hover:bg-surface-container-dark/40',
                )}
              >
                <Tag label={REVIEW_KIND_LABELS[item.kind]} tone={item.kind === 'daily' ? 'accent' : 'neutral'} />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="font-sans text-sm font-medium text-ink dark:text-ink-dark">
                    {formatLocalDate(item.at)}
                  </Text>
                  <Text numberOfLines={1} className="font-sans text-xs text-muted dark:text-muted-dark">
                    {recordSummary(item)}
                  </Text>
                </View>
                <Text className="font-sans text-xs font-medium text-accent dark:text-accent-dark">查看详情 →</Text>
              </Pressable>
            )}
          />
        )}
      </View>
      </View>
    </View>
  );
}
