import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { TextInput, Linking } from 'react-native';
import { GlobalTools, type GlobalToolsProps } from '@/components/global-tools';
import type { InboxItem } from '@nextdo/core';

const mockNow = new Date('2026-12-30T02:00:00.000Z');
const mockWrite = jest.fn<Promise<void>, [unknown, InboxItem]>();
const mockDb = {};
jest.mock('@powersync/react', () => ({ usePowerSync: () => mockDb }));
jest.mock('@nextdo/db', () => ({
  wrapDb: () => mockDb,
  addInboxItem: (db: unknown, item: InboxItem) => mockWrite(db, item),
}));
jest.mock('@/hooks/use-app-clock', () => ({ useAppClock: () => mockNow }));
beforeEach(() => {
  mockWrite.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});
type Row = Record<string, string>;
const row: Row = {
  kind: 'next',
  group: 'action',
  id: '1',
  title: '北岸',
  status: 'open',
  note: '原备注',
};
const input = () => screen.getByLabelText('搜索关键词');
const capture = () => screen.getByPlaceholderText(/记下任何事/);
// Avoid formatting the entire React fiber on each waitFor poll before save resolves.
const noCapture = () => expect(screen.queryByPlaceholderText(/记下任何事/) === null).toBe(true);
const tap = (text: string) => fireEvent.press(screen.getByText(text));
const enter = (extra = {}) =>
  fireEvent(capture(), 'keyPress', { nativeEvent: { key: 'Enter', ...extra } });
const meeting = '明天下午三点开会';
const save = () => tap('记录');
function mount(options: Partial<GlobalToolsProps> = {}, route = '项目详情') {
  const keys = new Set<Parameters<GlobalToolsProps['subscribeKey']>[0]>();
  const requests = new Set<(source: string) => void>();
  const search = jest.fn<Promise<Row[]>, [string]>().mockResolvedValue([row]);
  const detail = jest.fn<Promise<Row | null>, [string, string]>().mockResolvedValue(row);
  const props: GlobalToolsProps = {
    platform: 'tauri',
    ready: 'ready',
    search,
    detail,
    subscribeKey: (fn) => {
      keys.add(fn);
      return () => {
        keys.delete(fn);
      };
    },
    subscribeCapture: (fn) => {
      requests.add(fn);
      return () => {
        requests.delete(fn);
      };
    },
    children: <TextInput accessibilityLabel={route} defaultValue="页面草稿" />,
    ...options,
  };
  const view = render(<GlobalTools {...props} />);
  function key(extra: Record<string, unknown> = {}) {
    const preventDefault = jest.fn();
    act(() => {
      keys.forEach((fn) =>
        fn({ key: 'k', ctrlKey: true, focused: true, preventDefault, ...extra }),
      );
    });
    return preventDefault;
  }
  function summon(source = '系统') {
    act(() => {
      requests.forEach((fn) => fn(source));
    });
  }
  function open() {
    key();
    expect(input()).toBeTruthy();
  }
  function type(term = '北岸') {
    fireEvent.changeText(input(), term);
  }
  async function results() {
    open();
    type();
    await screen.findByText('北岸');
  }
  function draft(text = '买牛奶') {
    summon();
    fireEvent.changeText(capture(), text);
  }
  return {
    key,
    summon,
    open,
    type,
    results,
    draft,
    search,
    detail,
    update: (changes: Partial<GlobalToolsProps>) =>
      view.rerender(<GlobalTools {...props} {...changes} />),
  };
}

