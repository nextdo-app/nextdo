/**
 * The project detail route (design.md §4.4 — PRD R6): the project header
 * (title / status / value / outcome) + its OPEN next actions (focus / complete /
 * snooze / trash per row) + the inline add-action form (`addNextAction`
 * carrying the projectId).
 *
 * Data: the project row comes from the `useProjects` watched query (the
 * coverage tag re-derives itself when an action lands or completes); the
 * action list is query-style via `useProjectActions` (client-side
 * projectId filter, design.md §8). Project STATUS: active ↔ on-hold can be
 * switched right here (归档 / 恢复 quick actions — task 09-28 R2/R3,
 * revising the old app-ui decision); done/dropped (terminal) are still
 * decided by the weekly review only. Project fields (title/outcome/value,
 * R1) and the project's actions (title/est/value/deadline, R4) are edited
 * via inline forms. Action rows carry the read-only context chips
 * (design §4.2 — the PRD acceptance "项目详情行内 chips").
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button, Card, EmptyState, MarkdownNote, Tag, ValueChips, cn, colors, type TagTone } from '@nextdo/ui';
import { DateTimePicker } from '@/components/datetime-picker';
import { FormField } from '@/components/form-field';
import { PickerField } from '@/components/picker-field';
import { DeadlineChip } from '@/components/deadline-chip';
import { useAppTheme } from '@/lib/theme';
import { useIsDesktop } from '@/lib/use-is-desktop';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import type { Habit, NextAction, Project, ProjectStatus, Value } from '@nextdo/core';
import { useProjects } from '@/hooks/use-projects';
import { useProjectActions } from '@/hooks/use-project-actions';
import { useProjectHabits, type ProjectHabitEntry } from '@/hooks/use-project-habits';
import { useAddNextAction } from '@/hooks/use-add-next-action';
import { useStartHabit } from '@/hooks/use-start-habit';
import { useUpdateProject } from '@/hooks/use-update-project';
import { useUpdateNextAction } from '@/hooks/use-update-next-action';
import { useActionReminderField } from '@/hooks/use-action-reminder';
import { ReminderTimesField } from '@/components/reminder-times-field';
import { useCompleteAction } from '@/hooks/use-complete-action';
import { useSnoozeAction } from '@/hooks/use-snooze-action';
import { useTrashAction } from '@/hooks/use-trash-action';
import { useArchiveAction } from '@/hooks/use-archive-action';
import { useTrashProject } from '@/hooks/use-trash-project';
import { useTrashHabit } from '@/hooks/use-trash-habit';
import { useAppClock } from '@/hooks/use-app-clock';
import { errorMessage } from '@/lib/error-messages';
import { PROJECT_STATUS_LABELS } from '@/lib/status-labels';
import { localDateTimeKey, localDateTimeToIso } from '@/lib/clarify-flow';
import { formatDateTimeValue } from '@/lib/datetime-field';
import { goBack } from '@/lib/go-back';
import { SnoozeSheet } from '@/components/snooze-sheet';
import { EditHabitForm } from '@/components/edit-habit-form';
import { HabitHistoryGrid } from '@/components/habit-history-grid';
import { HabitWindowConfirmModal } from '@/components/habit-window-confirm-modal';

const STATUS_TONES: Record<ProjectStatus, TagTone> = {
  active: 'accent',
  'on-hold': 'warning',
  done: 'neutral',
  dropped: 'neutral',
};

const EST_CHIPS = [5, 10, 20, 30, 60, 120];

const INPUT_CLASS =
  'rounded-xl border border-border/80 bg-surface px-3.5 py-3 text-base text-ink placeholder:text-muted shadow-2xs focus:border-accent dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark dark:placeholder:text-muted-dark';

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={
        active
          ? 'h-8 min-w-[36px] px-2.5 items-center justify-center rounded-full bg-accent dark:bg-accent-dark'
          : 'h-8 min-w-[36px] px-2.5 items-center justify-center rounded-full border border-border dark:border-border-dark'
      }
    >
      <Text className={active ? 'text-xs font-semibold text-on-accent dark:text-on-accent-dark' : 'text-xs font-medium text-ink dark:text-ink-dark'}>{label}</Text>
    </Pressable>
  );
}

/** The inline add-action form (title + est + value + optional deadline). */
function AddActionForm({ projectId, now, onDone, onAdded }: { projectId: string; now: Date; onDone: () => void; onAdded: () => void }) {
  const { add, error } = useAddNextAction();
  const [title, setTitle] = useState('');
  const [estMinutes, setEstMinutes] = useState<number | null>(null);
  const [value, setValue] = useState<Value>(3);
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` as picked (task 10-17); '' = none. */
  const [deadline, setDeadline] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [showReminderPicker, setShowReminderPicker] = useState(false);
  const [customEst, setCustomEst] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Task 10-17: nothing is stored yet for a new action, so the field is
  // pre-filled purely from the deadline (10:00 when it is date-only).
  const reminder = useActionReminderField({ actionId: null, deadlineValue: deadline, now });

  const canSubmit = title.trim() !== '' && estMinutes !== null && !submitting;

  const applyCustomEst = () => {
    const parsed = Number(customEst);
    if (Number.isFinite(parsed) && parsed >= 1) setEstMinutes(Math.round(parsed));
    setCustomEst('');
  };

  const addAction = async () => {
    if (!canSubmit || estMinutes === null) return;
    // The domain deadline is an ISO *datetime*; the picker hands back a local
    // date — compose that local day's 23:59:59 (the same convention as the
    // Clarify wizard). The picker only ever emits a real `YYYY-MM-DD`, so
    // there is nothing left to reject here.
    const deadlineIso = deadline === '' ? undefined : (localDateTimeToIso(deadline) ?? undefined);
    setSubmitting(true);
    const ok = await add({
      title,
      estMinutes,
      value,
      projectId,
      deadline: deadlineIso,
      reminderAt: reminder.write ?? [],
    });
    setSubmitting(false);
    // A failed write keeps the form open with the input and this hook's
    // error: closing it would unmount the only place the error shows.
    if (!ok) return;
    setTitle('');
    setEstMinutes(null);
    setValue(3);
    setDeadline('');
    onAdded();
    onDone();
  };

  return (
    <Card className="gap-3">
      <Text className="text-sm font-medium text-muted dark:text-muted-dark">添加行动</Text>
      <FormField label="行动标题">
        <TextInput
          className={INPUT_CLASS}
          placeholder="下一步行动（具体的、单步的）"
          value={title}
          onChangeText={setTitle}
        />
      </FormField>
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-sm font-medium text-ink dark:text-ink-dark">预估时长（分钟）</Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {EST_CHIPS.map((chip) => (
          <Chip key={chip} label={`${chip} 分钟`} active={estMinutes === chip} onPress={() => setEstMinutes(chip)} />
        ))}
        <TextInput
          className={`${INPUT_CLASS} h-8 min-w-[84px] px-2 py-0`}
          style={{ minWidth: 84, paddingVertical: 0, paddingHorizontal: 8, textAlignVertical: 'center', fontSize: 12 }}
          placeholder="自定义"
          keyboardType="number-pad"
          value={customEst}
          onChangeText={setCustomEst}
          onSubmitEditing={applyCustomEst}
        />
      </View>
      <ValueChips value={value} onChange={setValue} />
      <FormField label="截止时间">
        <PickerField
          label="截止时间"
          value={formatDateTimeValue(deadline)}
          placeholder="截止时间（可选）"
          onPress={() => setShowPicker(true)}
          onClear={() => setDeadline('')}
        />
      </FormField>
      <FormField label="提醒时间（可选）">
        <ReminderTimesField
          values={reminder.values}
          onAdd={() => setShowReminderPicker(true)}
          onRemove={reminder.removeValue}
        />
      </FormField>
      {showPicker ? (
        <DateTimePicker
          mode="datetime"
          title="选择截止时间"
          value={deadline}
          now={now}
          onConfirm={(val) => {
            setDeadline(val);
            setShowPicker(false);
          }}
          onClose={() => setShowPicker(false)}
        />
      ) : null}
      {showReminderPicker ? (
        <DateTimePicker
          mode="datetime"
          title="选择提醒时间"
          value=""
          now={now}
          onConfirm={(val) => {
            reminder.addValue(val);
            setShowReminderPicker(false);
          }}
          onClose={() => setShowReminderPicker(false)}
        />
      ) : null}
      {error !== null ? <Text className="text-sm text-danger">{errorMessage(error)}</Text> : null}
      <View className="flex-row gap-2">
        <Button label="添加" onPress={() => void addAction()} disabled={!canSubmit} />
        <Button label="取消" variant="secondary" onPress={onDone} />
      </View>
    </Card>
  );
}

/** The inline edit-project form (R1) — same Card + chips pattern as the
 *  Projects tab's NewProjectForm, pre-filled from the current row. Status
 *  is NOT an editable field (归档/恢复 are the header's quick actions).
 *  Empty title or empty outcome cannot submit. */
function EditProjectForm({ project, now, onDone, onSaved }: { project: Project; now: Date; onDone: () => void; onSaved: () => void }) {
  const { update, error } = useUpdateProject();
  const [title, setTitle] = useState(project.title);
  const [outcome, setOutcome] = useState(project.outcome);
  const [value, setValue] = useState<Value>(project.value);
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` as picked (task 10-17); '' = none. */
  const [deadline, setDeadline] = useState(
    project.deadline === undefined ? '' : localDateTimeKey(project.deadline),
  );
  const [showDeadlinePicker, setShowDeadlinePicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = title.trim() !== '' && outcome.trim() !== '' && !submitting;

  const save = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    // `deadline: undefined` CLEARS the column (`projectToRow` maps a missing
    // deadline to NULL) — that is how 「清除」 removes an existing one.
    const deadlineIso = deadline === '' ? undefined : (localDateTimeToIso(deadline) ?? undefined);
    const ok = await update({ project, patch: { title: title.trim(), outcome: outcome.trim(), value, deadline: deadlineIso } });
    setSubmitting(false);
    if (ok) onSaved();
  };

  return (
    <Card className="gap-3">
      <Text className="text-sm font-medium text-muted dark:text-muted-dark">编辑项目</Text>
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
      {error !== null ? <Text className="text-sm text-danger">{errorMessage(error)}</Text> : null}
      <View className="flex-row gap-2">
        <Button label="保存" onPress={() => void save()} disabled={!canSubmit} />
        <Button label="取消" variant="secondary" onPress={onDone} />
      </View>
    </Card>
  );
}

