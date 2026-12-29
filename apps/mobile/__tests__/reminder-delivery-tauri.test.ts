/**
 * Integration test — the DESKTOP (tauri) delivery wiring
 * (hooks/use-reminder-delivery + lib/reminders/adapters/tauri): the
 * adapter is selected from `window.__TAURI_INTERNALS__` under
 * Platform.OS 'web', the deadline runs the reconcile, a past-within-
 * grace row reaches the `plugin:notification|notify` IPC command with
 * the right title/body, and the session dedupe keeps it from re-firing.
 * Also covers the hardening: a FAILED invoke is NOT marked delivered, so
 * the next tick retries within the grace window. Finally, the in-app
 * master switch (issue #24 R2): while it is off nothing is delivered, and
 * flipping it back on delivers on the poke's reconcile — not on a poll.
 *
 * Platform.OS is forced to 'web' AT RUNTIME for this file only (the
 * jest-expo preset default is iOS → the native adapter) — via
 * Object.defineProperty, because a whole-module jest.mock of
 * 'react-native' collides with the RN jest preset's component mocks
 * (circular require during mock construction). The adapter and the hook
 * both read Platform.OS at call/effect time, so the runtime flip lands.
 * The tauri plugin module is mocked (it is ESM and is stubbed out of the
 * native bundle anyway); the IPC bridge is faked on
 * `window.__TAURI_INTERNALS__` (the adapter's direct-invoke path — see
 * the module doc of adapters/tauri.ts for why sendNotification is
 * bypassed).
 *
 * NOTE: the tauri adapter's fired-id set is MODULE LEVEL and survives
 * `__resetDeliveryAdapterForTests` (dispose is a no-op there) — the tests
 * below use DISTINCT reminder ids for that reason.
 */
import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

const mockTauriInvoke = jest.fn(async (): Promise<undefined> => undefined);
jest.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: jest.fn(async () => true),
}));

const mockRouterReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockRouterReplace }),
}));

const mockPowersync = {
  onChange: () => () => undefined,
};
jest.mock('@powersync/react', () => ({
  usePowerSync: () => mockPowersync,
}));

const mockRowsRef: { current: Array<Record<string, unknown>> } = { current: [] };
jest.mock('@nextdo/db', () => ({
  wrapDb: () => ({}),
  settingsWatchQuery: () => ({
    compile: () => ({ sql: 'SELECT 1', parameters: [] }),
    execute: async () => [],
  }),
  setAppSetting: async () => undefined,
  listScheduledReminders: jest.fn(async () => mockRowsRef.current),
}));

import { useReminderDelivery } from '@/hooks/use-reminder-delivery';
import { __resetDeliveryAdapterForTests, getDeliveryAdapter } from '@/lib/reminders/adapters';
import {
  __setNotificationSettingsStoreForTests,
  DEFAULT_NOTIFICATION_SETTINGS,
  saveNotificationSettings,
  type NotificationSettings,
} from '@/lib/notification-settings';

const flush = async (): Promise<void> => {
  await act(async () => {});
};

/**
 * Delivery assertions count ONLY notify calls: the hook first asks the shell
 * whether an EventKit bridge exists (`calendar_supported`) before deciding who
 * owns delivery, and that probe travels the same IPC bridge.
 */
const notifyCalls = (): unknown[][] =>
  (mockTauriInvoke.mock.calls as unknown[][]).filter(
    ([command]) => command === 'plugin:notification|notify',
  );

/** The preference-store backend the delivery hook reads (issue #24 R2). */
function memoryStoreWith(patch: Partial<NotificationSettings>): {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
} {
  let raw: string | null = JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, ...patch });
  return {
    async getItem() {
      return raw;
    },
    async setItem(_key, value) {
      raw = value;
    },
  };
}

function seedPastRow(reminderId: string): void {
  mockRowsRef.current = [
    {
      id: reminderId,
      kind: 'next',
      actionId: 'a-1',
      firesAt: new Date(Date.now() - 60_000).toISOString(), // 1 min past → grace
      intensity: 'normal',
      title: '测试行动',
    },
  ];
}