it('S16 refreshes an open query on commit and undo', async () => {
  const app = mount({ revision: 0 });
  await app.results();
  for (const revision of [1, 2]) {
    app.search.mockResolvedValue([
      {
        ...row,
        group: revision === 1 ? 'completed' : 'action',
        status: revision === 1 ? 'done' : 'open',
      },
    ]);
    app.update({ revision });
    await waitFor(() => expect(app.search).toHaveBeenCalledTimes(revision + 1));
    expect(input().props.value).toBe('北岸');
    expect(screen.getAllByText('北岸')).toHaveLength(1);
    expect(screen.getByText(revision === 1 ? '已完成' : '行动')).toBeTruthy();
  }
});
it.each(['initial', 'spaces', 'clear'])('S19 %s shows prompt', async (mode) => {
  const app = mount();
  if (mode === 'clear') {
    await app.results();
    app.type('');
  } else {
    app.open();
    if (mode === 'spaces') app.type('   ');
  }
  expect(screen.getByText(/输入.*搜索|输入关键词/)).toBeTruthy();
  expect(screen.queryByText('北岸')).toBeNull();
  expect(app.search).toHaveBeenCalledTimes(mode === 'clear' ? 1 : 0);
});
it('S20 no matches, query editable', async () => {
  const app = mount();
  app.search.mockResolvedValueOnce([]);
  app.open();
  app.type('不存在42');
  await screen.findByText(/没有找到|无结果|未找到/);
  app.type();
  await screen.findByText('北岸');
});
it.each(['error', 'rows'])('S21 late %s ignored', async (mode) => {
  const app = mount();
  let finish!: () => void;
  app.search.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        finish = () =>
          mode === 'error' ? reject(new Error('旧错误')) : resolve([{ ...row, title: '北风' }]);
      }),
  );
  app.open();
  app.type('北');
  await waitFor(() => expect(app.search).toHaveBeenCalledWith('北'));
  app.type();
  await screen.findByText('北岸');
  await act(async () => finish());
  expect(screen.getByText('北岸')).toBeTruthy();
  expect(screen.queryByText(/北风|旧错误|搜索失败/)).toBeNull();
});
it('S22 waiting is not empty', async () => {
  const app = mount();
  app.search.mockReturnValue(new Promise(() => {}));
  app.open();
  app.type();
  await screen.findByText(/搜索中|查询中/);
  expect(screen.queryByText(/没有找到|无结果|未找到/)).toBeNull();
});
it('S23 retry retained query', async () => {
  const app = mount();
  app.search.mockRejectedValueOnce(new Error('读取错误'));
  app.open();
  app.type();
  await screen.findByText(/搜索失败/);
  expect(input().props.value).toBe('北岸');
  tap('重试');
  await screen.findByText('北岸');
  expect(app.search).toHaveBeenLastCalledWith('北岸');
  expect(screen.queryByText(/搜索失败/)).toBeNull();
});

for (const platform of ['web', 'tauri'])
  for (const route of ['主标签', '项目详情']) {
    it.each(['metaKey', 'ctrlKey'])('U01 ' + platform + ' ' + route + ' %s', (modifier) => {
      const app = mount({ platform }, route);
      expect(app.key({ ctrlKey: false, [modifier]: true })).toHaveBeenCalled();
      expect(input().props.autoFocus).toBe(true);
      app.type();
      expect(input().props.value).toBe('北岸');
    });
  }
it.each([true, false])('U02 repeat=%s keeps query', (repeat) => {
  const app = mount();
  app.open();
  app.type();
  app.key({ repeat });
  expect(input().props.value).toBe('北岸');
});
it.each([
  { ctrlKey: false },
  { shiftKey: true },
  { altKey: true },
  { metaKey: true },
  { isComposing: true },
  { keyCode: 229 },
])('U03 ignore %j', (extra) => {
  const app = mount();
  expect(app.key(extra)).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('搜索关键词')).toBeNull();
  app.open();
});
it('U03 capture wins', () => {
  const app = mount();
  app.draft();
  expect(app.key()).not.toHaveBeenCalled();
  expect(capture().props.value).toBe('买牛奶');
  expect(mockWrite).not.toHaveBeenCalled();
});
it.each(['web', 'ios', 'android'])('U04 %s touch', async (platform) => {
  mount({ platform });
  fireEvent.press(screen.getByLabelText('搜索'));
  fireEvent.changeText(input(), '北岸');
  fireEvent.press(await screen.findByText('北岸'));
  await screen.findByLabelText('返回搜索结果');
  fireEvent.press(screen.getByLabelText('返回搜索结果'));
  fireEvent.press(screen.getByLabelText('关闭搜索'));
  expect(screen.queryByLabelText('搜索关键词')).toBeNull();
});
it.each(['next', 'calendar', 'habit'])('U05 second same-title %s', async (kind) => {
  const app = mount();
  const second = { ...row, kind, id: '2', note: '第二条备注', localDate: '20261230' };
  app.search.mockResolvedValue([{ ...row, kind }, second]);
  app.detail.mockResolvedValue(second);
  app.open();
  app.type();
  await waitFor(() => expect(screen.getAllByText('北岸')).toHaveLength(2));
  fireEvent.press(screen.getAllByText('北岸')[1]!);
  await screen.findByLabelText('返回搜索结果');
  expect(app.detail).toHaveBeenCalledWith(kind, '2');
  expect(screen.getByText(/第二条备注|12.*30/)).toBeTruthy();
  expect(screen.getByText(/未完成|进行中|待办/)).toBeTruthy();
});
const at = '2026-12-30T12:00:00.000Z';
const details: [string, Row, RegExp[]][] = [
  [
    'U06',
    { kind: 'project', group: 'project', outcome: '入住目标', status: 'active' },
    [/入住目标/, /进行中|活跃/],
  ],
  ['U07', { kind: 'inbox', group: 'inbox', capturedAt: at }, [/12.*30/]],
  [
    'U08',
    { kind: 'reference', group: 'reference', url: 'https://example.org', note: '资料备注' },
    [/example.org/, /资料备注/],
  ],
  [
    'U09',
    { kind: 'next', group: 'completed', status: 'done', completedAt: at },
    [/下一步|行动/, /12.*30/],
  ],
  ['U09', { kind: 'do_now', group: 'completed', completedAt: at }, [/当场完成|立即完成/, /12.*30/]],
];
it.each(details)('%s read-only %j', async (_code, data, patterns) => {
  const url = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const item = { id: '1', title: '北岸', ...data };
  const app = mount();
  app.search.mockResolvedValue([item]);
  app.detail.mockResolvedValue(item);
  await app.results();
  tap('北岸');
  await screen.findByLabelText('返回搜索结果');
  expect(screen.getByText('北岸')).toBeTruthy();
  for (const pattern of patterns) expect(screen.getByText(pattern)).toBeTruthy();
  expect(url).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
});
it.each(['Escape', 'button', 'system'])('U10 %s restores page', async (mode) => {
  const app = mount();
  await app.results();
  tap('北岸');
  fireEvent.press(await screen.findByLabelText('返回搜索结果'));
  expect(input().props.value).toBe('北岸');
  expect(screen.getByText('北岸')).toBeTruthy();
  if (mode === 'Escape') app.key({ key: 'Escape', ctrlKey: false });
  else if (mode === 'system') fireEvent(input(), 'requestClose');
  else fireEvent.press(screen.getByLabelText('关闭搜索'));
  expect(screen.queryByLabelText('搜索关键词')).toBeNull();
  expect(screen.getByLabelText('项目详情').props.defaultValue).toBe('页面草稿');
});
it('U11 deleted before selection', async () => {
  const app = mount();
  app.detail.mockResolvedValue(null);
  await app.results();
  tap('北岸');
  await waitFor(() => {
    expect(app.detail).toHaveBeenCalled();
    expect(!screen.queryByText('北岸') || !!screen.queryByText(/不可用|已删除/)).toBe(true);
  });
  expect(screen.queryByLabelText('返回搜索结果')).toBeNull();
});
it('U12 detail retry', async () => {
  const app = mount();
  app.detail.mockRejectedValueOnce(new Error('读取错误'));
  await app.results();
  tap('北岸');
  await screen.findByText(/查看失败|详情.*失败/);
  expect(input().props.value).toBe('北岸');
  tap('北岸');
  await screen.findByLabelText('返回搜索结果');
});

