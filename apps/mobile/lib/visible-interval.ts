import { AppState, Platform } from 'react-native';

type EventHost = {
  addEventListener?: (event: string, callback: () => void) => void;
  removeEventListener?: (event: string, callback: () => void) => void;
};

export function isPresentationHidden() {
  if (Platform.OS !== 'web') return AppState.currentState === 'background';
  const host = globalThis as { document?: { visibilityState?: string } };
  return host.document?.visibilityState === 'hidden';
}

/** For presentation only. Deadlines and notification delivery must run even when hidden. */
export function startVisibleInterval(refresh: () => void, ms: number, refreshOnFocus = false) {
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  function start() {
    if (timer === undefined) timer = setInterval(refresh, ms);
  }
  if (Platform.OS === 'web') {
    const host = globalThis as EventHost & { document?: EventHost };
    const doc = host.document;
    function resume() {
      if (isPresentationHidden()) return stop();
      start();
      refresh();
    }
    if (!isPresentationHidden()) start();
    doc?.addEventListener?.('visibilitychange', resume);
    if (refreshOnFocus) host.addEventListener?.('focus', resume);
    return () => {
      stop();
      doc?.removeEventListener?.('visibilitychange', resume);
      if (refreshOnFocus) host.removeEventListener?.('focus', resume);
    };
  }
  if (AppState.currentState !== 'background') start();
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') stop();
    if (state === 'active') {
      start();
      refresh();
    }
  });
  return () => {
    stop();
    subscription.remove();
  };
}
