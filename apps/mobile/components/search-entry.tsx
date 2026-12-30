import { createContext, useContext } from 'react';
import { Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@nextdo/ui';
import { useAppTheme } from '@/lib/theme';

export const OpenSearch = createContext<(() => void) | null>(null);

export function SearchEntry() {
  const open = useContext(OpenSearch);
  const { isDark } = useAppTheme();
  if (!open) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="搜索"
      onPress={open}
      hitSlop={4}
      className="h-9 w-9 items-center justify-center rounded-full border border-border bg-surface hover:bg-subtle active:bg-subtle dark:border-border-dark dark:bg-surface-dark dark:hover:bg-surface-container-dark"
    >
      <Ionicons name="search-outline" size={18} color={isDark ? colors.inkDark : colors.ink} />
    </Pressable>
  );
}
