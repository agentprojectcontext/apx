import { useRef, useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { t } from "../i18n";
import { Button } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

/** A few words for the agent that waits on the owner, sent to its chat from where they are. */
export function TellAgent({ name, tell }: { name: string; tell: (text: string) => Promise<unknown> }) {
  const theme = useTheme();
  const s = useStyles();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const label = t("tkWriteTo", { name });
  const send = async () => {
    const words = text.trim();
    if (!words || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await tell(words);
      setText("");
    } catch {
      Alert.alert(t("couldNotAnswer"));
    }
    lock.current = false;
    setBusy(false);
  };
  return (
    <View style={s.row}>
      <TextInput
        style={s.field}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={theme.fgSubtle}
        multiline
        editable={!busy}
        value={text}
        onChangeText={setText}
      />
      <Button size="sm" label={t("send")} busy={busy} disabled={busy || !text.trim()} onPress={() => void send()} />
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  field: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: theme.fill,
    color: theme.fg,
    fontSize: 15,
  },
}));
