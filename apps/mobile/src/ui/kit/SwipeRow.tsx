import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import { Icon, type IconName } from "../Icon";
import { glide, MOVE } from "../motion";
import { makeStyles, useTheme } from "../theme";

export type SwipeAction = { icon: IconName; label: string; onPress: () => void; danger?: boolean };

const WIDTH = 84;
/** A finger this fast decides the side by itself. */
const FLICK = 0.3;

/**
 * A row that slides to the left and shows its quick actions. To the right it only goes back: from its place that swipe
 * is the menu's. Its actions must be reachable without the gesture too, from the row's options.
 */
export function SwipeRow({
  actions,
  open,
  onOpen,
  children,
}: {
  actions: SwipeAction[];
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const s = useStyles();
  const size = WIDTH * actions.length;
  const at = useRef(new Animated.Value(0)).current;
  const now = useRef({ open, onOpen });
  now.current = { open, onOpen };
  useEffect(() => {
    glide(at, open ? -size : 0, MOVE.leave).start();
  }, [at, open, size]);
  const pan = useMemo(() => {
    const where = (dx: number) => Math.min(0, Math.max(-size, (now.current.open ? -size : 0) + dx));
    const settle = (opens: boolean) => {
      glide(at, opens ? -size : 0, MOVE.leave).start();
      if (opens !== now.current.open) now.current.onOpen(opens);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 10 && Math.abs(g.dx) > 2 * Math.abs(g.dy) && (now.current.open || g.dx < 0),
      // The menu asks for the same swipe a little later: once the row has it, it keeps it.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => at.stopAnimation(),
      onPanResponderMove: (_, g) => at.setValue(where(g.dx)),
      onPanResponderRelease: (_, g) => settle(Math.abs(g.vx) > FLICK ? g.vx < 0 : where(g.dx) < -size / 2),
      onPanResponderTerminate: () => settle(now.current.open),
    }).panHandlers;
  }, [at, size]);
  return (
    <View style={s.clip} {...pan}>
      <Animated.View style={{ transform: [{ translateX: at }] }}>
        {children}
        <View
          style={[s.actions, { width: size, right: -size }]}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        >
          {actions.map((action) => (
            <Pressable
              key={action.label}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              onPress={() => {
                onOpen(false);
                action.onPress();
              }}
              style={({ pressed }) => [
                s.action,
                { backgroundColor: action.danger ? theme.dangerSoft : theme.fillStrong },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Icon name={action.icon} size={20} color={action.danger ? theme.dangerSoftFg : theme.fg} />
              <Text numberOfLines={1} style={[s.label, action.danger && { color: theme.dangerSoftFg }]}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  clip: { overflow: "hidden" },
  actions: { position: "absolute", top: 0, bottom: 0, flexDirection: "row" },
  action: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 4 },
  label: { color: theme.fg, fontSize: 12 },
}));
