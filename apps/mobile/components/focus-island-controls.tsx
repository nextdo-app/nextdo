import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { FocusIslandCommand, FocusPhase } from '@/lib/focus-island-contract';

const icons = {
  pause: 'M8 5v14M16 5v14',
  resume: 'M6 4l13 8-13 8Z',
  stop: 'M6 6h12v12H6z',
  coffee: 'M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5ZM17 10h2a3 3 0 0 1 0 6h-2M8 3v2m5-2v2',
  open: 'M13 5h6v6m0-6L9 15m0-10H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3',
  hide: 'M5 12h14',
};

type Action = {
  label: string;
  command: FocusIslandCommand;
  icon: keyof typeof icons;
};

const finish: Action = { label: '结束专注', command: 'complete', icon: 'stop' };
const actions: Record<FocusPhase, Action[]> = {
  idle: [],
  running: [{ label: '暂停', command: 'pause', icon: 'pause' }, finish],
  paused: [{ label: '继续', command: 'resume', icon: 'resume' }, finish],
  'time-up': [finish, { label: '继续专注', command: 'continue', icon: 'resume' }],
  completed: [
    { label: '休息 5 分钟', command: 'break-5', icon: 'coffee' },
    { label: '休息 10 分钟', command: 'break-10', icon: 'coffee' },
  ],
  break: [{ label: '结束休息', command: 'end-break', icon: 'stop' }],
  'break-complete': [{ label: '继续', command: 'finish-break', icon: 'resume' }],
};

function Icon({ name, color }: { name: keyof typeof icons; color: string }) {
  const solid = name === 'stop' || name === 'resume';
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" pointerEvents="none">
      <Path
        d={icons[name]}
        stroke={color}
        strokeWidth={name === 'pause' ? 4 : 2}
        strokeLinejoin="round"
        strokeLinecap="round"
        fill={solid ? color : 'none'}
      />
    </Svg>
  );
}

interface Props {
  phase: FocusPhase;
  busy: boolean;
  send: (command: FocusIslandCommand) => void;
  open: () => void;
  hide: () => void;
}

export function FocusIslandControls({ phase, busy, send, open, hide }: Props) {
  const rest = phase === 'completed' || phase === 'break' || phase === 'break-complete';
  const accent = rest ? '#68e2b4' : '#ffb066';
  return (
    <View className="gap-2">
      {phase === 'completed' ? (
        <Text className="text-xs text-white/70">专注已记录。行动是否完成，请在主窗口确认。</Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {actions[phase].map(({ label, command, icon }, index) => {
          const color = index === 0 ? '#101012' : '#f7f7f8';
          return (
            <Pressable
              key={command}
              accessibilityRole="button"
              accessibilityLabel={label}
              disabled={busy}
              onPress={() => send(command)}
              className="min-h-11 min-w-[96px] flex-1 flex-row items-center justify-center gap-1 rounded-full px-2 hover:opacity-85 active:opacity-60"
              style={{
                backgroundColor: index === 0 ? accent : '#28282b',
                opacity: busy ? 0.55 : 1,
              }}
            >
              <Icon name={icon} color={color} />
              <Text className="font-sans text-[13px] font-semibold" style={{ color }}>
                {label}
              </Text>
            </Pressable>
          );
        })}
        <View className="ml-auto flex-row gap-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="打开主窗口"
            onPress={open}
            className="h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 active:opacity-60"
          >
            <Icon name="open" color="#dedee3" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="隐藏专注岛"
            onPress={hide}
            className="h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 active:opacity-60"
          >
            <Icon name="hide" color="#dedee3" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
