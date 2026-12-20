/**
 * The Someday/Maybe screen — GTD's parking lot for 「有空再说」.
 *
 * Entries arrive from two places: the Clarify wizard (~Q1b, non-actionable
 * items) and the Now action menu (「转为 Someday/Maybe」, which retires the
 * action and keeps its title + note here). The weekly review re-asks about
 * every entry (keep / trash) and can turn it back into an action or project;
 * this screen is the always-available list so an archived action does not
 * have to wait for the next review to be seen.
 */
import { useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { Button, EmptyState, MarkdownNote } from '@nextdo/ui';
import type { SomedayMaybeItem } from '@nextdo/core';
import { useSomedayItems } from '@/hooks/use-someday-items';
import { errorMessage } from '@/lib/error-messages';
import { goBack } from '@/lib/go-back';
import { groupedRowClass } from '@/lib/grouped-row';
import { useScreenTopPadding } from '@/lib/use-screen-top-padding';

/** One parked item; 删除 arms first, then confirms. */
function SomedayRow({
  item,
  index,
  count,
  onTrash,
}: {
  item: SomedayMaybeItem;
  index: number;
  count: number;
  onTrash: (id: string) => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <View className={groupedRowClass(index, count, 'flex-row items-start gap-3')}>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-sans text-[15px] font-medium leading-snug text-ink dark:text-ink-dark">
          {item.title}
        </Text>
        {item.note !== undefined ? (
          // The note is the user's raw Markdown and this row IS the content —
          // render it in full (same rule as the project action rows); a parked
          // action must not lose the detail it was archived with.
          <MarkdownNote value={item.note} />
        ) : null}
      </View>
      <View className="shrink-0 flex-row">
        {armed ? (
          <Button
            size="sm"
            label="确认删除？"
            variant="secondary"
            onPress={() => {
              setArmed(false);
              onTrash(item.id);
            }}
          />
        ) : (
          <Button size="sm" label="删除" variant="quiet" onPress={() => setArmed(true)} />
        )}
      </View>
    </View>
  );
}

export default function SomedayScreen() {
  const { data, error, trash, mutationError } = useSomedayItems();
  const topPadding = useScreenTopPadding();
  const message = error ?? mutationError;

  return (
    <View
      style={{ paddingTop: topPadding }}
      className="flex-1 bg-canvas px-4 pb-4 dark:bg-canvas-dark"
    >
      <View className="mx-auto w-full max-w-3xl flex-1">
        <View className="mb-2 flex-row items-center justify-between">
          <Button label="← 收件箱" variant="ghost" size="sm" className="-ml-3" onPress={() => goBack('/(tabs)/inbox')} />
        </View>

        <Text
          accessibilityRole="header"
          className="font-display text-[28px] font-bold leading-9 tracking-tight text-ink dark:text-ink-dark"
        >
          Someday / Maybe
        </Text>
        <Text className="mt-1 font-sans text-sm leading-5 text-muted dark:text-muted-dark">
          「有空再说」的暂存区。这里的事不是垃圾，只是现在不做；每周检视时会再问你一次。
        </Text>

        {message !== null ? (
          <Text className="mt-2 font-sans text-sm text-danger dark:text-danger-dark">
            {errorMessage(message)}
          </Text>
        ) : null}

        <Text className="mb-2 mt-4 font-sans text-sm font-medium text-muted dark:text-muted-dark">
          暂存清单 ({data.length})
        </Text>

        {data.length === 0 ? (
          <EmptyState
            title="暂时没有搁置的事"
            hint="澄清时选择「有空再说」，或在现在页的行动菜单里「转为 Someday/Maybe」，都会存到这里。"
          />
        ) : (
          <FlatList
            data={data}
            keyExtractor={(item) => item.id}
            contentContainerClassName="pb-20 md:pb-6"
            renderItem={({ item, index }) => (
              <SomedayRow
                item={item}
                index={index}
                count={data.length}
                onTrash={(id) => void trash(id)}
              />
            )}
          />
        )}
      </View>
    </View>
  );
}
