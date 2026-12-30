/**
 * The Settings tab (prod-deploy R6 — cloud sync is OPTIONAL; OSS
 * task 09-28 — the server addresses are USER-CONFIGURED): the 5th tab.
 * Hosts appearance/theme, notifications (task 09-30 R5 — delivery
 * status) and cloud sync.
 *
 * - appearance: system / light / dark preference selector.
 * - notifications: the OS permission state through `useReminderPermission`
 *   (never the platform modules — component-guidelines): undetermined /
 *   granted / denied per platform; denied on iOS → 「去系统设置」 button,
 *   denied on Android → text guidance (no API to jump there in v1);
 *   tauri → "follows the system settings"; plain web → "not supported".
 * - disconnected (no owner token): explains local-only mode + TWO inputs —
 *   ONE 「服务器地址」 (the `/api` + `/sync` paths are derived from it by
 *   `deriveSyncConfig`, in `packages/db`) and ONE 「连接串 / owner token」
 *   field that accepts either a pasted connection string
 *   (`<base>|<token>` or `nextdo://sync?s=&t=`) or a bare owner token — an
 *   empty token is refused by connect() with an inline error before any
 *   network. A 「高级设置」 accordion (collapsed by default) keeps the two
 *   original custom URL inputs for non-standard reverse-proxy layouts;
 *   filling BOTH makes them win over the derivation (design D2 — no
 *   extra mode toggle). A pre-existing stored config pre-fills all three
 *   address fields, so a reconnect after 断开 only needs a new token.
 *   Client-side validation (请先填写服务器地址 / 地址无效… / 请先输入
 *   owner token) runs BEFORE any network; the server three-state copy
 *   (token 不正确 / 连不上服务器，请稍后重试 / 保存失败) is unchanged.
 * - connected: status line + the two stored addresses (read-only) +
 *   断开连接 (clears the token — the addresses are KEPT; the provider's
 *   subscription then disconnects sync; local data is untouched, so no
 *   confirmation is needed in v1).
 * - update check (last card): the app version from app.json plus a manual
 *   「检查更新」 button. The button hands off to the SAME update dialog the
 *   background notifier uses (`useUpdatePrompt`), so a manual check shows
 *   the identical 「检查中 / 发现新版本 / 已是最新版本 / 检查失败」 popup
 *   instead of a second inline result card. BOTH the version query and every
 *   installer link go through the download-proxy prefix built in
 *   `lib/app-update.ts` — nothing here touches GitHub directly.
 *   A newer version renders one button per platform-matched installer;
 *   macOS offers both architectures, because a webview's user agent reports
 *   "Intel Mac" even on Apple Silicon and guessing wrong is worse than
 *   asking. Downloads are handed to the system browser on platforms without
 *   in-app installation, and iOS / web — which the release pipeline ships no
 *   installer for — only get the release page link.
 *
 * All auth work goes through the `useCloudSync` UI hook (the packages/db
 * boundary); this screen owns only the form's transient state.
 */
import { useFocusPreferences } from '@/hooks/use-focus-preferences';
import { useFocusController } from '@/hooks/use-focus-controller';
import { isDesktopFocusAvailable } from '@/lib/focus-island-desktop';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDesktop } from '@/lib/use-is-desktop';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';
import { ScreenHeader } from '@/components/screen-header';
import { useAppTheme, type ThemePreference } from '@/lib/theme';
import { Button, Card, cn, colors } from '@nextdo/ui';
import { useCloudSync } from '@/hooks/use-cloud-sync';
import { useSyncStatus } from '@/hooks/use-sync-status';
import { useNotificationSettings } from '@/hooks/use-notification-settings';
import { useCalendarPermission } from '@/hooks/use-calendar-permission';
import { useCalendarTarget } from '@/hooks/use-calendar-target';
import type { NotificationSoundTone } from '@/lib/notification-settings';
import {
  REMINDER_DELIVERY_CHANNELS,
  type ReminderDeliveryChannel,
} from '@/lib/notification-settings';
import { playNotificationTone } from '@/lib/notification-sound';
import { useReminderPermission } from '@/hooks/use-reminder-permission';
import { useReminderDeliveryFailure } from '@/hooks/use-reminder-delivery-failure';
import type { ReminderPermissionState } from '@/lib/reminders/adapters';
import { useAppClock } from '@/hooks/use-app-clock';
import { useHabitReminders } from '@/hooks/use-habit-reminders';
import { useHabits } from '@/hooks/use-habits';
import { useReferenceLibrarySettings } from '@/hooks/use-reference-library-settings';
import { PickerField } from '@/components/picker-field';
import { FormField } from '@/components/form-field';
import { DateTimePicker } from '@/components/datetime-picker';
import { useAppUpdate } from '@/hooks/use-app-update';
import { useUpdatePrompt } from '@/components/auto-update-dialog';
import { openExternalUrl } from '@/lib/app-update';
import {
  describeSyncFailure,
  formatLastSyncedAt,
  truncateForDisplay,
  type SyncDisplay,
} from '@/lib/sync-status';
import {
  formatConnectionString,
  formatDeepLink,
  parseConnectionString,
  sanitizeConnectionText,
} from '@/lib/sync-connection';
import { QRCode } from '@/components/qr-code';
import {
  clearUploadRejections,
  getRecentUploadRejections,
  subscribeToUploadRejections,
  type UploadRejectedOp,
} from '@nextdo/db';

/**
 * Recover the BASE server address from a stored `backendUrl` so the single
 * 「服务器地址」 input can be pre-filled without the user seeing the
 * derived `/api` suffix they never typed. Purely cosmetic (the input
 * still connects fine with `/api` pasted — `deriveSyncConfig` strips it),
 * but showing a value the user never entered in a field labeled 「服务器
 * 地址」 is confusing. Mirrors `deriveSyncConfig`'s tolerated suffixes;
 * kept local because it is a DISPLAY concern, not a config rule.
 */
function stripDerivedSuffix(backendUrl: string): string {
  return backendUrl.replace(/\/+$/, '').replace(/\/(api|sync)$/, '');
}

/**
 * Detect if a string looks like a plain HTTP/HTTPS server address
 * (not a connection string like `<base>|<token>` or a `nextdo://` deep link).
 */
function isPlainHttpUrl(value: string): boolean {
  const trimmed = sanitizeConnectionText(value);
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return false;
  }
  if (trimmed.includes('|') || trimmed.startsWith('nextdo://')) {
    return false;
  }
  return true;
}

function isIosWebSafari(): boolean {
  if (Platform.OS !== 'web') return false;
  const host = globalThis as unknown as {
    window?: { navigator?: { userAgent?: string; standalone?: boolean } };
  };
  const ua = host.window?.navigator?.userAgent ?? '';
  return /iPad|iPhone|iPod/.test(ua) && host.window?.navigator?.standalone !== true;
}

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

const SOUND_TONE_LABELS: Record<NotificationSoundTone, string> = {
  gentle: '轻柔',
  important: '提醒',
  alarm: '闹铃',
};

const SOUND_TONE_ICONS: Record<NotificationSoundTone, IoniconsName> = {
  gentle: 'leaf-outline',
  important: 'notifications-outline',
  alarm: 'alarm-outline',
};

const SOUND_TONES = Object.keys(SOUND_TONE_LABELS) as NotificationSoundTone[];

/** Issue #63 — the two delivery channels, in the order the picker shows them. */
const REMINDER_CHANNEL_LABELS: Record<ReminderDeliveryChannel, string> = {
  app: '应用内通知',
  calendar: '系统日历',
};
const REMINDER_CHANNEL_HINTS: Record<ReminderDeliveryChannel, string> = {
  app: '由 Nextdo 自己发出的通知提醒',
  calendar: '把提醒写成带闹钟的日历事件，由系统日历通知',
};
const REMINDER_CHANNEL_ICONS: Record<ReminderDeliveryChannel, IoniconsName> = {
  app: 'notifications-outline',
  calendar: 'calendar-outline',
};

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { value: 'system', label: '跟随系统', icon: 'phone-portrait-outline' },
  { value: 'light', label: '浅色模式', icon: 'sunny-outline' },
  { value: 'dark', label: '深色模式', icon: 'moon-outline' },
];

type SettingsSectionId = 'general' | 'notifications' | 'sync' | 'about';

const SETTINGS_SECTIONS: Array<{
  id: SettingsSectionId;
  title: string;
  icon: IoniconsName;
}> = [
  { id: 'general', title: '通用', icon: 'options-outline' },
  { id: 'notifications', title: '通知与声音', icon: 'notifications-outline' },
  { id: 'sync', title: '数据与同步', icon: 'cloud-outline' },
  { id: 'about', title: '关于', icon: 'information-circle-outline' },
];

function parseSettingsSection(value: string | undefined): SettingsSectionId | null {
  if (value === 'general' || value === 'notifications' || value === 'sync' || value === 'about') {
    return value;
  }
  return null;
}

/** 面板内小节标题 */
function SectionHeader({
  title,
  icon,
  first = false,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  first?: boolean;
}) {
  const { isDark } = useAppTheme();
  return (
    <View className={cn('mb-2.5 flex-row items-center gap-1.5 px-1', first ? 'mt-0' : 'mt-5')}>
      <Ionicons name={icon} size={14} color={isDark ? colors.mutedDark : colors.muted} />
      <Text className="font-sans text-xs font-semibold tracking-wide text-muted dark:text-muted-dark">
        {title}
      </Text>
    </View>
  );
}

