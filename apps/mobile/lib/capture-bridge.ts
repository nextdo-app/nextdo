export interface DesktopPort {
  register: (key: string, handler: (phase: 'pressed' | 'released') => void) => () => void;
  restore: (window: 'main') => Promise<void>;
  deliver: (window: 'main') => Promise<void>;
  warn: (reason: string) => void;
  log: (reason: string) => void;
}
export function bindCapture(_port: DesktopPort, _platform: string, _window: string): () => void {
  void [_port, _platform, _window];
  return () => {};
}
