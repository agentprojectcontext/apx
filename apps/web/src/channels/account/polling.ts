import { useEffect } from "react";
import { loadChannels } from "../../data/channels.ts";

/** Keeps the accounts fresh while one is open: while a QR waits it changes every few seconds, rarely otherwise. */
export function useFreshChannels(linking: boolean): void {
  useEffect(() => {
    void loadChannels();
    const timer = setInterval(() => void loadChannels(), linking ? 1500 : 5000);
    return () => clearInterval(timer);
  }, [linking]);
}
