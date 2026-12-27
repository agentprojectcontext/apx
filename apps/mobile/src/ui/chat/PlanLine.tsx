import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";

/** One row of such a card: a line, or a long text the owner opens whole. */
export function PlanLine({
  icon,
  title,
  detail,
  words,
}: {
  icon: IconName;
  title: string;
  detail?: string | undefined;
  /** Text shown whole on a tap: the owner reads all of what they say yes to. */
  words?: string;
}) {
  const s = usePlanStyles();
  const theme = useTheme();
  const long = words !== undefined && (words.length > 220 || words.split("\n").length > 4);
  const [all, setAll] = useState(!long);
  return (
    <View style={s.line}>
      <View style={s.icon}>
        <Icon name={icon} size={16} color={theme.fgMuted} />
      </View>
      <View style={s.text}>
        <Text style={s.what}>{title}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
        {words ? (
          <Text selectable style={s.detail} {...(all ? {} : { numberOfLines: 4 })}>
            {words}
          </Text>
        ) : null}
        {long ? (
          <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} style={s.more}>
            <Text style={s.moreText}>{t(all ? "chPlanLess" : "chPlanMore")}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** The look of a card the owner reads before they say yes: how an account answers, a hat. */
export const usePlanStyles = makeStyles((theme) => ({
  card: {
    alignSelf: "stretch",
    gap: 14,
    padding: 16,
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  small: { gap: 8, paddingVertical: 10, paddingHorizontal: 12 },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  where: { flexShrink: 1, color: theme.fgMuted, fontSize: 12 },
  on: { color: theme.fg, fontSize: 12, fontWeight: "600" },
  title: { marginTop: -6, color: theme.fg, fontSize: 16, fontWeight: "600" },
  named: { flexDirection: "row", alignItems: "center", gap: 12 },
  name: { color: theme.fg, fontSize: 16, fontWeight: "600" },
  lane: { gap: 10 },
  laneTitle: { color: theme.fgMuted, fontSize: 12, fontWeight: "500" },
  line: { flexDirection: "row", gap: 10 },
  icon: { paddingTop: 2 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  what: { color: theme.fg, fontSize: 14, lineHeight: 20, fontWeight: "500" },
  detail: { color: theme.fgMuted, fontSize: 13, lineHeight: 18 },
  more: { minHeight: 40, justifyContent: "center" },
  moreText: { color: theme.info, fontSize: 13 },
  problem: { color: theme.danger, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  hint: { flexShrink: 1, color: theme.fgMuted, fontSize: 13 },
}));
