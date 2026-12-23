import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, BackHandler, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../../i18n";
import { glide, MOVE } from "../motion";
import { makeStyles } from "../theme";

const WIDEST = 360;
/** A finger this fast decides the side by itself. */
const FLICK = 0.4;

/**
 * The menu that comes in from the left: `swipe` goes on the screen it opens from, so a swipe to the right brings it with
 * the finger. The phone keeps the very edge for its own back gesture, so the swipe may start anywhere.
 */
export function useDrawer() {
  const { width } = useWindowDimensions();
  const size = Math.min(width * 0.86, WIDEST);
  const at = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(false);
  const open = useCallback(() => {
    setShown(true);
    glide(at, 1, MOVE.drawer).start();
  }, [at]);
  const close = useCallback(
    (then?: () => void) => {
      // Cut short by a new swipe, it is still open.
      glide(at, 0, MOVE.leave).start(({ finished }) => finished && setShown(false));
      then?.();
    },
    [at],
  );
  const pan = useCallback(
    (from: 0 | 1) => {
      const where = (dx: number) => Math.min(1, Math.max(0, from + dx / size));
      return PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          // Taken in both directions: one that moves nothing must not end as a tap on the row under the finger.
          Math.abs(g.dx) > 14 && Math.abs(g.dx) > 2 * Math.abs(g.dy),
        onPanResponderGrant: () => at.stopAnimation(),
        onPanResponderMove: (_, g) => {
          if (where(g.dx) > 0) setShown(true);
          at.setValue(where(g.dx));
        },
        onPanResponderRelease: (_, g) => {
          const opens = Math.abs(g.vx) > FLICK ? g.vx > 0 : where(g.dx) > 0.5;
          if (opens) open();
          else close();
        },
        onPanResponderTerminate: () => (from ? open() : close()),
      }).panHandlers;
    },
    [at, size, open, close],
  );
  const swipe = useMemo(() => pan(0), [pan]);
  const inside = useMemo(() => pan(1), [pan]);
  return { shown, open, close, swipe, inside, at, size };
}
export type DrawerControl = ReturnType<typeof useDrawer>;

/** The menu itself, over the dimmed screen; a tap outside, a swipe to the left or Android's back closes it. */
export function Drawer({ control, children }: { control: DrawerControl; children: ReactNode }) {
  const s = useStyles();
  const { top, bottom } = useSafeAreaInsets();
  const { shown, close, at, size, inside } = control;
  useEffect(() => {
    if (!shown) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [shown, close]);
  if (!shown) return null;
  return (
    // The screen starts under the status bar; the menu covers it too.
    <View {...inside} accessibilityViewIsModal style={[StyleSheet.absoluteFill, s.over, { top: -top }]}>
      <Animated.View style={[StyleSheet.absoluteFill, s.dim, { opacity: at }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("close")}
          style={StyleSheet.absoluteFill}
          onPress={() => close()}
        />
      </Animated.View>
      <Animated.View
        testID="menu"
        style={[
          s.panel,
          { width: size, paddingTop: top, paddingBottom: bottom },
          { transform: [{ translateX: at.interpolate({ inputRange: [0, 1], outputRange: [-size, 0] }) }] },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  // Over the pages, which cast a shadow of their own.
  over: { zIndex: 2, elevation: 20 },
  dim: { backgroundColor: theme.overlay },
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    overflow: "hidden",
    borderTopRightRadius: 28,
    borderBottomRightRadius: 28,
    backgroundColor: theme.surface,
  },
}));
