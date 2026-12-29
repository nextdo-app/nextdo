/**
 * The one page header of the primary screens (收件箱 / 现在 / 项目 / 回顾 /
 * 设置): display title, an optional one-line subtitle and a right-hand slot
 * for the screen's own actions or counters. One component so the five tabs
 * share the same type scale and spacing instead of five hand-tuned copies.
 */
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { cn } from '@nextdo/ui';
import { SearchEntry } from './search-entry';

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  /** Right-hand slot: compact actions or a counter. */
  right?: ReactNode;
  className?: string;
}

export function ScreenHeader({ title, subtitle, right, className }: ScreenHeaderProps) {
  return (
    <View className={cn('mb-5 flex-row items-center justify-between gap-3', className)}>
      <View className="min-w-0 flex-1">
        <Text
          accessibilityRole="header"
          className="font-display text-[28px] font-bold leading-9 tracking-tight text-ink dark:text-ink-dark"
        >
          {title}
        </Text>
        {subtitle !== undefined ? (
          <Text className="mt-1 font-sans text-sm leading-5 text-muted dark:text-muted-dark">
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View className="shrink-0 flex-row items-center gap-2">
        <SearchEntry />
        {right}
      </View>
    </View>
  );
}
