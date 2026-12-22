# Component Guidelines

> How components are built in `apps/mobile` and `packages/ui`.

---

## Patterns

- Function components only. Named exports only (`export function ActionCard(...)`) —
  no default exports, **except** Expo Router route/layout files under
  `apps/mobile/app/**`, which must default-export (see project/conventions.md).
- **One component per file**, file name `kebab-case`, component name matches (file
  `action-card.tsx` → `export function ActionCard`).
- Presentational components receive data + callbacks as props; they never query the DB
  and never import from `packages/db`. Data flows in from hooks (see Hook Guidelines).
- Composition over configuration: prefer a `children` slot and small composable parts
  (`<Card>`, `<CardTitle>`) over a `variant` prop with 10 branches.
- Keep components reviewable in one pass — split into subcomponents or a hook once
  that stops being the case (~150 lines is a soft trigger for a look, not a limit).

## Props

- Props type is an `interface` named `<Component>Props`, defined and exported in the same file.
- Required props first; optional props default to `undefined`, not to values that hide mistakes.
- No `props: any`, no destructuring with silent fallbacks for required data.

## Styling (NativeWind)

- Styling is NativeWind class strings + design tokens from `packages/ui/tokens`
  (colors, spacing, radii, typography). **No raw hex colors, no magic pixel numbers**
  outside tokens.
- Dynamic classes: build the full class string (`cn()` helper in `packages/ui`) —
  NativeWind does not recognize classes assembled from partial fragments at runtime.
- Dark mode: class-based (`dark:` variant). Tokens are defined for both modes.
- Text styling: text color and typography classes (`text-*`, `font-*`) must be placed directly on `<Text>` elements, never on `<View>` containers (React Native native runtimes do not cascade text styles from View to Text).
- Chinese JSX text must not be broken across source lines. JSX turns the line break into a space, so the page shows 「需要重新设置。 已澄清…」. Keep the sentence on one line, or join the parts in a `{'…' + '…'}` expression. A break between a Chinese word and a Latin word (「添加 Google」) is fine, because that space is wanted.

## Lists

- Task/action lists render from a **bounded, pre-fetched** slice (the engine or a query
  already limits rows). No "load 500 rows then filter in `map`".
- `FlashList` only when scroll performance problems are observed on a large list;
  `FlatList` is the default otherwise (evidence-driven, not row-count-driven).
- Keys are stable entity `id`s — never array index.

## Accessibility

- Every tappable element: `accessibilityRole="button"` + `accessibilityLabel` that names
  the action and its object (`"Start focus session: run baseline"`).
- Touch targets ≥ 44×44 pt (use padding or `hitSlop` on compact visual elements, not smaller hit areas).
- Color is never the only state signal (due/overdue gets an icon or text, not just red).

## Forms (date/time)

- The user never hand-types an ISO string: date/time fields open the
  `DateTimePicker` modal (`apps/mobile/components/datetime-picker.tsx` —
  pure RN, identical on all platforms including web). The community native
  picker (`@react-native-community/datetimepicker`) renders NOTHING on web
  and must not be introduced — the web build is the desktop surface.
- Field values stay `'YYYY-MM-DD'` / `'HH:mm'` strings (the clarify-flow
  contract); the picker's defaults come from the app clock (`now` prop).
- This applies to EVERY date/time field, not just the ones that started out
  as pickers — the habit form's optional time window was two free-text
  `HH:mm` inputs until issue #13 and had to be converted. A text input for a
  value the picker already owns is a defect, not a shortcut.
- `mode="datetime"` is the third mode (task 10-17): it emits
  `'YYYY-MM-DDTHH:mm'`, and — because its wheels start on a real time — it
  emits plain `'YYYY-MM-DD'` when the user picked a day and never touched a
  time control (issue #110 surfaces that state in the header summary as
  `… · 只记日期` instead of a separate hint under the wheels). That
  date-only shape is the deadline convention: stored as that
  day's local 23:59:59 via `endOfLocalDayIso`, read back with the plain-date
  wording (`DATE_ONLY_DEADLINE_HHMM` sentinel in `packages/core`
  `deadline.ts`). Only a deadline that carries a real time spells it out
  (`今天 18:00 截止`).
- The 「提醒时间（可选）」 field (`apps/mobile/hooks/use-action-reminder.ts` +
  `apps/mobile/lib/datetime-field.ts`) pre-fills from the deadline — the same
  moment when it has a time, that day at `DEFAULT_DATE_ONLY_REMINDER_HHMM`
  (10:00) when it is date-only, nothing when the prefilled moment already
  passed — and a save touches the `reminders` table ONLY when the value
  changed (`reminderWriteIfChanged`): a rename must never disarm a snooze
  reminder. Reminders exist for ACTIONS only — `reminders.action_kind` has no
  `project`, so the project form shows the deadline alone.

