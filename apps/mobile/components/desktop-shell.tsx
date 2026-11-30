/**
 * Desktop shell (design.md §Layout): navigation rail + the router stack.
 *
 * Wraps the root `<Stack>` so the rail survives navigation into secondary
 * screens (Clarify, Focus, project detail, …) — the desktop surface should
 * not lose its navigation when the user opens an item. On phones and
 * tablets the shell is transparent: the tab layout keeps the bottom bar.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { DesktopSidebar } from '@/components/desktop-sidebar';
import { useIsDesktop } from '@/lib/use-is-desktop';

export function DesktopShell({ children }: { children: ReactNode }) {
  const isDesktop = useIsDesktop();
  // Keep the wrapper structure stable across a resize: only the rail appears
  // or disappears. Swapping between a fragment and a View remounts the
  // router stack and loses the current route.
  return (
    <View className="flex-1 flex-row bg-canvas dark:bg-canvas-dark">
      {isDesktop ? <DesktopSidebar /> : null}
      <View className="min-w-0 flex-1">{children}</View>
    </View>
  );
}