describe('desktop (tauri) delivery wiring', () => {
  let originalOS: string;

  beforeEach(() => {
    jest.useFakeTimers();
    mockTauriInvoke.mockReset();
    mockTauriInvoke.mockImplementation(async () => undefined);
    // The Tauri shell marker + the raw IPC bridge (adapters/index.ts
    // detection + the adapter's direct notify invoke).
    (globalThis as { window?: unknown }).window = {
      __TAURI_INTERNALS__: { invoke: mockTauriInvoke },
    };
    // The module-singleton adapter survives across tests.
    __resetDeliveryAdapterForTests();
    // A working preference store at the default (switch ON, R4) — the cases
    // below are the only ones that flip it, and every mount starts clean.
    __setNotificationSettingsStoreForTests(memoryStoreWith(DEFAULT_NOTIFICATION_SETTINGS));
    // Flip the platform to the webview surface (see the module doc).
    originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
  });

  afterEach(() => {
    jest.useRealTimers();
    (globalThis as { window?: unknown }).window = undefined;
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  it('selects the tauri adapter under the tauri webview marker', () => {
    expect(getDeliveryAdapter().platform).toBe('tauri');
  });

  it('only sends diagnostics when the shell opts in on loopback', async () => {
    const host = globalThis as unknown as {
      __NEXTDO_NOTIFY_DEBUG__?: boolean;
      location?: { origin: string };
      fetch?: jest.Mock;
    };
    const previous = { location: host.location, fetch: host.fetch };
    const fetch = jest.fn(async () => undefined);
    host.location = { origin: 'http://127.0.0.1:52123' };
    host.fetch = fetch;
    try {
      mockRowsRef.current = [];
      const { unmount } = renderHook(() => useReminderDelivery());
      await flush();
      act(() => void jest.advanceTimersByTime(3_600_000));
      await flush();
      expect(fetch).not.toHaveBeenCalled();
      expect(mockTauriInvoke).not.toHaveBeenCalledWith('calendar_permission', expect.anything());
      unmount();
      host.__NEXTDO_NOTIFY_DEBUG__ = true;
      renderHook(() => useReminderDelivery());
      await flush();
      expect(fetch).toHaveBeenCalledWith('/__log', expect.objectContaining({ method: 'POST' }));
    } finally {
      delete host.__NEXTDO_NOTIFY_DEBUG__;
      Object.assign(host, previous);
    }
  });

  it('the mount reconcile delivers a past-within-grace row exactly once', async () => {
    seedPastRow('r-tick-1');
    renderHook(() => useReminderDelivery());
    await flush();

    // The FIRST reconcile (mount) already crosses fires_at → fires now.
    expect(notifyCalls()).toHaveLength(1);
    expect(mockTauriInvoke).toHaveBeenCalledWith('plugin:notification|notify', {
      options: {
        title: '稍后提醒',
        body: '测试行动',
      },
    });

    // Two more ticks (60 s): the session dedupe keeps it from re-firing.
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    expect(notifyCalls()).toHaveLength(1);
  });

  it('a failed send is retried by the next tick (not marked delivered)', async () => {
    seedPastRow('r-tick-2');
    mockTauriInvoke.mockRejectedValue(new Error('permission denied by OS'));
    renderHook(() => useReminderDelivery());
    await flush();

    expect(notifyCalls()).toHaveLength(1);

    // The next tick: still inside the 5 min grace window → retry.
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    await flush();
    expect(notifyCalls()).toHaveLength(2);
  });

  it('delivers nothing while the in-app master switch is off (issue #24 R2)', async () => {
    seedPastRow('r-switch-off');
    __setNotificationSettingsStoreForTests(
      memoryStoreWith({ masterEnabled: false }),
    );

    renderHook(() => useReminderDelivery());
    await flush();
    // The row is due — the app-level switch is the only thing stopping it.
    expect(notifyCalls()).toHaveLength(0);

    // …and the 30 s tick does not sneak one through either.
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    expect(notifyCalls()).toHaveLength(0);
  });

  it('delivers on the reconcile the switch-on poke triggers (即时生效)', async () => {
    seedPastRow('r-switch-on');
    __setNotificationSettingsStoreForTests(
      memoryStoreWith({ masterEnabled: false }),
    );

    renderHook(() => useReminderDelivery());
    await flush();
    expect(notifyCalls()).toHaveLength(0);

    // The Settings switch writes the preference; that poke is what re-runs the
    // reconcile — no polling, no restart.
    await act(async () => {
      await saveNotificationSettings({ masterEnabled: true });
    });
    await flush();

    expect(notifyCalls()).toHaveLength(1);
  });
});