/** The inline edit-action form (R4) — the same field set and Card + chips
 *  pattern as `AddActionForm`, pre-filled from the current row. The
 *  deadline input keeps the `endOfLocalDayIso` convention (YYYY-MM-DD →
 *  that local day's 23:59:59; empty clears the deadline). */
function EditActionForm({ action, now, onDone, onSaved }: { action: NextAction; now: Date; onDone: () => void; onSaved: () => void }) {
  const { update, error } = useUpdateNextAction();
  const [title, setTitle] = useState(action.title);
  const [estMinutes, setEstMinutes] = useState<number | null>(action.estMinutes);
  const [value, setValue] = useState<Value>(action.value);
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` as picked (task 10-17); '' = none. */
  const [deadline, setDeadline] = useState(
    action.deadline === undefined || action.deadline === null
      ? ''
      : localDateTimeKey(action.deadline),
  );
  const [showPicker, setShowPicker] = useState(false);
  const [showReminderPicker, setShowReminderPicker] = useState(false);
  // Task 10-17: the stored reminder is loaded once; a save only touches the
  // row when the user actually changed the field (see `reminder.write`).
  const reminder = useActionReminderField({
    actionId: action.id,
    deadlineValue: deadline,
    now,
  });
  const [customEst, setCustomEst] = useState('');
  /** Issue #63: the long-form note travels with the row and into the calendar event. */
  const [note, setNote] = useState(action.note ?? '');
  /** Task 10-22: raw Markdown in the box, rendered preview on demand. */
  const [notePreview, setNotePreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = title.trim() !== '' && estMinutes !== null && !submitting;

  const applyCustomEst = () => {
    const parsed = Number(customEst);
    if (Number.isFinite(parsed) && parsed >= 1) setEstMinutes(Math.round(parsed));
    setCustomEst('');
  };

  const save = async () => {
    if (!canSubmit || estMinutes === null) return;
    // Same convention as AddActionForm: the domain deadline is an ISO
    // *datetime*; the picker hands back a local date — compose that local
    // day's 23:59:59. `undefined` CLEARS an existing deadline.
    const deadlineIso = deadline === '' ? undefined : (localDateTimeToIso(deadline) ?? undefined);
    setSubmitting(true);
    const ok = await update({
      action,
      patch: {
        title: title.trim(),
        estMinutes,
        value,
        deadline: deadlineIso,
        note: note.trim(),
        ...(reminder.write !== undefined ? { reminderAt: reminder.write } : {}),
      },
    });
    setSubmitting(false);
    if (ok) onSaved();
  };

  return (
    <Card className="gap-3">
      <Text className="text-sm font-medium text-muted dark:text-muted-dark">编辑行动</Text>
      <FormField label="行动标题">
        <TextInput
          className={INPUT_CLASS}
          placeholder="下一步行动（具体的、单步的）"
          value={title}
          onChangeText={setTitle}
        />
      </FormField>
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-sm font-medium text-ink dark:text-ink-dark">预估时长（分钟）</Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {EST_CHIPS.map((chip) => (
          <Chip key={chip} label={`${chip} 分钟`} active={estMinutes === chip} onPress={() => setEstMinutes(chip)} />
        ))}
        <TextInput
          className={`${INPUT_CLASS} h-8 min-w-[84px] px-2 py-0`}
          style={{ minWidth: 84, paddingVertical: 0, paddingHorizontal: 8, textAlignVertical: 'center', fontSize: 12 }}
          placeholder="自定义"
          keyboardType="number-pad"
          value={customEst}
          onChangeText={setCustomEst}
          onSubmitEditing={applyCustomEst}
        />
      </View>
      <ValueChips value={value} onChange={setValue} />
      <FormField label="截止时间">
        <PickerField
          label="截止时间"
          value={formatDateTimeValue(deadline)}
          placeholder="截止时间（可选）"
          onPress={() => setShowPicker(true)}
          onClear={() => setDeadline('')}
        />
      </FormField>
      <FormField label="提醒时间（可选）">
        <ReminderTimesField
          values={reminder.values}
          onAdd={() => setShowReminderPicker(true)}
          onRemove={reminder.removeValue}
        />
      </FormField>
      <FormField label="备注">
        {note.trim() !== '' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={notePreview ? '返回编辑备注' : '预览备注'}
            onPress={() => setNotePreview((previous) => !previous)}
            className="self-start px-1 py-0.5"
          >
            <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
              {notePreview ? '编辑' : '预览'}
            </Text>
          </Pressable>
        ) : null}
        {notePreview ? (
          <View className="rounded-xl border border-border/80 bg-surface-container/40 px-3.5 py-3 dark:border-border-dark dark:bg-surface-container-dark/40">
            <MarkdownNote value={note} />
          </View>
        ) : (
          <TextInput
            className={`${INPUT_CLASS} min-h-[88px]`}
            style={{ minHeight: 88, textAlignVertical: 'top' }}
            placeholder="记下关键信息：链接、编号、对方说了什么……（支持 **粗体**、列表、`代码`）"
            value={note}
            onChangeText={setNote}
            multiline
            accessibilityLabel="备注输入框"
            accessibilityHint="支持 Markdown，写的内容会一并写入系统日历事件"
          />
        )}
      </FormField>
      {showPicker ? (
        <DateTimePicker
          mode="datetime"
          title="选择截止时间"
          value={deadline}
          now={now}
          onConfirm={(val) => {
            setDeadline(val);
            setShowPicker(false);
          }}
          onClose={() => setShowPicker(false)}
        />
      ) : null}
      {showReminderPicker ? (
        <DateTimePicker
          mode="datetime"
          title="选择提醒时间"
          value=""
          now={now}
          onConfirm={(val) => {
            reminder.addValue(val);
            setShowReminderPicker(false);
          }}
          onClose={() => setShowReminderPicker(false)}
        />
      ) : null}
      {error !== null ? <Text className="text-sm text-danger">{errorMessage(error)}</Text> : null}
      <View className="flex-row gap-2">
        <Button label="保存" onPress={() => void save()} disabled={!canSubmit} />
        <Button label="取消" variant="secondary" onPress={onDone} />
      </View>
    </Card>
  );
}

/** The inline add-habit form for a project (compact version, 21-day fixed challenge). */
function AddProjectHabitForm({
  projectId,
  onDone,
  onAdded,
}: {
  projectId: string;
  onDone: () => void;
  onAdded: () => void;
}) {
  const { start, error } = useStartHabit();
  const [title, setTitle] = useState('');
  const [actionTitle, setActionTitle] = useState('');
  const [estMinutes, setEstMinutes] = useState<number | null>(30);
  const [customEst, setCustomEst] = useState('');
  const [value, setValue] = useState<Value>(3);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = title.trim() !== '' && estMinutes !== null && !submitting;

  const applyCustomEst = () => {
    const parsed = Number(customEst);
    if (Number.isFinite(parsed) && parsed >= 1) setEstMinutes(Math.round(parsed));
    setCustomEst('');
  };

  const submit = () => {
    if (!canSubmit || estMinutes === null) return;
    setSubmitting(true);
    void start({
      title: title.trim(),
      actionTitle: actionTitle.trim(),
      estMinutes,
      value,
      projectId,
    }).then((ok) => {
      setSubmitting(false);
      if (ok) {
        setTitle('');
        setActionTitle('');
        setEstMinutes(30);
        setValue(3);
        onAdded();
        onDone();
      }
    });
  };

  return (
    <Card className="gap-3">
      <Text className="text-sm font-medium text-muted dark:text-muted-dark">
        新建项目习惯 · 21 天挑战
      </Text>
      <FormField label="习惯名">
        <TextInput
          className={INPUT_CLASS}
          placeholder="习惯名（如 每日晨读文献）"
          value={title}
          onChangeText={setTitle}
        />
      </FormField>
      <FormField label="每日行动">
        <TextInput
          className={INPUT_CLASS}
          placeholder="每日行动（如 读一章论文，留空同习惯名）"
          value={actionTitle}
          onChangeText={setActionTitle}
        />
      </FormField>
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-sm font-medium text-ink dark:text-ink-dark">预估时长（分钟）</Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {EST_CHIPS.map((chip) => (
          <Chip key={chip} label={`${chip} 分钟`} active={estMinutes === chip} onPress={() => setEstMinutes(chip)} />
        ))}
        <TextInput
          className={`${INPUT_CLASS} h-8 min-w-[84px] px-2 py-0`}
          style={{ minWidth: 84, paddingVertical: 0, paddingHorizontal: 8, textAlignVertical: 'center', fontSize: 12 }}
          placeholder="自定义"
          keyboardType="number-pad"
          value={customEst}
          onChangeText={setCustomEst}
          onSubmitEditing={applyCustomEst}
        />
      </View>
      <ValueChips value={value} onChange={setValue} />
      {error !== null ? <Text className="text-sm text-danger">{errorMessage(error)}</Text> : null}
      <View className="flex-row gap-2">
        <Button label="开始挑战" onPress={submit} disabled={!canSubmit} />
        <Button label="取消" variant="secondary" onPress={onDone} />
      </View>
    </Card>
  );
}

/** One project habit row: title, 第 N/21 天, 21-cell grid, today's check-in button + 编辑 + 删除. */
function ProjectHabitRow({
  entry,
  onComplete,
  onTrash,
  onReload,
}: {
  entry: ProjectHabitEntry;
  onComplete: (dayId: string, habit?: Habit) => void;
  onTrash?: (habitId: string) => void;
  onReload?: () => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const { habit, cycleDay, doneCount, startsInDays, todayDay, grid } = entry;
  const cycleDays = habit.cycleDays ?? 21;
  const [armedTrash, setArmedTrash] = useState(false);

  if (isEditing) {
    return (
      <EditHabitForm
        habit={habit}
        onDone={() => setIsEditing(false)}
        onSaved={() => {
          setIsEditing(false);
          onReload?.();
        }}
      />
    );
  }

  return (
    <Card variant="outlined" className="gap-2.5 shadow-2xs">
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 font-sans text-[15px] font-semibold text-ink dark:text-ink-dark">
          {habit.title}
        </Text>
        <Tag
          label={
            cycleDay !== null
              ? `第 ${cycleDay}/${cycleDays} 天`
              : startsInDays !== null
                ? `${startsInDays} 天后开始`
                : `本期 ${cycleDays} 天`
          }
          tone="accent"
        />
      </View>
      {habit.actionTitle.trim() !== '' && habit.actionTitle.trim() !== habit.title.trim() ? (
        <Text className="text-sm text-muted dark:text-muted-dark">
          每日行动：{habit.actionTitle}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Tag label={`${habit.estMinutes} 分钟`} />
        <Tag label={`价值 ${habit.value}`} />
        <Tag label={`已打卡 ${doneCount} 天`} />
      </View>

      <HabitHistoryGrid
        grid={grid}
        priorCompletions={entry.priorCompletions}
        onComplete={(dayId) => onComplete(dayId, habit)}
      />

      <View className="mt-1 flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Button
            size="sm"
            label="编辑"
            variant="quiet"
            onPress={() => setIsEditing(true)}
          />
          {onTrash !== undefined ? (
            armedTrash ? (
              <Button
                size="sm"
                label="确认删除习惯？"
                variant="secondary"
                tone="danger"
                onPress={() => {
                  setArmedTrash(false);
                  onTrash(habit.id);
                }}
              />
            ) : (
              <Button
                size="sm"
                label="删除习惯"
                variant="quiet"
                tone="danger"
                onPress={() => setArmedTrash(true)}
              />
            )
          ) : null}
        </View>
        {todayDay !== null ? (
          <Button
            size="sm"
            label="今日打卡"
            variant="tinted"
            onPress={() => onComplete(todayDay.id, habit)}
          />
        ) : null}
      </View>
    </Card>
  );
}

export default function ProjectDetailScreen() {
  const { enabled: focusEnabled } = useFocusPreferences();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isDark } = useAppTheme();
  const projectId = typeof id === 'string' ? id : null;

  const { data: projects, error: projectsError } = useProjects();
  const { data: actions, error: actionsError, reload } = useProjectActions(projectId);
  const now = useAppClock();
  const { data: habits, error: habitsError, reload: reloadHabits } = useProjectHabits(projectId, now);
  useFocusEffect(useCallback(() => { reload(); reloadHabits(); }, [reload, reloadHabits]));
  const { complete, error: completeError } = useCompleteAction();
  const { snooze, error: snoozeError } = useSnoozeAction();
  const { trash, error: trashError } = useTrashAction();
  const { archive, error: archiveError } = useArchiveAction();
  const { trash: trashProject, error: trashProjectError } = useTrashProject();
  const { trash: trashHabit, error: trashHabitError } = useTrashHabit();

  const [showForm, setShowForm] = useState(false);
  const [showHabitForm, setShowHabitForm] = useState(false);
  const [showEditProject, setShowEditProject] = useState(false);
  const [armedProjectTrash, setArmedProjectTrash] = useState(false);
  const [armedActionTrashId, setArmedActionTrashId] = useState<string | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<string | null>(null);
  const [windowConfirm, setWindowConfirm] = useState<{
    habitDayId: string;
    habitTitle: string;
    windowStart: string;
    windowEnd: string;
  } | null>(null);
  // One open action edit at a time (R4).
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const { update: updateProject, error: updateProjectError } = useUpdateProject();
  const topPadding = useScreenTopPadding();
  const isDesktop = useIsDesktop();
  const scrollViewRef = useRef<ScrollView>(null);

  if (projectId === null) {
    return (
      <View
        style={{ paddingTop: topPadding }}
        className="flex-1 bg-canvas px-4 pb-4 dark:bg-canvas-dark"
      >
        <EmptyState title="缺少参数，无法打开" hint="返回项目列表重试。">
          <View className="mt-4">
            <Button label="返回" variant="secondary" onPress={() => goBack('/(tabs)/projects')} />
          </View>
        </EmptyState>
      </View>
    );
  }

  const project = projects.find((entry) => entry.id === projectId);
  // 归档 / 恢复 (screen-level useUpdateProject) failures surface with the
  // other mutation errors — the edit forms show their own hook's error.
  const mutationError =
    completeError ??
    snoozeError ??
    trashError ??
    archiveError ??
    updateProjectError ??
    trashProjectError ??
    trashHabitError;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-canvas dark:bg-canvas-dark relative"
    >
      <ScrollView
        ref={scrollViewRef}
        className="flex-1"
        contentContainerStyle={{
          paddingTop: topPadding,
          paddingHorizontal: isDesktop ? 32 : 16,
          paddingBottom: 80,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="mx-auto w-full max-w-3xl">
        <View className="mb-3 flex-row items-center justify-between">
          <Button label="← 项目" variant="ghost" size="sm" className="-ml-3" onPress={() => goBack('/(tabs)/projects')} />
        </View>

      {projectsError !== null ? (
        <EmptyState title="加载项目失败" hint={errorMessage(projectsError)} />
      ) : project === undefined ? (
        <EmptyState title="项目不存在" hint="它可能已被删除，或数据还在同步。" />
      ) : (
        <>
          <Card className="gap-3 p-5">
            <View className="flex-row items-start gap-3">
              <Text className="flex-1 font-display text-[22px] font-bold leading-8 tracking-tight text-ink dark:text-ink-dark">{project.title}</Text>
              <Tag label={PROJECT_STATUS_LABELS[project.status]} tone={STATUS_TONES[project.status]} className="mt-1.5" />
            </View>
            <Text className="-mt-1 font-sans text-sm leading-5 text-muted dark:text-muted-dark">完成是什么样：{project.outcome}</Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Tag
                label={project.hasOpenAction ? '有进行中的行动' : '缺少行动'}
                tone={project.hasOpenAction ? 'neutral' : 'danger'}
              />
              <Tag label={`价值 ${project.value}`} />
              {/* The project's OWN deadline, spoken in the same words an
                  action's is (issue #16) — 逾期 / 今天截止 / 还剩 N 天. */}
              <DeadlineChip deadline={project.deadline} now={now} />
            </View>
            {/* 归档 / 恢复 = a `status` single-field update (no confirm —
                reversible); done/dropped (terminal) show no status/edit
                buttons here — the weekly review decides them. */}
            {project.status === 'active' || project.status === 'on-hold' ? (
              <View className="mt-1 flex-row flex-wrap gap-1.5 border-t border-border/60 pt-3 dark:border-border-dark/60">
                <Button
                  label="编辑"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    setEditingActionId(null);
                    setShowEditProject(true);
                  }}
                />
                {project.status === 'active' ? (
                  <Button
                    label="归档"
                    variant="quiet"
                    size="sm"
                    onPress={() => void updateProject({ project, patch: { status: 'on-hold' } }).then((ok) => {
                      if (ok) reload();
                    })}
                  />
                ) : (
                  <Button
                    label="恢复"
                    variant="quiet"
                    size="sm"
                    onPress={() => void updateProject({ project, patch: { status: 'active' } }).then((ok) => {
                      if (ok) reload();
                    })}
                  />
                )}
                {armedProjectTrash ? (
                  <Button
                    label="确认删除项目？"
                    variant="secondary"
                    tone="danger"
                    size="sm"
                    onPress={() => {
                      setArmedProjectTrash(false);
                      void trashProject(project.id).then((ok) => {
                        if (ok) router.replace('/(tabs)/projects');
                      });
                    }}
                  />
                ) : (
                  <Button
                    label="删除项目"
                    variant="quiet"
                    tone="danger"
                    size="sm"
                    onPress={() => setArmedProjectTrash(true)}
                  />
                )}
              </View>
            ) : null}
          </Card>

          {showEditProject ? (
            <View className="mt-2">
              <EditProjectForm
                project={project}
                now={now}
                onDone={() => setShowEditProject(false)}
                onSaved={() => setShowEditProject(false)}
              />
            </View>
          ) : null}

          {mutationError !== null ? (
            <Text className="mt-2 text-sm text-danger">{errorMessage(mutationError)}</Text>
          ) : null}

          <View className="mb-1 mt-7 flex-row items-center justify-between pl-1">
            <Text className="font-sans text-[13px] font-semibold text-ink dark:text-ink-dark">进行中的行动</Text>
            <Button label="＋ 添加行动" variant="ghost" size="sm" className="-mr-2" onPress={() => setShowForm((value) => !value)} />
          </View>

          {showForm ? (
            <View className="mt-2">
              <AddActionForm projectId={projectId} now={now} onDone={() => setShowForm(false)} onAdded={reload} />
            </View>
          ) : null}

          <View className="mt-2 gap-2">
            {actionsError !== null ? (
              <EmptyState title="加载行动失败" hint={errorMessage(actionsError)} />
            ) : actions === null ? (
              <EmptyState title="加载中…" />
            ) : actions.length === 0 ? (
              <EmptyState
                title="这个项目还没有进行中的行动"
                hint="没有下一步行动的项目是回顾时的红灯 — 点「＋ 添加行动」。"
                className="flex-initial rounded-2xl border border-dashed border-border py-8 dark:border-border-dark"
              />
            ) : (
              <View className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-2xs dark:border-border-dark/70 dark:bg-surface-dark">
              {actions.map((action, index) => (
                <View
                  key={action.id}
                  className={cn(
                    'gap-2.5 px-4 py-3.5',
                    index > 0 && 'border-t border-border/60 dark:border-border-dark/60',
                  )}
                >
                  {editingActionId === action.id ? (
                    <EditActionForm
                      action={action}
                      now={now}
                      onDone={() => setEditingActionId(null)}
                      onSaved={() => {
                        setEditingActionId(null);
                        reload();
                      }}
                    />
                  ) : (
                    <>
                      <Text className="font-sans text-[15px] font-medium leading-snug text-ink dark:text-ink-dark">{action.title}</Text>
                      {action.note !== undefined && action.note !== null ? (
                        // Task 10-22: the note is Markdown — full block layout
                        // here, where the row IS the content (the Now list uses
                        // the truncated inline form instead).
                        <MarkdownNote value={action.note} />
                      ) : null}
                      <View className="flex-row flex-wrap items-center gap-2">
                        <Tag label={`${action.estMinutes} 分钟`} />
                        <Tag label={`价值 ${action.value}`} />
                        <DeadlineChip deadline={action.deadline} now={now} />
                      </View>
                      {/* Two groups that wrap as units: on a narrow phone the
                          quiet group moves to its own line together instead of
                          stranding 「删除」 alone under the others. */}
                      <View className="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                        <View className="flex-row items-center gap-1.5">
                          {focusEnabled ? (
                            <Button
                              label="专注"
                              variant="tinted"
                              size="sm"
                              leading={
                                <Ionicons
                                  name="play"
                                  size={12}
                                  color={isDark ? colors.accentDark : colors.accent}
                                />
                              }
                              onPress={() => router.push(`/focus/${action.id}?kind=next`)}
                            />
                          ) : null}
                          <Button
                            label="完成"
                            variant="secondary"
                            size="sm"
                            onPress={() => void complete({ actionKind: 'next', actionId: action.id }).then((ok) => {
                              if (ok) reload();
                            })}
                          />
                          <Button label="稍后" variant="secondary" size="sm" onPress={() => setSnoozeTarget(action.id)} />
                        </View>
                        <View className="ml-auto flex-row items-center gap-1.5">
                          <Button label="编辑" variant="quiet" size="sm" onPress={() => setEditingActionId(action.id)} />
                          <Button
                            label="搁置"
                            variant="quiet"
                            size="sm"
                            onPress={() =>
                              void archive({ actionKind: 'next', actionId: action.id }).then(() => reload())
                            }
                          />
                          {armedActionTrashId === action.id ? (
                            <Button
                              label="确认删除？"
                              variant="secondary"
                              tone="danger"
                              size="sm"
                              onPress={() => {
                                setArmedActionTrashId(null);
                                void trash({ actionKind: 'next', actionId: action.id }).then(reload);
                              }}
                            />
                          ) : (
                            <Button
                              label="删除"
                              variant="quiet"
                              tone="danger"
                              size="sm"
                              onPress={() => setArmedActionTrashId(action.id)}
                            />
                          )}
                        </View>
                      </View>
                    </>
                  )}
                </View>
              ))}
              </View>
            )}
          </View>

          {/* Project Habits section */}
          <View className="mb-1 mt-8 flex-row items-center justify-between pl-1">
            <Text className="font-sans text-[13px] font-semibold text-ink dark:text-ink-dark">项目习惯</Text>
            <Button
              label="＋ 添加习惯"
              variant="ghost"
              size="sm"
              className="-mr-2"
              onPress={() => setShowHabitForm((value) => !value)}
            />
          </View>

          {showHabitForm ? (
            <View className="mt-2">
              <AddProjectHabitForm
                projectId={projectId}
                onDone={() => setShowHabitForm(false)}
                onAdded={reloadHabits}
              />
            </View>
          ) : null}

          <View className="mt-2 gap-2">
            {habitsError !== null ? (
              <EmptyState title="加载习惯失败" hint={errorMessage(habitsError)} />
            ) : habits === null ? (
              <EmptyState title="加载中…" />
            ) : habits.length === 0 ? (
              <EmptyState
                title="暂无项目习惯"
                hint="这个项目还没有习惯 —— 点「＋ 添加习惯」建立 21 天挑战。"
                className="flex-initial rounded-2xl border border-dashed border-border py-8 dark:border-border-dark"
              />
            ) : (
              habits.map((entry) => (
                <ProjectHabitRow
                  key={entry.habit.id}
                  entry={entry}
                  onReload={reloadHabits}
                  onTrash={(habitId) => {
                    void trashHabit(habitId).then((ok) => {
                      if (ok) reloadHabits();
                    });
                  }}
                  onComplete={(dayId, habit) => {
                    const confirmation = habit?.windowStart && habit.windowEnd ? {
                      habitDayId: dayId,
                      habitTitle: habit.title,
                      windowStart: habit.windowStart,
                      windowEnd: habit.windowEnd,
                    } : null;
                    void complete(
                      { actionKind: 'habit', actionId: dayId },
                      confirmation ? () => setWindowConfirm(confirmation) : undefined,
                    ).then((ok) => { if (ok) reloadHabits(); });
                  }}
                />
              ))
            )}
          </View>
        </>
      )}
        </View>
      </ScrollView>

      {/* Mobile Ergonomic Floating Add Action Button (Thumb Zone) */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="添加行动"
        onPress={() => {
          setShowForm(true);
          scrollViewRef.current?.scrollTo({ y: 180, animated: true });
        }}
        className="absolute bottom-6 right-5 items-center justify-center rounded-full bg-accent shadow-xl active:scale-95 dark:bg-accent-dark md:hidden z-10"
        style={{
          width: 52,
          height: 52,
          borderRadius: 26,
          elevation: 6,
          shadowColor: isDark ? colors.canvasDark : colors.ink,
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.25,
          shadowRadius: 6,
        }}
      >
        <Ionicons name="add" size={28} color={isDark ? colors.onAccentDark : colors.onAccent} />
      </Pressable>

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

      <SnoozeSheet
        open={snoozeTarget !== null}
        now={now}
        onClose={() => setSnoozeTarget(null)}
        onSelect={async (target) => {
          if (snoozeTarget === null) return false;
          const ok = await snooze({ actionKind: 'next', actionId: snoozeTarget, snoozedUntil: target });
          if (ok) reload();
          return ok;
        }}
      />
    </KeyboardAvoidingView>
  );
}
