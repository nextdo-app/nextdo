import { useState } from 'react';
import { Text, View } from 'react-native';
import type { CandidateAction } from '@nextdo/core';
import { Button, Card, cn } from '@nextdo/ui';
import type { NowSnoozed } from '@/hooks/use-now';
import { formatSnoozeTime } from '@/lib/format';
import { KIND_LABELS } from '@/lib/kind-labels';

export interface SnoozedActionsProps {
  entries: NowSnoozed[];
  now: Date;
  onRestore: (entry: NowSnoozed) => Promise<boolean>;
  onReschedule: (entry: NowSnoozed) => void;
  onComplete: (action: CandidateAction) => void;
}

export function SnoozedActions({
  entries,
  now,
  onRestore,
  onReschedule,
  onComplete,
}: SnoozedActionsProps) {
  const [restoringId, setRestoringId] = useState<string | null>(null);

  async function restore(entry: NowSnoozed) {
    setRestoringId(entry.action.id);
    try {
      await onRestore(entry);
    } finally {
      setRestoringId(null);
    }
  }

  return (
    <Card variant="outlined" className="gap-2 px-4 py-3">
      <View className="flex-row items-center gap-2">
        <Text className="font-sans text-sm font-semibold text-ink dark:text-ink-dark">
          稍后行动
        </Text>
        <Text className="font-sans text-xs text-muted dark:text-muted-dark">
          {entries.length} 项
        </Text>
      </View>
      {entries.map((entry, index) => {
        const { action, until } = entry;
        const restoring = restoringId === action.id;
        return (
          <View
            key={action.id}
            className={cn(
              'gap-2 md:flex-row md:items-center',
              index > 0 && 'border-t border-border/60 pt-2 dark:border-border-dark/60',
            )}
          >
            <View className="gap-1 md:flex-1">
              <Text className="font-sans text-base font-medium text-ink dark:text-ink-dark">
                {action.title}
              </Text>
              <Text className="font-sans text-xs text-muted dark:text-muted-dark">
                {KIND_LABELS[action.kind]} · {formatSnoozeTime(new Date(until), now)} 提醒
              </Text>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={restoring ? '恢复中…' : '立即恢复'}
                accessibilityLabel={`立即恢复：${action.title}`}
                size="sm"
                variant="tinted"
                disabled={restoringId !== null}
                onPress={() => void restore(entry)}
              />
              <Button
                label="修改时间"
                accessibilityLabel={`修改时间：${action.title}`}
                size="sm"
                variant="secondary"
                disabled={restoring}
                onPress={() => onReschedule(entry)}
              />
              <Button
                label="完成"
                accessibilityLabel={`完成行动：${action.title}`}
                size="sm"
                variant="quiet"
                disabled={restoring}
                onPress={() => onComplete(action)}
              />
            </View>
          </View>
        );
      })}
    </Card>
  );
}
