// How things move: short, and not at all for whoever asked the phone to remove animations.
import { AccessibilityInfo, Animated, Easing } from "react-native";

let reduced = false;
void AccessibilityInfo.isReduceMotionEnabled()
  .then((on) => {
    reduced = on;
  })
  .catch(() => undefined);
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => {
  reduced = on;
});

export const MOVE = { place: 200, page: 260, drawer: 260, leave: 200 } as const;

/** Takes `value` there on the UI thread, so a busy list never slows it down; at once when motion is reduced. */
export function glide(
  value: Animated.Value,
  toValue: number,
  duration: number,
  easing: "out" | "in" = "out",
): Animated.CompositeAnimation {
  return Animated.timing(value, {
    toValue,
    duration: reduced ? 0 : duration,
    easing: easing === "out" ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
    useNativeDriver: true,
  });
}
