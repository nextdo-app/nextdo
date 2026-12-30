import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createDeviceStorage } from '@/lib/device-storage';

type FocusMode = 'off' | 'timer' | 'island';
const MODE_KEY = 'nextdo.settings.focus-mode';
export const FocusPreferencesContext = createContext<ReturnType<typeof useDeviceFocusPreferences>>({
  enabled: false,
  island: false,
  loaded: false,
  saving: false,
  error: false,
  setMode: () => Promise.resolve(),
});

export function useFocusPreferences() {
  return useContext(FocusPreferencesContext);
}

export function useDeviceFocusPreferences() {
  const storage = useRef<ReturnType<typeof createDeviceStorage> | null>(null);
  const [mode, setStoredMode] = useState<FocusMode | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        storage.current ??= createDeviceStorage();
        const value = await storage.current.getItem(MODE_KEY);
        if (active) setStoredMode(value === 'timer' || value === 'island' ? value : 'off');
      } catch {
        if (active) setStoredMode('off');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setMode = useCallback(
    async (next: FocusMode) => {
      if (saving || mode === null) return;
      setSaving(true);
      setError(false);
      try {
        storage.current ??= createDeviceStorage();
        await storage.current.setItem(MODE_KEY, next);
        setStoredMode(next);
      } catch {
        setError(true);
      } finally {
        setSaving(false);
      }
    },
    [mode, saving],
  );

  const island = mode === 'island';
  const enabled = island || mode === 'timer';
  return useMemo(
    () => ({ enabled, island, loaded: mode !== null, saving, error, setMode }),
    [enabled, island, mode, saving, error, setMode],
  );
}
