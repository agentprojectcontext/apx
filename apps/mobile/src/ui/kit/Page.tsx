import { Children, type ReactNode } from "react";
import { Animated, KeyboardAvoidingView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { makeStyles } from "../theme";
import { Fade } from "./Fade";
import { usePageMotion } from "./PageView";

/**
 * A page: its first child, the `TopBar`, sits on the app's frame; the rest goes in a box with a rounded top that reaches
 * the bar at the bottom and joins it. `composer` for the one that ends in a text field: it rises with the keyboard.
 * What it shows dissolves at the bottom unless `fade` is off (an app or a composer reach it whole).
 */
export function Page({
  composer = false,
  onTouchStart,
  fade = !composer,
  children,
}: {
  composer?: boolean;
  onTouchStart?: () => void;
  fade?: boolean;
  children: ReactNode;
}) {
  const s = useStyles();
  const { top } = useSafeAreaInsets();
  const motion = usePageMotion();
  const [bar, ...body] = Children.toArray(children);
  const inside = (
    <>
      {bar}
      <View testID="page-box" style={s.box}>
        <Animated.View style={[s.body, motion]}>{body}</Animated.View>
        {fade ? <Fade edge="bottom" /> : null}
      </View>
    </>
  );
  return composer ? (
    // Android draws edge to edge, so the system does not shrink the window for the keyboard. It is measured from the top
    // of the device, and the page starts under the status bar.
    <KeyboardAvoidingView onTouchStart={onTouchStart} style={s.page} behavior="padding" keyboardVerticalOffset={top}>
      {inside}
    </KeyboardAvoidingView>
  ) : (
    <View style={s.page}>{inside}</View>
  );
}

/** What stays at the top of a page's box while the rest scrolls under it: its lists, its chips. */
export function PageHead({ children }: { children: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.head}>
      <View style={s.lists}>{children}</View>
      <Fade edge="under" />
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  page: { flex: 1, backgroundColor: theme.sidebar },
  box: {
    flex: 1,
    // The line shows along the top and its corners; the sides are the screen's.
    marginHorizontal: -1,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: theme.border,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: "hidden",
    backgroundColor: theme.bg,
  },
  body: { flex: 1 },
  head: { zIndex: 1, backgroundColor: theme.bg },
  lists: { paddingTop: 12 },
}));