/** 检查失败的三种原因与文案已随共享更新弹窗移入 auto-update-dialog.tsx。 */

/**
 * 云同步状态文案（issue #22）——逻辑层只给 `kind` 与数据，句子归屏幕。
 *
 * `offline` 那条只会在「已配置同步但流断了」时渲染（完全未连接走的是卡片
 * 另一套文案），所以它是「正在重连」，而不是「数据只在本地」。
 */
function syncStatusLabel(display: SyncDisplay): string {
  switch (display.kind) {
    case 'offline':
      return '未连接 — 正在重试连接同步服务器。';
    case 'syncing':
      return '同步中…';
    case 'pending':
      return `有 ${display.pendingUploads} 条改动待上传。`;
    case 'synced':
      return '已同步 — 数据在这台设备与服务器之间自动同步。';
    case 'failed': {
      // 认证类失败是部署侧的配置问题，重试不会自愈：标题只说清是哪一层被拒，
      // 绝不把服务端那段 JSON 直接当文案（展开与处置见 syncFailureHint）。
      const failure = describeSyncFailure(display.error);
      if (failure?.kind === 'auth') return '同步凭据被同步服务拒绝';
      return `同步失败：${truncateForDisplay(display.error ?? '未知原因')}`;
    }
    default: {
      const exhaustive: never = display.kind;
      return exhaustive;
    }
  }
}

/**
 * 认证类失败的第二行：告诉用户去哪改什么。
 *
 * 自建与 Cloud 两套部署都由 server/app 以**固定的 kid** 签发 JWT
 * （`server/app/src/credentials.ts` 的 `nextdo-dev`），同步服务的 keystore
 * 里必须有同 kid 的密钥 —— 少一个就正好是 PowerSync 的 PSYNC_S2101。
 */
function syncFailureHint(display: SyncDisplay): string | null {
  if (display.kind !== 'failed') return null;
  const failure = describeSyncFailure(display.error);
  if (failure?.kind !== 'auth') return null;
  const code = failure.code ?? 'AuthorizationError';
  if (failure.code === 'PSYNC_S2103') {
    return `同步凭据已过期（${code}）—— 点「立即同步」会重新取一次凭据。`;
  }
  return `同步服务的密钥与后端签发的 JWT 不匹配（${code}）：请在 PowerSync 的 Authentication 把 HS256 密钥的 kid 设为 nextdo-dev，保存后点「立即同步」重试。`;
}

const INPUT_CLASS =
  'rounded-lg border border-border bg-surface px-3.5 py-2.5 font-sans text-[15px] text-ink placeholder:text-faint focus:border-accent dark:border-border-dark dark:bg-surface-dark dark:text-ink-dark dark:placeholder:text-faint-dark dark:focus:border-accent-dark';


/** Placeholders / accessibility labels — the single definitions the tests
 *  match on (a duplicated literal in the JSX is how copy drifts). */
const SERVER_ADDRESS_PLACEHOLDER = '自建服务器地址（例如：https://my-sync.workers.dev）';
/**
 * The "同步是怎么工作的？" toggle and its body (issue #15).
 *
 * Rendered in BOTH the connected and the disconnected states on purpose: the
 * person who has not connected yet is exactly the one asking "when does it
 * sync, and can I change that?" — hiding the answer behind having already
 * connected would leave the question unanswered.
 */
