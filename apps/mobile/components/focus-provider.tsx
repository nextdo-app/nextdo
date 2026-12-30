import { createContext, type ReactNode } from 'react';
import { useFocusRuntime } from '@/hooks/use-focus-runtime';
import { FocusDesktopBridge } from './focus-desktop-bridge';
import { FocusPreferencesContext, useDeviceFocusPreferences } from '@/hooks/use-focus-preferences';

export const FocusContext = createContext<ReturnType<typeof useFocusRuntime> | null>(null);

export function FocusProvider({ children }: { children: ReactNode }) {
  const focus = useFocusRuntime();
  const preferences = useDeviceFocusPreferences();
  return (
    <FocusPreferencesContext.Provider value={preferences}>
      <FocusContext.Provider value={focus}>
        <FocusDesktopBridge focus={focus} enabled={preferences.island} />
        {children}
      </FocusContext.Provider>
    </FocusPreferencesContext.Provider>
  );
}
