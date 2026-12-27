import { useCallback, useEffect, useRef, useState } from "react";
import type { Result } from "../protocol";
import { type Call, listHats } from "./hats";

export type HatsRead = {
  /** Every hat and the projects one may be used in; none until first read. */
  list: Result<"hats.list"> | undefined;
  failed: boolean;
  load: () => Promise<void>;
};

/** The hats as last read; read again when the team changes, once a screen asked for them. */
export function useHats(call: Call, changed: unknown): HatsRead {
  const [list, setList] = useState<Result<"hats.list">>();
  const [failed, setFailed] = useState(false);
  const asked = useRef(false);
  const load = useCallback(async () => {
    asked.current = true;
    try {
      setList(await listHats(call));
      setFailed(false);
    } catch {
      // What is shown stays; only a screen with nothing says so.
      setFailed(true);
    }
  }, [call]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changed` is the signal that a hat changed
  useEffect(() => {
    if (asked.current) void load();
  }, [changed, load]);
  return { list, failed, load };
}
