/**
 * Desktop navigation rail (design.md §Layout: 240px navigation rail).
 *
 * Rendered by `DesktopShell` beside the router stack on the Web / Tauri
 * surface. The five entries mirror the mobile tab bar; `prefixes` keep a
 * tab lit while one of its secondary screens is open (e.g. Clarify under
 * Inbox, Focus under Now).
 *
 * Switching uses `router.replace`, not `navigate`: on desktop a tab is a
 * place, not a stack push, so the back history stays a history of the
 * user's task flow rather than of every tab they glanced at.
 *
 * Paper Serenity rail: oatmeal wash with a hairline edge; the selected
 * entry is a white paper pill (filled icon, ink label) rather than a
 * second accent color competing with the page's own call to action. The
 * 收件箱 entry carries the pending count, and 记录新想法 opens the quick
 * capture sheet from anywhere (the Inbox `recapture=1` route param).
 */
import { Pressable, Text, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, cn } from '@nextdo/ui';
import { useInboxItems } from '@/hooks/use-inbox-items';
import { useAppTheme } from '@/lib/theme';

type TabHref = '/inbox' | '/now' | '/projects' | '/review' | '/settings';
type IconName = keyof typeof Ionicons.glyphMap;

interface NavItem {
  href: TabHref;
  label: string;
  icon: IconName;
  activeIcon: IconName;
  prefixes: readonly string[];
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    href: '/inbox',
    label: '收件箱',
    icon: 'file-tray-outline',
    activeIcon: 'file-tray',
    prefixes: ['/inbox', '/clarify', '/reclarify', '/someday', '/waiting', '/references', '/trash'],
  },
  {
    href: '/now',
    label: '现在',
    icon: 'compass-outline',
    activeIcon: 'compass',
    prefixes: ['/now', '/focus', '/habits', '/completed'],
  },
  {
    href: '/projects',
    label: '项目',
    icon: 'folder-outline',
    activeIcon: 'folder',
    prefixes: ['/projects'],
  },
  {
    href: '/review',
    label: '回顾',
    icon: 'checkmark-circle-outline',
    activeIcon: 'checkmark-circle',
    prefixes: ['/review', '/focus-history'],
  },
  {
    href: '/settings',
    label: '设置',
    icon: 'settings-outline',
    activeIcon: 'settings',
    prefixes: ['/settings', '/sync', '/diagnostics'],
  },
];

/** Prefix match on a path boundary, so `/now` does not light `/nowhere`. */
function matchesPath(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function DesktopSidebar() {
  const { isDark } = useAppTheme();
  const pathname = usePathname();
  const { data: inboxItems } = useInboxItems();
  const accent = isDark ? colors.accentDark : colors.accent;
  const muted = isDark ? colors.mutedDark : colors.muted;
  const inboxCount = inboxItems.length;

  return (
    <View className="w-60 shrink-0 border-r border-border/70 bg-subtle px-3 pb-4 pt-6 dark:border-border-dark/70 dark:bg-subtle-dark">
      {/* Brand */}
      <View className="mb-6 flex-row items-center gap-2.5 px-2">
        <View className="h-8 w-8 items-center justify-center rounded-lg bg-accent shadow-xs dark:bg-accent-dark">
          <Ionicons
            name="checkmark"
            size={18}
            color={isDark ? colors.onAccentDark : colors.onAccent}
          />
        </View>
        <View>
          <Text className="font-display text-[17px] font-bold leading-5 tracking-tight text-ink dark:text-ink-dark">
            Nextdo
          </Text>
          <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">
            GTD 下一步行动
          </Text>
        </View>
      </View>

      {/* Capture from anywhere */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="记录新想法"
        onPress={() => router.replace('/inbox?recapture=1')}
        className="mb-5 h-9 flex-row items-center gap-2 rounded-lg border border-border bg-surface px-3 shadow-2xs transition-colors hover:border-accent/40 active:bg-accent-soft dark:border-border-dark dark:bg-surface-dark dark:hover:border-accent-dark/50"
      >
        <Ionicons name="add" size={17} color={accent} />
        <Text className="flex-1 font-sans text-[13px] font-medium text-ink dark:text-ink-dark">
          记录新想法
        </Text>
      </Pressable>

      {/* Navigation */}
      <View className="gap-0.5">
        {NAV_ITEMS.map((item) => {
          const active = item.prefixes.some((prefix) => matchesPath(pathname, prefix));
          const count = item.href === '/inbox' ? inboxCount : 0;
          return (
            <Pressable
              key={item.label}
              accessibilityRole="link"
              accessibilityLabel={`打开${item.label}`}
              accessibilityState={{ selected: active }}
              onPress={() => router.replace(item.href)}
              className={cn(
                'h-9 flex-row items-center gap-2.5 rounded-lg px-3 transition-colors',
                active
                  ? 'bg-surface shadow-xs dark:bg-surface-dark'
                  : 'hover:bg-border/40 active:bg-border/60 dark:hover:bg-surface-dark/60 dark:active:bg-surface-dark',
              )}
            >
              <Ionicons
                name={active ? item.activeIcon : item.icon}
                size={17}
                color={active ? accent : muted}
              />
              <Text
                className={cn(
                  'flex-1 font-sans text-[13px]',
                  active
                    ? 'font-semibold text-ink dark:text-ink-dark'
                    : 'font-medium text-muted dark:text-muted-dark',
                )}
              >
                {item.label}
              </Text>
              {count > 0 ? (
                <View
                  className={cn(
                    'min-w-[20px] items-center rounded-full px-1.5 py-px',
                    active ? 'bg-accent/10 dark:bg-accent-dark/20' : 'bg-border/60 dark:bg-border-dark',
                  )}
                >
                  <Text
                    className={cn(
                      'font-sans text-[11px] font-semibold',
                      active
                        ? 'text-accent dark:text-accent-dark'
                        : 'text-muted dark:text-muted-dark',
                    )}
                  >
                    {count}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {/* Footer */}
      <View className="mt-auto flex-row items-center gap-2 px-3">
        <View className="h-1.5 w-1.5 rounded-full bg-tag-earth-4-text/70 dark:bg-muted-dark" />
        <Text className="font-sans text-[11px] text-faint dark:text-faint-dark">
          本地优先 · 可离线使用
        </Text>
      </View>
    </View>
  );
}
