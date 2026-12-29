type AppKey = {
  key: string;
  preventDefault(): void;
  stopImmediatePropagation?(): void;
  [key: string]: unknown;
};
type KeyListener = (event: AppKey) => void;
type KeyDocument = {
  hasFocus(): boolean;
  addEventListener(type: string, listener: KeyListener, capture: boolean): void;
  removeEventListener(type: string, listener: KeyListener, capture: boolean): void;
};

// TextInput stops keydown bubbling. Escape must be consumed on keyup, before
// RN Web's Modal listener, even while the opening animation is still running.
export function subscribeKey(listener: KeyListener) {
  const doc = (globalThis as { document?: KeyDocument }).document;
  const onDown: KeyListener = (event) => {
    if (event.key !== 'Escape' && doc?.hasFocus()) listener(event);
  };
  const onUp: KeyListener = (event) => {
    if (event.key === 'Escape' && doc?.hasFocus()) listener(event);
  };
  doc?.addEventListener('keydown', onDown, true);
  doc?.addEventListener('keyup', onUp, true);
  return () => {
    doc?.removeEventListener('keydown', onDown, true);
    doc?.removeEventListener('keyup', onUp, true);
  };
}

export function modalEscape(close: () => void): KeyListener {
  return (event) => {
    if (event.key !== 'Escape') return;
    event.stopImmediatePropagation?.();
    if (!event.isComposing && event.keyCode !== 229) close();
  };
}
