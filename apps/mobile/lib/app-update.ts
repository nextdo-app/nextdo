/**
 * 应用更新检查（设置 → 检查更新）。
 *
 * 版本源是本仓库的 GitHub Release。**所有对外地址都必须先加
 * `UPDATE_PROXY_PREFIX` 加速前缀再请求/打开**——直连 GitHub 在国内极慢
 * 甚至超时，而代理对 `github.com` 能正常转发（已实测）。因此本文件里出现的
 * 每一个 GitHub 原始地址都只作为 `viaProxy()` 的拼接素材，永远不会被直接
 * fetch / openURL。
 *
 * ## 为什么查版本不用 GitHub API
 *
 * 最早的实现请求 `api.github.com/repos/…/releases/latest`。它在国内浏览器里
 * 是坏的：加速代理是**共享出口 IP**，而 GitHub 的未认证 API 限额是每 IP 每
 * 小时 60 次 —— 代理 IP 很快就被打满，实测直接返回
 * `403 API rate limit exceeded`（见 `.trellis/spec/project/quality-guidelines.md`
 * 的同款记录）。未认证的客户端应用也无法附带 token，限额无解。
 *
 * 从 releases.atom 读取版本与更新说明，无法取得时再跟随
 * releases/latest 的 302 跳转，直接从最终地址取 tag。
 *
 * 安装包地址按 `<tag>` + 固定文件名规则**拼出来**，不再从 API 的 assets 列表读。
 * release 流水线（`.github/workflows/release.yml`）对每个平台的文件名是确定
 * 的，且上传用 `if-no-files-found: error`，所以「tag 存在 = 该平台安装包存在」
 * 成立。代价是万一某个平台当次没产出，按钮会 404 —— 所以「查看全部安装包」
 * 这个入口任何时候都渲染，用户总能自己找到文件。
 *
 * 本模块负责 URL 拼接、版本号比较、tag 解析、按平台拼安装包，以及
 * 网络调用 `fetchLatestRelease()`；平台探测与当前版本读取也在这里（都不需要
 * React）。界面只通过共享的更新弹窗（`components/auto-update-dialog.tsx`）
 * 读取检查结果，不直接触碰本模块的网络部分（component-guidelines：屏幕不碰
 * 平台模块）。
 */
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { isReactNativeRuntime } from '@nextdo/db';

/** 唯一的 release 源仓库。 */
export const UPDATE_REPO = 'nextdo-app/nextdo';

/** 下载加速代理前缀。**一切对外请求都拼在它后面，绝不直连 GitHub。 */
export const UPDATE_PROXY_PREFIX = 'https://proxyd.picpi.top/';

/** 「最新 release」入口的原始地址（仅作拼接素材，不直接请求）——它会 302 到带 tag 的地址。 */
const RELEASE_LATEST = `https://github.com/${UPDATE_REPO}/releases/latest`;

/** release 页面（原始地址，仅作拼接素材，不直接打开）。 */
const RELEASE_PAGE = `https://github.com/${UPDATE_REPO}/releases/latest`;

/** releases.atom feed 原始地址（包含包含预发布版在内的所有 release 记录）。 */
const RELEASES_ATOM = `https://github.com/${UPDATE_REPO}/releases.atom`;

/** release 资源下载前缀（原始地址，仅作拼接素材）。 */
const RELEASE_DOWNLOAD = `https://github.com/${UPDATE_REPO}/releases/download`;

/** 版本查询超时（毫秒）。国内网络抖动常见，超时后按失败提示而不是一直转圈。 */
const REQUEST_TIMEOUT_MS = 10_000;

/** 给一个 GitHub 原始地址套上加速代理前缀。 */
export function viaProxy(url: string): string {
  return `${UPDATE_PROXY_PREFIX}${url}`;
}

/** 实际请求「最新版本」的地址。 */
export function latestReleaseUrl(): string {
  return viaProxy(RELEASE_LATEST);
}

/** 实际请求 releases.atom feed 的地址。 */
export function releasesAtomUrl(): string {
  return viaProxy(RELEASES_ATOM);
}

/** 实际打开的 release 页面地址（可选指定 tag，未指定时打开 latest）。 */
export function releasePageUrl(tag?: string): string {
  if (tag !== undefined && tag.trim() !== '') {
    return viaProxy(`https://github.com/${UPDATE_REPO}/releases/tag/${tag.trim()}`);
  }
  return viaProxy(RELEASE_PAGE);
}

/* ------------------------------------------------------------------ *
 * 版本号比较
 * ------------------------------------------------------------------ */

interface ParsedVersion {
  core: number[];
  prerelease: string | null;
}

/** 拆版本号：去 `v` 前缀，数字段与预发布后缀分开。 */
function parseVersion(value: string): ParsedVersion {
  const [core = '', ...rest] = value.trim().replace(/^v/i, '').split('-');
  const coreNumbers = core.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
  return {
    core: coreNumbers,
    prerelease: rest.length > 0 ? rest.join('-') : null,
  };
}

