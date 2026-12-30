/**
 * The Clarify / Re-clarify wizard (design §3.2 — Paper Serenity rework) —
 * shared by `app/clarify/[inboxId].tsx` (Q1–Q5, full table) and
 * `app/reclarify/[id].tsx` (re-enters at Q2).
 *
 * Layout, top to bottom (no AI suggestion card — R4):
 * 1. header row: status Tag (正在澄清 / 重新明晰) + the back button;
 * 2. item title card: `defaultTitle` (display type) + the meta line
 *    (clarify: 收录于 {date} · 收件箱; reclarify: 已有行动);
 * 3. progress line: 步骤 n/m + ProgressBar + pct (n = min(depth+1,
 *    PROGRESS_MAX[mode]); the preview step shows 决策摘要预览 at 100% — it
 *    is the form's confirmation phase, not a step of its own);
 * 4. the current question card (question wording / button text / order
 *    untouched — R3);
 * 5. the persistent "GTD 决策摘要" card (below the question card): the
 *    mode's question chain, answered rows highlighted with the tapped
 *    answer, unanswered rows muted (branches not taken stay muted);
 * 6. the outcome form card (the context multi-select on action / calendar
 *    / project forms; 保存 goes through the preview step for PREVIEW_FORMS
 *    and submits directly for the rest — reference / someday / trash keep
 *    today's behavior);
 * 7. the preview step (决策摘要预览 · 归位就绪): 确认保存 submits the
 *    already-built submission (done step after), 上一步修改 restores the
 *    form with fields preserved.
 *
 * Layering:
 * - the step machine + validation + submission builders are PURE and live
 *   in `lib/clarify-flow.ts` (unit-tested there);
 * - `ClarifyWizard` loads the target's title (and, for re-clarify, the
 *   existing contexts) from the db and hands them to `WizardBody`;
 * - `WizardBody` owns the `useReducer` and the ONE db transaction per
 *   submission (`applyClarify` / `reclarifyAction`); errors surface
 *   through `lib/error-messages` (Chinese), never raw.
 *
 * Presentational otherwise: no engine logic, no stored engine output
 * (component-guidelines).
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { router } from 'expo-router';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button, Card, ProgressBar, Tag, cn, colors } from '@nextdo/ui';
import { DateTimePicker } from '@/components/datetime-picker';
import { goBack } from '@/lib/go-back';
import { useAppTheme } from '@/lib/theme';
import {
  applyClarify,
  reclarifyAction,
  wrapDb,
  type ActionKind,
} from '@nextdo/db';
import { usePowerSync } from '@powersync/react';
import type { Project, Value } from '@nextdo/core';
import { useAppClock } from '@/hooks/use-app-clock';
import { useOptionKeyboardNav } from '@/hooks/use-option-keyboard-nav';
import { useInboxItem } from '@/hooks/use-inbox-item';
import { useInboxItems } from '@/hooks/use-inbox-items';
import { useActionTitle } from '@/hooks/use-action-title';
import { useProjects } from '@/hooks/use-projects';
import { useReferenceLibrarySettings } from '@/hooks/use-reference-library-settings';
import { errorMessage } from '@/lib/error-messages';
import { maybeRequestNotificationPermission } from '@/lib/reminders/permission';
import { formatDueLabel, formatLocalDate, formatLocalDateTime } from '@/lib/format';
import { formatDateTimeValue } from '@/lib/datetime-field';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import {
  buildDoNowSubmission,
  buildFormSubmission,
  clarifyReducer,
  composeLocalDateTimeIso,
  createWizardState,
  createQuickActionState,
  localDateTimeToIso,
  outcomeLabel,
  validateForm,
  PREVIEW_FORMS,
  PROGRESS_MAX,
  QUESTION_TITLES,
  type AnsweredQuestion,
  type ClarifyPrefill,
  type FormKind,
  type FormFields,
  type QuestionId,
  type Submission,
  type WizardAction,
  type WizardMode,
  type WizardState,
} from '@/lib/clarify-flow';

const INPUT_CLASS =
  'rounded-xl border border-border/80 bg-surface px-3.5 py-3 text-base text-ink placeholder:text-muted shadow-2xs focus:border-accent dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark dark:placeholder:text-muted-dark';

const EST_CHIPS = [5, 10, 20, 30, 60, 120];
const VALUE_CHIPS: Value[] = [1, 2, 3, 4, 5];

/** The question chains of the "GTD 决策摘要" card (design §3.2): clarify
 *  shows all 9 rows; re-clarify re-enters at Q2 (q1/q1b never appear). */
const CLARIFY_CHAIN: readonly QuestionId[] = ['q1', 'q1b', 'q2', 'q2b', 'q2c', 'q3', 'q3b', 'q4', 'q5'];
const RECLARIFY_CHAIN: readonly QuestionId[] = ['q2', 'q2b', 'q2c', 'q3', 'q3b', 'q4', 'q5'];

/** The custom-minutes box, drawn as one more chip (same h-8 pill) rather
 *  than a full-size form input that towered over the row. Its own class
 *  string: `cn()` does not merge, so INPUT_CLASS's padding/radius would win
 *  over any override by stylesheet order. */
const EST_CUSTOM_CLASS =
  'h-8 w-24 rounded-lg border border-dashed px-2.5 text-center font-sans text-xs placeholder:text-faint focus:border-solid focus:border-accent dark:placeholder:text-faint-dark dark:focus:border-accent-dark';

/** The quick-pick minute estimates (design.md §4.3) + a custom box. */
function EstPicker({ value, onSelect }: { value: number | null; onSelect: (minutes: number) => void }) {
  const [custom, setCustom] = useState('');
  const customActive = value !== null && !EST_CHIPS.includes(value) && custom.trim() !== '';
  const commitCustom = () => {
    const parsed = Number(custom);
    if (Number.isFinite(parsed) && parsed >= 1) onSelect(Math.round(parsed));
  };
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {EST_CHIPS.map((chip) => (
        <Chip
          key={chip}
          label={`${chip} 分钟`}
          active={value === chip}
          onPress={() => {
            setCustom('');
            onSelect(chip);
          }}
        />
      ))}
      <TextInput
        accessibilityLabel="自定义预估时长（分钟）"
        className={cn(
          EST_CUSTOM_CLASS,
          customActive
            ? 'border-accent bg-accent-soft text-accent dark:border-accent-dark dark:bg-accent-soft-dark dark:text-accent-dark'
            : 'border-border bg-surface text-ink dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark',
        )}
        placeholder="自定义"
        keyboardType="number-pad"
        value={custom}
        onChangeText={setCustom}
        // Blur commits too: typing 45 and tapping 保存 without Enter used to
        // leave the estimate unset.
        onSubmitEditing={commitCustom}
        onBlur={commitCustom}
      />
    </View>
  );
}

