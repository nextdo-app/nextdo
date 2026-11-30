/**
 * Tailwind theme — the color/radius values come from packages/ui's token
 * files (single source of truth: the same JSON files the tokens module
 * exports to TypeScript code). Screen classes (`bg-canvas`, `text-ink`,
 * `rounded-md`, …) are defined by this mapping, never by raw hex values
 * (component-guidelines: no raw hex colors / magic pixels outside tokens).
 */
const colors = require('../../packages/ui/src/tokens/colors.json');
const radii = require('../../packages/ui/src/tokens/radii.json');

module.exports = {
  presets: [require('nativewind/preset')],
  darkMode: 'class',
  content: [
    './app/**/*.{js,jsx,ts,tsx}',
    './components/**/*.{js,jsx,ts,tsx}',
    './hooks/**/*.{js,jsx,ts,tsx}',
    './lib/**/*.{js,jsx,ts,tsx}',
    '../../packages/ui/src/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        canvas: colors.canvas,
        'canvas-dark': colors.canvasDark,
        surface: colors.surface,
        'surface-dark': colors.surfaceDark,
        // Oatmeal wash (DESIGN.md §Colors): the desktop rail, segmented
        // tracks and row hover — one step below a card, above the canvas.
        subtle: colors.subtle,
        'subtle-dark': colors.subtleDark,
        ink: colors.ink,
        'ink-dark': colors.inkDark,
        muted: colors.muted,
        'muted-dark': colors.mutedDark,
        // Tertiary text: placeholders, separators, timestamps.
        faint: colors.faint,
        'faint-dark': colors.faintDark,
        accent: colors.accent,
        'accent-dark': colors.accentDark,
        'accent-hover': colors.accentHover,
        'accent-hover-dark': colors.accentHoverDark,
        // Terracotta tint: selected rows, hover on micro actions.
        'accent-soft': colors.accentSoft,
        'accent-soft-dark': colors.accentSoftDark,
        'on-accent': colors.onAccent,
        'on-accent-dark': colors.onAccentDark,
        danger: colors.danger,
        'danger-dark': colors.dangerDark,
        warning: colors.warning,
        'warning-dark': colors.warningDark,
        border: colors.border,
        'border-dark': colors.borderDark,
        'surface-container': colors.surfaceContainer,
        'surface-container-dark': colors.surfaceContainerDark,
        'secondary-fixed': colors.secondaryFixed,
        'secondary-fixed-dark': colors.secondaryFixedDark,
        'tag-earth-1-bg': colors['tag-earth-1-bg'],
        'tag-earth-1-text': colors['tag-earth-1-text'],
        'tag-earth-2-bg': colors['tag-earth-2-bg'],
        'tag-earth-2-text': colors['tag-earth-2-text'],
        'tag-earth-3-bg': colors['tag-earth-3-bg'],
        'tag-earth-3-text': colors['tag-earth-3-text'],
        'tag-earth-4-bg': colors['tag-earth-4-bg'],
        'tag-earth-4-text': colors['tag-earth-4-text'],
        'tag-earth-5-bg': colors['tag-earth-5-bg'],
        'tag-earth-5-text': colors['tag-earth-5-text'],
      },
      borderRadius: {
        sm: radii.sm,
        md: radii.md,
        lg: radii.lg,
        xl: radii.xl,
        '2xl': radii['2xl'],
        full: radii.full,
      },
      fontFamily: {
        sans: ['Plus Jakarta Sans'],
        display: ['Epilogue'],
      },
      // Paper Serenity elevation (DESIGN.md §Elevation): warm, diffuse
      // shadows. NativeWind's preset scale is `0 1px 1px rgba(0,0,0,.35)`
      // and up — a hard black line under every card — so the whole scale is
      // redefined here. Single-layer values on purpose: on native only the
      // first shadow of a list is applied.
      boxShadow: {
        '2xs': '0 1px 2px 0 rgba(70, 55, 40, 0.04)',
        xs: '0 1px 4px 0 rgba(70, 55, 40, 0.06)',
        sm: '0 2px 8px -2px rgba(70, 55, 40, 0.08)',
        DEFAULT: '0 4px 14px -4px rgba(85, 65, 45, 0.10)',
        md: '0 8px 24px -8px rgba(85, 65, 45, 0.14)',
        lg: '0 14px 32px -10px rgba(50, 40, 30, 0.16)',
        xl: '0 20px 44px -12px rgba(50, 40, 30, 0.20)',
        '2xl': '0 28px 60px -16px rgba(40, 30, 20, 0.26)',
      },
    },
  },
  plugins: [],
};
