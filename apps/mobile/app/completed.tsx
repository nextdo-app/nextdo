/**
 * The 「已完成行动」 window (issue 27).
 *
 * A focus session ending no longer completes its action (see focus/[id].tsx),
 * so "done" became a decision the user makes — and therefore a decision the
 * user can take back. This screen is where both halves live:
 *
 *   - every completed NextAction / CalendarAction / HabitDay with the instant of
 *     its latest completion (the live list from `useCompletedActions`);
 *   - a per-row 「恢复」 that runs the restore transaction (status → open,
 *     CompletionRecords soft-deleted) — the action goes straight back into
 *     the Now screen's execution pool, and its focus history is untouched.
 *
 * Habit 打卡 (HabitDay) are in this list on purpose: they are pool rows with
 * their own 完成 button, so excluding them would make "完成即可逆" false for
 * the entries the user taps most often. Their title/estimate/project come
 * from the parent Habit — the day row itself carries none.
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { useState } from 'react';
import { FlatList, Text, TextInput, View } from 'react-native';
import { Button, EmptyState, Tag } from '@nextdo/ui';
import type { CompletedAction } from '@nextdo/db';
import { useCompletedActions } from '@/hooks/use-completed-actions';
import { useReopenAction } from '@/hooks/use-reopen-action';
import { useProjectTitles } from '@/hooks/use-project-titles';
import { errorMessage } from '@/lib/error-messages';
import { formatLocalDateTime } from '@/lib/format';
import { KIND_LABELS } from '@/lib/kind-labels';
import { goBack } from '@/lib/go-back';
import { groupedRowClass } from '@/lib/grouped-row';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import { FormField } from '@/components/form-field';

/** One completed action + the 恢复 that takes it back. */
function CompletedRow({
  entry,
  projectName,
  index,
  count,
  onRestore,
}: {
  entry: CompletedAction;
  projectName: string | undefined;
  index: number;
  count: number;
  onRestore: () => void;
}) {
  return (
    <View className={groupedRowClass(index, count, 'gap-2.5 md:flex-row md:items-center md:gap-4')}>
      <View className="min-w-0 flex-1 flex-row items-start gap-3">
        <View className="mt-[7px] h-2 w-2 shrink-0 rounded-full bg-accent/70 dark:bg-accent-dark/70" />
        <View className="min-w-0 flex-1 gap-1.5">
          <Text className="font-sans text-[15px] font-medium leading-snug text-ink dark:text-ink-dark">
            {entry.title}
          </Text>
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <Tag label={KIND_LABELS[entry.kind]} />
            {projectName !== undefined ? <Tag label={projectName} /> : null}
            {entry.estMinutes > 0 ? (
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                预计 {entry.estMinutes} 分钟
              </Text>
            ) : null}
            <Text className="font-sans text-xs text-muted dark:text-muted-dark">
              {entry.completedAt === null ? '完成时间未知' : `完成于 ${formatLocalDateTime(entry.completedAt)}`}
            </Text>
          </View>
        </View>
      </View>
      {/* Phones: the action sits under the text, aligned past the dot (the
          inbox row layout); md+: on the right of the same row. */}
      <View className="flex-row pl-5 md:pl-0">
        <Button size="sm" label="恢复为未完成" variant="secondary" onPress={onRestore} />
      </View>
    </View>
  );
}

export default function CompletedScreen() {
  const { enabled: focusEnabled } = useFocusPreferences();
  const { data, error } = useCompletedActions();
  const { reopen, error: reopenError } = useReopenAction();
  const projectTitles = useProjectTitles();
  const [search, setSearch] = useState('');
  const topPadding = useScreenTopPadding();
  const query = search.trim().toLowerCase();
  const rows = query === '' ? data : data.filter((entry) =>
    entry.title.toLowerCase().includes(query) ||
    (entry.projectId !== null && projectTitles[entry.projectId]?.toLowerCase().includes(query)),
  );
  const errorMessageText = error ?? reopenError;

  return (
    <View
      style={{ paddingTop: topPadding }}
      className="flex-1 bg-canvas px-4 pb-4 dark:bg-canvas-dark"
    >
      <View className="mx-auto w-full max-w-3xl flex-1">
        <View className="mb-1 items-start gap-1">
          <Button label="← 现在" variant="ghost" size="sm" className="-ml-3" onPress={() => goBack('/(tabs)/now')} />
          <Text
            accessibilityRole="header"
            className="font-display text-[28px] font-bold leading-9 tracking-tight text-ink dark:text-ink-dark"
          >
            已完成行动
          </Text>
        </View>

        <Text className="mb-4 font-sans text-[13px] leading-5 text-muted dark:text-muted-dark">
          {focusEnabled
            ? '结束专注后，仍需单独确认行动完成。恢复为未完成时，专注记录会保留。'
            : '这里记录你已完成的行动。点错了可以恢复为未完成。'}
        </Text>

        {errorMessageText !== null ? (
          <Text className="mb-2 font-sans text-sm text-danger">{errorMessage(errorMessageText)}</Text>
        ) : null}

        <View className="mb-3 gap-2">
          <FormField label="搜索已完成行动">
            <View className="flex-row items-center gap-2">
              <TextInput
                accessibilityLabel="搜索已完成行动"
                placeholder="输入行动标题或项目名称"
                value={search}
                onChangeText={setSearch}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                className="min-h-11 flex-1 rounded-xl border border-border bg-surface px-3 py-2 font-sans text-base text-ink placeholder:text-muted dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark dark:placeholder:text-muted-dark"
              />
              {search !== '' ? (
                <Button label="清除搜索" variant="ghost" className="min-h-11" onPress={() => setSearch('')} />
              ) : null}
            </View>
          </FormField>
          <Text className="font-sans text-xs text-muted dark:text-muted-dark">
            显示 {rows.length} / {data.length} 条
          </Text>
        </View>

        {data.length === 0 ? (
          <EmptyState
            className="flex-initial py-8"
            title="还没有已完成的行动"
            hint="在「现在」页点完成，行动就会出现在这里。"
          />
        ) : rows.length === 0 ? (
          <EmptyState
            className="flex-initial py-8"
            title="没有匹配的已完成行动"
            hint="请更换关键词，或清除搜索。"
          />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(item) => `${item.kind}:${item.id}`}
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="pb-8"
            renderItem={({ item, index }) => (
              <CompletedRow
                entry={item}
                projectName={item.projectId === null ? undefined : projectTitles[item.projectId]}
                index={index}
                count={rows.length}
                onRestore={() => {
                  void reopen({ actionKind: item.kind, actionId: item.id });
                }}
              />
            )}
          />
        )}
      </View>
    </View>
  );
}
