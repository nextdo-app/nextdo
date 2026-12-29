import { useEffect, useState } from 'react';
import { startVisibleInterval } from '@/lib/visible-interval';

const subscribers = new Set<(now: Date) => void>();
let stopClock: (() => void) | undefined;

function tick() {
  const now = new Date();
  for (const update of subscribers) update(now);
}

/** One minute timer and one set of lifecycle listeners per window, regardless of hook count. */
export function useAppClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    subscribers.add(setNow);
    stopClock ??= startVisibleInterval(tick, 60_000, true);
    return () => {
      subscribers.delete(setNow);
      if (!subscribers.size) {
        stopClock?.();
        stopClock = undefined;
      }
    };
  }, []);
  return now;
}
