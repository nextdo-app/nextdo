/**
 * The Projects tab (design §4.2 — Paper Serenity rework): project cards
 * with the derived stats (progress, earliest open deadline, the current
 * next-action sub-card, the missing-next warning, the stall tag) + the
 * filter chips (进行中 / 无下一步 / 已归档, counts derived live) + the
 * inline new-project form.
 *
 * Data: `useProjectCards` (the watched `projectCardsWatchQuery` — counts,
 * deadline, last progress and the next action all re-derive themselves on
 * action changes). The stall flag is derived in this screen from the watch
 * row + the app clock (`isProjectStalled` — the watch mapper does not
 * tick). Presentational otherwise; the new project goes through
 * `useAddProject` (component-guidelines).
 *
 * Row tap → the project detail route (`/projects/[id]`). The inline
 * `NewProjectForm` creates the project ONLY (no first action — contexts
 * belong to actions; the first action lands via the detail's AddActionForm
 * or the Clarify wizard's project form).
 */
import { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button, Card, EmptyState, ProgressBar, Tag, ValueChips, cn, colors } from '@nextdo/ui';
import type { ProjectCard } from '@nextdo/db';
import { deadlineStatus, type Value } from '@nextdo/core';
import { useProjectCards, isProjectStalled } from '@/hooks/use-project-cards';
import { useAddProject } from '@/hooks/use-add-project';
import { useAppClock } from '@/hooks/use-app-clock';
import { DateTimePicker } from '@/components/datetime-picker';
import { DeadlineChip } from '@/components/deadline-chip';
import { FormField } from '@/components/form-field';
import { PickerField } from '@/components/picker-field';
import { localDateTimeToIso } from '@/lib/clarify-flow';
import { formatDateTimeValue } from '@/lib/datetime-field';
import { errorMessage } from '@/lib/error-messages';
import { useAppTheme } from '@/lib/theme';
import { useIsDesktop } from '@/lib/use-is-desktop';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import { ScreenHeader } from '@/components/screen-header';

type FilterKind = 'active' | 'no-next' | 'archived';

const INPUT_CLASS =
  'rounded-lg border border-border bg-surface px-3.5 py-2.5 font-sans text-[15px] text-ink placeholder:text-faint focus:border-accent dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark dark:placeholder:text-faint-dark dark:focus:border-accent-dark';

/** The inline new-project form (title + outcome + value 1–5 + optional
 *  deadline). Project only — no context field (contexts belong to
 *  actions). */
function NewProjectForm({ onDone }: { onDone: () => void }) {
  const { add, error } = useAddProject();
  const now = useAppClock();
  const [title, setTitle] = useState('');
  const [outcome, setOutcome] = useState('');
  const [value, setValue] = useState<Value>(3);
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` as picked (task 10-17); '' = none. */
  const [deadline, setDeadline] = useState('');
  const [showDeadlinePicker, setShowDeadlinePicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = title.trim() !== '' && outcome.trim() !== '' && !submitting;

  const create = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    const deadlineIso = deadline === '' ? undefined : (localDateTimeToIso(deadline) ?? undefined);
    const ok = await add({ title, outcome, value, deadline: deadlineIso });
    setSubmitting(false);
    // A failed write keeps the form open with the input and the hook's
    // error: closing it would unmount the only place the error shows.
    if (!ok) return;
    setTitle('');
    setOutcome('');
    setValue(3);
    setDeadline('');
    onDone();
  };

  return (
    <Card className="max-w-2xl gap-4 p-5">
      <View className="gap-0.5">
        <Text className="font-display text-base font-bold text-ink dark:text-ink-dark">新项目</Text>
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">
          明确具体成果，让每个项目都有清晰的完成标准。
        </Text>
      </View>
      <FormField label="项目标题">
        <TextInput
          className={INPUT_CLASS}
          placeholder="项目标题"
          value={title}
          onChangeText={setTitle}
        />
      </FormField>
      <FormField label="完成是什么样（结果）">
        <TextInput
          className={INPUT_CLASS}
          placeholder="完成是什么样（结果）"
          value={outcome}
          onChangeText={setOutcome}
        />
      </FormField>
      <ValueChips value={value} onChange={setValue} />
      <FormField label="截止时间">
        <PickerField
          label="截止时间"
          value={formatDateTimeValue(deadline)}
          placeholder="截止时间（可选）"
          onPress={() => setShowDeadlinePicker(true)}
          onClear={() => setDeadline('')}
        />
      </FormField>
      {showDeadlinePicker ? (
        <DateTimePicker
          mode="datetime"
          title="选择截止时间"
          value={deadline}
          now={now}
          onConfirm={setDeadline}
          onClose={() => setShowDeadlinePicker(false)}
        />
      ) : null}
      {error !== null ? <Text className="font-sans text-sm text-danger">{errorMessage(error)}</Text> : null}
      <View className="mt-1 flex-row gap-2.5">
        <Button label="创建" onPress={() => void create()} disabled={!canSubmit} />
        <Button label="取消" variant="secondary" onPress={onDone} />
      </View>
    </Card>
  );
}

/** One filter chip (进行中 / 无下一步 / 已归档) with its live count. */
function FilterChip({
  label,
  count,
  active,
  onPress,
}: {
  label: string;
  count: number;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${count}`}
      accessibilityState={{ selected: active }}
      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
      onPress={onPress}
      className={cn(
        'h-8 flex-row items-center rounded-lg px-3.5 transition-colors',
        active
          ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
          : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
      )}
    >
      <Text
        className={cn(
          'font-sans text-[13px] tabular-nums',
          active
            ? 'font-semibold text-accent dark:text-accent-dark'
            : 'font-medium text-muted dark:text-muted-dark',
        )}
      >
        {label} {count}
      </Text>
    </Pressable>
  );
}

