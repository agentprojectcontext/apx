import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Pressable,
  type RefreshControlProps,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t as tr } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { glide, MOVE } from "../motion";
import { makeStyles, useTheme } from "../theme";
import { FADE } from "./Fade";
import { useType } from "./primitives";

/** A page's scrolling body. `inset` pads the sides (cards); lists that run edge to edge leave it off. */
export function Screen({
  children,
  inset = true,
  gap = 12,
  // Past the fade, so the last thing on the page can be read whole.
  bottom = FADE + 16,
  refreshControl,
}: {
  children: React.ReactNode;
  inset?: boolean;
  gap?: number;
  bottom?: number;
  refreshControl?: React.ReactElement<RefreshControlProps>;
}) {
  const s = useStyles();
  return (
    <ScrollView
      style={s.screen}
      refreshControl={refreshControl}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: inset ? 16 : 0,
        paddingTop: 14,
        paddingBottom: bottom,
        gap,
      }}
    >
      {children}
    </ScrollView>
  );
}

/** Rows on one card, split by hairlines. */
export function ListGroup({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const s = useStyles();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[s.group, style]}>
      {rows.map((row, i) => (
        <Fragment key={row.key ?? i}>
          {i > 0 ? <View style={s.divider} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/** A tappable row: leading element, label, detail and a chevron. */
export function ListRow({
  label,
  detail,
  detailColor,
  leading,
  onPress,
  chevron = true,
  trailing,
  sub,
  wrap = false,
  selected,
}: {
  label: React.ReactNode;
  detail?: string;
  detailColor?: string;
  leading?: React.ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  trailing?: React.ReactNode;
  sub?: string;
  wrap?: boolean;
  /** One of several to pick from: whether it is the one picked, for a screen reader. */
  selected?: boolean;
}) {
  const type = useType();
  const t = useTheme();
  const s = useStyles();
  const content = (
    <>
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={wrap ? undefined : 1} style={type.rowTitle}>
          {label}
        </Text>
        {sub ? (
          <Text numberOfLines={wrap ? undefined : 2} style={type.meta}>
            {sub}
          </Text>
        ) : null}
      </View>
      {detail ? (
        <Text numberOfLines={1} style={[s.detail, { color: detailColor ?? t.fgSubtle }]}>
          {detail}
        </Text>
      ) : null}
      {trailing ? <View style={s.trailing}>{trailing}</View> : null}
      {chevron && onPress ? <Icon name="ChevronRight" size={16} color={t.fgSubtle} /> : null}
    </>
  );
  if (!onPress) return <View style={s.row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      {...(selected === undefined ? {} : { accessibilityState: { selected } })}
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: t.fill }]}
    >
      {content}
    </Pressable>
  );
}

/** A group's label in a list: a colored dot, the name and how many. */
export function GroupLabel({ label, color, inset = 20 }: { label: string; color?: string; inset?: number }) {
  const type = useType();
  const s = useStyles();
  return (
    <View style={[s.groupLabel, { paddingHorizontal: inset }]}>
      {color ? <View style={[s.groupDot, { backgroundColor: color }]} /> : null}
      <Text style={type.meta}>{label}</Text>
    </View>
  );
}

/** The floating "new" action at the bottom right of a page: round, at the thumb's reach. */
export function Fab({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  const t = useTheme();
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [s.fab, pressed && { backgroundColor: t.accentHover }]}
    >
      <Icon name={icon} size={22} color={t.accentFg} />
    </Pressable>
  );
}

/** Slides the sheet down and closes it; `then` (what a pick in it does) runs at once, while it slides. */
export type SheetDismiss = (then?: () => void) => void;
const SheetDismissContext = createContext<SheetDismiss | undefined>(undefined);
/** Inside a sheet: closes it with its slide; outside one, `fallback`. */
export function useSheetDismiss(fallback: () => void): SheetDismiss {
  const dismiss = useContext(SheetDismissContext);
  return (
    dismiss ??
    ((then) => {
      fallback();
      then?.();
    })
  );
}

/**
 * A sheet that rises from the bottom over a dimmed screen. A tap outside, back or a drag down slides it away; a pick
 * inside closes it the same way through `useSheetDismiss` (or the children function's `dismiss`).
 */
export function BottomSheet({
  title,
  onClose,
  children,
}: {
  title?: string;
  onClose: () => void;
  children: React.ReactNode | ((dismiss: SheetDismiss) => React.ReactNode);
}) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const rise = useRef(new Animated.Value(height)).current;
  const dim = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  // A sheet the screen already took away (another opened in its place) must not close what came after it.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    Animated.parallel([glide(dim, 1, 220), glide(rise, 0, 280)]).start();
  }, [dim, rise]);
  const dismiss = useCallback<SheetDismiss>(
    (then) => {
      if (closing.current) return;
      closing.current = true;
      Animated.parallel([glide(dim, 0, 180), glide(rise, height, MOVE.leave, "in")]).start(
        () => mounted.current && close.current(),
      );
      then?.();
    },
    [dim, rise, height],
  );
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_, g) => rise.setValue(Math.max(0, g.dy)),
        onPanResponderRelease: (_, g) => {
          if (g.dy > 90 || g.vy > 0.9) dismiss();
          else Animated.spring(rise, { toValue: 0, bounciness: 4, useNativeDriver: true }).start();
        },
      }),
    [rise, dismiss],
  );
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={() => dismiss()}
    >
      <KeyboardAvoidingView behavior="padding" style={s.sheetRoot}>
        <Animated.View style={[StyleSheet.absoluteFill, s.backdrop, { opacity: dim }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => dismiss()} accessibilityLabel={tr("close")} />
        </Animated.View>
        <Animated.View
          style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 18, transform: [{ translateY: rise }] }]}
        >
          <View {...drag.panHandlers} style={s.grip}>
            <View style={s.handle} />
            {title ? <Text style={s.sheetTitle}>{title}</Text> : null}
          </View>
          <SheetDismissContext.Provider value={dismiss}>
            <ScrollView
              style={{ flexGrow: 0 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {typeof children === "function" ? children(dismiss) : children}
            </ScrollView>
          </SheetDismissContext.Provider>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.bg },
  group: {
    borderRadius: t.radiusLg,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
    overflow: "hidden",
  },
  divider: { height: 1, backgroundColor: t.border },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  detail: { fontSize: 13, maxWidth: "45%" },
  trailing: { flexShrink: 0 },
  groupLabel: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 12, paddingBottom: 6 },
  groupDot: { width: 8, height: 8, borderRadius: 4 },
  fab: {
    position: "absolute",
    right: 16,
    bottom: FADE,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: t.accent,
    elevation: 6,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 8 },
  },
  sheetRoot: { flex: 1, justifyContent: "flex-end" },
  backdrop: { backgroundColor: "rgba(0, 0, 0, 0.45)" },
  grip: { paddingBottom: 2 },
  sheet: {
    paddingTop: 10,
    paddingHorizontal: 12,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: t.surfaceRaised,
    gap: 2,
    maxHeight: "85%",
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.fillStrong,
    alignSelf: "center",
    marginBottom: 12,
  },
  sheetTitle: { color: t.fg, fontSize: 16, fontWeight: "600", paddingHorizontal: 12, paddingBottom: 8 },
}));
