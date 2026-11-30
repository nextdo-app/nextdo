import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { cn } from '../lib/cn';

export interface EmptyStateProps {
  /** What is empty, in plain words ("Inbox is empty"). */
  title: string;
  /** One line of context about what will appear here. */
  hint?: string;
  /** Optional glyph shown in a soft badge above the title (an icon element). */
  icon?: ReactNode;
  /** Optional action slot (a `Button`). */
  children?: ReactNode;
  /** Optional container style override. */
  className?: string;
}

/** Centered empty state for list screens. */
export function EmptyState({ title, hint, icon, children, className }: EmptyStateProps) {
  return (
    <View className={cn('flex-1 items-center justify-center gap-1.5 px-6 py-10', className)}>
      {icon !== undefined ? (
        <View className="mb-2 h-12 w-12 items-center justify-center rounded-2xl border border-border/70 bg-subtle dark:border-border-dark/70 dark:bg-subtle-dark">
          {icon}
        </View>
      ) : null}
      <Text className="text-center font-sans text-[15px] font-semibold text-ink dark:text-ink-dark">
        {title}
      </Text>
      {hint !== undefined ? (
        <Text className="max-w-sm text-center font-sans text-[13px] leading-5 text-muted dark:text-muted-dark">
          {hint}
        </Text>
      ) : null}
      {children}
    </View>
  );
}
