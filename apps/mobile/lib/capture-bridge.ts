import { logger } from '@nextdo/core';

type Dispose = () => void;
export interface DesktopPort {
  register: (
    key: string,
    handler: (phase: 'pressed' | 'released') => void,
  ) => Dispose | Promise<Dispose>;
  restore: (window: 'main') => Promise<void>;
  deliver: (window: 'main') => Promise<void>;
  warn: (reason: string) => void;
  log: (reason: string) => void;
}

const failed = '快捷收集失败，请重试或手动收集';

export function bindCapture(port: DesktopPort, platform: string, windowLabel: string): Dispose {
  if (windowLabel !== 'main' || !['macos', 'windows', 'linux'].includes(platform)) return () => {};
  const key = platform === 'macos' ? 'Cmd+Shift+Space' : 'Ctrl+Shift+Space';
  let disposed = false;
  let pending = false;
  let checkAgain = false;
  let unregister: Dispose | undefined;

  async function handle(phase: 'pressed' | 'released') {
    if (disposed || phase !== 'pressed') return;
    if (pending) {
      // A new press can race an empty or failed restore response. Recheck
      // once after it settles. The native request ID deduplicates repeats.
      checkAgain = true;
      return;
    }
    pending = true;
    let stage = 'restore';
    try {
      await port.restore('main');
      if (disposed) return;
      stage = 'deliver';
      await port.deliver('main');
    } catch {
      if (!disposed) {
        port.log('capture ' + stage + ' failed');
        port.warn(failed);
      }
    } finally {
      pending = false;
      if (checkAgain) {
        checkAgain = false;
        await handle('pressed');
      }
    }
  }

  function unavailable() {
    if (disposed) return;
    port.log('capture shortcut registration failed');
    port.warn('快捷键不可用，请手动收集');
  }
  try {
    const registration = port.register(key, handle);
    if (typeof registration === 'function') unregister = registration;
    else
      void registration.then((stop) => {
        if (disposed) stop();
        else unregister = stop;
      }, unavailable);
  } catch {
    unavailable();
  }
  return () => {
    disposed = true;
    unregister?.();
  };
}

async function loadCaptureApi() {
  const { listen } = await import('@tauri-apps/api/event');
  const { invoke } = await import('@tauri-apps/api/core');
  return { listen, invoke };
}

// Rust owns the OS registration until process exit. Each main UI owns only its
// listeners, including cleanup if unmounted during async IPC registration.
export function subscribeDesktopCapture(
  summon: (acknowledge: () => void) => void,
  warn: (message: string) => void,
  loadApi = loadCaptureApi,
) {
  // bindCapture serializes restore and deliver. A registration response and
  // a live event may both wake us for the same native request.
  let api: Awaited<ReturnType<typeof loadCaptureApi>>;
  let restored: number | null = null;
  let delivered: number | null = null;
  const agent = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? '';
  const platform = /Macintosh/.test(agent) ? 'macos' : /Windows/.test(agent) ? 'windows' : 'linux';
  return bindCapture(
    {
      async register(key, handle) {
        api = await loadApi();
        const { listen, invoke } = api;
        const disposers: Dispose[] = [];
        const stop = () => disposers.forEach((dispose) => dispose());
        try {
          disposers.push(await listen('capture-request', () => handle('pressed')));
          disposers.push(await listen('capture-failed', () => warn(failed)));
          if (await invoke<boolean>('register_capture', { key })) handle('pressed');
          return stop;
        } catch (error) {
          stop();
          throw error;
        }
      },
      async restore() {
        restored = await api.invoke<number | null>('restore_capture');
      },
      async deliver() {
        const id = restored;
        if (id === null || delivered === id) return;
        warn('');
        summon(() => {
          void api.invoke('acknowledge_capture', { id }).catch(() => {
            if (delivered !== id) return;
            delivered = null;
            logger.warn('capture acknowledgement failed');
            warn(failed);
          });
        });
        delivered = id;
      },
      warn,
      log: (message) => logger.warn(message),
    },
    platform,
    'main',
  );
}
