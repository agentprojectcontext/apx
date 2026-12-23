import { useContext, useEffect, useState } from "react";
import { Image, Text, View } from "react-native";
import { mediaFile } from "../chat/mediaFiles";
import { initials } from "../format";
import type { ApxClient } from "../protocol";
import { ChannelMark } from "./ChannelMark";
import { MediaClient } from "./media/context";
import { makeStyles, useTheme } from "./theme";

/** One question per person while the app runs: the core keeps the picture a day and asks the channel after that. */
const asked = new Map<string, Promise<string | undefined>>();
function pictureOf(client: ApxClient, person: string): Promise<string | undefined> {
  let picture = asked.get(person);
  if (!picture) {
    picture = client
      .call("contacts.avatar", { person })
      .then((r) =>
        r.media_id
          ? mediaFile(client, {
              key: r.media_id,
              kind: "image",
              media_id: r.media_id,
              mime: "image/jpeg",
              name: "avatar.jpg",
            })
          : undefined,
      )
      .catch(() => undefined);
    asked.set(person, picture);
  }
  return picture;
}

/**
 * A contact's face: the picture they show on WhatsApp or Telegram, or their initials while it loads or when they show
 * none. `channel` puts that app's mark on its corner.
 */
export function PersonAvatar({
  person,
  name,
  size,
  channel,
}: {
  person?: string | undefined;
  name: string;
  size: number;
  channel?: string | undefined;
}) {
  const theme = useTheme();
  const s = useStyles();
  const client = useContext(MediaClient);
  const [picture, setPicture] = useState<{ person: string; uri: string }>();
  // Someone in a room the owner never saved is named by their app's id ("whatsapp:5491…"): no picture to ask for.
  const saved = person && !person.includes(":") ? person : undefined;
  useEffect(() => {
    if (!client || !saved) return;
    let live = true;
    void pictureOf(client, saved).then((uri) => live && uri && setPicture({ person: saved, uri }));
    return () => {
      live = false;
    };
  }, [client, saved]);
  const uri = saved && picture?.person === saved ? picture?.uri : undefined;
  // On a face as small as a list's, the usual mark would cover it.
  const small = size < 24;
  const mark = small ? Math.round(size * 0.55) : Math.max(14, Math.round(size * 0.42));
  const box = mark + (small ? 2 : 4);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={name} style={{ width: size, height: size }}>
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      ) : (
        <View style={[s.initials, { width: size, height: size, borderRadius: size / 2 }]}>
          <Text style={{ color: theme.fgMuted, fontSize: size * 0.36, fontWeight: "600" }}>{initials(name)}</Text>
        </View>
      )}
      {channel ? (
        <View style={[s.mark, { width: box, height: box, borderRadius: box / 2 }]}>
          <ChannelMark type={channel} size={mark} />
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  initials: { alignItems: "center", justifyContent: "center", backgroundColor: theme.fillStrong },
  mark: {
    position: "absolute",
    right: -3,
    bottom: -3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bg,
  },
}));
