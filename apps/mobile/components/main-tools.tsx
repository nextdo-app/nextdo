import { type ReactNode, useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { useGlobalSearch } from '@/hooks/use-global-search';
import { isDesktopFocusAvailable } from '@/lib/focus-island-desktop';
import { subscribeDesktopCapture } from '@/lib/capture-bridge';
import { GlobalTools, type GlobalToolsProps } from './global-tools';

import { subscribeKey } from '@/lib/app-keys';

export function MainTools({
  ready,
  children,
}: {
  ready: GlobalToolsProps['ready'];
  children: ReactNode;
}) {
  const queries = useGlobalSearch();
  const [warning, setWarning] = useState('');
  const subscribeCapture = useCallback(
    (listener: Parameters<GlobalToolsProps['subscribeCapture']>[0]) =>
      subscribeDesktopCapture((acknowledge) => listener('系统', acknowledge), setWarning),
    [],
  );
  return (
    <GlobalTools
      {...queries}
      entry="header"
      ready={ready}
      warning={warning}
      subscribeKey={subscribeKey}
      subscribeCapture={subscribeCapture}
      platform={isDesktopFocusAvailable() ? 'tauri' : Platform.OS}
    >
      {children}
    </GlobalTools>
  );
}
