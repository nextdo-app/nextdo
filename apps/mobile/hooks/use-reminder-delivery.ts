/**
 * The reminder delivery hook (task 09-30 design §5) — mounted ONCE at the
 * root layout (inside the PowerSync provider, via the `<ReminderDelivery/>`
 * null component):
 *
 *   mount       → adapter.init (foreground handler + channels + click
 *                 listener) → first reconcile
 *   data change → powersync.onChange on the 5 reminder-relevant tables
 *                 (local writes AND sync inflow) → 1 s coalescing →
 *                 reconcile
 *   foreground  → native AppState 'active' / webview 'focus' → reconcile
 *                 (AC2: after OS-persisted scheduling this is drift
 *                 protection, not the primary trigger)
 *   tauri/web   → one deadline for the next reminder, even while hidden;
 *                 only unsuccessful deliveries retry within the grace window
 *
 * The reconcile itself is PURE (`lib/reminders/reminder-scheduler.ts`,
 * unit-tested); this hook is only the wiring.
 *
 * Concurrency: every trigger enqueues onto ONE promise chain (the queue
 * ref) — at most one reconcile runs at a time, and the operations are
 * idempotent (list pending → schedule the missing, AC7), so
 * start / foreground churn never duplicates a schedule.
 *
 * Clock: the reconcile reads a FRESH Date at run time — the delivery
 * engine's own clock. This is the sanctioned exception to
 * hook-guidelines Rule 4 (which governs UI derivations from watch data):
 * in-session deadlines need sub-minute accuracy that the minute-granular
 * app clock cannot provide, and a snooze written 59 s after the last
 * minute tick must still schedule. The engine still receives `now` as a
 * parameter (the rule's real requirement).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { usePowerSync } from '@powersync/react';
import {
  completeAction,
  listScheduledReminders,
  skipAction,
  snoozeAction,
  wrapDb,
} from '@nextdo/db';
import { logger } from '@nextdo/core';
import { getDeliveryAdapter, type ReminderPermissionState } from '@/lib/reminders/adapters';
import { postDebugLog } from '@/lib/reminders/debug-log';
import { inlineSnoozeTarget, type ReminderInlineAction } from '@/lib/reminders/inline-actions';
import { errorMessage } from '@/lib/error-messages';
import { getCalendarPermission } from '@/lib/calendar-sync';
import { calendarOwnsReminderDelivery } from '@/lib/calendar-sync/reminder-plan';
import { computeReconcile, nextReminderDeadline } from '@/lib/reminders/reminder-scheduler';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  loadNotificationSettings,
  subscribeToNotificationSettings,
} from '@/lib/notification-settings';

/** The tables whose rows feed `listScheduledReminders` or its title joins
 *  (design §5.2 — the onChange watchlist). */
const WATCHED_TABLES = ['reminders', 'next_actions', 'calendar_actions', 'habit_days', 'habits'];

/** Design §3: coalesce dense onChange bursts (a sync inflow touches every
 *  table at once). */
const ON_CHANGE_DEBOUNCE_MS = 1000;

// Bound drift after sleep / wall-clock changes (PRD R3). While a reminder is
// pending, only compare timestamps; do not query SQLite or call the shell.
const CLOCK_CHECK_MS = 30_000;

/** R4: a notification tap lands on the Now tab. */
const NOW_TAB_ROUTE = '/(tabs)/now';

export interface UseReminderDeliveryResult {
  /** The current OS permission state (null until the first read resolves)
   *  — exported for completeness; the Settings screen uses
   *  `useReminderPermission` (its own fresh read) instead. */
  permission: ReminderPermissionState | null;
  /** Issue #99: the last inline action's failure, ready to display (null
   *  when the last action succeeded / none ran). */
  actionNotice: string | null;
  dismissActionNotice: () => void;
}

