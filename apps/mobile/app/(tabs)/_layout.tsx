/**
 * Tab bar (design.md §4): Inbox / Now / Projects / Review / Settings.
 *
 * Reordered with Inbox first for zero-friction GTD capture on launch.
 * iOS styled with subtle top border, clear active tint, and touch padding.
 * Settings is the 5th tab (prod-deploy R6 — cloud sync is optional,
 * configured there).
 */
import { type ViewStyle } from 'react-native';
import { Tabs } from 'expo-router';
import { useAppInsets } from '@/lib/use-app-insets';
import { useAppTheme } from '@/lib/theme';
import { useIsDesktop } from '@/lib/use-is-desktop';
// Subpath import on purpose: the package root re-exports every icon set and
// Metro statically follows each `require`, bundling all 19 icon fonts. Importing
// only the one family we use keeps Ionicons.ttf and drops the rest.
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@nextdo/ui';

export default function TabsLayout() {
  const { isDark } = useAppTheme();
  const insets = useAppInsets();
  const isDesktop = useIsDesktop();
  const bottomPadding = Math.max(insets.bottom, 8);

  const tabBarStyle: ViewStyle = {
    // The desktop shell owns navigation (left rail). Keep the Tabs navigator
    // mounted and hide only the bar: swapping Tabs for Slot at a resize
    // corrupts the navigator state (blank screen, "reading 'filter'").
    display: isDesktop ? 'none' : 'flex',
    backgroundColor: isDark ? colors.surfaceDark : colors.surface,
    borderTopColor: isDark ? colors.borderDark : colors.border,
    borderTopWidth: 0.5,
    // Each tab item pads 5pt on every side around a 28pt icon box and the
    // 14pt label line: 52pt of item + paddingTop 4 + paddingBottom 8 + the
    // hairline. Any shorter and React Navigation squeezes the label (overflow
    // hidden), clipping the lower half of the text.
    height: 66 + (insets.bottom > 0 ? insets.bottom : 0),
    paddingBottom: bottomPadding,
    paddingTop: 4,
    paddingLeft: Math.max(insets.left, 8),
    paddingRight: Math.max(insets.right, 8),
  };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: {
          backgroundColor: isDark ? colors.canvasDark : colors.canvas,
        },
        tabBarActiveTintColor: isDark ? colors.accentDark : colors.accent,
        tabBarInactiveTintColor: isDark ? colors.mutedDark : colors.muted,
        tabBarStyle,
        // The named face, not fontWeight: Android drops a custom family
        // when a weight is set on it, and web would synthesize the bold.
        tabBarLabelStyle: {
          fontFamily: 'PlusJakartaSans_600SemiBold',
          fontSize: 11,
          lineHeight: 14,
        },
      }}
    >
      <Tabs.Screen
        name="inbox"
        options={{
          title: '收件箱',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'file-tray' : 'file-tray-outline'} size={21} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="now"
        options={{
          title: '现在',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'compass' : 'compass-outline'} size={21} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="projects"
        options={{
          title: '项目',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'folder' : 'folder-outline'} size={21} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: '回顾',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'checkmark-circle' : 'checkmark-circle-outline'} size={21} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: '设置',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'settings' : 'settings-outline'} size={21} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
