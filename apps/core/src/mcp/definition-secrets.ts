import type { McpDef } from "./config.ts";
import { connectionErrors, MCP_SECRET_REF } from "./connection-errors.ts";

/** The stored secrets a definition names, in order, once each. */
export const secretNames = (d: McpDef): string[] => [
  ...new Set(
    [...Object.values(d.env), ...Object.values(d.headers), ...d.args, d.url ?? ""].flatMap((v) =>
      [...v.matchAll(MCP_SECRET_REF)].map((m) => m[1] as string),
    ),
  ),
];

/** A definition's values as they run: its variables read through `resolve`, its extension settings put in as text. */
export function definitionValues(d: McpDef, resolve: (ref: string) => string | undefined) {
  const optional = new Set(d.optionalSecrets ?? []);
  const errors = connectionErrors(
    (ref) => resolve(ref) ?? (ref.startsWith("secret://") && optional.has(ref.slice(9)) ? "" : undefined),
  );
  return {
    errors,
    /** The variables it needs and nobody set. */
    missing: secretNames(d).filter((name) => !optional.has(name) && !resolve(`secret://${name}`)),
    fill: (value: string) =>
      value
        .split(/(\{\{apx-literal-\d+\}\})/g)
        .map((part) => d.literalSettings?.[part] ?? errors.fill(part))
        .join(""),
  };
}
