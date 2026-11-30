/**
 * Desktop detection for the Web / Tauri surface (design.md §4.1).
 *
 * The app is one codebase for phones and the desktop shell, and every
 * viewport keeps the same bottom tab bar. These breakpoints only widen the
 * page (32px side padding) — the Now tab's right rail needs more room and
 * starts at `WIDE_DESKTOP_MIN_WIDTH`.
 *
 * `Platform.OS === 'web'` keeps native phones and tablets on the phone
 * layout even when a tablet is wide. The Tauri shell loads the web build,
 * so it follows the same rules.
 */
import { Platform, useWindowDimensions } from 'react-native';

export const DESKTOP_MIN_WIDTH = 1024;
export const WIDE_DESKTOP_MIN_WIDTH = 1280;

export function useIsDesktop(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= DESKTOP_MIN_WIDTH;
}

export function useIsWideDesktop(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= WIDE_DESKTOP_MIN_WIDTH;
}
