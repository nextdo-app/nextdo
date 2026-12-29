import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { useAppClock } from '@/hooks/use-app-clock';
import { useActionPool } from '@/hooks/use-action-pool';
import { useFocusDisplay } from '@/hooks/use-focus-display';
import type { FocusIslandSnapshot } from '@/lib/focus-island-contract';

const mockDb = {};
const mockRead = jest.fn(async () => ({}));
let mockChange = 0;
jest.mock('@powersync/react', () => ({
  usePowerSync: () => mockDb,
  useQuery: () => ({ data: mockChange }),
}));
jest.mock('@nextdo/db', () => ({
  wrapDb: () => mockDb,
  poolTriggerWatchQuery: () => ({}),
  queryEnginePool: () => mockRead(),
}));

describe('background presentation work', () => {
  const originalOS = Platform.OS;
  const host = globalThis as unknown as { document?: unknown };
  const originalDoc = host.document;
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: 'visible',
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  function visibility(state: string) {
    doc.visibilityState = state;
    act(() => { listeners.forEach((listener) => listener()); });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    host.document = doc;
    doc.visibilityState = 'visible';
    mockRead.mockClear();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    host.document = originalDoc;
    listeners.clear();
  });

  it('shares a minute timer, defers hidden reads and refreshes on return', async () => {
    // Async act also queues microtasks that Jest counts as timers. Match
    // the actual interval handles so we detect both duplication and leaks.
    const schedule = jest.spyOn(globalThis, 'setInterval');
    const cancel = jest.spyOn(globalThis, 'clearInterval');
    const first = renderHook(() => useAppClock());
    const second = renderHook(() => useActionPool(useAppClock()));
    await act(async () => {});
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(listeners.size).toBe(1);
    expect(mockRead).toHaveBeenCalledTimes(1);
    const initial = first.result.current;
    visibility('hidden');
    expect(cancel).toHaveBeenCalledWith(schedule.mock.results[0]?.value);
    mockChange++;
    second.rerender({});
    act(() => { jest.advanceTimersByTime(3_600_000); });
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(first.result.current).toBe(initial);
    visibility('visible');
    await act(async () => {});
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(first.result.current.getTime()).toBe(initial.getTime() + 3_600_000);
    first.unmount();
    expect(listeners.size).toBe(1);
    second.unmount();
    expect(listeners.size).toBe(0);
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledWith(schedule.mock.results[1]?.value);
  });

  it('catches up a hidden running timer and stops ticking when paused', () => {
    const start = jest.getTimerCount();
    const running: FocusIslandSnapshot = {
      generation: 'owner', revision: 1, sessionId: 'session', actionId: 'action',
      actionKind: 'next', title: 'Test', phase: 'running', startedAt: new Date().toISOString(),
      endedAt: null, plannedMinutes: 25, pausedSec: 0, pauseStartedAt: null,
      breakEndsAt: null, breakMinutes: null, isDark: false, busy: false, error: null,
    };
    const view = renderHook((value: FocusIslandSnapshot) => useFocusDisplay(value), {
      initialProps: running,
    });
    expect(view.result.current.clock).toBe('25:00');
    visibility('hidden');
    expect(jest.getTimerCount()).toBe(start);
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(view.result.current.clock).toBe('25:00');
    visibility('visible');
    expect(view.result.current.clock).toBe('24:00');
    view.rerender({ ...running, phase: 'paused', pauseStartedAt: Date.now() });
    expect(jest.getTimerCount()).toBe(start);
    expect(listeners.size).toBe(0);
  });
});
