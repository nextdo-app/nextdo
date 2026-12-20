# Quality Guidelines

> Linting, testing requirements, review standards.

---

## Tooling (fixed, do not swap)

| Concern | Tool |
|---------|------|
| Lint | ESLint (flat config) + `typescript-eslint`; Prettier for formatting (lint handles only what Prettier can't) |
| Types | `tsc --noEmit` per package/app, aggregated by `pnpm typecheck` |
| Unit tests | Jest — `jest-expo` preset in `apps/mobile`, plain TS transform in `packages/*` and `server/app` |
| Component tests | React Native Testing Library (only where behavior — not pixels — is under test) |
| Formatting | Prettier, single config at repo root, run on save |

Root scripts (all tasks must keep them green):

```bash
pnpm lint          # eslint .
pnpm typecheck     # tsc --noEmit in every workspace
pnpm test          # jest across workspaces
```

## Web 验证门禁（交付前必过）

`pnpm lint && pnpm typecheck && pnpm test` 全绿**只是必要条件**。
面向用户的改动还必须用真实浏览器确认界面行为，否则不算验证过。

```bash
pnpm verify:web    # lint → typecheck → test → expo export --platform web → 起静态服务器
```

脚本跑完会打印 `http://localhost:4180` 并保持运行。Expo 的 web 输出是
`output: "single"`（产物只有一个 `index.html`），所以脚本内置了
index.html 回落 —— 直接访问 `/settings` 这类深层路由不会 404，不要因此
以为「路由坏了」。

浏览器环节要做的事：

- 打开上面那个地址，走一遍**本次改动涉及的用户流程**；
- 改动涉及失败路径时，确认界面确实呈现了预期的失败态，而不只是抛了异常；
- 交付说明里写清实测了哪些页面/行为、观察到了什么，不要拿「单测通过」代替。

**注入本地写失败（实测可用，2026-12-04）。** 要看数据库写失败的界面态时，
不必改代码：在页面里沿 React fiber 树找到 `memoizedProps.value` 同时带
`execute` 与 `writeTransaction` 的对象（PowerSync 数据库），执行
`CREATE TEMP TRIGGER inject_fail BEFORE INSERT ON main.ps_data__<表名>
BEGIN SELECT RAISE(ABORT, 'injected write failure'); END`。错误会沿真实写路径
回到 hook 并显示在界面上；`DROP TRIGGER temp.inject_fail` 后即可验证重试。
TEMP 触发器只属于当前数据库连接、不写进数据库文件；用完仍要显式 DROP。

**脚本驱动输入框要用真实输入事件（实测，2026-12-04）。** 用无头 Chrome
脚本测 RN Web 的受控 `TextInput` 时，原生 value setter + `dispatchEvent('input')`
或直接 `el.blur()` 这类合成 DOM 事件不会进入 React 状态：值被 React 拒回，
失焦回调也不触发，界面会显示成「没填」，看起来像 bug 其实是测法不对。改用
CDP 的 `Input.dispatchMouseEvent` 点中输入框、`Input.insertText` 输入，再点一下
空白处失焦，才等同于真人操作。

在 CI 上没有浏览器时，把这一条降级为「至少跑 `pnpm verify:web
--no-serve`」（门禁 + 构建通过），并在交付说明里注明界面未实测。

### 构建产物由 CI 产出

安装包（桌面 `.dmg` / `.exe` / `.AppImage`、Android `.apk`）不在本地构建：
推分支并开 PR，由 `.github/workflows/ci.yml` 跑门禁、`.github/workflows/release.yml`
在 `v*` tag 或 `workflow_dispatch` 时构建并发布 Release。本地构建产物
（`apps/desktop/src-tauri/target`、`apps/mobile/dist`）不要留在工作区。
发布结束后，本机只保留源码和 macOS 应用，清理本次下载的安装包及临时备份。

## Testing Requirements

- **`packages/core` (engine + domain): the strictest bar.** Pure functions are tested with
  plain fixtures: fixed `now`, fixed action pool, asserted output. Every hard-filter rule
  and every ranking signal needs at least one positive and one negative test.
  Recommendation tie-breaks must be tested (same input twice → same output).
- **`packages/db`:** query functions tested against an in-memory/local PowerSync DB or a
  SQLite fixture; schema changes must update the fixture.
- **`apps/mobile`:** test flows, not components. Minimum: Clarify flow (inbox item → each
  outcome), recommendation screen start/skip, focus session start/complete.
- **`server/app`:** the upload apply logic (upserts, append-only guards for
  `completion_records`/`review_records`, 2xx-on-rejection) tested against a temp
  Postgres (or a mocked `pg` client); both endpoints return 401 on missing/invalid
  owner token.
- A bug fix ships with a regression test that fails without the fix.
- No tests that assert on timestamps rendered from real time — pass `now` in.

## Known pitfalls

- **There are TWO `localDateKey` functions, with DIFFERENT formats.** `@nextdo/core`'s
  returns `YYYYMMDD` (no dashes) — that is `HabitDay.localDate` storage.
  `apps/mobile/lib/review-dates.ts`'s returns `YYYY-MM-DD` — that is what
  `DateTimePicker` `date` mode emits and what every form field holds. Importing
  the wrong one produces a value that fails its own regex downstream. When a
  screen needs a picker's value, take the picker-shaped key and keep the
  conversion at the boundary.
- **Do not call the GitHub API from a shipped client.** `api.github.com`
  allows 60 unauthenticated requests per IP per hour, and any CDN /
  acceleration proxy in front of it has a *shared* IP — so a rate-limited
  response is the normal case, not an edge case. The app's update check
  therefore resolves the latest release through the `…/releases/latest`
  redirect (CDN-served, un-metered) and reads the tag from the final URL
  instead. See `apps/mobile/lib/app-update.ts`.
- **The release BODY is the in-app ChangeLog — never write a file list into it.**
  The app renders exactly what `releases.atom` carries in `<content>`, which is the
  GitHub release *body* verbatim (`apps/mobile/lib/app-update.ts` →
  `parseAtomFeedEntries`). `release.yml` used to pass `--notes "Nextdo $TAG —
  $KIND. Assets: …"`, so users on older builds saw `.apk` / `.dmg` / `worker.js`
  file names under 「更新说明 (ChangeLog)」 (v0.1.6-beta.4 shipped that way). The
  body now comes from `scripts/build-release-notes.mjs` — commit subjects between
  the previous and the current tag, grouped into sections — and the release job
  checks out with `fetch-depth: 0`, because that script walks `git log`.
  Repairing a published body takes BOTH sides: `gh release view <tag> --json body`
  for the API view, and the feed the app actually reads
  (`https://proxyd.picpi.top/https://github.com/nextdo-app/nextdo/releases.atom`)
  for the rendered ChangeLog. Re-running the release workflow refreshes an
  existing release's body too (`gh release edit … --notes-file notes.md`).

## Review Standards (what a checker looks for)

1. Behavior matches `prd.md` / `design.md` for the active task; no unrequested features.
2. Dependency direction respected (`project/directory-structure.md` Rule 1); no deep imports.
3. Errors follow the typed-error convention; no swallowed catches.
4. New engine logic is deterministic (no hidden `Date.now()`, no `Math.random()` without an injected seed).
5. No new runtime dependency in `packages/core`; any new dependency anywhere is justified in the PR description.
6. No placeholder text, `TODO` without an issue link, or commented-out code.
