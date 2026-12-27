import { Pressable, Text, View } from "react-native";
import type { Agent } from "../../hooks/useWorkspace";
import { t } from "../../i18n";
import { hatName } from "../../protocol";
import { Icon } from "../Icon";
import { BottomSheet, Button, type HatLook, HatMark } from "../kit";
import { makeStyles, useTheme } from "../theme";

/** The hat a chat has on, or that it has none, under its title: a tap changes it. */
export function HatPill({ look, name, onPress }: { look: HatLook | undefined; name: string; onPress: () => void }) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("hatLabel", { hat: name })}
      onPress={onPress}
      hitSlop={{ top: 14, bottom: 14, left: 6, right: 10 }}
      style={s.pill}
    >
      {look ? <HatMark look={look} size={20} /> : null}
      <Text numberOfLines={1} style={s.pillText}>
        {name}
      </Text>
      <Icon name="ChevronDown" size={11} color={theme.fgSubtle} />
    </Pressable>
  );
}

/** Which hat the agent goes on with in this chat, or none (DECISIONS.md#d-322). A pick closes it. */
export function HatSheet({
  agent,
  hats,
  current,
  onPick,
  onClose,
}: {
  agent: string;
  hats: Agent[];
  current: string | undefined;
  onPick: (hat: string | null) => void;
  onClose: () => void;
}) {
  const s = useStyles();
  return (
    <BottomSheet title={t("hatTitle", { name: agent })} onClose={onClose}>
      {(dismiss) => (
        <>
          <View style={s.grid}>
            {hats.map((hat) => {
              const on = hat.id === current;
              return (
                <Pressable
                  key={hat.id}
                  accessibilityRole="button"
                  accessibilityLabel={hatName(hat)}
                  {...(hat.role ? { accessibilityHint: hat.role } : {})}
                  accessibilityState={{ selected: on }}
                  onPress={() => dismiss(() => !on && onPick(hat.id))}
                  style={({ pressed }) => [s.hat, (on || pressed) && s.on]}
                >
                  <View style={s.drawing}>{hat.look ? <HatMark look={hat.look} size={56} /> : null}</View>
                  <Text numberOfLines={2} style={[s.name, on && s.nameOn]}>
                    {hatName(hat)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {current ? (
            <Button variant="secondary" style={s.off} label={t("hatOff")} onPress={() => dismiss(() => onPick(null))} />
          ) : null}
        </>
      )}
    </BottomSheet>
  );
}

const useStyles = makeStyles((theme) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: 170,
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: theme.fill,
    flexShrink: 1,
    minWidth: 0,
  },
  pillText: { color: theme.fgMuted, fontSize: 12, flexShrink: 1 },
  grid: { flexDirection: "row", flexWrap: "wrap", paddingBottom: 12 },
  hat: { width: "25%", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingVertical: 12, borderRadius: 16 },
  on: { backgroundColor: theme.fillStrong },
  off: { alignSelf: "stretch" },
  drawing: { height: 46, justifyContent: "flex-end" },
  name: { color: theme.fgMuted, fontSize: 13, textAlign: "center" },
  nameOn: { color: theme.fg, fontWeight: "600" },
}));
