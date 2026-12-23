import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Animated } from "react-native";
import { glide, MOVE } from "../ui/motion";
import { makeStyles } from "../ui/theme";

const STEP = 28;

/** One place of the app: it slides and fades in when it becomes the current one; the others wait hidden, as they were. */
export function PlaceView({
  current,
  from,
  children,
}: {
  current: boolean;
  /** The side it comes from: 1 the right, -1 the left, 0 no move (the first one shown). */
  from: -1 | 0 | 1;
  children: ReactNode;
}) {
  const s = useStyles();
  const at = useRef(new Animated.Value(1)).current;
  const side = useRef(from);
  if (current) side.current = from;
  // Before the first frame, or it would show in place and then jump.
  useLayoutEffect(() => {
    if (!current || !side.current) return;
    at.setValue(0);
    const move = glide(at, 1, MOVE.place);
    move.start();
    return () => {
      move.stop();
      at.setValue(1);
    };
  }, [current, at]);
  return (
    <Animated.View
      style={[
        s.place,
        !current && s.hidden,
        {
          opacity: at,
          transform: [
            { translateX: at.interpolate({ inputRange: [0, 1], outputRange: [STEP * (side.current || 1), 0] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const useStyles = makeStyles(() => ({
  place: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  hidden: { display: "none" },
}));
