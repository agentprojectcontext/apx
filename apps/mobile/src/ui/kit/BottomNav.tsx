import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";
import { CountBadge } from "./primitives";

export type NavItem<T extends string> = {
  id: T;
  label: string;
  icon: IconName;
  badge?: number;
  /** It opens a sheet over the screen instead of going somewhere. */
  sheet?: boolean;
};

/**
 * The bar at the bottom: a pill behind the current place's icon, and a red count on the one that waits for the owner.
 * `center` sits between its two halves. `joined`: a row right above belongs to the bar, so no line parts them.
 */
export function BottomNav<T extends string>({
  items,
  value,
  onChange,
  onLongPress,
  center,
  joined = false,
}: {
  items: Array<NavItem<T>>;
  value: T;
  onChange: (id: T) => void;
  /** A long press on a tab: its quick actions (Chats: mark all read). */
  onLongPress?: (id: T) => void;
  center?: ReactNode;
  joined?: boolean;
}) {
  const t = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const half = Math.ceil(items.length / 2);
  const tab = (item: NavItem<T>) => {
    const on = item.id === value;
    return (
      <Pressable
        key={item.id}
        accessibilityRole={item.sheet ? "button" : "tab"}
        accessibilityLabel={item.badge ? `${item.label}, ${item.badge}` : item.label}
        accessibilityState={{ selected: on }}
        onPress={() => onChange(item.id)}
        onLongPress={onLongPress ? () => onLongPress(item.id) : undefined}
        style={s.tab}
      >
        <View style={s.pill}>
          {/* Its own layer, mounted when active: a background swapped in place lost its radius on Android. */}
          {on ? <View style={s.pillOn} /> : null}
          <Icon name={item.icon} size={20} color={on ? t.fg : t.fgMuted} />
          {item.badge ? (
            <View style={s.badge}>
              <CountBadge count={item.badge} tone="danger" small />
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={[s.label, on && s.labelOn]}>
          {item.label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View
      testID="bottom-nav"
      accessibilityRole="tablist"
      style={[s.bar, joined && { borderTopWidth: 0 }, { paddingBottom: Math.max(insets.bottom - 8, 0) }]}
    >
      {items.slice(0, half).map(tab)}
      {center ? <View style={s.center}>{center}</View> : null}
      {items.slice(half).map(tab)}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  bar: { flexDirection: "row", backgroundColor: t.sidebar, borderTopWidth: 1, borderColor: t.border },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  tab: { flex: 1, height: 58, alignItems: "center", justifyContent: "center", gap: 2 },
  pill: { width: 56, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  pillOn: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 15,
    backgroundColor: t.fillStrong,
  },
  badge: { position: "absolute", top: 0, right: 8 },
  label: { color: t.fgMuted, fontSize: 11 },
  labelOn: { color: t.fg, fontWeight: "600" },
}));
