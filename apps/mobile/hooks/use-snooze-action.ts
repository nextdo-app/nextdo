/**
 * Snooze mutation hook (Now screen's [稍后] sheet, project detail rows):
 * delegates to the packages/db `snoozeAction` transaction (snoozedUntil +
 * reminder row + skip-counter reset — all inside the db transaction).
 * `now` from the single app clock (hook-guidelines Rule 4). Resolves
 * `true` on success / `false` on failure (the review submit sequences on
 * the boolean so a failure stops the sequence).
 */
import { useCallback, useMemo, useState } from 'react';
import { usePowerSync } from '@powersync/react';
import { cancelSnooze, snoozeAction, wrapDb, type ActionKind } from '@nextdo/db';
import { logger, NextdoError } from '@nextdo/core';
import { maybeRequestNotificationPermission } from '@/lib/reminders/permission';
import { errorMessage } from '@/lib/error-messages';
import { useAppClock } from './use-app-clock';

export interface SnoozeArgs {
  actionKind: ActionKind;
  actionId: string;
  /** The snooze target (device-local Date from lib/snooze-options). */
  snoozedUntil: Date;
  expectedUntil?: string;
}

type RestoreArgs = Pick<SnoozeArgs, 'actionKind' | 'actionId'> & { expectedUntil: string };

export interface UseSnoozeActionResult {
  restore: (args: RestoreArgs) => Promise<boolean>;
  snooze: (args: SnoozeArgs) => Promise<boolean>;
  error: string | null;
}

export function useSnoozeAction(): UseSnoozeActionResult {
  const powersync = usePowerSync();
  const db = useMemo(() => wrapDb(powersync), [powersync]);
  const now = useAppClock();
  const [error, setError] = useState<string | null>(null);

  const snooze = useCallback(
    async (args: SnoozeArgs): Promise<boolean> => {
      try {
        await snoozeAction(db, { ...args, now });
        setError(null);
        // Contextual permission ask (D4 / R5): the snooze just created a
        // reminder row — this is the FIRST time the device needs to
        // deliver one. Fire-and-forget: a denial never blocks the snooze
        // (the row exists; delivery is just skipped until granted).
        void maybeRequestNotificationPermission();
        return true;
      } catch (err: unknown) {
        logger.error('snooze action failed', err instanceof Error ? err : new Error(String(err)));
        setError(err instanceof NextdoError ? errorMessage(err) : '提醒时间未保存，请重试');
        return false;
      }
    },
    [db, now],
  );

  const restore = useCallback(
    async (args: RestoreArgs): Promise<boolean> => {
      try {
        await cancelSnooze(db, { ...args, now });
        setError(null);
        return true;
      } catch (err: unknown) {
        logger.error('cancel snooze failed', err instanceof Error ? err : new Error(String(err)));
        setError(err instanceof NextdoError ? errorMessage(err) : '恢复失败，请重试');
        return false;
      }
    },
    [db, now],
  );

  return { snooze, restore, error };
}
