import type { ReactNode } from 'react';
import type { QuickCaptureModalProps } from './quick-capture-modal';

export interface GlobalToolsProps {
  children: ReactNode;
  platform: string;
  ready: 'loading' | 'ready' | 'failed';
  subscribeKey: (
    listener: (event: { key: string; preventDefault: () => void; [key: string]: unknown }) => void,
  ) => () => void;
  revision?: number;
  subscribeCapture: (listener: (source: string) => void) => () => void;
  search: (term: string) => Promise<Record<string, string>[]>;
  detail: (kind: string, id: string) => Promise<Record<string, string> | null>;
  onCapturedAndClarify?: QuickCaptureModalProps['onCapturedAndClarify'];
  onAdd?: QuickCaptureModalProps['onAdd'];
  warning?: string;
}
export function GlobalTools({ children }: GlobalToolsProps) {
  return <>{children}</>;
}
