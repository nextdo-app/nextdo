import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@nextdo/ui';
import { useAddInboxItem } from '@/hooks/use-add-inbox-item';
import {
  ActiveCapture,
  QuickCaptureModal,
  type QuickCaptureModalProps,
} from './quick-capture-modal';
import { SearchDialog } from './search-dialog';
import { OpenSearch, SearchEntry } from './search-entry';

import type { SearchResult } from '@nextdo/db';
import type { subscribeKey } from '@/lib/app-keys';

type SearchRow = Partial<Record<keyof SearchResult, string | null>>;
export interface GlobalToolsProps {
  children: ReactNode;
  platform: string;
  ready: 'loading' | 'ready' | 'failed';
  subscribeKey: typeof subscribeKey;
  revision?: number;
  watch?: () => () => void;
  subscribeCapture: (listener: (source: string) => void) => () => void;
  search: (term: string) => Promise<SearchRow[]>;
  detail: (kind: string, id: string) => Promise<SearchRow | null>;
  onCapturedAndClarify?: QuickCaptureModalProps['onCapturedAndClarify'];
  onAdd?: QuickCaptureModalProps['onAdd'];
  warning?: string;
  entry?: 'inline' | 'header';
}

function Capture({
  close,
  onAdd,
  onCapturedAndClarify,
}: Pick<GlobalToolsProps, 'onAdd' | 'onCapturedAndClarify'> & { close: () => void }) {
  const { add, error } = useAddInboxItem();
  return (
    <QuickCaptureModal
      visible
      onAdd={onAdd ?? add}
      error={error}
      onClose={close}
      onCaptured={close}
      onCapturedAndClarify={
        onCapturedAndClarify &&
        ((item, schedule) => {
          close();
          onCapturedAndClarify(item, schedule);
        })
      }
    />
  );
}

export function GlobalTools({
  children,
  ready,
  platform,
  subscribeKey,
  subscribeCapture,
  search,
  detail,
  revision,
  watch,
  onAdd,
  onCapturedAndClarify,
  warning,
  entry = 'inline',
}: GlobalToolsProps) {
  const [searching, setSearching] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const activeCapture = useRef<(() => void) | null>(null);
  const summon = useCallback(() => {
    if (activeCapture.current) activeCapture.current();
    else setCapturing(true);
  }, []);
  const open = useCallback(() => setSearching(true), []);

  useEffect(() => {
    if (searching) return watch?.();
  }, [searching, watch]);

  useEffect(() => {
    if (platform === 'tauri') return subscribeCapture(summon);
  }, [platform, subscribeCapture, summon]);

  useEffect(() => {
    if (ready !== 'ready' || capturing || (platform !== 'web' && platform !== 'tauri')) return;
    return subscribeKey((event) => {
      if (
        activeCapture.current ||
        event.focused === false ||
        event.key.toLowerCase() !== 'k' ||
        Boolean(event.metaKey) === Boolean(event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      if (!event.repeat) open();
    });
  }, [ready, platform, capturing, subscribeKey, open]);

  return (
    <ActiveCapture.Provider value={activeCapture}>
      <OpenSearch.Provider value={ready === 'ready' ? open : null}>
        {ready === 'failed' ? (
          <Text className="p-3 text-danger">本地数据库初始化失败，请重新启动应用</Text>
        ) : null}
        {warning && ready === 'ready' ? (
          <View className="flex-row items-center gap-2 bg-surface px-4 py-2 dark:bg-surface-dark">
            <Text className="flex-1 text-sm text-danger">{warning}</Text>
            <Button label="手动收集" onPress={summon} size="sm" />
          </View>
        ) : null}
        {entry === 'inline' ? <SearchEntry /> : null}
        {children}
        {searching && ready === 'ready' ? (
          <SearchDialog
            visible={!capturing}
            onClose={() => setSearching(false)}
            subscribeKey={subscribeKey}
            search={search}
            detail={detail}
            revision={revision}
          />
        ) : null}
        {capturing && ready === 'ready' ? (
          <Capture
            close={() => setCapturing(false)}
            onAdd={onAdd}
            onCapturedAndClarify={onCapturedAndClarify}
          />
        ) : null}
      </OpenSearch.Provider>
    </ActiveCapture.Provider>
  );
}
