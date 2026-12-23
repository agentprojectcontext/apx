import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet } from "react-native";
import { glide, MOVE } from "../motion";
import { makeStyles } from "../theme";

/** How far a page's content comes from, in dp. */
const STEP = 24;

type Motion = { opacity: Animated.Value; transform: [{ translateX: Animated.AnimatedInterpolation<number> }] };
const MotionContext = createContext<Motion | undefined>(undefined);
/** What moves when the page comes in: its title and what is in its box. The box itself and the menu's button stay. */
export const usePageMotion = () => useContext(MotionContext);

/**
 * A page of the app, over the others or in their place. When it becomes the one on screen its content fades in with a
 * short slide to the left; back on screen because the page over it closed, it comes from the other side.
 */
export function PageView({
  on,
  hidden = false,
  from = 1,
  children,
}: {
  /** The one on screen. */
  on: boolean;
  /** Not on screen and not under another either: another place is shown. It waits as it was. */
  hidden?: boolean;
  /** The side its content comes from: 1 the right, -1 the left, 0 no move (the first one shown). */
  from?: -1 | 0 | 1;
  children: ReactNode;
}) {
  const s = useStyles();
  const at = useRef(new Animated.Value(1)).current;
  const was = useRef<"new" | "hidden" | "under" | "on">("new");
  const side = useRef<-1 | 0 | 1>(from);
  if (on && was.current !== "on") side.current = was.current === "under" ? -1 : from;
  was.current = on ? "on" : hidden ? "hidden" : was.current === "new" ? "new" : "under";
  const way = side.current;
  const motion = useMemo<Motion>(
    () => ({
      opacity: at,
      transform: [{ translateX: at.interpolate({ inputRange: [0, 1], outputRange: [STEP * way, 0] }) }],
    }),
    [at, way],
  );
  // Before the first frame, or it would show in place and then jump.
  useLayoutEffect(() => {
    if (!on || !side.current) return;
    at.setValue(0);
    const move = glide(at, 1, MOVE.page, "page");
    move.start();
    return () => {
      move.stop();
      at.setValue(1);
    };
  }, [on, at]);
  return (
    <MotionContext.Provider value={motion}>
      <Animated.View style={[StyleSheet.absoluteFill, hidden && s.hidden]}>{children}</Animated.View>
    </MotionContext.Provider>
  );
}

const useStyles = makeStyles(() => ({ hidden: { display: "none" } }));
