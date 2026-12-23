import { Linking, Pressable, Text, View } from "react-native";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { DiskWarning } from "../pages/DiskWarning";
import { Icon } from "../ui/Icon";
import { BottomSheet, Button, Dot, IconTile, OwnerAvatar, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { type Place, SECTIONS, sectionDetail } from "./places";

const DISCORD = "https://discord.gg/vxdZuT5WuE";

/** Every section of the app on one sheet at the thumb's reach: a tap goes there, over whatever was open. */
export function MoreSheet({
  data,
  host,
  online,
  current,
  go,
  onClose,
  freeSpace,
}: {
  data: Workspace;
  host: string;
  online: boolean;
  /** Where the owner is now: its tile shows it. */
  current?: Place;
  go: (place: Place) => void;
  onClose: () => void;
  /** Removes what APX rebuilds on its own, when the disk is almost full; the bytes it freed. */
  freeSpace?: () => Promise<number>;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  return (
    <BottomSheet onClose={onClose}>
      {(dismiss) => (
        <View testID="more-sheet" style={s.body}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("settings")}
            onPress={() => dismiss(() => go("settings"))}
            style={({ pressed }) => [s.profile, pressed && { backgroundColor: theme.fill }]}
          >
            <OwnerAvatar name={data.owner} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={s.owner}>
                {data.owner || t("you")}
              </Text>
              <View style={s.status}>
                <Dot color={online ? theme.brand : theme.warning} />
                <Text numberOfLines={1} style={[type.meta, { flexShrink: 1 }]}>
                  {online ? t("connectedTo", { host }) : t("offline")}
                </Text>
              </View>
            </View>
            <Icon name="Settings" size={20} color={theme.fgMuted} />
          </Pressable>
          {data.disk?.low && freeSpace ? <DiskWarning free={data.disk.free_bytes} freeSpace={freeSpace} /> : null}
          <View style={s.grid}>
            {SECTIONS.map((section) => {
              const detail = sectionDetail(section.id, data);
              const here = section.id === current;
              return (
                <Pressable
                  key={section.id}
                  accessibilityRole="button"
                  accessibilityLabel={t(section.label)}
                  accessibilityState={{ selected: here }}
                  {...(detail.text ? { accessibilityValue: { text: detail.text } } : {})}
                  onPress={() => dismiss(() => go(section.id))}
                  style={({ pressed }) => [s.tile, (pressed || here) && { backgroundColor: theme.fillStrong }]}
                >
                  <View style={s.tileTop}>
                    <IconTile icon={section.icon} tone={section.tone} size={32} />
                    {detail.text ? (
                      <Text numberOfLines={1} style={[s.detail, detail.bad && { color: theme.danger }]}>
                        {detail.text}
                      </Text>
                    ) : null}
                  </View>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={s.label}>
                    {t(section.label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={s.foot}>
            <Button
              label={t("about")}
              variant="ghost"
              size="sm"
              icon="Info"
              onPress={() => dismiss(() => go("about"))}
            />
            <Button
              label={t("joinDiscord")}
              variant="ghost"
              size="sm"
              icon="ExternalLink"
              onPress={() => void Linking.openURL(DISCORD)}
            />
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const useStyles = makeStyles((theme) => ({
  body: { gap: 10 },
  profile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: theme.radiusLg,
  },
  owner: { color: theme.fg, fontSize: 15, fontWeight: "600" },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  // Three to a row, whatever the phone's width.
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: {
    flexGrow: 1,
    flexBasis: "30%",
    paddingVertical: 12,
    paddingHorizontal: 9,
    gap: 10,
    borderRadius: theme.radiusLg,
    backgroundColor: theme.fill,
  },
  tileTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  detail: { flexShrink: 1, color: theme.fgMuted, fontSize: 12 },
  label: { color: theme.fg, fontSize: 14, fontWeight: "500" },
  foot: { flexDirection: "row", justifyContent: "center", gap: 8 },
}));