## Snooze Save and Retry

- On 「现在」, show snoozed pool actions once in a separate 「稍后行动」 section
  ordered by local reminder time. Keep them out of the generic filter list.
  When all candidates are snoozed, omit the suggestion to adjust available time.
- 「立即恢复」 removes the snooze and re-evaluates normal eligibility. 「修改时间」
  opens the shared sheet with the existing reminder as the custom picker seed.
  「完成」 uses the same completion flow as the recommendation, including habit
  window confirmation. See [reminder semantics](../domain/domain-model.md#reminder-proposal-8--mvp-required).

- **Scope:** Both Now and project detail use the same `SnoozeSheet` save flow.
- **Signature:** `onSelect(target: Date): Promise<boolean>` returns the local
  transaction result. Only `true` closes the sheet; project reloads are also
  conditional on success.
- **Contract:** Keep the chosen target after failure and expose `重试保存`.
  Retry uses that same target. Reopening the custom picker preserves its time.
- **Errors:** `false` or rejection shows an inline save failure. Log unexpected
  rejections. A target at or before injected `now` shows the past-time error
  without calling the mutation.
- **Cases:** A successful save closes; a failed save remains editable; repeated
  taps while saving trigger one mutation. Disable dismissal until it settles.
- **Tests:** `snooze-sheet.test.tsx` covers success, failure, rejected callbacks,
  retained-target retries, elapsed targets and duplicate taps. Browser checks
  must exercise both parent screens and verify the saved reminder time.
- **Wrong vs correct:** Do not call `onClose()` immediately after a fire-and-forget
  mutation. Await its result and preserve the user's selection on failure.

## Project Focus and Completed Search

- Project action rows offer `专注`, routing to `/focus/<id>?kind=next` through
  the existing focus screen. The project reloads actions and habits on focus
  return so completing an action there removes it from the open list.
- Completed-action search filters the existing live rows by title or resolved
  project name. Trim the query and compare case-insensitively; preserve the
  completion-time order and each row's original kind/ID for restore.
- An empty search result uses `没有匹配的已完成行动` and a clear-search action.
  An empty underlying completion list keeps its existing onboarding message.
- Tests: `projects-screen.test.tsx` covers focus routing, refresh and mutation
  failures; `completed-screen.test.tsx` covers search and filtered restores.

## Clarify entry and guided questions

- Inbox clarification opens a quick NextAction form. The capture title is
  prefilled; the user explicitly chooses an estimate and presses `保存行动`.
  This commits once, without question screens or a separate preview.
- The quick form shows title and estimate. Value defaults to 3; value and
  deadline controls live under `更多设置`. Its collapsed summary always shows
  the current value and deadline, including a capture's parsed date hint.
  No estimate is assumed and opening the form does not create an action.
- `帮我逐步澄清` opens q1 for other destinations or uncertain captures.
  Returning to the quick form preserves its draft. Shared action fields
  carry into guided forms; clearing a date hint must not restore it on
  later navigation. Guided forms retain their preview and confirmation.
- Quick entry hides the question progress and GTD decision summary.
  Re-clarify still starts at q2. Batch continuation works after either
  quick or guided saves. Validation and transaction failures leave the
  form editable, with the user's input and an inline error.

- **Answers carry equal visual weight.** Every answer to one question renders through
  the same component with the same variant (`Choices` → `Button size="lg"
  variant="secondary"`, or the project row in the q2c picker). No accent fill, no
  "recommended" badge, no different size — a heavier option reads as the app's choice
  rather than the user's (issue #44).
- **No preselected option on display.** The keyboard nav hook
  (`apps/mobile/hooks/use-option-keyboard-nav.ts`) paints its accent ring only after
  the FIRST arrow/Home/End press (`keyboardEngaged`); entering a question shows both
  answers unlit. `Enter`/`Space` confirm nothing until the ring is visible — a stray
  Enter must never answer an option the user never saw selected.
- **The question chain follows the Clarify decision table** (domain-model.md):
  q1 → q2 属于某个项目吗？ → (属于) q2b 新建/已有 → (已有) q2c 加到哪个项目？ →
  (不属于) q3 2 分钟内？ → … The 「不属于项目」answer lives on q2 and jumps straight
  to q3; q2c is a picker of ACTIVE projects only, with an empty-state explanation
  (no auto-jump to the new-project form). The chain constant and the progress
  denominator (`PROGRESS_MAX`) must be updated together with any new step.

## Forms (field labels)

- A field's NAME is a visible label above the control — `FormField`
  (`apps/mobile/components/form-field.tsx`) — never the placeholder alone.
  A placeholder disappears the moment the field holds a value, so a filled
  box (or a picked date) reads as unexplained text; the placeholder stays a
  hint INSIDE the box. The clarify wizard's `Field` and the edit-action
  modal's label-over-control blocks are the same rule, locally.
- The label is rendered even when the field is empty, so label + placeholder
  may repeat the same words (e.g. 项目标题). That redundancy is deliberate:
  the name must survive typing, and the placeholder must keep working for
  tests and hints.

## 桌面端视口与导航规范（Desktop / Web Layout）

- 所有视口（手机、平板、Web / Tauri）统一使用底部标签栏，桌面端不得改用左侧导航栏。`app/(tabs)/_layout.tsx` 始终保留 `<Tabs>` 导航器；不得在运行时把 `Tabs` 换成 `<Slot />`（会破坏导航状态，窗口缩放时黑屏）。
- 主内容列在内容区居中，五个主 Tab 页面统一使用 `max-w-6xl`（收件箱 / 现在 / 项目 / 回顾 / 设置，桌面端 1152px），切换 Tab 时内容左右边界不跳动；二级页面统一 `max-w-3xl`。不横向拉满。桌面端页面水平内边距 32，手机 16。
- 底部标签栏的背景通栏；窗口 ≥ 1024px 时五个 tab 项只排在页面内容列里（`lib/tab-bar-inset.ts` 用 `CONTENT_MAX_WIDTH` 1152 与 `CONTENT_SIDE_PADDING_LG` 32 换算成左右内边距），与页面内容左右对齐，不铺满整个窗口；更窄时底栏保持 8pt 边距。改主 Tab 内容宽度或页边距时两处一起改。
- Now 页在 ≥ 1280px 时使用两栏：主行动列 + 256px 可折叠右栏（执行池概览、已完成 / 资料库入口、习惯摘要与快速打卡）。右上角「收起概览」按钮收起右栏后，右栏内容回到主列。1024–1279px 内容为单列。
- 断点常量在 `apps/mobile/lib/use-is-desktop.ts`（`DESKTOP_MIN_WIDTH` / `WIDE_DESKTOP_MIN_WIDTH`）。

## 视觉体系（Paper Serenity 落地）

- **色彩 token**（`packages/ui/src/tokens/colors.json` → `tailwind.config.js`）：除 canvas / surface / ink / muted / accent 外，另有 `subtle`（燕麦色次级底：分段控件槽、次级卡片底、卡片底部操作条）、`faint`（占位符与「随时」等最弱文字）、`accent-hover`（主按钮 hover）、`accent-soft`（淡陶土底：选中态、tinted 按钮 hover、打卡胶囊）。每个都有 `-dark` 对应值。
- **阴影**：`tailwind.config.js` 覆盖了整套 `boxShadow`（`2xs`…`2xl`），全部是暖棕低透明度的柔和投影。NativeWind 预设的 `shadow-sm` 是 `0 1px 1px rgba(0,0,0,.35)`，会在卡片下方画出一道硬黑线——不得删除这组覆盖。
- **Button**（`packages/ui`）：`primary` / `secondary` / `ghost` / `tinted` / `quiet` 五种，另支持 `tone="danger"`（用于 `quiet` 删除/放弃与 `secondary` 确认删除态）。`primary` 禁用态使用中性 `surface-container` + `faint` 文字，避免深色下低透明橙色发闷。`quiet` = 透明底 + muted 文字，用于编辑 / 搁置 / 删除这类次要或破坏性操作；带色的 `ghost` 留给导航性链接（「← 项目」「＋ 添加行动」）。`leading` 插槽放前置图标。尺寸在 `md:` 断点自动收紧（桌面端 sm=32 / md=36 / lg=44 高）。
- **Card**：`elevated`（默认，`shadow-sm`）/ `outlined`（无阴影，列表条目可加 `shadow-2xs`）/ `subtle`（燕麦底）。调用方传入 `p-*` 简写时会替换默认的 `p-4`，而不是与之竞争。
- **类名冲突以样式表顺序为准，不以字符串顺序为准**：`p-4 p-0` 留下 `p-4`；`border-border/70` 会压过后传入的 `border-accent/25`。需要自定义边框色的强调卡片（Now 页 Hero、重新澄清提示条）直接用 `<View>` 写全部类名，不套 `Card`。
- **页面头部**：主 Tab 使用 `ScreenHeader`（`components/screen-header.tsx`：`font-display` 28px 标题 + 一行副标题 + 右侧操作槽）；二级页面是「小号 ghost 返回链接（`size="sm"` + `-ml-3` 对齐正文）+ 同规格标题」。顶部留白统一用 `useScreenTopPadding()`（桌面 ≥ 36，手机 安全区 + 8），不在各页手写 `Math.max(insets.top, 16)`。
- **分组列表**：同类条目（Now 备选行动、收件箱、回顾历史、项目详情进行中行动、Someday、已完成行动、回收站）放进一个 `rounded-2xl border` 面板，行之间用细分隔线，不再一行一张卡片。行样式用 `lib/grouped-row.ts` 的 `groupedRowClass(index, count)`，外层 `FlatList` 不加 `gap`。Now 行动行左侧是 20px 圆形完成按钮（`hitSlop` 补足 44pt，hover 显示对勾）。Now 行动行盖在右滑露出的「✓ 完成」按钮上，行的底色和 hover 底色都必须不透明（`hover:bg-canvas`），半透明的 hover 会把下面的完成按钮透出来。
- **分段控件**：互斥的少量选项（可用时间、项目筛选、周回顾的项目状态与 Someday 去向、设置页的外观主题 / 音色 / 多选提醒方式 / 云同步模式）用 `bg-subtle p-1 rounded-xl` 槽 + 选中段 `bg-surface shadow-xs` + 陶土色文字，不用一排独立的胶囊按钮。
- **嵌套可点击**：一个 `Pressable` 里不得再放 `Pressable`（Web 上会渲染成 `<button>` 套 `<button>`，React 报 hydration 错误）。卡片内的「去处理」类提示做成纯视觉元素，点击冒泡给卡片。
- **Web 全局样式**：选区颜色、细滚动条、键盘焦点环由 `lib/web-polish-styles.ts` 在根布局运行时注入。Web 构建是 `output: "single"`，`app/+html.tsx` 不参与产物（静态 `index.html` 由 `scripts/post-export-web.mjs` 修补），不要把这类样式写进 `+html.tsx`。
- **底部标签栏高度**：React Navigation 的 tab 项四周有 5pt 内边距，图标框高 28pt，标签行高 14pt。底栏高度不得低于 `66 + insets.bottom`（`paddingTop: 4`），否则标签被压扁并裁掉下半截。
- **底部标签栏尺寸统一**：五个 tab 的标签槽位用统一的最小宽度 44pt（`tabBarLabelStyle.minWidth`，不用固定 `width`，系统大字体时标签可扩展而不被截断），否则「收件箱」三个字会让它在桌面宽屏（标签在图标右侧）比其余 tab 宽 11px。图标字号要按 Ionicons 字形的墨迹范围逐个校准（`_layout.tsx` 的 `TAB_ICON_SIZE`，统一到几何均值 ≈17.5px），不得五个都写同一个 `size`：同一字号下 `folder` 与 `settings` 的视觉高差近 3px。
- **字重**：Web 端为 Epilogue / Plus Jakarta Sans 注册了 500 / 600 / 700 的独立 FontFace（`hooks/use-app-fonts.ts`），`font-semibold` / `font-bold` 不再由浏览器合成假粗体。

## Cloud sync (Settings tab, `apps/mobile/app/(tabs)/settings.tsx`)

- Cloud sync is OPTIONAL and USER-CONFIGURED (prod-deploy R6 + OSS
  09-28 — the R3 first-launch ConnectGate is DELETED): the app is local-first
  and renders the main tree unconditionally; with no owner token **or** no
  stored server config, PowerSync stays disconnected and the local DB is
  still the source of truth. The Settings tab (5th tab, 「设置」) is the
  single entry point inside the 「数据与同步」 category panel. For fresh
  local-only installs (`storedConfig === null && error === null`), the
  disconnected setup form starts collapsed behind a compact 「配置云同步」 button
  (collapsible back via 「收起」) so non-sync users are not greeted with a long
  form; whenever a `storedConfig` already exists (disconnect/reconnect or
  startup 401 token-clear) or an inline error / `?syncError=…` arrives, the
  form auto-expands immediately.
- The disconnected form asks for **TWO** things, not four
  (10-02-simplify-sync-setup):
  1. 「服务器地址」 — ONE base address. `deriveSyncConfig` (packages/db)
     appends `/api` + `/sync`, so a newcomer never sees or types a path.
  2. 「连接串 / owner token」 — accepts a pasted connection string
     (`parseConnectionString`, `apps/mobile/lib/sync-connection.ts`) **or** a
     bare owner token.

  A collapsed **「高级设置」** accordion holds the two original custom URL
  inputs for non-standard reverse-proxy layouts. Filling **both** makes them
  win over the derivation; there is deliberately **no "advanced mode" toggle**
  — a second state that can disagree with the fields themselves. A half-filled
  pair does not take over. A pre-existing stored config pre-fills all three
  address fields (the simple one with the BASE address — never with a derived
  `/api` suffix the user did not type), so 断开 → 重连 needs only a token.
  **Editing the server address clears the prefilled advanced pair** and
  suppresses further advanced pre-fills for that screen's life: otherwise the
  invisible prefilled pair would keep winning (`hasAdvanced` only asks "are
  both filled?") and the app would silently contact the OLD server while the
  field showed the NEW address. Touching only the token must NOT clear it —
  that is the reconnect path a custom path layout depends on.
- The `useCloudSync` UI hook (`apps/mobile/hooks/use-cloud-sync.ts`) owns
  the connection state: on mount + on every poke it re-reads
  `getOwnerToken()` AND `getStoredBackendConfig()`, and subscribes to
  `subscribeToOwnerTokenChange` — the SAME notification the root provider
  uses to drive connect()/disconnect() (the provider re-reads token +
  stored config and only `connect()`s when BOTH are present), so the UI can
  never diverge from the sync lifecycle. The hook also owns
  `connect(input)`, which accepts EITHER `{ serverAddress, token }` (the
  normal path — `deriveSyncConfig` completes it) OR `{ backendUrl, endpoint,
  token }` (the advanced path — used verbatim), runs the SAME client-side
  checks in the SAME order for both, then `fetchCredentialsOnce` →
  `setStoredBackendConfig` **first** then `setOwnerToken`, whose poke flips
  both the provider and this hook; and `disconnect()` (`clearOwnerToken` only —
  the stored addresses are KEPT, so reconnecting is just re-entering the
  token; no confirmation, nothing destructive).
- **The stored `endpoint` may come from the server, not just from what the
  user typed**: when `/credentials` returns a valid `endpoint` (the
  deployment's `NEXTDO_SYNC_ENDPOINT`), it overrides the derived/entered
  value before the config is written. The provider's own subscription
  re-reads token + stored config on the same poke, so it connects with
  whatever the final config says. Older servers that send no `endpoint` keep
  the locally derived value — see the compatibility matrix in Database
  Guidelines.
- The user-facing error copies are the single precedent (never throw, always
  inline, never block), and they are **identical for both input shapes**:
  client-side, pre-network:
  「请先填写服务器地址」/ 「地址无效，应以 http:// 或 https:// 开头」/
  「请先输入 owner token」(token REQUIRED — an empty token is refused
  client-side before any network, the same pattern as the address checks).
  Server three-state: 「token 不正确」(401) /
  「连不上服务器，请稍后重试」(network / 5xx / malformed 200 — the token is
  NOT invalidated) / 「token 验证通过，但保存失败，请重试」(storage write).
  The Settings screen ALSO accepts `?syncError=…` (and optional
  `?section=general|notifications|sync|about`) in its query — `?syncError=…`
  auto-switches to the 「数据与同步」 panel and expands the setup form so the
  deep-link route (`app/sync.tsx`) hands a failed connect back with the reason
  visible instead of failing silently.
- The deep-link route's once-only guard is a ref holding **the link key**
  (`s` + `t`), NOT a boolean latch. A boolean would freeze the route after
  the first link, so a second tap (a corrected QR, a new server) would hit a
  screen that silently does nothing. Each distinct link is honored exactly
  once; re-rendering with the same params still does not re-post the token
  (a shared secret must not be uploaded twice). An incomplete link is keyed
  too, so it is reported once rather than spinning forever.
- RootLayout runs a non-blocking startup hygiene check (see Database
  Guidelines): it re-reads the stored token + config and, on a 401, clears
  the TOKEN only (the config is kept — the SDK does not spin and the Settings
  tab stays honest).
- **The connected card's status line is the SDK's own state, not a restatement
  of "a token is stored"** (issue #22). `useSyncStatus` derives it with the
  pure `lib/sync-status.ts` (`offline` / `syncing` / `pending` / `synced` /
  `failed`); the screen maps `kind` → copy (the `UPDATE_FAILURE_COPY`
  precedent — the state belongs to the lib, the sentence to the screen). The
  「立即同步」 button beside it is the honest implementation of "sync now" —
  re-`connect()` is the only stable mechanism, see the Database Guidelines.
  「上次同步时间」 comes from `SyncStatus.lastSyncedAt`, which is undefined
  BOTH before the first full sync AND after a PowerSync service restart:
  render 「尚未完成过同步」 rather than a fabricated time. A manual attempt
  that times out must say so — `connect()` never rejects on a dead network.

## Notifications (Settings 「提醒通知」 card + the first-run guide)

- TWO layers gate a reminder notification and the UI must never conflate them:
  the OS permission (read/requested through `lib/reminders/adapters` — the
  screen never imports `expo-notifications`) and the app's own master switch
  (`lib/notification-settings.ts`, default ON so an untouched device keeps the
  pre-#24 behavior). Both must allow delivery.
- **The master switch is a RECONCILE INPUT, not a call-site guard.** It is
  passed to `computeReconcile` as `enabled`; while false the pass returns
  `toCancel: [...pendingIds]` and schedules / fires nothing
  (`lib/reminders/reminder-scheduler.ts`). Merely skipping the delivery call
  would leave the OS holding the schedules a previous pass created, so the
  switch would not take effect until they expired. `use-reminder-delivery.ts`
  reads the stored value BEFORE its first reconcile (otherwise it would
  schedule and immediately withdraw) and re-reconciles on every preference
  poke — that poke is the "即时生效" path, not a poll.
- **Reminder delivery channel (issue #63):** the 「提醒方式」 picker
  (`reminderChannel`) chooses WHO notifies: `app` (default) / `calendar` /
  `both`. `calendar`/`both` write one alarm-backed calendar event per
  scheduled reminder through `use-calendar-sync.ts` +
  `lib/calendar-sync/reminder-plan.ts`; `calendar` additionally suppresses the
  app's notification, otherwise the same reminder rings twice. Suppression is
  permission-aware: `calendarOwnsReminderDelivery()` returns false on web/Tauri
  and when the calendar permission is not `granted`, so the app keeps
  delivering and Settings explains why the calendar did not take over. The
  reminder events have their own mapping map, independent of the 「写入系统日历」
  action-sync switch; native-only is a hard platform rule, not a UI preference.
- The one-shot first-run guide (`components/notification-optin-dialog.tsx`,
  mounted in the root layout inside `UpdatePromptProvider`, beside
  `IosInstallPrompt`)
  shows only while the OS state is `undetermined` AND the user has never been
  asked, and it records BOTH answers (`optInPromptSeen`) — a declined user is
  never re-nagged (issue #24 AC3). A preference READ failure counts as
  "already shown": the alternative is a dialog on every launch. It skips
  plain web where the browser exposes no Notification API (iOS Safari before
  「添加到主屏幕」) — a guide whose button cannot do anything is worse than none.
- Device preferences use the `lib/theme.ts` / `lib/habit-reminders.ts` platform
  matrix (native → `expo-secure-store`, web/Tauri → `localStorage`, Node →
  memory). EXCEPTION (#109): `lib/time-presets.ts` uses a plain JSON file
  under `expo-file-system` on native because these usage counters are not
  secrets. The storage choice is independent of the wheel gesture fix.
  Secrets still use the matrix. Do NOT store them through `packages/db/src/owner-token.ts`: the
  desktop stronghold backend enforces a two-key contract and rejects any other
  key with `storage.multi-key` — it is for secrets, not preferences. (The
  matrix is now duplicated across four modules; consolidating it is worthwhile
  but must not ride along on an unrelated feature.)

## Tag (packages/ui)

- tone → palette (Paper Serenity solid warm fills, no alpha tints for
  neutral/accent/warning): neutral = `surface-container` + muted;
  accent = `secondary-fixed` + accent; warning = `tag-earth-3` amber;
  danger = danger tint.
- Optional `dot` (live-indicator dot, e.g. the 正在澄清 badge) and `count`
  (solid circular count badge, e.g. the 待处理 control).

## ContextChip / ProgressBar (packages/ui)

- `ContextChip` (`packages/ui/src/components/context-chip.tsx`): the single
  owner of the five earth-tone pairs (`tag-earth-N-bg/-text` in
  `colors.json`). Tone is chosen by the exported pure `contextTone(name)`
  (djb2 hash % 5) — deterministic, so user-created contexts get a stable
  color too. The tone class string is applied to the container **and** the
  `<Text>` (native runtimes do not cascade text styles). Two shapes: no
  `onPress` = read-only row chip (`accessibilityRole="text"`); with
  `onPress` = selector chip (role button, `active` adds an accent border,
  hitSlop gives a 44pt target around the 22px visual pill).
- `ProgressBar` (`packages/ui/src/components/progress-bar.tsx`): thin (h-1.5)
  fully-rounded bar — accent fill on a `border/80` track; `value` is a
  [0, 1] ratio clamped inside the component; exposes
  `accessibilityRole="progressbar"` + `accessibilityValue` (width is never
  the only signal).

- **DateTimePicker 按窗口宽度重排**：`datetime` 模式在 `width >= 720` 时用
  `max-w-4xl`，状态横幅下方分左右两栏 —— 左栏是快捷日期 + 日历，右栏是
  时间区（滚轮、分钟工具条、常用时段）。日期与时间必须同时可见，不允许在
  宽窗口里继续用固定 `max-w-md` 把日期或时间挤到滚动区外。窄窗口保持单列，
  顺序是 横幅 → 时间区 → 快捷日期 → 日历；滚轮必须在首屏。`date` / `time`
  模式的宽屏内容限制在 `max-w-2xl` / `max-w-xl`，单列控件不拉成通栏。
  跨 720px 重挂载滚轮时，必须用当前 `hour` / `minute` 重新同步滚动偏移；
  只依赖 `mode` 的同步 effect 会让新滚轮停在 0，可见行与确认值不一致。
- **DateTimePicker 模态弹窗与滚动体布局（Issue #50）**：
  在未设显式固定 `height` 的弹窗容器中（仅有 `max-height`），内部主体 `ScrollView` 严禁使用 `flex-1`（即 `flexGrow: 1, flexShrink: 1, flexBasis: 0`）。在 React Native Yoga 布局引擎下，未确定主轴高度的容器无法向 `flexBasis: 0` 的子项分配剩余空间，会导致滚动区域固有尺寸测量为 0、整个中间时间转盘坍塌消失。应使用 `className="shrink"` / `style={{ flexGrow: 0, flexShrink: 1 }}`，让 `ScrollView` 自适应由内容撑开，并在内容总高超过容器 `max-height` 约束时触发弹性收缩和内部滚动。
- **DateTimePicker 日历格子的无障碍标签**：日期网格会补齐整周，相邻月份的日子出现在首尾（如 10 月 1 日与 11 月 1 日同屏）。本月格子用 `日 N`，补位格子必须用 `M月D日` —— 否则两个无障碍名称相同的按钮既无法被屏幕阅读器区分，也让 `getByLabelText` 在测试里抛 "multiple elements"。

## MarkdownNote (packages/ui)

- `MarkdownNote` (`packages/ui/src/components/markdown-note.tsx`) is the ONE renderer
  for user-authored Markdown (today: the action `note`). It parses through
  `parseMarkdown` in `packages/core/src/lib/markdown.ts` — never add a second
  parser, and never introduce a Markdown runtime dependency (`packages/core`
  is dependency-free by rule).
- Two modes, chosen by where the text sits: `mode="block"` (default) keeps one
  `<Text>` per block and is for places where the note IS the content (project
  detail); `mode="inline"` flattens every block into one paragraph with ` · `
  separators and is required wherever a `numberOfLines` truncation must keep
  working (the Now card uses `numberOfLines={2}`). An inline note that grows
  into a document must not push the row taller.
- The parser NEVER throws and never drops characters: anything outside the
  supported subset (unpaired `**`, `[x](y`, lone backticks) renders literally.
  Do not "clean up" such input before rendering — a note is free text, and
  swallowing a character is worse than showing a stray asterisk.
- Links open only in `block` mode AND only when the caller passes
  `onLinkPress` (`Linking` is a platform concern; `packages/ui` must not
  import it). Inline mode renders link text without a handler on purpose.
- The editor always holds the RAW Markdown. The 「预览 / 编辑」 toggle is a
  read-only view of the same string — never write the rendered output back
  into the field, and reset the preview flag whenever the edited entity
  changes so reopening the form never lands on a stale preview.

## App update (Settings 「应用更新」 card + shared update dialog)

- ONE flow behind two entry points: `apps/mobile/lib/app-update.ts` (feed fetch,
  version compare, installer pick, Tauri IPC wrappers) →
  `components/auto-update-dialog.tsx` (`UpdatePromptProvider`: the single
  checking state machine + the dialog). `hooks/use-app-update.ts` only holds
  the Settings card's preferences and version/channel display; it must NOT
  grow a second check/download state machine. The dialog is not a second
  implementation of the hook.
- **Manual and background checks share the dialog.** `useUpdatePrompt()`
  (consumed by Settings) exposes `checkForUpdates()` and `checking`; a manual
  press opens the same modal immediately in the `checking` state and lands on
  `发现新版本` / `已是最新版本` / `检查失败`. The background notifier opens
  ONLY when a newer version exists and is not suppressed. Manual checks are an
  explicit user action: they ignore 「稍后再说」 / 「跳过此版本」.
- **A download task owns its release until it ends.** The desktop shell has ONE
  global download slot (`download_update` returns Ok while downloading;
  `get_download_progress` reads that same task). While a download / install is
  active, pin the release that started it: a manual re-check reopens THAT task,
  not the newly preferred channel, and must not start a second download. Apply
  a channel preference read during the task only after it ends, and only if it
  actually changed — task completion alone must NOT reset a channel the user
  explicitly picked in the dialog (default stable + beta download → keep beta).
  At the point a target really changes, clear the old download state and drop
  late progress / done / error callbacks from the old tag. The install button
  may only use the CURRENT task's completed download — never an installer
  downloaded for another channel or version.
- **Background checks run at startup and every 6 hours** while the app stays
  open (`AUTO_UPDATE_CHECK_INTERVAL_MS`), so a long-running desktop window does
  not miss a release. Each pass re-reads the preferences, so turning 「自动检查更新」
  off in Settings takes effect on the next pass. A check does not disturb an
  already-open dialog.
- **Dismissals are persisted per exact version**: 「稍后再说」 snoozes the version
  for 24 hours (`snoozeUpdateVersion` / `isUpdateSuppressed`), 「跳过此版本」 keeps
  it quiet until a higher version appears (`skipUpdateVersion`). The notifier
  never re-prompts a suppressed version in a later session.
- **Auto-download** (`getAutoDownloadPreference`, default on) starts the in-app
  package download as soon as the available-update dialog is shown, but only
  where in-app install exists (Tauri shell / Android). The install itself is
  always the user's explicit action.
- The ChangeLog in the dialog is the GitHub release **body**, rendered as-is
  (source contract: the release-notes pitfall in
  `project/quality-guidelines.md`). Do not re-parse or re-format it.
- **The Settings card renders only the version, channel preference, the two
  auto-update switches, and the 「检查更新」 button.** Installer buttons,
  download progress, version selection and failure copy live in the dialog;
  do not reintroduce an inline result card beside the button.
- **Desktop install goes through `install_update_and_restart`.** The Rust command
  (`apps/desktop/src-tauri/src/lib.rs`) mounts the `.dmg`, spawns a detached
  helper that waits for the app to exit, `ditto`s the new bundle over the running
  one, clears quarantine and relaunches it; on Windows it launches the NSIS
  installer and exits. The user never has to quit the app or drag the installer.
  `open_downloaded_file` hands the file to the OS (Finder / NSIS) — that is the
  manual FALLBACK only (the install-failure state), never the primary
  「立即安装并重启」 button.
- After the install command resolves, clear the installing flag only on Linux
  (system installer, no exit) — on macOS / Windows the process is already exiting
  and the promise never settles.
- The dialog polls download progress with a 400 ms interval **plus one
  immediate read** after `download_update`, so a finished download shows without
  waiting a full interval.

## Settings & Multi-Section Screens

- **4-Panel Category Switching**: Group settings into four focused category panels (「通用」、「通知与声音」、「数据与同步」、「关于」) and render **only the active panel** at a time (resetting panel scroll to top on switch) instead of stacking every section into one long scrolling page. On desktop (`lg+`), render a pinned left category rail (`w-48`) alongside a `max-w-2xl` content panel inside the shared `max-w-6xl` tab container; on mobile (`< lg`), render a compact 4-segment switcher directly under `ScreenHeader`. Hide platform-unsupported blocks completely (e.g. omit the system calendar controls when `!calendarPermission.supported` on Web) rather than rendering dead placeholder notices. Avoid nested card-in-card wrappers (e.g. `回收站` and `诊断与反馈` sit as flat interactive rows inside their parent cards).
- **Desktop Width Constraint**: Single-column form screens (e.g. the clarify wizard) constrain content width to `max-w-2xl` (~672px) centered horizontally on wide viewports, preventing distorted full-width text inputs. The Settings tab is a main tab and follows the shared `max-w-6xl` main-tab width (see 桌面端视口与导航规范), while keeping its active right-hand settings panel at `max-w-2xl` for comfortable scanning and form alignment.
- **Component Cell Integration**: Prefer integrating single-purpose entry rows (such as 习惯管理 or 回收站) as list cells inside parent section cards (with icon badge and right `chevron-forward` / button) over creating isolated standalone single-row cards.

## Forbidden

- `console.*`, `alert()`, direct network calls, direct SQLite access in components.
- Side effects in render (assignment, `setState` during render, subscription setup — use effects or the data layer).
- Business rules (clarify logic, skip counting, deadline math) in components — that belongs in `packages/core`.
