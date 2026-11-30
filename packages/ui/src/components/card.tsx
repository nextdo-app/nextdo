import type { ReactNode } from 'react';
import { View } from 'react-native';

import { cn } from '../lib/cn';

export type CardVariant = 'elevated' | 'outlined' | 'subtle';

export interface CardProps {
  children: ReactNode;
  /**
   * Card visual weight:
   * - `elevated`: Key focus cards with warm micro-border and soft shadow.
   * - `outlined`: Standard content areas with border only, no shadow.
   * - `subtle`: Low-emphasis oatmeal container without shadow.
   */
  variant?: CardVariant;
  /** Optional extra classes for screen-specific layout (built with `cn`). */
  className?: string;
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  elevated:
    'border border-border/70 bg-surface shadow-sm dark:border-border-dark/80 dark:bg-surface-dark',
  outlined:
    'border border-border/70 bg-surface shadow-none dark:border-border-dark/80 dark:bg-surface-dark',
  subtle:
    'border border-border/50 bg-subtle shadow-none dark:border-border-dark/50 dark:bg-subtle-dark',
};

/**
 * A caller's own padding shorthand (`p-0`, `p-5`, …) replaces the default
 * instead of racing it: NativeWind resolves two `p-*` classes by stylesheet
 * order (by value), not by their order in the string, so `p-4 p-0` would
 * keep `p-4`. Responsive (`md:p-5`) and longhand (`px-5`) classes already
 * win over the base shorthand and leave the default in place.
 */
const OWN_PADDING = /(^|\s)p-\S+/;

/**
 * Surface card — Paper Serenity tonal layering: white paper on the linen
 * canvas, a hairline warm border and (elevated only) a diffuse warm shadow.
 */
export function Card({ children, variant = 'elevated', className }: CardProps) {
  const ownPadding = className !== undefined && OWN_PADDING.test(className);
  return (
    <View
      className={cn('rounded-2xl', !ownPadding && 'p-4', VARIANT_CLASSES[variant], className)}
    >
      {children}
    </View>
  );
}