/** One project card (design §4.2): status dot + title + deadline chips,
 *  the progress bar, the current next-action block, and the warning zone
 *  (missing-next wins; else the stall tag). The whole card is the one
 *  button — the 澄清下一步 hint inside the warning is a visual cue for the
 *  same navigation, not a nested button. */
function ProjectCardRow({
  card,
  now,
}: {
  card: ProjectCard;
  now: Date;
}) {
  const { isDark } = useAppTheme();
  const total = card.openCount + card.completedCount;
  const missingNext = card.status === 'active' && card.openCount === 0;
  // The soonest open-action deadline is usually the next action's own one,
  // which the sub-card below already shows — repeating it in the header put
  // the same date on the card twice (three times with an equal project
  // deadline) and squeezed the title to 「发布 N…」 on phones.
  const showEarliestActionDeadline =
    card.earliestOpenDeadline !== null &&
    card.earliestOpenDeadline !== card.nextAction?.deadline &&
    deadlineStatus(card.earliestOpenDeadline, now) !== 'none';
  const hasHeaderChips =
    deadlineStatus(card.deadline, now) !== 'none' || showEarliestActionDeadline;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开项目：${card.title}`}
      className="flex-1"
      onPress={() => router.push(`/projects/${card.id}`)}
    >
      <Card
        variant="outlined"
        className="h-full gap-3.5 p-4 shadow-2xs transition-colors hover:border-accent/30 dark:hover:border-accent-dark/40 md:p-5"
      >
        {/* Title + deadline chips: one row from md up; on phones the chips
            drop under the title (indented past the dot) so they never
            truncate it. */}
        <View className="gap-2 md:flex-row md:items-center md:gap-2.5">
          <View className="flex-row items-center gap-2.5 md:min-w-0 md:flex-1">
            <View
              className={cn(
                'h-2 w-2 shrink-0 rounded-full',
                card.status === 'active'
                  ? 'bg-accent dark:bg-accent-dark'
                  : 'bg-faint dark:bg-faint-dark',
              )}
            />
            <Text
              className="flex-1 font-sans text-base font-semibold leading-snug text-ink dark:text-ink-dark"
              numberOfLines={1}
            >
              {card.title}
            </Text>
          </View>
          {hasHeaderChips ? (
            <View className="flex-row flex-wrap items-center gap-2 pl-[18px] md:pl-0">
              {/* The PROJECT's own deadline (issue #16), unprefixed… */}
              <DeadlineChip deadline={card.deadline} now={now} />
              {/* …and the soonest deadline among its OPEN actions, prefixed so
                  the two are never confused. Also a DeadlineChip so the
                  urgency wording matches everywhere. */}
              {showEarliestActionDeadline ? (
                <DeadlineChip deadline={card.earliestOpenDeadline} now={now} prefix="行动" />
              ) : null}
            </View>
          ) : null}
        </View>

        <View className="flex-row items-center gap-3">
          <ProgressBar
            value={total > 0 ? card.completedCount / total : 0}
            className="flex-1"
          />
          <Text className="font-sans text-xs tabular-nums text-muted dark:text-muted-dark">
            {card.completedCount}/{total} 行动
          </Text>
        </View>

        {card.nextAction !== null ? (
          <View className="gap-1 rounded-xl bg-subtle px-3.5 py-3 dark:bg-subtle-dark">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-sans text-[11px] font-semibold text-accent dark:text-accent-dark">
                ▶ 当前下一步行动
              </Text>
              <DeadlineChip deadline={card.nextAction.deadline} now={now} />
            </View>
            <Text className="font-sans text-sm font-medium leading-snug text-ink dark:text-ink-dark" numberOfLines={2}>
              {card.nextAction.title}
            </Text>
          </View>
        ) : null}

        {missingNext ? (
          <View className="flex-row items-center gap-3 rounded-xl border border-warning/25 bg-tag-earth-3-bg px-3.5 py-3 dark:border-warning-dark/30 dark:bg-warning-dark/10">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-sans text-xs font-semibold text-warning dark:text-warning-dark">
                ⚠ 缺少下一步 · 项目处于停滞风险
              </Text>
              <Text className="font-sans text-xs leading-5 text-muted dark:text-muted-dark">
                没有进行中的行动 — 去项目详情加一条明确的下一步。
              </Text>
            </View>
            <View className="h-8 shrink-0 flex-row items-center gap-0.5 rounded-lg border border-border bg-surface pl-3 pr-2 dark:border-border-dark dark:bg-surface-dark">
              <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
                澄清下一步
              </Text>
              <Ionicons
                name="chevron-forward"
                size={13}
                color={isDark ? colors.mutedDark : colors.muted}
              />
            </View>
          </View>
        ) : isProjectStalled(card, now) ? (
          <Tag label="14 天无进展" tone="neutral" className="self-start" />
        ) : null}
      </Card>
    </Pressable>
  );
}

export default function ProjectsScreen() {
  const { data: cards, error } = useProjectCards();
  const now = useAppClock();
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState<FilterKind>('active');
  const topPadding = useScreenTopPadding();
  const isDesktop = useIsDesktop();
  const { isDark } = useAppTheme();
  const activeCards = cards.filter((card) => card.status === 'active');
  const noNextCards = activeCards.filter((card) => card.openCount === 0);
  const archivedCards = cards.filter((card) => card.status !== 'active');
  const visible =
    filter === 'active' ? activeCards : filter === 'no-next' ? noNextCards : archivedCards;

  const filterMeta: Record<
    FilterKind,
    { label: string; count: number; emptyTitle: string; emptyHint: string }
  > = {
    active: {
      label: '进行中',
      count: activeCards.length,
      emptyTitle: '还没有进行中的项目',
      emptyHint: '需要多个步骤才能完成的事，就是一个项目。点上方「＋ 新建项目」。',
    },
    'no-next': {
      label: '无下一步',
      count: noNextCards.length,
      emptyTitle: '没有缺少下一步的项目',
      emptyHint: '所有进行中的项目都挂着明确的下一步行动。',
    },
    archived: {
      label: '已归档',
      count: archivedCards.length,
      emptyTitle: '还没有归档的项目',
      emptyHint: '完成、搁置或放弃的项目会出现在这里。',
    },
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ paddingTop: topPadding }}
      className="w-full flex-1 bg-canvas px-4 dark:bg-canvas-dark lg:px-8"
    >
      <View className="mx-auto w-full max-w-6xl flex-1">
      {/* Header block (design §4.2) */}
      <ScreenHeader
        title="项目"
        subtitle="需要多个行动才能完成的具体结果。每个进行中的项目都应有一个明确的下一步。"
      />

      {/* Filter segments (counts derived live from the watch rows) + the
          new-project entry; the entry wraps under the segments on phones. */}
      <View className="flex-row flex-wrap items-center justify-between gap-3">
        <View className="flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
          {(['active', 'no-next', 'archived'] as const).map((kind) => (
            <FilterChip
              key={kind}
              label={filterMeta[kind].label}
              count={filterMeta[kind].count}
              active={filter === kind}
              onPress={() => setFilter(kind)}
            />
          ))}
        </View>
        {showForm ? null : (
          <Button
            label="＋ 新建项目"
            variant="tinted"
            className="w-full md:w-auto"
            onPress={() => setShowForm(true)}
          />
        )}
      </View>

      {showForm ? (
        <View className="mt-4">
          <NewProjectForm onDone={() => setShowForm(false)} />
        </View>
      ) : null}

      <View className="mt-4 flex-1">
        {error !== null ? (
          <EmptyState title="加载项目失败" hint={errorMessage(error)} />
        ) : visible.length === 0 ? (
          // Same dashed panel + icon badge as the inbox / review empty
          // states, instead of bare text floating mid-screen.
          <EmptyState
            title={filterMeta[filter].emptyTitle}
            hint={filterMeta[filter].emptyHint}
            icon={
              <Ionicons
                name={filter === 'archived' ? 'archive-outline' : 'folder-open-outline'}
                size={22}
                color={isDark ? colors.mutedDark : colors.muted}
              />
            }
            className="flex-initial rounded-2xl border border-dashed border-border py-10 dark:border-border-dark"
          />
        ) : (
          <FlatList
            key={isDesktop ? 'projects-grid-2' : 'projects-grid-1'}
            data={visible}
            numColumns={isDesktop ? 2 : 1}
            keyExtractor={(item) => item.id}
            className={isDesktop ? '-mx-1.5' : undefined}
            contentContainerClassName="gap-3 pb-8"
            renderItem={({ item }) => (
              <View className={cn('min-w-0', isDesktop ? 'w-1/2 px-1.5' : 'w-full')}>
                <ProjectCardRow card={item} now={now} />
              </View>
            )}
          />
        )}
      </View>
      </View>
    </KeyboardAvoidingView>
  );
}
