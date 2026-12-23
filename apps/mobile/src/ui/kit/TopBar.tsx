import { createContext, type ReactNode, useContext } from "react";
import { Animated, Pressable, Text, TextInput, View } from "react-native";
import { t } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";
import { usePageMotion } from "./PageView";
import { Dot, Spinner, useType } from "./primitives";

/** Opens the app's menu; set around the places it can be opened from. A page over them has a way back instead. */
export const MenuContext = createContext<(() => void) | undefined>(undefined);

export type TopAction = {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** Something is on behind it (a filter that hides rows). */
  dot?: boolean;
  /** Stays beside the search while it is open: a filter of what it finds. */
  keep?: boolean;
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

function Lead({ icon, label, onPress, brand = false }: Omit<TopAction, "dot"> & { brand?: boolean }) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [s.lead, brand && s.brand, pressed && s.pressed]}
    >
      <Icon name={icon} size={20} color={brand ? theme.brandSoftFg : theme.fg} />
    </Pressable>
  );
}

/** A page's actions: each floats on its own, like the menu's. */
function TopActions({ actions }: { actions: readonly TopAction[] }) {
  const theme = useTheme();
  const s = useStyles();
  if (!actions.length) return null;
  return (
    <View style={s.group}>
      {actions.map((action) => (
        <Pressable
          key={action.label}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={({ pressed }) => [s.action, pressed && s.pressed]}
        >
          <Icon name={action.icon} size={20} color={theme.fg} />
          {action.dot ? <Dot size={8} color={theme.brand} style={s.dot} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

/**
 * The top of every page, on the app's frame and outside the page's box: a bare title between round buttons that float
 * on their own. The first one is the only fixed one: the menu, in the brand's green, or the way back where `back` says
 * there is one. The rest belongs to the page: `actions`, its `search` (which takes the title's place while open) and
 * `right`.
 */
export function TopBar({
  title,
  sub,
  back,
  actions = [],
  search,
  right,
  children,
}: {
  title: string;
  sub?: string | undefined;
  back?: (() => void) | undefined;
  actions?: readonly TopAction[];
  search?: TopSearch | undefined;
  right?: ReactNode;
  /** In place of the title (a chat's agent and state). */
  children?: ReactNode;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const menu = useContext(MenuContext);
  const motion = usePageMotion();
  const searching = search?.value !== undefined;
  const all = search
    ? [{ icon: "Search" as const, label: search.label, onPress: () => search.set("") }, ...actions]
    : actions;
  return (
    <View style={s.bar}>
      {back ? (
        <Lead icon="ArrowLeft" label={t("back")} onPress={back} />
      ) : menu ? (
        <Lead icon="Menu" label={t("menu")} onPress={menu} brand />
      ) : (
        <View style={s.noLead} />
      )}
      {search && searching ? (
        <>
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
          <TopActions actions={actions.filter((action) => action.keep)} />
        </>
      ) : (
        <Animated.View style={[s.rest, motion]}>
          {children ?? (
            <View style={s.words}>
              <Text accessibilityRole="header" numberOfLines={1} style={s.title}>
                {title}
              </Text>
              {sub ? (
                <Text numberOfLines={1} style={[type.meta, s.sub]}>
                  {sub}
                </Text>
              ) : null}
            </View>
          )}
          {right}
          <TopActions actions={all} />
        </Animated.View>
      )}
    </View>
  );
}

const SIZE = 44;
/** The same on every page, so the box under it never moves. */
export const TOP_BAR = 60;
const useStyles = makeStyles((theme) => ({
  bar: { height: TOP_BAR, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 10 },
  lead: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.fillHover,
  },
  rest: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  noLead: { width: 4 },
  brand: { backgroundColor: theme.brandSoft },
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
  title: { color: theme.fg, fontSize: 19, lineHeight: 24, fontWeight: "700" },
  sub: { color: theme.fgMuted },
  group: { flexDirection: "row", gap: 8 },
  action: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.fillHover,
  },
  dot: { position: "absolute", top: 10, right: 10 },
  search: {
    flex: 1,
    height: SIZE,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    borderRadius: SIZE / 2,
    backgroundColor: theme.fillHover,
  },
  input: { flex: 1, color: theme.fg, fontSize: 16, paddingVertical: 0 },
  close: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
}));
