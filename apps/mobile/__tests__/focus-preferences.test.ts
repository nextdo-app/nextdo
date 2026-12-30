import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useDeviceFocusPreferences } from '@/hooks/use-focus-preferences';

const mockRead = jest.fn();
const mockWrite = jest.fn();
jest.mock('@/lib/device-storage', () => ({
  createDeviceStorage: () => ({ getItem: mockRead, setItem: mockWrite }),
}));

it.each([null, 'invalid', 'off', 'timer', 'island'])('loads local mode %s', async (mode) => {
  mockRead.mockResolvedValueOnce(mode);
  const { result } = renderHook(useDeviceFocusPreferences);
  expect(result.current.enabled).toBe(false);
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.enabled).toBe(mode === 'timer' || mode === 'island');
  expect(result.current.island).toBe(mode === 'island');
});

it('retains the saved mode on failure and disables both switches on retry', async () => {
  mockRead.mockResolvedValueOnce('island');
  const { result } = renderHook(useDeviceFocusPreferences);
  await waitFor(() => expect(result.current.island).toBe(true));
  mockWrite.mockRejectedValueOnce(new Error('quota'));
  await act(() => result.current.setMode('off'));
  expect(result.current).toMatchObject({ enabled: true, island: true, error: true });
  await act(() => result.current.setMode('off'));
  expect(result.current).toMatchObject({ enabled: false, island: false, error: false });
  expect(mockWrite).toHaveBeenLastCalledWith('nextdo.settings.focus-mode', 'off');
});
