import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../i18n";
import { type ApxClient, isOwnPage, type Message } from "../../protocol";
import { Icon } from "../Icon";
import { Dot } from "../kit";
import { openLink } from "../openLink";
import { makeStyles, useTheme } from "../theme";
import { hostPath, opensOnPhone } from "./blocks";
import { LiveBrowser } from "./LiveBrowser";

type BrowserPart = Extract<Message["parts"][number], { type: "browser" }>;

/**
 * A page the agent works on in the computer's browser (or the virtual machine's screen). While the agent
 * waits for the owner in it, that very tab opens here; otherwise a plain web page opens in the phone's browser.
 */
export function BrowserCard({
  part,
  agentName,
  client,
}: {
  part: BrowserPart;
  agentName: string;
  client?: ApxClient | undefined;
}) {
  const [inside, setInside] = useState(false);
  const theme = useTheme();
  const s = useStyles();
  const vm = part.environment === "vm";
  const chrome = part.environment === "chrome";
  const host = hostPath(part.url);
  const title = part.title || host;
  const status = vm
    ? t("browserComputer")
    : chrome
      ? part.state === "agent"
        ? t("browserInChrome", { name: agentName })
        : t("browserFinished", { host })
      : part.state === "handoff"
        ? (part.reason ?? t("browserHandoff", { name: agentName }))
        : part.state === "user"
          ? t("browserYouControl")
          : part.state === "agent"
            ? t("browserAgentBrowsing", { name: agentName, host })
            : t("browserFinished", { host });
  const live = !vm && part.state !== "done";
  const enters = client && !part.environment && part.state === "handoff";
  const opens = enters || (!vm && (opensOnPhone(part.url) || (!!client && isOwnPage(part.url))));
  const card = (
    <Pressable
      accessibilityRole={opens ? "link" : undefined}
      accessibilityLabel={`${title}. ${status}`}
      accessibilityHint={opens ? t(enters ? "liveEnter" : "browserOpenHint") : undefined}
      disabled={!opens}
      onPress={() => (enters ? setInside(true) : void openLink(part.url, client))}
      style={({ pressed }) => [s.card, pressed && { backgroundColor: theme.fill }]}
    >
      <View style={s.tile}>
        <Icon name={vm ? "Monitor" : chrome ? "Chrome" : "Globe"} size={18} color={theme.brandSoftFg} />
      </View>
      <View style={s.body}>
        <Text numberOfLines={1} style={s.title}>
          {title}
        </Text>
        {vm ? null : (
          <Text numberOfLines={1} style={s.host}>
            {host}
          </Text>
        )}
        <View style={s.statusRow}>
          {live ? <Dot color={part.state === "handoff" ? theme.warning : theme.brand} size={6} /> : null}
          <Text numberOfLines={2} style={[s.status, part.state === "handoff" && !vm && { color: theme.warning }]}>
            {status}
          </Text>
        </View>
      </View>
      {opens ? <Icon name={enters ? "ChevronRight" : "ExternalLink"} size={15} color={theme.fgSubtle} /> : null}
    </Pressable>
  );
  return (
    <>
      {card}
      {inside && client ? (
        <LiveBrowser
          client={client}
          tab={part.tab}
          title={title}
          reason={part.reason}
          onClose={() => setInside(false)}
        />
      ) : null}
    </>
  );
}

const useStyles = makeStyles((theme) => ({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    alignSelf: "stretch",
    maxWidth: 420,
  },
  tile: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: theme.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: theme.fg, fontSize: 14, fontWeight: "600" },
  host: { color: theme.fgSubtle, fontSize: 12, fontFamily: theme.mono },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  status: { color: theme.fgMuted, fontSize: 12, flexShrink: 1 },
}));
