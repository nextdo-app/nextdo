import { useCallback, useEffect, useRef, useState } from 'react';

type Mode = 'collapsed' | 'preview' | 'pinned';

/** Delay fly-by hovers. A click keeps the panel open until a second click or Escape. */
export function useIslandExpansion() {
  const [mode, setMode] = useState<Mode>('collapsed');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const collapse = useCallback(() => {
    cancel();
    setMode('collapsed');
  }, [cancel]);

  useEffect(() => {
    const host = (
      globalThis as {
        window?: {
          addEventListener?: (type: string, listener: (event: { key: string }) => void) => void;
          removeEventListener?: (type: string, listener: (event: { key: string }) => void) => void;
        };
      }
    ).window;
    const escape = (event: { key: string }) => {
      if (event.key === 'Escape') collapse();
    };
    host?.addEventListener?.('keydown', escape);
    return () => {
      cancel();
      host?.removeEventListener?.('keydown', escape);
    };
  }, [cancel, collapse]);

  return {
    expanded: mode !== 'collapsed',
    preview: mode === 'preview',
    collapse,
    toggle() {
      cancel();
      setMode((current) => (current === 'pinned' ? 'collapsed' : 'pinned'));
    },
    enter() {
      cancel();
      if (mode === 'collapsed') timer.current = setTimeout(() => setMode('preview'), 220);
    },
    leave() {
      cancel();
      if (mode === 'preview') timer.current = setTimeout(collapse, 350);
    },
  };
}
