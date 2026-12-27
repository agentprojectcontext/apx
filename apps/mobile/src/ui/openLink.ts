import { randomUUID } from "expo-crypto";
import { createContext, useContext } from "react";
import { Alert, Linking } from "react-native";
import { t } from "../i18n";
import { type ApxClient, isOwnPage } from "../protocol";

/** The core the links on screen belong to; none before the phone is paired. */
export const LinkClient = createContext<ApxClient | undefined>(undefined);

/** Opens a link; a page the computer serves to itself is reached first, at an address of the owner's own network. */
export async function openLink(url: string, client: ApxClient | undefined): Promise<void> {
  try {
    if (!client || !isOwnPage(url)) return void (await Linking.openURL(url));
    const r = await client.call("pages.open", { url, here: false }, randomUUID());
    if ("problem" in r) Alert.alert(t(r.problem === "down" ? "pageDown" : "pageOnlyHere"));
    else await Linking.openURL(r.url);
  } catch (e) {
    Alert.alert(e instanceof Error ? e.message : String(e));
  }
}

/** The same, with the core on screen. */
export function useOpenLink(): (url: string) => void {
  const client = useContext(LinkClient);
  return (url) => void openLink(url, client);
}
