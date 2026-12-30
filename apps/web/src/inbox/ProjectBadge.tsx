import { Tooltip } from "@apx/ui";
import { KindIcon } from "../channels/KindIcon.tsx";
import type { ChannelKind } from "../channels/kinds.ts";
import { projectTone } from "../data/identity.ts";

/**
 * A project's name as a small tag in its own colour (the same tone as its tile), in a chat or routine row; a chat on a
 * channel carries that app's logo inside it.
 */
export function ProjectBadge({
  id,
  name,
  channel,
  showHint = false,
}: {
  id: string;
  name: string;
  channel?: ChannelKind | undefined;
  showHint?: boolean;
}) {
  const badge = (
    <span className={`projbadge is-${projectTone(id)}${channel ? " has-channel" : ""}`}>
      {channel ? (
        <>
          <KindIcon kind={channel} size={10} />
          <span className="projbadge__name">{name}</span>
        </>
      ) : (
        name
      )}
    </span>
  );
  return showHint ? <Tooltip content={name}>{badge}</Tooltip> : badge;
}
