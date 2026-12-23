import { Pressable, Text, View } from "react-native";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { BottomSheet } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { type Place, SECTIONS, type SectionId, sectionDetail } from "./places";

/** The sections in a list at the thumb's reach; who the owner is and the settings are in the side menu. */
export function MoreSheet({
  data,
  current,
  go,
  onClose,
}: {
  data: Workspace;
  /** Where the owner is now: its row shows it. */
  current: Place;
  go: (place: SectionId) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet title={t("sections")} onClose={onClose}>
      {(dismiss) => (
        <View testID="more-sheet">
          <SectionRows data={data} current={current} go={(id) => dismiss(() => go(id))} />
        </View>
      )}
    </BottomSheet>
  );
}

/** Every section as a row: its icon, its name and what it says about itself. */
export function SectionRows({
  data,
  current,
  go,
}: {
  data: Workspace;
  current: Place;
  go: (place: SectionId) => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  return SECTIONS.map((section) => {
    const detail = sectionDetail(section.id, data);
    const here = section.id === current;
    return (
      <Pressable
        key={section.id}
        accessibilityRole="button"
        accessibilityLabel={t(section.label)}
        accessibilityState={{ selected: here }}
        {...(detail.text ? { accessibilityValue: { text: detail.text } } : {})}
        onPress={() => go(section.id)}
        style={({ pressed }) => [s.row, (pressed || here) && { backgroundColor: theme.fill }]}
      >
        <Icon name={section.icon} size={20} color={here ? theme.fg : theme.fgMuted} />
        <Text numberOfLines={1} style={s.label}>
          {t(section.label)}
        </Text>
        {detail.text ? (
          <Text numberOfLines={1} style={[s.detail, detail.bad && { color: theme.danger }]}>
            {detail.text}
          </Text>
        ) : null}
      </Pressable>
    );
  });
}

const useStyles = makeStyles((theme) => ({
  row: { height: 46, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 12, borderRadius: 23 },
  label: { flex: 1, color: theme.fg, fontSize: 16 },
  detail: { flexShrink: 1, color: theme.fgSubtle, fontSize: 13 },
}));
