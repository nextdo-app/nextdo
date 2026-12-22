/**
 * Action queries + the canonical mutation transactions
 * (spec: domain/domain-model.md "The Complete Transaction",
 * next-action-engine.md "Skip & Re-clarify").
 *
 * Every transaction is atomic (one local transaction per user intent) and
 * runs core's legality assertions before writing.
 */
import {
  ACTION_TRANSITIONS,
  assertHabitCheckInWindow,
  assertTransition,
  assertValidNextAction,
  deadlineReminderSpecs,
  isHabitCatchUpAvailable,
  localDateKey,
  parseIso,
  snoozeReminderSpec,
  StorageNextdoError,
  ValidationNextdoError,
  toIso,
  ulid,
  type ActionStatus,
  type NextAction,
  type ReminderSpec,
  type SomedayMaybeItem,
} from '@nextdo/core';
import { sql, type Kysely, type Transaction } from 'kysely';
import {
  habitFromRow,
  nextActionFromRow,
  nextActionToRow,
  normalizeNote,
  parseJson,
  somedayMaybeItemToRow,
  type Database,
} from '../schema';
import type { ActionKind, NextdoDb } from '../types';
import { habitCycleDay } from './pool';

const ACTION_TABLES: Record<ActionKind, 'next_actions' | 'calendar_actions' | 'habit_days'> = {
  next: 'next_actions',
  calendar: 'calendar_actions',
  habit: 'habit_days',
};


/**
 * Load a live (non-deleted) action row for any of the three action kinds.
 * Shared by the mutation transactions here and by `reclarifyAction`
 * (queries/inbox.ts).
 */
