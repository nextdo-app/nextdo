import { useId, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { cn } from '../lib/cn';
import { ProgressBar } from './progress-bar';

export type FocusIslandTone = 'focus' | 'break';

export interface FocusIslandProps {
  title: string;
  clock: string;
  stateLabel: string;
  expanded: boolean;
  onToggle: () => void;
  /** Opt in only for the desktop menu-bar capsule; touch layouts keep their size. */
  isCompact?: boolean;
  /** Hover opens a temporary preview. Press the header to keep it open. */
  preview?: boolean;
  /** Center gap (logical px) reserved for a macOS notch; 0 elsewhere. */
  notchReserve?: number;
  progress?: number | null;
  tone?: FocusIslandTone;
  /** Desktop only: show a pause symbol in the progress dial. */
  paused?: boolean;
  /** Full-page focus screen: promote the clock into a centered focal display when expanded. */
  prominentClock?: boolean;
  children?: ReactNode;
  className?: string;
}

function DesktopIsland({
  title,
  clock,
  stateLabel,
  expanded,
  preview,
  onToggle,
  notchReserve = 0,
  progress,
  tone,
  paused,
  children,
}: FocusIslandProps) {
  const descriptionId = useId();
  const accent = paused ? '#c4c5cd' : tone === 'break' ? '#68e2b4' : '#ffb066';
  const fraction = progress == null ? null : Math.max(0, Math.min(1, progress));
  const radius = expanded ? 24 : 17;
  const topRadius = notchReserve > 0 ? 0 : radius;
  return (
    <View
      nativeID="focus-capsule"
      className="w-full overflow-hidden bg-black"
      style={{
        borderRadius: radius,
        borderTopLeftRadius: topRadius,
        borderTopRightRadius: topRadius,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={preview ? '固定专注岛' : expanded ? '收起专注岛' : '展开专注岛'}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        aria-describedby={descriptionId}
        onPress={onToggle}
        className="h-[34px] flex-row items-center px-3.5 active:opacity-75"
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <Svg width={18} height={18} viewBox="0 0 20 20" pointerEvents="none">
            <Circle
              cx={10}
              cy={10}
              r={8}
              stroke={accent}
              strokeOpacity={0.28}
              strokeWidth={2.4}
              fill="none"
            />
            {fraction !== null && fraction > 0 ? (
              <Circle
                cx={10}
                cy={10}
                r={8}
                stroke={accent}
                strokeWidth={2.4}
                fill="none"
                strokeLinecap="round"
                rotation={-90}
                origin="10,10"
                strokeDasharray={[16 * Math.PI, 16 * Math.PI]}
                strokeDashoffset={16 * Math.PI * (1 - fraction)}
              />
            ) : null}
            {paused ? (
              <Path
                testID="focus-paused"
                d="M8 7.5v5M12 7.5v5"
                stroke={accent}
                strokeWidth={2}
                strokeLinecap="round"
              />
            ) : (
              <Circle cx={10} cy={10} r={3} fill={accent} />
            )}
          </Svg>
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-sans text-[13px] font-medium"
            style={{ color: expanded ? accent : '#f8f8fa' }}
          >
            {expanded ? stateLabel : title}
          </Text>
        </View>
        {notchReserve > 0 ? (
          <View testID="focus-island-notch-spacer" style={{ width: notchReserve }} />
        ) : null}
        <View
          className={cn(
            'flex-row items-center justify-end gap-2',
            notchReserve > 0 ? 'flex-1' : 'pl-3',
          )}
        >
          <Text className="font-sans text-[15px] font-bold tabular-nums" style={{ color: accent }}>
            {clock}
          </Text>
          <Svg width={12} height={12} viewBox="0 0 12 12" pointerEvents="none">
            <Path
              d={
                preview
                  ? 'M4 2h4M4.5 2v3L2.5 7h7L7.5 5V2M6 7v3'
                  : expanded
                    ? 'M2 8l4-4 4 4'
                    : 'M2 4l4 4 4-4'
              }
              stroke="#aaaab2"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Svg>
        </View>
      </Pressable>
      <Text nativeID={descriptionId} className="sr-only">
        {title}，{stateLabel}，{clock}
      </Text>
      {expanded ? (
        <View nativeID="focus-details" className="gap-3 px-4 pb-4 pt-1">
          <Text className="font-sans text-[17px] font-semibold leading-6 text-white">{title}</Text>
          {fraction === null ? null : (
            <View className="h-[3px] overflow-hidden rounded-full bg-white/15">
              <View
                className="h-full rounded-full"
                style={{ width: `${fraction * 100}%`, backgroundColor: accent }}
              />
            </View>
          )}
          {children}
        </View>
      ) : null}
    </View>
  );
}

/** Time and commands are owned by the host, never this view. */
export function FocusIsland(props: FocusIslandProps) {
  if (props.isCompact) return <DesktopIsland {...props} />;
  const {
    title,
    stateLabel,
    clock,
    expanded,
    onToggle,
    progress = null,
    prominentClock,
    children,
    className,
  } = props;
  const showProminentClock = prominentClock && expanded;
  return (
    <View
      className={cn(
        'w-full overflow-hidden border border-border bg-surface shadow-lg dark:border-border-dark dark:bg-surface-dark',
        expanded ? 'rounded-3xl' : 'rounded-full',
        className,
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? '收起计时器' : '展开计时器'}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={onToggle}
        className="min-h-16 flex-row items-center gap-3 px-5 py-3 active:opacity-80"
      >
        <View className="h-3 w-3 shrink-0 rounded-full bg-accent dark:bg-accent-dark" />
        <View className="min-w-0 flex-1 gap-1">
          <Text
            numberOfLines={expanded ? undefined : 1}
            className="font-sans text-sm font-semibold text-ink dark:text-ink-dark"
          >
            {title}
          </Text>
          <Text className="font-sans text-xs text-muted dark:text-muted-dark">{stateLabel}</Text>
        </View>
        {showProminentClock ? null : (
          <Text className="shrink-0 font-mono text-xl font-bold text-ink dark:text-ink-dark">
            {clock}
          </Text>
        )}
        <Text accessibilityElementsHidden className="text-sm text-muted dark:text-muted-dark">
          {expanded ? '⌃' : '⌄'}
        </Text>
      </Pressable>
      {progress !== null ? <ProgressBar value={progress} className="h-1 rounded-none" /> : null}
      {expanded && children ? (
        <View className="gap-4 px-5 pb-5 pt-4">
          {showProminentClock ? (
            <View className="items-center rounded-2xl border border-border/50 bg-subtle/70 py-5 dark:border-border-dark/60 dark:bg-subtle-dark/80">
              <Text className="font-mono text-[44px] font-bold leading-none tracking-tight tabular-nums text-ink dark:text-ink-dark">
                {clock}
              </Text>
            </View>
          ) : null}
          {children}
        </View>
      ) : null}
    </View>
  );
}
