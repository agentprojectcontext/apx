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

export const reducedMotion = () => reduced;

export const MOVE = { page: 240, drawer: 260, leave: 200 } as const;

const EASE = {
  out: Easing.out(Easing.cubic),
  in: Easing.in(Easing.cubic),
  // Picks up speed for a moment and stops softly.
  page: Easing.bezier(0.25, 0.1, 0.25, 1),
  // Lands and settles.
  bounce: Easing.bounce,
} as const;

/** Takes `value` there on the UI thread, so a busy list never slows it down; at once when motion is reduced. */
export function glide(
  value: Animated.Value,
  toValue: number,
  duration: number,
  easing: keyof typeof EASE = "out",
): Animated.CompositeAnimation {
  return Animated.timing(value, {
    toValue,
    duration: reduced ? 0 : duration,
    easing: EASE[easing],
    useNativeDriver: true,
  });
}
