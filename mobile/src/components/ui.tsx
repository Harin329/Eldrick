import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Scrollable page body. `tabbed` leaves room for the native tab bar. */
export function Screen({ children, tabbed = false }: { children: ReactNode; tabbed?: boolean }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      // A tap on a button or search result works while the keyboard is up,
      // instead of only closing the keyboard.
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.screen,
        {
          // Tab screens have no navigation header, so they handle the status bar themselves.
          paddingTop: tabbed ? insets.top + Spacing.three : Spacing.three,
          paddingBottom: insets.bottom + Spacing.four + (tabbed ? BottomTabInset : 0),
        },
      ]}>
      {children}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement }, style]}>{children}</View>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <ThemedText type="smallBold" themeColor="textSecondary" style={styles.section}>
      {children}
    </ThemedText>
  );
}

type ButtonProps = Omit<PressableProps, 'children' | 'style'> & {
  title: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  style?: StyleProp<ViewStyle>;
};

export function Button({ title, variant = 'primary', disabled, style, ...rest }: ButtonProps) {
  const theme = useTheme();
  const background =
    variant === 'primary' ? theme.accent : variant === 'secondary' ? theme.backgroundSelected : 'transparent';
  const color = variant === 'primary' ? theme.onAccent : variant === 'ghost' ? theme.accent : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        style,
      ]}
      {...rest}>
      <ThemedText type="smallBold" style={{ color }}>
        {title}
      </ThemedText>
    </Pressable>
  );
}

/** −  value  + */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 15,
  start,
  placeholder = '–',
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  min?: number;
  max?: number;
  /** Value the first tap of + jumps to (e.g. par for strokes). Defaults to `min`. */
  start?: number;
  placeholder?: string;
}) {
  const theme = useTheme();
  const dec = () => onChange(value === null ? null : value <= min ? null : value - 1);
  const inc = (start: number) => onChange(value === null ? start : Math.min(max, value + 1));
  return (
    <View style={styles.stepperRow}>
      <ThemedText style={styles.stepperLabel}>{label}</ThemedText>
      <Pressable
        accessibilityLabel={`Decrease ${label}`}
        onPress={dec}
        style={[styles.stepperButton, { backgroundColor: theme.backgroundSelected }]}>
        <ThemedText type="subtitle" style={styles.stepperGlyph}>
          −
        </ThemedText>
      </Pressable>
      <ThemedText type="subtitle" style={styles.stepperValue}>
        {value ?? placeholder}
      </ThemedText>
      <Pressable
        accessibilityLabel={`Increase ${label}`}
        onPress={() => inc(start ?? min)}
        style={[styles.stepperButton, { backgroundColor: theme.backgroundSelected }]}>
        <ThemedText type="subtitle" style={styles.stepperGlyph}>
          +
        </ThemedText>
      </Pressable>
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (next: T) => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: theme.backgroundSelected }]}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && { backgroundColor: theme.accent }]}>
            <ThemedText type="smallBold" style={{ color: selected ? theme.onAccent : theme.text }}>
              {o.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row of 1–5 dots for rating an aspect; tapping the current value clears it. */
export function DotRating({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (next: number | undefined) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.stepperRow}>
      <ThemedText style={styles.stepperLabel}>{label}</ThemedText>
      <View style={styles.dots}>
        {[1, 2, 3, 4, 5].map((n) => {
          const on = value !== undefined && n <= value;
          return (
            <Pressable
              key={n}
              accessibilityLabel={`${label} ${n} of 5`}
              hitSlop={6}
              onPress={() => onChange(value === n ? undefined : n)}
              style={[
                styles.dot,
                { borderColor: theme.accent, backgroundColor: on ? theme.accent : 'transparent' },
              ]}
            />
          );
        })}
      </View>
    </View>
  );
}

export function Pill({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'accent' | 'warning' }) {
  const theme = useTheme();
  const color = tone === 'accent' ? theme.accent : tone === 'warning' ? theme.warning : theme.textSecondary;
  return (
    <View style={[styles.pill, { borderColor: color }]}>
      <ThemedText type="small" style={{ color }}>
        {text}
      </ThemedText>
    </View>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <Card style={styles.empty}>
      <ThemedText type="smallBold">{title}</ThemedText>
      {body ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.emptyBody}>
          {body}
        </ThemedText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: {
    padding: Spacing.three,
    gap: Spacing.three,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  card: { borderRadius: 16, padding: Spacing.three, gap: Spacing.two },
  section: { textTransform: 'uppercase', letterSpacing: 0.6, marginTop: Spacing.two },
  button: {
    minHeight: 48,
    borderRadius: 12,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 48 },
  stepperLabel: { flex: 1 },
  stepperButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  stepperGlyph: { fontSize: 24, lineHeight: 28 },
  stepperValue: { minWidth: 44, textAlign: 'center', fontSize: 28, lineHeight: 34 },
  segmented: { flexDirection: 'row', borderRadius: 10, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: Spacing.two },
  dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 2 },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  empty: { alignItems: 'flex-start' },
  emptyBody: { marginTop: Spacing.one },
});