it('D01 focus and type', () => {
  const app = mount();
  app.draft();
  expect(capture().props.autoFocus).toBe(true);
  expect(capture().props.value).toBe('买牛奶');
});
it('D02 original route survives restoration', () => {
  const app = mount();
  app.summon();
  expect(capture()).toBeTruthy();
  tap('稍后再说');
  expect(screen.getByLabelText('项目详情')).toBeTruthy();
});
it('D03 suspend search during capture', async () => {
  const app = mount();
  await app.results();
  app.draft();
  expect(capture().props.value).toBe('买牛奶');
  tap('稍后再说');
  expect(input().props.value).toBe('北岸');
  expect(mockWrite).not.toHaveBeenCalled();
});
it.each(['Now', '收集箱', '专注', '系统'])('D04 %s duplicate requests preserve draft', (route) => {
  const app = mount({}, route);
  app.summon(route);
  fireEvent.changeText(capture(), '买牛奶');
  app.summon();
  app.summon();
  expect(capture().props.value).toBe('买牛奶');
  expect(mockWrite).not.toHaveBeenCalled();
});
it.each(['ready', 'failed'] as const)('D06 queued while loading then %s', (ready) => {
  const app = mount({ ready: 'loading' });
  app.summon();
  app.summon();
  noCapture();
  app.update({ ready });
  if (ready === 'ready') {
    expect(capture()).toBeTruthy();
    tap('稍后再说');
    noCapture();
  } else {
    expect(screen.getByText(/初始化失败/)).toBeTruthy();
    noCapture();
  }
  expect(mockWrite).not.toHaveBeenCalled();
});
it('D07 warning and manual fallback', async () => {
  mount({ warning: '快捷键不可用，请手动收集' });
  expect(screen.getByText(/快捷键不可用/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('手动收集'));
  fireEvent.changeText(capture(), '手动');
  save();
  await waitFor(noCapture);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});
it('D11 unfocused web ignores shortcut', () => {
  const app = mount({ platform: 'web' });
  expect(app.key({ focused: false })).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('搜索关键词')).toBeNull();
  app.open();
});