export function useReminderDelivery(): UseReminderDeliveryResult {
  const powersync = usePowerSync();
  const router = useRouter();
  const db = useMemo(() => wrapDb(powersync), [powersync]);
  const adapter = getDeliveryAdapter();
  const [permission, setPermission] = useState<ReminderPermissionState | null>(null);
  // Issue #99: the last inline action's failure (null = none / last succeeded).
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const dismissActionNotice = useCallback(() => {
    setActionNotice(null);
  }, []);

  // The router identity is not stable across renders — the init callback
  // must not depend on it (the effect would re-run needlessly).
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  // The reconcile queue: one promise chain, at most one reconcile in
  // flight (design §3 — "reconcile 走单条 promise 链").
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  // The in-app master switch (issue #24 R2). Held in a ref so a reconcile
  // queued by a poke reads the value AT RUN TIME, not the render-time closure.
  const masterEnabledRef = useRef(DEFAULT_NOTIFICATION_SETTINGS.masterEnabled);
  // Issue #63: `calendar` means the system calendar is the notifier — the
  // app must then hold NO pending notification, or the user is told twice.
  const reminderChannelRef = useRef(DEFAULT_NOTIFICATION_SETTINGS.reminderChannel);
  // The stored switch must be read BEFORE any reconcile (see the mount
  // effect). Web delivers immediately, so an early onChange poke with the
  // default ON while the user's stored value is OFF would be an audible
  // mistake — gate every trigger until the load settles.
  const settingsReadyRef = useRef(false);

  const wake = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runReconcile = useCallback(function reconcile(): Promise<unknown> {
    if (!settingsReadyRef.current) return Promise.resolve();
    const mode = adapter.platform;
    function arm(deadline: number | null) {
      if (mode === 'native' || !settingsReadyRef.current) return;
      clearTimeout(wake.current);
      if (deadline === null || !masterEnabledRef.current) return;
      const target = deadline;
      function check() {
        const remaining = target - new Date().getTime();
        if (remaining <= 0) {
          void reconcile();
        } else {
          wake.current = setTimeout(check, Math.min(remaining, CLOCK_CHECK_MS));
        }
      }
      check();
    }
    queueRef.current = queueRef.current
      .then(async () => {
        if (!settingsReadyRef.current) return;
        if (mode !== 'native' && !masterEnabledRef.current) {
          arm(null);
          return;
        }
        const rows = await listScheduledReminders(db);
        const pendingIds = await adapter.listPendingIds();
        const sessionContext = adapter.sessionContext?.();
        // Skip the EventKit IPC probe for the usual app notification channel.
        const permission = reminderChannelRef.current === 'calendar' && mode !== 'web'
          ? await getCalendarPermission()
          : null;
        if (!settingsReadyRef.current) return;
        const calendarOwnsDelivery = calendarOwnsReminderDelivery({
          platform: mode,
          channel: reminderChannelRef.current,
          permission,
        });
        const now = new Date();
        const output = computeReconcile({
          mode,
          enabled: masterEnabledRef.current && !calendarOwnsDelivery,
          now,
          rows,
          pendingIds,
          ...(sessionContext !== undefined
            ? { firedIds: sessionContext.firedIds, sessionStart: sessionContext.sessionStart }
            : {}),
        });
        // Field diagnostics for the desktop delivery path (no-op outside
        // the release loopback origin — see lib/reminders/debug-log).
        postDebugLog({
          kind: 'reconcile',
          platform: adapter.platform,
          now: new Date().toISOString(),
          rows: rows.length,
          toSchedule: output.toSchedule.length,
          toCancel: output.toCancel.length,
          toFireNow: output.toFireNow.map((item) => item.row.id),
        });
        if (output.toSchedule.length > 0 || output.toCancel.length > 0 || output.toFireNow.length > 0) {
          await adapter.apply(output);
        }
        if (mode !== 'native') {
          // Re-read the session set after apply: failed sends remain eligible.
          arm(nextReminderDeadline(rows, now, adapter.sessionContext?.().firedIds));
        }
      })
      .catch((error: unknown) => {
        arm(new Date().getTime() + CLOCK_CHECK_MS);
        // A failed reconcile is retried by the NEXT trigger (onChange /
        // foreground / tick) — the adapter operations are individually
        // idempotent, so nothing is left half-applied in a harmful way.
        logger.warn(
          'reminder reconcile failed',
          error instanceof Error ? error : new Error(String(error)),
        );
      });
    return queueRef.current;
  }, [db, adapter]);

  /**
   * Issue #99: run a notification's inline action through the same
   * transaction the screen uses. Serialized on the reconcile queue so the
   * write and the follow-up reconcile (triggered by the table change)
   * cannot interleave. A failure is surfaced in-app — the notification is
   * already gone, so silence would be the only alternative.
   */
  const runInlineAction = useCallback(
    (action: ReminderInlineAction): void => {
      queueRef.current = queueRef.current.then(async () => {
        try {
          const now = new Date();
          if (action.kind === 'complete') {
            await completeAction(db, {
              actionKind: action.actionKind,
              actionId: action.actionId,
              now,
            });
          } else if (action.kind === 'snooze') {
            await snoozeAction(db, {
              actionKind: action.actionKind,
              actionId: action.actionId,
              snoozedUntil: inlineSnoozeTarget(now),
              now,
            });
          } else {
            await skipAction(db, {
              actionKind: action.actionKind,
              actionId: action.actionId,
              now,
            });
          }
          setActionNotice(null);
        } catch (error) {
          logger.warn(
            'notification inline action failed',
            error instanceof Error ? error : new Error(String(error)),
          );
          setActionNotice(errorMessage(error));
        }
      });
    },
    [db],
  );

  // Mount: init the adapter (handler + channels + listeners), run the
  // first reconcile, read the permission.
  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        await adapter.init({
          onNotificationOpened: (route) => {
            // Issue #60: a focus notification carries its own deep link; a
            // reminder has none and lands on the Now tab (R4).
            routerRef.current.replace((route ?? NOW_TAB_ROUTE) as Href);
          },
          onNotificationAction: runInlineAction,
        });
      } catch (error) {
        // init failure (e.g. a channel error on a weird ROM) must not
        // brick the app — delivery degrades, the rest of the app runs.
        logger.warn(
          'reminder delivery init failed',
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      if (disposed) return;
      // Load the in-app master switch BEFORE the first reconcile: with the
      // switch off, scheduling and immediately withdrawing would leave the OS
      // briefly holding a notification the user has switched off (R2).
      try {
        const settings = await loadNotificationSettings();
        if (disposed) return;
        masterEnabledRef.current = settings.masterEnabled;
        reminderChannelRef.current = settings.reminderChannel;
        // Issue #92 review: the in-session adapters (web) must see the
        // switch AT THE MOMENT they call the browser API, not only when the
        // reconcile output was produced — a flip during the service-worker
        // wait must suppress the send.
        adapter.setDeliveryEnabled?.(settings.masterEnabled);
        // Issue #54: the adapter needs the sound preferences before it arms
        // anything (the silent channel / `sound: false` live there).
        await adapter.setSoundPreferences?.({
          enabled: settings.reminderSoundEnabled,
          tone: settings.soundTone,
        });
      } catch (error) {
        // Keep the default (ON) — a preference-read failure must never stop
        // delivery.
        logger.warn(
          'notification settings read failed',
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      // Every trigger below is gated on this flag; the mount reconcile (and
      // any later poke) is the first chance to act on the stored switch.
      if (disposed) return;
      settingsReadyRef.current = true;
      void runReconcile();
      void adapter
        .permission()
        .then((state) => {
          if (!disposed) setPermission(state);
        })
        .catch(() => undefined);
    })();
    return () => {
      disposed = true;
      settingsReadyRef.current = false;
      clearTimeout(wake.current);
      adapter.dispose();
    };
  }, [adapter, runReconcile, runInlineAction]);

  // Data changes (local writes + sync inflow) — coalesced (design §5.2).
  // Every platform consumes this now: web delivery is foreground-only but a
  // new/changed reminder must still be reconciled immediately.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const dispose = powersync.onChange(
      {
        onChange: () => {
          // Bound the wait even if sync keeps emitting changes continuously.
          if (timer !== null) return;
          timer = setTimeout(() => {
            timer = null;
            void runReconcile();
          }, ON_CHANGE_DEBOUNCE_MS);
        },
      },
      { tables: WATCHED_TABLES },
    );
    return () => {
      if (timer !== null) clearTimeout(timer);
      dispose();
    };
  }, [powersync, runReconcile, adapter]);

  // Foreground return (AC2 drift protection): native AppState 'active' /
  // webview 'focus'. Plain web uses the same window focus event.
  useEffect(() => {
    if (Platform.OS === 'web') {
      const host = globalThis as {
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
      const onFocus = (): void => {
        void runReconcile();
      };
      const doc = (globalThis as { document?: typeof host & { visibilityState?: string } }).document;
      const onVisible = () => {
        if (doc?.visibilityState === 'visible') onFocus();
      };
      doc?.addEventListener?.('visibilitychange', onVisible);
      host.addEventListener?.('focus', onFocus);
      return () => {
        doc?.removeEventListener?.('visibilitychange', onVisible);
        host.removeEventListener?.('focus', onFocus);
      };
    }
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void runReconcile();
    });
    return () => {
      subscription.remove();
    };
  }, [adapter, runReconcile]);

  // The in-app master switch (issue #24 R2) and the sound preferences
  // (issue #54): follow the stored preference and re-reconcile on every
  // change — that pass is what withdraws an armed OS schedule the moment the
  // switch goes off, and re-arms on the right channel after a sound change.
  useEffect(() => {
    return subscribeToNotificationSettings((settings) => {
      masterEnabledRef.current = settings.masterEnabled;
      if (!settings.masterEnabled) clearTimeout(wake.current);
      reminderChannelRef.current = settings.reminderChannel;
      // Issue #92 review: the live gate must flip synchronously, BEFORE the
      // async sound-preferences work — an apply already awaiting the
      // service worker checks it right before sending.
      adapter.setDeliveryEnabled?.(settings.masterEnabled);
      settingsReadyRef.current = true;
      void Promise.resolve(
        adapter.setSoundPreferences?.({
          enabled: settings.reminderSoundEnabled,
          tone: settings.soundTone,
        }),
      ).then(() => runReconcile());
    });
  }, [adapter, runReconcile]);

  return { permission, actionNotice, dismissActionNotice };
}
