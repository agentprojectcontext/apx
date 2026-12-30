import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "../theme";

/** How much of a list's end dissolves; what floats over a list stays above it. */
export const FADE = 32;

/** The content dissolves into the background at this edge of its box, with no line to cut it. */
export function Fade({ edge }: { edge: "under" | "bottom" | "left" | "right" }) {
  const theme = useTheme();
  // `under` hangs from what is above the content (the top bar); `bottom` closes the content's own box. The parent of
  // `under` takes no padding: React Native leaves it out of the 100%, and the fade would cover the content's end.
  const horizontal = edge === "left" || edge === "right";
  const place = horizontal
    ? { top: 0, bottom: 0, [edge]: 0, width: 24 }
    : { left: 0, right: 0, ...(edge === "under" ? { top: "100%" as const, height: 18 } : { bottom: 0, height: FADE }) };
  const [from, to] = edge === "left" || edge === "under" ? [1, 0] : [0, 1];
  const id = `fade-${edge}-${theme.scheme}`;
  return (
    <View testID={`fade-${edge}`} pointerEvents="none" style={[{ position: "absolute" }, place]}>
      <Svg width="100%" height="100%" accessible={false}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2={horizontal ? 1 : 0} y2={horizontal ? 0 : 1}>
            <Stop offset="0" stopColor={theme.bg} stopOpacity={from} />
            <Stop offset="1" stopColor={theme.bg} stopOpacity={to} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
