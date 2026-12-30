import { isReactNativeRuntime } from '@nextdo/db';

export interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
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

interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getWebLocalStorage(): WebStorageLike | null {
  const g = globalThis as {
    window?: { localStorage?: WebStorageLike };
    localStorage?: WebStorageLike;
  };
  return g.window?.localStorage ?? g.localStorage ?? null;
}

function createWebStore(): KeyValue {
  return {
    async getItem(key) {
      try {
        return getWebLocalStorage()?.getItem(key) ?? null;
      } catch {
        // A read failure is recoverable: the caller falls back to the default.
        return null;
      }
    },
    async setItem(key, value) {
      const store = getWebLocalStorage();
      if (store === null) {
        // The backend was selected while storage existed; it disappeared
        // since. Reporting success here would strand the preference.
        throw new Error('Web storage is unavailable');
      }
      // Do NOT swallow quota / private-mode refusals: the save path must
      // keep the last persisted value and the Settings switch must roll back.
      store.setItem(key, value);
    },
  };
}

/** null when the module cannot be loaded (a bare Node/jest fallback path
 *  then takes over instead of the whole read throwing). */
function createSecureStoreStore(): KeyValue | null {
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
    return null;
  }
}

export function createDeviceStorage(): KeyValue {
  const secure = isReactNativeRuntime() ? createSecureStoreStore() : null;
  return secure ?? (getWebLocalStorage() !== null ? createWebStore() : createMemoryStore());
}
