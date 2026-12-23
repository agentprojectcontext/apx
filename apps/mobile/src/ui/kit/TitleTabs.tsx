import { Pressable, ScrollView, Text, View } from "react-native";
import { makeStyles } from "../theme";
import { Dot } from "./primitives";

/** A page's lists as its title: the open one stands out, the rest wait beside it. One line instead of a title and tabs. */
export function TitleTabs<T extends string>({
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
            onPress={() => onChange(option.value)}
            {...(onLongPress ? { onLongPress: () => onLongPress(option.value), delayLongPress: 350 } : {})}
            style={s.tab}
          >
            <Text numberOfLines={1} style={[s.label, on && s.labelOn]}>
              {option.label}
            </Text>
            {option.news && !on ? (
              <View style={s.dot}>
                <Dot size={6} />
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const useStyles = makeStyles((theme) => ({
  scroll: { flex: 1 },
  tabs: { paddingLeft: 8 },
  tab: { height: 48, paddingHorizontal: 9, justifyContent: "center" },
  label: { color: theme.fgSubtle, fontSize: 17, fontWeight: "500" },
  labelOn: { color: theme.fg, fontWeight: "700" },
  dot: { position: "absolute", top: 13, right: 2 },
}));
