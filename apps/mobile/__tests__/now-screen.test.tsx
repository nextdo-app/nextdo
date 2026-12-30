/**
 * Component tests — the Now tab (PRD D2 hero-first, design §5): the
 * engine-wired execution screen. The engine pool is mocked at the
 * packages/db boundary with real pool shapes; the REAL core `recommend()`
 * runs, so these tests pin the screen's rendering of each pool shape: a
 * recommendation, the empty pool, the all-filtered explainable empty
 * state, and the needsReclarify banner (consecutiveSkips ≥ 3).
 *
 * Rework assertions (design §5): the STATS ROW (可执行 n/总 · 预计耗时
 * Σ est · 认知负荷 三档), the CONTEXT FILTER chips (local UI state —
 * list area only, never the hero recommendation), and the always-expanded
 * eligible list (project chip + read-only context chips + due label).
 */
const poolRef: { current: unknown } = { current: null };
const ctxRef: { current: unknown[] } = { current: [] };
const projectsRef: { current: unknown[] } = { current: [] };
// Issue #98: the edit modal's dependency picker reads every live action.
const nextActionsRef: { current: unknown[] } = { current: [] };
/** Issue #98 review: fail the dependency-candidate read once, so a save from
 *  a failed/loading options read can be shown to omit the dependency key. */
const dependencyRead = { failNext: false };
// Today's habit days (task 10-02 — the strip's data; mutable so the empty
// state and the populated strip are both reachable).
const habitDaysRef: { current: unknown[] } = { current: [] };
const habitListRef: { current: unknown[] } = { current: [] };
// Counts `completeAction` calls and lets a test flip it to a FAILURE, so
// the block's post-write re-read can be pinned both ways (re-read on
// success, NO re-read on failure).
const completeCalls: { count: number; shouldFail: boolean; error: Error | null; args: unknown[] } = {
  count: 0,
  shouldFail: false,
  error: null,
  args: [],
};
const updateCalls: {
  count: number;
  actions: unknown[];
  windowFields: unknown[];
  failNext: Error | null;
} = {
  count: 0,
  actions: [],
  windowFields: [],
  failNext: null,
};
// Issue #95: the calendar edit modal reads the LIVE row (merge, not rebuild)
// and writes through updateCalendarAction.
const calendarRowsRef: { current: unknown[] } = { current: [] };
const calendarUpdateCalls: { count: number; actions: unknown[]; shouldFail: boolean } = {
  count: 0,
  actions: [],
  shouldFail: false,
};
// Counts `skipAction` calls and lets a test fail the write, so "换一个"
// can be pinned both ways (persist once per action, stay put on failure).
const skipCalls: { count: number; shouldFail: boolean; args: unknown[] } = {
  count: 0,
  shouldFail: false,
  args: [],
};
// Counts `trashAction` calls — the hero overflow sheet must hit the action it
// was opened for, never whichever action replaced it in the hero.
const trashCalls: { count: number; args: unknown[] } = { count: 0, args: [] };
// Counts `archiveActionToSomeday` calls — the menu row parks the action the
// sheet was opened for, without trashing it.
const archiveCalls: { count: number; args: unknown[] } = { count: 0, args: [] };
// Records `addInboxItem` — the header's 快速记录 captures without leaving Now.
const captureCalls: { items: Record<string, unknown>[] } = { items: [] };
// Counts the habit READS (`useHabits` re-reads on mount, on focus and on
// `reload()`). The success-path test can assert the rendered counters
// changed, but the FAILURE path renders identically whether or not a
// re-read happens — the source rows did not move — so "the screen looks
// the same" proves nothing. Counting the reads is the only way to observe
// that no re-read was fired (hook-guidelines Rule 8: delete the mechanism
// under test and this test must go red).
const habitReads = { habits: 0, days: 0 };

/**
 * Read counter for the scene list. Needed because the ONLY way to prove the
 * focus re-read fires is to count reads — under `renderRouter` the tab
 * REMOUNTS on a stack navigation, so the mount-time read picks the new rows
 * up and a "the chip disappeared" assertion passes even with `reload()`
 * deleted (verified by mutation). hook-guidelines Rule 8.
 */
const contextReads = { count: 0 };

jest.mock('@nextdo/db', () => {
  const compilable = () => ({
    compile: () => ({ sql: 'SELECT 1', parameters: [] }),
    execute: async () => [],
  });
  // The REAL cycle-day rule: these tests navigate to /habits, which mounts
  // HabitsScreen → useHabits → habitCycleDay. Re-implementing it in the mock
  // would assert a second copy of the rule (same reasoning as
  // habits-screen.test.tsx). testing-guidelines: the factory must provide
  // every @nextdo/db export the mounted tree touches.
  const actual = jest.requireActual('@nextdo/db') as {
    habitCycleDay: (startedAt: string, cycleDays: number, localDate: string) => number | null;
  };
  const powersync = {
    init: async () => undefined,
    connect: () => Promise.resolve(undefined),
    disconnect: async () => undefined,
    close: async () => undefined,
  };
  return {
    habitCycleDay: actual.habitCycleDay,
    createPowerSyncDatabase: () => powersync,
    // R6 startup token check (background, non-blocking): a valid stored
    // token — the screen renders regardless (there is no gate in R6).
    getOwnerToken: async () => 'test-owner-token',
    getStoredBackendConfig: async () => null,
    fetchCredentialsOnce: async () => ({ ok: true, token: 'ps-service-jwt' }),
    setOwnerToken: async () => undefined,
    clearOwnerToken: async () => undefined,
    subscribeToOwnerTokenChange: () => () => undefined,
    createPowerSyncConnector: () => ({
      fetchCredentials: async () => null,
      uploadData: async () => undefined,
    }),
    subscribeAppStream: async () => undefined,
    wrapDb: () => ({}),
    settingsWatchQuery: () => ({
      compile: () => ({ sql: 'SELECT 1', parameters: [] }),
      execute: async () => [],
    }),
    setAppSetting: async () => undefined,
    // The delivery hook's source query (task 09-30 — the root layout
    // mounts useReminderDelivery in every renderRouter test).
    listScheduledReminders: async () => [],
    seedDefaultContexts: async () => 0,
    isReactNativeRuntime: () => false,
    queryEnginePool: async () => poolRef.current,
    poolTriggerWatchQuery: compilable,
    skipAction: async (_db: unknown, args: unknown) => {
      skipCalls.count += 1;
      skipCalls.args.push(args);
      if (skipCalls.shouldFail) throw new Error('skip rejected');
    },
    completeAction: async (_db: unknown, args: unknown) => {
      completeCalls.count += 1;
      completeCalls.args.push(args);
      if (completeCalls.error) throw completeCalls.error;
      if (completeCalls.shouldFail) throw new Error('complete rejected');
    },
    updateNextAction: async (
      _db: unknown,
      action: unknown,
      _reminder: unknown,
      windowFields: unknown,
    ) => {
      updateCalls.count += 1;
      updateCalls.actions.push(action);
      updateCalls.windowFields.push(windowFields);
      if (updateCalls.failNext !== null) {
        const error = updateCalls.failNext;
        updateCalls.failNext = null;
        throw error;
      }
      return action;
    },
    listCalendarActions: async () => calendarRowsRef.current,
    updateCalendarAction: async (_db: unknown, action: unknown) => {
      calendarUpdateCalls.count += 1;
      calendarUpdateCalls.actions.push(action);
      if (calendarUpdateCalls.shouldFail) throw new Error('calendar write failed');
      return action;
    },
    snoozeAction: jest.fn(async () => undefined),
    cancelSnooze: jest.fn(async () => undefined),
    trashAction: async (_db: unknown, args: unknown) => {
      trashCalls.count += 1;
      trashCalls.args.push(args);
    },
    archiveActionToSomeday: async (_db: unknown, args: unknown) => {
      archiveCalls.count += 1;
      archiveCalls.args.push(args);
    },
    addInboxItem: async (_db: unknown, item: Record<string, unknown>) => {
      captureCalls.items.push(item);
      return item;
    },
    listProjects: async () => projectsRef.current,
    listNextActions: async () => {
      if (dependencyRead.failNext) {
        dependencyRead.failNext = false;
        throw new Error('dependency options read failed');
      }
      return nextActionsRef.current;
    },
    listHabits: async () => {
      habitReads.habits += 1;
      return habitListRef.current;
    },
    listHabitDays: async () => {
      habitReads.days += 1;
      return habitDaysRef.current;
    },
    // HabitsScreen mounts on the /habits route these tests navigate to.
    startHabit: async () => ({ habit: null, today: null }),
    trashHabit: async () => undefined,
    getRecentUploadRejections: async () => [],
    subscribeToUploadRejections: () => () => undefined,
    clearUploadRejections: async () => undefined,
  };
});

jest.mock('@powersync/react', () => {
  const React = jest.requireActual('react');
  const powersync = {
    init: async () => undefined,
    connect: () => Promise.resolve(undefined),
    close: async () => undefined,
    // The delivery hook subscribes to local changes (task 09-30) — a
    // no-op subscription in tests (the mocked queries never fire it).
    onChange: () => () => undefined,
    // The cloud-sync status card (issue #22) reads the queue depth and waits
    // for the stream to settle after 「立即同步」 — an empty, connected SDK.
    getUploadQueueStats: async () => ({ count: 0, size: null }),
    waitForStatus: async () => undefined,
    currentStatus: {
      connected: true,
      connecting: false,
      downloading: false,
      uploading: false,
      downloadError: undefined,
      uploadError: undefined,
      lastSyncedAt: undefined,
    },
  };
  const queryResult = {
    data: [] as unknown[],
    isLoading: false,
    isFetching: false,
    error: undefined,
    refresh: async () => undefined,
  };
  return {
    PowerSyncContext: React.createContext(powersync),
    usePowerSync: () => powersync,
    useQuery: () => queryResult,
    // Test hook: a fresh `data` array is a fresh watch-trigger identity, so
    // `useActionPool` re-reads the pool — the same invalidation a sync push
    // causes (used to simulate another device rewriting a row).
    __bumpQueryForTests: () => {
      queryResult.data = [];
    },
    useStatus: () => powersync.currentStatus,
  };
});