it.each(['button', 'Enter'])('C01 offline %s writes once with app clock', async (mode) => {
  const app = mount();
  app.draft('  买牛奶  ');
  if (mode === 'button') save();
  else enter();
  await waitFor(noCapture);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect(mockWrite).toHaveBeenCalledWith(
    mockDb,
    expect.objectContaining({ title: '买牛奶', capturedAt: mockNow.toISOString() }),
  );
  app.summon();
  expect(capture().props.value).toBe('');
});
it('C02 preview but save raw only', async () => {
  const clarify = jest.fn();
  const app = mount({ onCapturedAndClarify: clarify });
  app.draft(meeting);
  expect(screen.getByText('日程')).toBeTruthy();
  save();
  await waitFor(noCapture);
  expect(mockWrite.mock.calls[0]?.[1]).toEqual({
    id: expect.any(String),
    title: meeting,
    createdAt: mockNow.toISOString(),
    updatedAt: mockNow.toISOString(),
    capturedAt: mockNow.toISOString(),
    deletedAt: null,
  });
  expect(clarify).not.toHaveBeenCalled();
});
it.each(['', '   '])('C03 empty %j', (text) => {
  mount().draft(text);
  enter();
  expect(screen.getByText('记录')).toBeDisabled();
  expect(mockWrite).not.toHaveBeenCalled();
  expect(capture()).toBeTruthy();
});
it('C04 pending save guards duplicates and dismissal', async () => {
  let resolve!: () => void;
  mockWrite.mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  mount().draft();
  save();
  tap('记录中…');
  enter();
  tap('稍后再说');
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect(capture().props.value).toBe('买牛奶');
  await act(async () => resolve());
  await waitFor(noCapture);
});
it.each(['Escape', '关闭弹窗', '关闭速记弹窗', '稍后再说'])('C05 cancel %s', (mode) => {
  const app = mount();
  app.draft(meeting);
  if (mode === 'Escape') enter({ key: 'Escape' });
  else if (mode === '稍后再说') tap(mode);
  else fireEvent.press(screen.getByLabelText(mode));
  noCapture();
  expect(mockWrite).not.toHaveBeenCalled();
  app.summon();
  expect(capture().props.value).toBe('');
  expect(screen.queryByText('日程')).toBeNull();
});
async function failSave() {
  mockWrite.mockRejectedValueOnce(new Error('本地写入失败'));
  const app = mount();
  app.draft(meeting);
  save();
  await screen.findByText(/写入失败|保存失败|记录失败/);
  return app;
}
it('C06 null after failed write preserves preview', async () => {
  await failSave();
  expect(capture().props.value).toBe(meeting);
  expect(screen.getByText('日程')).toBeTruthy();
  expect(screen.getByText('记录')).toBeEnabled();
  expect(mockWrite).toHaveBeenCalledTimes(1);
});
it('C07 unexpected rejection releases saving lock', async () => {
  mount({
    onAdd: async () => {
      throw new Error('保存失败');
    },
  }).draft();
  save();
  await screen.findByText(/保存失败|记录失败/);
  expect(capture().props.value).toBe('买牛奶');
  expect(screen.getByText('记录')).toBeEnabled();
});
it('C08 correct and retry', async () => {
  const app = await failSave();
  fireEvent.changeText(capture(), '修正');
  save();
  await waitFor(noCapture);
  expect(mockWrite).toHaveBeenCalledTimes(2);
  expect(mockWrite.mock.calls[1]?.[1].title).toBe('修正');
  app.summon();
  expect(screen.queryByText(/失败/)).toBeNull();
});
it('C09 cancel clears error', async () => {
  const app = await failSave();
  tap('稍后再说');
  noCapture();
  app.summon();
  expect(capture().props.value).toBe('');
  expect(screen.queryByText(/失败/)).toBeNull();
  fireEvent.changeText(capture(), '新内容');
  save();
  await waitFor(noCapture);
  expect(mockWrite.mock.calls[1]?.[1].title).toBe('新内容');
});
it('C10 clarify gets stored identity and preview', async () => {
  const clarify = jest.fn();
  const app = mount({ onCapturedAndClarify: clarify }, '收集箱');
  app.summon('收集箱');
  fireEvent.changeText(capture(), meeting);
  tap('记录并澄清');
  await waitFor(() => expect(clarify).toHaveBeenCalledTimes(1));
  expect(clarify).toHaveBeenCalledWith(
    expect.objectContaining({ id: mockWrite.mock.calls[0]?.[1].id }),
    expect.objectContaining({ kind: 'calendar', time: '15:00' }),
  );
});
it.each([{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }])(
  'C11 editing Enter %j',
  (extra) => {
    mount().draft();
    enter(extra);
    expect(mockWrite).not.toHaveBeenCalled();
    expect(capture().props.value).toBe('买牛奶');
  },
);
