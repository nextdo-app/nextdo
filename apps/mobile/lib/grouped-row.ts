import { cn } from '@nextdo/ui';

/**
 * One row of a grouped list panel (component-guidelines 分组列表): same-kind
 * entries share a single `rounded-2xl` bordered panel with hairline dividers
 * between rows, instead of one card per row. The FlatList around the rows
 * must not add a `gap`, or the panel breaks into pieces.
 */
export function groupedRowClass(index: number, count: number, className?: string): string {
  return cn(
    'border-x border-border/70 bg-surface px-4 py-3.5 dark:border-border-dark/70 dark:bg-surface-dark',
    index === 0
      ? 'rounded-t-2xl border-t'
      : 'border-t border-t-border/50 dark:border-t-border-dark/50',
    index === count - 1 && 'rounded-b-2xl border-b',
    className,
  );
}