/**
 * 比较两段预发布后缀（调用方已确认两侧都非空），按 semver 的标识符规则逐段比。
 *
 * 不能整串比字符串：`'beta.10' < 'beta.9'` 在字典序下成立（`'1' < '9'`），
 * 于是刚发的 `.10` 会被判成比 `.9` 旧 —— 这个缺陷只在预发布序号进位到两位
 * 数时才出现，恰好是最需要它正确的时候（发版后第一次检查更新）。
 *
 * 规则：点号分段逐段比较；纯数字段按数值比，非数字段按字典序比；数字段低于
 * 非数字段；段数少的一方更低（`beta` < `beta.1`）。
 */
function comparePrerelease(left: string, right: string): number {
  const leftParts = left.split('.');
  const rightParts = right.split('.');
  const length = Math.max(leftParts.length, rightParts.length);
  for (let i = 0; i < length; i += 1) {
    const leftPart = leftParts[i];
    const rightPart = rightParts[i];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftIsNumeric = /^\d+$/.test(leftPart);
    const rightIsNumeric = /^\d+$/.test(rightPart);
    if (leftIsNumeric && rightIsNumeric) {
      return Number(leftPart) > Number(rightPart) ? 1 : -1;
    }
    if (leftIsNumeric !== rightIsNumeric) return leftIsNumeric ? -1 : 1;
    return leftPart > rightPart ? 1 : -1;
  }
  return 0;
}

/**
 * 比较两个版本号：`-1` 左小、`0` 相等、`1` 左边新。
 *
 * 数字段逐位比较（缺失位按 0 补齐，所以 `0.2` == `0.2.0`）；数字段全等时
 * 正式版高于预发布版（`0.1.4` > `0.1.4-beta.1`），两个预发布版按
 * `comparePrerelease` 逐段比，兼容历史版本号。
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  const length = Math.max(left.core.length, right.core.length);
  for (let i = 0; i < length; i += 1) {
    const leftPart = left.core[i] ?? 0;
    const rightPart = right.core[i] ?? 0;
    if (leftPart !== rightPart) return leftPart > rightPart ? 1 : -1;
  }
  if (left.prerelease === right.prerelease) return 0;
  // 无预发布后缀 = 正式版，排在其余预发布版之后。
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  return comparePrerelease(left.prerelease, right.prerelease);
}

// 自动检查与自动下载保持各自的设备偏好。
export const AUTO_UPDATE_CHECK_KEY = 'nextdo.settings.auto-update-check';

interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

interface WebStorageHost {
  localStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
}

function createMemoryStore(): KeyValue {
  const map = new Map<string, string>();
  return {
    async getItem(key) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
  };
}

function createStorage(): KeyValue {
  if (isReactNativeRuntime()) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const store = require('expo-secure-store') as {
        getItemAsync(key: string): Promise<string | null>;
        setItemAsync(key: string, value: string): Promise<void>;
      };
      return {
        getItem: (key) => store.getItemAsync(key),
        setItem: (key, value) => store.setItemAsync(key, value),
      };
    } catch {
      return createMemoryStore();
    }
  }
  const host = globalThis as unknown as WebStorageHost;
  if (host.localStorage !== undefined) {
    const ls = host.localStorage;
    return {
      async getItem(key) {
        return ls.getItem(key);
      },
      async setItem(key, value) {
        ls.setItem(key, value);
      },
    };
  }
  return createMemoryStore();
}

const preferenceStorage = createStorage();

/**
 * 获取是否开启自动检查更新（默认开启）。
 */
export async function getAutoUpdateCheckPreference(): Promise<boolean> {
  try {
    const stored = await preferenceStorage.getItem(AUTO_UPDATE_CHECK_KEY);
    if (stored !== null) {
      return stored === 'true';
    }
  } catch {
    // 降级使用默认
  }
  return true;
}

/**
 * 持久化保存是否开启自动检查更新。
 */