export async function loadActionRow(
  db: Kysely<Database>,
  actionKind: ActionKind,
  actionId: string,
) {
  const table = ACTION_TABLES[actionKind];
  const row = await db
    .selectFrom(table)
    .selectAll()
    .where('id', '=', actionId)
    .executeTakeFirst();
  if (row === undefined || row.deleted_at !== null) {
    throw new StorageNextdoError(
      'action.not-found',
      `No live ${actionKind} action with id ${actionId}`,
    );
  }
  return row;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type ActionDetails = {
  title: string;
  projectId: string | null;
  contextIds: string[];
};

/** The focus header and re-clarify prefill need one live action, not the whole pool. */
export async function getActionDetails(
  db: NextdoDb,
  actionKind: ActionKind,
  actionId: string,
): Promise<ActionDetails | null> {
  if (actionKind === 'habit') {
    const row = await db
      .selectFrom('habit_days')
      .innerJoin('habits', 'habits.id', 'habit_days.habit_id')
      .select('habits.title')
      .where('habit_days.id', '=', actionId)
      .where('habit_days.deleted_at', 'is', null)
      .where('habits.deleted_at', 'is', null)
      .executeTakeFirst();
    return row === undefined ? null : { title: row.title ?? '', projectId: null, contextIds: [] };
  }

  const row = actionKind === 'next'
    ? await db
        .selectFrom('next_actions')
        .select(['title', 'project_id', 'context_ids'])
        .where('id', '=', actionId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst()
    : await db
        .selectFrom('calendar_actions')
        .select(['title', 'context_ids'])
        .select(sql<null>`NULL`.as('project_id'))
        .where('id', '=', actionId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();
  return row === undefined
    ? null
    : {
        title: row.title ?? '',
        projectId: row.project_id,
        contextIds: parseJson<string[]>(row.context_ids, []),
      };
}

export async function listNextActions(
  db: NextdoDb,
  options?: { includeDeleted?: boolean },
): Promise<NextAction[]> {
  let query = db.selectFrom('next_actions').selectAll();
  if (!options?.includeDeleted) {
    query = query.where('deleted_at', 'is', null);
  }
  const rows = await query.orderBy('created_at').execute();
  return rows.map(nextActionFromRow);
}

/**
 * One row of the 「已完成行动」 window (issue 27).
 *
 * All three action kinds are listed: a HabitDay is the Now screen's pool row
 * for a 打卡, it has its own 完成 button, and completing it writes a
 * CompletionRecord — so leaving it out would make "完成即可逆" false for
 * exactly the entries the user taps most often. Its title, estimate and
 * project live on the parent Habit, which the query reads through scalar
 * subqueries.
 */
export interface CompletedAction {
  id: string;
  kind: 'next' | 'habit' | 'calendar';
  title: string;
  estMinutes: number;
  contextIds: string[];
  /** Always null for a calendar action (v1: no projectId on CalendarAction). */
  projectId: string | null;
  /** Latest CompletionRecord's instant; null only if the record was purged. */
  completedAt: string | null;
}

/** The single statement behind `listCompletedActions` + its watch query. */
export function completedActionsQuery(db: NextdoDb) {
  const next = db
    .selectFrom('next_actions')
    .select([
      'id',
      'title',
      'est_minutes',
      'context_ids',
      'project_id',
      sql<string>`'next'`.as('action_kind'),
      sql<string | null>`(SELECT MAX(cr.completed_at) FROM completion_records cr
        WHERE cr.action_id = ${sql.ref('next_actions.id')}
          AND cr.deleted_at IS NULL)`.as('completed_at'),
    ])
    .where('status', '=', 'done')
    .where('deleted_at', 'is', null);
  const calendar = db
    .selectFrom('calendar_actions')
    .select([
      'id',
      'title',
      'est_minutes',
      'context_ids',
      // No project_id column on calendar_actions — the union needs the slot.
      sql<string | null>`NULL`.as('project_id'),
      sql<string>`'calendar'`.as('action_kind'),
      sql<string | null>`(SELECT MAX(cr.completed_at) FROM completion_records cr
        WHERE cr.action_id = ${sql.ref('calendar_actions.id')}
          AND cr.deleted_at IS NULL)`.as('completed_at'),
    ])
    .where('status', '=', 'done')
    .where('deleted_at', 'is', null);
  // A HabitDay has no title/estimate/project of its own — they are the parent
  // habit's, read through subqueries for the same reason the branches above
  // use them: ONE statement, so PowerSync's table-dependency tracking keeps
  // the watch live for `habit_days` AND `habits` AND `completion_records`.
  const habit = db
    .selectFrom('habit_days')
    .select([
      'id',
      sql<string | null>`(SELECT h.title FROM habits h
        WHERE h.id = ${sql.ref('habit_days.habit_id')})`.as('title'),
      sql<number | null>`(SELECT h.est_minutes FROM habits h
        WHERE h.id = ${sql.ref('habit_days.habit_id')})`.as('est_minutes'),
      // Habits carry no contexts of their own — the mapper turns NULL into [].
      sql<string | null>`NULL`.as('context_ids'),
      sql<string | null>`(SELECT h.project_id FROM habits h
        WHERE h.id = ${sql.ref('habit_days.habit_id')})`.as('project_id'),
      sql<string>`'habit'`.as('action_kind'),
      sql<string | null>`(SELECT MAX(cr.completed_at) FROM completion_records cr
        WHERE cr.action_id = ${sql.ref('habit_days.id')}
          AND cr.deleted_at IS NULL)`.as('completed_at'),
    ])
    .where('status', '=', 'done')
    .where('deleted_at', 'is', null);
  return next.union(calendar).union(habit);
}

export function completedActionFromRow(row: {
  id: string;
  title: string | null;
  est_minutes: number | null;
  context_ids: string | null;
  project_id: string | null;
  action_kind: string;
  completed_at: string | null;
}): CompletedAction {
  return {
    id: row.id,
    kind: row.action_kind as CompletedAction['kind'],
    title: row.title ?? '',
    estMinutes: row.est_minutes ?? 0,
    contextIds: parseJson<string[]>(row.context_ids, []),
    projectId: row.project_id ?? null,
    completedAt: row.completed_at ?? null,
  };
}

/**
 * Every DONE, non-deleted NextAction + CalendarAction + HabitDay, newest
 * completion first. The `completion_records` subquery keeps this ONE
 * statement, so PowerSync's dependency tracking re-fires the watch on any of
 * the source tables — which is what makes a restore (status + record in one
 * transaction) drop the row without an explicit reload.
 */
export async function listCompletedActions(db: NextdoDb): Promise<CompletedAction[]> {
  const rows = await completedActionsQuery(db).execute();
  return rows
    .map(completedActionFromRow)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
}

// ---------------------------------------------------------------------------
// NextAction CRUD
// ---------------------------------------------------------------------------

/**
 * The deadline reminder a form wants armed when it saves the action (task
 * 10-17). ABSENT = leave whatever the action already has alone — renaming an
 * action must not cancel a snooze reminder; PRESENT = this save reconciles the
 * action's reminder to exactly this value (`null` clears it).
 */
export interface ActionReminderInput {
  /**
   * The moments the user picked (ISO UTC), one per 「提醒时间」 chip; an empty
   * array (or null) means "no reminder". Order does not matter — the db layer
   * sorts and deduplicates.
   */
  reminderAt: readonly string[] | null;
  /** The clock the past-moment rule runs against — core owns that rule. */
  now: Date;
}

/** A form's 「提醒时间」 resolved to the specs core allows (may be empty). */
function resolveReminderSpecs(input: ActionReminderInput): ReminderSpec[] {
  if (input.reminderAt === null) return [];
  const moments: Date[] = [];
  for (const iso of input.reminderAt) {
    if (iso === '') continue;
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) continue;
    moments.push(at);
  }
  return deadlineReminderSpecs(moments, input.now);
}

/**
 * Make the action's scheduled reminders match `specs` exactly — the snooze
 * transaction's reminder steps, shared by add / update / snooze so every
 * write path reconciles the same way.
 *
 * An action may hold SEVERAL pending reminders (the form's 「提醒时间」 field
 * is multi-select). Moments that are still wanted are kept in place rather
 * than cancelled and re-inserted: their row ids are the join keys the
 * delivery layer and the system-calendar mappings use, so re-creating them
 * would cancel and re-create every notification on an unrelated edit. Only
 * dropped moments are cancelled and only new moments are inserted.
 */
async function reconcileReminder(
  tx: Transaction<Database>,
  kind: ActionKind,
  actionId: string,
  specs: readonly ReminderSpec[],
  now: Date,
): Promise<void> {
  const nowIso = toIso(now);
  const wanted = new Set(specs.map((spec) => spec.firesAt));
  const existing = await tx
    .selectFrom('reminders')
    .select(['id', 'fires_at'])
    .where('action_id', '=', actionId)
    .where('state', '=', 'scheduled')
    .where('deleted_at', 'is', null)
    .execute();
  const kept = new Set<string>();
  const staleIds: string[] = [];
  for (const row of existing) {
    const firesAt = row.fires_at ?? '';
    if (wanted.has(firesAt) && !kept.has(firesAt)) {
      kept.add(firesAt);
      continue;
    }
    staleIds.push(row.id);
  }
  if (staleIds.length > 0) {
    await tx
      .updateTable('reminders')
      .set({ state: 'cancelled', updated_at: nowIso })
      .where('id', 'in', staleIds)
      .execute();
  }
  for (const spec of specs) {
    if (kept.has(spec.firesAt)) continue;
    await tx
      .insertInto('reminders')
      .values({
        id: ulid(now),
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
        action_kind: kind,
        action_id: actionId,
        fires_at: spec.firesAt,
        intensity: spec.intensity,
        state: 'scheduled',
      })
      .execute();
  }
}

export async function addNextAction(
  db: NextdoDb,
  action: NextAction,
  reminder?: ActionReminderInput,
): Promise<NextAction> {
  assertValidNextAction(action);
  const specs = reminder === undefined ? [] : resolveReminderSpecs(reminder);
  await db.transaction().execute(async (tx) => {
    await tx
      .insertInto('next_actions')
      .values({ id: action.id, ...nextActionToRow(action) })
      .execute();
    if (reminder !== undefined) await reconcileReminder(tx, 'next', action.id, specs, reminder.now);
  });
  return action;
}

/**
 * The window/dependency fields an edit form owns (issue #98). Absent keys keep
 * the CURRENT row's value — a form that does not edit them must not undo a
 * value another tab/device wrote while the form's snapshot was open. A present
 * key with `undefined` is an explicit clear (written as NULL).
 */
export type NextActionWindowFields = Partial<
  Pick<NextAction, 'dependsOnId' | 'windowStart' | 'windowEnd' | 'windowDays'>
>;

/**
 * Issue #98 review: two editors opened at the same time can each pick the
 * other as a prerequisite — the candidate list was read before either save,
 * so it cannot see the other edge. Re-walk the chain from the proposed
 * prerequisite inside the write transaction; a repeated id (or the edited
 * action itself) would make both actions permanently filtered.
 */
async function assertDependencyChainAcyclic(
  db: Kysely<Database>,
  actionId: string,
  dependsOnId: string,
): Promise<void> {
  const seen = new Set<string>([actionId]);
  let current: string | undefined = dependsOnId;
  while (current !== undefined) {
    if (seen.has(current)) {
      throw new ValidationNextdoError(
        'action.dependency-cycle',
        'This prerequisite would create a dependency cycle',
      );
    }
    seen.add(current);
    const row = await db
      .selectFrom('next_actions')
      .select('depends_on_id')
      .where('id', '=', current)
      .executeTakeFirst();
    // A calendar/habit id (or a row no longer present) ends the chain; the
    // engine also accepts a completed calendar/habit prerequisite.
    current = row?.depends_on_id ?? undefined;
  }
}

/**
 * Edit-form update. Only the fields the edit forms own (title, estimate,
 * value, deadline, note) are taken from the incoming row; everything else —
 * status, snooze state, skip streak, ingest ids — is read from the CURRENT
 * row inside the write transaction, because another device may have changed
 * it while the form was open. Resets `consecutiveSkips` to 0 when the user
 * redefined the action (title or estimate changed) — engine spec
 * "Skip & Re-clarify".
 *
 * `windowFields` (issue #98) is the same rule for the window/dependency
 * columns: only the keys this edit form explicitly owns are applied. The
 * project-detail form omits them, so a title-only save preserves a window or
 * prerequisite set meanwhile from Now.
 *
 * `reminder` (task 10-17) runs in the SAME transaction as the row update, so
 * a failed save can never leave an armed reminder behind (and a save that
 * only renames cannot touch a snooze reminder — pass nothing for that). A
 * reminder is only armed while the current row is still `open`: a form
 * opened before another device completed the action must not resurrect the
 * scheduled reminders that completion cancelled.
 */
export async function updateNextAction(
  db: NextdoDb,
  action: NextAction,
  reminder?: ActionReminderInput,
  windowFields: NextActionWindowFields = {},
): Promise<NextAction> {
  assertValidNextAction(action);
  const specs = reminder === undefined ? [] : resolveReminderSpecs(reminder);
  return db.transaction().execute(async (tx) => {
    // The read-modify-write must share one transaction: a stale outside read
    // would win over a snooze / completion / skip that landed meanwhile.
    const currentRow = await loadActionRow(tx, 'next', action.id);
    const current = nextActionFromRow(currentRow as Database['next_actions']);
    if (windowFields.dependsOnId !== undefined) {
      await assertDependencyChainAcyclic(tx, action.id, windowFields.dependsOnId);
    }
    const redefined =
      current.title !== action.title || current.estMinutes !== action.estMinutes;
    const merged: NextAction = {
      ...current,
      title: action.title,
      estMinutes: action.estMinutes,
      value: action.value,
      deadline: action.deadline,
      note: action.note,
      // Issue #98: spread only the keys the caller owns. An explicitly
      // present `undefined` clears the column; an absent key keeps `current`.
      ...windowFields,
      updatedAt: action.updatedAt,
      consecutiveSkips: redefined ? 0 : current.consecutiveSkips,
      lastSkippedAt: redefined ? undefined : current.lastSkippedAt,
    };
    // `windowFields` is a public input just like the row: validate the row
    // that will actually be written, not only the caller's snapshot.
    assertValidNextAction(merged);
    await tx
      .updateTable('next_actions')
      .set({ ...nextActionToRow(merged), updated_at: merged.updatedAt })
      .where('id', '=', action.id)
      .execute();
    if (reminder !== undefined && merged.status === 'open') {
      await reconcileReminder(tx, 'next', action.id, specs, reminder.now);
    }
    return merged;
  });
}

// ---------------------------------------------------------------------------
// Canonical transactions (all three action kinds)
// ---------------------------------------------------------------------------

/**
 * "The Complete Transaction" (domain-model.md) — exactly these five steps,
 * one local transaction:
 * 1. assertTransition(open → done);
 * 2. status = "done", clear snoozedUntil, reset consecutiveSkips = 0;
 * 3. insert CompletionRecord (estMinutes copied at completion; the
 *    `do_now` path lives in inbox.applyClarify);
 * 4. cancel any scheduled Reminder pointing at the action;
 * 5. habit only: the day row IS the action (step 2 marks it done); if it
 *    was the last day of the cycle, set the habit status = "completed".
 *
 * Project action coverage is NOT updated here — it is derived on query.
 *
 * `overrideWindow` (issue 30) is the escape hatch for the confirmation UX:
 * a habit 打卡 outside its time window throws `habit.checkin-outside-window`
 * by default, and the UI catches that code, asks the user, then retries with
 * the flag set. The DB is the enforcement point — every habit completion in
 * the app goes through this transaction, so a windowed habit cannot be
 * completed out of window except through a deliberate confirmation.
 */
export async function completeAction(
  db: NextdoDb,
  args: {
    actionKind: ActionKind;
    actionId: string;
    now: Date;
    /** Issue 30: skip the habit time-window assert (the user confirmed). */
    overrideWindow?: boolean;
  },
): Promise<void> {
  await db.transaction().execute((tx) => completeActionInTransaction(tx, args));
}

export async function completeActionInTransaction(
  db: Transaction<Database>,
  args: {
    actionKind: ActionKind;
    actionId: string;
    now: Date;
    /** Issue 30: skip the habit time-window assert (the user confirmed). */
    overrideWindow?: boolean;
  },
): Promise<void> {
  const { actionKind, actionId, now } = args;
  const nowIso = toIso(now);
  const table = ACTION_TABLES[actionKind];
  const row = await loadActionRow(db, actionKind, actionId);

  // Step 1.
  assertTransition(ACTION_TRANSITIONS, row.status as ActionStatus, 'done', now);

  // Habit context needed for step 5 (and for the CompletionRecord estimate).
  let habitId: string | null = null;
  let habitEstMinutes: number | null = null;
  let lastCycleDayKey: string | null = null;
  if (actionKind === 'habit') {
    const habitRow = await db
      .selectFrom('habits')
      .selectAll()
      .where('id', '=', row.habit_id as string)
      .executeTakeFirst();
    if (habitRow === undefined || habitRow.deleted_at !== null) {
      throw new StorageNextdoError('habit.not-found', 'The habit no longer exists');
    }
    const habit = habitFromRow(habitRow);
    if (habit.status !== 'active') {
      throw new ValidationNextdoError('habit.not-active', 'The habit challenge has ended');
    }
    const targetDate = row.local_date as string;
    if (!isHabitCatchUpAvailable(targetDate, now)) {
      throw new ValidationNextdoError('habit.checkin-date', 'Only today and yesterday can be checked in');
    }
    const cycleDay = habitCycleDay(habit.startedAt, habit.cycleDays, targetDate);
    if (cycleDay === null) {
      throw new ValidationNextdoError('habit.checkin-outside-cycle', 'The date is outside the current habit cycle');
    }
    const start = parseIso(habit.startedAt);
    const target = new Date(start.getFullYear(), start.getMonth(), start.getDate() + cycleDay - 1, 12);
    const windowDays = habit.windowDays;
    if (windowDays !== undefined && !windowDays.includes(target.getDay())) {
      throw new ValidationNextdoError('habit.checkin-unscheduled', 'The habit is not scheduled on this date');
    }
    habitId = habit.id;
    habitEstMinutes = habit.estMinutes;
    lastCycleDayKey = localDateKey(
      new Date(start.getFullYear(), start.getMonth(), start.getDate() + habit.cycleDays - 1, 12),
    );

    // Yesterday's catch-up ignores today's time window; override never bypasses date or schedule.
    if (targetDate === localDateKey(now)) {
      assertHabitCheckInWindow(
        now,
        {
          windowStart: habit.windowStart,
          windowEnd: habit.windowEnd,
          windowDays,
        },
        { overrideWindow: args.overrideWindow },
      );
    }
  }
  const estMinutes = actionKind === 'habit' ? habitEstMinutes : row.est_minutes;

  // Step 2.
  await db
    .updateTable(table)
    .set({
      status: 'done',
      snoozed_until: null,
      consecutive_skips: 0,
      updated_at: nowIso,
    })
    .where('id', '=', actionId)
    .execute();
  // Step 3.
  await db
    .insertInto('completion_records')
    .values({
      id: ulid(now),
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null,
      action_kind: actionKind,
      action_id: actionId,
      completed_at: nowIso,
      est_minutes: estMinutes,
    })
    .execute();
  // Step 4.
  await db
    .updateTable('reminders')
    .set({ state: 'cancelled', updated_at: nowIso })
    .where('action_id', '=', actionId)
    .where('state', '=', 'scheduled')
    .execute();
  // Step 5 (habit only — the day row was already set to done in step 2).
  if (
    actionKind === 'habit' &&
    habitId !== null &&
    lastCycleDayKey !== null &&
    row.local_date === lastCycleDayKey
  ) {
    await db
      .updateTable('habits')
      .set({ status: 'completed', updated_at: nowIso })
      .where('id', '=', habitId)
      .execute();
  }
}

/**
 * "The Restore Transaction" (domain-model.md, issue 27) — the mirror of the
 * complete transaction, run from the 「已完成行动」 window's per-row 恢复:
 *
 * 1. assertTransition(done → open) — the only legal way in;
 * 2. status = "open", clear snoozedUntil, reset consecutiveSkips = 0;
 * 3. SOFT-delete (`deleted_at`) the action's CompletionRecords — they
 *    asserted a completion that no longer holds, so they must stop feeding
 *    the review snapshots, while the rows themselves survive;
 * 4. reminders are deliberately NOT resurrected: the complete transaction
 *    cancelled them and `cancelled` is terminal (REMINDER_TRANSITIONS). A
 *    re-snooze mints a fresh one;
 * 5. habit only: the inverse of the complete transaction's step 5 — a 打卡
 *    taken back out of a `completed` habit puts the habit back `active`
 *    (the cycle is no longer finished).
 *
 * FocusSessions are never read or written here — the focus history the user
 * actually performed outlives the restore, which is exactly why the two
 * events are separate (issue 27).
 */
export async function reopenAction(
  db: NextdoDb,
  args: { actionKind: ActionKind; actionId: string; now: Date },
): Promise<void> {
  const { actionKind, actionId, now } = args;
  const nowIso = toIso(now);
  const table = ACTION_TABLES[actionKind];
  const row = await loadActionRow(db, actionKind, actionId);

  assertTransition(ACTION_TRANSITIONS, row.status as ActionStatus, 'open', now);

  // Habit mirror of completeAction's step 5: a打卡 taken back out of a
  // finished challenge means the challenge is not finished. Read BEFORE the
  // transaction so the habit row update joins the same commit.
  const habitId = actionKind === 'habit' ? (row.habit_id as string | null) : null;
  let reopenHabit = false;
  if (habitId !== null) {
    const habit = await db
      .selectFrom('habits')
      .select(['id', 'status'])
      .where('id', '=', habitId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    reopenHabit = habit !== undefined && habit.status === 'completed';
  }

  await db.transaction().execute(async (tx) => {
    await tx
      .updateTable(table)
      .set({
        status: 'open',
        snoozed_until: null,
        consecutive_skips: 0,
        updated_at: nowIso,
      })
      .where('id', '=', actionId)
      .execute();
    // Step 5' — habit only, the exact inverse of the complete transaction's
    // last step: a 打卡 of a `completed` habit puts it back `active`
    // (HABIT_TRANSITIONS `completed → active`).
    if (habitId !== null && reopenHabit) {
      await tx
        .updateTable('habits')
        .set({ status: 'active', updated_at: nowIso })
        .where('id', '=', habitId)
        .execute();
    }
    await tx
      .updateTable('completion_records')
      .set({ deleted_at: nowIso, updated_at: nowIso })
      .where('action_id', '=', actionId)
      .where('deleted_at', 'is', null)
      .execute();
  });
}

/**
 * The open-status guard shared by snooze and skip (issue #99 review).
 * Both are only meaningful on an action the user can still act on — and a
 * notification action can arrive arbitrarily late: the user may have
 * completed (or deleted) the action elsewhere after the reminder was
 * delivered. Writing snooze/skip state to a `done` row would resurrect a
 * delivered reminder or inflate the skip streak of a completed action.
 * The check runs INSIDE the write transaction (on the row the write uses),
 * so a concurrent completion cannot slip between check and update.
 */
function assertActionOpen(
  actionKind: ActionKind,
  row: { status: string | null },
): void {
  if (row.status !== 'open') {
    throw new ValidationNextdoError(
      'action.not-open',
      `Cannot act on a ${actionKind} action whose status is ${row.status ?? 'unknown'}`,
    );
  }
}

/** "换一个": consecutiveSkips += 1, lastSkippedAt = now (no reminder is ever
 *  created from skips — domain-model.md Reminder rules). */
export async function skipAction(
  db: NextdoDb,
  args: { actionKind: ActionKind; actionId: string; now: Date },
): Promise<void> {
  const { actionKind, actionId, now } = args;
  const nowIso = toIso(now);
  const table = ACTION_TABLES[actionKind];
  await db.transaction().execute(async (tx) => {
    const row = await loadActionRow(tx, actionKind, actionId);
    assertActionOpen(actionKind, row);
    await tx
      .updateTable(table)
      .set({
        consecutive_skips: (row.consecutive_skips ?? 0) + 1,
        last_skipped_at: nowIso,
        updated_at: nowIso,
      })
      .where('id', '=', actionId)
      .execute();
  });
}

type SnoozeTarget = {
  actionKind: ActionKind;
  actionId: string;
  now: Date;
};

type SnoozeInput = SnoozeTarget & {
  snoozedUntil: Date;
  /** Present when editing an existing snooze from Now. */
  expectedUntil?: string;
};

// An open picker can outlive a restore or reschedule on another device.
function checkSnoozeTarget(current: string | null, expected: string | undefined): void {
  if (expected !== undefined && current !== expected) {
    throw new ValidationNextdoError('action.snooze-changed', 'Snooze time has changed');
  }
}

/** Lift only the selected snooze. Preserve the action and unrelated reminders. */
export async function cancelSnooze(
  db: NextdoDb,
  args: SnoozeTarget & { expectedUntil: string },
): Promise<void> {
  const { actionKind, actionId, expectedUntil, now } = args;
  const updated_at = toIso(now);
  await db.transaction().execute(async (tx) => {
    const row = await loadActionRow(tx, actionKind, actionId);
    assertActionOpen(actionKind, row);
    checkSnoozeTarget(row.snoozed_until, expectedUntil);
    await tx
      .updateTable(ACTION_TABLES[actionKind])
      .set({ snoozed_until: null, updated_at })
      .where('id', '=', actionId)
      .execute();
    await tx
      .updateTable('reminders')
      .set({ state: 'cancelled', updated_at })
      .where('action_kind', '=', actionKind)
      .where('action_id', '=', actionId)
      .where('fires_at', '=', expectedUntil)
      .where('state', '=', 'scheduled')
      .where('deleted_at', 'is', null)
      .execute();
  });
}

/**
 * Snooze: sets snoozedUntil + lastSnoozedAt, resets consecutiveSkips,
 * cancels the action's still-scheduled Reminders, and creates the matching
 * new Reminder (domain-model.md: "Snooze is a DB-only state"; reminder row
 * = source of truth for delivery — a re-snooze replaces the previous
 * scheduled reminder so only the new target time ever fires).
 */
export async function snoozeAction(
  db: NextdoDb,
  args: SnoozeInput,
): Promise<void> {
  await db.transaction().execute((tx) => snoozeActionInTransaction(tx, args));
}

export async function snoozeActionInTransaction(
  db: Transaction<Database>,
  args: SnoozeInput,
): Promise<void> {
  const { actionKind, actionId, snoozedUntil, now } = args;
  const nowIso = toIso(now);
  const snoozedUntilIso = toIso(snoozedUntil);
  const table = ACTION_TABLES[actionKind];
  const row = await loadActionRow(db, actionKind, actionId);
  assertActionOpen(actionKind, row);
  checkSnoozeTarget(row.snoozed_until, args.expectedUntil);
  const reminder = snoozeReminderSpec(snoozedUntil);
  await db
    .updateTable(table)
    .set({
      snoozed_until: snoozedUntilIso,
      last_snoozed_at: nowIso,
      consecutive_skips: 0,
      updated_at: nowIso,
    })
    .where('id', '=', actionId)
    .execute();
  // The previous scheduled reminder (if any) is cancelled in the same
  // transaction — otherwise a re-snooze would keep the old target time
  // armed alongside the new one. Same helper the add / update paths use.
  await reconcileReminder(db, actionKind, actionId, [reminder], now);
}

/**
 * Archive an action into Someday/Maybe: soft-delete the action row and
 * create a SomedayMaybeItem carrying its title + note, in one transaction.
 *
 * GTD's "not now, but maybe later" is a different outcome from Trash
 * ("never do this"): the title survives where the weekly review can see it,
 * instead of disappearing into the soft-deleted action row.
 *
 * The action is re-read INSIDE the write transaction. Both guards matter:
 * - the row must still be `open` — an old project page may hold an action
 *   another device already completed (`done`) or deleted; archiving it here
 *   would erase it from the 已完成行动 history;
 * - a second tap on the same row (before the watch refresh removes it) must
 *   be a no-op, not a second Someday entry.
 *
 * An action that still has OPEN dependents is refused. The engine only treats
 * a DONE dependency as satisfied, so a soft-deleted prerequisite would block
 * those dependents forever (`pool.ts` `resolveDependency`).
 *
 * HabitDay is deliberately NOT accepted — it is a generated daily instance
 * of a Habit, so the habit itself would keep generating days while its
 * archived copy sat in Someday/Maybe. The type narrows this at the call
 * site; the runtime guard keeps a JS caller honest.
 */
export async function archiveActionToSomeday(
  db: NextdoDb,
  args: { actionKind: 'next' | 'calendar'; actionId: string; now: Date },
): Promise<SomedayMaybeItem> {
  const { actionKind, actionId, now } = args;
  if (actionKind !== 'next' && actionKind !== 'calendar') {
    throw new ValidationNextdoError(
      'action.archive-kind',
      `Cannot archive a ${String(actionKind)} action to Someday/Maybe`,
    );
  }
  const nowIso = toIso(now);
  const table = ACTION_TABLES[actionKind];
  return db.transaction().execute(async (tx) => {
    const row = await loadActionRow(tx, actionKind, actionId);
    if (row.status !== 'open') {
      throw new ValidationNextdoError(
        'action.archive-not-open',
        `Cannot archive a ${actionKind} action whose status is ${row.status ?? 'unknown'}`,
      );
    }
    const dependent = await tx
      .selectFrom('next_actions')
      .select('id')
      .where('depends_on_id', '=', actionId)
      .where('status', '=', 'open')
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (dependent !== undefined) {
      throw new ValidationNextdoError(
        'action.has-dependents',
        `Action ${actionId} is a prerequisite of open action ${dependent.id}`,
      );
    }
    const item: SomedayMaybeItem = {
      id: ulid(now),
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      title: row.title ?? '',
      note: normalizeNote(row.note) ?? undefined,
    };
    await tx
      .updateTable(table)
      .set({ deleted_at: nowIso, updated_at: nowIso })
      .where('id', '=', actionId)
      .execute();
    await tx
      .updateTable('reminders')
      .set({ state: 'cancelled', updated_at: nowIso })
      .where('action_id', '=', actionId)
      .where('state', '=', 'scheduled')
      .execute();
    await tx
      .insertInto('someday_maybe_items')
      .values({ id: item.id, ...somedayMaybeItemToRow(item) })
      .execute();
    return item;
  });
}

/**
 * Soft delete (Trash = deleted_at set, domain-model.md).
 *
 * The action's scheduled Reminders are cancelled in the SAME transaction
 * (the `completeAction` step-4 pattern) — a trashed action must never
 * notify at its scheduled time (task 09-30 R8: before this fix the
 * notification kept firing for deleted actions).
 */
export async function trashAction(
  db: NextdoDb,
  args: { actionKind: ActionKind; actionId: string; now: Date },
): Promise<void> {
  const { actionKind, actionId, now } = args;
  const nowIso = toIso(now);
  const table = ACTION_TABLES[actionKind];
  await loadActionRow(db, actionKind, actionId);
  await db.transaction().execute(async (tx) => {
    await tx
      .updateTable(table)
      .set({ deleted_at: nowIso, updated_at: nowIso })
      .where('id', '=', actionId)
      .execute();
    await tx
      .updateTable('reminders')
      .set({ state: 'cancelled', updated_at: nowIso })
      .where('action_id', '=', actionId)
      .where('state', '=', 'scheduled')
      .execute();
  });
}
