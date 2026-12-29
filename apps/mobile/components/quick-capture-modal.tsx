/**
 * QuickCaptureModal (design.md §4.2):
 *
 * Lightweight iOS-style quick capture modal triggered on app launch
 * or via quick capture actions. Auto-focuses text input and saves on
 * Enter or [记录]. A save is JUST a capture since issue #58: the parent
 * decides what happens next through `onCaptured` (close the modal, keep
 * the item in the inbox). The optional `onCapturedAndClarify` renders a
 * second [记录并澄清] action for the R1 shortcut. Dismisses on mask tap /
 * ESC / 稍后再说.
 */
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button, colors } from '@nextdo/ui';
import { errorMessage } from '@/lib/error-messages';
import { modalEscape, subscribeKey } from '@/lib/app-keys';
import { useAppInsets } from '@/lib/use-app-insets';
import { useAppTheme } from '@/lib/theme';
import { useAppClock } from '@/hooks/use-app-clock';
import { useCaptureSchedule } from '@/hooks/use-capture-schedule';
import { CaptureSchedulePreview } from '@/components/capture-schedule-preview';
import type { CaptureSchedule, InboxItem } from '@nextdo/core';

// The active sheet (including screens with their own clarify callbacks) owns refocus.
export const ActiveCapture = createContext<RefObject<(() => void) | null> | null>(null);

export interface QuickCaptureModalProps {
  visible: boolean;
  onClose: () => void;
  onAdd: (title: string, schedule: CaptureSchedule | null) => Promise<InboxItem | null>;
  /** After-save callback — the parent decides what a saved capture means
   *  (issue #58: usually close the modal and leave the item pending). */
  onCaptured?: (item: InboxItem, schedule: CaptureSchedule | null) => void;
  /** Capture-and-continue (R1 shortcut): save, then open the Clarify wizard. */
  onCapturedAndClarify?: (item: InboxItem, schedule: CaptureSchedule | null) => void;
  error?: unknown;
}

