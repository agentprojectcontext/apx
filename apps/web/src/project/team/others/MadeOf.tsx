import "@apx/ui/disclosure.css";
import type { OwnTool } from "@apx/protocol";
import { Disclosure, Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { client } from "../../../data/client.ts";
import { useT } from "../../../i18n/index.ts";

/** What a tool the owner made runs, to read before letting an agent use it for others. */
export function MadeOf({ tool }: { tool: OwnTool }) {
  const t = useT();
  const [text, setText] = useState<string>();
  const file = tool.from.kind === "file" ? tool.from.file : undefined;
  useEffect(() => {
    let current = true;
    if (file)
      client
        .call("own_tools.source", { slug: tool.slug })
        .then((r) => current && setText(r.text))
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [file, tool.slug]);
  if (!file || text === undefined) return null;
  return (
    <Disclosure icon={<Icons.File size={13} />} title={file} description={t("others.madeOf")}>
      <pre className="others__words">{text}</pre>
    </Disclosure>
  );
}