export async function setAutoUpdateCheckPreference(enabled: boolean): Promise<void> {
  try {
    await preferenceStorage.setItem(AUTO_UPDATE_CHECK_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略异常
  }
}

/** 自动下载更新偏好键（默认开启，仅对能应用内安装的桌面端 / 安卓生效）。 */
export const AUTO_DOWNLOAD_UPDATE_KEY = 'nextdo.settings.auto-download-update';

/** 「跳过此版本」记录键：存版本号，同版本不再提醒。 */
export const UPDATE_SKIPPED_VERSION_KEY = 'nextdo.settings.update-skipped-version';

/** 「稍后再说」记录键：JSON `{ version, until }`。 */
export const UPDATE_SNOOZE_KEY = 'nextdo.settings.update-snooze';

/** 「稍后再说」的静默时长：24 小时后同一版本再次提醒（Sparkle 的 Remind Me Later 语义）。 */
export const UPDATE_SNOOZE_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * 获取是否开启自动下载更新（默认开启）。
 *
 * 开启时，发现新版本后由更新弹窗在后台自动下载安装包，用户只需决定何时重启安装。
 */
export async function getAutoDownloadPreference(): Promise<boolean> {
  try {
    const stored = await preferenceStorage.getItem(AUTO_DOWNLOAD_UPDATE_KEY);
    if (stored !== null) {
      return stored === 'true';
    }
  } catch {
    // 降级使用默认
  }
  return true;
}

/** 持久化保存是否开启自动下载更新。 */
export async function setAutoDownloadPreference(enabled: boolean): Promise<void> {
  try {
    await preferenceStorage.setItem(AUTO_DOWNLOAD_UPDATE_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略异常
  }
}

/** 记录用户「跳过此版本」；该版本不再提醒，出现更高版本时会重新提醒。 */
export async function skipUpdateVersion(version: string): Promise<void> {
  try {
    await preferenceStorage.setItem(UPDATE_SKIPPED_VERSION_KEY, version);
  } catch {
    // 忽略异常
  }
}

/** 记录「稍后再说」：`UPDATE_SNOOZE_DURATION_MS` 内不再提醒同一版本。 */
export async function snoozeUpdateVersion(version: string): Promise<void> {
  try {
    await preferenceStorage.setItem(
      UPDATE_SNOOZE_KEY,
      JSON.stringify({ version, until: Date.now() + UPDATE_SNOOZE_DURATION_MS }),
    );
  } catch {
    // 忽略异常
  }
}

/**
 * 某个版本当前是否应保持安静（用户跳过，或「稍后再说」尚未到期）。
 *
 * 只按精确版本号匹配：更新的版本号永远会重新提醒。存储不可用时按「未静音」
 * 处理 —— 宁可多提醒一次，也不漏掉更新。
 */
export async function isUpdateSuppressed(version: string): Promise<boolean> {
  try {
    const skipped = await preferenceStorage.getItem(UPDATE_SKIPPED_VERSION_KEY);
    if (skipped === version) return true;
    const snoozedRaw = await preferenceStorage.getItem(UPDATE_SNOOZE_KEY);
    if (snoozedRaw !== null) {
      const snoozed = JSON.parse(snoozedRaw) as { version?: unknown; until?: unknown };
      if (
        snoozed !== null &&
        typeof snoozed === 'object' &&
        snoozed.version === version &&
        typeof snoozed.until === 'number' &&
        Date.now() < snoozed.until
      ) {
        return true;
      }
    }
  } catch {
    // 解析或读取失败 → 当作未静音
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * tag 解析 + 按平台拼安装包
 * ------------------------------------------------------------------ */

/** 包含详细元数据的 release 描述。 */
export interface ReleaseInfo {
  tag: string;
  version: string;
  publishedAt: string | null;
  /** 该版本的更新说明（ChangeLog / Release Notes）。 */
  notes: string | null;
}

/**
 * 将 Atom feed 中 HTML 格式的更新说明清洗为易读纯文本格式。
 */
export function cleanAtomReleaseNotes(rawHtml: string): string | null {
  if (!rawHtml || rawHtml.trim() === '') return null;
  const decoded = rawHtml
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, '\n\n$1\n\n')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<strong>(.*?)<\/strong>/gi, '$1')
    .replace(/<b>(.*?)<\/b>/gi, '$1')
    .replace(/<code>(.*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '');

  const cleaned = decoded
    .split('\n')
    .map((line) => line.trim())
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n')
    .trim();

  return cleaned !== '' ? cleaned : null;
}

/** 格式化 ISO 时间为简洁日期（YYYY-MM-DD）。 */
export function formatReleaseDate(isoString: string | null): string {
  if (!isoString) return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(isoString);
  return match && match[1] !== undefined ? match[1] : isoString;
}

/** 解析出来的最新 release。 */
export interface LatestRelease {
  /** 原始 tag（形如 `v0.1.4`）。 */
  tag: string;
  /** 去掉 `v` 前缀的版本号。 */
  version: string;
}

/** 一个可下载的安装包（URL 已带加速代理前缀）。 */
export interface ReleaseDownload {
  label: string;
  url: string;
}

/**
 * 从「跳转后的最终地址」里取 tag。
 *
 * `https://github.com/<repo>/releases/latest` 302 到 `…/releases/tag/v0.1.3`，
 * fetch 透明跟随后最终地址就是这个。代理会把原始 URL 整段包在
 * `https://proxyd.picpi.top/` 后面，所以这里不锚定域名，只认路径里的
 * `/releases/tag/<tag>` —— 代理换域名也不会失效。
 *
 * 取不到就返回 `null`（调用方落到「解析失败」），绝不抛异常。
 */
export function parseLatestTag(finalUrl: string): string | null {
  const match = /\/releases\/tag\/([^/?#]+)/.exec(finalUrl);
  if (match === null || match[1] === undefined) return null;
  const tag = decodeURIComponent(match[1]);
  return tag.replace(/^v/i, '') === '' ? null : tag;
}

/**
 * 从 GitHub releases.atom feed 的 XML 文本中提取 release tag 列表（按 feed 顺序）。
 *
 * Atom Feed 每个 entry 均有形如 `/releases/tag/<tag>` 的 link 或 id：
 * `<link rel="alternate" type="text/html" href="https://github.com/.../releases/tag/v0.1.5-beta.3"/>`
 * 纯正则提取，不引入第三方 XML 解析库以保持体积轻量。
 */
export function parseAtomFeedTags(atomXml: string): string[] {
  const matches = atomXml.matchAll(/\/releases\/tag\/([^"/?#\s]+)/g);
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const rawTag = match[1];
    if (rawTag !== undefined && rawTag !== '') {
      const decoded = decodeURIComponent(rawTag);
      if (!seen.has(decoded)) {
        seen.add(decoded);
        tags.push(decoded);
      }
    }
  }
  return tags;
}

/**
 * 从 GitHub releases.atom feed 的 XML 文本中提取包含更新日期的完整 release 记录列表。
 */
export function parseAtomFeedEntries(atomXml: string): ReleaseInfo[] {
  const entries: ReleaseInfo[] = [];
  const seen = new Set<string>();
  const entryRegex = /<entry[\s\S]*?<\/entry>/g;
  const entryMatches = atomXml.matchAll(entryRegex);

  for (const match of entryMatches) {
    const block = match[0];
    const tagMatch = /\/releases\/tag\/([^"/?#\s]+)/.exec(block);
    if (!tagMatch || tagMatch[1] === undefined) continue;
    const rawTag = decodeURIComponent(tagMatch[1]);
    const version = rawTag.replace(/^v/i, '');
    if (version === '' || seen.has(version)) continue;
    seen.add(version);

    const updatedMatch = /<updated>([^<]+)<\/updated>/.exec(block);
    const publishedAt = updatedMatch && updatedMatch[1] ? updatedMatch[1].trim() : null;

    const contentMatch = /<content[^>]*>([\s\S]*?)<\/content>/.exec(block);
    const notes = contentMatch && contentMatch[1] ? cleanAtomReleaseNotes(contentMatch[1]) : null;

    entries.push({
      tag: rawTag,
      version,
      publishedAt,
      notes,
    });
  }
  return entries;
}

// 统一发布前已发过 0.2.0 至 0.2.7。它们的版本号更高，但代码早于 0.1.10。
// 历史预发布标签也不能成为更新目标。Atom 和重定向共用同一规则。
function isUpdateTag(tag: string): boolean {
  return /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) && !/^v0\.2\.[0-7]$/.test(tag);
}


/**
 * 安装包命名规则：release 流水线给每个平台产出的文件名后缀（与版本号无关，
 * 所以跨版本通用）。见 `.github/workflows/release.yml`。
 */
const DOWNLOADS_BY_PLATFORM = {
  windows: [{ suffix: '_x64-setup.exe', label: 'Windows 安装程序' }],
  linux: [
    { suffix: '_amd64.deb', label: 'Linux · deb' },
    { suffix: '_amd64.AppImage', label: 'Linux · AppImage' },
  ],
} as const satisfies Record<string, ReadonlyArray<{ suffix: string; label: string }>>;

/** macOS 的两个 CPU 架构各自对应的文件后缀。 */
const MAC_SUFFIX: Record<MacArch, { suffix: string; label: string }> = {
  aarch64: { suffix: '_aarch64.dmg', label: 'macOS 安装包（Apple 芯片）' },
  x86_64: { suffix: '_x64.dmg', label: 'macOS 安装包（Intel）' },
};

/**
 * Android 的 CPU ABI。release 流水线给每个 ABI 单独产出一个 .apk
 * （`.github/workflows/release.yml` 的 build-android 矩阵），而单个 APK 里
 * 只有它自己那份原生库 —— 下错 ABI 的产物是「解析软件包时出现问题」，
 * 不是慢一点。所以安卓和 macOS 一样按机器挑，绝不把几个 ABI 并列给用户猜。
 */
export type AndroidAbi = 'arm64-v8a' | 'armeabi-v7a' | 'x86' | 'x86_64';

/** Android 各 ABI 对应的安装包后缀。 */
const ANDROID_SUFFIX: Record<AndroidAbi, { suffix: string; label: string }> = {
  'arm64-v8a': { suffix: '_android_arm64-v8a.apk', label: 'Android 安装包' },
  'armeabi-v7a': { suffix: '_android_armeabi-v7a.apk', label: 'Android 安装包（32 位）' },
  x86: { suffix: '_android_x86.apk', label: 'Android 安装包（x86）' },
  x86_64: { suffix: '_android_x86_64.apk', label: 'Android 安装包（x86_64）' },
};

/** 有安装包可下的平台；`macos` / `android` 不在其中（它们按机器架构单独挑，见 `pickDownloads`）。 */
export type DownloadPlatform = keyof typeof DOWNLOADS_BY_PLATFORM | 'android';

/** 运行平台（用于挑选安装包）。 */
export type UpdatePlatform = DownloadPlatform | 'macos' | 'ios' | 'web';

/**
 * 按 release 的 tag 拼出当前平台可用的安装包（URL 已加代理前缀）。
 *
 * `macos` 只在 `macArch` 已知时给**一个**包：macOS 的 .dmg 不通用，下错架构
 * 装不上。探测不到架构时返回空数组，由设置页退化成「去 release 页自选」，
 * 绝不把两个架构一起丢给用户让他猜。
 */
export function pickDownloads(
  release: LatestRelease,
  platform: UpdatePlatform,
  macArch: MacArch | null = null,
  androidAbi: AndroidAbi = 'arm64-v8a',
): ReleaseDownload[] {
  const version = release.version;
  if (platform === 'macos') {
    if (macArch === null) return [];
    const rule = MAC_SUFFIX[macArch];
    return [
      {
        label: rule.label,
        url: viaProxy(`${RELEASE_DOWNLOAD}/${release.tag}/Nextdo_${version}${rule.suffix}`),
      },
    ];
  }
  if (platform === 'android') {
    // 与 macOS 同理：探测不到 ABI 时给最常见的 arm64（现实中的机器绝大多数是它），
    // 而不是把四个架构一起丢给用户。
    const rule = ANDROID_SUFFIX[androidAbi];
    return [
      {
        label: rule.label,
        url: viaProxy(`${RELEASE_DOWNLOAD}/${release.tag}/Nextdo_${version}${rule.suffix}`),
      },
    ];
  }
  // macos / android 已在上面各自分支处理，剩下能查表的就是 windows / linux；
  // ios / web 查不到（undefined）→ 空数组，由屏幕退化成 release 页入口。
  const rules = DOWNLOADS_BY_PLATFORM[platform as keyof typeof DOWNLOADS_BY_PLATFORM];
  if (rules === undefined) return [];
  return rules.map((rule) => ({
    label: rule.label,
    url: viaProxy(`${RELEASE_DOWNLOAD}/${release.tag}/Nextdo_${version}${rule.suffix}`),
  }));
}

/* ------------------------------------------------------------------ *
 * 运行环境探测
 * ------------------------------------------------------------------ */

/**
 * 当前运行的平台。原生直接读 `Platform.OS`；web（含 Tauri 桌面壳）从 UA 判
 * 操作系统——裸 `window` / `navigator` 不在 Expo 的 lib 类型里，必须走
 * `globalThis` 的带类型视图（hook-guidelines Rule 4）。
 *
 * 注意判序：Android / iOS 的 UA 里也含 `Linux` / `Mac OS X` 字样，所以必须
 * 先按 `Platform.OS` 短路，否则网页版在手机上会被判成 Linux 桌面。
 */
export function detectUpdatePlatform(): UpdatePlatform {
  const host = globalThis as {
    window?: { navigator?: { userAgent?: string } };
  };
  const os = host.window?.navigator?.userAgent ?? '';
  const platformName = Platform.OS;

  if (platformName === 'ios') return 'ios';
  if (platformName === 'android') return 'android';
  if (platformName !== 'web') return 'web';

  if (/windows|win32|win64/i.test(os)) return 'windows';
  if (/mac ?os|macintosh/i.test(os)) return 'macos';
  if (/linux|x11|cros/i.test(os)) return 'linux';
  return 'web';
}

/** 本机当前版本号（读 app.json 的 `version`）；读不到时返回空串。 */
export function currentAppVersion(): string {
  return Constants.expoConfig?.version ?? '';
}

/**
 * macOS 的 CPU 架构。`.dmg` 按架构分发的，所以必须知道本机是哪种，
 * 否则用户要么下错装不上，要么被两个按钮逼着猜。
 */
export type MacArch = 'aarch64' | 'x86_64';

/** Tauri IPC 桥的最小形状（照抄 reminders/adapters/tauri.ts 的约定，不引 `@tauri-apps/api`）。 */
interface TauriInternals {
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
}

function normalizeArch(value: unknown): MacArch | null {
  // Rust 侧回 `std::env::consts::ARCH`（aarch64 / x86_64），
  // 浏览器 UA 高熵字段回 'arm' / 'x86' —— 两种写法都归一化。
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  if (normalized === 'aarch64' || normalized === 'arm' || normalized === 'arm64') return 'aarch64';
  if (normalized === 'x86_64' || normalized === 'x86' || normalized === 'x64') return 'x86_64';
  return null;
}

/**
 * 探测 macOS 架构；探测不到返回 `null`（调用方据此退化成 release 页链接，
 * 而不是猜一个架构）。
 *
 * 两条路，顺序有讲究：
 *
 * 1. **Tauri 桌面壳** —— 问 Rust 侧（`current_arch` 命令）。这是唯一在
 *    WKWebView 里可靠的来源：WKWebView 的 UA 不含 CPU 架构，Safari 也一样。
 * 2. **浏览器** —— `navigator.userAgentData` 的高熵 `architecture`。只有
 *    Chromium 系（Chrome / Edge）实现，Safari 没有这个 API。
 *
 * 探测失败（没有桥、没有 userAgentData、字段缺失）一律 resolve 成 `null`，
 * 绝不 reject：架构只影响下哪个安装包，探测不了不该让「检查更新」整体失败。
 */
export async function detectMacArch(): Promise<MacArch | null> {
  const host = globalThis as {
    window?: {
      __TAURI_INTERNALS__?: TauriInternals;
      navigator?: {
        userAgentData?: {
          getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }>;
        };
      };
    };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke !== undefined) {
    try {
      return normalizeArch(await bridge.invoke('current_arch'));
    } catch {
      // 桌面壳是旧版本（没有这个命令）→ 落到浏览器那条路。
    }
  }
  const getHighEntropyValues = host.window?.navigator?.userAgentData?.getHighEntropyValues;
  if (getHighEntropyValues === undefined) return null;
  try {
    const values = await getHighEntropyValues.call(host.window!.navigator!.userAgentData!, [
      'architecture',
    ]);
    return normalizeArch(values?.architecture);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * 网络
 * ------------------------------------------------------------------ */

/** 检查失败的原因（屏幕据此给中文文案，逻辑层不持有文案）。 */
export type UpdateFailureReason = 'network' | 'http' | 'payload';

/** `fetchLatestRelease` 的结果——不抛异常，调用方按 `ok` 分支。 */
export type LatestReleaseResult =
  | { ok: true; release: ReleaseInfo }
  | { ok: false; reason: UpdateFailureReason };

async function fetchReleaseFromLatest(): Promise<LatestReleaseResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(latestReleaseUrl(), {
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok) return { ok: false, reason: 'http' };
    const tag = parseLatestTag(response.url);
    if (!tag || !isUpdateTag(tag)) return { ok: false, reason: 'payload' };
    return { ok: true, release: { tag, version: tag.slice(1), publishedAt: null, notes: null } };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** 统一的更新入口。仅在 Feed 不可用或没有有效版本时请求 latest。 */
export async function fetchLatestRelease(): Promise<LatestReleaseResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(releasesAtomUrl(), { signal: controller.signal });
    if (response.ok) {
      if (typeof response.text === 'function') {
        const entries = parseAtomFeedEntries(await response.text());
        const release = entries
          .filter((entry) => isUpdateTag(entry.tag))
          .sort((a, b) => compareVersions(b.version, a.version))[0];
        if (release) return { ok: true, release };
      }
      const tag = parseLatestTag(response.url);
      if (tag && isUpdateTag(tag)) {
        return { ok: true, release: { tag, version: tag.slice(1), publishedAt: null, notes: null } };
      }
    }
  } catch {
    // 代理可能不提供 Atom，继续用独立的超时请求 latest。
  } finally {
    clearTimeout(timer);
  }
  return fetchReleaseFromLatest();
}

/**
 * 打开外部链接。
 *
 * 在 Tauri 桌面端壳内，WKWebView/WebView2 默认拦截 window.open 弹窗；
 * 此时通过 Tauri IPC bridge 调用原生的 `open_url` 命令打开系统默认浏览器。
 * 在移动端或普通浏览器中，优雅回落到 React Native 的 `Linking.openURL`。
 */
export async function openExternalUrl(url: string): Promise<void> {
  const host = globalThis as {
    window?: {
      __TAURI_INTERNALS__?: TauriInternals;
    };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke !== undefined) {
    try {
      await bridge.invoke('open_url', { url });
      return;
    } catch {
      // 若桌面壳命令异常，回落到 Linking.openURL
    }
  }
  await Linking.openURL(url);
}

/* ------------------------------------------------------------------ *
 * 桌面端应用内下载
 *
 * 桌面端（Tauri 壳）支持在应用内直接下载安装包并自动打开安装程序，
 * 不需要跳到浏览器。三个函数分别对应 Rust 侧的三个 Tauri 命令。
 * 非 Tauri 环境下（纯浏览器 / 移动端）这些函数不应被调用——调用方
 * 先用 `isTauriDesktop()` 判断。
 * ------------------------------------------------------------------ */

/** Rust 侧 `get_download_progress` 返回的结构体。 */
export interface DesktopDownloadProgress {
  /** `idle` | `downloading` | `done` | `error` */
  state: 'idle' | 'downloading' | 'done' | 'error';
  /** 已下载字节数。 */
  downloaded_bytes: number;
  /** 文件总字节数（服务端不给 Content-Length 时为 0）。 */
  total_bytes: number;
  /** 下载完成后的本地文件路径（仅 done 状态有值）。 */
  file_path: string;
  /** 错误描述（仅 error 状态有值）。 */
  error: string;
}

/** 当前是否运行在 Tauri 桌面壳内。 */
export function isTauriDesktop(): boolean {
  const host = globalThis as {
    window?: { __TAURI_INTERNALS__?: TauriInternals };
  };
  return host.window?.__TAURI_INTERNALS__?.invoke !== undefined;
}

/**
 * 启动桌面端后台下载。`url` 是已加代理前缀的安装包完整地址。
 *
 * 调用后前端应立即开始用 `pollDesktopDownloadProgress()` 轮询进度。
 * 重复调用在下载进行中会被 Rust 侧静默忽略（幂等）。
 */
export async function startDesktopDownload(url: string): Promise<void> {
  const host = globalThis as {
    window?: { __TAURI_INTERNALS__?: TauriInternals };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke === undefined) {
    throw new Error('Not running in Tauri desktop shell');
  }
  await bridge.invoke('download_update', { url });
}

/** 轮询下载进度。返回 Rust 侧的 `DownloadProgress` 结构体快照。 */
export async function pollDesktopDownloadProgress(): Promise<DesktopDownloadProgress> {
  const host = globalThis as {
    window?: { __TAURI_INTERNALS__?: TauriInternals };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke === undefined) {
    return { state: 'idle', downloaded_bytes: 0, total_bytes: 0, file_path: '', error: '' };
  }
  return (await bridge.invoke('get_download_progress')) as DesktopDownloadProgress;
}

/** 用系统默认程序打开已下载的安装包（macOS 挂 DMG、Windows 执行 EXE 等）。 */
export async function openDownloadedInstaller(filePath: string): Promise<void> {
  const host = globalThis as {
    window?: { __TAURI_INTERNALS__?: TauriInternals };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke === undefined) {
    throw new Error('Not running in Tauri desktop shell');
  }
  await bridge.invoke('open_downloaded_file', { filePath });
}

/**
 * 桌面端应用内自动安装更新并重启。
 *
 * 在 macOS 上：静默挂载 DMG，提取新版应用，启动独立的后台更新辅助脚本并优雅退出主应用，
 * 由脚本完成 Applications 目录下的文件覆盖、清除隔离属性、卸载 DMG 并重启新版应用。
 * 彻底解决用户手动拖动覆盖时因「应用正在运行」而失败的问题。
 * 在 Windows 上：启动 NSIS 安装程序并优雅退出主应用。
 */
export async function installDesktopUpdateAndRestart(filePath: string): Promise<void> {
  const host = globalThis as {
    window?: { __TAURI_INTERNALS__?: TauriInternals };
  };
  const bridge = host.window?.__TAURI_INTERNALS__;
  if (bridge?.invoke === undefined) {
    throw new Error('Not running in Tauri desktop shell');
  }
  await bridge.invoke('install_update_and_restart', { filePath });
}

/* ------------------------------------------------------------------ *
 * Android 应用内安装
 *
 * 安卓过去只能「跳到浏览器下 APK」：下载交给我不知情的浏览器，回来后用户还得
 * 自己在文件管理器里找到那个文件点安装，而浏览器还常常直接把 APK 拦下来。
 * 这里把两件事搬进应用：
 *
 * 1. `downloadAndroidUpdate()` —— 用 expo-file-system 把 APK 下到应用缓存目录（带进度）；
 * 2. `installAndroidUpdate()` —— 用 expo-intent-launcher 把 APK 交给系统安装器。
 *
 * 系统安装器仍会弹确认框，首次还要用户允许「安装未知应用」—— 这是 Android
 * 的安全边界，任何应用都绕不过去；除此之外用户不必再动手。
 * 两个原生模块都按需 `require`：web / 桌面壳 / jest 里根本不会加载它们。
 * ------------------------------------------------------------------ */

/** expo-file-system 里我们用到的部分（`File` / `Paths`）的最小形状。 */
interface ExpoFileSystemFile {
  uri: string;
  /** Android：可交给外部应用读取的 content:// URI。 */
  contentUri: string;
}

interface ExpoFileSystemApi {
  File: (new (...uris: unknown[]) => ExpoFileSystemFile) & {
    downloadFileAsync(
      url: string,
      destination: ExpoFileSystemFile,
      options?: {
        /** 目标文件已存在时覆盖而不是报错 —— 重试一次下载不该先手动清缓存。 */
        idempotent?: boolean;
        onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
      },
    ): Promise<ExpoFileSystemFile>;
  };
  Paths: { cache: unknown };
}

/** expo-intent-launcher 里我们用到的部分。 */
interface ExpoIntentLauncherApi {
  startActivityAsync(
    activityAction: string,
    params?: { data?: string; type?: string; flags?: number },
  ): Promise<{ resultCode: number }>;
}

function loadFileSystemModule(): ExpoFileSystemApi | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as ExpoFileSystemApi;
  } catch {
    return null;
  }
}

function loadIntentLauncherModule(): ExpoIntentLauncherApi | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-intent-launcher') as ExpoIntentLauncherApi;
  } catch {
    return null;
  }
}

/**
 * 本机能否走「应用内下载 + 系统安装器」这条路。
 *
 * 三个条件都必须成立：安卓运行环境，且两个原生模块真的能加载。
 *（Expo Go / 纯 web / 桌面壳里 `Platform.OS` 就不是 `android`；将来若某个构建
 * 没有带上模块，这里也会如实返回 false，调用方据此退回浏览器下载。）
 */
export function canInstallUpdateInApp(): boolean {
  return (
    Platform.OS === 'android' &&
    loadFileSystemModule() !== null &&
    loadIntentLauncherModule() !== null
  );
}

/** 下载后的 APK 固定落在缓存目录，同名幂等覆盖（重试不会越堆越大）。 */
const ANDROID_APK_FILENAME = 'nextdo-update.apk';

/**
 * 从设备支持的 ABI 列表里挑我们能提供的那个。
 *
 * `expo-device` 在 64 位机器上回的是按优先级排的列表（如
 * `['arm64-v8a', 'armeabi-v7a', 'armeabi']`），但列表里也可能出现
 * `'arm64 v8'` 这种人类可读写法，所以这里只做「包含判断」，不假设顺序。
 * 一个都没有（探测不到 / web）时按 arm64-v8a —— 现实中绝大多数机器都是它。
 */
export function pickAndroidAbi(supported: readonly string[] | null | undefined): AndroidAbi {
  if (supported === null || supported === undefined) return 'arm64-v8a';
  const normalized = supported.map((abi) => abi.trim().toLowerCase());
  // 顺序即优先级：64 位的 arm64 优先，其次 32 位 arm，最后才是模拟器用的 x86。
  const preference: readonly AndroidAbi[] = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
  for (const abi of preference) {
    if (normalized.includes(abi)) return abi;
  }
  return 'arm64-v8a';
}

/** 本机 CPU ABI（供挑选安装包）；非安卓或探测失败按 arm64-v8a。 */
export async function detectAndroidAbi(): Promise<AndroidAbi> {
  if (Platform.OS !== 'android') return 'arm64-v8a';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const device = require('expo-device') as { supportedCpuArchitectures?: string[] | null };
    return pickAndroidAbi(device.supportedCpuArchitectures ?? null);
  } catch {
    return 'arm64-v8a';
  }
}

/** 下载进度（`totalBytes` 为 -1 表示服务端没给 Content-Length）。 */
export interface AndroidDownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
}

/**
 * 把安卓安装包下载到应用缓存目录，返回本地 `file://` 地址。
 *
 * 失败（网络 / 非 2xx / 落盘失败）会 reject —— 调用方按下载失败展示，
 * 不在这里吞掉。
 */
export async function downloadAndroidUpdate(
  url: string,
  onProgress?: (progress: AndroidDownloadProgress) => void,
): Promise<string> {
  const fs = loadFileSystemModule();
  if (fs === null) {
    throw new Error('expo-file-system is unavailable');
  }
  const target = new fs.File(fs.Paths.cache, ANDROID_APK_FILENAME);
  const file = await fs.File.downloadFileAsync(url, target, {
    idempotent: true,
    ...(onProgress === undefined
      ? {}
      : {
          onProgress: (data: { bytesWritten: number; totalBytes: number }) => {
            onProgress({ downloadedBytes: data.bytesWritten, totalBytes: data.totalBytes });
          },
        }),
  });
  return file.uri;
}

/**
 * 将本地 APK 文件解析为系统安装器可读的 `content://` URI。
 *
 * Android 7+（API 24+）禁止向外部应用暴露 `file://` URI（触发 FileUriExposedException）。
 * Expo SDK 57 的 `File` 实例不再暴露 `contentUri` 属性，必须通过 `expo-file-system/legacy`
 * 的 `getContentUriAsync`（底层调用 `FileProvider.getUriForFile`）获取 `content://` URI。
 */
async function resolveAndroidContentUri(fileUri: string): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const legacyFs = require('expo-file-system/legacy') as {
      getContentUriAsync?: (uri: string) => Promise<string>;
    };
    if (typeof legacyFs.getContentUriAsync === 'function') {
      return await legacyFs.getContentUriAsync(fileUri);
    }
  } catch {
    // fallback to filesystem module
  }
  const fs = loadFileSystemModule();
  if (fs !== null) {
    const anyFs = fs as unknown as { getContentUriAsync?: (uri: string) => Promise<string> };
    if (typeof anyFs.getContentUriAsync === 'function') {
      return await anyFs.getContentUriAsync(fileUri);
    }
    const file = new fs.File(fileUri) as unknown as { contentUri?: string };
    if (typeof file.contentUri === 'string' && file.contentUri !== '') {
      return file.contentUri;
    }
  }
  return fileUri;
}

