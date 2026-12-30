/**
 * The Now tab (design stitch_scene_design/_1 & _2 rework):
 *
 *   TopHeader (Now + subhead + quick capture button) →
 *   main column: FilterContextCard (5-col Available Time pills; the
 *     场景/context pills were retired in issue #46) →
 *     re-clarify banner → Recommendation Hero Card (kind / est / 项目·截止 /
 *     compact Why-this line / complete + overflow icons / 开始 / 换一个 /
 *     稍后) → STATS ROW (mobile/tablet) → SecondaryEntries (已完成行动 +
 *     资料库 in ONE card) → alternative list → EmptyExecutionPool →
 *     TodayHabitSection (mobile/tablet) →
 *   wide-screen right rail (≥1280px): pool stats, SecondaryEntries,
 *     TodayHabitSection. The rail is 224px and collapsible; collapsing moves
 *     its content back into the main column.
 *
 * Presentational only: data arrives from `useNow` (+ habit-days hooks);
 * every mutation goes through a mutation hook.
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button, Card, MarkdownNote, ProgressBar, Tag, colors, cn } from '@nextdo/ui';
import {
  toIso,
  type CandidateAction,
  type CandidateKind,
  type CalendarCandidate,
  type NextAction,
  type NextCandidate,
} from '@nextdo/core';
import { useNow, shouldOfferReclarify, type NowEligible, type NowFiltered } from '@/hooks/use-now';
import { useAppClock } from '@/hooks/use-app-clock';
import { useSkipAction } from '@/hooks/use-skip-action';
import { useSnoozeAction } from '@/hooks/use-snooze-action';
import { useTrashAction } from '@/hooks/use-trash-action';
import { useArchiveAction } from '@/hooks/use-archive-action';
import { useCompleteAction } from '@/hooks/use-complete-action';
import { useAddInboxItem } from '@/hooks/use-add-inbox-item';
import { useHabits, type HabitWithProgress } from '@/hooks/use-habits';
import { useProjectTitles } from '@/hooks/use-project-titles';
import { useReferenceLibrarySettings } from '@/hooks/use-reference-library-settings';
import { useEngineContextSettings, type EngineContextSettings } from '@/lib/engine-context';
import { errorMessage } from '@/lib/error-messages';
import { cognitiveLoadLabel } from '@/lib/cognitive-load';
import { DISPLAY_REASON_CODES, FILTER_RULE_LABELS, REASON_LABELS } from '@/lib/reason-labels';
import { KIND_LABELS } from '@/lib/kind-labels';
import { formatLocalDateTime } from '@/lib/format';
import { focusHref } from '@/lib/action-links';
import { clarifyHrefWithSchedule } from '@/lib/capture-link';
import { QuickCaptureModal } from '@/components/quick-capture-modal';
import { SnoozedActions } from '@/components/snoozed-actions';
import { SnoozeSheet } from '@/components/snooze-sheet';
import { useSwipeReveal } from '@/hooks/use-swipe-reveal';
import { DeadlineChip } from '@/components/deadline-chip';
import { EditActionModal } from '@/components/edit-action-modal';
import { CalendarEditModal } from '@/components/calendar-edit-modal';
import { ActionMenuModal } from '@/components/action-menu-modal';
import { HabitWindowConfirmModal } from '@/components/habit-window-confirm-modal';
import { useAppTheme } from '@/lib/theme';
import { useIsDesktop, useIsWideDesktop } from '@/lib/use-is-desktop';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import { ScreenHeader } from '@/components/screen-header';

function candidateToNextAction(candidate: NextCandidate, now: Date): NextAction {
  return {
    id: candidate.id,
    createdAt: candidate.createdAt,
    updatedAt: toIso(now),
    deletedAt: null,
    title: candidate.title,
    projectId: candidate.projectId,
    contextIds: candidate.contextIds,
    estMinutes: candidate.estMinutes,
    value: candidate.value,
    deadline: candidate.deadline,
    dueDate: candidate.dueDate,
    dependsOnId: candidate.dependsOnId,
    windowStart: candidate.windowStart,
    windowEnd: candidate.windowEnd,
    windowDays: candidate.windowDays,
    snoozedUntil: candidate.snoozedUntil,
    lastSnoozedAt: candidate.lastSnoozedAt,
    consecutiveSkips: candidate.consecutiveSkips,
    lastSkippedAt: candidate.lastSkippedAt,
    note: candidate.note,
    status: 'open',
  };
}

const TIME_CHIPS = [15, 30, 60, 120] as const;

/**
 * Explainable exclusions, shared by the all-filtered empty state and the
 * "some eligible, some filtered" list below the alternatives. Issue #98: a
 * next action hidden by its window or an open prerequisite must stay
 * editable here — otherwise it drops out of the pool and out of the only
 * menu that can reopen the editor, so the filter could never be cleared.
 */
function FilteredActions({
  entries,
  onEdit,
}: {
  entries: NowFiltered[];
  onEdit: (candidate: NextCandidate) => void;
}) {
  return (
    <View className="w-full gap-1">
      <Text className="text-left font-sans text-xs font-semibold text-muted dark:text-muted-dark">
        被过滤的事项：
      </Text>
      {entries.map((entry) => {
        const editable =
          entry.action.kind === 'next' &&
          (entry.rule === 'window-mismatch' || entry.rule === 'dependency');
        const label = `${entry.action.title} — ${FILTER_RULE_LABELS[entry.rule]}`;
        return editable ? (
          <Pressable
            key={entry.action.id}
            accessibilityRole="button"
            accessibilityLabel={`编辑行动：${entry.action.title}`}
            onPress={() => onEdit(entry.action as NextCandidate)}
            className="py-0.5"
          >
            <Text className="text-left font-sans text-sm text-muted underline-offset-2 active:underline dark:text-muted-dark">
              • {label} · 编辑
            </Text>
          </Pressable>
        ) : (
          <Text
            key={entry.action.id}
            className="text-left font-sans text-sm text-muted dark:text-muted-dark"
          >
            • {label}
          </Text>
        );
      })}
    </View>
  );
}

/** 32px visual chip (h-8) + 6pt vertical hitSlop = 44pt tap target (spec/accessibility). */
const CHIP_HIT_SLOP = { top: 6, bottom: 6, left: 4, right: 4 } as const;

/** Extended hitSlop for inputs. */
const FIELD_HIT_SLOP = { top: 6, bottom: 6 } as const;



/**
 * Top header matching stitch_scene_design/_1:
 * Title "现在", subtitle, and the quick capture button. The button opens the
 * capture modal over this screen — a thought gets written down without
 * leaving the recommendation. On a wide window the rail toggle sits beside
 * the capture button, so a collapsed rail can always be reopened.
 */
