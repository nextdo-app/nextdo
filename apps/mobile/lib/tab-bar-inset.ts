/**
 * Horizontal inset for the bottom tab bar's items.
 *
 * Every main tab renders its content in a `max-w-6xl` (72rem) column inside
 * `px-4 lg:px-8` page padding. From the `lg` width up, the tab bar keeps its
 * full-width background, but its five items sit inside that same column so
 * they line up with the page content instead of spreading across the window.
 * Below `lg` the bar keeps its own 8pt edge (phones, narrow windows).
 */
import { DESKTOP_MIN_WIDTH } from './use-is-desktop';

/** `max-w-6xl` — the shared main tab content width. */
export const CONTENT_MAX_WIDTH = 1152;
/** `lg:px-8` — the page side padding from the `lg` width up. */
export const CONTENT_SIDE_PADDING_LG = 32;

/** Left/right inset that aligns the tab items with the content column (0 below `lg`). */
export function tabBarColumnInset(windowWidth: number): number {
  if (windowWidth < DESKTOP_MIN_WIDTH) return 0;
  return Math.max((windowWidth - CONTENT_MAX_WIDTH) / 2, CONTENT_SIDE_PADDING_LG);
}
