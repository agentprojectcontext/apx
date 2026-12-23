import { Text } from "react-native";
import { ownerFace } from "../hooks/ownerFace";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { useTheme } from "./theme";

/** The owner's name and, where the line has room, their @: a long name cuts the @ first. Goes inside a one-line Text. */
export function OwnerName({ data }: { data: Workspace }) {
  const theme = useTheme();
  const { name, handle } = ownerFace(data);
  return (
    <>
      {name || t("you")}
      {handle ? <Text style={{ color: theme.fgMuted, fontSize: 14, fontWeight: "400" }}> {handle}</Text> : null}
    </>
  );
}