function SyncExplainer({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <View className="gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? '收起同步说明' : '同步是怎么工作的？'}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
      >
        <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
          {open ? '收起同步说明 ▴' : '同步是怎么工作的？ ▾'}
        </Text>
      </Pressable>
      {open ? (
        <View className="gap-1.5 rounded-lg border border-border/80 bg-surface p-3 dark:border-border-dark dark:bg-surface-dark">
          {SYNC_EXPLAINER.map((line) => (
            <Text
              key={line.q}
              className="font-sans text-xs leading-relaxed text-muted dark:text-muted-dark"
            >
              <Text className="font-semibold text-ink dark:text-ink-dark">{line.q}</Text>
              {'  '}
              {line.a}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const TOKEN_PLACEHOLDER = '云同步连接串（例如 https://...|token）';

/**
 * The four things users ask about sync (issue #15), stated as the code
 * actually behaves — 详见 `docs/sync.md`. Kept as data so the card renders
 * them as a list instead of four hand-written paragraphs that can drift.
 */
const SYNC_EXPLAINER: readonly { q: string; a: string }[] = [
  { q: '什么时候同步？', a: '连上之后一直在跑。你在这台设备上的每一次改动都会立刻排队上传，没有定时任务。' },
  { q: '多久一次？', a: '没有固定间隔——写入即触发上传；别的设备的改动通过长连接推过来。' },
  { q: '能自己设置频率吗？', a: '不能。只能配置服务器地址和连接凭据。' },
  { q: '失败了怎么办？', a: '网络问题由系统自动重试，数据不会丢。数据本身不合法时，服务端会拒收并在下方列出原因。' },
];
const ADVANCED_BACKEND_PLACEHOLDER = 'https://nextdo.example.com/api';
const ADVANCED_ENDPOINT_PLACEHOLDER = 'https://nextdo.example.com/sync';
const TOKEN_ACCESSIBILITY_LABEL = '云同步连接串';

type SyncMode = 'pair' | 'self_host';

/**
 * The Settings card's EFFECTIVE state (issue #45 R5): delivery needs the
 * in-app switch AND the OS grant, so the headline must not claim 「已开启」
 * while the system permission is missing. Pure — two independent layers in,
 * one sentence out; the screen renders it and nothing else decides the
 * wording.
 */
export interface NotificationEffectiveState {
  title: string;
  detail: string;
}

export function describeNotificationState(
  masterEnabled: boolean | null,
  permission: ReminderPermissionState | null,
): NotificationEffectiveState {
  // null = still loading — say so instead of guessing either way.
  if (permission === null || masterEnabled === null) {
    return { title: '通知状态', detail: '检查中…' };
  }
  if (!masterEnabled) {
    return {
      title: '已在应用内关闭',
      detail:
        permission.status === 'granted'
          ? permission.platform === 'web'
            ? '重新打开后恢复提醒；Web 仅在 Nextdo 页面打开时送达。'
            : '已排入系统的提醒已撤销；重新打开后按提醒数据重新排程。'
          : permission.platform === 'web'
            ? '应用内与浏览器通知权限均未开启，提醒不会送达。'
            : '应用内与系统权限均未开启，提醒不会送达。',
    };
  }
  const platformNote =
    permission.platform === 'web'
      ? '通过 Web 浏览器通知送达；需要保持 Nextdo 页面打开，页面关闭后不会提醒。'
      : permission.platform === 'tauri'
        ? '应用关闭期间不会提醒。'
        : '';
  switch (permission.status) {
    case 'granted':
      return {
        title: '已开启',
        detail: `稍后、日历与习惯提醒会按时送达。${platformNote}`,
      };
    case 'denied':
      if (permission.platform === 'native' && permission.canAskAgain) {
        return {
          title: '等待系统授权',
          detail: '点下方按钮开启通知，准时接收稍后与习惯提醒。',
        };
      }
      if (permission.platform === 'web') {
        return {
          title: '浏览器通知未开启',
          detail: '提醒会照常记录，但不会送达 —— 需要在浏览器中允许此网站发送通知。',
        };
      }
      return {
        title: '系统权限未开启',
        detail: '提醒会照常记录，但不会按时送达 —— 需要到系统设置里允许。',
      };
    default:
      return {
        title: '等待系统授权',
        detail:
          permission.platform === 'web'
            ? '点下方按钮允许此网站发送通知；Web 仅在 Nextdo 页面打开时送达。'
            : permission.platform === 'native'
              ? '点下方按钮开启通知，准时接收稍后与习惯提醒。'
              : '首次真正需要提醒时，Nextdo 会请求通知权限。',
      };
  }
}

/** The single platform action row under the switch, if any (issue #45 R4/R6). */
export type NotificationAction = 'native-request' | 'web-request' | 'open-system-settings' | null;

export function notificationActionFor(
  permission: ReminderPermissionState | null,
): NotificationAction {
  if (permission === null) return null;
  if (permission.status !== 'undetermined' && permission.status !== 'denied') return null;
  // On native: if undetermined or denied with canAskAgain, we can request permission
  if (
    permission.platform === 'native' &&
    (permission.status === 'undetermined' || (permission.status === 'denied' && permission.canAskAgain))
  ) {
    return 'native-request';
  }
  // Browsers require a user gesture — that button is the ONLY viable entry
  // there, not a redundant manual step.
  if (permission.platform === 'web') return 'web-request';
  // Once denied and can no longer prompt in-app, deep-link to system settings.
  if (permission.platform === 'native' && permission.status === 'denied' && !permission.canAskAgain) {
    return 'open-system-settings';
  }
  return null;
}

export default function SettingsScreen() {
  const timer = useFocusPreferences();
  const focus = useFocusController();
  const timerLocked = focus.session?.status === 'active' || focus.view.phase === 'break';
  const currentAction = focus.action;
  const { preference, updatePreference, isDark } = useAppTheme();
  const switchTrackColor = {
    false: isDark ? colors.borderDark : colors.border,
    true: isDark ? colors.accentDark : colors.accent,
  };
  const switchThumbColor = colors.onAccent;
  const scrollViewRef = useRef<ScrollView>(null);
  const { state, storedConfig, ownerToken, connect, disconnect } = useCloudSync();
  // 同步状态（issue #22）：已配置同步时才去读队列深度（断开态没有可展示的号）。
  const {
    display: syncDisplay,
    manual: manualSync,
    syncNow,
    lastSyncedAt,
  } = useSyncStatus(state === 'connected');
  const { state: notificationPermission, openSystemSettings, requestPermission } =
    useReminderPermission();
  const {
    settings: notificationSettings,
    masterEnabled,
    updateSettings,
    setMasterEnabled,
  } = useNotificationSettings();
  const calendarPermission = useCalendarPermission();
  const calendarTarget = useCalendarTarget();
  // 有效状态（issue #45 R5）：开关 ∧ 系统授权 —— 两个纯函数决定文案与平台动作。
  const notificationState = describeNotificationState(masterEnabled, notificationPermission);
  // Issue #92: the web adapter's rejected send has no OS surface — show it
  // here; the next successful send clears it.
  const deliveryFailure = useReminderDeliveryFailure();
  const notificationAction = notificationActionFor(notificationPermission);
  const now = useAppClock();
  const lastSyncedLabel = formatLastSyncedAt(now, lastSyncedAt);
  const syncHint = syncFailureHint(syncDisplay);
  const { data: habitRows } = useHabits(now);
  // Issue #90: the reference library is optional. OFF hides the Now entry and
  // the Clarify 「资料」 choice; stored references are kept.
  const {
    enabled: referenceLibraryEnabled,
    setEnabled: setReferenceLibraryEnabled,
    error: referenceLibraryError,
  } = useReferenceLibrarySettings();
  const activeHabits = (habitRows ?? []).map((r) => r.habit).filter(
    (h) => h.deletedAt === null && h.status === 'active',
  );
  const hasAllDayHabits = activeHabits.some((h) => !h.windowStart || !h.windowEnd);
  const allWindowedHabits = activeHabits.length > 0 && !hasAllDayHabits;
  const { options: habitReminderOptions, update: updateHabitReminders } = useHabitReminders(now);
  const [openHabitTimePicker, setOpenHabitTimePicker] = useState(false);
  const update = useAppUpdate();
  // 手动检查与后台提醒共用同一个更新弹窗（组件常驻根布局）。
  const updatePrompt = useUpdatePrompt();
  // The deep-link route (`app/sync.tsx`) hands a failed connect back here
  // as `?syncError=…` so the user SEES the reason instead of a silent
  // no-op. Read once per arrival (the value is a fresh string each time).
  const { syncError, section: sectionParam } = useLocalSearchParams<{
    syncError?: string;
    section?: string;
  }>();
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(() => {
    if (typeof syncError === 'string' && syncError !== '') return 'sync';
    return parseSettingsSection(sectionParam) ?? 'general';
  });
  // Disconnected Cloud Sync starts collapsed for local-only users; clicking
  // 「配置云同步」, arriving with `?syncError=`, or having a stored config
  // opens it immediately.
  const [syncSetupOpen, setSyncSetupOpen] = useState(
    () => typeof syncError === 'string' && syncError !== '',
  );
  // Mode switcher for onboarding: 'pair' (paste connection string / scan QR)
  // vs 'self_host' (first device connecting to newly self-hosted server without token).
  const [syncMode, setSyncMode] = useState<SyncMode>('pair');
  const [showTokenGuide, setShowTokenGuide] = useState(false);
  // The simple form: ONE server address (the two URLs are derived from it)
  // plus one field that accepts a connection string OR a bare owner token.
  const [serverAddress, setServerAddress] = useState('');
  const [token, setToken] = useState('');
  // The advanced form (collapsed by default): the two custom URLs. Empty
  // means "derive them"; non-empty means "use exactly these" (design D2 —
  // no extra "I am in advanced mode" toggle, which would be a second state
  // that can disagree with the fields themselves).
  const [advancedBackendUrl, setAdvancedBackendUrl] = useState('');
  const [advancedEndpoint, setAdvancedEndpoint] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Set the moment the user edits the server address: from then on the
  // prefilled advanced pair no longer takes precedence (see the prefill
  // effect + handleServerAddressChange below).
  const [addressIsAuthoritative, setAddressIsAuthoritative] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showQrCode, setShowQrCode] = useState(false);
  /** The "同步是怎么工作的？" explainer inside the cloud-sync card (#15). */
  const [showSyncHelp, setShowSyncHelp] = useState(false);
  const [rejections, setRejections] = useState<UploadRejectedOp[]>([]);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void getRecentUploadRejections().then(setRejections);
    return subscribeToUploadRejections(setRejections);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const baseServerAddress = storedConfig ? stripDerivedSuffix(storedConfig.backendUrl) : '';
  const exportedConnectionString =
    storedConfig && ownerToken ? formatConnectionString(baseServerAddress, ownerToken) : '';
  const exportedDeepLink =
    storedConfig && ownerToken ? formatDeepLink(baseServerAddress, ownerToken) : '';

  const handleCopyConnectionString = async (): Promise<void> => {
    if (!exportedConnectionString) return;
    await Clipboard.setStringAsync(exportedConnectionString);
    setCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 2000);
  };
  const topPadding = useScreenTopPadding();
  const isDesktop = useIsDesktop();
  // Pre-fill from the stored config when it exists — into EMPTY fields
  // only (a reconnect after 断开 keeps the addresses, so the user never
  // re-types them). The address input gets the BASE (the two URLs are
  // recovered by stripping a trailing `/api` / `/sync`, which
  // `deriveSyncConfig` tolerates); the advanced inputs get the raw pair so
  // a deployment with a custom path layout survives a disconnect/reconnect
  // cycle unchanged. `storedConfig` re-reads on every poke, so this also
  // runs when the block flips back to disconnected.
  //
  // Skipped entirely once `addressIsAuthoritative` is set (see below): a
  // re-read must not resurrect the prefilled advanced pair behind the
  // user's back after they deliberately chose a different address.
  useEffect(() => {
    if (storedConfig === null) return;
    setServerAddress((prev) => (prev === '' ? stripDerivedSuffix(storedConfig.backendUrl) : prev));
    if (addressIsAuthoritative) return;
    setAdvancedBackendUrl((prev) => (prev === '' ? storedConfig.backendUrl : prev));
    setAdvancedEndpoint((prev) => (prev === '' ? storedConfig.endpoint : prev));
  }, [storedConfig, addressIsAuthoritative]);

  // Editing the server address is an EXPLICIT choice of server, so the
  // prefilled advanced pair must step aside — otherwise it silently wins
  // (`hasAdvanced` only asks "are both filled?") and the user's new
  // address is ignored with no visible sign: the OLD server is contacted
  // while the field shows the NEW one. Clearing both advanced fields is
  // the only honest reading of "I typed a different address"; a
  // deployment that genuinely needs the custom pair re-fills it (or pastes
  // a connection string) afterwards.
  const handleServerAddressChange = (next: string): void => {
    setAddressIsAuthoritative(true);
    setServerAddress(next);
    setAdvancedBackendUrl('');
    setAdvancedEndpoint('');
    clearError();
  };

  // An error handed over by the deep-link route becomes this screen's inline
  // error (the same three-state copy — the route and this screen share ONE
  // connect(), so the message is literally the same string).
  useEffect(() => {
    const parsed = parseSettingsSection(sectionParam);
    if (parsed !== null) setActiveSection(parsed);
  }, [sectionParam]);

  useEffect(() => {
    if (typeof syncError === 'string' && syncError !== '') {
      setError(syncError);
      setActiveSection('sync');
      setSyncSetupOpen(true);
    }
  }, [syncError]);

  // Advanced values win whenever BOTH are filled; otherwise the single
  // server address drives the derivation. Exactly one branch is taken —
  // the two inputs can never both apply. A pasted CONNECTION STRING
  // carries its own address, so it satisfies the presence check on its
  // own: the user pasted a complete instruction and should not also have
  // to retype the address into the field above.
  // When the user pastes a plain HTTP/HTTPS server address into the token
  // field, we also treat the address as present so one-tap connecting works
  // seamlessly without forcing them to manually switch tabs.
  const hasAdvanced = advancedBackendUrl.trim() !== '' && advancedEndpoint.trim() !== '';
  const connectionString = parseConnectionString(token) ?? parseConnectionString(serverAddress);
  const tokenIsPlainUrl = isPlainHttpUrl(token);
  const addressIsPlainUrl = isPlainHttpUrl(serverAddress);
  const addressPresent =
    hasAdvanced || connectionString !== null || tokenIsPlainUrl || addressIsPlainUrl || serverAddress.trim() !== '';
  // The button only checks PRESENCE, not validity: address VALIDITY and
  // the token REQUIREMENT are both left to connect's inline error, not the
  // button (the pre-existing contract).
  const canSubmit = addressPresent && !submitting;

  const handleSubmit = async (): Promise<void> => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const cleanedToken = sanitizeConnectionText(token);
      const cleanedServerAddress = sanitizeConnectionText(serverAddress);
      // Smart extraction: check both inputs for connection strings (e.g. <url>|<token> or nextdo://...)
      const connStr =
        parseConnectionString(cleanedToken) ?? parseConnectionString(cleanedServerAddress);
      const tokenIsUrl = isPlainHttpUrl(cleanedToken);
      let result;
      if (connStr) {
        result = await connect({
          serverAddress: connStr.serverAddress,
          token: connStr.token,
        });
      } else if (hasAdvanced) {
        result = await connect({
          backendUrl: sanitizeConnectionText(advancedBackendUrl),
          endpoint: sanitizeConnectionText(advancedEndpoint),
          token: cleanedToken,
        });
      } else if (tokenIsUrl && cleanedServerAddress === '') {
        result = await connect({
          serverAddress: cleanedToken,
          token: '',
        });
      } else {
        result = await connect({
          serverAddress: cleanedServerAddress,
          token: cleanedToken,
        });
      }
      // ok → the hook's owner-token subscription flips the block to the
      // connected view (the inputs unmount with it).
      if (result.ok) {
        setToken('');
      } else {
        setError(result.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const clearError = (): void => {
    if (error !== null) setError(null);
  };

  const selectSection = (sectionId: SettingsSectionId): void => {
    setActiveSection(sectionId);
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
  };

  const showSyncSetup = syncSetupOpen || storedConfig !== null || error !== null;
  const syncHasIssue =
    (state === 'connected' && syncDisplay.kind === 'failed') || error !== null;

  const generalPanel = (
    <View className="pb-10">
      <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
        <View className="gap-1">
          <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
            外观主题
          </Text>
          <Text className="font-sans text-xs text-muted dark:text-muted-dark">
            跟随系统或固定使用浅色 / 深色。
          </Text>
        </View>
        <View className="flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
          {THEME_OPTIONS.map((option) => {
            const selected = preference === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityLabel={`主题：${option.label}`}
                accessibilityState={{ selected }}
                onPress={() => void updatePreference(option.value)}
                className={cn(
                  'h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2 transition-colors',
                  selected
                    ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                    : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                )}
              >
                <Ionicons
                  name={option.icon}
                  size={15}
                  color={
                    selected
                      ? isDark
                        ? colors.accentDark
                        : colors.accent
                      : isDark
                        ? colors.mutedDark
                        : colors.muted
                  }
                />
                <Text
                  className={cn(
                    'font-sans text-xs',
                    selected
                      ? 'font-semibold text-accent dark:text-accent-dark'
                      : 'font-medium text-muted dark:text-muted-dark',
                  )}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">
          外观、可用时间和计时时长随账本同步。功能开关仅保存在本机。
        </Text>

        <View className="gap-3 border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 pr-2">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">番茄钟专注</Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                {timerLocked ? '请先结束当前专注或休息，再关闭计时。' : '为行动添加计时入口。关闭后保留已有专注记录。'}
              </Text>
            </View>
            <Switch
              accessibilityLabel="启用番茄钟专注"
              disabled={!timer.loaded || timer.saving || timerLocked || focus.view.busy}
              value={timer.enabled}
              onValueChange={(value) => void timer.setMode(value ? 'timer' : 'off')}
              trackColor={switchTrackColor}
              thumbColor={switchThumbColor}
              {...({ activeThumbColor: switchThumbColor } as object)}
            />
          </View>
          {timerLocked && currentAction !== null ? (
            <Button
              size="sm"
              variant="tinted"
              className="self-start"
              label={focus.view.phase === 'break' ? '返回休息' : '返回当前专注'}
              onPress={() => router.push(`/focus/${encodeURIComponent(currentAction.id)}?kind=${currentAction.kind}`)}
            />
          ) : null}
          {timer.enabled && isDesktopFocusAvailable() ? (
            <View className="ml-1 flex-row items-center gap-2 border-l-2 border-border pl-3 dark:border-border-dark">
              <View className="min-w-0 flex-1 pr-2">
                <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">专注岛</Text>
                <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                  计时时在屏幕顶部显示悬浮窗，可展开暂停或结束专注。
                </Text>
              </View>
              <Switch
                accessibilityLabel="启用专注岛"
                disabled={timer.saving}
                value={timer.island}
                onValueChange={(value) => void timer.setMode(value ? 'island' : 'timer')}
                trackColor={switchTrackColor}
                thumbColor={switchThumbColor}
                {...({ activeThumbColor: switchThumbColor } as object)}
              />
            </View>
          ) : null}
          {timer.error ? (
            <Text accessibilityRole="alert" className="font-sans text-xs text-danger dark:text-danger-dark">
              专注设置未保存，已保留原来的设置，请重试。
            </Text>
          ) : null}
        </View>

        {/* Issue #90: optional reference library. OFF hides the entry and
         *  the Clarify choice; it never deletes stored references. */}
        <View className="flex-row items-center justify-between gap-2 border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-1 min-w-0 pr-2">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
              资料库
            </Text>
            <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
              归档资料与链接，关闭后仅隐藏入口、保留已有内容。
            </Text>
            {referenceLibraryError !== null ? (
              <Text className="mt-1 font-sans text-[11px] leading-tight text-danger dark:text-danger-dark">
                设置未保存，开关已恢复为原来的值，请重试。
              </Text>
            ) : null}
          </View>
          <View className="shrink-0">
            <Switch
              accessibilityLabel="启用资料库"
              value={referenceLibraryEnabled}
              onValueChange={(value) => void setReferenceLibraryEnabled(value)}
              trackColor={switchTrackColor}
              thumbColor={switchThumbColor}
              {...({ activeThumbColor: switchThumbColor } as object)}
            />
          </View>
        </View>
      </Card>
    </View>
  );

  const notificationsPanel = (
    <View className="pb-10">
      <SectionHeader title="提醒与习惯" icon="notifications-outline" first />
      <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
        {/* 1) 有效状态先行（issue #45 R5）：应用内开关 ∧ 系统授权，未授权绝不显示为「已开启」。 */}
        <View className="gap-3">
          <View className="flex-row items-center gap-3">
            <View className="h-8 w-8 rounded-lg bg-surface-container/60 dark:bg-surface-container-dark/60 items-center justify-center shrink-0">
              <Ionicons name="notifications-outline" size={16} color={isDark ? colors.mutedDark : colors.muted} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                {notificationState.title}
              </Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                {notificationState.detail}
              </Text>
              {deliveryFailure === null ? null : (
                <Text className="mt-1 font-sans text-[11px] leading-tight text-danger dark:text-danger-dark">
                  最近一次提醒发送失败，浏览器未接受通知。请确认已允许本站发送通知。
                </Text>
              )}
            </View>
          </View>

          {/* 平台动作：native 提供开启通知按钮，被拒后引导至设置；web 保留手势入口。 */}
          {notificationAction === null ? null : (
            <View className="gap-2 rounded-xl bg-subtle/60 p-3 dark:bg-subtle-dark/70 md:flex-row md:items-center md:justify-between md:gap-4">
              <Text className="font-sans text-xs leading-5 text-muted dark:text-muted-dark md:flex-1">
                {notificationAction === 'native-request'
                  ? '开启系统通知权限后，到期与习惯打卡将准时提醒。'
                  : notificationAction === 'web-request'
                    ? isIosWebSafari()
                      ? 'iOS Safari 需先「添加到主屏幕」才能接收系统通知。'
                      : '浏览器需要你手动允许一次通知权限。'
                    : Platform.OS === 'ios'
                      ? '已拒绝系统权限，请在系统设置中重新允许。'
                      : '系统通知权限已被拒绝，请在系统设置中开启。'}
              </Text>
              {notificationAction === 'native-request' ? (
                <Button
                  size="sm"
                  label="开启通知"
                  variant="secondary"
                  onPress={() => {
                    void requestPermission();
                  }}
                />
              ) : notificationAction === 'web-request' ? (
                <Button
                  size="sm"
                  label="开启浏览器通知"
                  variant="secondary"
                  onPress={() => {
                    void requestPermission();
                  }}
                />
              ) : (
                <Button size="sm" label="去系统设置" variant="secondary" onPress={openSystemSettings} />
              )}
            </View>
          )}
        </View>

        {/* 2) 应用内开关（与系统权限相互独立）。 */}
        <View className="flex-row items-center justify-between gap-2 border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-1 min-w-0 pr-2">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
              应用内提醒
            </Text>
            <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
              独立于系统权限，关闭后立即撤销已排提醒。
            </Text>
          </View>
          <View className="shrink-0">
            <Switch
              accessibilityLabel="应用内通知总开关"
              value={masterEnabled ?? true}
              onValueChange={(val) => {
                void setMasterEnabled(val);
                if (val && notificationPermission?.status === 'undetermined') {
                  void requestPermission();
                }
              }}
              trackColor={switchTrackColor}
              thumbColor={switchThumbColor}
              {...({ activeThumbColor: switchThumbColor } as object)}
            />
          </View>
        </View>

        {/* Habit Check-in Reminders inside Notification card */}
        <View className="border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1 min-w-0 pr-2">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                习惯打卡提醒
              </Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                未完成习惯到点提醒。
              </Text>
            </View>
            <View className="shrink-0">
              <Switch
                accessibilityLabel="开启习惯打卡提醒"
                value={habitReminderOptions?.enabled ?? true}
                onValueChange={(val) => void updateHabitReminders({ enabled: val })}
                trackColor={switchTrackColor}
                thumbColor={switchThumbColor}
                {...({ activeThumbColor: switchThumbColor } as object)}
              />
            </View>
          </View>

          {habitReminderOptions?.enabled ? (
            <View className="pt-3">
              {allWindowedHabits ? (
                <View className="gap-1 rounded-xl bg-subtle/60 p-3 dark:bg-subtle-dark/70">
                  <Text className="font-sans text-xs font-medium text-ink dark:text-ink-dark">
                    时间窗口提醒已就绪
                  </Text>
                  <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                    当前习惯均已设时间窗口，将在窗口前后自动提醒。
                  </Text>
                </View>
              ) : (
                <View className="flex-row items-center justify-between gap-3 rounded-xl bg-subtle/60 p-3 dark:bg-subtle-dark/70">
                  <View className="flex-1">
                    <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
                      全天习惯提醒时刻
                    </Text>
                    <Text className="mt-0.5 font-sans text-[11px] text-muted dark:text-muted-dark">
                      无时间窗口的习惯在此刻提醒。
                    </Text>
                  </View>
                  <View className="w-28">
                    <PickerField
                      label="全天提醒时刻"
                      value={habitReminderOptions.allDayReminderHhmm}
                      placeholder="21:00"
                      onPress={() => setOpenHabitTimePicker(true)}
                    />
                  </View>
                </View>
              )}
            </View>
          ) : null}
        </View>
      </Card>

      <SectionHeader title="声音与音效" icon="volume-high-outline" />
      <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
        {/* 1) 提醒提示音开关。 */}
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1 min-w-0 pr-2">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
              提醒音效
            </Text>
            <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
              提醒触发时播放提示音。
            </Text>
          </View>
          <View className="shrink-0">
            <Switch
              accessibilityLabel="提醒音效"
              value={notificationSettings?.reminderSoundEnabled ?? true}
              onValueChange={(val) => void updateSettings({ reminderSoundEnabled: val })}
              trackColor={switchTrackColor}
              thumbColor={switchThumbColor}
              {...({ activeThumbColor: switchThumbColor } as object)}
            />
          </View>
        </View>

        {/* 2) 专注结束音效开关。 */}
        {timer.enabled ? (
          <View className="flex-row items-center justify-between gap-2 border-t border-border/40 pt-3.5 dark:border-border-dark/40">
            <View className="flex-1 min-w-0 pr-2">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                专注结束音效
              </Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                专注计时结束时播放提示音。
              </Text>
            </View>
            <View className="shrink-0">
              <Switch
                accessibilityLabel="专注结束音效"
                value={notificationSettings?.focusSoundEnabled ?? true}
                onValueChange={(val) => void updateSettings({ focusSoundEnabled: val })}
                trackColor={switchTrackColor}
                thumbColor={switchThumbColor}
                {...({ activeThumbColor: switchThumbColor } as object)}
              />
            </View>
          </View>
        ) : null}

        {/* 3) 音色选择：点击即试听并保存。 */}
        <View className="gap-2 border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-row items-center justify-between">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">音色</Text>
            <Text className="font-sans text-[11px] text-muted dark:text-muted-dark">点击可试听</Text>
          </View>
          <View className="flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
            {SOUND_TONES.map((tone) => {
              const selected = notificationSettings?.soundTone === tone;
              return (
                <Pressable
                  key={tone}
                  accessibilityLabel={`音色：${SOUND_TONE_LABELS[tone]}`}
                  accessibilityHint="双击试听并设为当前音色"
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    void updateSettings({ soundTone: tone });
                    void playNotificationTone(tone);
                  }}
                  className={cn(
                    'h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2 transition-colors',
                    selected
                      ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                      : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                  )}
                >
                  <Ionicons
                    name={SOUND_TONE_ICONS[tone]}
                    size={15}
                    color={
                      selected
                        ? isDark
                          ? colors.accentDark
                          : colors.accent
                        : isDark
                          ? colors.mutedDark
                          : colors.muted
                    }
                  />
                  <Text
                    className={cn(
                      'font-sans text-xs',
                      selected
                        ? 'font-semibold text-accent dark:text-accent-dark'
                        : 'font-medium text-muted dark:text-muted-dark',
                    )}
                  >
                    {SOUND_TONE_LABELS[tone]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Card>

      {/* 系统日历仅在支持日历能力的平台展示（Web 不渲染重复的不可用占位）。 */}
      {calendarPermission.supported ? (
        <>
          <SectionHeader title="系统日历" icon="calendar-outline" />
          <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
            {/* 提醒方式（issue #63）：决定提醒由谁发出。 */}
            <View>
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                提醒方式
              </Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                选择由应用内通知或带闹钟的系统日历事件发出提醒。
              </Text>
              <View className="mt-2.5 flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
                {REMINDER_DELIVERY_CHANNELS.map((channel) => {
                  const selected = (notificationSettings?.reminderChannel ?? 'app') === channel;
                  return (
                    <Pressable
                      key={channel}
                      accessibilityRole="button"
                      accessibilityLabel={`提醒方式：${REMINDER_CHANNEL_LABELS[channel]}`}
                      accessibilityHint={REMINDER_CHANNEL_HINTS[channel]}
                      accessibilityState={{ selected }}
                      onPress={() => {
                        if (channel === 'app') {
                          void updateSettings({ reminderChannel: channel });
                          return;
                        }
                        void calendarPermission.requestAccess().then((next) => {
                          if (next === 'granted') {
                            void updateSettings({ reminderChannel: channel });
                          }
                        });
                      }}
                      className={cn(
                        'h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2 transition-colors',
                        selected
                          ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                          : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                      )}
                    >
                      <Ionicons
                        name={REMINDER_CHANNEL_ICONS[channel]}
                        size={15}
                        color={
                          selected
                            ? isDark
                              ? colors.accentDark
                              : colors.accent
                            : isDark
                              ? colors.mutedDark
                              : colors.muted
                        }
                      />
                      <Text
                        className={cn(
                          'font-sans text-xs',
                          selected
                            ? 'font-semibold text-accent dark:text-accent-dark'
                            : 'font-medium text-muted dark:text-muted-dark',
                        )}
                      >
                        {REMINDER_CHANNEL_LABELS[channel]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {notificationSettings?.reminderChannel !== undefined &&
              notificationSettings.reminderChannel !== 'app' &&
              calendarPermission.permission === 'denied' ? (
                <Text className="mt-2 font-sans text-[11px] leading-relaxed text-danger dark:text-danger-dark">
                  日历权限已被拒绝，提醒会退回应用内通知。请允许 Nextdo 访问日历后重新选择。
                </Text>
              ) : null}
            </View>

            {/* 系统日历写入与读取 */}
            <View className="border-t border-border/40 pt-3.5 dark:border-border-dark/40">
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1 min-w-0 pr-2">
                  <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                    写入系统日历
                  </Text>
                  <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                    同步定时行动与专注记录到系统日历，关闭后会清理已写事件。
                  </Text>
                </View>
                <View className="shrink-0">
                  <Switch
                    accessibilityLabel="写入系统日历"
                    value={notificationSettings?.calendarEnabled ?? false}
                    onValueChange={(val) => {
                      if (!val) {
                        void updateSettings({ calendarEnabled: false });
                        return;
                      }
                      void calendarPermission.requestAccess().then((next) => {
                        if (next === 'granted') {
                          void updateSettings({ calendarEnabled: true });
                          void calendarTarget.refresh();
                        }
                      });
                    }}
                    trackColor={switchTrackColor}
                    thumbColor={switchThumbColor}
                    {...({ activeThumbColor: switchThumbColor } as object)}
                  />
                </View>
              </View>

              {!notificationSettings?.calendarEnabled &&
              calendarPermission.permission === 'denied' ? (
                <View className="mt-2.5 gap-2">
                  <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                    未获得日历权限。请在系统设置中允许 Nextdo 访问日历，然后重新开启。
                  </Text>
                  <Button
                    size="sm"
                    label="去系统设置开启日历"
                    variant="secondary"
                    className="self-start"
                    onPress={() => void calendarPermission.openSystemSettings()}
                  />
                </View>
              ) : null}

              <View className="mt-3 gap-1.5 border-t border-border/40 pt-3 dark:border-border-dark/40">
                <Text className="font-sans text-xs font-medium text-ink dark:text-ink-dark">
                  写入哪个日历
                </Text>

                {calendarTarget.permission !== 'granted' ? (
                  <>
                    <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                      授权日历访问后，可从已登录的 Google、iCloud 与本地日历中选择写入目标。
                    </Text>
                    <Button
                      size="sm"
                      label="授权并读取日历列表"
                      variant="secondary"
                      className="self-start"
                      onPress={() => {
                        void calendarPermission.requestAccess().then((next) => {
                          if (next === 'granted') void calendarTarget.refresh();
                        });
                      }}
                    />
                  </>
                ) : !calendarTarget.loaded ? (
                  <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                    正在读取系统日历…
                  </Text>
                ) : calendarTarget.calendars.length === 0 ? (
                  <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                    系统里没有可写入的日历。请在系统的「日历」应用里添加 Google 或 iCloud 账号后重试。
                  </Text>
                ) : (
                  <>
                    <Text className="font-sans text-[11px] leading-tight text-muted dark:text-muted-dark">
                      列表来自系统日历，包含已登录的 Google、iCloud 与本地日历。
                    </Text>
                    <View className="mt-1 gap-1.5">
                      {[
                        { id: null, title: 'Nextdo 默认日历', source: null },
                        ...calendarTarget.calendars,
                      ].map((option) => {
                        const active = (calendarTarget.preferredCalendarId ?? null) === option.id;
                        return (
                          <Pressable
                            key={option.id ?? 'default'}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            accessibilityLabel={`写入日历：${option.title}${
                              option.source === null ? '' : `（${option.source}）`
                            }`}
                            onPress={() => void calendarTarget.selectCalendar(option.id)}
                            className={cn(
                              'flex-row items-center justify-between gap-2 rounded-xl border px-3 py-2.5',
                              active
                                ? 'border-accent bg-accent/10'
                                : 'border-border/60 dark:border-border-dark/60',
                            )}
                          >
                            <View className="flex-1 min-w-0">
                              <Text
                                numberOfLines={1}
                                className={cn(
                                  'font-sans text-xs font-semibold',
                                  active
                                    ? 'text-accent dark:text-accent-dark'
                                    : 'text-ink dark:text-ink-dark',
                                )}
                              >
                                {option.title}
                              </Text>
                              {option.source === null ? null : (
                                <Text className="mt-0.5 font-sans text-[10px] text-muted dark:text-muted-dark">
                                  {option.source}
                                </Text>
                              )}
                            </View>
                            {active ? (
                              <Ionicons
                                name="checkmark"
                                size={16}
                                color={isDark ? colors.accentDark : colors.accent}
                              />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                    <Text className="mt-1 font-sans text-[10px] leading-relaxed text-muted dark:text-muted-dark">
                      换日历后，已写入旧日历的事件会在下一次同步时清理并重建。
                    </Text>
                  </>
                )}
              </View>

              {calendarPermission.importSupported ? (
                <>
                  <View className="mt-3 flex-row items-center justify-between gap-2 border-t border-border/40 pt-3 dark:border-border-dark/40">
                    <View className="flex-1 min-w-0 pr-2">
                      <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                        导入系统日历忙碌时间
                      </Text>
                      <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                        只读读取外部定时事件，避免推荐冲突行动。
                      </Text>
                    </View>
                    <View className="shrink-0">
                      <Switch
                        accessibilityLabel="导入系统日历忙碌时间"
                        value={notificationSettings?.calendarImportEnabled ?? false}
                        onValueChange={(val) => {
                          if (!val) {
                            void updateSettings({ calendarImportEnabled: false });
                            return;
                          }
                          void calendarPermission.requestAccess().then((next) => {
                            if (next === 'granted') {
                              void updateSettings({ calendarImportEnabled: true });
                            }
                          });
                        }}
                        trackColor={switchTrackColor}
                        thumbColor={switchThumbColor}
                        {...({ activeThumbColor: switchThumbColor } as object)}
                      />
                    </View>
                  </View>
                  {!notificationSettings?.calendarImportEnabled &&
                  calendarPermission.permission === 'denied' ? (
                    <Text className="mt-1.5 font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                      未获得日历权限，暂时无法导入。请在系统设置中允许 Nextdo 访问日历后重试。
                    </Text>
                  ) : null}
                </>
              ) : (
                <View className="mt-3 border-t border-border/40 pt-3 dark:border-border-dark/40">
                  <Text className="font-sans text-[11px] leading-relaxed text-muted dark:text-muted-dark">
                    当前平台可以写入系统日历，但暂不支持读取外部日程。
                  </Text>
                </View>
              )}
            </View>
          </Card>
        </>
      ) : null}
    </View>
  );

  const syncPanel = (
    <View className="pb-10">
      <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
              云同步
            </Text>
          </View>
          {state === 'connected' ? (
            <View className="flex-row items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 dark:bg-accent-dark/20">
              <View className="h-2 w-2 rounded-full bg-accent dark:bg-accent-dark" />
              <Text className="font-sans text-[11px] font-semibold text-accent dark:text-accent-dark">
                已连接
              </Text>
            </View>
          ) : (
            <View className="flex-row items-center gap-1.5 rounded-full bg-surface-container px-2.5 py-0.5 dark:bg-surface-container-dark">
              <View className="h-2 w-2 rounded-full bg-muted dark:bg-muted-dark" />
              <Text className="font-sans text-[11px] font-medium text-muted dark:text-muted-dark">
                仅本地
              </Text>
            </View>
          )}
        </View>
        {state === 'loading' ? (
          <Text className="font-sans text-sm text-muted dark:text-muted-dark">
            检查中…
          </Text>
        ) : state === 'connected' ? (
          <View className="gap-3">
            {/* 同步状态 + 立即同步 + 上次同步时间（issue #22）。状态派生在
                lib/sync-status.ts（纯函数），句子留在屏幕。 */}
            <View className="gap-1.5">
              <Text
                className={cn(
                  'font-sans text-sm',
                  syncDisplay.kind === 'failed'
                    ? 'text-danger dark:text-danger-dark'
                    : 'text-muted dark:text-muted-dark',
                )}
              >
                {syncStatusLabel(syncDisplay)}
              </Text>
              {syncHint !== null ? (
                <Text className="font-sans text-xs leading-relaxed text-danger dark:text-danger-dark">
                  {syncHint}
                </Text>
              ) : null}
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                {lastSyncedLabel === null
                  ? '尚未完成过同步'
                  : `上次同步时间：${lastSyncedLabel}`}
              </Text>
              <View className="flex-row items-center gap-2 pt-1">
                <Button
                  label={syncDisplay.kind === 'syncing' ? '正在同步…' : '立即同步'}
                  variant="secondary"
                  disabled={syncDisplay.kind === 'syncing'}
                  onPress={() => {
                    void syncNow();
                  }}
                />
                {manualSync?.kind === 'ok' ? (
                  <Text className="font-sans text-xs text-accent dark:text-accent-dark">
                    ✓ 同步完成
                  </Text>
                ) : null}
              </View>
            </View>
            {/* The four questions users actually ask about sync (issue #15).
                Answered from the code's real behaviour, not a design doc —
                see docs/sync.md, which is the long version. */}
            <SyncExplainer
              open={showSyncHelp}
              onToggle={() => setShowSyncHelp((prev) => !prev)}
            />
            {storedConfig !== null ? (
              <View className="gap-1.5 rounded-xl border border-border/60 bg-surface-container/30 p-3 dark:border-border-dark/60 dark:bg-surface-container-dark/30">
                <View className="flex-row items-center gap-1.5">
                  <Ionicons name="server-outline" size={13} color={isDark ? colors.mutedDark : colors.muted} />
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                    后端地址：{storedConfig.backendUrl}
                  </Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <Ionicons name="git-network-outline" size={13} color={isDark ? colors.mutedDark : colors.muted} />
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                    同步流地址：{storedConfig.endpoint}
                  </Text>
                </View>
              </View>
            ) : null}
            {rejections.length > 0 && rejections[rejections.length - 1] ? (
              <View className="gap-1.5 rounded-lg border border-danger/30 bg-danger/10 p-3 dark:border-danger-dark/30 dark:bg-danger-dark/15">
                <View className="flex-row items-center justify-between">
                  <Text className="font-sans text-xs font-semibold text-danger dark:text-danger-dark">
                    ⚠️ 发现 {rejections.length} 条操作被服务端拒绝同步
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="清除同步异常警告"
                    onPress={() => {
                      void clearUploadRejections();
                    }}
                  >
                    <Text className="font-sans text-xs text-muted underline dark:text-muted-dark">
                      清除警告
                    </Text>
                  </Pressable>
                </View>
                <Text className="font-sans text-xs leading-relaxed text-muted dark:text-muted-dark">
                  最近异常：[{rejections[rejections.length - 1]?.code}]{' '}
                  {rejections[rejections.length - 1]?.message}
                </Text>
              </View>
            ) : null}
            {storedConfig !== null && ownerToken !== null ? (
              <View className="gap-2 pt-1">
                <View className="flex-row gap-2">
                  <Button
                    label={copied ? '已复制' : '复制连接串'}
                    variant="secondary"
                    onPress={() => {
                      void handleCopyConnectionString();
                    }}
                  />
                  <Button
                    label={showQrCode ? '收起二维码' : '扫码配对'}
                    variant="secondary"
                    onPress={() => {
                      setShowQrCode((prev) => !prev);
                    }}
                  />
                </View>
                {showQrCode && exportedDeepLink ? (
                  <View className="items-center gap-2 rounded-xl border border-border/80 bg-surface p-4 dark:border-border-dark dark:bg-surface-dark">
                    <QRCode value={exportedDeepLink} size={180} />
                    <Text className="text-center font-sans text-xs text-muted dark:text-muted-dark">
                      使用其他设备扫码，即可一键配对并连接此同步服务
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            <View className="pt-1 border-t border-border/40 dark:border-border-dark/40">
              <Button
                label="断开连接"
                variant="secondary"
                onPress={() => {
                  void disconnect();
                }}
              />
            </View>
          </View>
        ) : !showSyncSetup ? (
          <View className="gap-3">
            <Text className="font-sans text-xs leading-5 text-muted dark:text-muted-dark">
              未连接 — 数据仅保存在本机。开启后可在多端同步待办与偏好。
            </Text>
            <Button
              label="配置云同步"
              variant="tinted"
              leading={
                <Ionicons
                  name="cloud-upload-outline"
                  size={15}
                  color={isDark ? colors.accentDark : colors.accent}
                />
              }
              className="w-full sm:w-auto sm:self-start"
              onPress={() => setSyncSetupOpen(true)}
            />
          </View>
        ) : (
          <View className="gap-3">
            <Text className="font-sans text-xs leading-5 text-muted dark:text-muted-dark">
              未连接 — 粘贴来自其他设备的云同步连接串，或填写自建服务器地址开启同步。
            </Text>

            {/* Same explainer as the connected state — the unconnected reader
                is the one who most needs to know what connecting would do. */}
            <SyncExplainer
              open={showSyncHelp}
              onToggle={() => setShowSyncHelp((prev) => !prev)}
            />

            <Pressable
              accessibilityRole="link"
              accessibilityLabel="打开云同步搭建教程"
              onPress={() => {
                void openExternalUrl(
                  'https://my.feishu.cn/wiki/FDWJwoCHsiBgltk0sW4cKs47nKb?from=from_copylink',
                );
              }}
              className="flex-row items-center justify-between rounded-xl border border-border/70 bg-subtle/60 p-3.5 transition-colors hover:bg-subtle active:opacity-85 dark:border-border-dark/70 dark:bg-subtle-dark/70 dark:hover:bg-surface-container-dark/60"
            >
              <View className="flex-row items-center gap-3 flex-1 min-w-0 pr-2">
                <View className="h-8 w-8 rounded-lg bg-accent-soft dark:bg-accent-soft-dark items-center justify-center shrink-0">
                  <Ionicons name="book-outline" size={16} color={isDark ? colors.accentDark : colors.accent} />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="font-sans text-xs font-semibold text-ink dark:text-ink-dark">
                    查看 3 分钟零成本多端云同步教程（飞书文档 · 纯网页）
                  </Text>
                  <Text className="mt-0.5 font-sans text-[11px] text-muted dark:text-muted-dark leading-tight">
                    无需自备服务器，全流程在网页中点选即可搭建专属同步服务。
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={14} color={isDark ? colors.mutedDark : colors.muted} />
            </Pressable>

            {/* 同步方式选择器 */}
            <View className="flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="模式：连接串配对"
                accessibilityState={{ selected: syncMode === 'pair' }}
                onPress={() => {
                  setSyncMode('pair');
                  clearError();
                }}
                className={cn(
                  'h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2 transition-colors',
                  syncMode === 'pair'
                    ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                    : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                )}
              >
                <Ionicons
                  name="key-outline"
                  size={14}
                  color={
                    syncMode === 'pair'
                      ? isDark
                        ? colors.accentDark
                        : colors.accent
                      : isDark
                        ? colors.mutedDark
                        : colors.muted
                  }
                />
                <Text
                  className={cn(
                    'font-sans text-xs',
                    syncMode === 'pair'
                      ? 'font-semibold text-accent dark:text-accent-dark'
                      : 'font-medium text-muted dark:text-muted-dark',
                  )}
                >
                  连接串配对
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="模式：自建服务器"
                accessibilityState={{ selected: syncMode === 'self_host' }}
                onPress={() => {
                  setSyncMode('self_host');
                  clearError();
                }}
                className={cn(
                  'h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2 transition-colors',
                  syncMode === 'self_host'
                    ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                    : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                )}
              >
                <Ionicons
                  name="server-outline"
                  size={14}
                  color={
                    syncMode === 'self_host'
                      ? isDark
                        ? colors.accentDark
                        : colors.accent
                      : isDark
                        ? colors.mutedDark
                        : colors.muted
                  }
                />
                <Text
                  className={cn(
                    'font-sans text-xs',
                    syncMode === 'self_host'
                      ? 'font-semibold text-accent dark:text-accent-dark'
                      : 'font-medium text-muted dark:text-muted-dark',
                  )}
                >
                  自建服务器
                </Text>
              </Pressable>
            </View>

            {/* 对应模式下的主输入区域 */}
            {syncMode === 'pair' ? (
              <View className="gap-2">
                <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                  粘贴来自其他设备的云同步连接串，或直接填入自建 Workers 网址：
                </Text>
                <TextInput
                  className={INPUT_CLASS}
                  placeholder={TOKEN_PLACEHOLDER}
                  value={token}
                  onChangeText={(next) => {
                    setToken(next);
                    clearError();
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  returnKeyType="go"
                  onSubmitEditing={() => {
                    void handleSubmit();
                  }}
                  accessibilityLabel={TOKEN_ACCESSIBILITY_LABEL}
                />
              </View>
            ) : (
              <View className="gap-2">
                <View className="flex-row items-start gap-1.5">
                  <Ionicons
                    name="bulb-outline"
                    size={14}
                    color={isDark ? colors.accentDark : colors.accent}
                    style={{ marginTop: 1 }}
                  />
                  <Text className="flex-1 font-sans text-xs font-medium text-accent dark:text-accent-dark">
                    首台免密绑定：只需输入自建服务器地址，连接后自动生成密钥完成绑定，无需寻找 Token。
                  </Text>
                </View>
                <TextInput
                  className={INPUT_CLASS}
                  placeholder={SERVER_ADDRESS_PLACEHOLDER}
                  value={serverAddress}
                  onChangeText={handleServerAddressChange}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  returnKeyType="go"
                  onSubmitEditing={() => {
                    void handleSubmit();
                  }}
                  accessibilityLabel="服务器地址"
                />
              </View>
            )}

            {/* 常见疑问引导卡片：什么是连接串？去哪里找？ */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="什么是 Token 指引"
              onPress={() => {
                setShowTokenGuide((prev) => !prev);
              }}
              className="flex-row items-center justify-between rounded-lg border border-border/60 bg-subtle/50 p-2.5 transition-colors hover:bg-subtle dark:border-border-dark/60 dark:bg-subtle-dark/60 dark:hover:bg-surface-container-dark/60"
            >
              <View className="flex-row items-center gap-1.5">
                <Ionicons
                  name="help-circle-outline"
                  size={15}
                  color={isDark ? colors.mutedDark : colors.muted}
                />
                <Text className="font-sans text-xs font-medium text-ink dark:text-ink-dark">
                  什么是连接串？去哪里找？
                </Text>
              </View>
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                {showTokenGuide ? '收起 ▴' : '查看说明 ▾'}
              </Text>
            </Pressable>
            {showTokenGuide ? (
              <View className="gap-2 rounded-lg border border-border/40 bg-surface/30 p-3 dark:border-border-dark/40 dark:bg-surface-dark/30">
                <View className="gap-0.5">
                  <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                    1. 首台绑定（自己部署的 Workers 服务端）
                  </Text>
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark leading-relaxed">
                    按照教程部署完 Workers 后，打开 Workers 看板复制「云同步连接串」（或直接点击网页上的「在 Nextdo App 中打开」），也可仅输入自建服务器地址一键免密认领绑定。
                  </Text>
                </View>
                <View className="gap-0.5">
                  <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                    2. 后续设备（多端同步配对）
                  </Text>
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark leading-relaxed">
                    无需手动输入密钥。在已连接的设备设置中点击「扫码配对」或「复制连接串」，手机扫码或粘贴该连接串（包含服务器地址与密钥）即可秒级加入。
                  </Text>
                </View>
                <View className="gap-0.5">
                  <Text className="font-sans text-xs font-semibold text-accent dark:text-accent-dark">
                    3. 零成本·纯网页搭建
                  </Text>
                  <Text className="font-sans text-xs text-muted dark:text-muted-dark leading-relaxed">
                    无需下载源代码，无需自备服务器，利用主流云平台永久免费套餐全程在网页中点选即可搭建，数据完全属于你自己。
                  </Text>
                </View>
              </View>
            ) : null}

            {/* 高级设置手风琴 */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="高级设置"
              accessibilityState={{ expanded: advancedOpen }}
              onPress={() => {
                setAdvancedOpen((prev) => !prev);
              }}
              className="flex-row items-center gap-1 py-1"
            >
              <Text className="font-sans text-sm text-muted dark:text-muted-dark">
                {advancedOpen ? '收起高级设置' : '高级设置与手动输入'}
              </Text>
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                {advancedOpen ? '▴' : '▾'}
              </Text>
            </Pressable>
            {advancedOpen ? (
              <View className="gap-3 pt-1">
                {syncMode === 'pair' ? (
                  <>
                    <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                      手动输入服务器基础地址（未粘贴完整连接串时使用）：
                    </Text>
                    <TextInput
                      className={INPUT_CLASS}
                      placeholder={SERVER_ADDRESS_PLACEHOLDER}
                      value={serverAddress}
                      onChangeText={handleServerAddressChange}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="off"
                      accessibilityLabel="服务器地址"
                    />
                  </>
                ) : (
                  <>
                    <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                      静态部署 Owner Token（仅当服务器预设了环境变量时填写，通常留空）：
                    </Text>
                    <TextInput
                      className={INPUT_CLASS}
                      placeholder="静态部署的 64-hex Token（选填）"
                      value={token}
                      onChangeText={(next) => {
                        setToken(next);
                        clearError();
                      }}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="off"
                      accessibilityLabel="手动 Owner Token"
                    />
                  </>
                )}
                <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                  自定义反代路径时才需要：两项都填写时优先于上面的服务器地址。
                </Text>
                <FormField label="后端地址">
                  <TextInput
                    className={INPUT_CLASS}
                    placeholder={ADVANCED_BACKEND_PLACEHOLDER}
                    value={advancedBackendUrl}
                    onChangeText={(next) => {
                      setAdvancedBackendUrl(next);
                      clearError();
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    accessibilityLabel="后端地址"
                  />
                </FormField>
                <FormField label="同步流地址">
                  <TextInput
                    className={INPUT_CLASS}
                    placeholder={ADVANCED_ENDPOINT_PLACEHOLDER}
                    value={advancedEndpoint}
                    onChangeText={(next) => {
                      setAdvancedEndpoint(next);
                      clearError();
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    accessibilityLabel="同步流地址"
                  />
                </FormField>
              </View>
            ) : null}
            {error !== null ? (
              <Text className="font-sans text-sm text-danger dark:text-danger-dark">
                {error}
              </Text>
            ) : null}
            <View className="flex-row flex-wrap items-center gap-2">
              <Button
                label={submitting ? '连接中…' : '连接'}
                disabled={!canSubmit}
                className="flex-1 sm:flex-none sm:min-w-[140px]"
                onPress={() => {
                  void handleSubmit();
                }}
              />
              {storedConfig === null && error === null ? (
                <Button
                  label="收起"
                  variant="quiet"
                  onPress={() => setSyncSetupOpen(false)}
                />
              ) : null}
            </View>
          </View>
        )}

        {/* 回收站集成入数据与同步卡片单元格 */}
        <View className="border-t border-border/40 pt-3 dark:border-border-dark/40">
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="打开回收站"
            onPress={() => router.push('/trash')}
            className="-mx-2 flex-row items-center justify-between rounded-xl px-2 py-2 transition-colors hover:bg-subtle/70 active:opacity-85 dark:hover:bg-surface-container-dark/50"
          >
            <View className="flex-1 min-w-0 flex-row items-center gap-3 pr-2">
              <View className="h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft dark:bg-accent-soft-dark">
                <Ionicons name="trash-outline" size={16} color={isDark ? colors.accentDark : colors.accent} />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                  回收站
                </Text>
                <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                  查看并恢复已删除的行动、项目、习惯与资料。
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={14} color={isDark ? colors.mutedDark : colors.muted} />
          </Pressable>
        </View>
      </Card>
    </View>
  );

  const aboutPanel = (
    <View className="pb-10">
      <Card variant="outlined" className="gap-4 p-4 shadow-2xs md:p-5">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="打开诊断与反馈"
          onPress={() => router.push('/diagnostics')}
          className="-mx-2 flex-row items-center justify-between rounded-xl px-2 py-2 transition-colors hover:bg-subtle/70 active:opacity-85 dark:hover:bg-surface-container-dark/50"
        >
          <View className="flex-1 min-w-0 flex-row items-center gap-3 pr-2">
            <View className="h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft dark:bg-accent-soft-dark">
              <Ionicons name="bug-outline" size={16} color={isDark ? colors.accentDark : colors.accent} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                诊断与反馈
              </Text>
              <Text className="mt-0.5 font-sans text-xs leading-tight text-muted dark:text-muted-dark">
                查看本机日志并导出诊断报告。
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={14} color={isDark ? colors.mutedDark : colors.muted} />
        </Pressable>

        <View className="flex-row items-center justify-between border-t border-border/40 pt-3.5 dark:border-border-dark/40">
          <View className="flex-row items-center gap-2.5">
            <View className="h-8 w-8 rounded-lg bg-surface-container/60 dark:bg-surface-container-dark/60 items-center justify-center shrink-0">
              <Ionicons name="sparkles-outline" size={16} color={isDark ? colors.mutedDark : colors.muted} />
            </View>
            <View>
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                应用更新
              </Text>
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                当前版本 {update.currentVersion === '' ? '未知' : update.currentVersion}
              </Text>
            </View>
          </View>
        </View>
        {/* 自动检查更新开关 */}
        <View className="flex-row items-center justify-between border-t border-border/40 pt-3 dark:border-border-dark/40">
          <View className="gap-0.5 flex-1 min-w-0 pr-3">
            <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
              自动检查更新
            </Text>
            <Text className="font-sans text-xs text-muted dark:text-muted-dark leading-tight">
              启动与运行期间定时检查新版本。
            </Text>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="自动检查更新"
            accessibilityState={{ checked: update.autoCheckEnabled }}
            onPress={() => {
              void update.setAutoCheckEnabled(!update.autoCheckEnabled);
            }}
            className={cn(
              'h-6 w-11 rounded-full p-0.5 justify-center shrink-0',
              update.autoCheckEnabled
                ? 'bg-accent dark:bg-accent-dark'
                : 'bg-surface-container dark:bg-surface-container-dark',
            )}
          >
            <View
              className={cn(
                'h-5 w-5 rounded-full bg-white shadow-sm',
                update.autoCheckEnabled ? 'self-end' : 'self-start',
              )}
            />
          </Pressable>
        </View>

        {/* 自动下载更新开关（仅能应用内安装的桌面端 / 安卓版有意义） */}
        {update.isDesktop || update.canInstallInApp ? (
          <View className="flex-row items-center justify-between border-t border-border/40 pt-3 dark:border-border-dark/40">
            <View className="gap-0.5 flex-1 min-w-0 pr-3">
              <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
                自动下载更新
              </Text>
              <Text className="font-sans text-xs text-muted dark:text-muted-dark leading-tight">
                发现新版本后自动下载，供你一键安装重启。
              </Text>
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="自动下载更新"
              accessibilityState={{ checked: update.autoDownloadEnabled }}
              onPress={() => {
                void update.setAutoDownloadEnabled(!update.autoDownloadEnabled);
              }}
              className={cn(
                'h-6 w-11 rounded-full p-0.5 justify-center shrink-0',
                update.autoDownloadEnabled
                  ? 'bg-accent dark:bg-accent-dark'
                  : 'bg-surface-container dark:bg-surface-container-dark',
              )}
            >
              <View
                className={cn(
                  'h-5 w-5 rounded-full bg-white shadow-sm',
                  update.autoDownloadEnabled ? 'self-end' : 'self-start',
                )}
              />
            </Pressable>
          </View>
        ) : null}

        <Button
          label={updatePrompt.checking ? '检查中…' : '检查更新'}
          disabled={updatePrompt.checking}
          className="w-full sm:w-auto sm:min-w-[140px] sm:self-start"
          onPress={updatePrompt.checkForUpdates}
        />
      </Card>
    </View>
  );

  const activePanel =
    activeSection === 'general'
      ? generalPanel
      : activeSection === 'notifications'
        ? notificationsPanel
        : activeSection === 'sync'
          ? syncPanel
          : aboutPanel;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-canvas dark:bg-canvas-dark"
    >
      {isDesktop ? (
        <View style={{ paddingTop: topPadding }} className="flex-1 px-8">
          <View className="mx-auto w-full max-w-6xl flex-1">
            <ScreenHeader title="设置" subtitle="设备与云同步。" />
            <View className="flex-1 flex-row gap-8">
              <View className="w-48 shrink-0 gap-1 pt-0.5">
                {SETTINGS_SECTIONS.map((section) => {
                  const active = activeSection === section.id;
                  const showSyncDot =
                    section.id === 'sync' && (state === 'connected' || syncHasIssue);
                  return (
                    <Pressable
                      key={section.id}
                      accessibilityRole="button"
                      accessibilityLabel={section.title}
                      accessibilityState={{ selected: active }}
                      onPress={() => selectSection(section.id)}
                      className={cn(
                        'h-9 flex-row items-center gap-2.5 rounded-xl px-3 transition-colors',
                        active
                          ? 'bg-accent-soft dark:bg-accent-soft-dark'
                          : 'hover:bg-subtle dark:hover:bg-surface-container-dark/60',
                      )}
                    >
                      <Ionicons
                        name={section.icon}
                        size={15}
                        color={
                          active
                            ? isDark
                              ? colors.accentDark
                              : colors.accent
                            : isDark
                              ? colors.mutedDark
                              : colors.muted
                        }
                      />
                      <Text
                        className={cn(
                          'flex-1 font-sans text-[13px]',
                          active
                            ? 'font-semibold text-accent dark:text-accent-dark'
                            : 'font-medium text-muted dark:text-muted-dark',
                        )}
                      >
                        {section.title}
                      </Text>
                      {showSyncDot ? (
                        <View
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            syncHasIssue
                              ? 'bg-danger dark:bg-danger-dark'
                              : 'bg-accent dark:bg-accent-dark',
                          )}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
              <ScrollView
                ref={scrollViewRef}
                className="flex-1"
                contentContainerStyle={{ paddingBottom: 40 }}
                keyboardShouldPersistTaps="handled"
              >
                <View className="w-full max-w-2xl">{activePanel}</View>
              </ScrollView>
            </View>
          </View>
        </View>
      ) : (
        <View style={{ paddingTop: topPadding }} className="flex-1 px-4">
          <View className="mx-auto w-full max-w-6xl flex-1">
            <ScreenHeader title="设置" subtitle="设备与云同步。" className="mb-3" />
            <View className="mb-4 flex-row items-center gap-1 rounded-xl border border-border/60 bg-subtle p-1 dark:border-border-dark/60 dark:bg-subtle-dark">
              {SETTINGS_SECTIONS.map((section) => {
                const active = activeSection === section.id;
                return (
                  <Pressable
                    key={section.id}
                    accessibilityRole="button"
                    accessibilityLabel={section.title}
                    accessibilityState={{ selected: active }}
                    onPress={() => selectSection(section.id)}
                    className={cn(
                      'h-8 flex-1 items-center justify-center rounded-lg px-1 transition-colors',
                      active
                        ? 'bg-surface shadow-xs dark:bg-surface-container-dark'
                        : 'hover:bg-surface/60 active:bg-surface/80 dark:hover:bg-surface-dark/70',
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cn(
                        'font-sans text-xs',
                        active
                          ? 'font-semibold text-accent dark:text-accent-dark'
                          : 'font-medium text-muted dark:text-muted-dark',
                      )}
                    >
                      {section.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <ScrollView
              ref={scrollViewRef}
              className="flex-1"
              contentContainerStyle={{ paddingBottom: 40 }}
              keyboardShouldPersistTaps="handled"
            >
              {activePanel}
            </ScrollView>
          </View>
        </View>
      )}
      {openHabitTimePicker && habitReminderOptions ? (
        <DateTimePicker
          mode="time"
          title="选择全天习惯提醒时刻"
          value={habitReminderOptions.allDayReminderHhmm}
          now={now}
          onConfirm={(val) => {
            void updateHabitReminders({ allDayReminderHhmm: val });
            setOpenHabitTimePicker(false);
          }}
          onClose={() => setOpenHabitTimePicker(false)}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}
