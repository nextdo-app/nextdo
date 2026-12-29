import { bindCapture } from '@/lib/capture-bridge';

// Simulated OS and Tauri window operations. Actual focus and process exit need native QA.
function desktop(platform = 'macos', label = 'main', registrationError = '') {
  const handlers = new Set<(phase: 'pressed' | 'released') => void>();
  const unregister = jest.fn();
  const port = {
    register: jest.fn((_key: string, handler: (phase: 'pressed' | 'released') => void) => {
      if (registrationError) throw new Error(registrationError);
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
        unregister();
      };
    }),
    restore: jest.fn<Promise<void>, ['main']>().mockResolvedValue(undefined),
    deliver: jest.fn<Promise<void>, ['main']>().mockResolvedValue(undefined),
    warn: jest.fn(),
    log: jest.fn(),
  };
  const start = () => bindCapture(port, platform, label);
  const stop = start();
  async function press(phase: 'pressed' | 'released' = 'pressed') {
    for (const handle of handlers) handle(phase);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { port, press, stop, start, unregister };
}

it.each([
  ['macos', 'Cmd+Shift+Space'],
  ['windows', 'Ctrl+Shift+Space'],
  ['linux', 'Ctrl+Shift+Space'],
])('D01 %s restores before delivery', async (platform, key) => {
  const { port, press } = desktop(platform);
  expect(port.register).toHaveBeenCalledWith(key, expect.any(Function));
  await press();
  expect(port.restore).toHaveBeenCalledWith('main');
  expect(port.deliver).toHaveBeenCalledWith('main');
  expect(port.restore.mock.invocationCallOrder[0]).toBeLessThan(
    port.deliver.mock.invocationCallOrder[0]!,
  );
});
it.each(['hidden', 'minimized'])('D02 restore %s main before opening', async (state) => {
  const { port, press } = desktop();
  let windowState = state;
  port.restore.mockImplementation(async () => {
    windowState = 'visible';
  });
  const states: string[] = [];
  port.deliver.mockImplementation(async () => {
    states.push(windowState);
  });
  await press();
  expect(states).toEqual(['visible']);
  expect(port.restore).toHaveBeenCalledWith('main');
});
it('D04 release never dispatches', async () => {
  const { port, press } = desktop();
  await press();
  await press('released');
  expect(port.deliver).toHaveBeenCalledTimes(1);
});
it('D05 island never binds alongside main', async () => {
  const island = desktop('macos', 'focus-island');
  const main = desktop();
  await main.press();
  await island.press();
  expect(island.port.register).not.toHaveBeenCalled();
  expect(island.port.deliver).not.toHaveBeenCalled();
  expect(main.port.deliver).toHaveBeenCalledWith('main');
});
it.each(['occupied', 'unsupported', 'denied'])('D07 %s reports manual fallback', (reason) => {
  const { port } = desktop('linux', 'main', reason);
  expect(port.warn).toHaveBeenCalledWith(expect.stringMatching(/手动|收集/));
  expect(port.deliver).not.toHaveBeenCalled();
});
it.each(['missing', 'show', 'unminimize', 'focus', 'deliver'])(
  'D08 %s failure is recoverable and private',
  async (stage) => {
    const { port, press } = desktop();
    const op = stage === 'deliver' ? port.deliver : port.restore;
    op.mockRejectedValueOnce(new Error(stage + ' PRIVATE_DRAFT'));
    await press();
    expect(port.log).toHaveBeenCalledWith(
      expect.stringMatching(/restore|deliver|窗口|传递|capture/i),
    );
    expect(port.warn).toHaveBeenCalled();
    expect(JSON.stringify([port.log.mock.calls, port.warn.mock.calls])).not.toContain(
      'PRIVATE_DRAFT',
    );
    if (stage !== 'deliver') expect(port.deliver).not.toHaveBeenCalled();
    port.deliver.mockClear();
    await press();
    expect(port.deliver).toHaveBeenCalledTimes(1);
  },
);
it('D09 rebind only once', async () => {
  const { stop, start, port, press } = desktop();
  stop();
  start();
  await press();
  expect(port.deliver).toHaveBeenCalledTimes(1);
});
it('D10 quit releases key until next launch', async () => {
  const { stop, start, port, press, unregister } = desktop();
  stop();
  expect(unregister).toHaveBeenCalledTimes(1);
  await press();
  expect(port.restore).not.toHaveBeenCalled();
  start();
  await press();
  expect(port.deliver).toHaveBeenCalledTimes(1);
});
it.each(['web', 'ios', 'android'])('D11 %s no native calls, desktop control binds', (platform) => {
  const { port, press } = desktop(platform);
  return press().then(() => {
    for (const fn of Object.values(port)) expect(fn).not.toHaveBeenCalled();
    expect(desktop().port.register).toHaveBeenCalledTimes(1);
  });
});