// The root layout mounts the delivery engine (task 09-30) — jest runs as
// Platform 'ios', so the real native adapter drives expo-notifications
// (mocked: idle OS state — nothing pending, permission undetermined).
jest.mock('expo-notifications', () => mockExpoNotifications);

import { act, fireEvent, renderRouter, screen, testRouter, waitFor } from 'expo-router/testing-library';
import { mockExpoNotifications } from './mocks/expo-notifications';
import type {
  CalendarBlock,
  CalendarCandidate,
  CandidateAction,
  NextCandidate,
} from '@nextdo/core';
import { localDateKey, ValidationNextdoError } from '@nextdo/core';
import { __setEngineContextStoreForTests } from '@/lib/engine-context';
import {
  __setReferenceLibrarySettingsStoreForTests,
  saveReferenceLibrarySettings,
} from '@/lib/reference-library-settings';

/** A minimal eligible next-action candidate (the pool contract shape). */
function nextAction(overrides: Partial<NextCandidate> = {}): NextCandidate {
  return {
    id: `n-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'next',
    title: '写季度总结',
    contextIds: [],
    estMinutes: 25,
    value: 3,
    consecutiveSkips: 0,
    dependencyDone: true,
    createdAt: '2026-09-20T01:00:00.000Z',
    ...overrides,
  };
}

function calendarAction(overrides: Partial<CalendarCandidate> = {}): CalendarCandidate {
  return {
    id: 'c-1',
    kind: 'calendar',
    title: '周会',
    // Seconds are deliberate: a title-only edit must not truncate them.
    startsAt: '2026-09-21T10:30:45.000Z',
    contextIds: [],
    estMinutes: 30,
    value: 3,
    consecutiveSkips: 0,
    dependencyDone: true,
    createdAt: '2026-09-20T01:00:00.000Z',
    ...overrides,
  };
}

/** The full live row `listCalendarActions` returns for the edit hook. */
function liveCalendar(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    createdAt: '2026-09-20T01:00:00.000Z',
    updatedAt: '2026-09-20T01:00:00.000Z',
    deletedAt: null,
    title: '周会',
    startsAt: '2026-09-21T10:30:45.000Z',
    contextIds: [],
    estMinutes: 30,
    value: 3,
    category: 'work',
    consecutiveSkips: 0,
    status: 'open',
    sourceInboxId: 'inbox-1',
    ...overrides,
  };
}

/**
 * `actions` is the engine's candidate pool — open NextActions, today's
 * HabitDays AND nearby CalendarActions (the screen resolves ids from this
 * list only). `calendar` holds hard schedule blocks, which the screen never
 * renders as a candidate.
 */
function setPool(actions: CandidateAction[], calendar: CalendarBlock[] = []) {
  poolRef.current = { actions, calendar, projects: [] };
}

function context(id: string, name: string) {
  return { id, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', deletedAt: null, name };
}

/** A live `active` Habit row as `listHabits` returns it. */
function habitFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'h-1',
    createdAt: '2026-09-20T01:00:00.000Z',
    updatedAt: '2026-09-20T01:00:00.000Z',
    deletedAt: null,
    title: '阅读',
    actionTitle: '阅读 30 min',
    estMinutes: 30,
    value: 4,
    cycleDays: 21,
    startedAt: new Date().toISOString(),
    status: 'active',
    ...overrides,
  };
}

/** A HabitDay row as `listHabitDays` returns it (today, `h-1` by default). */
function habitDayFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'hd-1',
    createdAt: '2026-09-20T01:00:00.000Z',
    updatedAt: '2026-09-20T01:00:00.000Z',
    deletedAt: null,
    habitId: 'h-1',
    localDate: localDateKey(new Date()),
    status: 'open',
    consecutiveSkips: 0,
    ...overrides,
  };
}

/** Flush the microtask rounds a read + a router navigation settle across. */
async function flushRenders(rounds = 10): Promise<void> {
  let p: Promise<unknown> = Promise.resolve();
  for (let i = 0; i < rounds; i++) {
    p = p.then(() => {
      act(() => {});
    });
  }
  await p;
}

/** Fire the mocked pool watch, forcing `useActionPool` to re-read `poolRef`. */
function bumpPoolWatch(): void {
  (jest.requireMock('@powersync/react') as { __bumpQueryForTests: () => void }).__bumpQueryForTests();
}

beforeEach(() => {
  setPool([]);
  ctxRef.current = [];
  projectsRef.current = [];
  nextActionsRef.current = [];
  dependencyRead.failNext = false;
  habitDaysRef.current = [];
  habitListRef.current = [];
  completeCalls.count = 0;
  completeCalls.shouldFail = false;
  completeCalls.error = null;
  completeCalls.args = [];
  updateCalls.count = 0;
  updateCalls.actions = [];
  calendarRowsRef.current = [];
  calendarUpdateCalls.count = 0;
  calendarUpdateCalls.actions = [];
  calendarUpdateCalls.shouldFail = false;
  updateCalls.windowFields = [];
  updateCalls.failNext = null;
  skipCalls.count = 0;
  skipCalls.shouldFail = false;
  skipCalls.args = [];
  trashCalls.count = 0;
  trashCalls.args = [];
  archiveCalls.count = 0;
  archiveCalls.args = [];
  captureCalls.items = [];
  habitReads.habits = 0;
  habitReads.days = 0;
  contextReads.count = 0;
  // Fresh in-memory engine-context store per test (module-level backend).
  __setEngineContextStoreForTests(null);
  // Issue #90: the optional reference library defaults ON; the gating test
  // opts out explicitly.
  __setReferenceLibrarySettingsStoreForTests(null);
});

describe('Now screen', () => {
  it('shows the recommendation card, reasons, the stats row and the alternative list', async () => {
    // The deadline-near, high-value action wins over the plain one.
    setPool([
      nextAction({
        id: 'winner',
        title: '交周报',
        value: 5,
        estMinutes: 30,
        contextIds: [],
        // A deadline late TODAY (23:59 local): `+1h` crossed midnight after
        // 23:00 and flipped the due label to 明天 — the test went red every
        // evening. 23:59-today is always 今天 and always h ≤ 24 (urgency
        // 0.9 → the 截止时间快到了 reason), at any run time.
        deadline: (() => {
          const d = new Date();
          d.setHours(23, 59, 0, 0);
          return d.toISOString();
        })(),
      }),
      nextAction({ id: 'loser', title: '整理桌面', value: 1, estMinutes: 25 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    // The recommendation title renders ONCE — the hero; the list carries
    // only the alternatives.
    await waitFor(() => expect(screen.getByText('交周报')).toBeTruthy());
    // The recommendation's subtitle + reasons render (Chinese labels).
    expect(screen.getByText('为什么是它？')).toBeTruthy();
    expect(screen.getByText(/截止时间快到了/)).toBeTruthy();
    // No timer entry until the user opts in.
    expect(screen.queryByText('开始')).toBeNull();
    expect(screen.getByLabelText('查看行动：整理桌面')).toBeTruthy();
    expect(screen.getByText('换一个')).toBeTruthy();
    // The deadline chip appears once, on the hero only.
    expect(screen.getByText('今天截止')).toBeTruthy();
    // Stats row: 2 eligible of 2 total · 30+25 = 55 分钟 · <60 → 轻.
    expect(screen.getByText('2/2 项')).toBeTruthy();
    expect(screen.getByText('55 分钟')).toBeTruthy();
    expect(screen.getByText('轻')).toBeTruthy();
    // The alternative list is expanded and carries the other action; the
    // hero's 完成 / 更多操作 pair and the row's pair are both present.
    expect(screen.getByText('整理桌面')).toBeTruthy();
    expect(screen.getByText('可执行备选事项 (1)')).toBeTruthy();
    expect(screen.getByText('稍后')).toBeTruthy();
    expect(screen.getAllByLabelText(/更多操作/)).toHaveLength(2);
    // The condition bar is 可用时间-only now (#46 removed the scenes).
    expect(screen.getAllByText(/可用时间/).length).toBeGreaterThan(0);
    expect(screen.queryByText('当前场景')).toBeNull();
  });

  it('allows collapsing and expanding the eligible items list to reduce visual distraction', async () => {
    setPool([
      nextAction({ id: 'a', title: '主行动', value: 5, estMinutes: 20 }),
      nextAction({ id: 'b', title: '次要行动', value: 3, estMinutes: 20 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('主行动')).toBeTruthy());
    expect(screen.getByText('次要行动')).toBeTruthy();
    expect(screen.getByText('收起清单')).toBeTruthy();

    // Click to collapse
    fireEvent.press(screen.getByText('收起清单'));
    await waitFor(() => expect(screen.getByText('展开清单')).toBeTruthy());
    expect(screen.getByText(/已折叠 1 项备选事项/)).toBeTruthy();
    // In collapsed mode, the alternative row is hidden; hero stays intact.
    expect(screen.queryByText('次要行动')).toBeNull();
    expect(screen.getByText('主行动')).toBeTruthy();

    // Click to expand again
    fireEvent.press(screen.getByText('展开清单'));
    await waitFor(() => expect(screen.getByText('收起清单')).toBeTruthy());
    expect(screen.getByText('次要行动')).toBeTruthy();
    expect(screen.getByText('主行动')).toBeTruthy();
  });

  it('the stats row counts eligible vs filtered and bands the cognitive load', async () => {
    // 300 min > the default 60-minute slot → 'too-long' (filtered).
    setPool([
      nextAction({ id: 'a', title: '任务甲', estMinutes: 40 }),
      nextAction({ id: 'b', title: '任务乙', estMinutes: 40 }),
      nextAction({ id: 'long', title: '超长任务', estMinutes: 300 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('2/3 项')).toBeTruthy());
    // 40+40 = 80 分钟 → 平 (60–180 inclusive).
    expect(screen.getByText('80 分钟')).toBeTruthy();
    expect(screen.getByText('平')).toBeTruthy();
    // The filtered action is not in the list.
    expect(screen.queryByText('超长任务')).toBeNull();
  });

  it('heavy eligible pools are labeled 重', async () => {
    // Four 50-minute actions fit the default 60-minute slot; 200 > 180.
    setPool([
      nextAction({ id: 'a', title: '甲任务', estMinutes: 50 }),
      nextAction({ id: 'b', title: '乙任务', estMinutes: 50 }),
      nextAction({ id: 'c', title: '丙任务', estMinutes: 50 }),
      nextAction({ id: 'd', title: '丁任务', estMinutes: 50 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('4/4 项')).toBeTruthy());
    // 200 分钟 → >180 → 重.
    expect(screen.getByText('200 分钟')).toBeTruthy();
    expect(screen.getByText('重')).toBeTruthy();
  });

  it('list rows show the project chip and the due label (no context chips, #46)', async () => {
    projectsRef.current = [{ id: 'p-9', title: '周报项目' }];
    setPool([
      nextAction({
        id: 'due',
        title: '快截止的事',
        value: 5,
        contextIds: ['c-1'],
        // A date-only deadline: tomorrow's local end-of-day. A raw
        // `now + 24h` carries a clock time too, which the chip now spells
        // out (task 10-17) — that would make this label run-clock dependent.
        deadline: (() => {
          const day = new Date(Date.now() + 24 * 3600_000);
          day.setHours(23, 59, 59, 0);
          return day.toISOString();
        })(),
      }),
      nextAction({ id: 'free', title: '不着急的事', projectId: 'p-9', contextIds: [] }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    // The hero is the deadline action; its subtitle carries the due label.
    await waitFor(() => expect(screen.getByText('快截止的事')).toBeTruthy());
    expect(screen.getByText('明天截止')).toBeTruthy();
    // The alternative row carries the project chip and the 随时 label.
    expect(screen.getByText('周报项目')).toBeTruthy();
    expect(screen.getByText('随时')).toBeTruthy();
    // The scene chips are gone everywhere (bar, list filter, row).
    expect(screen.queryByText('电脑')).toBeNull();
  });

  it('the alternative row carries 完成 (the swipe gesture\'s button twin) plus the swipe hint', async () => {
    setPool([
      nextAction({ id: 'a-hero', title: '主任务', value: 5, contextIds: [] }),
      nextAction({ id: 'a-1', title: '整理桌面', value: 2, contextIds: [] }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('整理桌面')).toBeTruthy());

    // The hero carries the same control for the recommendation.
    expect(screen.getByRole('button', { name: '完成行动：主任务' })).toBeTruthy();

    // The swipe reveals this hint from under the row (issue #17); it is
    // rendered up front, hidden behind the card, so the gesture is not a
    // secret.
    expect(screen.getByText('✓ 完成')).toBeTruthy();

    // …and the same action is reachable by tap on the checkmark button
    fireEvent.press(screen.getByRole('button', { name: '完成行动：整理桌面' }));
    await waitFor(() => expect(completeCalls.count).toBe(1));
    expect(completeCalls.args[0]).toMatchObject({ actionKind: 'next', actionId: 'a-1' });
  });

  // The swipe promise of issue 27, pinned where it is actually made: the
  // RELEASE of a committed swipe parks the row open and completes nothing.
  // Simulating the real gesture (grant → move → release) rather than
  // calling `shouldReveal` is what makes this a promise about the SCREEN —
  // `shouldReveal`'s own tests cannot see `completeAction` at all.
  it('a committed swipe reveals the 完成 button without completing the action', async () => {
    setPool([
      nextAction({ id: 'a-hero', title: '主任务', value: 5, contextIds: [] }),
      nextAction({ id: 'a-1', title: '整理桌面', value: 2, contextIds: [] }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('整理桌面')).toBeTruthy());

    // The row is the only view carrying the swipe responder (the testID is
    // how it is addressed — `ScrollView` and every `Pressable` under it
    // have responder props too).
    const handlers = screen.getByTestId('swipe-row-a-1').props;

    // A real single-finger drag from x=200 to x=340 (140pt, well past the
    // 96pt threshold) with a 16ms step — i.e. a fast flick. The touch
    // history is built rather than stubbed because PanResponder derives
    // dx/vx from it; `pageX` never approaches the 24pt edge guard.
    const at = (x: number, timeStamp: number) => ({
      nativeEvent: { pageX: x },
      touchHistory: {
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: timeStamp,
        touchBank: [
          {
            touchActive: true,
            currentPageX: x,
            currentPageY: 400,
            currentTimeStamp: timeStamp,
            previousPageX: x === 200 ? 200 : 200,
            previousPageY: 396,
            previousTimeStamp: timeStamp - 16,
          },
        ],
      },
    });

    act(() => {
      handlers.onResponderGrant(at(200, 100));
      handlers.onResponderMove(at(340, 116));
      handlers.onResponderRelease(at(340, 116));
    });

    // The row parks open on a LIVE, labelled 完成 button…
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '完成：整理桌面' })).toBeTruthy(),
    );
    // …and the swipe itself completed NOTHING.
    expect(completeCalls.count).toBe(0);

    // Only that revealed button's tap runs the complete transaction.
    fireEvent.press(screen.getByRole('button', { name: '完成：整理桌面' }));
    await waitFor(() => expect(completeCalls.count).toBe(1));
    expect(completeCalls.args[0]).toMatchObject({ actionKind: 'next', actionId: 'a-1' });
  });

  it('the empty pool shows the capture hint and keeps 已完成行动 reachable', async () => {
    setPool([]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('执行池是空的')).toBeTruthy());
    expect(screen.getByText(/去收件箱捕获一条/)).toBeTruthy();
    // An empty execution pool must not make completed work unreachable.
    expect(screen.getByText('已完成行动')).toBeTruthy();
  });

  it('快速记录 captures into the inbox in place, without leaving Now', async () => {
    setPool([nextAction({ id: 'only', title: '唯一行动', value: 3 })]);
    const view = renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    fireEvent.press(screen.getByLabelText('快速记录'));
    fireEvent.changeText(screen.getByPlaceholderText(/记下任何事/), '想到要买咖啡豆');
    fireEvent.press(screen.getByText('记录'));

    await waitFor(() => expect(captureCalls.items).toHaveLength(1));
    expect(captureCalls.items[0]).toMatchObject({ title: '想到要买咖啡豆' });
    // The save confirms in place; the recommendation stays on screen.
    await waitFor(() => expect(screen.getByText(/已记入收件箱/)).toBeTruthy());
    expect(view.getPathname()).toBe('/now');
    expect(screen.getByText('唯一行动')).toBeTruthy();
  });

  it('快速记录 → 记录并澄清 saves, then opens the Clarify wizard for the new item', async () => {
    setPool([nextAction({ id: 'only', title: '唯一行动', value: 3 })]);
    const view = renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    fireEvent.press(screen.getByLabelText('快速记录'));
    fireEvent.changeText(screen.getByPlaceholderText(/记下任何事/), '准备季度汇报');
    fireEvent.press(screen.getByText('记录并澄清'));

    await waitFor(() => expect(captureCalls.items).toHaveLength(1));
    const id = captureCalls.items[0]?.id as string;
    await waitFor(() => expect(view.getPathname()).toBe(`/clarify/${id}`));
  });

  it('shows the optional 资料库 entry by default', async () => {
    setPool([]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('资料库')).toBeTruthy());
  });

  it('hides the 资料库 entry when the optional library is disabled', async () => {
    await saveReferenceLibrarySettings({ enabled: false });
    setPool([]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('执行池是空的')).toBeTruthy());
    await waitFor(() => expect(screen.queryByText('资料库')).toBeNull());
    // The completed-actions entry is unaffected by this preference.
    expect(screen.getByText('已完成行动')).toBeTruthy();
  });

  it('shows only the snooze section when all actions are snoozed, and restores through the live pool', async () => {
    const snoozedUntil = '2099-04-01T09:00:00.000Z';
    const action = nextAction({ id: 'later', title: '整理回执' });
    setPool([{ ...action, snoozedUntil }]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('稍后行动')).toBeTruthy());
    expect(screen.getByText(/下一步行动 · .* 提醒/)).toBeTruthy();
    expect(screen.queryByText('试试调整可用时间。')).toBeNull();
    expect(screen.queryByText('被过滤的事项：')).toBeNull();
    const { cancelSnooze } = jest.requireMock('@nextdo/db') as { cancelSnooze: jest.Mock };
    cancelSnooze.mockRejectedValueOnce(new Error('write failed'));
    const restore = () => fireEvent.press(screen.getByRole('button', { name: '立即恢复：整理回执' }));
    restore();
    await waitFor(() => expect(screen.getByText('恢复失败，请重试')).toBeTruthy());
    cancelSnooze.mockImplementationOnce(async () => {
      // The mock watch publishes its new identity on the next screen render.
      setPool([action]);
      bumpPoolWatch();
    });
    restore();
    await waitFor(() => expect(screen.queryByText('恢复失败，请重试')).toBeNull());
    expect(cancelSnooze).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      actionKind: 'next', actionId: 'later', expectedUntil: snoozedUntil,
    }));
    await waitFor(() => expect(screen.getByText('换一个')).toBeTruthy());
    expect(screen.queryByText('稍后行动')).toBeNull();
  });

  it('orders snoozes separately alongside eligible and blocked actions, targeting the right row', async () => {
    const until = '2099-04-01T09:00:00.000Z';
    setPool([
      nextAction({ id: 'later', title: '整理回执', snoozedUntil: '2099-04-02T09:00:00.000Z' }),
      nextAction({ title: '现在能做' }),
      nextAction({ title: '等反馈', dependencyDone: false }),
      calendarAction({ snoozedUntil: until }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('稍后行动')).toBeTruthy());
    expect(screen.getByText('现在能做')).toBeTruthy();
    expect(screen.getByText(/等反馈 — 依赖的行动未完成/)).toBeTruthy();
    expect(screen.queryByText(/已稍后，未到提醒时间/)).toBeNull();
    expect(screen.getAllByLabelText(/^立即恢复：/).map((button) => button.props.accessibilityLabel))
      .toEqual(['立即恢复：周会', '立即恢复：整理回执']);
    fireEvent.press(screen.getByLabelText('修改时间：周会'));
    expect(screen.getByText('修改提醒时间')).toBeTruthy();
    fireEvent.press(screen.getByText('10 分钟后'));
    await waitFor(() => expect(screen.queryByText('修改提醒时间')).toBeNull());
    const { snoozeAction } = jest.requireMock('@nextdo/db') as { snoozeAction: jest.Mock };
    expect(snoozeAction).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      actionKind: 'calendar', actionId: 'c-1', expectedUntil: until, snoozedUntil: expect.any(Date),
    }));
    fireEvent.press(screen.getByLabelText('完成行动：整理回执'));
    await waitFor(() => expect(completeCalls.args[0]).toMatchObject({
      actionKind: 'next', actionId: 'later',
    }));
  });

  it('an all-filtered pool explains why (rule labels, Chinese)', async () => {
    // 300 min > the default 60-minute slot → 'too-long'.
    setPool([nextAction({ id: 'long', estMinutes: 300 })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() =>
      expect(screen.getByText('没有任何适合当前可用时间的行动')).toBeTruthy(),
    );
    expect(screen.getByText('被过滤的事项：')).toBeTruthy();
    expect(screen.getByText('• 写季度总结 — 预估时长超过可用时间')).toBeTruthy();
    // With nothing eligible the stats row would read 0/N · 0 分钟 · 轻 —
    // noise, not a summary. The completed-actions entry stays reachable.
    expect(screen.queryByText('可执行')).toBeNull();
    expect(screen.queryByText('认知负荷')).toBeNull();
    expect(screen.getByText('已完成行动')).toBeTruthy();
  });

  it('a dependency-hidden action stays editable while another action is eligible (issue #98)', async () => {
    setPool([
      nextAction({ id: 'now-1', title: '现在能做' }),
      nextAction({ id: 'blocked-1', title: '等待评审', dependencyDone: false }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('现在能做')).toBeTruthy());
    // The explanation list is no longer limited to the all-filtered empty
    // state: the hidden action must remain reachable to clear its filter.
    expect(screen.getByText('被过滤的事项：')).toBeTruthy();
    expect(screen.getByText(/等待评审 — 依赖的行动未完成/)).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: '编辑行动：等待评审' }));
    await flushRenders();
    expect(screen.getByText('编辑行动')).toBeTruthy();
    expect(screen.getByLabelText('行动名称输入框').props.value).toBe('等待评审');
  });

  it('the re-clarify banner appears at 3 consecutive skips with the count', async () => {
    setPool([nextAction({ id: 'skippy', consecutiveSkips: 3 })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() =>
      expect(screen.getByText('这个任务已连续跳过 3 次 — 重新明确下一步？')).toBeTruthy(),
    );
    expect(screen.getByText('重新明晰')).toBeTruthy();
  });

  it('no banner below the threshold (2 skips)', async () => {
    setPool([nextAction({ id: 'once', consecutiveSkips: 2 })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('写季度总结')).toBeTruthy());
    expect(screen.queryByText(/连续跳过/)).toBeNull();
  });

  it('no re-clarify banner for habit days (habits are not re-clarifiable — db contract)', async () => {
    poolRef.current = {
      actions: [
        {
          id: 'hd-1',
          kind: 'habit',
          title: '晨间拉伸',
          habitId: 'h-1',
          cycleDay: 3,
          cycleDays: 21,
          contextIds: [],
          estMinutes: 10,
          value: 2,
          consecutiveSkips: 3,
          dependencyDone: true,
          createdAt: '2026-09-20T01:00:00.000Z',
        },
      ],
      calendar: [],
      projects: [],
    };
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('晨间拉伸')).toBeTruthy());
    expect(screen.queryByText(/连续跳过/)).toBeNull();
    expect(screen.queryByText('重新明晰')).toBeNull();
  });

  it('changing the available-time chip recomputes the recommendation (AC3)', async () => {
    setPool([
      nextAction({ id: 'long', title: '长任务', value: 5, estMinutes: 25 }),
      nextAction({ id: 'short', title: '短任务', value: 1, estMinutes: 10 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    // Default 60-minute slot: both stay eligible — the hero is 长任务 and
    // the alternative list carries 短任务.
    await waitFor(() => expect(screen.getByText('长任务')).toBeTruthy());
    expect(screen.getByText('短任务')).toBeTruthy();
    expect(screen.getByText('2/2 项')).toBeTruthy();

    // A 15-minute slot must drop the 25-min action (too-long) — from the
    // hero AND the list; the pool recomputes from the same settings.
    // The engine bar's minutes option is addressed by its a11y label
    // (the row's underline is the single-select state, not a chip).
    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：15 分钟' }));
    await waitFor(() => {
      expect(screen.getByText('短任务')).toBeTruthy();
      expect(screen.queryByText('长任务')).toBeNull();
    });
    expect(screen.getByText('1/2 项')).toBeTruthy();
    // Only one eligible item: the rotate button is disabled and says so.
    expect(screen.getByText('暂无其他备选')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '换一个' }).props.accessibilityState?.disabled,
    ).toBe(true);
  });

  it('explains the earlier deadline only on the winning card', async () => {
    const now = Date.now();
    setPool([
      nextAction({
        id: 'exam',
        title: '考试开卷材料',
        estMinutes: 20,
        value: 5,
        deadline: new Date(now + 47 * 3_600_000).toISOString(),
      }),
      nextAction({
        id: 'reading',
        title: 'SML 论文阅读',
        estMinutes: 30,
        value: 3,
        deadline: new Date(now + 30 * 3_600_000).toISOString(),
      }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('★ 临期事项中最早截止')).toBeTruthy());
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.queryByText(/临期事项中最早截止/)).toBeNull());
    expect(skipCalls.args[0]).toMatchObject({ actionId: 'reading' });
  });

  it('"换一个" rotates through the eligible list, writes each skip once, and wraps (AC3)', async () => {
    setPool([
      nextAction({ id: 'top', title: '头任务', value: 5, estMinutes: 25 }),
      nextAction({ id: 'second', title: '次任务', value: 1, estMinutes: 10 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    // The top-scored action is the hero (its est tag is unique — the list
    // rows show no est, the stats row shows the Σ).
    await waitFor(() => expect(screen.getByText('25 分钟')).toBeTruthy());

    // 1st: top → second; the skip is persisted once.
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('10 分钟')).toBeTruthy());
    expect(screen.queryByText('25 分钟')).toBeNull();
    expect(skipCalls.count).toBe(1);
    expect(skipCalls.args[0]).toMatchObject({ actionKind: 'next', actionId: 'top' });

    // 2nd: second → top (wrap); persisted once more.
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('25 分钟')).toBeTruthy());
    expect(skipCalls.count).toBe(2);
    expect(skipCalls.args[1]).toMatchObject({ actionKind: 'next', actionId: 'second' });

    // 3rd: both were already skipped this session — rotate, never write a
    // second consecutiveSkips increment for the same action.
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('10 分钟')).toBeTruthy());
    expect(skipCalls.count).toBe(2);

    // 4th: still no write.
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('25 分钟')).toBeTruthy());
    expect(skipCalls.count).toBe(2);
  });

  it('a failed skip stays on the current recommendation and surfaces the error', async () => {
    setPool([
      nextAction({ id: 'top', title: '头任务', value: 5, estMinutes: 25 }),
      nextAction({ id: 'second', title: '次任务', value: 1, estMinutes: 10 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('25 分钟')).toBeTruthy());

    skipCalls.shouldFail = true;
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('skip rejected')).toBeTruthy());
    // The card did not rotate and no id was recorded as visited.
    expect(screen.getByText('25 分钟')).toBeTruthy();
    expect(screen.queryByText('10 分钟')).toBeNull();
    expect(skipCalls.count).toBe(1);

    // Clearing the failure lets the same press rotate on the next attempt.
    skipCalls.shouldFail = false;
    fireEvent.press(screen.getByRole('button', { name: '换一个' }));
    await waitFor(() => expect(screen.getByText('10 分钟')).toBeTruthy());
    expect(skipCalls.count).toBe(2);
  });

  it('with a single eligible action, 换一个 is disabled and the alternative list is hidden', async () => {
    setPool([nextAction({ id: 'only', title: '唯一行动', value: 3 })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    const swap = screen.getByRole('button', { name: '换一个' });
    expect(swap.props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByText('暂无其他备选')).toBeTruthy();
    expect(screen.queryByText(/可执行备选事项/)).toBeNull();

    fireEvent.press(swap);
    await flushRenders();
    expect(skipCalls.count).toBe(0);
    expect(screen.getByText('唯一行动')).toBeTruthy();
  });

  it('the hero carries the note preview when no alternative row would', async () => {
    setPool([nextAction({ id: 'solo', title: '唯一行动', note: '联系王工确认细节' })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());
    // The alternative list is hidden for a single action, so without the
    // hero's own preview the note would be invisible on this screen.
    expect(screen.getByLabelText('联系王工确认细节')).toBeTruthy();
  });

  it('a hero menu opened for one action never acts on its replacement', async () => {
    setPool([
      nextAction({ id: 'long', title: '长任务', value: 5, estMinutes: 25 }),
      nextAction({ id: 'short', title: '短任务', value: 1, estMinutes: 10 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('长任务')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '更多操作：长任务' }));
    await waitFor(() => expect(screen.getByLabelText('行动操作：长任务')).toBeTruthy());

    // The 15-minute slot filters 长任务 out; 短任务 takes the hero.
    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：15 分钟' }));
    await waitFor(() => expect(screen.getByText('短任务')).toBeTruthy());

    // The sheet closed with its target instead of re-pointing at the new hero
    // (the old callbacks read `displayed` at press time).
    expect(screen.queryByLabelText('行动操作：长任务')).toBeNull();
    expect(screen.queryByRole('button', { name: '删除行动' })).toBeNull();
    expect(trashCalls.count).toBe(0);
  });

  it('the action menu parks the action in Someday/Maybe instead of deleting it', async () => {
    setPool([nextAction({ id: 'park-me', title: '长任务', value: 5, estMinutes: 25 })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('长任务')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '更多操作：长任务' }));
    await waitFor(() => expect(screen.getByLabelText('行动操作：长任务')).toBeTruthy());
    fireEvent.press(screen.getByRole('button', { name: '转为 Someday/Maybe' }));

    await waitFor(() => expect(archiveCalls.count).toBe(1));
    expect(archiveCalls.args[0]).toMatchObject({ actionKind: 'next', actionId: 'park-me' });
    // Parking is not trashing — the action must stay out of the delete path.
    expect(trashCalls.count).toBe(0);
  });

  it('the open hero menu edits the row refreshed in the pool, not its open-time copy', async () => {
    setPool([
      nextAction({ id: 'hero', title: '长任务', value: 5, estMinutes: 25, note: '旧备注' }),
      nextAction({ id: 'other', title: '短任务', value: 1, estMinutes: 10 }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('长任务')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '更多操作：长任务' }));
    await waitFor(() => expect(screen.getByLabelText('行动操作：长任务')).toBeTruthy());

    // Another device rewrites the note; a sync refresh delivers a new row
    // with the same id while the sheet stays open.
    setPool([
      nextAction({ id: 'hero', title: '长任务', value: 5, estMinutes: 25, note: '新备注' }),
      nextAction({ id: 'other', title: '短任务', value: 1, estMinutes: 10 }),
    ]);
    bumpPoolWatch();
    // A 30-minute slot keeps both actions eligible, so the sheet stays open.
    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：30 分钟' }));
    await waitFor(() => expect(screen.getByLabelText('新备注')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
    await waitFor(() =>
      expect(screen.getByLabelText('备注输入框').props.value).toBe('新备注'),
    );
  });

  it('a failed settings write surfaces the store error on the Now screen', async () => {
    // The web adapter now propagates quota / security failures; the screen
    // must show that error instead of silently claiming the write landed.
    __setEngineContextStoreForTests({
      getItem: async () => null,
      async setItem() {
        throw new Error('QuotaExceededError');
      },
    });
    setPool([nextAction({ id: 'only', title: '唯一行动' })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：15 分钟' }));
    await waitFor(() => expect(screen.getByText('QuotaExceededError')).toBeTruthy());
  });

  it('a selection saved before the mount read fails keeps the selection and no error', async () => {
    let rejectRead!: (error: Error) => void;
    __setEngineContextStoreForTests({
      getItem: () =>
        new Promise<string | null>((_resolve, reject) => {
          rejectRead = reject;
        }),
      setItem: async () => undefined,
    });
    setPool([nextAction({ id: 'only', title: '唯一行动' })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：15 分钟' }));
    await flushRenders();
    const chip = () => screen.getByRole('button', { name: '设置可用时间：15 分钟' });
    expect(chip().props.accessibilityState?.selected).toBe(true);

    // The mount-time read settles LATE and fails: it must not reset the
    // screen or surface a failure the user's successful save replaced.
    await act(async () => {
      rejectRead(new Error('read failed'));
      await Promise.resolve();
    });
    await flushRenders();

    expect(chip().props.accessibilityState?.selected).toBe(true);
    expect(screen.queryByText('read failed')).toBeNull();
  });

  it('a write error is not cleared by the mount read settling afterwards', async () => {
    let resolveRead!: (value: string | null) => void;
    __setEngineContextStoreForTests({
      getItem: () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
      async setItem() {
        throw new Error('QuotaExceededError');
      },
    });
    setPool([nextAction({ id: 'only', title: '唯一行动' })]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });
    await waitFor(() => expect(screen.getByText('唯一行动')).toBeTruthy());

    fireEvent.press(screen.getByRole('button', { name: '设置可用时间：15 分钟' }));
    await waitFor(() => expect(screen.getByText('QuotaExceededError')).toBeTruthy());

    await act(async () => {
      resolveRead(JSON.stringify({ availableMinutes: 60 }));
      await Promise.resolve();
    });
    await flushRenders();

    // The stale read succeeded, but it is older than the failed write: the
    // error must stay visible and the selection must not jump back to 60.
    expect(screen.getByText('QuotaExceededError')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '设置可用时间：15 分钟' }).props.accessibilityState
        ?.selected,
    ).toBe(true);
  });

  it('the 为什么是它 block hides tautological / retired reasons', async () => {
    setPool([
      nextAction({ id: 'strong', title: '交周报', value: 5, estMinutes: 30, contextIds: [] }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('为什么是它？')).toBeTruthy());
    // Retired scene reason and both always-true eligibility reasons.
    expect(screen.queryByText(/符合你当前的场景/)).toBeNull();
    expect(screen.queryByText(/放得进你现有的时间/)).toBeNull();
    expect(screen.queryByText(/它依赖的事项已完成/)).toBeNull();
    // A real score reason is still shown.
    expect(screen.getByText(/价值高/)).toBeTruthy();
  });

  it('an action whose only reasons are eligibility shows no 为什么是它 block', async () => {
    // A future createdAt and est == the whole slot zero every score signal;
    // what remains are the tautological eligibility reasons.
    setPool([
      nextAction({
        id: 'plain',
        title: '普通行动',
        value: 1,
        estMinutes: 60,
        contextIds: [],
        createdAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    ]);
    renderRouter('app', { initialUrl: '/(tabs)/now' });

    await waitFor(() => expect(screen.getByText('普通行动')).toBeTruthy());
    expect(screen.queryByText('为什么是它？')).toBeNull();
  });

  // ── The 场景 (contexts) feature is offline (#46) ────────────────────
  describe('the scene bar is gone', () => {
    it('renders no scene pills, no 任意 readout and no 管理场景 entry', async () => {
      ctxRef.current = [context('c-1', 'office'), context('c-2', 'computer')];
      setPool([nextAction({ id: 'a', title: '任务甲', contextIds: ['c-1'] })]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      // The time selector is still there — it is the only engine input left.
      await waitFor(() => expect(screen.getByRole('button', { name: '设置可用时间：60 分钟' })).toBeTruthy());

      expect(screen.queryByText('当前场景')).toBeNull();
      expect(screen.queryByText('任意')).toBeNull();
      expect(screen.queryByRole('button', { name: /^选择场景：/ })).toBeNull();
      expect(screen.queryByRole('button', { name: '管理场景' })).toBeNull();
      expect(screen.queryByRole('button', { name: '新建场景' })).toBeNull();
      expect(screen.queryByRole('button', { name: /清除场景选择/ })).toBeNull();
    });

    it('a context-tagged action is still eligible — the engine input is always [] (#46)', async () => {
      // The engine contract excludes a tagged action only when the engine
      // context holds none of its ids; the app now always feeds [], which
      // means "anywhere" — legacy rows with contextIds must keep surfacing.
      ctxRef.current = [context('c-1', 'office')];
      setPool([
        nextAction({ id: 'tagged', title: '带场景的事', contextIds: ['c-1'] }),
        nextAction({ id: 'plain', title: '普通的事', contextIds: [] }),
      ]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('2/2 项')).toBeTruthy());
      expect(screen.getAllByText('带场景的事').length).toBeGreaterThan(0);
      expect(screen.getAllByText('普通的事').length).toBeGreaterThan(0);
    });
  });

  describe('habit block', () => {
    // Issue #61: the block alone sits at the very bottom of a long scroll, so
    // an open habit also gets a one-tap strip above the execution hero.
    it('an open habit surfaces a top quick-check-in card that disappears after the check-in', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-top', status: 'open' })];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今日习惯待打卡')).toBeTruthy());
      expect(screen.getByRole('button', { name: '快速打卡：阅读' })).toBeTruthy();

      // The write lands, the block re-reads, and the strip goes away.
      habitDaysRef.current = [habitDayFixture({ id: 'hd-top', status: 'done' })];
      fireEvent.press(screen.getByRole('button', { name: '快速打卡：阅读' }));

      await waitFor(() => expect(screen.queryByText('今日习惯待打卡')).toBeNull());
    });

    it('no top card when every habit is already checked in today', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-top', status: 'done' })];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 1/1')).toBeTruthy());
      expect(screen.queryByText('今日习惯待打卡')).toBeNull();
    });

    it('the top card caps at three rows and counts the rest', async () => {
      habitListRef.current = [
        habitFixture(),
        habitFixture({ id: 'h-2', title: '冥想' }),
        habitFixture({ id: 'h-3', title: '晨跑' }),
        habitFixture({ id: 'h-4', title: '写作' }),
      ];
      habitDaysRef.current = [
        habitDayFixture({ id: 'hd-1' }),
        habitDayFixture({ id: 'hd-2', habitId: 'h-2' }),
        habitDayFixture({ id: 'hd-3', habitId: 'h-3' }),
        habitDayFixture({ id: 'hd-4', habitId: 'h-4' }),
      ];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今日习惯待打卡')).toBeTruthy());
      expect(screen.getByRole('button', { name: '快速打卡：阅读' })).toBeTruthy();
      expect(screen.getByRole('button', { name: '快速打卡：冥想' })).toBeTruthy();
      expect(screen.getByRole('button', { name: '快速打卡：晨跑' })).toBeTruthy();
      // The fourth stays out of the strip — the 管理 link covers the rest.
      expect(screen.queryByRole('button', { name: '快速打卡：写作' })).toBeNull();
      expect(screen.getByText('还有 1 项…')).toBeTruthy();
    });

    it('ended habits stay out of Now even if retained day rows are open', async () => {
      habitListRef.current = [habitFixture({ status: 'completed' })];
      habitDaysRef.current = [habitDayFixture()];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      expect(screen.queryByRole('button', { name: '完成习惯：阅读' })).toBeNull();
      expect(screen.queryByText('阅读')).toBeNull();
    });

    it('zero habits → the block shows the guidance entry (not a silent 0/0 with no way out)', async () => {
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 0/0')).toBeTruthy());
      expect(screen.getByText(/还没有习惯/)).toBeTruthy();
      expect(screen.getByRole('button', { name: '去创建习惯' })).toBeTruthy();
    });

    it('with habit days → the count, the progress summary and the 管理 entry', async () => {
      // TWO habits, one day row each — `(habitId, localDate)` is unique, so
      // one habit can never contribute two rows to today's count.
      habitListRef.current = [
        habitFixture(),
        habitFixture({ id: 'h-2', title: '冥想' }),
      ];
      habitDaysRef.current = [
        habitDayFixture({ id: 'hd-1', habitId: 'h-1', status: 'done' }),
        habitDayFixture({ id: 'hd-2', habitId: 'h-2', status: 'open' }),
      ];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 1/2')).toBeTruthy());
      // One summary line replaces the per-habit action rows.
      expect(
        screen.getByText(/进行中 2 个 · 21 天周期 · 本期累计 1 天/),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: '管理' })).toBeTruthy();
      // The empty-state prompt is gone once there is something to show.
      expect(screen.queryByText('去创建习惯')).toBeNull();
      // Per-habit rows are gone from Now — the top strip owns the check-ins.
      expect(screen.queryByRole('button', { name: '完成习惯：冥想' })).toBeNull();
      expect(screen.queryByText('今天已完成')).toBeNull();
    });

    // PRD acceptance: "从习惯屏创建后返回 Now 屏，习惯条立即显示新习惯".
    // What this actually pins: the habit data is re-read on the way back,
    // so a habit created on another screen is on the strip without an app
    // restart.
    //
    // What it does NOT pin — verified by experiment on 2026-10-03: remove
    // the `useFocusEffect` → `reload()` call from now.tsx and this test
    // STILL passes. Under `renderRouter`, pushing /habits REMOUNTS the Now
    // screen, so the mount-time read picks up the new rows. The focus hook
    // is still required for the real app (React Navigation keeps a bottom
    // tab mounted when a stack screen is pushed on top of it, which is the
    // premise of design.md §3) — it just cannot be proven from here: a tab
    // switch does NOT emit focus events in this harness, so there is no
    // navigation-based way to isolate the focus path. See the testing
    // note in .trellis/spec/app/hook-guidelines.md.
    it('shows a habit created on another screen on return, without an app restart', async () => {
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      // Mounted with no habits at all.
      await waitFor(() => expect(screen.getByText('今天习惯 0/0')).toBeTruthy());

      // The user creates a habit elsewhere while Now stays mounted.
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-9', status: 'open' })];

      // Push /habits, then come back — the tab is still mounted underneath.
      // (`testRouter` normalizes the group segment: /(tabs)/now → /now.)
      testRouter.navigate('/habits');
      await flushRenders();
      testRouter.navigate('/now');
      await flushRenders();

      // Focus fired → reload() → the new habit is on the strip.
      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      expect(screen.getByRole('button', { name: '快速打卡：阅读' })).toBeTruthy();
    });

    // Regression (task 10-02): `trashHabit` is a SOFT delete — the habit's
    // HabitDay rows deliberately survive it (PRD F5) and `listHabitDays`
    // cannot see the parent habit. The block iterates the HABITS (not the
    // days) and `listHabits` excludes soft-deleted rows, so a deleted habit
    // drops out structurally. The pool query applies the same gate (pool.ts
    // skips days of deleted / non-active habits); the block must agree.
    it('drops the days of a deleted habit (soft delete keeps the rows, the block must not)', async () => {
      habitListRef.current = [habitFixture({ id: 'h-gone', title: '已删除的习惯' })];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-gone', habitId: 'h-gone', status: 'open' })];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      expect(screen.getByRole('button', { name: '快速打卡：已删除的习惯' })).toBeTruthy();

      // The habit is deleted somewhere else: `listHabits` (which excludes
      // soft-deleted rows) no longer returns it; the day row is still there.
      habitListRef.current = [];
      testRouter.navigate('/habits');
      await flushRenders();
      testRouter.navigate('/now');
      await flushRenders();

      await waitFor(() => expect(screen.getByText('今天习惯 0/0')).toBeTruthy());
      expect(screen.queryByRole('button', { name: '快速打卡：已删除的习惯' })).toBeNull();
    });

    // The block's reason for existing over a bare check-in chip: the
    // challenge context (where you are in the 21 days) that the ranked
    // eligible list cannot show.
    it('shows the challenge day and the cycle done-count per habit', async () => {
      // Started 4 days ago → today is day 5 of 21.
      const startedAt = new Date(Date.now() - 4 * 86_400_000).toISOString();
      habitListRef.current = [habitFixture({ startedAt })];
      habitDaysRef.current = [
        // Three done days inside the cycle, plus today's open row.
        habitDayFixture({
          id: 'hd-p1',
          localDate: localDateKey(new Date(Date.now() - 3 * 86_400_000)),
          status: 'done',
        }),
        habitDayFixture({
          id: 'hd-p2',
          localDate: localDateKey(new Date(Date.now() - 2 * 86_400_000)),
          status: 'done',
        }),
        habitDayFixture({
          id: 'hd-p3',
          localDate: localDateKey(new Date(Date.now() - 86_400_000)),
          status: 'done',
        }),
        habitDayFixture({ id: 'hd-today', status: 'open' }),
      ];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      // The summary carries the cycle context the ranked list cannot show.
      expect(
        screen.getByText(/进行中 1 个 · 21 天周期 · 本期累计 3 天/),
      ).toBeTruthy();
      // Today's row is still open → the top strip offers the check-in.
      expect(screen.getByRole('button', { name: '快速打卡：阅读' })).toBeTruthy();
    });

    // A habit whose weekday mask excluded today has NO HabitDay row — the
    // block must say so rather than render a check-in that would fail.
    it('a habit with no row today reads as 今天无安排, not a check-in', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      // No row today → the habit is still listed (it is active), but the
      // today count only covers habits that generated one.
      await waitFor(() => expect(screen.getByText(/今天无安排 1 项/)).toBeTruthy());
      expect(screen.queryByRole('button', { name: '快速打卡：阅读' })).toBeNull();
    });

    // Regression (found by running the app, 2026-10-07): the check-in
    // wrote correctly but the BLOCK kept the pre-write counters —
    // `useHabits` is a query-style hook (no watch query), so nothing
    // re-read the habits after `completeAction`. The user had to leave
    // the tab and come back for 0/1 → 1/1 to appear.
    //
    // What this pins: the successful write triggers a re-read, so the
    // count and the "今天已完成" state update in place.
    it('re-reads the habits after a successful check-in so the count updates in place', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-1', status: 'open' })];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());

      // The write lands: the day's status flips to done.
      habitDaysRef.current = [habitDayFixture({ id: 'hd-1', status: 'done' })];
      const readsBeforePress = habitReads.habits;
      fireEvent.press(screen.getByRole('button', { name: '快速打卡：阅读' }));

      // ...and the block re-reads instead of waiting for a focus event.
      await waitFor(() => expect(screen.getByText('今天习惯 1/1')).toBeTruthy());
      expect(screen.queryByRole('button', { name: '快速打卡：阅读' })).toBeNull();
      expect(habitReads.habits).toBeGreaterThan(readsBeforePress);
    });

    it('refreshes the habit summary after completing its execution-pool row', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture()];
      poolRef.current = {
        actions: [{ ...nextAction({ id: 'hd-1' }), kind: 'habit', habitId: 'h-1', cycleDay: 1, cycleDays: 21 }],
        calendar: [], projects: [],
      };
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      await waitFor(() => expect(screen.getByRole('button', { name: '完成行动：写季度总结' })).toBeTruthy());

      habitDaysRef.current = [habitDayFixture({ status: 'done' })];
      fireEvent.press(screen.getByRole('button', { name: '完成行动：写季度总结' }));

      await waitFor(() => expect(screen.getByText('今天习惯 1/1')).toBeTruthy());
      expect(screen.queryByRole('button', { name: '快速打卡：阅读' })).toBeNull();
    });

    it('shows a live window rejection when the displayed habit still has no window details', async () => {
      habitListRef.current = [habitFixture()];
      habitDaysRef.current = [habitDayFixture()];
      completeCalls.error = new ValidationNextdoError('habit.checkin-outside-window', 'Outside window');
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '快速打卡：阅读' }));

      await waitFor(() => expect(screen.getByText('当前时间不在该习惯设定的时间窗口内')).toBeTruthy());
      expect(screen.queryByText('不在打卡窗口内')).toBeNull();
      expect(completeCalls.count).toBe(1);
    });

    // The mirror of the case above: a REJECTED write must NOT trigger the
    // re-read.
    //
    // Asserting "the screen still shows 0/1" here would prove NOTHING: the
    // rejected write left the source rows untouched, so a re-read returns
    // the same data and renders the same DOM. Verified by mutation —
    // turning the guard into `if (ok || !ok)` kept that assertion green.
    // The observable is the READ ITSELF, so count it.
    it('opens a window confirmation for the attempted habit and retries only after confirmation', async () => {
      habitListRef.current = [habitFixture({ windowStart: '08:00', windowEnd: '09:00' })];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-window' })];
      completeCalls.error = new ValidationNextdoError('habit.checkin-outside-window', 'Outside window');
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '快速打卡：阅读' }));
      await waitFor(() => expect(screen.getByText('不在打卡窗口内')).toBeTruthy());
      expect(completeCalls.count).toBe(1);
      completeCalls.error = null;
      fireEvent.press(screen.getByRole('button', { name: '确定打卡' }));
      await waitFor(() => expect(completeCalls.count).toBe(2));
      expect(completeCalls.args[1]).toMatchObject({ actionKind: 'habit', actionId: 'hd-window', overrideWindow: true });
    });

    it('does not re-read or open window confirmation when the check-in write is rejected', async () => {
      habitListRef.current = [habitFixture({ windowStart: '08:00', windowEnd: '09:00' })];
      habitDaysRef.current = [habitDayFixture({ id: 'hd-1', status: 'open' })];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('今天习惯 0/1')).toBeTruthy());

      completeCalls.shouldFail = true;
      const readsBeforePress = habitReads.habits;
      fireEvent.press(screen.getByRole('button', { name: '快速打卡：阅读' }));

      // Wait for the REJECTION to surface first: its arrival proves the
      // `.then(ok => ...)` callback has already run, so any re-read it may
      // have fired is already in flight. Asserting the read count before
      // this point would race the very thing under test.
      await waitFor(() => expect(screen.getByText('complete rejected')).toBeTruthy());
      await flushRenders();

      expect(completeCalls.count).toBe(1);
      expect(screen.queryByText('不在打卡窗口内')).toBeNull();
      // No re-read was fired for the failed write.
      expect(habitReads.habits).toBe(readsBeforePress);
      // The row is unchanged and still checkable.
      expect(screen.getByText('今天习惯 0/1')).toBeTruthy();
      expect(screen.getByRole('button', { name: '快速打卡：阅读' })).toBeTruthy();
    });

    // The summary's catch-up chips replace the per-habit 补昨日卡 button.
    it('offers a catch-up chip for yesterday and passes the day id', async () => {
      const yesterdayKey = localDateKey(new Date(Date.now() - 86_400_000));
      habitListRef.current = [
        habitFixture({ startedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
      ];
      habitDaysRef.current = [
        habitDayFixture({ id: 'hd-yesterday', localDate: yesterdayKey, status: 'open' }),
        habitDayFixture({ id: 'hd-today', status: 'open' }),
      ];
      setPool([]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() => expect(screen.getByText('可补昨日')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '补打卡昨天：阅读' }));
      await waitFor(() => expect(completeCalls.count).toBe(1));
      expect(completeCalls.args[0]).toMatchObject({
        actionKind: 'habit',
        actionId: 'hd-yesterday',
      });
    });

    // Regression: the execution pool's habit completion used to bypass the
    // window confirmation that the habit strip performed.
    it('asks for window confirmation when a windowed habit is completed from the hero', async () => {
      poolRef.current = {
        actions: [
          {
            id: 'hd-window',
            kind: 'habit',
            title: '晨间拉伸',
            habitId: 'h-1',
            cycleDay: 1,
            cycleDays: 21,
            contextIds: [],
            estMinutes: 10,
            value: 2,
            consecutiveSkips: 0,
            dependencyDone: true,
            createdAt: '2026-09-20T01:00:00.000Z',
            windowStart: '00:00',
            windowEnd: '23:59',
          },
        ],
        calendar: [],
        projects: [],
      };
      completeCalls.error = new ValidationNextdoError('habit.checkin-outside-window', 'Outside window');
      renderRouter('app', { initialUrl: '/(tabs)/now' });

      await waitFor(() =>
        expect(screen.getByRole('button', { name: '完成行动：晨间拉伸' })).toBeTruthy(),
      );
      fireEvent.press(screen.getByRole('button', { name: '完成行动：晨间拉伸' }));
      await waitFor(() => expect(screen.getByText('不在打卡窗口内')).toBeTruthy());
      expect(completeCalls.count).toBe(1);
      expect(completeCalls.args[0]).toMatchObject({
        actionKind: 'habit',
        actionId: 'hd-window',
      });

      completeCalls.error = null;
      fireEvent.press(screen.getByRole('button', { name: '确定打卡' }));
      await waitFor(() => expect(completeCalls.count).toBe(2));
      expect(completeCalls.args[1]).toMatchObject({
        actionKind: 'habit',
        actionId: 'hd-window',
        overrideWindow: true,
      });
    });

    it('opens EditActionModal on Now screen and saves action edits', async () => {
      setPool([
        nextAction({
          id: 'action-edit-test',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
        }),
      ]);
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      // Single action → the hero's overflow menu is the only entry point.
      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      // Modal is visible with action details
      expect(screen.getByText('编辑行动')).toBeTruthy();
      expect(screen.getByLabelText('行动名称输入框').props.value).toBe('写需求文档');

      // Change title
      fireEvent.changeText(screen.getByLabelText('行动名称输入框'), '写技术设计文档');
      await flushRenders();

      // Tap 保存修改
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      // Verify updateNextAction was called with modified title
      await waitFor(() => expect(updateCalls.count).toBe(1));
      expect(updateCalls.actions[0]).toMatchObject({
        id: 'action-edit-test',
        title: '写技术设计文档',
      });
    });

    it('edits a calendar action and preserves fields the form does not own', async () => {
      // The calendar candidate belongs to the ENGINE POOL's actions list;
      // `pool.calendar` is the hard-block list and never resolves to a card.
      setPool([calendarAction()]);
      calendarRowsRef.current = [liveCalendar()];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '更多操作：周会' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      expect(screen.getByText('编辑日历行动')).toBeTruthy();
      expect(screen.getByLabelText('日程名称输入框').props.value).toBe('周会');

      fireEvent.changeText(screen.getByLabelText('日程名称输入框'), '周会（改）');
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(calendarUpdateCalls.count).toBe(1));
      expect(calendarUpdateCalls.actions[0]).toMatchObject({
        id: 'c-1',
        title: '周会（改）',
        // Untouched start keeps its stored seconds (dirty tracking).
        startsAt: '2026-09-21T10:30:45.000Z',
        // The hook merges the LIVE row; a pool-candidate rebuild would drop these.
        category: 'work',
        sourceInboxId: 'inbox-1',
        status: 'open',
      });
    });

    it('refills a date-only deadline as a day and keeps its sentinel on a title-only save', async () => {
      const deadline = new Date(2026, 11, 1, 23, 59, 59).toISOString();
      // The candidate carries the stored deadline; the form seeds from it.
      setPool([calendarAction({ deadline })]);
      calendarRowsRef.current = [liveCalendar({ deadline })];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '更多操作：周会' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      // The 23:59:59 sentinel reads as a plain day, never as a fake time.
      expect(screen.getByLabelText('截止时间，当前 12月1日')).toBeTruthy();

      fireEvent.changeText(screen.getByLabelText('日程名称输入框'), '周会（改）');
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(calendarUpdateCalls.count).toBe(1));
      const written = calendarUpdateCalls.actions[0] as { deadline?: string };
      expect(written.deadline).toBe(deadline);
    });

    it('changing a date-only deadline day keeps the end-of-day sentinel', async () => {
      const deadline = new Date(2026, 11, 1, 23, 59, 59).toISOString();
      // The candidate carries the stored deadline; the form seeds from it.
      setPool([calendarAction({ deadline })]);
      calendarRowsRef.current = [liveCalendar({ deadline })];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '更多操作：周会' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      fireEvent.press(screen.getByLabelText('截止时间，当前 12月1日'));
      await flushRenders();
      fireEvent.press(screen.getByLabelText('日 2'));
      fireEvent.press(screen.getByText('确定'));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(calendarUpdateCalls.count).toBe(1));
      const written = calendarUpdateCalls.actions[0] as { deadline?: string };
      expect(written.deadline).toBe(new Date(2026, 11, 2, 23, 59, 59).toISOString());
    });

    it('changes a calendar start day through the real picker', async () => {
      // The calendar candidate belongs to the ENGINE POOL's actions list;
      // `pool.calendar` is the hard-block list and never resolves to a card.
      setPool([calendarAction()]);
      calendarRowsRef.current = [liveCalendar()];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '更多操作：周会' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      fireEvent.press(screen.getByLabelText(/开始时间/));
      await flushRenders();
      fireEvent.press(screen.getByLabelText('日 23'));
      fireEvent.press(screen.getByText('确定'));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(calendarUpdateCalls.count).toBe(1));
      // The picker keeps the seed's local wall-clock time (10:30:45Z may not
      // be 10:30 local), so derive the expectation from the seed itself.
      const seeded = new Date('2026-09-21T10:30:45.000Z');
      expect(calendarUpdateCalls.actions[0]).toMatchObject({
        id: 'c-1',
        startsAt: new Date(2026, 8, 23, seeded.getHours(), seeded.getMinutes()).toISOString(),
      });
    });

    it('keeps the calendar edit open with its values when the write fails', async () => {
      // The calendar candidate belongs to the ENGINE POOL's actions list;
      // `pool.calendar` is the hard-block list and never resolves to a card.
      setPool([calendarAction()]);
      calendarRowsRef.current = [liveCalendar()];
      calendarUpdateCalls.shouldFail = true;
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();

      await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '更多操作：周会' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      fireEvent.changeText(screen.getByLabelText('日程名称输入框'), '周会（失败）');
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(screen.getByText('calendar write failed')).toBeTruthy());
      expect(screen.getByText('编辑日历行动')).toBeTruthy();
      expect(screen.getByLabelText('日程名称输入框').props.value).toBe('周会（失败）');

      calendarUpdateCalls.shouldFail = false;
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();
      await waitFor(() => expect(calendarUpdateCalls.count).toBe(2));
    });
    it('edits the time window and prerequisite from the action modal (issue #98)', async () => {
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
        }),
      ]);
      nextActionsRef.current = [
        { id: 'action-window', title: '写需求文档', status: 'open' },
        { id: 'dep-1', title: '准备评审材料', status: 'open' },
        // Already depends on the edited action: choosing it would close a
        // cycle, so it must not be offered.
        { id: 'cycle-1', title: '循环候选', status: 'open', dependsOnId: 'action-window' },
      ];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '开启时间段' }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: /时间段开始/ }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: '小时 09' }));
      fireEvent.press(screen.getByRole('button', { name: '分钟 00' }));
      fireEvent.press(screen.getByRole('button', { name: '确定' }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: /时间段结束/ }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: '小时 10' }));
      fireEvent.press(screen.getByRole('button', { name: '分钟 00' }));
      fireEvent.press(screen.getByRole('button', { name: '确定' }));
      await flushRenders();

      // The dependency list loaded from `listNextActions`; the edited action
      // itself and a candidate that already depends on it are not offered.
      expect(screen.queryByRole('button', { name: '依赖：写需求文档' })).toBeNull();
      expect(screen.queryByRole('button', { name: '依赖：循环候选' })).toBeNull();
      fireEvent.press(screen.getByRole('button', { name: '依赖：准备评审材料' }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(updateCalls.count).toBe(1));
      expect(updateCalls.actions[0]).toMatchObject({
        id: 'action-window',
        windowStart: '09:00',
        windowEnd: '10:00',
        dependsOnId: 'dep-1',
      });
      expect(
        (updateCalls.actions[0] as { windowDays?: number[] }).windowDays,
      ).toBeUndefined();
      const fields = updateCalls.windowFields[0] as Record<string, unknown>;
      expect(fields.dependsOnId).toBe('dep-1');
      expect(fields.windowStart).toBe('09:00');
      expect(fields.windowEnd).toBe('10:00');
      // Untouched days are omitted so they keep whatever the row now holds.
      expect('windowDays' in fields).toBe(false);
    });

    it('a failed candidate read keeps the stored dependency when only the title changes (issue #98 review)', async () => {
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
          dependsOnId: 'cal-1',
          dependencyDone: true,
        }),
      ]);
      nextActionsRef.current = [{ id: 'action-window', title: '写需求文档', status: 'open' }];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());

      dependencyRead.failNext = true;
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();
      await waitFor(() =>
        expect(screen.getByText('无法读取可依赖的行动，现有依赖保持不变。')).toBeTruthy(),
      );

      fireEvent.changeText(
        screen.getByPlaceholderText('下一步行动（具体的、单步的）'),
        '写需求文档（改标题）',
      );
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(updateCalls.count).toBe(1));
      const fields = updateCalls.windowFields[0] as Record<string, unknown>;
      expect('dependsOnId' in fields).toBe(false);
    });

    it('keeps a calendar/habit prerequisite that is not in the candidate list (issue #98 review)', async () => {
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
          dependsOnId: 'cal-1',
          dependencyDone: true,
        }),
      ]);
      nextActionsRef.current = [{ id: 'action-window', title: '写需求文档', status: 'open' }];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      await waitFor(() =>
        expect(
          screen.getByText('当前依赖不在可选列表中（可能是已完成的日历或习惯），保持不变。'),
        ).toBeTruthy(),
      );
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();
      await waitFor(() => expect(updateCalls.count).toBe(1));
      expect('dependsOnId' in (updateCalls.windowFields[0] as Record<string, unknown>)).toBe(false);

      // "无依赖" is the explicit clear path for a dependency the list cannot show.
      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '依赖：无依赖' })).toBeTruthy(),
      );
      fireEvent.press(screen.getByRole('button', { name: '依赖：无依赖' }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(updateCalls.count).toBe(2));
      const cleared = updateCalls.windowFields[1] as Record<string, unknown>;
      expect('dependsOnId' in cleared).toBe(true);
      expect(cleared.dependsOnId).toBeUndefined();
    });

    it('a single-sided stored window does not block a title-only save (issue #98 review)', async () => {
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
          windowStart: '00:00',
        }),
      ]);
      nextActionsRef.current = [{ id: 'action-window', title: '写需求文档', status: 'open' }];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();

      expect(
        screen.queryByText('时间窗口需要完整的起止时间，且开始早于结束。'),
      ).toBeNull();
      fireEvent.changeText(
        screen.getByPlaceholderText('下一步行动（具体的、单步的）'),
        '写需求文档（改标题）',
      );
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();
      await waitFor(() => expect(updateCalls.count).toBe(1));
      const fields = updateCalls.windowFields[0] as Record<string, unknown>;
      expect('windowStart' in fields).toBe(false);
      expect('windowEnd' in fields).toBe(false);

      // Editing the time range turns validation back on: the missing end
      // time now blocks the save.
      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: /时间段开始/ }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: '小时 10' }));
      fireEvent.press(screen.getByRole('button', { name: '分钟 00' }));
      fireEvent.press(screen.getByRole('button', { name: '确定' }));
      await flushRenders();
      expect(
        screen.getByText('时间窗口需要完整的起止时间，且开始早于结束。'),
      ).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();
      expect(updateCalls.count).toBe(1);
    });

    it('shows the mapped cycle error and retries after changing the prerequisite (issue #98 review)', async () => {
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
        }),
      ]);
      nextActionsRef.current = [
        { id: 'action-window', title: '写需求文档', status: 'open' },
        { id: 'dep-1', title: '准备评审材料', status: 'open' },
        { id: 'dep-2', title: '整理会议纪要', status: 'open' },
      ];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() => expect(screen.getByText('写需求文档')).toBeTruthy());

      fireEvent.press(screen.getByRole('button', { name: '更多操作：写需求文档' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '编辑行动' })).toBeTruthy());
      fireEvent.press(screen.getByRole('button', { name: '编辑行动' }));
      await flushRenders();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '依赖：准备评审材料' })).toBeTruthy(),
      );
      fireEvent.press(screen.getByRole('button', { name: '依赖：准备评审材料' }));
      await flushRenders();

      // The transaction rejects the race-written cycle; the modal must show
      // the Chinese copy for the typed code and stay open for a retry.
      updateCalls.failNext = new ValidationNextdoError(
        'action.dependency-cycle',
        'This prerequisite would create a dependency cycle',
      );
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();
      await waitFor(() =>
        expect(
          screen.getByText('这个前置行动会与当前行动形成循环依赖，请换一个'),
        ).toBeTruthy(),
      );
      expect(screen.getByText('编辑行动')).toBeTruthy();

      fireEvent.press(screen.getByRole('button', { name: '依赖：整理会议纪要' }));
      await flushRenders();
      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(updateCalls.count).toBe(2));
      const retried = updateCalls.windowFields[1] as Record<string, unknown>;
      expect(retried.dependsOnId).toBe('dep-2');
      await waitFor(() => expect(screen.queryByText('编辑行动')).toBeNull());
    });

    it('clears the window and dependency back to unrestricted (issue #98)', async () => {
      // Exclude today from the day mask so the action is deterministically
      // filtered and reachable only through the filtered-list edit entry.
      const today = new Date().getDay();
      const mask = [0, 1, 2, 3, 4, 5, 6].filter((day) => day !== today);
      const todayLabel = ['日', '一', '二', '三', '四', '五', '六'][today];
      setPool([
        nextAction({
          id: 'action-window',
          title: '写需求文档',
          estMinutes: 30,
          value: 3,
          windowStart: '09:00',
          windowEnd: '10:00',
          windowDays: mask,
          dependsOnId: 'dep-1',
          // The prerequisite is already done, so only the window hides it.
          dependencyDone: true,
        }),
      ]);
      nextActionsRef.current = [
        { id: 'action-window', title: '写需求文档', status: 'open' },
        { id: 'dep-1', title: '准备评审材料', status: 'open' },
      ];
      renderRouter('app', { initialUrl: '/(tabs)/now' });
      await flushRenders();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '编辑行动：写需求文档' })).toBeTruthy(),
      );

      fireEvent.press(screen.getByRole('button', { name: '编辑行动：写需求文档' }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '关闭时间段' }));
      fireEvent.press(screen.getByRole('button', { name: '依赖：无依赖' }));
      // The stored mask excludes today only; add it back for all 7 days.
      fireEvent.press(screen.getByRole('button', { name: `周${todayLabel}` }));
      await flushRenders();

      fireEvent.press(screen.getByRole('button', { name: '保存修改' }));
      await flushRenders();

      await waitFor(() => expect(updateCalls.count).toBe(1));
      const saved = updateCalls.actions[0] as {
        windowStart?: string;
        windowEnd?: string;
        windowDays?: number[];
        dependsOnId?: string;
      };
      expect(saved.windowStart).toBeUndefined();
      expect(saved.windowEnd).toBeUndefined();
      expect(saved.windowDays).toBeUndefined();
      expect(saved.dependsOnId).toBeUndefined();
    });
  });
});
