import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";
import { CountBadge } from "./primitives";

export type NavItem<T extends string> = {
  id: T;
  label: string;
  icon: IconName;
  badge?: number;
};

/**
 * The bar at the bottom, icons only: a pill behind the current place's, and a red count on the one that waits for the
 * owner. It has the content's own background and no line: the content dissolves above it. `center` sits between its two
 * halves.
 */
export function BottomNav<T extends string>({
  items,
  value,
  onChange,
  onLongPress,
  center,
}: {
  items: Array<NavItem<T>>;
  /** None of them is on when the owner is somewhere the bar does not list. */
  value: T;
  onChange: (id: T) => void;
  /** A long press on a tab: its quick actions (Chats: mark all read). */
  onLongPress?: (id: T) => void;
  center?: ReactNode;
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
        accessibilityRole="tab"
        accessibilityLabel={item.badge ? `${item.label}, ${item.badge}` : item.label}
        accessibilityState={{ selected: on }}
        onPress={() => onChange(item.id)}
        onLongPress={onLongPress ? () => onLongPress(item.id) : undefined}
        style={s.tab}
      >
        <View style={s.pill}>
          {/* Its own layer, mounted when active: a background swapped in place lost its radius on Android. */}
          {on ? <View style={s.pillOn} /> : null}
          <Icon name={item.icon} size={23} color={on ? t.fg : t.fgMuted} />
          {item.badge ? (
            <View style={s.badge}>
              <CountBadge count={item.badge} tone="danger" small />
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };
  return (
    <View
      testID="bottom-nav"
      accessibilityRole="tablist"
      style={[s.bar, { paddingBottom: Math.max(insets.bottom - 6, 0) }]}
    >
      {items.slice(0, half).map(tab)}
      {center ? <View style={s.center}>{center}</View> : null}
      {items.slice(half).map(tab)}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  bar: { flexDirection: "row", paddingHorizontal: 6, backgroundColor: t.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  tab: { flex: 1, height: 56, alignItems: "center", justifyContent: "center" },
  pill: { width: 58, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  pillOn: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 20,
    backgroundColor: t.fill,
  },
  badge: { position: "absolute", top: 2, right: 7 },
}));