function TopHeader({
  showRailToggle = false,
  railCollapsed = false,
  onToggleRail,
  onQuickCapture,
}: {
  showRailToggle?: boolean;
  railCollapsed?: boolean;
  onToggleRail?: () => void;
  onQuickCapture: () => void;
}) {
  const { isDark } = useAppTheme();
  const isDesktop = useIsDesktop();
  const muted = isDark ? colors.mutedDark : colors.muted;
  const accent = isDark ? colors.accentDark : colors.accent;
  return (
    <ScreenHeader
      title="现在"
      subtitle="按可用时间推荐下一步行动"
      right={
        <>
          {showRailToggle && onToggleRail !== undefined ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={railCollapsed ? '展开概览栏' : '收起概览栏'}
              accessibilityState={{ expanded: !railCollapsed }}
              hitSlop={CHIP_HIT_SLOP}
              onPress={onToggleRail}
              className="h-9 flex-row items-center gap-1.5 rounded-full border border-border bg-surface px-3 shadow-2xs transition-colors hover:bg-subtle active:bg-subtle dark:border-border-dark dark:bg-surface-dark dark:hover:bg-surface-container-dark"
            >
              <Ionicons
                name={railCollapsed ? 'chevron-back' : 'chevron-forward'}
                size={14}
                color={muted}
              />
              <Text className="font-sans text-xs font-medium text-muted dark:text-muted-dark">
                {railCollapsed ? '概览' : '收起概览'}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="快速记录"
            hitSlop={CHIP_HIT_SLOP}
            onPress={onQuickCapture}
            className={cn(
              'h-9 flex-row items-center justify-center rounded-full border border-accent/30 bg-accent-soft shadow-2xs transition-colors hover:bg-accent/15 active:bg-accent/20 dark:border-accent-dark/35 dark:bg-accent-soft-dark dark:hover:bg-accent-dark/25',
              isDesktop ? 'gap-1 px-3.5' : 'w-9',
            )}
          >
            <Ionicons name="add" size={17} color={accent} />
            {isDesktop ? (
              <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                速记
              </Text>
            ) : null}
          </Pressable>
        </>
      }
    />
  );
}



/**
 * Engine-bar minutes option (5-col grid pill from stitch_scene_design/_1).
 */
const MinutesOption = memo(function MinutesOption({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`设置可用时间：${label} 分钟`}
      accessibilityState={{ selected }}
      hitSlop={CHIP_HIT_SLOP}
      onPress={onPress}
      className={cn(
        'h-8 flex-1 flex-row items-center justify-center rounded-lg px-1 transition-colors',
        selected
          ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
          : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70 dark:active:bg-surface-dark',
      )}
    >
      <Text
        className={cn(
          'font-sans text-[13px]',
          selected
            ? 'font-semibold text-accent dark:text-accent-dark'
            : 'font-medium text-muted dark:text-muted-dark',
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
});

/** The free-form minutes input pill. */
function CustomMinutesInput({
  value,
  onApply,
}: {
  value: number;
  onApply: (minutes: number) => void;
}) {
  const [custom, setCustom] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const isCustomActive = !TIME_CHIPS.includes(value as (typeof TIME_CHIPS)[number]);

  const applyCustom = () => {
    const parsed = Math.round(Number(custom));
    if (Number.isFinite(parsed) && parsed >= 1) onApply(parsed);
    setCustom('');
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <TextInput
        className="h-8 min-w-0 flex-1 rounded-lg border border-accent bg-surface px-1 text-center font-sans font-semibold text-accent dark:border-accent-dark dark:bg-surface-dark dark:text-accent-dark"
        style={{
          paddingTop: 0,
          paddingBottom: 0,
          paddingVertical: 0,
          textAlignVertical: 'center',
          fontSize: 13,
        }}
        hitSlop={FIELD_HIT_SLOP}
        autoFocus
        placeholder={`${value}`}
        accessibilityLabel="自定义可用时间（分钟）"
        keyboardType="number-pad"
        value={custom}
        onChangeText={setCustom}
        onSubmitEditing={applyCustom}
        onBlur={applyCustom}
      />
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`自定义可用时间：当前 ${value} 分钟`}
      hitSlop={CHIP_HIT_SLOP}
      onPress={() => setIsEditing(true)}
      className={cn(
        'h-8 flex-1 items-center justify-center rounded-lg px-1 transition-colors',
        isCustomActive
          ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
          : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70 dark:active:bg-surface-dark',
      )}
    >
      <Text
        numberOfLines={1}
        className={cn(
          'font-sans text-[13px]',
          isCustomActive
            ? 'font-semibold text-accent dark:text-accent-dark'
            : 'font-medium text-faint dark:text-faint-dark',
        )}
      >
        {isCustomActive ? `${value}m` : '自定义'}
      </Text>
    </Pressable>
  );
}

/**
 * FilterContextCard:
 * The Now screen's engine input — the 5-col available-time selector.
 * (The scene pills and the add-scene sheet were removed in issue #46.)
 */
function FilterContextCard({
  settings,
  update,
}: {
  settings: EngineContextSettings | null;
  update: (patch: Partial<EngineContextSettings>) => Promise<void>;
}) {
  const availableMinutes = settings?.availableMinutes ?? 60;
  const { isDark } = useAppTheme();

  return (
    <View>
      {/* The available-time row (the only engine input left): a label and a
          segmented control — the selected segment is a raised paper pill, so
          the terracotta fill stays reserved for the hero's 开始. */}
      <View className="gap-2 md:flex-row md:items-center md:gap-4">
        <View className="flex-row items-center gap-1.5 px-0.5">
          <Ionicons name="time-outline" size={14} color={isDark ? colors.mutedDark : colors.muted} />
          <Text className="font-sans text-xs font-semibold text-muted dark:text-muted-dark">
            可用时间{' '}
            <Text className="font-normal text-faint dark:text-faint-dark">(分钟)</Text>
          </Text>
        </View>

        {/* 5-segment time control */}
        <View className="flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark md:max-w-md md:flex-1">
          {TIME_CHIPS.map((minutes) => (
            <MinutesOption
              key={minutes}
              label={String(minutes)}
              selected={availableMinutes === minutes}
              onPress={() => void update({ availableMinutes: minutes })}
            />
          ))}
          <CustomMinutesInput
            value={availableMinutes}
            onApply={(minutes) => void update({ availableMinutes: minutes })}
          />
        </View>
      </View>
    </View>
  );
}

/** Compact one-line pool summary for the single-column layout. */
function StatsLine({
  eligibleCount,
  totalCount,
  totalEst,
}: {
  eligibleCount: number;
  totalCount: number;
  totalEst: number;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-1">
      <View className="flex-row items-baseline gap-1">
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">可执行</Text>
        <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
          {eligibleCount}/{totalCount} 项
        </Text>
      </View>
      <View className="h-3 w-px bg-border/50 dark:bg-border-dark/50" />
      <View className="flex-row items-baseline gap-1">
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">预计耗时</Text>
        <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
          {totalEst} 分钟
        </Text>
      </View>
      <View className="h-3 w-px bg-border/50 dark:bg-border-dark/50" />
      <View className="flex-row items-baseline gap-1">
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">认知负荷</Text>
        <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
          {cognitiveLoadLabel(totalEst)}
        </Text>
      </View>
    </View>
  );
}

/** Desktop right-rail pool summary. Rendered only on wide windows. */
function DesktopStatsCard({
  eligibleCount,
  totalCount,
  totalEst,
}: {
  eligibleCount: number;
  totalCount: number;
  totalEst: number;
}) {
  const { isDark } = useAppTheme();
  return (
    <Card variant="outlined" className="gap-3 p-4">
      <View className="flex-row items-center gap-2">
        <Ionicons
          name="pulse-outline"
          size={14}
          color={isDark ? colors.accentDark : colors.accent}
        />
        <Text className="font-sans text-xs font-semibold text-muted dark:text-muted-dark">
          执行池概览
        </Text>
      </View>
      <View className="gap-2.5">
        <DesktopStatRow label="可执行" value={`${eligibleCount}/${totalCount} 项`} />
        <View className="h-px bg-border/60 dark:bg-border-dark/60" />
        <DesktopStatRow label="预计耗时" value={`${totalEst} 分钟`} />
        <View className="h-px bg-border/60 dark:bg-border-dark/60" />
        <DesktopStatRow label="认知负荷" value={cognitiveLoadLabel(totalEst)} />
      </View>
    </Card>
  );
}

function DesktopStatRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <Text className="font-sans text-xs text-muted dark:text-muted-dark">{label}</Text>
      <Text className="font-display text-[17px] font-semibold tracking-tight text-ink dark:text-ink-dark">
        {value}
      </Text>
    </View>
  );
}

