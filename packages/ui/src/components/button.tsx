import type { ReactNode } from 'react';
import { Pressable, Text } from 'react-native';

import { cn } from '../lib/cn';

export interface ButtonProps {
  /** Visible label; also the accessibility label (names the action). */
  label: string;
  /** Optional richer screen-reader label (e.g. 「恢复 <row title>」 when the
   *  visible label alone is ambiguous in a list). Defaults to `label`. */
  accessibilityLabel?: string;
  onPress: () => void;
  /**
   * - `primary`: the one terracotta call to action of a surface.
   * - `secondary`: bordered paper button for the alternatives.
   * - `ghost`: accent text, no chrome (inline links such as 管理).
   * - `tinted`: soft terracotta wash — a strong but not primary action.
   * - `quiet`: muted text, no chrome — low-stakes row actions (废弃).
   */
  variant?: 'primary' | 'secondary' | 'ghost' | 'tinted' | 'quiet';
  /** Destructive tone for secondary confirmations and low-stakes delete/abandon actions. */
  tone?: 'default' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  /** Optional leading glyph (an icon element; `packages/ui` stays icon-free). */
  leading?: ReactNode;
  className?: string;
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-accent shadow-xs hover:bg-accent-hover active:bg-accent-hover dark:bg-accent-dark dark:hover:bg-accent-hover-dark dark:active:bg-accent-hover-dark',
  secondary:
    'border border-border bg-surface hover:bg-subtle active:bg-subtle dark:border-border-dark dark:bg-surface-dark dark:hover:bg-surface-container-dark dark:active:bg-surface-container-dark',
  ghost:
    'bg-transparent hover:bg-accent-soft active:bg-accent-soft dark:hover:bg-accent-soft-dark dark:active:bg-accent-soft-dark',
  tinted:
    'bg-accent/10 hover:bg-accent/15 active:bg-accent/20 dark:bg-accent-dark/15 dark:hover:bg-accent-dark/20 dark:active:bg-accent-dark/25',
  quiet:
    'bg-transparent hover:bg-subtle active:bg-subtle dark:hover:bg-surface-container-dark dark:active:bg-surface-container-dark',
};

const VARIANT_TEXT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'text-on-accent dark:text-on-accent-dark font-semibold',
  secondary: 'text-ink dark:text-ink-dark font-medium',
  ghost: 'text-accent dark:text-accent-dark font-medium',
  tinted: 'text-accent dark:text-accent-dark font-semibold',
  quiet: 'text-muted dark:text-muted-dark font-medium',
};

const DANGER_VARIANT_CLASSES: Partial<Record<NonNullable<ButtonProps['variant']>, string>> = {
  secondary:
    'border border-danger/35 bg-danger/10 hover:bg-danger/15 active:bg-danger/20 dark:border-danger-dark/40 dark:bg-danger-dark/15 dark:hover:bg-danger-dark/25',
  quiet:
    'bg-transparent hover:bg-danger/10 active:bg-danger/15 dark:hover:bg-danger-dark/15 dark:active:bg-danger-dark/20',
};

const DANGER_TEXT_CLASSES: Partial<Record<NonNullable<ButtonProps['variant']>, string>> = {
  secondary: 'text-danger dark:text-danger-dark font-semibold',
  quiet: 'text-muted hover:text-danger dark:text-muted-dark dark:hover:text-danger-dark font-medium',
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps['size']>, string> = {
  // One 12px radius for every size (Paper Serenity rounded card stock).
  // Mobile keeps touch-friendly heights (≥44pt for md); desktop tightens to
  // h-8 / h-9 / h-11.
  sm: 'h-9 md:h-8 px-3 rounded-lg',
  md: 'h-11 md:h-9 px-4 rounded-lg',
  // lg: 52px hero CTA on mobile, 44px on desktop.
  lg: 'h-[52px] md:h-11 px-6 md:px-5 rounded-lg',
};

const SIZE_TEXT_CLASSES: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base md:text-sm',
};

/**
 * Tappable action button (Paper Serenity: terracotta primary, 12px radius).
 * Touch target ≥ 44pt (tokens.spacing.touch), labelled for accessibility
 * (component-guidelines).
 */
export function Button({
  label,
  accessibilityLabel,
  onPress,
  variant = 'primary',
  tone = 'default',
  size = 'md',
  disabled = false,
  leading,
  className,
}: ButtonProps) {
  const isDisabledPrimary = disabled && variant === 'primary';
  const variantClass = isDisabledPrimary
    ? 'bg-surface-container shadow-none dark:bg-surface-container-dark'
    : (tone === 'danger' ? DANGER_VARIANT_CLASSES[variant] : undefined) ?? VARIANT_CLASSES[variant];
  const textClass = isDisabledPrimary
    ? 'text-faint dark:text-faint-dark font-medium'
    : (tone === 'danger' ? DANGER_TEXT_CLASSES[variant] : undefined) ?? VARIANT_TEXT_CLASSES[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={size === 'sm' ? { top: 4, bottom: 4, left: 4, right: 4 } : undefined}
      onPress={onPress}
      className={cn(
        'flex-row items-center justify-center gap-1.5 transition-colors',
        SIZE_CLASSES[size],
        variantClass,
        disabled && !isDisabledPrimary && 'opacity-45',
        className,
      )}
    >
      {leading ?? null}
      <Text className={cn('font-sans', SIZE_TEXT_CLASSES[size], textClass)}>
        {label}
      </Text>
    </Pressable>
  );
}
