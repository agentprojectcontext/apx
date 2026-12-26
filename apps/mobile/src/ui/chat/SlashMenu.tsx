import { Pressable, ScrollView, Text, View } from "react-native";
import type { PhoneCommand, SlashRow } from "../../chat/useSlash";
import { type Key, t } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { makeStyles, useTheme } from "../theme";

const COMMAND: Record<PhoneCommand, { icon: IconName; label: Key }> = {
  new: { icon: "SquarePen", label: "slashNew" },
  compact: { icon: "Layers", label: "slashCompact" },
  model: { icon: "Sparkles", label: "slashModel" },
  stop: { icon: "Square", label: "slashStop" },
};

/** What "/" offers, over the field: a tap picks, with the keyboard still up. */
export function SlashMenu({ rows, onPick }: { rows: SlashRow[]; onPick: (row: SlashRow) => void }) {
  const theme = useTheme();
  const s = useStyles();
  if (!rows.length) return null;
  return (
    <View style={s.wrap}>
      <ScrollView accessibilityLabel={t("slashLabel")} keyboardShouldPersistTaps="always" style={s.list}>
        {rows.map((row) => {
          const command = row.kind === "command" ? COMMAND[row.id] : undefined;
          const name = `/${row.kind === "command" ? row.id : row.name}`;
          const about = command ? t(command.label) : row.kind === "skill" ? row.description : "";
          return (
            <Pressable
              key={`${row.kind}:${name}`}
              accessibilityRole="button"
              accessibilityLabel={name}
              accessibilityHint={about}
              onPress={() => onPick(row)}
              style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fillStrong }]}
            >
              <Icon name={command?.icon ?? "BookOpen"} size={18} color={theme.fgMuted} />
              <View style={s.words}>
                <Text numberOfLines={1} style={s.name}>
                  {name}
                </Text>
                {about ? (
                  <Text numberOfLines={1} style={s.about}>
                    {about}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  wrap: { paddingHorizontal: 10, paddingTop: 4 },
  list: { maxHeight: 264, borderRadius: theme.composerRadius, backgroundColor: theme.fill },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  words: { flex: 1, minWidth: 0 },
  name: { color: theme.fg, fontSize: 15, fontWeight: "500" },
  about: { color: theme.fgSubtle, fontSize: 12 },
}));
