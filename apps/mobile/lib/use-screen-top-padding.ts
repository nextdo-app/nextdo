/**
 * Top padding of a primary screen. Phones sit just under the status bar
 * (safe-area inset + a little air); the desktop shell has no status bar,
 * so the title gets a real top margin instead of touching the window edge.
 */
import { useAppInsets } from '@/lib/use-app-insets';
import { useIsDesktop } from '@/lib/use-is-desktop';

const PHONE_MIN_TOP = 16;
const PHONE_EXTRA_TOP = 8;
const DESKTOP_TOP = 36;

export function useScreenTopPadding(): number {
  const insets = useAppInsets();
  const isDesktop = useIsDesktop();
  return isDesktop
    ? Math.max(insets.top, DESKTOP_TOP)
    : Math.max(insets.top + PHONE_EXTRA_TOP, PHONE_MIN_TOP);
}