/** Action row in the eligible list. */
const ActionRow = memo(function ActionRow({
  entry,
  now,
  projectName,
  onComplete,
  onSnooze,
  onArchive,
  onTrash,
  onEdit,
  isFirst,
}: {
  entry: NowEligible;
  now: Date;
  projectName: string | undefined;
  onComplete: (action: CandidateAction) => void;
  onSnooze: (kind: CandidateKind, id: string) => void;
  onArchive: (kind: 'next' | 'calendar', id: string) => void;
  onTrash: (kind: CandidateKind, id: string) => void;
  onEdit: (candidate: CandidateAction) => void;
  /** First row of the grouped list — draws no top divider. */
  isFirst: boolean;
}) {
  const { enabled: focusEnabled } = useFocusPreferences();
  const action = entry.action;
  const { isDark } = useAppTheme();
  const [showMenu, setShowMenu] = useState(false);
  // Swipe right reveals the 完成 button (issue #17, reworked by issue 27):
  // the gesture is a shortcut to the CONFIRMATION, never past it — the
  // action is completed only when that revealed button is pressed. The
  // round checkbox at the row's start is the same action.
  const swipe = useSwipeReveal(() => onComplete(action));
  const muted = isDark ? colors.mutedDark : colors.muted;
  return (
    <View
      className={cn(
        'overflow-hidden',
        !isFirst && 'border-t border-border/60 dark:border-border-dark/60',
      )}
    >
      {/* The affordance the swipe uncovers. Sits UNDER the card, so the row
          slides off it rather than dragging a label along. `w-24` is the
          hook's REVEAL_DX — the two must stay equal or the button is clipped. */}
      <View className="absolute inset-y-0 left-0 w-24 items-center justify-center bg-accent/20 dark:bg-accent-dark/25">
        {swipe.revealed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`完成：${action.title}`}
            onPress={swipe.confirm}
            className="h-full w-full items-center justify-center active:bg-accent/30 dark:active:bg-accent-dark/35"
          >
            <Text className="font-sans text-sm font-semibold text-accent dark:text-accent-dark">
              ✓ 完成
            </Text>
          </Pressable>
        ) : (
          // The idle hint — a live control only once the row is parked open.
          <View pointerEvents="none" className="h-full w-full items-center justify-center">
            <Text className="font-sans text-sm font-semibold text-accent dark:text-accent-dark">
              ✓ 完成
            </Text>
          </View>
        )}
      </View>
      <Animated.View
        testID={`swipe-row-${action.id}`}
        {...swipe.panHandlers}
        style={{ transform: [{ translateX: swipe.translateX }] }}
      >
        {/* Opaque row surface, hover tint included: it slides over the
            swipe-revealed 完成 button, which shows through any translucent
            fill (`hover:bg-subtle/50` leaked it on every mouse-over). */}
        <View className="flex-row items-start gap-3 bg-surface px-4 py-3.5 transition-colors hover:bg-canvas dark:bg-surface-dark dark:hover:bg-surface-container-dark">
          {/* GTD completion checkbox (DESIGN.md §Checkboxes): a 20px ring
              that warms to terracotta on hover; 12pt hitSlop keeps the
              44pt target. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`完成行动：${action.title}`}
            hitSlop={12}
            onPress={() => onComplete(action)}
            className="group mt-0.5 h-5 w-5 items-center justify-center rounded-full border-[1.5px] border-faint transition-colors hover:border-accent hover:bg-accent-soft active:bg-accent-soft dark:border-faint-dark dark:hover:border-accent-dark dark:hover:bg-accent-soft-dark"
          >
            {/* Hover preview of the check (web); touch shows the empty ring. */}
            <View className="opacity-0 group-hover:opacity-100">
              <Ionicons
                name="checkmark"
                size={12}
                color={isDark ? colors.accentDark : colors.accent}
              />
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={focusEnabled ? `开始专注：${action.title}` : `查看行动：${action.title}`}
            accessibilityHint={focusEnabled ? '点击进入专注模式' : '点击打开行动菜单'}
            onPress={() => {
              if (swipe.revealed) {
                swipe.close();
                return;
              }
              if (focusEnabled) router.push(focusHref(action));
              else setShowMenu(true);
            }}
            className="min-w-0 flex-1 gap-1 active:opacity-75"
          >
            <Text className="font-sans text-[15px] font-medium leading-snug text-ink dark:text-ink-dark">
              {action.title}
            </Text>
            {action.kind === 'next' && (action as NextCandidate).note !== undefined ? (
              // The note rides along on the candidate (issue #63) so the list
              // shows the detail without opening the editor. Rendered as ONE
              // truncated run (task 10-22): the note is Markdown, but a list
              // row must not grow to the size of the document behind it.
              <MarkdownNote
                mode="inline"
                numberOfLines={2}
                value={(action as NextCandidate).note ?? ''}
              />
            ) : null}
            <View className="mt-0.5 flex-row flex-wrap items-center gap-x-2.5 gap-y-1">
              {action.kind === 'habit' ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons
                    name="leaf-outline"
                    size={12}
                    color={isDark ? colors.accentDark : colors.accent}
                  />
                  <Text className="font-sans text-xs font-medium text-accent dark:text-accent-dark">
                    习惯
                  </Text>
                </View>
              ) : null}
              {action.estMinutes > 0 ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name="time-outline" size={12} color={muted} />
                  <Text className="font-sans text-xs tabular-nums text-muted dark:text-muted-dark">
                    约 {action.estMinutes} 分钟
                  </Text>
                </View>
              ) : null}
              {projectName !== undefined ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name="folder-outline" size={12} color={muted} />
                  <Text
                    numberOfLines={1}
                    className="font-sans text-xs text-muted dark:text-muted-dark"
                  >
                    {projectName}
                  </Text>
                </View>
              ) : null}
              {action.kind === 'calendar' && action.startsAt !== undefined ? (
                <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                  开始 {formatLocalDateTime(action.startsAt)}
                </Text>
              ) : action.deadline !== undefined ? (
                /* Same chip the project screens use (issue #16) — the 待办
                   view must say 已逾期 / 今天截止 / 还剩 N 天, not a bare date. */
                <DeadlineChip deadline={action.deadline} now={now} />
              ) : (
                <Text className="font-sans text-xs text-faint dark:text-faint-dark">随时</Text>
              )}
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`更多操作：${action.title}`}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
            onPress={() => setShowMenu(true)}
            className="-mr-1.5 -mt-1 h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-border/50 active:bg-border/70 dark:hover:bg-border-dark/60"
          >
            <Ionicons name="ellipsis-horizontal" size={16} color={muted} />
          </Pressable>
        </View>
      </Animated.View>
      <ActionMenuModal
        visible={showMenu}
        actionTitle={action.title}
        canEdit={action.kind !== 'habit'}
        onClose={() => setShowMenu(false)}
        onEdit={() => onEdit(action)}
        onSnooze={() => onSnooze(action.kind, action.id)}
        onArchiveToSomeday={
          action.kind === 'habit' ? undefined : () => onArchive(action.kind, action.id)
        }
        onTrash={() => onTrash(action.kind, action.id)}
      />
    </View>
  );
});

/**
 * EmptyExecutionPool component (stitch_scene_design/_1 empty state):
 * Serene illustration with glowing icon, helpful guidance, and capture CTA.
 */
function EmptyExecutionPool() {
  const { isDark } = useAppTheme();
  return (
    <View className="items-center justify-center rounded-2xl border border-dashed border-border bg-surface/60 px-6 py-12 dark:border-border-dark dark:bg-surface-dark/50">
      <View className="mb-4 h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft dark:bg-accent-soft-dark">
        <Ionicons name="sunny-outline" size={26} color={isDark ? colors.accentDark : colors.accent} />
      </View>

      <Text className="font-display text-lg font-bold tracking-tight text-ink dark:text-ink-dark">
        执行池是空的
      </Text>
      <Text className="mt-1.5 max-w-[280px] text-center font-sans text-[13px] leading-5 text-muted dark:text-muted-dark">
        去收件箱捕获一条待办，系统会按可用时间排好接下来该做的事。
      </Text>

      <View className="mt-5">
        <Button
          label="去收件箱捕获"
          variant="tinted"
          leading={
            <Ionicons
              name="file-tray-outline"
              size={15}
              color={isDark ? colors.accentDark : colors.accent}
            />
          }
          onPress={() => router.push('/(tabs)/inbox')}
        />
      </View>
    </View>
  );
}

