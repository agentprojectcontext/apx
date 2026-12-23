import { useRef, useState } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
import { makeStyles } from "./theme";

const CELLS = [0, 1, 2, 3, 4, 5, 6, 7];

/** A short numeric code, one box per digit. One field over the boxes takes typing, pasting and deleting. */
export function CodeCells({
  label,
  value,
  length,
  disabled,
  invalid,
  onChange,
}: {
  label: string;
  value: string;
  length: number;
  disabled?: boolean;
  invalid?: boolean;
  onChange(value: string): void;
}) {
  const s = useStyles();
  const input = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const at = Math.min(value.length, length - 1);
  return (
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={s.row}>
      {CELLS.slice(0, length).map((cell) => (
        <View key={cell} style={[s.cell, focused && cell === at && s.active, invalid && s.invalid]}>
          <Text style={s.digit}>{value[cell] ?? ""}</Text>
        </View>
      ))}
      <TextInput
        ref={input}
        accessibilityLabel={label}
        editable={!disabled}
        style={s.input}
        caretHidden
        keyboardType="number-pad"
        maxLength={length}
        // The boxes show the digits: the field stays at the end so deleting always removes the last one.
        selection={{ start: value.length, end: value.length }}
        value={value}
        onChangeText={(text) => {
          const next = text.replace(/[^0-9]/g, "").slice(0, length);
          onChange(next);
          // The last digit closes the keyboard, which would cover the action under the boxes.
          if (next.length === length && value.length < length) input.current?.blur();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  row: { flexDirection: "row", gap: 8 },
  cell: {
    flex: 1,
    maxWidth: 56,
    height: 56,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.borderStrong,
    backgroundColor: theme.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  active: { borderColor: theme.fg },
  invalid: { borderColor: theme.danger },
  digit: {
    color: theme.fg,
    fontSize: 22,
    fontWeight: "600",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  // Android draws a fully transparent text colour as the default one, so this one is a single step from it.
  input: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, color: "#00000001" },
}));