/**
 * 调起系统安装器安装已下载的 APK。
 *
 * 三处不能改：
 * - 必须传 `content://` URI（直接给 `file://` 会触发 FileUriExposedException），
 *   由 `getContentUriAsync` 经 FileProvider 暴露；
 * - `flags = 1`（FLAG_GRANT_READ_URI_PERMISSION）把该文件的读权限授给安装器；
 * - MIME 为 `application/vnd.android.package-archive`，否则没有应用能处理这个 Intent。
 *
 * 注意这个 Promise 要等系统安装界面关闭才 resolve：它只代表「安装器已在台上」，
 * 不代表装成了 —— 装成功时本应用进程会被替换掉。
 *
 * 前置条件：清单里必须有 `REQUEST_INSTALL_PACKAGES`（见 app.json 的
 * `expo.android.permissions`），否则系统会直接忽略这个 Intent，用户看到的就是
 * 「点了立即安装没反应」。
 */
export async function installAndroidUpdate(fileUri: string): Promise<void> {
  const launcher = loadIntentLauncherModule();
  if (launcher === null) {
    throw new Error('native modules are unavailable');
  }
  const contentUri = await resolveAndroidContentUri(fileUri);
  await launcher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1,
  });
}

/** 本应用在 Android 上的包名（`package:` 形式的系统设置 URI 需要它）。 */
function currentAndroidPackageName(): string {
  const configured = Constants.expoConfig?.android?.package;
  return typeof configured === 'string' && configured !== '' ? configured : 'com.nextdo.mobile';
}

/**
 * 打开「允许安装未知应用」的系统设置页（Android 8+ 的应用内安装开关）。
 *
 * 清单里的 `REQUEST_INSTALL_PACKAGES` 只是声明能力：这个开关不开，系统会拦下
 * 安装器而不报错 —— 表现与缺权限时一样，都是「点了没反应」。Obtainium 等自更新
 * 应用同样要先引导用户过这一步，然后才能把 APK 交给安装器。
 */
export async function openAndroidInstallPermissionSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const launcher = loadIntentLauncherModule();
  if (launcher !== null) {
    try {
      await launcher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', {
        data: `package:${currentAndroidPackageName()}`,
      });
      return;
    } catch {
      // 个别 ROM 没有这个设置页 —— 退回应用详情页，权限入口在里面。
    }
  }
  try {
    await Linking.openSettings();
  } catch {
    // 系统设置也打不开时，界面上的文字引导仍然在，静默返回。
  }
}