/** The cycle length summary shared by the habit block's one-line summary. */
function cycleSummary(habits: HabitWithProgress[]): string {
  const cycles = habits.map((row) => row.habit.cycleDays);
  const min = Math.min(...cycles);
  const max = Math.max(...cycles);
  return min === max ? `${min} 天周期` : `${min}–${max} 天周期`;
}

/**
 * TodayHabitSection (stitch_scene_design/_1):
 * today's progress, the cycle summary and the catch-up chips. Per-habit
 * detail (window, per-day counts) stays on /habits — the top strip already
 * carries the one-tap check-ins.
 */
function TodayHabitSection({
  habits,
  uncheckedHabits = [],
  todayDone,
  todayRowsCount,
  onCompleteHabit,
  onCatchUpHabit,
  compact = false,
}: {
  habits: HabitWithProgress[];
  uncheckedHabits?: HabitWithProgress[];
  todayDone: number;
  todayRowsCount: number;
  onCompleteHabit?: (habitDayId: string, habit?: HabitWithProgress['habit']) => void;
  onCatchUpHabit: (habitDayId: string) => void;
  /** The 256px desktop rail consolidates quick check-ins here instead of duplicating a top banner. */
  compact?: boolean;
}) {
  const { isDark } = useAppTheme();
  const totalDone = useMemo(
    () => habits.reduce((sum, row) => sum + row.doneCount, 0),
    [habits],
  );
  const unscheduledCount = habits.filter((row) => row.today === null).length;
  const catchUpRows = habits.filter((row) => row.yesterday !== null);

  return (
    <Card variant="outlined" className="gap-3 p-4">
      {/* Header: title on the left, 管理 on the right. The day counter sits
          on its own line beside the progress bar, so the 224px desktop rail
          never has to fit three things on one row. */}
      <View className="min-h-8 flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <View className="h-6 w-6 items-center justify-center rounded-lg bg-accent-soft dark:bg-accent-soft-dark">
            <Ionicons name="leaf-outline" size={13} color={isDark ? colors.accentDark : colors.accent} />
          </View>
          <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
            今日习惯
          </Text>
        </View>
        {habits.length > 0 ? (
          <Button
            size="sm"
            label="管理"
            variant="ghost"
            className="-mr-2"
            onPress={() => router.push('/habits')}
          />
        ) : null}
      </View>

      <View className="gap-2">
        <Text className="font-sans text-xs font-medium text-muted dark:text-muted-dark">
          今天习惯 {todayDone}/{todayRowsCount}
        </Text>
        {habits.length > 0 ? (
          <ProgressBar value={todayRowsCount > 0 ? todayDone / todayRowsCount : 0} />
        ) : null}
      </View>

      {habits.length > 0 ? (
        <>
          <Text className="font-sans text-xs leading-5 text-muted dark:text-muted-dark">
            进行中 {habits.length} 个 · {cycleSummary(habits)} · 本期累计 {totalDone} 天
            {unscheduledCount > 0 ? ` · 今天无安排 ${unscheduledCount} 项` : ''}
          </Text>
          {compact && uncheckedHabits.length > 0 && onCompleteHabit !== undefined ? (
            <View className="border-t border-border/50 pt-2.5 dark:border-border-dark/50">
              <View className="mb-1 flex-row items-center justify-between">
                <View className="flex-row items-center gap-1.5">
                  <Text className="font-sans text-[11px] font-semibold text-muted dark:text-muted-dark">
                    今日习惯待打卡
                  </Text>
                  <View className="min-w-[18px] items-center rounded-full bg-accent-soft px-1.5 py-px dark:bg-accent-soft-dark">
                    <Text className="font-sans text-[10px] font-bold text-accent dark:text-accent-dark">
                      {uncheckedHabits.length}
                    </Text>
                  </View>
                </View>
              </View>
              {uncheckedHabits.slice(0, 3).map((row, index) => (
                <View
                  key={row.habit.id}
                  className={cn(
                    'flex-row items-center justify-between gap-2 py-1.5',
                    index > 0 && 'border-t border-border/40 dark:border-border-dark/40',
                  )}
                >
                  <Text
                    className="flex-1 font-sans text-xs font-medium text-ink dark:text-ink-dark"
                    numberOfLines={1}
                  >
                    {row.habit.title}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`快速打卡：${row.habit.title}`}
                    hitSlop={CHIP_HIT_SLOP}
                    onPress={() => onCompleteHabit(row.today!.id, row.habit)}
                    className="h-7 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent-soft px-2.5 transition-colors hover:bg-accent/15 active:bg-accent/20 dark:border-accent-dark/40 dark:bg-accent-soft-dark"
                  >
                    <Text className="font-sans text-[11px] font-semibold text-accent dark:text-accent-dark">
                      ✓ 打卡
                    </Text>
                  </Pressable>
                </View>
              ))}
              {uncheckedHabits.length > 3 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="查看全部未打卡习惯"
                  onPress={() => router.push('/habits')}
                  className="pt-1"
                >
                  <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">
                    还有 {uncheckedHabits.length - 3} 项…
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {catchUpRows.length > 0 ? (
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                可补昨日
              </Text>
              {catchUpRows.map((row) => (
                <Pressable
                  key={row.habit.id}
                  accessibilityRole="button"
                  accessibilityLabel={`补打卡昨天：${row.habit.title}`}
                  hitSlop={CHIP_HIT_SLOP}
                  onPress={() => onCatchUpHabit(row.yesterday!.id)}
                  className="h-7 items-center justify-center rounded-full border border-accent/30 bg-accent-soft px-3 transition-colors hover:bg-accent/10 active:bg-accent/15 dark:border-accent-dark/40 dark:bg-accent-soft-dark"
                >
                  <Text className="font-sans text-xs font-medium text-accent dark:text-accent-dark">
                    + {row.habit.title}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      ) : (
        <View className={cn(compact ? 'gap-2' : 'flex-row items-center justify-between gap-3')}>
          <Text
            className={cn(
              'font-sans text-xs leading-relaxed text-muted dark:text-muted-dark',
              compact ? '' : 'flex-1',
            )}
          >
            还没有习惯 — 每天生成一条行动。
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="去创建习惯"
            hitSlop={CHIP_HIT_SLOP}
            onPress={() => router.push('/habits')}
            className={cn(
              'flex-row items-center gap-1 rounded-lg border border-border bg-surface transition-colors hover:bg-subtle active:bg-subtle dark:border-border-dark dark:bg-surface-dark dark:hover:bg-surface-container-dark',
              compact ? 'justify-center px-3 py-2' : 'shrink-0 px-3 py-1.5',
            )}
          >
            <Ionicons name="add" size={14} color={isDark ? colors.mutedDark : colors.muted} />
            <Text className="font-sans text-xs font-medium text-ink dark:text-ink-dark">
              去创建习惯
            </Text>
          </Pressable>
        </View>
      )}
    </Card>
  );
}

/**
 * Secondary destinations (已完成行动 / 资料库) share ONE compact card. Two
 * full cards for two one-line links read as primary content; one card with
 * a divider keeps them reachable without competing with the hero.
 */
function SecondaryEntryRow({
  icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className="flex-1 flex-row items-center justify-center gap-1.5 px-2 py-2.5 transition-colors hover:bg-subtle active:bg-subtle dark:hover:bg-surface-container-dark/50 dark:active:bg-surface-container-dark/70"
    >
      <Ionicons name={icon} size={14} color={isDark ? colors.mutedDark : colors.muted} />
      <Text className="font-sans text-xs font-medium text-ink dark:text-ink-dark">{label}</Text>
    </Pressable>
  );
}

function SecondaryEntries({ showReferenceLibrary }: { showReferenceLibrary: boolean }) {
  return (
    <View className="flex-row overflow-hidden rounded-xl border border-border/70 bg-surface dark:border-border-dark/70 dark:bg-surface-dark">
      <SecondaryEntryRow
        icon="checkmark-done-outline"
        label="已完成行动"
        accessibilityLabel="查看已完成行动"
        onPress={() => router.push('/completed')}
      />
      {showReferenceLibrary ? (
        <>
          <View className="w-px bg-border/70 dark:bg-border-dark/70" />
          <SecondaryEntryRow
            icon="library-outline"
            label="资料库"
            accessibilityLabel="打开资料库"
            onPress={() => router.push('/references')}
          />
        </>
      ) : null}
    </View>
  );
}

export default function NowScreen() {
  const { enabled: focusEnabled } = useFocusPreferences();
  const now = useAppClock();
  const { isDark } = useAppTheme();
  const { enabled: referenceLibraryEnabled } = useReferenceLibrarySettings();
  const { settings, update, error: settingsError } = useEngineContextSettings();
  const { data, error, calendarImportError } = useNow(settings);
  const { skip, error: skipError } = useSkipAction();
  const { snooze, restore, error: snoozeError } = useSnoozeAction();
  const { trash, error: trashError } = useTrashAction();
  const { archive, error: archiveError } = useArchiveAction();
  const { complete, error: completeError } = useCompleteAction();
  const { add: addInboxItem, error: captureError } = useAddInboxItem();
  const { data: habitRows, error: habitError, reload: reloadHabits } = useHabits(now);

  const isFirstHabitFocusRef = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (isFirstHabitFocusRef.current) {
        isFirstHabitFocusRef.current = false;
        return;
      }
      reloadHabits();
    }, [reloadHabits]),
  );

  const projectTitles = useProjectTitles();
  const [snoozeTarget, setSnoozeTarget] = useState<{
    kind: CandidateKind;
    id: string;
    until?: string;
  } | null>(null);
  const [editingAction, setEditingAction] = useState<NextAction | null>(null);
  /** Issue #95: calendar actions edit through their own modal (title, start,
   *  estimate, deadline, note) — the next-action modal owns different fields. */
  const [editingCalendar, setEditingCalendar] = useState<CalendarCandidate | null>(null);
  const [skippedViewIds, setSkippedViewIds] = useState<string[]>([]);
  const skipInFlightRef = useRef(false);
  /**
   * Pinned hero action ID for the overflow sheet. `displayed` can change
   * while the sheet is open (a time-chip change swaps the hero), so the id is
   * captured at open time — otherwise 「删除行动」 would hit whichever action
   * replaced it. The ACTION itself is always re-read from the latest
   * `eligible` entry, so a refresh that rewrites the row (another device
   * edits the note) feeds the editor the new value, not the open-time one.
   */
  const [heroMenuTargetId, setHeroMenuTargetId] = useState<string | null>(null);
  const [windowConfirm, setWindowConfirm] = useState<{
    habitDayId: string;
    habitTitle: string;
    windowStart: string;
    windowEnd: string;
  } | null>(null);
  const [isListExpanded, setIsListExpanded] = useState(true);
  const [showQuickCapture, setShowQuickCapture] = useState(false);
  /** Brief 「已记入收件箱」 confirmation after a plain [记录] — the modal
   *  closes, so without it the save leaves no trace on this screen. */
  const [capturedHint, setCapturedHint] = useState(false);
  useEffect(() => {
    if (!capturedHint) return;
    const timer = setTimeout(() => setCapturedHint(false), 2400);
    return () => clearTimeout(timer);
  }, [capturedHint]);
  const [isRailCollapsed, setIsRailCollapsed] = useState(false);
  const topPadding = useScreenTopPadding();
  const isDesktop = useIsDesktop();
  const isWideDesktop = useIsWideDesktop();
  /** The rail exists only at ≥1280px AND when the user has not collapsed it.
   *  Collapsing moves the rail's content back into the main column. */
  const showRail = isWideDesktop && !isRailCollapsed;
  const mutationError = skipError ?? snoozeError ?? trashError ?? archiveError ?? completeError ?? habitError;

  const eligible = data?.eligible ?? [];
  const heroMenuEntry =
    heroMenuTargetId === null
      ? undefined
      : eligible.find((entry) => entry.action.id === heroMenuTargetId);
  // The pinned target left the eligible set (completed, snoozed, or filtered
  // out by a time-chip change): close the sheet rather than leave it acting
  // on an id that is no longer in the pool.
  useEffect(() => {
    if (heroMenuTargetId !== null && heroMenuEntry === undefined) setHeroMenuTargetId(null);
  }, [heroMenuTargetId, heroMenuEntry]);
  const displayed = useMemo(() => {
    if (eligible.length === 0) return null;
    const unvisited = eligible.find((entry) => !skippedViewIds.includes(entry.action.id));
    if (unvisited !== undefined) return unvisited;
    // Every eligible id has been visited — continue after the LAST visited
    // one (access order) instead of sticking to the first item.
    let lastIndex = -1;
    for (const id of skippedViewIds) {
      const index = eligible.findIndex((entry) => entry.action.id === id);
      if (index >= 0) lastIndex = index;
    }
    return eligible[(lastIndex + 1) % eligible.length] ?? null;
  }, [eligible, skippedViewIds]);

  /** Everything except the current recommendation — the list must not repeat
   *  the hero card. */
  const alternativeEntries = useMemo(
    () => eligible.filter((entry) => entry.action.id !== displayed?.action.id),
    [eligible, displayed],
  );

  /** The card's reasons, filtered to those that actually distinguish THIS
   *  action (see DISPLAY_REASON_CODES). */
  const displayReasons = useMemo(
    () =>
      displayed === null
        ? []
        : displayed.reasons
            .filter((reason) => DISPLAY_REASON_CODES.has(reason.code))
            .slice(0, 3),
    [displayed],
  );
  // The star marks the first score reason — an eligibility reason is not a
  // ranking signal.
  const primaryReasonIndex = displayReasons.findIndex((reason) => reason.type === 'score');

  const totalCount = eligible.length + (data?.filtered.length ?? 0) + (data?.snoozed.length ?? 0);
  const totalEst = useMemo(
    () => eligible.reduce((sum, entry) => sum + entry.action.estMinutes, 0),
    [eligible],
  );

  const handleSkip = useCallback(async () => {
    // One action has nothing to rotate to; the button is disabled, this is
    // the guard for a race with an eligible-set change.
    if (displayed === null || eligible.length < 2 || skipInFlightRef.current) return;
    const { id, kind } = displayed.action;
    if (!skippedViewIds.includes(id)) {
      skipInFlightRef.current = true;
      try {
        const ok = await skip({ actionKind: kind, actionId: id });
        // A failed write stays on the current card — rotating would claim a
        // skip that never happened.
        if (!ok) return;
        setSkippedViewIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      } finally {
        skipInFlightRef.current = false;
      }
      return;
    }
    // Already written this session: rotate only. Moving the id to the end
    // keeps `skippedViewIds` in access order for the wrap-around cursor.
    setSkippedViewIds((prev) => [...prev.filter((skippedId) => skippedId !== id), id]);
  }, [displayed, eligible.length, skip, skippedViewIds]);

  const handleSnooze = useCallback((kind: CandidateKind, id: string) => {
    setSnoozeTarget({ kind, id });
  }, []);

  const handleTrash = useCallback(
    (actionKind: CandidateKind, actionId: string) => {
      void trash({ actionKind, actionId });
    },
    [trash],
  );

  /** Park the action in Someday/Maybe instead of deleting it. Habit days are
   *  excluded at the menu level — a generated day has no parked form. */
  const handleArchive = useCallback(
    (actionKind: 'next' | 'calendar', actionId: string) => {
      void archive({ actionKind, actionId });
    },
    [archive],
  );

  /** Row-level 完成 — one definition for the hero, the list buttons and the
   *  swipe gesture. A windowed habit attempts the write first; the db's
   *  rejection opens the confirmation, and the retry carries the override. */
  const handleComplete = useCallback(
    (action: CandidateAction) => {
      const confirmation =
        action.kind === 'habit' &&
        action.windowStart !== undefined &&
        action.windowEnd !== undefined
          ? {
              habitDayId: action.id,
              habitTitle: action.title,
              windowStart: action.windowStart,
              windowEnd: action.windowEnd,
            }
          : null;
      void complete(
        { actionKind: action.kind, actionId: action.id },
        confirmation !== null ? () => setWindowConfirm(confirmation) : undefined,
      ).then((ok) => {
        if (ok && action.kind === 'habit') reloadHabits();
      });
    },
    [complete, reloadHabits],
  );

  const handleEdit = useCallback(
    (candidate: CandidateAction) => {
      if (candidate.kind === 'calendar') {
        setEditingCalendar(candidate);
        return;
      }
      if (candidate.kind !== 'next') return; // habits have no edit form
      setEditingAction(candidateToNextAction(candidate, now));
    },
    [now],
  );

  const heroProjectTitle =
    displayed?.action.projectId !== undefined
      ? projectTitles[displayed.action.projectId]
      : undefined;
  const heroStartsAt =
    displayed !== null && displayed.action.kind === 'calendar'
      ? `开始 ${formatLocalDateTime(displayed.action.startsAt)}`
      : null;
  const hasHeroMeta =
    heroProjectTitle !== undefined ||
    heroStartsAt !== null ||
    displayed?.action.deadline !== undefined;

  const habits = habitRows ?? [];
  const todayRows = useMemo(() => habits.filter((row) => row.today !== null), [habits]);
  const todayDone = useMemo(
    () => todayRows.filter((row) => row.today?.status === 'done').length,
    [todayRows],
  );
  // Issue #61: habits still open today — the top strip only exists for them
  // (a fully checked-in day needs no nagging card).
  const uncheckedHabits = useMemo(
    () => habits.filter((row) => row.today !== null && row.today.status === 'open'),
    [habits],
  );

  const handleCompleteHabit = useCallback(
    (habitDayId: string, habit?: HabitWithProgress['habit']) => {
      const confirmation = habit?.windowStart && habit.windowEnd ? {
        habitDayId,
        habitTitle: habit.title,
        windowStart: habit.windowStart,
        windowEnd: habit.windowEnd,
      } : null;
      void complete(
        { actionKind: 'habit', actionId: habitDayId },
        confirmation ? () => setWindowConfirm(confirmation) : undefined,
      ).then((ok) => { if (ok) reloadHabits(); });
    },
    [complete, reloadHabits],
  );

  const handleCatchUpHabit = useCallback(
    (habitDayId: string) => {
      void complete({ actionKind: 'habit', actionId: habitDayId }).then((ok) => {
        if (ok) reloadHabits();
      });
    },
    [complete, reloadHabits],
  );

  /** Secondary entries and the habit summary move to the desktop right rail
   *  when there is room; on the single-column layout they stay in the flow. */
  const entries = <SecondaryEntries showReferenceLibrary={referenceLibraryEnabled} />;
  const habitSection =
    habitRows !== null ? (
      <TodayHabitSection
        habits={habits}
        uncheckedHabits={uncheckedHabits}
        todayDone={todayDone}
        todayRowsCount={todayRows.length}
        onCompleteHabit={handleCompleteHabit}
        onCatchUpHabit={handleCatchUpHabit}
        compact={showRail}
      />
    ) : null;

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: topPadding,
          paddingHorizontal: isDesktop ? 32 : 16,
          paddingBottom: isDesktop ? 48 : 32,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="w-full max-w-6xl mx-auto flex-1">
        {/* Top Header */}
        <TopHeader
          showRailToggle={isWideDesktop}
          railCollapsed={isRailCollapsed}
          onToggleRail={() => setIsRailCollapsed((prev) => !prev)}
          onQuickCapture={() => setShowQuickCapture(true)}
        />

        <View className={cn(showRail ? 'flex-row items-start gap-8' : 'gap-4')}>
          <View className={cn('min-w-0', showRail ? 'flex-1 gap-4' : 'gap-4')}>
        {capturedHint ? (
          <View className="flex-row items-center gap-1.5 px-1">
            <Ionicons
              name="checkmark-circle"
              size={14}
              color={isDark ? colors.accentDark : colors.accent}
            />
            <Text
              accessibilityLiveRegion="polite"
              className="font-sans text-xs text-ink dark:text-ink-dark"
            >
              已记入收件箱，稍后在收件箱澄清
            </Text>
          </View>
        ) : null}

        {/* Filter and Context Card — Primary Engine Input */}
        <FilterContextCard settings={settings} update={update} />

        {/* Issue #61: on narrow / single-column screens, surface unchecked habits
         *  above the hero with one-tap check-in; on wide desktop they live
         *  inside the right-rail habit card so the hero stays the #1 focal block. */}
        {!showRail && uncheckedHabits.length > 0 ? (
          <Card variant="outlined" className="gap-1 px-4 pb-2 pt-3">
            <View className="flex-row items-center justify-between pb-1">
              <View className="flex-row items-center gap-2">
                <Ionicons
                  name="leaf-outline"
                  size={14}
                  color={isDark ? colors.accentDark : colors.accent}
                />
                <Text className="font-sans text-xs font-semibold text-muted dark:text-muted-dark">
                  今日习惯待打卡
                </Text>
                <View className="min-w-[20px] items-center rounded-full bg-accent-soft px-1.5 py-px dark:bg-accent-soft-dark">
                  <Text className="font-sans text-[11px] font-bold text-accent dark:text-accent-dark">
                    {uncheckedHabits.length}
                  </Text>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="查看全部习惯"
                hitSlop={CHIP_HIT_SLOP}
                onPress={() => router.push('/habits')}
              >
                <Text className="font-sans text-xs font-medium text-muted hover:text-ink dark:text-muted-dark dark:hover:text-ink-dark">
                  全部
                </Text>
              </Pressable>
            </View>
            <View>
              {uncheckedHabits.slice(0, 3).map((row, index) => (
                <View
                  key={row.habit.id}
                  className={cn(
                    'flex-row items-center justify-between py-2',
                    index > 0 && 'border-t border-border/50 dark:border-border-dark/50',
                  )}
                >
                  <Text
                    className="mr-2 flex-1 font-sans text-sm font-medium text-ink dark:text-ink-dark"
                    numberOfLines={1}
                  >
                    {row.habit.title}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`快速打卡：${row.habit.title}`}
                    hitSlop={CHIP_HIT_SLOP}
                    onPress={() => handleCompleteHabit(row.today!.id, row.habit)}
                    className="h-7 items-center justify-center rounded-full border border-accent/30 bg-accent-soft px-3 transition-colors hover:bg-accent/10 active:bg-accent/15 dark:border-accent-dark/40 dark:bg-accent-soft-dark"
                  >
                    <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                      ✓ 打卡
                    </Text>
                  </Pressable>
                </View>
              ))}
              {uncheckedHabits.length > 3 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="查看全部未打卡习惯"
                  onPress={() => router.push('/habits')}
                  className="border-t border-border/50 py-2 dark:border-border-dark/50"
                >
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                    还有 {uncheckedHabits.length - 3} 项…
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </Card>
        ) : null}

        {mutationError !== null ? (
          <Text className="mt-2 font-sans text-sm text-danger">{errorMessage(mutationError)}</Text>
        ) : null}
        {settingsError !== null ? (
          <Text className="mt-2 font-sans text-sm text-danger">{errorMessage(settingsError)}</Text>
        ) : null}
        {calendarImportError !== null ? (
          <Text className="mt-2 font-sans text-xs text-muted dark:text-muted-dark">
            {calendarImportError}
          </Text>
        ) : null}

          {error !== null ? (
            <Card variant="outlined" className="items-center p-6">
              <Text className="font-sans text-sm font-semibold text-danger dark:text-danger-dark">加载执行池失败</Text>
              <Text className="mt-1 font-sans text-xs text-muted dark:text-muted-dark">{errorMessage(error)}</Text>
            </Card>
          ) : data === null ? (
            <Card variant="outlined" className="items-center gap-3 p-6">
              <View className="flex-row items-center gap-2">
                <View className="h-4 w-16 rounded-full bg-surface-container dark:bg-surface-container-dark" />
                <View className="h-4 w-12 rounded-full bg-surface-container/60 dark:bg-surface-container-dark/60" />
              </View>
              <View className="h-6 w-3/4 rounded-lg bg-surface-container dark:bg-surface-container-dark" />
              <Text className="font-sans text-xs font-medium text-muted dark:text-muted-dark">加载中…</Text>
            </Card>
          ) : data.poolEmpty ? (
            <>
              <EmptyExecutionPool />
              {!showRail ? entries : null}
            </>
          ) : (
            <>
              {displayed !== null &&
              displayed.action.kind !== 'habit' &&
              shouldOfferReclarify(displayed.action.consecutiveSkips) ? (
                <View className="flex-row items-center gap-3 rounded-2xl border border-warning/30 bg-tag-earth-3-bg p-3.5 dark:border-warning-dark/40 dark:bg-warning-dark/10">
                  <Ionicons
                    name="refresh-outline"
                    size={16}
                    color={isDark ? colors.warningDark : colors.warning}
                  />
                  <Text className="flex-1 font-sans text-sm font-medium leading-5 text-ink dark:text-ink-dark">
                    这个任务已连续跳过 {displayed.action.consecutiveSkips} 次 — 重新明确下一步？
                  </Text>
                  <Button
                    size="sm"
                    label="重新明晰"
                    variant="secondary"
                    onPress={() =>
                      router.push(`/reclarify/${displayed.action.id}?kind=${displayed.action.kind}`)
                    }
                  />
                </View>
              ) : null}

              {displayed !== null ? (
                <>
                  {/* Recommendation Hero Card — the one focal point of the
                      screen: the action, why it was picked, and its three
                      decisions (开始 / 换一个 / 稍后) in a footer bar inside
                      the same card, so the choice reads as one unit. */}
                  <View className="overflow-hidden rounded-2xl border border-accent/25 bg-surface shadow-md dark:border-accent-dark/30 dark:bg-surface-dark">
                    <View className="px-5 pb-4 pt-4 md:px-6 md:pt-5">
                      <View className="mb-3 flex-row items-center justify-between">
                        <View className="flex-row items-center gap-2">
                          <Tag label={KIND_LABELS[displayed.action.kind]} tone="accent" />
                          {displayed.action.estMinutes > 0 ? (
                            <Tag label={`${displayed.action.estMinutes} 分钟`} tone="neutral" />
                          ) : null}
                        </View>
                        <View className="-mr-2 -mt-1 flex-row items-center gap-0.5">
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`完成行动：${displayed.action.title}`}
                            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                            onPress={() => handleComplete(displayed.action)}
                            className="h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-accent-soft active:bg-accent-soft dark:hover:bg-accent-soft-dark"
                          >
                            <Ionicons
                              name="checkmark-circle-outline"
                              size={19}
                              color={isDark ? colors.accentDark : colors.accent}
                            />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`更多操作：${displayed.action.title}`}
                            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                            onPress={() => setHeroMenuTargetId(displayed.action.id)}
                            className="h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-subtle active:bg-subtle dark:hover:bg-surface-container-dark"
                          >
                            <Ionicons
                              name="ellipsis-horizontal"
                              size={16}
                              color={isDark ? colors.mutedDark : colors.muted}
                            />
                          </Pressable>
                        </View>
                      </View>
                      <Text className="font-display text-[22px] font-bold leading-8 tracking-tight text-ink dark:text-ink-dark md:text-[26px] md:leading-9">
                        {displayed.action.title}
                      </Text>
                      {displayed.action.kind === 'next' &&
                      (displayed.action as NextCandidate).note !== undefined ? (
                        // The hero is the ONLY place this action renders (the
                        // list excludes it), so its note preview must ride here
                        // too — same two-line inline run as an alternative row.
                        <MarkdownNote
                          mode="inline"
                          numberOfLines={2}
                          className="mt-2"
                          value={(displayed.action as NextCandidate).note ?? ''}
                        />
                      ) : null}
                      {hasHeroMeta ? (
                        <View className="mt-2.5 flex-row flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          {heroProjectTitle !== undefined ? (
                            <View className="flex-row items-center gap-1">
                              <Ionicons
                                name="folder-outline"
                                size={13}
                                color={isDark ? colors.mutedDark : colors.muted}
                              />
                              <Text className="font-sans text-[13px] text-muted dark:text-muted-dark">
                                {heroProjectTitle}
                              </Text>
                            </View>
                          ) : null}
                          {heroStartsAt !== null ? (
                            <View className="flex-row items-center gap-1">
                              <Ionicons
                                name="calendar-outline"
                                size={13}
                                color={isDark ? colors.mutedDark : colors.muted}
                              />
                              <Text className="font-sans text-[13px] text-muted dark:text-muted-dark">
                                {heroStartsAt}
                              </Text>
                            </View>
                          ) : null}
                          <DeadlineChip deadline={displayed.action.deadline} now={now} />
                        </View>
                      ) : null}

                      {displayReasons.length > 0 ? (
                        <View className="mt-4 flex-row flex-wrap items-center gap-1.5 border-t border-dashed border-border pt-3 dark:border-border-dark">
                          <Text className="mr-0.5 font-sans text-xs font-semibold text-ink/70 dark:text-ink-dark/70">
                            为什么是它？
                          </Text>
                          {displayReasons.map((reason, idx) => {
                            const primary = idx === primaryReasonIndex;
                            return (
                              <View
                                key={`${reason.type}-${reason.code}`}
                                className={cn(
                                  'rounded-md px-2 py-0.5',
                                  primary
                                    ? 'bg-accent-soft dark:bg-accent-soft-dark'
                                    : 'bg-subtle dark:bg-subtle-dark',
                                )}
                              >
                                <Text
                                  className={cn(
                                    'font-sans text-xs',
                                    primary
                                      ? 'font-semibold text-accent dark:text-accent-dark'
                                      : 'text-muted dark:text-muted-dark',
                                  )}
                                >
                                  {primary ? '★ ' : ''}
                                  {reason.detail === 'earliest-deadline'
                                    ? '临期事项中最早截止'
                                    : REASON_LABELS[reason.code]}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      ) : null}
                    </View>

                    {/* Decision bar */}
                    <View className="flex-row flex-wrap items-center gap-2.5 border-t border-border/70 bg-subtle/70 px-5 py-3.5 dark:border-border-dark/70 dark:bg-subtle-dark/70 md:px-6">
                      {focusEnabled ? (
                        <Button
                          size="lg"
                          label="开始"
                          className="w-full md:w-auto md:min-w-[160px]"
                          leading={
                            <Ionicons
                              name="play"
                              size={15}
                              color={isDark ? colors.onAccentDark : colors.onAccent}
                            />
                          }
                          onPress={() => router.push(focusHref(displayed.action))}
                        />
                      ) : null}
                      <View className="flex-1 flex-row gap-2.5 md:flex-none">
                        <Button
                          label="换一个"
                          variant="secondary"
                          className="flex-1 md:h-11 md:flex-none md:px-5"
                          disabled={eligible.length < 2}
                          onPress={() => void handleSkip()}
                        />
                        <Button
                          label="稍后"
                          variant="secondary"
                          className="flex-1 md:h-11 md:flex-none md:px-5"
                          onPress={() =>
                            setSnoozeTarget({ kind: displayed.action.kind, id: displayed.action.id })
                          }
                        />
                      </View>
                      {eligible.length === 1 ? (
                        <Text className="w-full text-center font-sans text-xs text-muted dark:text-muted-dark md:ml-auto md:w-auto">
                          暂无其他备选
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  <ActionMenuModal
                    visible={heroMenuEntry !== undefined}
                    actionTitle={heroMenuEntry?.action.title ?? ''}
                    canEdit={
                      heroMenuEntry !== undefined && heroMenuEntry.action.kind !== 'habit'
                    }
                    onClose={() => setHeroMenuTargetId(null)}
                    onEdit={() => {
                      if (heroMenuEntry !== undefined) {
                        handleEdit(heroMenuEntry.action);
                      }
                    }}
                    onSnooze={() => {
                      if (heroMenuEntry !== undefined) {
                        handleSnooze(heroMenuEntry.action.kind, heroMenuEntry.action.id);
                      }
                    }}
                    onArchiveToSomeday={
                      heroMenuEntry !== undefined && heroMenuEntry.action.kind !== 'habit'
                        ? () =>
                            handleArchive(
                              heroMenuEntry.action.kind as 'next' | 'calendar',
                              heroMenuEntry.action.id,
                            )
                        : undefined
                    }
                    onTrash={() => {
                      if (heroMenuEntry !== undefined) {
                        handleTrash(heroMenuEntry.action.kind, heroMenuEntry.action.id);
                      }
                    }}
                  />
                </>
              ) : data.filtered.length > 0 ? (
                <Card variant="outlined" className="items-center p-6">
                  <Text className="font-sans text-base font-semibold text-ink dark:text-ink-dark">
                    {data.filtered.every(({ rule }) => rule === 'too-long')
                      ? '没有任何适合当前可用时间的行动'
                      : '暂时没有可执行的行动'}
                  </Text>
                  {data.filtered.some(({ rule }) => rule === 'too-long') ? (
                    <Text className="mt-1 font-sans text-xs text-muted dark:text-muted-dark">
                      试试调整可用时间。
                    </Text>
                  ) : null}
                  <View className="mt-4 w-full border-t border-border/40 pt-3 dark:border-border-dark/40">
                    <FilteredActions entries={data.filtered} onEdit={handleEdit} />
                  </View>
                </Card>
              ) : null}

              {data.snoozed.length > 0 ? (
                <SnoozedActions
                  entries={data.snoozed}
                  now={now}
                  onRestore={({ action, until }) =>
                    restore({ actionKind: action.kind, actionId: action.id, expectedUntil: until })
                  }
                  onReschedule={({ action, until }) =>
                    setSnoozeTarget({ kind: action.kind, id: action.id, until })
                  }
                  onComplete={handleComplete}
                />
              ) : null}

              {/* Compact stats line — hidden when every candidate was filtered:
                  0/N · 0 分钟 · 轻 would be noise, not a summary. The wide
                  layout moves the summary into the right rail. */}
              {!showRail && eligible.length > 0 ? (
                <StatsLine
                  eligibleCount={eligible.length}
                  totalCount={totalCount}
                  totalEst={totalEst}
                />
              ) : null}

              {!showRail ? entries : null}

              {/* The alternative list — everything except the hero card, so
                  the same action never appears twice. Hidden entirely when
                  the recommendation is the only eligible item. */}
              {alternativeEntries.length > 0 ? (
                <View className="mt-2 gap-2">
                  <View className="flex-row items-center justify-between pl-1">
                    <Text className="font-sans text-[13px] font-semibold text-ink dark:text-ink-dark">
                      可执行备选事项 ({alternativeEntries.length})
                    </Text>
                    <Button
                      size="sm"
                      variant="ghost"
                      label={isListExpanded ? '收起清单' : '展开清单'}
                      className="-mr-2"
                      onPress={() => setIsListExpanded((prev) => !prev)}
                    />
                  </View>
                  {isListExpanded ? (
                    <View className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-2xs dark:border-border-dark/70 dark:bg-surface-dark">
                    {alternativeEntries.map((entry, index) => (
                      <ActionRow
                        key={entry.action.id}
                        isFirst={index === 0}
                        entry={entry}
                        now={now}
                        projectName={
                          entry.action.projectId !== undefined
                            ? projectTitles[entry.action.projectId]
                            : undefined
                        }
                        onComplete={handleComplete}
                        onSnooze={handleSnooze}
                        onArchive={handleArchive}
                        onTrash={handleTrash}
                        onEdit={handleEdit}
                      />
                    ))}
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => setIsListExpanded(true)}
                      accessibilityRole="button"
                      accessibilityLabel="展开备选事项清单"
                      className="rounded-2xl border border-dashed border-border bg-surface/50 p-3.5 transition-colors hover:bg-surface dark:border-border-dark dark:bg-surface-dark/40"
                    >
                      <Text className="text-center font-sans text-xs text-muted dark:text-muted-dark">
                        已折叠 {alternativeEntries.length} 项备选事项 · 点击展开查看完整列表
                      </Text>
                    </Pressable>
                  )}
                </View>
              ) : null}

              {/* The explainable exclusions stay visible even when another
                  action is eligible: a window/prerequisite-hidden next
                  action is editable from this list (issue #98). */}
              {eligible.length > 0 && data.filtered.length > 0 ? (
                <Card variant="subtle" className="gap-1 p-4">
                  <FilteredActions entries={data.filtered} onEdit={handleEdit} />
                </Card>
              ) : null}
            </>
          )}

          {/* Habit Section — mobile and tablet stay single-column. */}
          {!showRail ? habitSection : null}
          </View>

          {/* Desktop right rail — the third column on a wide window. */}
          {showRail ? (
            <View className="w-64 shrink-0 gap-3.5">
              {eligible.length > 0 ? (
                <DesktopStatsCard
                  eligibleCount={eligible.length}
                  totalCount={totalCount}
                  totalEst={totalEst}
                />
              ) : null}
              {error === null && data !== null ? entries : null}
              {habitSection}
            </View>
          ) : null}
        </View>
        </View>
      </ScrollView>

      <SnoozeSheet
        open={snoozeTarget !== null}
        currentUntil={snoozeTarget?.until}
        now={now}
        onClose={() => setSnoozeTarget(null)}
        onSelect={async (target) => {
          if (snoozeTarget === null) return false;
          return snooze({
            actionKind: snoozeTarget.kind,
            actionId: snoozeTarget.id,
            snoozedUntil: target,
            expectedUntil: snoozeTarget.until,
          });
        }}
      />

      <EditActionModal
        action={editingAction}
        visible={editingAction !== null}
        onClose={() => setEditingAction(null)}
        onSaved={() => setEditingAction(null)}
      />

      <CalendarEditModal
        action={editingCalendar}
        visible={editingCalendar !== null}
        onClose={() => setEditingCalendar(null)}
        onSaved={() => setEditingCalendar(null)}
      />

      <QuickCaptureModal
        visible={showQuickCapture}
        onClose={() => setShowQuickCapture(false)}
        onAdd={addInboxItem}
        onCaptured={() => {
          setShowQuickCapture(false);
          setCapturedHint(true);
        }}
        onCapturedAndClarify={(item, schedule) => {
          setShowQuickCapture(false);
          router.push(clarifyHrefWithSchedule(item.id, schedule));
        }}
        error={captureError}
      />

      <HabitWindowConfirmModal
        visible={windowConfirm !== null}
        habitTitle={windowConfirm?.habitTitle ?? ''}
        windowStart={windowConfirm?.windowStart ?? ''}
        windowEnd={windowConfirm?.windowEnd ?? ''}
        onCancel={() => setWindowConfirm(null)}
        onConfirm={() => {
          if (!windowConfirm) return;
          const { habitDayId } = windowConfirm;
          setWindowConfirm(null);
          void complete({ actionKind: 'habit', actionId: habitDayId, overrideWindow: true }).then((ok) => {
            if (ok) reloadHabits();
          });
        }}
      />
    </View>
  );
}
