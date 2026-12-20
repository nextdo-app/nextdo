/**
 * Web-only document styles the component classes cannot express: text
 * rendering, selection color, thin warm scrollbars and the keyboard focus
 * ring. Injected at runtime because the web build's `output: "single"`
 * never renders `app/+html.tsx` (scripts/post-export-web.mjs owns the
 * static index.html), and this way the dev server shows the same result.
 *
 * Native runtimes have no `document`; the call is a no-op there.
 */
import { colors } from '@nextdo/ui';

const STYLE_ELEMENT_ID = 'nextdo-web-polish';

export const WEB_POLISH_CSS = `
body {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
  -webkit-tap-highlight-color: transparent;
}
::selection { background-color: rgba(200, 90, 23, 0.18); }
* {
  scrollbar-width: thin;
  scrollbar-color: rgba(113, 107, 100, 0.28) transparent;
}
*::-webkit-scrollbar { width: 10px; height: 10px; }
*::-webkit-scrollbar-track { background: transparent; }
*::-webkit-scrollbar-thumb {
  background-color: rgba(113, 107, 100, 0.25);
  border-radius: 999px;
  border: 3px solid transparent;
  background-clip: content-box;
}
*::-webkit-scrollbar-thumb:hover { background-color: rgba(113, 107, 100, 0.42); }
input::placeholder, textarea::placeholder {
  color: ${colors.faint};
  opacity: 1;
}
.dark input::placeholder, .dark textarea::placeholder {
  color: ${colors.faintDark};
  opacity: 1;
}
input:focus, textarea:focus { outline: none; }
[aria-disabled="true"], button:disabled {
  cursor: not-allowed;
}
[role="button"]:focus-visible, [role="link"]:focus-visible, [role="switch"]:focus-visible,
[role="tab"]:focus-visible, button:focus-visible, a:focus-visible {
  outline: 2px solid rgba(200, 90, 23, 0.55);
  outline-offset: 2px;
}
`;
interface StyleDocument {
  getElementById(id: string): unknown;
  createElement(tag: 'style'): { id: string; textContent: string | null };
  head: { appendChild(node: unknown): void };
}

/** Adds the style element once; later calls (fast refresh) are no-ops. */
export function installWebPolishStyles(): void {
  const doc = (globalThis as { document?: StyleDocument }).document;
  if (doc === undefined || doc.getElementById(STYLE_ELEMENT_ID) !== null) return;
  const style = doc.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = WEB_POLISH_CSS;
  doc.head.appendChild(style);
}
