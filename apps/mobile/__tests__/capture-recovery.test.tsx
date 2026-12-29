import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QuickCaptureModal } from '@/components/quick-capture-modal';
import { subscribeDesktopCapture } from '@/lib/capture-bridge';

it('C05 cancels the picker before discarding the capture draft', async () => {
  const close = jest.fn();
  const add = jest.fn();
  render(<QuickCaptureModal visible onClose={close} onAdd={add} />);
  const input = screen.getByPlaceholderText(/记下任何事/);
  const escape = () => fireEvent(input, 'keyPress', { nativeEvent: { key: 'Escape' } });
  fireEvent.changeText(input, '明天下午三点开会');
  await act(async () => {
    fireEvent.press(screen.getByText('修改'));
  });
  expect(screen.getByLabelText('关闭选择器')).toBeTruthy();
  escape();
  expect(screen.queryByLabelText('关闭选择器')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  expect(input.props.value).toBe('明天下午三点开会');
  expect(screen.getByText('日程')).toBeTruthy();
  escape();
  expect(close).toHaveBeenCalledTimes(1);
  expect(add).not.toHaveBeenCalled();
});

it('D06 replays pending capture once after reload and only acknowledges a mounted sheet', async () => {
  let pending: number | null = 10;
  const summon = jest.fn();
  const warn = jest.fn();
  const mockListeners = new Map<string, () => void>();
  const listen = jest.fn().mockImplementation(async (name: string, handle: () => void) => {
    mockListeners.set(name, handle);
    return () => mockListeners.delete(name);
  });
  const invoke = jest.fn().mockImplementation(async (command: string, args?: { id: number }) => {
    if (command === 'register_capture') return pending !== null;
    if (command === 'restore_capture') return pending;
    if (command === 'acknowledge_capture' && args?.id === pending) pending = null;
  });
  const loadApi = async () => ({ listen, invoke });
  const stop = subscribeDesktopCapture(summon, warn, loadApi);
  await waitFor(() => expect(summon).toHaveBeenCalledTimes(1));
  expect(pending).toBe(10);
  stop();
  const unmount = subscribeDesktopCapture(summon, warn, loadApi);
  try {
    await waitFor(() => expect(summon).toHaveBeenCalledTimes(2));
    await mockListeners.get('capture-request')?.();
    expect(summon).toHaveBeenCalledTimes(2);
    summon.mock.calls[1]![0]();
    expect(pending).toBeNull();
    await mockListeners.get('capture-request')?.();
    expect(summon).toHaveBeenCalledTimes(2);
    pending = 11;
    await mockListeners.get('capture-request')?.();
    expect(summon).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls).toEqual([[''], [''], ['']]);

    // The stale wake already read an empty queue but its IPC reply is
    // still on the way when a new press arrives.
    summon.mock.calls[2]![0]();
    expect(pending).toBeNull();
    let release!: () => void;
    invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve(null);
      }),
    );
    const stale = mockListeners.get('capture-request')?.();
    pending = 12;
    await mockListeners.get('capture-request')?.();
    release();
    await stale;
    expect(summon).toHaveBeenCalledTimes(4);
    summon.mock.calls[3]![0]();
    expect(pending).toBeNull();
  } finally {
    unmount();
  }
});
