import { Pressable, ScrollView, Text } from "react-native";
import { makeStyles, useTheme } from "../theme";
import { Dot } from "./primitives";

/** The lists of one page, a pill each; the open one is filled. */
export function PillTabs<T extends string>({
  value,
  options,
  onChange,
  onLongPress,
}: {
  value: T;
  /** `news`: what waits in a list that is not open, said to a screen reader and shown as a dot. */
  options: Array<{ value: T; label: string; news?: string | undefined }>;
  onChange: (value: T) => void;
  /** Holding one: its own options. */
  onLongPress?: (value: T) => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <ScrollView
      horizontal
      accessibilityRole="tablist"
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={s.scroll}
      contentContainerStyle={s.tabs}
    >
      {options.map((option) => {
        const on = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            {...(option.news ? { accessibilityValue: { text: option.news } } : {})}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => onChange(option.value)}
            {...(onLongPress ? { onLongPress: () => onLongPress(option.value), delayLongPress: 350 } : {})}
            style={({ pressed }) => [s.tab, (on || pressed) && { backgroundColor: theme.fillStrong }]}
          >
            <Text numberOfLines={1} style={[s.label, on && s.labelOn]}>
              {option.label}
            </Text>
            {option.news && !on ? <Dot size={6} color={theme.brand} /> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const useStyles = makeStyles((theme) => ({
  scroll: { flexGrow: 0 },
  tabs: { gap: 6, paddingHorizontal: 14, paddingBottom: 10 },
  tab: {
    minHeight: 34,
    paddingHorizontal: 13,
    paddingVertical: 4,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  label: { color: theme.fgMuted, fontSize: 14, fontWeight: "500" },
  labelOn: { color: theme.fg, fontWeight: "600" },
}));
