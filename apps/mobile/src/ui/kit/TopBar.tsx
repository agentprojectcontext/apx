import { createContext, type ReactNode, useContext } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { t } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";
import { Dot, Spinner, useType } from "./primitives";

/** Opens the app's menu; set around the places it can be opened from. A page over them has a way back instead. */
export const MenuContext = createContext<(() => void) | undefined>(undefined);

export type TopAction = {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** Something is on behind it (a filter that hides rows). */
  dot?: boolean;
};
export type TopSearch = {
  /** The words; undefined while the field is closed. */
  value: string | undefined;
  set: (value: string | undefined) => void;
  label: string;
  /** Still looking. */
  busy?: boolean;
};

/** Round, with its own background; `strong` in the accent, for the one that starts something. */
export function RoundButton({ icon, label, onPress, strong = false }: Omit<TopAction, "dot"> & { strong?: boolean }) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        s.round,
        strong ? { backgroundColor: pressed ? theme.accentHover : theme.accent } : pressed && s.pressed,
      ]}
    >
      <Icon name={icon} size={20} color={strong ? theme.accentFg : theme.fg} />
    </Pressable>
  );
}

/** A page's actions, joined in one pill. */
export function TopActions({ actions }: { actions: readonly TopAction[] }) {
  const theme = useTheme();
  const s = useStyles();
  if (!actions.length) return null;
  return (
    <View style={s.group}>
      {actions.map((action, i) => (
        <Pressable
          key={action.label}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={({ pressed }) => [
            s.joined,
            i === 0 && s.first,
            i === actions.length - 1 && s.last,
            pressed && s.pressed,
          ]}
        >
          <Icon name={action.icon} size={19} color={theme.fg} />
          {action.dot ? <Dot size={8} color={theme.brand} style={s.dot} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

/**
 * The top of every screen. The first button is the only fixed one: the menu, or the way back where `back` says there is
 * one. The rest belongs to the page: `actions`, its `search` (which takes the title's place while open), `right` and what
 * goes `below` (its lists). The page's content starts right under it, with rounded corners.
 */
export function TopBar({
  title,
  sub,
  back,
  actions = [],
  search,
  right,
  below,
  children,
}: {
  title: string;
  sub?: string | undefined;
  back?: (() => void) | undefined;
  actions?: readonly TopAction[];
  search?: TopSearch | undefined;
  right?: ReactNode;
  below?: ReactNode;
  /** In place of the title (a chat's agent and state). */
  children?: ReactNode;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const menu = useContext(MenuContext);
  const searching = search?.value !== undefined;
  const all = search
    ? [{ icon: "Search" as const, label: search.label, onPress: () => search.set("") }, ...actions]
    : actions;
  return (
    <View style={s.chrome}>
      <View style={s.bar}>
        {back ? (
          <RoundButton icon="ArrowLeft" label={t("back")} onPress={back} />
        ) : menu ? (
          <RoundButton icon="Menu" label={t("menu")} onPress={menu} />
        ) : null}
        {search && searching ? (
          <View style={s.search}>
            <TextInput
              autoFocus
              value={search.value}
              onChangeText={search.set}
              accessibilityLabel={search.label}
              placeholder={search.label}
              placeholderTextColor={theme.fgSubtle}
              returnKeyType="search"
              style={s.input}
            />
            {search.busy ? <Spinner size={14} /> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("closeSearch")}
              onPress={() => search.set(undefined)}
              style={s.close}
            >
              <Icon name="X" size={17} color={theme.fgMuted} />
            </Pressable>
          </View>
        ) : (
          <>
            {children ?? (
              <View style={s.words}>
                <Text accessibilityRole="header" numberOfLines={1} style={back ? s.title : s.large}>
                  {title}
                </Text>
                {sub ? (
                  <Text numberOfLines={1} style={type.meta}>
                    {sub}
                  </Text>
                ) : null}
              </View>
            )}
            {right}
            <TopActions actions={all} />
          </>
        )}
      </View>
      {below}
      {/* Over the content, so it scrolls out of sight behind the round corners. */}
      <View pointerEvents="none" style={s.edge} />
      <View pointerEvents="none" style={[s.corner, { left: 0 }]}>
        <View style={[s.ring, { left: -RING }]}>
          <View style={s.line} />
        </View>
      </View>
      <View pointerEvents="none" style={[s.corner, { right: 0 }]}>
        <View style={[s.ring, { right: -RING }]}>
          <View style={s.line} />
        </View>
      </View>
    </View>
  );
}

const SIZE = 44;
/** The content's corner, cut by a thick ring in the bar's colour. */
const CORNER = 22;
const RING = 10;
const useStyles = makeStyles((theme) => ({
  chrome: { zIndex: 1, backgroundColor: theme.sidebar },
  corner: { position: "absolute", top: "100%", width: CORNER, height: CORNER, overflow: "hidden" },
  ring: {
    position: "absolute",
    top: -RING,
    width: (CORNER + RING) * 2,
    height: (CORNER + RING) * 2,
    borderRadius: CORNER + RING,
    borderWidth: RING,
    borderColor: theme.sidebar,
  },
  // The panel's own outline: a line between the corners, and an arc in each.
  edge: { position: "absolute", top: "100%", left: CORNER, right: CORNER, height: 1, backgroundColor: theme.border },
  line: { flex: 1, borderRadius: CORNER, borderWidth: 1, borderColor: theme.border },
  bar: { height: 64, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 },
  round: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.fillHover,
  },
  pressed: { backgroundColor: theme.fillStrong },
  words: { flex: 1, minWidth: 0 },
  large: { color: theme.fg, fontSize: 24, lineHeight: 30, fontWeight: "700" },
  title: { color: theme.fg, fontSize: 18, lineHeight: 24, fontWeight: "600" },
  group: { flexDirection: "row", gap: 2 },
  joined: {
    width: SIZE,
    height: SIZE,
    borderRadius: theme.radiusSm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.fillHover,
  },
  first: { borderTopLeftRadius: SIZE / 2, borderBottomLeftRadius: SIZE / 2 },
  last: { borderTopRightRadius: SIZE / 2, borderBottomRightRadius: SIZE / 2 },
  dot: { position: "absolute", top: 10, right: 10 },
  search: {
    flex: 1,
    height: SIZE,
    paddingLeft: 18,
    borderRadius: SIZE / 2,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.fillHover,
  },
  input: { flex: 1, color: theme.fg, fontSize: 16, paddingVertical: 0 },
  close: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
}));
