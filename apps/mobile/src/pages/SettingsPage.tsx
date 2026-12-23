import Constants from "expo-constants";
import { useState } from "react";
import { Text } from "react-native";
import { hasNativeVoice } from "../../modules/apx-voice";
import { type AppearancePref, currentAppearance, saveAppearance } from "../appearance";
import { ownerFace } from "../hooks/ownerFace";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { useSoundPrefs } from "../sounds";
import { GroupLabel, IconTile, ListGroup, ListRow, OwnerAvatar, Page, Screen, TopBar, useType } from "../ui/kit";
import { OptionSheet } from "../ui/OptionSheet";
import { OwnerName } from "../ui/OwnerName";
import { makeStyles } from "../ui/theme";
import type { SettingsTopic } from "./SettingsTopicPage";

const LOOKS = { system: "setLookSystem", light: "setLookLight", dark: "setLookDark" } as const;
const SOUNDS = { all: "soundAll", messages: "soundMessages", requests: "soundRequests", off: "soundOff" } as const;

/** The few settings worth changing from a phone, a row per topic; the rest stay in the panel. */
export function SettingsPage({
  data,
  host,
  open,
  openCar,
}: {
  data: Workspace;
  host: string;
  open: (topic: SettingsTopic) => void;
  /** Car mode's page (errands on the way). */
  openCar: () => void;
}) {
  const type = useType();
  const s = useStyles();
  const [look, setLook] = useState(currentAppearance);
  const [picking, setPicking] = useState(false);
  const sounds = useSoundPrefs();
  const face = ownerFace(data);
  const pickLook = (pref: AppearancePref) => {
    setLook(pref);
    saveAppearance(pref).catch(() => undefined);
  };
  return (
    <Page>
      <TopBar title={t("settings")} />
      <Screen gap={8}>
        <ListGroup>
          <ListRow
            label={<OwnerName data={data} />}
            sub={t("connectedTo", { host })}
            leading={<OwnerAvatar name={face.name} photo={face.photo} size={34} />}
            onPress={() => open("connection")}
          />
        </ListGroup>
        <GroupLabel label={t("setGroupNotices")} inset={4} />
        <ListGroup>
          <ListRow
            label={t("notifications")}
            sub={t("setNoticesSub")}
            leading={<IconTile icon="Bell" />}
            onPress={() => open("notifications")}
          />
          <ListRow
            label={t("setSounds")}
            detail={t(SOUNDS[sounds.notice])}
            leading={<IconTile icon="Music" />}
            onPress={() => open("sounds")}
          />
        </ListGroup>
        <GroupLabel label={t("setGroupHandsFree")} inset={4} />
        <ListGroup>
          {hasNativeVoice ? (
            <ListRow
              label={t("setVoice")}
              sub={t("setVoiceSub")}
              leading={<IconTile icon="Mic" />}
              onPress={() => open("voice")}
            />
          ) : null}
          <ListRow label={t("carMode")} sub={t("carModeSub")} leading={<IconTile icon="Car" />} onPress={openCar} />
        </ListGroup>
        <GroupLabel label={t("setGroupPhone")} inset={4} />
        <ListGroup>
          <ListRow
            label={t("setLook")}
            detail={t(LOOKS[look])}
            leading={<IconTile icon="Moon" />}
            onPress={() => setPicking(true)}
          />
          <ListRow
            label={t("setPrivacy")}
            sub={t("setPrivacySub")}
            leading={<IconTile icon="MapPin" />}
            onPress={() => open("privacy")}
          />
        </ListGroup>
        <Text style={[type.small, s.version]}>{t("setVersion", { version: Constants.expoConfig?.version ?? "" })}</Text>
      </Screen>
      {picking ? (
        <OptionSheet
          title={t("setLook")}
          value={look}
          options={(Object.keys(LOOKS) as AppearancePref[]).map((value) => ({ value, label: t(LOOKS[value]) }))}
          onPick={pickLook}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles(() => ({
  version: { textAlign: "center", paddingTop: 12 },
}));
