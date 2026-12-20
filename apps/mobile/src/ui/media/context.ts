import { createContext, useContext, useEffect, useState } from "react";
import type { MediaItem } from "../../chat/media";
import { mediaFile } from "../../chat/mediaFiles";
import { videoPreview } from "../../chat/videoPreview";
import type { ApxClient } from "../../protocol";

/** The chat's client, for the pictures, videos and sounds in its messages to fetch their bytes. */
export const MediaClient = createContext<ApxClient | undefined>(undefined);

export function useMediaClient(): ApxClient {
  const client = useContext(MediaClient);
  if (!client) throw new Error("MediaClient missing");
  return client;
}

/** The item's local file once `load` is true: undefined while it comes, an error when it could not. */
export function useMediaUri(item: MediaItem, load = true, attempt = 0): { uri?: string; error?: string } {
  const client = useMediaClient();
  const [state, setState] = useState<{ uri?: string; error?: string }>({});
  useEffect(() => {
    if (!load) return;
    if (attempt) setState({});
    let live = true;
    const ready = (uri: string) => live && setState({ uri });
    const source =
      item.kind === "video" && item.media_id
        ? videoPreview(client, item.media_id, "preview", ready).catch(() => mediaFile(client, item))
        : mediaFile(client, item);
    source.then(
      ready,
      (error: unknown) => live && setState({ error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      live = false;
    };
  }, [client, item, load, attempt]);
  return state;
}