export function QuickCaptureModal({
  visible,
  onClose,
  onAdd,
  onCaptured,
  onCapturedAndClarify,
  error,
}: QuickCaptureModalProps) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<TextInput>(null);
  const cancelPicker = useRef<(() => void) | null>(null);
  const active = useContext(ActiveCapture);
  useLayoutEffect(() => {
    if (!visible || !active) return;
    const focus = () => input.current?.focus();
    active.current = focus;
    return () => {
      if (active.current === focus) active.current = null;
    };
  }, [active, visible]);
  const { isDark } = useAppTheme();
  const insets = useAppInsets();
  const now = useAppClock();
  const { schedule, setSchedule, clear, reset } = useCaptureSchedule(draft, now);
  const bottomPadding = Math.max(insets.bottom, 16);

  const handleCapture = async (next: 'save' | 'clarify') => {
    const title = draft.trim();
    if (title === '' || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailed(false);
    let item: InboxItem | null;
    try {
      item = await onAdd(title, schedule);
    } catch {
      item = null;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    if (!item) {
      setFailed(true);
      return;
    }
    setDraft('');
    reset();
    if (next === 'clarify') onCapturedAndClarify?.(item, schedule);
    else onCaptured?.(item, schedule);
  };

  const handleClose = () => {
    // Capture-phase Escape precedes RN Web's own modal stack, even during
    // the picker animation. Only the innermost dialog may consume this key.
    if (cancelPicker.current) return cancelPicker.current();
    if (savingRef.current) return;
    setFailed(false);
    setDraft('');
    reset();
    onClose();
  };

  useLayoutEffect(() => {
    if (visible && Platform.OS === 'web') return subscribeKey(modalEscape(handleClose));
  });

  return (
    <Modal
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
      onRequestClose={handleClose}
      onShow={() => input.current?.focus()}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ pointerEvents: 'auto' }}
        className="flex-1 justify-end bg-black/30 dark:bg-black/50 md:items-center md:justify-center md:px-4"
      >
        {/* Backdrop dismiss */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭弹窗"
          className="absolute inset-0"
          onPress={handleClose}
        />

        {/* Modal Card: Bottom sheet on mobile (ergonomic thumb zone), compact centered dialog on desktop */}
        <View
          style={{ paddingBottom: bottomPadding }}
          className="relative z-10 w-full rounded-t-3xl border-t border-border/80 bg-surface p-5 pt-3 shadow-2xl dark:border-border-dark dark:bg-surface-dark md:max-w-lg md:rounded-2xl md:border md:p-6"
        >
          {/* Mobile top drag handle indicator */}
          <View className="mx-auto mb-3.5 h-1.5 w-12 rounded-full bg-border/80 dark:bg-border-dark md:hidden" />

          <View className="mb-3.5 flex-row items-center justify-between">
            <View>
              <Text className="font-display text-lg font-bold tracking-tight text-ink dark:text-ink-dark md:text-xl">
                有什么想记下的？
              </Text>
              <Text className="mt-0.5 font-sans text-xs text-muted dark:text-muted-dark">
                清空大脑：记录想法、待办或灵感
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭速记弹窗"
              onPress={handleClose}
              className="h-8 w-8 items-center justify-center rounded-full bg-subtle transition-colors hover:bg-border/60 active:bg-border/60 dark:bg-surface-container-dark dark:hover:bg-border-dark"
            >
              <Ionicons name="close" size={16} color={isDark ? colors.mutedDark : colors.muted} />
            </Pressable>
          </View>

          <TextInput
            ref={input}
            editable={!saving}
            autoFocus
            multiline
            className="mb-3.5 min-h-[88px] rounded-xl border border-border bg-canvas p-3.5 font-sans text-base text-ink placeholder:text-faint focus:border-accent dark:border-border-dark dark:bg-canvas-dark dark:text-ink-dark dark:placeholder:text-faint-dark dark:focus:border-accent-dark md:min-h-[104px]"
            placeholder="记下任何事…（Enter 快速保存）"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => void handleCapture('save')}
            onKeyPress={(e) => {
              if (e.nativeEvent.key === 'Escape') {
                // Web handles Escape on keyup, so it cannot also dismiss a resumed search.
                if (Platform.OS !== 'web') handleClose();
                return;
              }
              const isShift = 'shiftKey' in e.nativeEvent && Boolean(e.nativeEvent.shiftKey);
              // Safari can end composition before the confirming Enter; keyCode stays 229.
              const isComposing =
                ('isComposing' in e.nativeEvent && e.nativeEvent.isComposing === true) ||
                ('keyCode' in e.nativeEvent && e.nativeEvent.keyCode === 229);
              if (e.nativeEvent.key === 'Enter' && !isShift && !isComposing) {
                e.preventDefault?.();
                void handleCapture('save');
              }
            }}
            blurOnSubmit={false}
          />

          {schedule !== null ? (
            <CaptureSchedulePreview
              cancelPickerRef={cancelPicker}
              schedule={schedule}
              now={now}
              onChange={setSchedule}
              onClear={clear}
            />
          ) : null}

          {failed ? (
            <Text accessibilityRole="alert" className="mb-3 text-xs text-danger">
              {error ? '记录失败，' + errorMessage(error) : '记录失败，请重试'}
            </Text>
          ) : null}

          <View className="flex-row items-center justify-end gap-2.5">
            <Button
              label="稍后再说"
              disabled={saving}
              variant="ghost"
              size="sm"
              onPress={handleClose}
            />
            {onCapturedAndClarify !== undefined ? (
              <Button
                label="记录并澄清"
                variant="secondary"
                size="sm"
                disabled={draft.trim() === '' || saving}
                onPress={() => void handleCapture('clarify')}
              />
            ) : null}
            <Button
              label={saving ? '记录中…' : '记录'}
              variant="primary"
              size="sm"
              disabled={draft.trim() === '' || saving}
              onPress={() => void handleCapture('save')}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
