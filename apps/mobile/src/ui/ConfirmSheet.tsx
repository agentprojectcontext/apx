import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { BottomSheet, Button } from "./kit";
import { makeStyles } from "./theme";

type Choices = [
  { text: string; style: "cancel"; onPress?: () => void },
  { text: string; style?: "default" | "destructive"; onPress: () => void },
];
type Request = { title: string; body: string | undefined; choices: Choices };
let show: ((request: Request) => void) | undefined;

/** Only one question at a time, including when a menu is already open. Never queue a stale action. */
export const confirmation = {
  ask(title: string, body: string | undefined, choices: Choices) {
    if (show) show({ title, body, choices });
    else choices[0].onPress?.();
  },
};

export function ConfirmSheet() {
  const [request, setRequest] = useState<Request>();
  const active = useRef<Request | undefined>(undefined);
  const s = useStyles();
  useEffect(() => {
    show = (next) => {
      if (active.current) return next.choices[0].onPress?.();
      active.current = next;
      setRequest(next);
    };
    return () => {
      show = undefined;
      active.current?.choices[0].onPress?.();
      active.current = undefined;
    };
  }, []);
  if (!request) return null;
  const [cancel, accept] = request.choices;
  const finish = (index: 0 | 1) => {
    if (active.current !== request) return;
    active.current = undefined;
    setRequest(undefined);
    request.choices[index].onPress?.();
  };
  return (
    <BottomSheet onClose={() => finish(0)}>
      {(dismiss) => (
        <View accessibilityViewIsModal style={s.content}>
          <Text accessibilityRole="header" style={s.title}>
            {request.title}
          </Text>
          {request.body ? <Text style={s.body}>{request.body}</Text> : null}
          <Button
            label={accept.text}
            variant={accept.style === "destructive" ? "danger" : "primary"}
            onPress={() => dismiss(() => finish(1))}
          />
          <Button label={cancel.text} variant="secondary" onPress={() => dismiss()} />
        </View>
      )}
    </BottomSheet>
  );
}

const useStyles = makeStyles((theme) => ({
  content: { gap: 12, paddingHorizontal: 12 },
  title: { fontSize: 18, fontWeight: "600", color: theme.fg },
  body: { fontSize: 15, lineHeight: 21, color: theme.fgMuted, marginBottom: 6 },
}));