/** Issue #62: the action-kind chip row (next / waiting / delegated). */
function ActionTypePicker({
  value,
  onSelect,
}: {
  value: FormFields['actionType'];
  onSelect: (value: FormFields['actionType']) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      <Chip label="下一步行动" active={value === 'next'} onPress={() => onSelect('next')} />
      <Chip label="等待外部" active={value === 'waiting'} onPress={() => onSelect('waiting')} />
      <Chip label="已委派" active={value === 'delegated'} onPress={() => onSelect('delegated')} />
    </View>
  );
}

/** A 1–5 value chip row. */
function ValuePicker({ value, onSelect }: { value: Value; onSelect: (value: Value) => void }) {
  return (
    <View className="flex-row gap-2">
      {VALUE_CHIPS.map((chip) => (
        <Chip key={chip} label={String(chip)} active={value === chip} onPress={() => onSelect(chip)} />
      ))}
    </View>
  );
}

/** A small tappable chip (44pt touch target kept via padding). */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'h-8 items-center justify-center rounded-full px-3',
        active
          ? 'bg-accent text-on-accent dark:bg-accent-dark'
          : 'border border-border bg-surface text-ink dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark',
      )}
    >
      <Text
        className={cn(
          'font-sans text-sm',
          active
            ? 'text-on-accent dark:text-on-accent-dark'
            : 'text-ink dark:text-ink-dark',
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Field({
  label,
  optional,
  rightAction,
  children,
}: {
  label: string;
  optional?: boolean;
  rightAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans text-sm font-medium text-ink dark:text-ink-dark">
          {label}
          {optional ? <Text className="text-muted dark:text-muted-dark">（可选）</Text> : null}
        </Text>
        {rightAction}
      </View>
      {children}
    </View>
  );
}

/**
 * A date/time field (user feedback round 2 — design §15): the value is
 * picked with the DateTimePicker modal, NEVER hand-typed. The stored string
 * shapes stay 'YYYY-MM-DD' / 'HH:mm' — plus 'YYYY-MM-DDTHH:mm' for the
 * 截止 time field (task 10-17). `onClear` is offered only for optional
 * fields.
 */
function DateTimeField({
  value,
  mode,
  label,
  placeholder,
  now,
  onClear,
  onChange,
}: {
  value: string;
  mode: 'date' | 'time' | 'datetime';
  /** The field's name — the picker's modal title + the a11y labels. */
  label: string;
  placeholder: string;
  now: Date;
  onClear?: () => void;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`选择${label}`}
        onPress={() => setOpen(true)}
        className={cn(INPUT_CLASS, 'flex-row items-center justify-between gap-2')}
      >
        <Text
          className={cn(
            'font-sans text-base',
            value === ''
              ? 'text-muted dark:text-muted-dark'
              : 'text-ink dark:text-ink-dark',
          )}
        >
          {value === '' ? placeholder : mode === 'datetime' ? formatDateTimeValue(value) : value}
        </Text>
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">点击选择</Text>
      </Pressable>
      {onClear !== undefined && value !== '' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`清除${label}`}
          onPress={onClear}
          className="self-start px-1 py-0.5"
        >
          <Text className="font-sans text-xs text-muted dark:text-muted-dark">清除</Text>
        </Pressable>
      ) : null}
      {open ? (
        <DateTimePicker
          mode={mode}
          title={label}
          value={value}
          now={now}
          onConfirm={(picked) => {
            onChange(picked);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// WizardBody — owns the reducer + the submission transaction
// ---------------------------------------------------------------------------

/**
 * Batch clarify (#58): on the done step, walk the remaining pending inbox
 * items in capture order — [开始澄清] in the inbox can clear the backlog
 * without returning to the list between entries. Renders only in batch mode
 * so a single clarify never opens an extra inbox-list subscription.
 */
function BatchNextActions({ currentId, onDone }: { currentId: string; onDone: () => void }) {
  const { data } = useInboxItems();
  const nextId = data.find((item) => item.id !== currentId)?.id ?? null;
  const remainingCount = data.filter((item) => item.id !== currentId).length;

  if (nextId === null) {
    return (
      <>
        <Text className="text-center font-sans text-sm text-muted dark:text-muted-dark">
          待澄清列表已清空
        </Text>
        <Button label="返回收件箱" onPress={onDone} />
      </>
    );
  }

  return (
    <>
      <Text className="text-center font-sans text-sm text-muted dark:text-muted-dark">
        还有 {remainingCount} 条待澄清
      </Text>
      <Button
        label="澄清下一条"
        onPress={() => router.replace(`/clarify/${nextId}?batch=1`)}
      />
      <Button label="完成" variant="secondary" onPress={onDone} />
    </>
  );
}

export interface WizardBodyProps {
  mode: WizardMode;
  /** InboxItem id (clarify) or the existing action id (reclarify). */
  id: string;
  /** Reclarify only: the action kind (habits are rejected before navigation). */
  actionKind: Extract<ActionKind, 'next' | 'calendar'> | null;
  /** The target's title — defaults for every editable title field. */
  defaultTitle: string;
  /** Reclarify only: the existing action's project (null = standalone) —
   *  marks the Q2b "current" project. */
  currentProjectId: string | null;
  /** Clarify only: the inbox item's capturedAt (the title card's meta
   *  line) — null renders "收件箱" without a date. */
  capturedAt: string | null;
  /** Clarify batch mode (#58): the done step offers [澄清下一条] over the
   *  remaining pending items instead of [再记一条]. */
  batch?: boolean;
  /** Issue #101: the capture preview's date/time hint — prefills the action
   *  form's deadline and the calendar form's start/length. It never answers
   *  a question and never overwrites a filled field. */
  prefill?: ClarifyPrefill | null;
}

export function WizardBody({
  mode,
  id,
  actionKind,
  defaultTitle,
  currentProjectId,
  capturedAt,
  batch = false,
  prefill = null,
}: WizardBodyProps) {
  const powersync = usePowerSync();
  const db = useMemo(() => wrapDb(powersync), [powersync]);
  const now = useAppClock();
  // Issue #90: the reference library is optional. OFF removes the 「资料」
  // choice so a disabled library cannot keep collecting unreachable rows.
  const { enabled: referenceLibraryEnabled } = useReferenceLibrarySettings();

  // Q2b: the attachable projects (active only — on-hold/done/dropped are
  // not attachable; the db layer re-checks status at submit time).
  const { data: allProjects } = useProjects();
  const activeProjects = allProjects.filter((project) => project.status === 'active');

  const [state, dispatch] = useReducer(clarifyReducer, undefined, () =>
    mode === 'clarify' ? createQuickActionState(defaultTitle) : createWizardState(mode, defaultTitle),
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isQuickAction = state.step === 'form' && mode === 'clarify' && state.answered.length === 0;

  // Issue #101: apply the capture hint ONCE per field, only to empty
  // fields. Tracking the fields (not the form instance) means navigating
  // back and forth cannot resurrect a value the user cleared.
  const prefillAppliedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (prefill === null || state.step !== 'form') return;
    const applied = prefillAppliedRef.current;
    const offer = (
      field: 'deadline' | 'startsAtDate' | 'startsAtTime' | 'estMinutes',
      value: string | number,
      current: string | number | null,
    ) => {
      if (applied.has(field)) return;
      applied.add(field);
      if (current === '' || current === null) {
        dispatch({ type: 'field', field, value });
      }
    };
    if (state.form === 'action' && prefill.deadline !== '') {
      offer('deadline', prefill.deadline, state.fields.deadline);
    }
    if (state.form === 'calendar') {
      if (prefill.startsAtDate !== '') {
        offer('startsAtDate', prefill.startsAtDate, state.fields.startsAtDate);
      }
      if (prefill.startsAtTime !== '') {
        offer('startsAtTime', prefill.startsAtTime, state.fields.startsAtTime);
      }
      if (prefill.estMinutes !== null) {
        offer('estMinutes', prefill.estMinutes, state.fields.estMinutes);
      }
    }
  }, [prefill, state]);

  async function submit(submission: Submission) {
    setSubmitting(true);
    try {
      let createdId: string | null = null;
      if (submission.mode === 'clarify') {
        const result = await applyClarify(db, {
          inboxId: id,
          answers: submission.answers,
          target: submission.target,
          now,
        });
        createdId = result.createdIds[0] ?? null;
        if (result.outcome.kind === 'do-now-completed' && createdId !== null) {
          router.replace(`/focus/${createdId}?kind=next&preset=2&autoStart=1`);
          return;
        }
        dispatch({ type: 'done', result: { outcome: result.outcome, createdIds: result.createdIds } });
      } else {
        if (actionKind === null) throw new Error('re-clarify requires an action kind');
        const result = await reclarifyAction(db, {
          actionKind,
          actionId: id,
          answers: submission.answers,
          target: submission.target,
          now,
        });
        createdId = result.createdIds[0] ?? id;
        if (result.outcome.kind === 'do-now-completed') {
          router.replace(`/focus/${createdId}?kind=${actionKind}&preset=2&autoStart=1`);
          return;
        }
        dispatch({ type: 'done', result: { outcome: result.outcome, createdIds: result.createdIds } });
      }
      // Calendar targets may create a reminder row (startsAt within the
      // next 60 min — the db-layer rule) → the contextual permission ask
      // (D4 / R5), the same trigger as the snooze path. Fire-and-forget:
      // a denial never blocks the submission.
      if ('startsAt' in submission.target) {
        void maybeRequestNotificationPermission();
      }
      setSubmitError(null);
    } catch (err: unknown) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  function handleDoNow() {
    void submit(buildDoNowSubmission(mode));
  }

  function handleFormSubmit(form: FormKind, fields: FormFields, twoMinute: boolean, projectId?: string) {
    const problem = validateForm(form, fields);
    if (problem !== null) {
      dispatch({ type: 'form-error', error: problem });
      return;
    }
    // Guided forms confirm through a preview. The quick action's explicit
    // save commits directly from the editable form.
    const submission = buildFormSubmission(mode, form, fields, twoMinute, projectId);
    if (!isQuickAction && PREVIEW_FORMS.includes(form)) {
      dispatch({ type: 'preview', submission });
      return;
    }
    void submit(submission);
  }

  function setField(field: keyof FormFields, value: string | number | null) {
    dispatch({ type: 'field', field, value });
  }

  const isPreview = state.step === 'preview';
  const progressMax = PROGRESS_MAX[mode];
  const stepNumber = Math.min(state.depth + 1, progressMax);
  const progressPct = isPreview ? 100 : Math.round((stepNumber / progressMax) * 100);
  const metaLine =
    mode === 'reclarify'
      ? '已有行动'
      : capturedAt !== null
        ? `收录于 ${formatLocalDate(capturedAt)} · 收件箱`
        : '收件箱';
  const errorText = state.step === 'form' ? state.error : null;
  // Web deep-load fallback (no parent in the stack): clarify was pushed from
  // the inbox tab, reclarify from now / the daily review — now is the home
  // of the re-clarified action.
  const backFallback = mode === 'clarify' ? '/(tabs)/inbox' : '/(tabs)/now';
  const topPadding = useScreenTopPadding();

  const canGoBack = state.step === 'preview' || (state.history !== undefined && state.history.length > 0);
  function handleBack() {
    if (canGoBack) {
      dispatch({ type: 'back' });
    } else {
      goBack(backFallback);
    }
  }

  return (
    <View
      style={{ paddingTop: topPadding }}
      className="flex-1 w-full bg-canvas px-4 pb-4 dark:bg-canvas-dark"
    >
      {/* The form steps can exceed the viewport (project / calendar forms
       * on a 800px-tall desktop window, or the keyboard on phone) — the
       * whole body scrolls, same pattern as the review screens. */}
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
      <View className="w-full max-w-2xl mx-auto">
      {/* 1. header row: unified back button + step navigation on left, status tag on right */}
      <View className="mb-3.5 flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Button label="← 返回" variant="ghost" size="sm" className="-ml-3" onPress={() => goBack(backFallback)} />
          {canGoBack ? (
            <Button
              label="← 上一步"
              variant="ghost"
              onPress={() => dispatch({ type: 'back' })}
            />
          ) : null}
        </View>
        <Tag label={mode === 'clarify' ? '正在澄清' : '重新明晰'} tone="accent" dot />
      </View>

      {state.step === 'done' ? (
        <Card className="items-center gap-3 py-8">
          <Text className="font-sans text-base font-medium text-ink dark:text-ink-dark">
            已整理为「{outcomeLabel(state.result.outcome)}」
          </Text>
          {batch ? (
            <BatchNextActions currentId={id} onDone={() => goBack(backFallback)} />
          ) : (
            <>
              {/* Explicit exits (R1): loop back to capture, or return to the
               *  screen the wizard was pushed from. No auto-back timer. The
               *  recapture param is a one-shot (the inbox screen consumes it). */}
              <Button
                label="再记一条"
                onPress={() =>
                  router.navigate({ pathname: '/(tabs)/inbox', params: { recapture: '1' } })
                }
              />
              <Button label="完成" variant="secondary" onPress={() => goBack(backFallback)} />
            </>
          )}
        </Card>
      ) : (
        <View className="gap-3.5">
          {/* 2. item title card — quiet source banner in quick mode so it doesn't compete with the prefilled input */}
          {isQuickAction ? (
            <Card variant="subtle" className="gap-0.5 px-3.5 py-2.5">
              <Text
                className="font-sans text-sm font-medium text-ink/85 dark:text-ink-dark/85"
                numberOfLines={1}
              >
                {state.defaultTitle}
              </Text>
              <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">{metaLine}</Text>
            </Card>
          ) : (
            <Card className="p-3.5">
              <Text
                className="font-display text-2xl font-bold tracking-tight text-ink dark:text-ink-dark"
                numberOfLines={2}
              >
                {state.defaultTitle}
              </Text>
              <Text className="mt-1 font-sans text-xs text-muted dark:text-muted-dark">{metaLine}</Text>
            </Card>
          )}

          {/* 3. progress line */}
          {!isQuickAction ? (
            <Card className="gap-2 p-3.5">
              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                  {isPreview ? '决策摘要预览' : `步骤 ${stepNumber}/${progressMax}`}
                </Text>
                <Text className="font-sans text-xs text-muted dark:text-muted-dark">{progressPct}%</Text>
              </View>
              <ProgressBar value={progressPct / 100} />
            </Card>
          ) : null}

          {/* 4/6/7. the current question / form / preview card */}
          <Card>
            {(state.step === 'q1' ||
              state.step === 'q2' ||
              state.step === 'q2b' ||
              state.step === 'q2c' ||
              state.step === 'q3' ||
              state.step === 'q4' ||
              state.step === 'q5' ||
              state.step === 'q3b') && (
              <QuestionCard
                state={state}
                dispatch={dispatch}
                onDoNow={handleDoNow}
                disabled={submitting}
                canGoBack={canGoBack}
                onBack={handleBack}
                projects={activeProjects}
                currentProjectId={currentProjectId}
              />
            )}
            {state.step === 'q1b' && (
              <View className="gap-4">
                <Question title="那它更接近哪一类？" />
                <Choices
                  step="q1b"
                  disabled={submitting}
                  choices={[
                    ...(referenceLibraryEnabled
                      ? [
                          {
                            label: '资料（留个参考）',
                            onPress: () =>
                              dispatch({ type: 'answer-q1b', kind: 'reference' }),
                          },
                        ]
                      : []),
                    { label: '有空再说', onPress: () => dispatch({ type: 'answer-q1b', kind: 'someday' }) },
                    { label: '删除', onPress: () => dispatch({ type: 'answer-q1b', kind: 'trash' }) },
                  ]}
                />
                {canGoBack ? (
                  <Button label="← 上一步" variant="ghost" onPress={handleBack} disabled={submitting} />
                ) : null}
              </View>
            )}
            {state.step === 'form' && (
              <FormCard
                state={state}
                now={now}
                onField={setField}
                canGoBack={canGoBack}
                onBack={handleBack}
                onSubmit={() => handleFormSubmit(state.form, state.fields, state.twoMinute, state.projectId)}
                onGuided={isQuickAction ? () => {
                  setSubmitError(null);
                  dispatch({ type: 'start-guided' });
                } : undefined}
                disabled={submitting}
              />
            )}
            {state.step === 'preview' && (
              <PreviewCard
                state={state}
                now={now}
                disabled={submitting}
                onConfirm={() => void submit(state.submission)}
                onBack={() => dispatch({ type: 'back-to-form' })}
              />
            )}
            {errorText !== null ? (
              <Text className="mt-3 font-sans text-sm text-danger">{errorText}</Text>
            ) : null}
            {submitError !== null ? (
              <Text className="mt-3 font-sans text-sm text-danger">{submitError}</Text>
            ) : null}
          </Card>

          {/* 5. "GTD 决策摘要" — persistent, below the question card */}
          {!isQuickAction ? <DecisionSummaryCard mode={state.mode} answered={state.answered} /> : null}
        </View>
      )}
      </View>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------
// The "GTD 决策摘要" card (design §3.2.5) — collapsible by default to keep
// focus on the current question, expandable on tap to inspect the full chain.
// ---------------------------------------------------------------------------

function DecisionSummaryCard({
  mode,
  answered,
}: {
  mode: WizardMode;
  answered: AnsweredQuestion[];
}) {
  const { isDark } = useAppTheme();
  const [isExpanded, setIsExpanded] = useState(false);
  const chain = mode === 'clarify' ? CLARIFY_CHAIN : RECLARIFY_CHAIN;
  const answeredCount = answered.length;

  return (
    <Card variant="outlined" className="p-3.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isExpanded ? '收起GTD决策摘要' : '展开GTD决策摘要'}
        accessibilityState={{ expanded: isExpanded }}
        onPress={() => setIsExpanded((prev) => !prev)}
        className="flex-row items-center justify-between"
      >
        <View className="flex-row items-center gap-2">
          <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
            GTD 决策摘要
          </Text>
          <View className="rounded-full bg-surface-container px-2 py-0.5 dark:bg-surface-container-dark">
            <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">
              {answeredCount > 0 ? `已完成 ${answeredCount} 步` : '默认折叠'}
            </Text>
          </View>
        </View>

        <View className="flex-row items-center gap-1">
          <Text className="font-sans text-xs text-muted dark:text-muted-dark">
            {isExpanded ? '收起' : '展开'}
          </Text>
          <Ionicons
            name={isExpanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={isDark ? colors.mutedDark : colors.muted}
          />
        </View>
      </Pressable>

      {isExpanded ? (
        <View className="mt-3 gap-2 border-t border-border/40 pt-2.5 dark:border-border-dark/40">
          {chain.map((questionId, index) => {
            const entry = answered.find((candidate) => candidate.id === questionId);
            const answeredNow = entry !== undefined;
            return (
              <View key={questionId} className="flex-row items-center gap-2.5">
                <View
                  className={cn(
                    'h-6 w-6 items-center justify-center rounded-full',
                    answeredNow
                      ? 'bg-accent/15 dark:bg-accent-dark/20'
                      : 'bg-border/60 dark:bg-border-dark',
                  )}
                >
                  <Text
                    className={cn(
                      'font-sans text-xs font-semibold',
                      answeredNow ? 'text-accent dark:text-accent-dark' : 'text-muted dark:text-muted-dark',
                    )}
                  >
                    {index + 1}
                  </Text>
                </View>
                <Text
                  className={cn(
                    'flex-1 font-sans text-xs',
                    answeredNow
                      ? 'font-medium text-ink dark:text-ink-dark'
                      : 'text-muted dark:text-muted-dark',
                  )}
                >
                  {QUESTION_TITLES[questionId]}
                </Text>
                {answeredNow ? (
                  <Text
                    className="font-sans text-xs font-medium text-accent dark:text-accent-dark"
                    numberOfLines={1}
                  >
                    {entry.answer}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Question steps (one question per screen, big buttons — wording untouched,
// R3)
// ---------------------------------------------------------------------------

interface QuestionCardProps {
  state: Extract<WizardState, { step: 'q1' | 'q2' | 'q2b' | 'q2c' | 'q3' | 'q3b' | 'q4' | 'q5' }>;
  dispatch: Dispatch<WizardAction>;
  onDoNow: () => void;
  disabled: boolean;
  canGoBack: boolean;
  onBack: () => void;
  /** Q2b only: the active (attachable) projects. */
  projects: Project[];
  /** Q2b only (reclarify): the action's current project — gets the
   *  "当前" marker. */
  currentProjectId: string | null;
}

function Question({ title, sub }: { title: string; sub?: string }) {
  return (
    <View className="mb-4 gap-1">
      <Text className="font-sans text-lg font-semibold tracking-tight text-ink dark:text-ink-dark">
        {title}
      </Text>
      {sub !== undefined ? (
        <Text className="font-sans text-sm text-muted dark:text-muted-dark">{sub}</Text>
      ) : null}
    </View>
  );
}

/**
 * One answer to a question. Plain answers render as a `Button`; answers that
 * carry a description (the project list in q2b) render as a described row.
 */
interface Choice {
  label: string;
  /** A longer second line; its presence selects the row layout. */
  detail?: string;
  /** Small marker on the right of a described row (q2b's 「当前」). */
  badge?: string;
  onPress: () => void;
}

/**
 * The keyboard-navigable option column (issue #17).
 *
 * Every question in the wizard renders through here, which is what makes the
 * arrow-key loop uniform: arrows move the ring, Enter presses the lit option,
 * and arriving at a new question resets the ring to its first answer and
 * pulls keyboard focus back (see `useOptionKeyboardNav`).
 *
 * The 「← 上一步」 button sits OUTSIDE this container on purpose — the back
 * control is not an answer, so it must not be reachable with ↓/Enter.
 */
function Choices({
  step,
  choices,
  disabled,
}: {
  /** The wizard step — changing it resets the selection (resetKey). */
  step: string;
  choices: readonly Choice[];
  disabled: boolean;
}) {
  const nav = useOptionKeyboardNav(choices.length, (index) => {
    choices[index]?.onPress();
  }, step);

  return (
    <View {...nav.containerProps} className="gap-4">
      {choices.map((choice, index) => {
        const ring = nav.ringClass(index);
        if (choice.detail !== undefined) {
          return (
            <Pressable
              key={choice.label}
              accessibilityRole="button"
              accessibilityLabel={`挂到项目：${choice.label}`}
              accessibilityState={{ disabled }}
              onPress={choice.onPress}
              disabled={disabled}
              className={cn(
                'rounded-lg border border-border bg-surface p-3.5 dark:border-border-dark dark:bg-surface-dark',
                ring,
              )}
            >
              <View className="flex-row items-center gap-2">
                <Text className="flex-1 font-sans text-base text-ink dark:text-ink-dark">
                  {choice.label}
                  {choice.detail !== undefined ? `（${choice.detail}）` : ''}
                </Text>
                {choice.badge !== undefined ? (
                  <Text className="rounded-full bg-accent/15 px-2 py-0.5 font-sans text-xs font-medium text-accent dark:bg-accent-dark/20 dark:text-accent-dark">
                    {choice.badge}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        }
        return (
          <Button
            key={choice.label}
            label={choice.label}
            size="lg"
            variant="secondary"
            onPress={choice.onPress}
            disabled={disabled}
            className={ring}
          />
        );
      })}
    </View>
  );
}

/** A question card: the prompt, its answers, and the back control. */
function QuestionCard({ state, dispatch, onDoNow, disabled, canGoBack, onBack, projects, currentProjectId }: QuestionCardProps) {
  const { enabled: focusEnabled } = useFocusPreferences();
  const back = canGoBack ? (
    <Button label="← 上一步" variant="ghost" onPress={onBack} disabled={disabled} />
  ) : null;

  switch (state.step) {
    case 'q1':
      return (
        <View className="gap-4">
          <Question title="可以变成下一步行动吗？" sub="这件事能由你做成一件具体的事吗？" />
          <Choices
            step="q1"
            disabled={disabled}
            choices={[
              { label: '可以，是行动', onPress: () => dispatch({ type: 'answer-q1', actionable: true }) },
              { label: '不行', onPress: () => dispatch({ type: 'answer-q1', actionable: false }) },
            ]}
          />
          {back}
        </View>
      );
    case 'q2':
      return (
        <View className="gap-4">
          <Question title="这件事属于某个项目吗？" />
          <Choices
            step="q2"
            disabled={disabled}
            choices={[
              {
                label: '属于某个项目',
                onPress: () => dispatch({ type: 'answer-q2', inProject: true }),
              },
              {
                label: '不属于项目',
                onPress: () => dispatch({ type: 'answer-q2', inProject: false }),
              },
            ]}
          />
          {back}
        </View>
      );
    case 'q2b':
      return (
        <View className="gap-4">
          <Question title="新建项目，还是加到已有项目？" />
          <Choices
            step="q2b"
            disabled={disabled}
            choices={[
              { label: '新建项目', onPress: () => dispatch({ type: 'answer-q2b', choice: 'new' }) },
              {
                label: '添加到已有项目',
                onPress: () => dispatch({ type: 'answer-q2b', choice: 'existing' }),
              },
            ]}
          />
          {back}
        </View>
      );
    case 'q2c':
      return (
        <View className="gap-4">
          <Question title="加到哪个项目？" sub="挂到已有项目下作为一个行动，价值默认跟随项目。" />
          {projects.length === 0 ? (
            <Text className="font-sans text-sm text-muted dark:text-muted-dark">
              还没有进行中的项目 —— 返回上一步选「新建项目」，或先去项目页建一个。
            </Text>
          ) : (
            /* One keyboard list of project rows (issue #17). */
            <Choices
              step="q2c"
              disabled={disabled}
              choices={projects.map((project) => ({
                label: project.title,
                detail: `价值 ${project.value}`,
                ...(currentProjectId === project.id ? { badge: '当前' } : {}),
                onPress: () =>
                  dispatch({
                    type: 'answer-q2c',
                    projectId: project.id,
                    projectValue: project.value,
                    projectTitle: project.title,
                  }),
              }))}
            />
          )}
          {back}
        </View>
      );
    case 'q3':
      return (
        <View className="gap-4">
          <Question title="大约 2 分钟内能完成吗？" />
          <Choices
            step="q3"
            disabled={disabled}
            choices={[
              { label: '是，2 分钟内', onPress: () => dispatch({ type: 'answer-q3', twoMinutes: true, recordOnly: !focusEnabled }) },
              { label: '否', onPress: () => dispatch({ type: 'answer-q3', twoMinutes: false }) },
            ]}
          />
          {back}
        </View>
      );
    case 'q3b':
      return (
        <View className="gap-4">
          <Question title="现在就做掉吗？" sub="立即开始 2 分钟倒计时，做完后再确认完成。" />
          <Choices
            step="q3b"
            disabled={disabled}
            choices={[
              { label: '是，现在就做完', onPress: onDoNow },
              { label: '否，记成行动', onPress: () => dispatch({ type: 'answer-q3b', completedOnTheSpot: false }) },
            ]}
          />
          {back}
        </View>
      );
    case 'q4':
      return (
        <View className="gap-4">
          <Question title="应该由你完成吗？" />
          <Choices
            step="q4"
            disabled={disabled}
            choices={[
              { label: '是，我的事', onPress: () => dispatch({ type: 'answer-q4', myResponsibility: true }) },
              { label: '否，在等别人', onPress: () => dispatch({ type: 'answer-q4', myResponsibility: false }) },
            ]}
          />
          {back}
        </View>
      );
    case 'q5':
      return (
        <View className="gap-4">
          <Question title="必须在固定日期/时间执行吗？" />
          <Choices
            step="q5"
            disabled={disabled}
            choices={[
              { label: '是，固定时间', onPress: () => dispatch({ type: 'answer-q5', fixedTime: true }) },
              { label: '否，普通行动', onPress: () => dispatch({ type: 'answer-q5', fixedTime: false }) },
            ]}
          />
          {back}
        </View>
      );
  }
}

// ---------------------------------------------------------------------------
// The outcome forms (design.md §4.3 表单字段)
// ---------------------------------------------------------------------------

interface FormCardProps {
  state: Extract<WizardState, { step: 'form' }>;
  /** The single app clock (seeds the date/time pickers). */
  now: Date;
  onField: (field: keyof FormFields, value: string | number | null) => void;
  canGoBack: boolean;
  onBack: () => void;
  onSubmit: () => void;
  onGuided?: (() => void) | undefined;
  disabled: boolean;
}

function FormCard({
  state,
  now,
  onField,
  canGoBack,
  onBack,
  onSubmit,
  onGuided,
  disabled,
}: FormCardProps) {
  const { form, fields } = state;
  const quick = onGuided !== undefined;
  const { isDark } = useAppTheme();
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const body = (() => {
    switch (form) {
      case 'trash':
        return (
          <View className="gap-4">
            <Question title="删除这条捕获？" sub="删除后进回收站（软删除），可找回。" />
          </View>
        );
      case 'reference':
        return (
          <View className="gap-4">
            <Field label="标题">
              <TextInput className={INPUT_CLASS} value={fields.title} onChangeText={(v) => onField('title', v)} />
            </Field>
            <Field label="链接（URL）">
              <TextInput
                className={INPUT_CLASS}
                value={fields.url}
                onChangeText={(v) => onField('url', v)}
                placeholder="https://…"
                autoCapitalize="none"
              />
            </Field>
            <Field label="备注" optional>
              <TextInput className={INPUT_CLASS} value={fields.note} onChangeText={(v) => onField('note', v)} />
            </Field>
          </View>
        );
      case 'someday':
        return (
          <View className="gap-4">
            <Question title="有空再说" sub="放进 Someday/Maybe，周回顾时再看。" />
            <Field label="标题">
              <TextInput className={INPUT_CLASS} value={fields.title} onChangeText={(v) => onField('title', v)} />
            </Field>
            <Field label="备注" optional>
              <TextInput className={INPUT_CLASS} value={fields.note} onChangeText={(v) => onField('note', v)} />
            </Field>
          </View>
        );
      case 'project':
        return (
          <View className="gap-4">
            <Question title="新建项目" sub="项目可以带着第一个行动创建，也可以先挂着，之后在项目页补。" />
            <Field label="项目名">
              <TextInput
                className={INPUT_CLASS}
                accessibilityLabel="项目名"
                value={fields.projectTitle}
                onChangeText={(v) => onField('projectTitle', v)}
              />
            </Field>
            <Field label='项目结果（"完成"是什么样）'>
              <TextInput
                className={INPUT_CLASS}
                accessibilityLabel="项目结果"
                value={fields.projectOutcome}
                onChangeText={(v) => onField('projectOutcome', v)}
                placeholder="用一句话描述完成的样貌"
              />
            </Field>
            <Field label="项目价值（1–5）">
              <ValuePicker value={fields.projectValue} onSelect={(v) => onField('projectValue', v)} />
            </Field>
            {/* Issue #62: the first action is optional — park the project alone. */}
            <Field label="现在就定首个行动吗">
              <View className="flex-row gap-2">
                <Chip
                  label="现在就定"
                  active={fields.projectFirstAction === 'yes'}
                  onPress={() => onField('projectFirstAction', 'yes')}
                />
                <Chip
                  label="先挂着"
                  active={fields.projectFirstAction === 'no'}
                  onPress={() => onField('projectFirstAction', 'no')}
                />
              </View>
            </Field>
            {fields.projectFirstAction === 'yes' ? (
              <>
                <Field label="首个行动类型">
                  <ActionTypePicker value={fields.actionType} onSelect={(v) => onField('actionType', v)} />
                </Field>
                <Field label="第一个行动的标题">
                  <TextInput className={INPUT_CLASS} value={fields.actionTitle} onChangeText={(v) => onField('actionTitle', v)} />
                </Field>
                {fields.actionType === 'next' ? (
                  <Field label="行动预估时长（分钟）">
                    <EstPicker value={fields.estMinutes} onSelect={(v) => onField('estMinutes', v)} />
                  </Field>
                ) : (
                  <>
                    <Field label="在等谁 / 什么">
                      <TextInput
                        className={INPUT_CLASS}
                        value={fields.waitingOn}
                        onChangeText={(v) => onField('waitingOn', v)}
                        placeholder="例：等设计同学反馈"
                      />
                    </Field>
                    <Field label="期望日期" optional>
                      <DateTimeField
                        value={fields.expectedBy}
                        mode="date"
                        label="期望日期"
                        placeholder="YYYY-MM-DD"
                        now={now}
                        onClear={() => onField('expectedBy', '')}
                        onChange={(v) => onField('expectedBy', v)}
                      />
                    </Field>
                  </>
                )}
              </>
            ) : null}
          </View>
        );
      case 'waiting':
        return (
          <View className="gap-4">
            <Question title="等待他人" sub="记为 Waiting For，设了期望日期会进回顾。" />
            <Field label="标题">
              <TextInput className={INPUT_CLASS} value={fields.title} onChangeText={(v) => onField('title', v)} />
            </Field>
            <Field label="在等谁 / 什么">
              <TextInput
                className={INPUT_CLASS}
                accessibilityLabel="在等谁 / 什么"
                value={fields.waitingOn}
                onChangeText={(v) => onField('waitingOn', v)}
                placeholder="例：等设计同学反馈"
              />
            </Field>
            <Field label="期望日期" optional>
              <DateTimeField
                value={fields.expectedBy}
                mode="date"
                label="期望日期"
                placeholder="YYYY-MM-DD"
                now={now}
                onClear={() => onField('expectedBy', '')}
                onChange={(v) => onField('expectedBy', v)}
              />
            </Field>
          </View>
        );
      case 'calendar':
        return (
          <View className="gap-4">
            <Question title="固定时间行动" sub="放进日程，按开始时间进入执行池。" />
            <Field label="标题">
              <TextInput className={INPUT_CLASS} value={fields.title} onChangeText={(v) => onField('title', v)} />
            </Field>
            <Field label="开始日期">
              <DateTimeField
                value={fields.startsAtDate}
                mode="date"
                label="开始日期"
                placeholder="YYYY-MM-DD"
                now={now}
                onChange={(v) => onField('startsAtDate', v)}
              />
            </Field>
            <Field label="开始时间">
              <DateTimeField
                value={fields.startsAtTime}
                mode="time"
                label="开始时间"
                placeholder="HH:mm"
                now={now}
                onChange={(v) => onField('startsAtTime', v)}
              />
            </Field>
            <Field label="预估时长（分钟）">
              <EstPicker value={fields.estMinutes} onSelect={(v) => onField('estMinutes', v)} />
            </Field>
            <Field label="价值（1–5）">
              <ValuePicker value={fields.value} onSelect={(v) => onField('value', v)} />
            </Field>
            <Field label="截止时间" optional>
              <DateTimeField
                value={fields.deadline}
                mode="datetime"
                label="截止时间"
                placeholder="选择日期与时刻"
                now={now}
                onClear={() => onField('deadline', '')}
                onChange={(v) => onField('deadline', v)}
              />
            </Field>
          </View>
        );
      case 'action':
        return (
          <View className="gap-4">
            {state.projectId !== undefined ? (
              // Q2b attach: the project is fixed for this submission —
              // changing it means going back to Q2b (not in-form).
              <Text className="rounded-md bg-canvas p-2.5 font-sans text-sm text-muted dark:bg-canvas-dark dark:text-muted-dark">
                所属项目：{state.projectTitle ?? ''}
              </Text>
            ) : null}
            <Question
              title={
                quick
                  ? '下一步做什么？'
                  : fields.actionType === 'next'
                    ? state.twoMinute
                      ? '记成一个行动（约 2 分钟）'
                      : '记成一个行动'
                    : fields.actionType === 'delegated'
                      ? '委派给别人'
                      : '等待外部结果'
              }
              sub={
                quick
                  ? '能直接动手的小事，选个时长就能保存。'
                  : fields.actionType === 'next'
                    ? '进入 Now 执行池，可以被推荐。'
                    : '记为等待事项，不进执行池。'
              }
            />
            {!quick ? (
              <Field label="行动类型">
                <ActionTypePicker value={fields.actionType} onSelect={(v) => onField('actionType', v)} />
              </Field>
            ) : null}
            <Field label="行动标题">
              <TextInput className={INPUT_CLASS} accessibilityLabel="行动标题" value={fields.actionTitle} onChangeText={(v) => onField('actionTitle', v)} />
            </Field>
            {fields.actionType === 'next' ? (
              <>
                <Field label="预估时长（分钟）">
                  <EstPicker value={fields.estMinutes} onSelect={(v) => onField('estMinutes', v)} />
                </Field>
                {quick ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={detailsExpanded ? '收起更多设置' : '展开更多设置'}
                    accessibilityState={{ expanded: detailsExpanded }}
                    onPress={() => setDetailsExpanded((expanded) => !expanded)}
                    className="min-h-[44px] flex-row items-center justify-between gap-3 rounded-xl border border-border/70 bg-subtle/60 px-3.5 py-2.5 transition-colors hover:bg-subtle dark:border-border-dark/70 dark:bg-subtle-dark/70 dark:hover:bg-surface-container-dark/60"
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
                        {detailsExpanded ? '收起更多设置' : '更多设置'}
                      </Text>
                      <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                        价值 {fields.value} · {fields.deadline === '' ? '无截止时间' : `截止 ${formatDateTimeValue(fields.deadline)}`}
                      </Text>
                    </View>
                    <Ionicons
                      name={detailsExpanded ? 'chevron-up' : 'chevron-down'}
                      size={15}
                      color={isDark ? colors.mutedDark : colors.muted}
                    />
                  </Pressable>
                ) : null}
                {(!quick || detailsExpanded) && !state.twoMinute ? (
                  <Field label="价值（1–5）">
                    <ValuePicker value={fields.value} onSelect={(v) => onField('value', v)} />
                  </Field>
                ) : null}
                {!quick || detailsExpanded ? (
                  <Field label="截止时间" optional>
                    <DateTimeField
                      value={fields.deadline}
                      mode="datetime"
                      label="截止时间"
                      placeholder="选择日期与时刻"
                      now={now}
                      onClear={() => onField('deadline', '')}
                      onChange={(v) => onField('deadline', v)}
                    />
                  </Field>
                ) : null}
              </>
            ) : (
              <>
                <Field label="在等谁 / 什么">
                  <TextInput
                    className={INPUT_CLASS}
                    accessibilityLabel="在等谁 / 什么"
                    value={fields.waitingOn}
                    onChangeText={(v) => onField('waitingOn', v)}
                    placeholder="例：等设计同学反馈"
                  />
                </Field>
                <Field label="期望日期" optional>
                  <DateTimeField
                    value={fields.expectedBy}
                    mode="date"
                    label="期望日期"
                    placeholder="YYYY-MM-DD"
                    now={now}
                    onClear={() => onField('expectedBy', '')}
                    onChange={(v) => onField('expectedBy', v)}
                  />
                </Field>
              </>
            )}
          </View>
        );
    }
  })();

  return (
    <View className="gap-4">
      {body}
      <View className="flex-row gap-2.5 pt-1">
        {canGoBack ? (
          <View className="flex-1 sm:flex-none">
            <Button
              label="上一步"
              variant="secondary"
              onPress={onBack}
              disabled={disabled}
            />
          </View>
        ) : null}
        <View className="flex-1 sm:flex-none">
          <Button
            label={quick ? '保存行动' : form === 'trash' ? '确认删除' : '保存'}
            className="w-full sm:min-w-[148px]"
            onPress={onSubmit}
            disabled={disabled}
          />
        </View>
      </View>
      {onGuided !== undefined ? (
        <View className="gap-2 border-t border-border/60 pt-3.5 dark:border-border-dark/60 sm:flex-row sm:items-center sm:justify-between">
          <Text className="font-sans text-xs text-muted dark:text-muted-dark sm:flex-1">
            属于项目、等待他人、固定时间执行，或还没想清楚？
          </Text>
          <Button
            label="帮我逐步澄清"
            variant="secondary"
            size="sm"
            onPress={onGuided}
            disabled={disabled}
          />
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// The preview step (design §3.2.7) — the confirmation phase of the
// PREVIEW_FORMS: the submission was built at the form step (no db write);
// 确认保存 submits it, 上一步修改 restores the form (fields preserved).
// ---------------------------------------------------------------------------

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-start justify-between gap-2">
      <Text className="w-16 shrink-0 font-sans text-xs text-muted dark:text-muted-dark">{label}</Text>
      <Text className="flex-1 text-right font-sans text-xs font-medium text-ink dark:text-ink-dark">
        {value}
      </Text>
    </View>
  );
}

interface PreviewCardProps {
  state: Extract<WizardState, { step: 'preview' }>;
  now: Date;
  disabled: boolean;
  onConfirm: () => void;
  onBack: () => void;
}

function PreviewCard({ state, now, disabled, onConfirm, onBack }: PreviewCardProps) {
  const { form, fields, twoMinute } = state;
  const deadlineIso = fields.deadline !== '' ? localDateTimeToIso(fields.deadline) : null;
  const startsAtIso =
    form === 'calendar' ? composeLocalDateTimeIso(fields.startsAtDate, fields.startsAtTime) : null;
  const projectTitle = state.projectTitle ?? (form === 'project' ? fields.projectTitle : null);
  const value = form === 'project' ? fields.projectValue : fields.value;
  // Issue #62: a project may be saved without a first action, and a
  // waiting/delegated action has no estimate/value/deadline.
  const showAction = form !== 'project' || fields.projectFirstAction === 'yes';
  const actionType = form === 'project' || form === 'action' ? fields.actionType : 'next';
  const isWaitingAction = actionType !== 'next';
  const showEstimate = showAction && !isWaitingAction && fields.estMinutes !== null;
  const showValue =
    form === 'calendar' ||
    (form === 'project' && showAction && !isWaitingAction) ||
    (form === 'action' && !twoMinute && !isWaitingAction);

  return (
    <View className="gap-4">
      <Question title="决策摘要预览 · 归位就绪" />
      <View className="gap-2.5 rounded-xl bg-canvas p-3 dark:bg-canvas-dark">
        {projectTitle !== null ? <PreviewRow label="所属项目" value={projectTitle} /> : null}
        {form === 'project' && fields.projectFirstAction === 'no' ? (
          <PreviewRow label="首个行动" value="暂不设定" />
        ) : null}
        {showAction ? (
          <PreviewRow label="标题" value={form === 'action' || form === 'project' ? fields.actionTitle : fields.title} />
        ) : null}
        {showAction && isWaitingAction ? (
          <PreviewRow label="等待" value={fields.waitingOn} />
        ) : null}
        {showAction && isWaitingAction && fields.expectedBy !== '' ? (
          <PreviewRow label="期望" value={fields.expectedBy} />
        ) : null}
        {showEstimate ? (
          <PreviewRow label="预计耗时" value={`${fields.estMinutes} 分钟`} />
        ) : null}
        {showValue ? <PreviewRow label="价值" value={String(value)} /> : null}
        {startsAtIso !== null ? (
          <PreviewRow label="开始" value={formatLocalDateTime(startsAtIso)} />
        ) : null}
        {deadlineIso !== null && !isWaitingAction ? (
          <PreviewRow label="截止" value={formatDueLabel(deadlineIso, now)} />
        ) : null}
      </View>
      <View className="gap-2.5">
        <Button label="确认保存" onPress={onConfirm} disabled={disabled} />
        <Button label="上一步修改" variant="secondary" onPress={onBack} disabled={disabled} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// ClarifyWizard — title loader + WizardBody
// ---------------------------------------------------------------------------

export interface ClarifyWizardProps {
  mode: WizardMode;
  /** InboxItem id (clarify) or the existing action id (reclarify). */
  id: string | null;
  /** Reclarify only: the action kind (next | calendar). */
  actionKind?: Extract<ActionKind, 'next' | 'calendar'> | null;
  /** Clarify only (#58): batch mode — [开始澄清] passes batch=1. */
  batch?: boolean;
  /** Clarify only (issue #101): date/time hint from the capture preview. */
  prefill?: ClarifyPrefill | null;
}

export function ClarifyWizard({
  mode,
  id,
  actionKind = null,
  batch = false,
  prefill = null,
}: ClarifyWizardProps) {
  const isReclarify = mode === 'reclarify';
  const inbox = useInboxItem(isReclarify ? null : id);
  const action = useActionTitle(isReclarify ? actionKind : null, isReclarify ? id : null);
  // Web deep-load fallback (no parent in the stack) — see WizardBody.
  const backFallback = isReclarify ? '/(tabs)/now' : '/(tabs)/inbox';

  if (id === null) {
    return (
      <View className="flex-1 bg-canvas p-4 dark:bg-canvas-dark">
        <Card className="items-center gap-3 py-8">
          <Text className="font-sans text-base text-ink dark:text-ink-dark">缺少参数，无法打开</Text>
          <Button label="返回" variant="secondary" onPress={() => goBack(backFallback)} />
        </Card>
      </View>
    );
  }

  // Re-clarify without a resolvable action kind (habit, or a bad/missing
  // `?kind=` param): the title hooks settle nothing, so without this branch
  // the screen would sit on "加载中…" forever. Say so instead (the db layer
  // enforces the same rule: reclarify.unsupported-kind).
  if (isReclarify && actionKind === null) {
    return (
      <View className="flex-1 bg-canvas p-4 dark:bg-canvas-dark">
        <Card className="items-center gap-3 py-8">
          <Text className="font-sans text-base text-ink dark:text-ink-dark">
            这个行动不能重新明晰（习惯请编辑习惯本身）
          </Text>
          <Button label="返回" variant="secondary" onPress={() => goBack(backFallback)} />
        </Card>
      </View>
    );
  }

  const error = inbox.error ?? action.error;
  const loaded = isReclarify ? action.loaded : inbox.loaded;
  const title = isReclarify ? action.title : inbox.item?.title ?? null;

  if (error !== null) {
    return (
      <View className="flex-1 bg-canvas p-4 dark:bg-canvas-dark">
        <Card className="items-center gap-3 py-8">
          <Text className="font-sans text-base text-ink dark:text-ink-dark">{errorMessage(error)}</Text>
          <Button label="返回" variant="secondary" onPress={() => goBack(backFallback)} />
        </Card>
      </View>
    );
  }

  if (!loaded) {
    return (
      <View className="flex-1 bg-canvas p-4 dark:bg-canvas-dark">
        <Card className="items-center py-8">
          <Text className="font-sans text-base text-ink dark:text-ink-dark">加载中…</Text>
        </Card>
      </View>
    );
  }

  if (title === null) {
    return (
      <View className="flex-1 bg-canvas p-4 dark:bg-canvas-dark">
        <Card className="items-center gap-3 py-8">
          <Text className="font-sans text-base text-ink dark:text-ink-dark">
            {isReclarify ? '这个行动不存在了' : '这条收件箱记录不存在了'}
          </Text>
          <Button label="返回" variant="secondary" onPress={() => goBack(backFallback)} />
        </Card>
      </View>
    );
  }

  return (
    <WizardBody
      key={`${mode}-${id}`}
      mode={mode}
      id={id}
      actionKind={actionKind}
      defaultTitle={title}
      currentProjectId={isReclarify ? action.projectId : null}
      capturedAt={isReclarify ? null : (inbox.item?.capturedAt ?? null)}
      batch={batch}
      prefill={prefill}
    />
  );
}
