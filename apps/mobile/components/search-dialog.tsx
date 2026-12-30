import { useEffect, useLayoutEffect, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Button } from '@nextdo/ui';
import { useAppInsets } from '@/lib/use-app-insets';
import type { GlobalToolsProps } from './global-tools';
import { modalEscape } from '@/lib/app-keys';

type Row = Awaited<ReturnType<GlobalToolsProps['search']>>[number];
type Props = Pick<GlobalToolsProps, 'search' | 'detail' | 'revision'> & {
  visible: boolean;
  onClose: () => void;
  subscribeKey: GlobalToolsProps['subscribeKey'];
};
const groups: Record<string, string> = {
  action: '行动',
  project: '项目',
  inbox: '收集箱',
  reference: '参考资料',
  completed: '已完成',
};
const kinds: Record<string, string> = {
  next: '下一步',
  calendar: '日程',
  habit: '习惯',
  do_now: '当场完成',
};
const statuses: Record<string, string> = {
  open: '未完成',
  active: '进行中',
  'on-hold': '暂停',
  done: '已完成',
  dropped: '已放弃',
};

function description(row: Row, expanded = false) {
  const date = row.localDate?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return [
    kinds[row.kind ?? ''],
    date,
    row.startsAt && '开始于 ' + new Date(row.startsAt).toLocaleString(),
    row.capturedAt && '收集于 ' + new Date(row.capturedAt).toLocaleString(),
    row.completedAt && '完成于 ' + new Date(row.completedAt).toLocaleString(),
    row.outcome,
    row.note !== row.title && row.note,
    row.url,
  ]
    .filter(Boolean)
    .join(expanded ? '\n' : ' · ');
}

function Result({ item, onSelect }: { item: Row; onSelect: (item: Row) => void }) {
  const subtitle = description(item);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(item)}
      className="gap-1 rounded-xl p-3 hover:bg-subtle active:bg-subtle dark:hover:bg-subtle-dark dark:active:bg-subtle-dark"
    >
      <View className="flex-row items-center gap-3">
        <Text
          numberOfLines={2}
          className="flex-1 font-sans text-base font-semibold text-ink dark:text-ink-dark"
        >
          {item.title}
        </Text>
        <Text className="font-sans text-xs text-accent dark:text-accent-dark">
          {groups[item.group ?? '']}
        </Text>
      </View>
      {subtitle ? (
        <Text numberOfLines={2} className="font-sans text-sm text-muted dark:text-muted-dark">
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function SearchDialog({ visible, onClose, subscribeKey, search, detail, revision }: Props) {
  const insets = useAppInsets();
  const { width, height } = useWindowDimensions();
  const top = width >= 768 ? Math.max(12, (height - 560) / 2) : insets.top + 12;
  const [term, setTerm] = useState('');
  const [retry, setRetry] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [selected, setSelected] = useState<Row | null>(null);
  const [record, setRecord] = useState<Row | null>(null);
  const [notice, setNotice] = useState('');
  const query = term.trim();

  useEffect(() => {
    if (!query) return;
    let active = true;
    setState('loading');
    void search(query).then(
      (items) => {
        if (!active) return;
        setRows(items);
        setState('ready');
      },
      () => {
        if (active) setState('error');
      },
    );
    return () => {
      active = false;
    };
  }, [query, retry, revision, search]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    setNotice('正在查看…');
    void detail(selected.kind ?? '', selected.id ?? '').then(
      (item) => {
        if (!active) return;
        setRecord(item);
        setNotice(item ? '' : '这条记录已不可用');
        if (!item) setSelected(null);
      },
      () => {
        if (!active) return;
        setRecord(null);
        setSelected(null);
        setNotice('查看失败，请重新点选');
      },
    );
    return () => {
      active = false;
    };
  }, [selected, detail, revision]);

  function back() {
    if (!record) return onClose();
    setSelected(null);
    setRecord(null);
    setNotice('');
  }
  useLayoutEffect(() => {
    if (!visible) return;
    return subscribeKey(modalEscape(back));
  });

  return (
    <Modal visible={visible} transparent onRequestClose={back}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ paddingTop: top, paddingBottom: insets.bottom + 12 }}
        className="flex-1 items-center bg-black/30 px-3 dark:bg-black/50"
      >
        <Pressable className="absolute inset-0" onPress={back} accessible={false} />
        <View
          style={{ maxHeight: query ? 560 : 180 }}
          className="w-full max-w-xl flex-1 rounded-2xl bg-surface p-3 shadow-xl dark:bg-surface-dark"
        >
          <View className="mb-2 flex-row items-center gap-2 border-b border-border px-2 pb-2 dark:border-border-dark">
            {record ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回搜索结果"
                onPress={back}
                className="flex-1 py-3"
              >
                <Text className="font-sans text-base text-accent dark:text-accent-dark">
                  ‹ 返回搜索结果
                </Text>
              </Pressable>
            ) : (
              <TextInput
                autoFocus
                accessibilityLabel="搜索关键词"
                placeholder="搜索本机内容"
                value={term}
                autoCorrect={false}
                autoCapitalize="none"
                className="min-w-0 flex-1 py-3 font-sans text-base text-ink placeholder:text-muted dark:text-ink-dark dark:placeholder:text-muted-dark"
                onChangeText={(text) => {
                  setTerm(text);
                  setSelected(null);
                  setNotice('');
                }}
              />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭搜索"
              onPress={onClose}
              className="p-2"
            >
              <Text className="font-sans text-sm text-muted dark:text-muted-dark">关闭</Text>
            </Pressable>
          </View>
          {record ? (
            <ScrollView className="p-3">
              <Text className="text-sm text-accent dark:text-accent-dark">
                {[groups[record.group ?? ''], record.status && statuses[record.status]]
                  .filter((v, i, a) => v && a.indexOf(v) === i)
                  .join(' · ')}
              </Text>
              <Text selectable className="my-3 text-xl font-bold text-ink dark:text-ink-dark">
                {record.title}
              </Text>
              <Text selectable className="text-base leading-7 text-ink dark:text-ink-dark">
                {description(record, true)}
              </Text>
            </ScrollView>
          ) : !query || state !== 'ready' || !rows.length ? (
            <View className="items-center gap-3 px-3 py-6">
              <Text className="text-center font-sans text-sm text-muted dark:text-muted-dark">
                {!query
                  ? '输入关键词搜索行动、项目、收集箱、参考资料和已完成记录'
                  : state === 'loading'
                    ? '搜索中…'
                    : state === 'error'
                      ? '搜索失败，请重试'
                      : '没有找到匹配的记录'}
              </Text>
              {query && state === 'error' ? (
                <Button label="重试" onPress={() => setRetry((n) => n + 1)} />
              ) : null}
            </View>
          ) : (
            <>
              {notice ? <Text className="p-2 text-sm text-danger">{notice}</Text> : null}
              <FlatList
                keyboardShouldPersistTaps="handled"
                data={rows}
                keyExtractor={(item) => item.kind + ':' + item.id}
                renderItem={({ item }) => <Result item={item} onSelect={setSelected} />}
              />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
