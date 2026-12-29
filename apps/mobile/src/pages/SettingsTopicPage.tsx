import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { hasNativeVoice, nativeVoice } from "../../modules/apx-voice";
import type { Creds } from "../creds";
import { ownerFace } from "../hooks/ownerFace";
import { useAwayAlerts } from "../hooks/useAwayAlerts";
import { useNoticePrefs } from "../hooks/useNoticePrefs";
import { useNotifications } from "../hooks/useNotifications";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import type { NoticeSound } from "../noticeSound";
import type { NoticePrefs } from "../protocol";
import { previewSound, setSoundPrefs, useSoundPrefs } from "../sounds";
import { confirmation } from "../ui/ConfirmSheet";
import {
  Button,
  Chip,
  GroupLabel,
  IconTile,
  ListGroup,
  ListRow,
  OwnerAvatar,
  Page,
  Screen,
  Toggle,
  TopBar,
  useType,
} from "../ui/kit";
import { NoticePreferences } from "../ui/NoticePreferences";
import { NotificationCard } from "../ui/NotificationCard";
import { OwnerName } from "../ui/OwnerName";
import { PrivacySettings } from "../ui/PrivacySettings";
import { makeStyles } from "../ui/theme";
import { VoiceSettings } from "../ui/VoiceSettings";
import { boss } from "../voice";
import type { VoiceRead } from "../wakeWords";

/** What a page of the settings is about: one topic each, listed in SettingsPage. */
export type SettingsTopic = "notifications" | "sounds" | "voice" | "privacy" | "connection";

const TITLES = {
  notifications: "notifications",
  sounds: "setSounds",
  voice: "setVoice",
  privacy: "setPrivacy",
  connection: "setConnection",
} as const;

export type SettingsProps = {
  creds: Creds;
  data: Workspace;
  host: string;
  disconnect: () => void;
  load: () => Promise<NoticePrefs>;
  save: (prefs: NoticePrefs) => Promise<NoticePrefs>;
  call: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  voice: () => Promise<VoiceRead>;
  saveWakeWords: (words: string[]) => Promise<{ wake_words: string[] }>;
  /** The core answers; Voice reads it again when it comes back. */
  online?: boolean;
};

export function SettingsTopicPage({
  topic,
  back,
  ...props
}: SettingsProps & { topic: SettingsTopic; back: () => void }) {
  return (
    <Page>
      <TopBar title={t(TITLES[topic])} back={back} />
      <Screen gap={12}>
        {topic === "notifications" ? <Notifications {...props} /> : null}
        {topic === "sounds" ? <Sounds /> : null}
        {topic === "voice" ? (
          <VoiceSettings
            name={boss(props.data.agents)?.name ?? "APX"}
            load={props.voice}
            saveWords={props.saveWakeWords}
            online={props.online ?? true}
          />
        ) : null}
        {topic === "privacy" ? <PrivacySettings call={props.call} /> : null}
        {topic === "connection" ? <Connection {...props} /> : null}
      </Screen>
    </Page>
  );
}

function Notifications({ creds, data, load, save }: SettingsProps) {
  const notifications = useNotifications(creds);
  const { prefs, change } = useNoticePrefs(load, save);
  const away = useAwayAlerts();
  const allowed = ["local", "push", "registering"].includes(notifications.status.state);
  return (
    <>
      <NotificationCard status={notifications.status} enable={notifications.enable} linked={away.on} />
      {hasNativeVoice ? (
        <ListGroup>
          <ListRow
            label={t("alertsAway")}
            sub={t("alertsAwaySub")}
            leading={<IconTile icon="Bell" />}
            trailing={
              <Toggle
                value={away.on}
                label={t("alertsAway")}
                onChange={(on) => {
                  if (on && !allowed) void notifications.enable();
                  away.set(on);
                }}
              />
            }
          />
          {away.on && !away.unrestricted ? (
            <ListRow
              label={t("alertsBattery")}
              sub={t("alertsBatterySub")}
              leading={<IconTile icon="Zap" />}
              onPress={nativeVoice.askUnrestricted}
            />
          ) : null}
        </ListGroup>
      ) : null}
      {prefs ? (
        <NoticePreferences prefs={prefs} change={change} data={data} status={notifications.status.state} />
      ) : null}
    </>
  );
}

const SOUND_MODES: Array<[NoticeSound, "soundAll" | "soundMessages" | "soundRequests" | "soundOff"]> = [
  ["all", "soundAll"],
  ["messages", "soundMessages"],
  ["requests", "soundRequests"],
  ["off", "soundOff"],
];

function Sounds() {
  const type = useType();
  const s = useStyles();
  const sounds = useSoundPrefs();
  const [alarm, setAlarm] = useState(nativeVoice.alarmSound);
  return (
    <>
      <GroupLabel label={t("setNoticeSound")} inset={4} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
        {SOUND_MODES.map(([mode, label]) => (
          <Chip
            key={mode}
            label={t(label)}
            selected={sounds.notice === mode}
            onPress={() => {
              setSoundPrefs({ notice: mode });
              if (mode !== "off") previewSound("notice");
            }}
          />
        ))}
      </ScrollView>
      <Text style={[type.meta, s.help]}>{t("setNoticeSoundHelp")}</Text>
      <ListGroup>
        <ListRow
          label={t("setAudioEnd")}
          sub={t("setAudioEndHelp")}
          leading={<IconTile icon="Music" />}
          trailing={
            <Toggle
              value={sounds.audioEnd}
              label={t("setAudioEnd")}
              onChange={(on) => {
                setSoundPrefs({ audioEnd: on });
                if (on) previewSound("audioEnd");
              }}
            />
          }
          chevron={false}
        />
        {hasNativeVoice ? (
          <ListRow
            label={t("alarmSound")}
            sub={alarm}
            leading={<IconTile icon="Bell" />}
            onPress={() => void nativeVoice.pickAlarmSound().then(setAlarm)}
          />
        ) : null}
      </ListGroup>
    </>
  );
}

function Connection({ creds, data, host, disconnect }: SettingsProps) {
  const s = useStyles();
  const face = ownerFace(data);
  return (
    <>
      <ListGroup>
        <ListRow
          label={<OwnerName data={data} />}
          sub={t("connectedTo", { host })}
          leading={<OwnerAvatar name={face.name} photo={face.photo} size={34} />}
          chevron={false}
        />
        <ListRow label={creds.url} leading={<IconTile icon="Link" />} chevron={false} />
      </ListGroup>
      <Button
        label={t("disconnect")}
        variant="secondary"
        style={s.wide}
        onPress={() =>
          confirmation.ask(t("disconnect"), t("disconnectAsk"), [
            { text: t("cancel"), style: "cancel" },
            { text: t("disconnect"), style: "destructive", onPress: disconnect },
          ])
        }
      />
    </>
  );
}

const useStyles = makeStyles(() => ({
  chips: { gap: 8 },
  help: { paddingHorizontal: 4 },
  wide: { alignSelf: "stretch" },
}));
