/**
 * Tab bar (design.md §4): Inbox / Now / Projects / Review / Settings.
 *
 * Reordered with Inbox first for zero-friction GTD capture on launch.
 * iOS styled with subtle top border, clear active tint, and touch padding.
 * Settings is the 5th tab (prod-deploy R6 — cloud sync is optional,
 * configured there).
 */
import { type ColorValue, type ViewStyle, View, useWindowDimensions } from 'react-native';
import { Tabs } from 'expo-router';
import { useAppInsets } from '@/lib/use-app-insets';
import { tabBarColumnInset } from '@/lib/tab-bar-inset';
import { useAppTheme } from '@/lib/theme';
// Subpath import on purpose: the package root re-exports every icon set and
// Metro statically follows each `require`, bundling all 19 icon fonts. Importing
// only the one family we use keeps Ionicons.ttf and drops the rest.
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@nextdo/ui';

/**
 * Ionicons glyphs do not share one ink box at the same font size: `folder`
 * spans ~19.7 × 15.8px at 21pt while `settings` is ~18.7 × 18.9px, so the
 * five tabs read as different icon sizes. These sizes are calibrated from
 * the font's measured ink boxes (uniform ≈17.5px geometric mean), not from
 * the nominal size — the nominal value would keep the mismatch.
 */
const TAB_ICON_SIZE = {
  inbox: 21.6,
  now: 21.4,
  projects: 20.9,
  review: 21.4,
  settings: 19.6,
} as const;

/** Minimum label slot width for every tab, in both label layouts. */
const TAB_LABEL_WIDTH = 44;

/** Icon slot inside the 28pt tab icon box: gives the active tab a soft
 *  terracotta halo without growing the bar beyond its 66pt height contract. */
function TabIcon({
  name,
  size,
  color,
  focused,
  isDark,
}: {
  name: keyof typeof Ionicons.glyphMap;
  size: number;
  color: ColorValue;
  focused: boolean;
  isDark: boolean;
}) {
  return (
    <View
      style={{
        height: 26,
        minWidth: 40,
        borderRadius: 13,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: focused
          ? isDark
            ? colors.accentSoftDark
            : colors.accentSoft
          : 'transparent',
      }}
    >
      <Ionicons name={name} size={size} color={color} />
    </View>
  );
}

export default function TabsLayout() {
  const { isDark } = useAppTheme();
  const insets = useAppInsets();
  const { width } = useWindowDimensions();
  const bottomPadding = Math.max(insets.bottom, 8);
  // From `lg` up the items sit in the page content column (bar background
  // stays full width) — see lib/tab-bar-inset.ts.
  const columnInset = tabBarColumnInset(width);

  const tabBarStyle: ViewStyle = {
    // One bottom bar for every viewport (phone / tablet / Web / Tauri). Never
    // swap the Tabs navigator for Slot at a resize: that corrupts the
    // navigator state (blank screen, "reading 'filter'").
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
    paddingLeft: Math.max(insets.left, 8, columnInset),
    paddingRight: Math.max(insets.right, 8, columnInset),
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
          // 「收件箱」 has three glyphs, the other labels two. Without a fixed
          // slot the icon+label box is 11px wider for Inbox, and on the wide
          // (beside-icon) bar the five tabs look unequal. A minimum width makes
          // every label slot 44px at the default size, while a large system
          // font can still grow the label instead of clipping it.
          minWidth: TAB_LABEL_WIDTH,
          textAlign: 'center',
        },
      }}
    >
      <Tabs.Screen
        name="inbox"
        options={{
          title: '收件箱',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'file-tray' : 'file-tray-outline'}
              size={TAB_ICON_SIZE.inbox}
              color={color}
              focused={focused}
              isDark={isDark}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="now"
        options={{
          title: '现在',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'compass' : 'compass-outline'}
              size={TAB_ICON_SIZE.now}
              color={color}
              focused={focused}
              isDark={isDark}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="projects"
        options={{
          title: '项目',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'folder' : 'folder-outline'}
              size={TAB_ICON_SIZE.projects}
              color={color}
              focused={focused}
              isDark={isDark}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: '回顾',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'checkmark-circle' : 'checkmark-circle-outline'}
              size={TAB_ICON_SIZE.review}
              color={color}
              focused={focused}
              isDark={isDark}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: '设置',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'settings' : 'settings-outline'}
              size={TAB_ICON_SIZE.settings}
              color={color}
              focused={focused}
              isDark={isDark}
            />
          ),
        }}
      />
    </Tabs>
  );
}
