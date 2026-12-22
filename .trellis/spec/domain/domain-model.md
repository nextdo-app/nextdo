# Domain Model

> Entities and lifecycle of the GTD system (Proposal §5). The engine consumes these
> types; the DB layer persists them. Types live in `packages/core/src/domain`.

---

## The Clarify Decision Table (Proposal §5.2 — complete, no implicit branches)

Every `InboxItem` is resolved to an outcome in this table, or by one of the two
direct outcomes below (issue #106). The default UI opens a quick NextAction form:
confirm the action title, choose an estimate, and save once. This submits explicit
regular-action answers (`actionable`, `myResponsibility`: true; `inProject`,
`twoMinutes`, `fixedTime`: false) to the same classifier. `帮我逐步澄清` opens the
questions for other outcomes or uncertain captures. The resolution is **one DB transaction**
that deletes the `InboxItem` and creates the target row(s). The target row carries
`sourceInboxId` (= the deleted item's id) for traceability.

Direct outcomes (no Clarify walk, no target row):

- **Already done** — insert `CompletionRecord(action_kind="do_now", action_id =
  InboxItem.id, estMinutes = null)` and soft-delete the item in one transaction.
  No action entity is created; review surfaces resolve the title from the
  soft-deleted inbox row.
- **Not needed** — the same soft delete as the table's Trash branch; the item stays
  restorable from the Trash screen.

```text
InboxItem
├─ 1. 可以行动吗？(Is it actionable?)
│   ├─ NO
│   │   ├─ 有参考价值            → ReferenceItem        (title, url?, note)
│   │   ├─ 以后可能做            → SomedayMaybeItem     (title, note?)
│   │   └─ 否                    → Trash (InboxItem soft-deleted, no target row)
│   └─ YES
│       ├─ 2. 这件事属于某个项目吗？(Is it part of a project?)   ← issue #44
│       │   ├─ 不属于项目 (No) → 3. the regular 3–5 chain below
│       │   └─ 属于某个项目 (Yes) ↓
│       ├─ 2b. 新建项目，还是加到已有项目？(New project, or an existing one?)
│       │   ├─ 新建项目 (New project) → Project + its first NextAction, created
│       │   │       ATOMICALLY in the same transaction. If the user aborts
│       │   │       before both are confirmed, neither row exists
│       │   │       (all-or-nothing; the InboxItem survives).
│       │   └─ 添加到已有项目 (Existing) ↓
│       ├─ 2c. 加到哪个项目？(Which project?)
│       │   └─ <an existing ACTIVE project> → NextAction attached to it:
│       │           `projectId` = the project's id; `value` defaults to the
│       │           project's value (overridable in the action form).
│       │           Questions 3–5 do NOT apply — a project-attached action is
│       │           always a NextAction in v1 (a CalendarAction has no
│       │           `projectId`; fixed-time and project membership are mutually
│       │           exclusive). The project must exist and be `active`
│       │           (db errors `clarify.project-not-found` /
│       │           `clarify.project-not-active`; validated before the
│       │           transaction — no partial writes).
│       ├─ 3. 约 2 分钟内能完成吗？(Doable in ~2 min?)
│       │   ├─ YES → DO NOW: the UI executes it immediately.
│       │   │   • completed on the spot → CompletionRecord(action_kind="do_now",
│       │   │     action_id = sourceInboxId) and the InboxItem is trashed. No action
│       │   │     entity is ever created.
│       │   │   • not completed on the spot → becomes a `NextAction` and the flow
│       │   │     **ends here** (questions 4–5 do not apply — the user already
│       │   │     declared it theirs and immediately doable). Transaction: delete
│       │   │     the InboxItem, insert the NextAction (`sourceInboxId` set,
│       │   │     `value` default 3 — no project context to inherit from).
│       │   └─ NO ↓
│       ├─ 4. 应该由我完成吗？(My responsibility?)
│       │   ├─ NO → WaitingForItem   (waitingOn, expectedBy?)
│       │   └─ YES ↓
│       └─ 5. 必须在特定日期/时间执行吗？(Fixed date/time?)
│           ├─ YES → CalendarAction (startsAt, plus shared action fields)
│           └─ NO  → NextAction
```

Rules:

- A clarification that creates a `Project` must also create its first `NextAction`
  (Proposal §5.3) — a project without a next action is rejected in the UI before the
  transaction, with `ValidationNextdoError("project.needs-outcome")` if the outcome
  field is empty.
- "Trash" is always soft delete (`deleted_at` set); the Trash screen is a query over
  soft-deleted rows, with restore (clears `deleted_at`). Hard-purge is not implemented yet.
- Re-clarify (triggered by the engine, see Next Action Engine) re-enters this table at
  question 2 for the existing action: the outcome replaces the old action row
  (old row soft-deleted; `sourceInboxId` chain preserved via the new row's
  `replacesActionId`). Because it re-enters at question 2, re-clarify also asks
  questions 2/2b/2c — the user can attach to a project, create a new one, or say
  「不属于项目」 (detach: the replacement action's `projectId` is null).
- **Answer payload** (`ClarifyAnswers`, core): `inProject: boolean` + (when true)
  `projectChoice: 'new' | 'existing'`; `'existing'` requires a non-empty `projectId`
  (`clarify.project-required`) and `'new'` requires a non-empty `projectOutcome`
  (`project.needs-outcome`). An in-project answer without `projectChoice` is
  `clarify.incomplete` — there is no implicit branch. `inProject: false` ignores a
  stray `projectId` and walks 3–5.
- Capture handoff: `记录` saves to the inbox; `记录并澄清` opens the quick form.
  Opening an inbox item or starting a batch pass uses the same entry. Leaving
  before saving keeps the InboxItem pending. Batch completion offers the next
  pending item; an individual completion offers "capture another" / "done".

## Core Entities

Common to every entity: `id` (ULID, minted at creation in
`packages/core/src/lib/ids.ts`), `created_at`, `updated_at` (ISO-8601 UTC),
`deleted_at` (soft delete, see Trash above). Domain types map snake_case DB columns to
camelCase TS fields; the mapping table is the single one in
`packages/db/src/schema.ts`.

### InboxItem
Raw capture (Proposal §5.1). Required: `title` (free text), `capturedAt`. No contexts,
no estimates — captures stay friction-free. Items remain pending until explicitly
resolved; capture and clarification are separate actions (see "Capture handoff"
above).

### Project
A multi-step outcome (Proposal §5.3).
- `title`, `outcome` (what "done" means; required, see Clarify rules),
- `value: 1..5` (goal importance — used by the engine's `project-importance` signal),
- `status: "active" | "on-hold" | "done" | "dropped"`.
- The project detail screen supports the quick `active ↔ on-hold` switch
  (归档 / 恢复 — task 09-28 project-action-edit-trash); `done` / `dropped`
  remain terminal and are decided by the weekly review only.
- **Coverage is always derived, never stored:** `projectActionCoverage()` (in
  `packages/db`) returns the active projects lacking an open action. The weekly review
  screen and the engine both query it; nothing "bumps" a stored counter.

### NextAction
A single concrete step (Proposal §5.3: "运行 baseline A", never "完成论文实验").
- `title`, `projectId?` (at most one project),
- `contextIds: string[]` (where it can be done),
- `estMinutes: number` (user estimate; feeds the engine's hard filter and `time-fit`),
- `value: 1..5` (set in Clarify; defaults to the parent project's value when created
  from one or attached to one via question 2b — overridable in the form),
- `category?: "work" | "health" | "life" | "other"` (the health signal reads
  `category === "health"`),
- `dueDate?` (ISO date, soft) / `deadline?` (ISO **datetime** — the exact moment;
  drives `deadline-urgency`, computed in exact hours),
- `dependsOnId?: string` (v1: at most one, direct dependency — the id of another
  action; the hard filter excludes the dependent until it is done),
- `windowStart?`, `windowEnd?` ("HH:mm", **device-local timezone**) plus
  `windowDays?: number[]` (0=Sunday … 6=Saturday, device-local weekday; undefined =
  every day) — for actions only doable in a daily window, e.g. "工作日 09:00–17:00
  联系客服" = `windowDays: [1,2,3,4,5]`, `windowStart "09:00"`, `windowEnd "17:00"`,
- `snoozedUntil?` (ISO datetime; set by snooze, cleared on cancellation, completion or reopen),
  `lastSnoozedAt?` (set by the snooze transaction; feeds the engine's `waiting-time`),
- `consecutiveSkips: number`, `lastSkippedAt?` (semantics in Next Action Engine),
- `status: "open" | "done"` (**`done → open` is legal** — the user-initiated restore of
  a mis-completed action, issue 27; it is NOT a general un-complete and it never deletes
  history),
- `sourceInboxId?`, `replacesActionId?` (Clarify/re-clarify traceability),
- `note?` (free text — the user's own note on the action; trimmed-empty is stored
  as NULL, never `''` (`normalizeNote`, `packages/db/src/schema.ts`); shown on the
  Now card and editable in the action form, and carried as the calendar event's
  description when the reminder is delivered through the system calendar; it
  never feeds the engine).
  **The stored value is the user's raw Markdown** (task 10-22): rendering happens
  at the display layer (`MarkdownNote`), never in the DB, and the column keeps the
  original text so a round-trip through the editor is lossless. The calendar
  description is a PLAIN-TEXT field in another app — every writer (`reminder-plan`,
  `reconcile`) passes the note through `markdownToPlainText` before it reaches
  `notes`, and the event signature is computed from that stripped text, so a
  marker-only edit never churns the calendar event.
- **Invariant:** one sitting, no sub-list. Enforced softly by Clarify questions 2–2c
  (an item either joins a project as one action or becomes a new project); the
  engine never splits actions itself.

### WaitingForItem
Delegated or blocked on someone/something else (Proposal §5.2).
- `title`, `waitingOn` (who/what), `expectedBy?`, `followUpAt?` (both editable
  on the Waiting screen — issue #94).
- `expectedBy` is a date field (stored at that day's end): once its
  device-local day is today or past, the item appears in the **Daily /
  Weekly Review** waiting list.
- `followUpAt` is a moment: the item appears once that exact instant has
  passed (a date-only pick is stored at that day's end, so it becomes due
  then). A later time today is not yet due — the Waiting screen shows it as
  跟进, not 待跟进.
- Either way the item never enters the engine pool.

### CalendarAction
Time-bound action (Proposal §5.2). `title`, `startsAt` (ISO datetime) + the shared
action fields (contextIds, estMinutes, value, category, deadline / note optional). Carries
the same execution columns as NextAction (`snoozedUntil`, `lastSnoozedAt`,
`consecutiveSkips`, `lastSkippedAt`) — **snooze/skip transactions target all three
action kinds**. A
`CalendarAction` is a hard schedule entry: the engine preempts it when it is near
(see Next Action Engine). An action is never both `NextAction` and `CalendarAction`.

- **Editing (issue #95, 2026-11-20):** the Now action menu's 「编辑行动」 opens
  `CalendarEditModal` (`apps/mobile/components/calendar-edit-modal.tsx`); it edits
  title, `startsAt`, `estMinutes`, `deadline` and `note` — the fields the issue
  lists. `updateCalendarAction` is the edit-form update: inside the write
  transaction it re-reads the CURRENT row and takes only those form-owned fields
  from the incoming row. Status, value, category, context ids, snooze state,
  skip streak and source ids come from the live row, so a form opened before
  another device completed or trashed the action cannot resurrect it. A
  trashed row raises `calendarAction.not-found`; a completed row keeps
  `status = done`. Untouched date fields are omitted from the patch (dirty
  tracking): a title-only edit keeps the stored ISO, seconds included. A
  date-only `deadline` (the 23:59 sentinel) refills as a plain day, and a
  day-only picker change writes the new day's sentinel.
- The DB layer re-arms the auto reminder when `startsAt` changes — see
  "Reminder" below for the exact rule and the snooze guard.

### SomedayMaybeItem
`title`, `note?`. The weekly review asks **keep**, **trash**, or **promotion**
into a NextAction / Project (issue #91). `SomedayDecision.promotion?` carries
the created row's fields: an action may omit it (title defaults to the
Someday title, estimate 10, value 3); a project REQUIRES a non-empty outcome,
takes an optional first action, and defaults its title/value the same way.
`submitReview` creates the target row(s) and soft-deletes the Someday item in
the SAME transaction as the review record — a failure writes nothing, and the
record's `somedayDecisions` entry (`to: 'action' | 'project'`) is the
conversion's audit trail. When a project has no first action, the DB layer
records the source note as `promotion.sourceNote` (the project has no note
field), and the review detail shows it — the note stays readable without
restoring the soft-deleted item.

- **Parking an existing action** (2026-11-18): `archiveActionToSomeday` in
  `packages/db/src/queries/actions.ts` runs ONE local transaction that
  soft-deletes a `NextAction` / `CalendarAction`, cancels its `scheduled`
  Reminders, and inserts a `SomedayMaybeItem` carrying the action's title +
  note. The Now action menu's 「转为 Someday/Maybe」 and the project detail
  row's 「搁置」 call it. This is GTD's "not now" (still to be reconsidered),
  deliberately distinct from Trash ("never") — the old row keeps its audit
  trail, the weekly review still sees the title. `HabitDay` is NOT
  archivable (typed out and guarded): it is generated from its Habit, so a
  parked copy would duplicate a row the habit keeps producing.
- The `/someday` screen (Inbox → Someday chip) lists live entries with a
  per-row 删除 (soft delete). Promotion is offered only in the weekly review
  (above); this screen deliberately does not re-implement Clarify.

### ReferenceItem
External material (Proposal §4.3: v1 = links only). `title`, `url?`, `note?`.

### Context
Named execution environments (Proposal §6.1). Seeded defaults: `home`, `office`,
`computer`, `phone`, `outside`; user can add. Seeding implementation:
`seedDefaultContexts(pool)` (`server/app/src/seed.ts`) — the **single
authoritative (server-side) writer**: at process start, BEFORE the HTTP server
accepts `/upload`, it inserts the five defaults (id = `ulid(now)`) only when the
`contexts` table holds **no row at all (live or soft-deleted)**; otherwise a
no-op returning 0 (a user who deletes all five is not re-seeded — user intent is
respected). Idempotent across restarts; non-fatal (a seed failure never blocks
boot). **Why server-side**: client-side seeding was racy — two fresh client DBs
could both see an empty remote, both seed, and upload two sets of defaults that
then sync back to EVERY client as duplicate context tags. The server process is
the single writer, so it cannot race. The client no longer seeds
(`apps/mobile/app/_layout.tsx` only subscribes to the stream);
`seedDefaultContexts(db, now)` in `packages/db/src/queries/contexts.ts` is
retained for local/offline seeding and the db query tests. Seed rows are ordinary
user data — they ride the existing sync stream to clients (no schema change).
The user's current environments are a
UI-layer declaration (mobile: **manual selection** — location-assisted context is
post-MVP; desktop: `computer` + user selection) and are passed to the engine as
`EngineContext.contextIds` — not stored per action beyond the action's own
`contextIds`.

- **两分钟行动与即时专注（Issue #51）**：
  在澄清（或重新明晰）向导中，当行动符合 2 分钟定律且用户在 Q3b 选择「现在就做完」时，系统物化生成一条合法的 `NextAction`（`estMinutes: 2`, `value: 3`, `status: 'open'`），并立即跳转唤起 2 分钟倒计时专注流程（`preset=2&autoStart=1`）。专注结束后走解耦追问确认：确认完成则写入 `status = 'done'` 与 `CompletionRecord`，自然进入「已完成行动」窗口（支持查看与恢复）；选择先不完成或退出则保持 `status = 'open'`，安全留存在「现在」执行池（待完成列表）中，杜绝任何状态丢失。

### Habit (+ HabitDay)
A rule generating a recurring action (Proposal §7).
- `Habit`: `title`, `actionTitle` (e.g. "阅读 30 min"), `estMinutes`, `value: 1..5`,
  `category?`, `windowStart` / `windowEnd` ("HH:mm", device-local),
  `windowDays?: number[]` (same semantics as NextAction),
  `cycleDays: number` (default 21 — a **challenge cycle**, UI copy must not claim
  "21 days guarantees a habit"), `startedAt`,
  `status: "active" | "completed" | "broken"`.
  - `startedAt` is the challenge's **first day**, chosen by the user (task
    10-11-habit-start-date-picker). The app writes it at the picked day's local
    midnight, so `habitCycleDay` advances by whole calendar days; the stored
    type is unchanged (ISO string) and pre-existing rows keep their meaning.
  - A start date is legal only from **today onwards** — there is no upper
    bound, enforced by `checkHabitStartDate`
    (`packages/core/src/domain/habit-start.ts`). Later than today is fine:
    `seedHabitDays` lays the whole cycle down up front and the pool query
    only ever reads a day whose `localDate` is today, so the days before the
    start date stay inert. Earlier than today is rejected because there is
    no daily backfill job — a habit created after its own cycle began would
    carry days the user can never complete.
  - Status transitions: `active → completed` (last day of the cycle done);
    `active → broken` (a day in the cycle missed — detected at the start of the next
    local day: a current-cycle HabitDay with `localDate < today` not done);
    `broken → active` (user restarts the challenge — new cycle from today);
    `completed → active` (**issue 27** — restoring one of its 打卡 from the
    「已完成行动」 window; a day of the cycle is open again, so the challenge is
    not finished).
- `HabitDay`: one row per habit per **local calendar day** — the generated action
  instance.
  - **Deterministic id: `hd-<habitId>-<YYYYMMDD>`** (device-local date).
  - Unique constraint on `(habitId, localDate)`.
  - Generation is `INSERT OR IGNORE` — idempotent, so offline multi-device generation
    never creates duplicates (Proposal §10).
  - **Seeding lays down the habit's WHOLE cycle** (`seedHabitDays` in
    `packages/db/src/queries/habits.ts`) — every day from `startedAt` through
    `startedAt + cycleDays − 1` — rather than stopping at today. There is no
    daily backfill job, so a day not written at creation time would never
    appear; pre-seeding is what lets a challenge be booked to start in the
    future. The pool query filters on `local_date = today`, so the days before
    the start date never leak into a recommendation. A cycle that is
    **entirely in the past** ⇒ seed nothing (those rows would only ever read
    as missed); the weekday mask still skips individual days either way.
  - `startHabit` returns TODAY's seeded day, which is **null** whenever the
    challenge is not live yet (booked ahead, or a weekday mask excludes
    today). That null is an ordinary outcome, **not** a failure — callers
    must not surface it as an error.
  - "Day" and the window are evaluated in the **device's local calendar timezone** at
    generation time; no server timezone is involved.
  - Persisted `status: "open" | "done"`. **`missed` is derived** (a past localDate
    whose row is not done) — computed at query time, never written.
    **`done → open` is legal** — the issue-27 restore, the exact mirror of the
    action rule, because a 打卡 is a pool row with its own 完成 button and
    "完成即可逆" must hold for it too.
  - HabitDay rows also carry the execution columns (`snoozedUntil`,
    `lastSnoozedAt`, `consecutiveSkips`, `lastSkippedAt`) — see CalendarAction.
  - A `HabitDay` maps to the engine's `HabitCandidate` (see engine types) with
    `cycleDay` = days since `habit.startedAt` + 1.

#### Habit history and check-in boundary (2026-11-07)

1. **Scope / trigger:** Every habit completion caller, including stale screens,
   must enforce the same date, cycle, and schedule rules. A hidden UI button is
   not validation. Global history also includes non-deleted ended habits read-only;
   Now and project execution lists remain active-only.
2. **Signatures:** `completeAction(db, { actionKind: 'habit', actionId, now,
   overrideWindow? })` owns validation and writes. App derivation is
   `habitHistory(habit, days, now)` in `apps/mobile/lib/habit-history.ts`;
   `useHabits(now, { includeEnded: true })` opts into ended history without
   changing existing default consumers.
3. **Contracts:** Only today or yesterday's persisted open day may complete,
   and it must belong to the active, live habit's current cycle and weekday mask.
   Yesterday ignores today's time window. `overrideWindow` bypasses only today's
   time window, never date/cycle/schedule validity. Cycle math uses local calendar
   stepping, including the final-day completion check. History cells use stored
   `YYYYMMDD` dates and distinguish `done`, `today`, `catchup`, `missed`, `future`,
   `unscheduled`, and `unrecorded`. Missing rows are not fabricated check-ins.
   Retained completions outside the current cycle remain visible separately and
   do not contribute to its completion count.
4. **Validation / errors:** Missing/deleted parent → `habit.not-found`;
   ended parent → `habit.not-active`; old/future date → `habit.checkin-date`;
   date outside current cycle → `habit.checkin-outside-cycle`; excluded weekday
   → `habit.checkin-unscheduled`; today's rejected time →
   `habit.checkin-outside-window`. All rejected attempts leave day, completion
   records, and reminders unchanged. Only the last code opens window confirmation;
   storage failures display their actual error. The completion hook's optional
   per-attempt callback prevents stale React error state from choosing the modal.
   Supply that callback only when the caller can actually show confirmation;
   otherwise retain the typed inline error. Focus completion navigates back only
   after a `true` result. Both the Now habit strip and generic execution list
   refresh habit progress after a successful habit completion.
5. **Good / base / bad:** Today within its window succeeds. Yesterday catch-up
   succeeds without today's window check. An old pre-seeded row after moving
   the habit start into the future is rejected, even with a window override.
   An excluded weekday displays "未安排", not a missed obligation.
6. **Tests required:** Real-DB assertions cover rejection without side effects,
   accepted yesterday, weekday/cycle changes, and DST final-day boundaries.
   Pure derivation tests cover mixed states and retained completion dates.
   Screen tests cover ended history and storage-error versus window-confirmation.
   Browser checks must inspect dated cells and check-in/catch-up results.
7. **Wrong / correct:** Wrong: infer a window error from `false` plus the presence
   of window fields. Correct: branch on the actual attempt's typed error.
   Wrong: derive final day as `start + days * 86400000`. Correct: advance the local
   calendar date and use its key.

The existing final-calendar-day completion policy is retained. Newer carry-over
comments describing 21 successful completions conflict with that policy, and
`carryOverMissedHabitDays` is not wired into application execution. Do not silently
enable carry-over or rewrite existing completed habits while editing history.

### Reminder (Proposal §8 — MVP-required)
- `Reminder`: `id`, `actionKind: "next" | "habit" | "calendar"`, `actionId`,
  `firesAt` (ISO datetime), `intensity: "normal" | "important" | "alarm"`,
  `state: "scheduled" | "fired" | "cancelled"`.
- **Creation rules (v1, in `packages/core` so they are testable):**
  | Trigger | firesAt | intensity |
  |---------|---------|-----------|
  | Snooze (any) | = the snooze target time | `normal` |
  | CalendarAction with `startsAt` within 60 min | `startsAt − 15 min` | `important` |
  | Habit window closing | `windowEnd − 30 min` (if before window end) | `normal` |
  | Deadline reminder (task 10-17, multi-select since 10-26 — the action form's 「提醒时间」) | = each moment the user picked; past moments create nothing | `normal` |
  | Repeated skips / "do nothing" nagging | **never** — forbidden by Proposal §6.4 | — |

- **CalendarAction re-arm on edit (issue #95):** the 60-minute rule in the table
  runs at creation AND when `updateCalendarAction` sees `startsAt` actually
  change. The edit cancels the action's `scheduled` `important` reminders and
  inserts one for the NEW start when it is still within 60 minutes; a new start
  farther out only cancels. When the start changes and the title does NOT, a
  future `snoozedUntil` owns the reminder: the edit leaves the `normal` snooze
  row at the user's chosen moment (same id) and arms nothing. A non-`open`
  action is never (re-)armed: completion already cancelled its reminders, and
  a stale form must not resurrect them.
- **Title change re-arms future reminders (issue #95):** the native delivery
  layer keys pending notifications by reminder id and does not reschedule an
  id that is already pending, so the old title in `content.body` would stick.
  When an edit changes `title`, `updateCalendarAction` replaces every future
  `scheduled` reminder of the action with a fresh row (new id, same `firesAt`
  and intensity — the snooze moment included) in the same transaction. Past
  rows are left untouched: a replacement past row would never be scheduled,
  silently swallowing a notification that is about to fire.
- **The deadline reminder (task 10-17, multi-select since task 10-26)** is the
  one creator driven by a FORM rather than a transaction rule: the action forms
  carry an optional 「提醒时间」 (`apps/mobile/hooks/use-action-reminder.ts` +
  `apps/mobile/lib/datetime-field.ts`), pre-filled from the deadline — the same
  moment when it has a time, that day at 10:00
  (`DEFAULT_DATE_ONLY_REMINDER_HHMM`) when it is date-only, nothing when that
  prefilled moment already passed — and the save reconciles the rows in the SAME
  transaction as the action write (`reconcileReminder` in
  `packages/db/src/queries/actions.ts`).
  `addNextAction` / `updateNextAction` take an optional `reminderAt` **list** for
  this; a caller that passes nothing (a rename, a re-clarify) leaves the rows
  alone, so a snooze reminder survives edits that have nothing to do with it.
- **An action may hold several pending reminders** (task 10-26): the form field
  is multi-select, one chip per picked moment, and `deadlineReminderSpecs`
  (core) turns the picks into specs — chronological, deduplicated at minute
  granularity, past moments dropped by the same rule the single value used.
  `reconcileReminder` therefore matches the action's scheduled rows to the
  wanted moment set instead of cancelling everything: a moment that is still
  wanted KEEPS its row id, because that id is the join key for the app's
  pending notifications and for the system-calendar mappings — re-creating it
  would cancel and re-create every notification on an unrelated edit. Only
  dropped moments are cancelled (`state='cancelled'`) and only new moments are
  inserted. Snooze stays single-point: `snoozeAction` reconciles to the one
  snooze target, so a snooze REPLACES the multi-select set (the user asked to be
  reminded at that moment instead).
- **Project reminders do not exist** — `actionKind` is
  `next | habit | calendar`, and adding `project` is deliberately deferred: an
  unknown kind written into the synced `reminders` table is read by OLDER
  clients as an orphan (no join match) and their delivery layer cancels its
  local notification.
- **Deadline shape (task 10-17)**: `deadline` is always an exact ISO moment. A
  date-only pick is stored as that day's local 23:59:59 (the
  `DATE_ONLY_DEADLINE_HHMM` sentinel in `packages/core/domain/deadline.ts`) —
  which is what every pre-existing row already carried, so there is **no
  migration**. The sentinel is what the chip reads back as 「今天截止 / 还剩 N
  天」; a deadline with a real time spells the time out (「今天 18:00 截止」).
- **Notification actions** (Proposal §8: 完成 / 推迟 / 跳过 in the notification itself).
  A notification deep-links into the app and applies the **same transaction** as the
  in-app equivalent:
  - 完成 → the complete transaction (below);
  - 推迟 → the snooze transaction (creates the next `Reminder`);
  - 跳过 → the skip transaction (`consecutiveSkips += 1`).
  - Idempotency: the reminder row flips to `fired` in the same transaction; a second
    tap on the same notification is a no-op.
- Delivery is best-effort local notification (expo-notifications, scheduled at creation
  and re-armed on foreground). The `Reminder` row is the source of truth; a missed
  delivery surfaces as "due" on the Now screen.
- Snooze is a **DB-only** state. The transaction sets `snoozedUntil` and
  reconciles a single reminder. The sheet offers 10 minutes or a custom local
  time. The Now list derives from the engine's `snoozed` exclusions.
- `cancelSnooze` clears `snoozedUntil` and cancels only the scheduled reminder
  matching that action, kind and instant, in one transaction. It preserves
  `lastSnoozedAt` and does not create a completion. Both restore and reschedule
  from the list check the live open row against the displayed snooze time so
  a stale selection cannot overwrite a synced change.
- **Snooze presets (Proposal §8)** — core helpers (the sheet uses only `10m` plus custom time), resolved against
  `now` (device-local):
  | preset | target |
  |--------|--------|
  | `10m` / `30m` / `1h` | `now + 10 / 30 / 60 min` |
  | `tonight` | 21:00 device-local today; if `now ≥ 21:00`, 21:00 next day |
  | `tomorrow` | 09:00 device-local next day |
- **Platform capability matrix** — the snooze/skip/complete transactions are
  identical on every platform; only delivery differs (v1 implementation,
  task 09-30-reminder-notification-delivery):
  | Platform | Delivery | In-notification actions |
  |----------|----------|-------------------------|
  | Mobile (iOS/Android) | expo-notifications (local, OS-persisted — survives force-kill; the reminder row ID is the OS notification `identifier`, reconciled on launch/foreground/row change) | none in v1: tap deep-links to the Now tab (完成 / 推迟 / 跳过 from the notification is post-MVP) |
  | Desktop (Tauri) | app channel: tauri-plugin-notification 2.4.0 — the **plugin** has no native future scheduling on any desktop OS (verified in the plugin source), so a 30s in-app tick fires due rows while the app runs. Calendar channel (macOS only, task 10-23): EventKit writes one event per scheduled row, so it fires with the app closed — see below | none: click only focuses the app (the plugin has no desktop click callback) |
  | Web (browser / PWA) | app channel: the Notification API (service worker `showNotification`, falling back to the page constructor) fired by the same 30s in-session tick — **foreground only**; closing the page stops delivery (no Web Push subscription/sender in v1). Permission is granted from Settings「开启浏览器通知」(browsers require that user gesture); a rejected send is surfaced in the Settings block and retried by the next tick while inside the grace window (issue #92) | none: a notification click focuses the Nextdo window |
  Two distinct facts, easy to conflate: the notification PLUGIN cannot
  schedule on desktop (that is a plugin limitation, unchanged), while the
  DESKTOP BUILD can still deliver on time — on macOS through the calendar
  channel. Windows/Linux shells have no calendar bridge, so their only
  channel is the in-app tick and nothing fires while the app is closed.
  Every device delivers its own scheduled rows (no cross-device arbitration —
  one reminder may fire on each online device). Missed delivery on any
  platform: the `Reminder` row stays the source of truth and the item
  surfaces as "due" on the Now screen. The delivery layer never writes
  `state = "fired"` (the OS fires while the app is terminated); rows stay
  `scheduled` until a business transaction cancels them.
- **Web delivery (issue #92)** is in-session and page-scoped: `computeReconcile`
  runs in `web` mode with the same trailing 5-minute grace window as tauri, and
  the web adapter's session fired-id set is the dedupe source — one reminder
  fires at most once per open page session (a reload recreates the set, the same
  restart behavior tauri has). The in-app master switch is a hard gate; with it
  off nothing fires and, when it comes back on, the poke's reconcile delivers a
  still-due row. The adapter re-reads that gate immediately before the browser
  API call (after the service-worker wait and its timeout fallback), so turning
  the switch off during the wait suppresses the send. An id is claimed before
  that wait and released on failure: a hook remount cannot double-send an
  unfinished reminder, while a failed send stays retryable by the next tick.
  There is no Web Push subscription/sender in v1, so closing the
  page stops delivery — the Settings copy says so. A rejected
  `showNotification` / `Notification` constructor is kept in
  `lib/reminders/delivery-feedback.ts` and rendered in the Settings notification
  block; the next successful send clears it, and the next tick retries while
  the row is still inside the grace window.
- **Reminder delivery channel (task 10-21-reminder-calendar-channel-and-action-notes).**
  `reminderChannel: "app" | "calendar" | "both"` in
  `apps/mobile/lib/notification-settings.ts` (default `"app"`; an unknown stored
  value reads as `"app"`) picks the notifier: the app's own notification, the
  system calendar, or both. It is a per-device SETTING, never a row-level state —
  the `Reminder` row and its transactions are identical on every channel.
  `calendar`/`both` build one OS calendar event per scheduled row
  (`apps/mobile/lib/calendar-sync/reminder-plan.ts`): title = action title,
  start = `firesAt`, end = `firesAt` + `estMinutes` (floor 1 min, default 15),
  description = the action's `note`, alarm offset 0. A `firesAt` already in the
  past creates no event (no back-fill); an orphan row (action gone) is skipped.
  The events are tracked in their own `reminderMappings` map keyed by
  `reminders.id`, so toggling the calendar-action sync switch never deletes them.
  The app channel keeps delivering whenever the calendar cannot: on web, on
  Windows/Linux shells, and whenever the calendar permission is not `granted` —
  `calendarOwnsReminderDelivery()` in the plan module is the one place that
  decides. `calendar`/`both` is therefore never silent.
  The calendar channel is **platform-selected** (`lib/calendar-sync/index.ts`):
  iOS/Android use expo-calendar, the macOS shell uses EventKit through the Tauri
  shell's `calendar_*` commands (task 10-23), and everything else has no
  calendar. The branch is PROBED (`calendar_supported()`), never inferred from
  `Platform.OS`: the Tauri webview reports `web`, exactly like a browser. A
  Windows/Linux shell simply rejects the probe and stays on the app channel.

### FocusSession (Proposal §9)
- `actionId`, `actionKind`, `mode: "preset" | "free"`,
  `plannedMinutes: number | null` (preset is any whole minute in
  `MIN_FOCUS_MINUTES`–`MAX_FOCUS_MINUTES` = 1–180 — issue #59 made the length
  user-choosable; `null` for free timer),
  `startedAt`, `pausedSec`, `endedAt?` (set when the session leaves `active`, in
  **either** terminal state — elapsed = `endedAt − startedAt − pausedSec`),
  `status: "active" | "completed" | "abandoned"`.
- `completed`: user finishes (or the timer ends and user confirms) → row finalized;
  **timer end ≠ task complete** — since issue 27 the action is NOT completed here at
  all; the screen shows a follow-up step and completing the action is a separate,
  explicit tap that runs the complete transaction.
- `abandoned`: user stops early; the row is kept (with `pausedSec` and elapsed) so
  time spent is visible in review. Abandon does not touch the action.
- The live, in-progress session is the only focus-related value in UI state (see
  app/state-management.md); it is persisted as an `active` row from the moment it
  starts, so app kill/restart recovers it.
- **History read side (issue #96)**: `listFocusHistory` / `focusHistoryWatchQuery`
  return every terminal session — `completed` AND `abandoned` — newest first, joined
  to the action's current title (`null` once that action is trashed). `active` rows
  stay out. Duration is derived, never stored (`endedAt − startedAt − pausedSec`);
  the app aggregates by the **device-local start day** and Monday-start week, and
  abandoned time counts because it was actually spent.

### ReviewRecord (Proposal §5.4)
Append-only, a **discriminated union** on `kind`:
`type ReviewRecord = DailyReviewRecord | WeeklyReviewRecord`. Every variant carries
`kind`, `at`, `snapshot`, `answers`:

- `snapshot` — **computed** by the review queries from local data (machine-generated,
  never hand-edited):
  - daily: `{ inboxCount, completedToday: string[], stillOpen: string[],
    projectsMissingActions: string[], waitingFollowUps: string[],
    calendarToday: string[], calendarTomorrow: string[], repeatedSkips: string[] }`
  - weekly: `{ inboxCount, projects: { id, title, hasOpenAction, lastProgressAt }[],
    waitingFollowUps: string[], somedayCount, stalledProjects: string[]
    (no completion on the project's actions for ≥ 14 days), calendarNext7: string[] }`
- `answers` — **the user's** checklist responses:
  - daily: `{ completedActionIds: string[], rescheduled: { actionId, toDate }[],
    skippedNoted: string[], tomorrowMustDo: string[] }`
  - weekly: `{ inboxCleared: boolean, followUpsRaised: string[],
    calendarReasonable: boolean,
    somedayDecisions: { id, to: "project" | "action" | "keep" | "trash" }[],
    /* `project` / `action` are declared but NOT accepted: submitReview rejects
       any value other than `keep` / `trash` (review.invalid-decision). */
    projectDecisions: { id, to: "active" | "on-hold" | "done" | "dropped" }[] }`
- **Validation without dependencies:** core stays dependency-free, so the shapes are
  TS types plus a hand-written pure validator in core (`assertReviewRecord`);
  `packages/db` calls it before every write. No zod (or any runtime dep) in core.
- Review decisions are **applied as real transactions** (e.g. a `projectDecisions`
  entry writes the status change); the record is the audit trail, the entities are
  the state.

#### Review submission and historical display (2026-11-07)

1. **Scope / trigger:** Daily and weekly review submission is one user intent,
   including all decision writes, their completion/reminder effects, and the
   append-only record. The UI must not sequence separately committed mutations.
2. **Signature:** `submitReview(db, { record: ReviewRecord, now: Date }):
   Promise<ReviewRecord>` in `packages/db`. Standalone completion and snooze
   APIs keep their contracts; transaction-scoped bodies are internal composition
   details, not new application entrypoints. Kysely does not support nested
   `transaction()` calls.
3. **Contracts:** Both snapshot variants optionally contain
   `titles?: Record<string, string>` for referenced display labels. New submissions
   capture labels before mutations in the same local transaction. Required fields
   retain their formats; older records need no metadata or rewrite. Details prefer
   saved labels, explicitly distinguish current labels for legacy references,
   and show missing-label fallbacks when resolution is impossible. Do not copy
   whole entities or private notes into the title map.
4. **Validation / errors:** Validate the payload before writes and read current
   live state inside the transaction. Reject conflicting/invalid choices and
   illegal project transitions. Any write failure rolls back entity changes,
   completion records, reminders, and review record together. UI keeps choices
   and exposes retry; duplicate in-flight submits must not create extra records.
   A project status change patches the live row, never overwrites its title or
   outcome from an old screen snapshot.
5. **Good / base / bad:** Good: completion plus tomorrow scheduling commits with
   one full review record. Base: a legacy record without titles still opens with
   honest fallbacks. Bad: final INSERT failure must not leave an earlier completion
   or Someday deletion committed. Done/dropped project states are terminal and
   read-only in review. Tomorrow means local 08:00 eligibility, not a ranking
   guarantee; skipped/follow-up notes remain record-only. `tomorrowMustDo` stores
   IDs only, without the original target timestamp or timezone. Details must label
   the derived next-day time as recalculated in the viewing device's current
   timezone; after a timezone change it is not the original reminder instant.
6. **Tests required:** Inject failure after an earlier write and on final INSERT
   against a real test DB, then assert complete rollback and one successful retry.
   Cover old/new JSON roundtrips and validators, saved labels after rename/delete,
   terminal states, preservation of unrelated live project fields, and navigation
   return without losing valid choices. Browser checks include visible failure and
   retry as well as read-only daily/weekly details.
7. **Wrong / correct:** Wrong: `complete()` → `snooze()` → `addReviewRecord()` in
   a screen, each committing alone. Correct: one `submitReview` local transaction.
   Wrong: show a legacy record's current title as its historical title. Correct:
   retain the distinction and never claim to recover text that was not saved.

### CompletionRecord
`actionKind` + `actionId` (polymorphic: NextAction / HabitDay / CalendarAction /
`"do_now"`), `completedAt`, `estMinutes: number | null` (copied at completion for
estimate-accuracy review; **null for `do_now`** — no estimate ever existed).
Append-only.

## Lifecycle Assertions

Every entity with a lifecycle exposes its statuses as a TS union plus
`assertTransition(entity, to, now)` in `packages/core/src/domain` that throws
`ValidationNextdoError` on illegal jumps (e.g. `done → open`). Transitions with side
effects (complete → CompletionRecord; habit done → cycle advance; re-clarify →
replace) are composed in `packages/db` query functions — assertions check legality;
the DB layer applies, atomically, in one transaction per user intent.

## The Complete Transaction (canonical example)

`completeAction(db, { actionKind, actionId, now })`:
1. `assertTransition(open → done)`;
2. set `status = "done"`, clear `snoozedUntil`, reset `consecutiveSkips = 0`;
3. insert `CompletionRecord`;
4. cancel any `scheduled` Reminder pointing at the action;
5. if the action belonged to a HabitDay: mark the day `done` and, if it was the last
   day of the cycle, set the habit `status = "completed"`.
All five steps in one local transaction (synced in the background — see
app/state-management.md). Project action coverage is **not** updated here; it is
derived on query.

**Completing an action is ALWAYS a separate, explicit user action** (issue 27). A focus
session reaching its end only writes the FocusSession row — `completeFocusSession`
never touches the action (see FocusSession above). The action's own 完成 button is the
only thing that runs the transaction above.

### The Restore Transaction (issue 27)

`reopenAction(db, { actionKind, actionId, now })` — the mirror of the complete
transaction, run from the 「已完成行动」 window:
1. `assertTransition(done → open)`;
2. set `status = "open"`, clear `snoozedUntil`, reset `consecutiveSkips = 0`;
3. **soft-delete** (`deleted_at` set, never a hard delete) the action's
   `CompletionRecord`s — they asserted a completion that no longer holds, so they must
   stop counting toward the review snapshots, while the rows themselves stay;
4. reminders: the complete transaction cancelled them, and `cancelled` is terminal in
   `REMINDER_TRANSITIONS` — they are NOT resurrected. A re-snooze mints a fresh one;
5. habit only: the inverse of the complete transaction's step 5 — a 打卡 taken back
   out of a `completed` habit puts that habit back `active` (its cycle is no longer
   finished).

Every FocusSession of the action is left untouched: the focus history the user actually
performed survives a restore, which is the whole point of separating the two events.

**Reminder-cancel is a property of every action-exit path** (task
09-30-reminder-notification-delivery): any transaction that deletes or
replaces an action must cancel its `scheduled` Reminders in the same
transaction — `completeAction` (step 4), `trashAction` (next/habit/calendar
via `ACTION_TABLES`), `trashCalendarAction`, the re-clarify replace path
(soft-deletes the old action and does not go through `completeAction`, so it
cancels explicitly), and re-snooze (replaces the reminder). The reconcile
loop on each device is the safety net for cross-device races, not the
primary mechanism.

## Invariants

1. Inbox items have no contexts, estimates, or values — raw captures only.
2. An action is never both `NextAction` and `CalendarAction`.
3. `WaitingForItem` never enters the engine pool.
4. Trash = `deleted_at` set; trashing an active project requires the UI to dispose of
   its actions (trash-with-project or keep) — the model exposes `projectActionIds()`.
5. Every `id` is a ULID minted at creation in `packages/core/src/lib/ids.ts`;
   `HabitDay` ids are the deterministic `hd-<habitId>-<YYYYMMDD>` (the one exception,
   required for multi-device idempotency).
