import { createContext } from "react";

export type DocumentRef = { title: string; format: "markdown" | "text" } & (
  | { kind: "snapshot"; id: string; name: string; bytes: number; mime: string }
  | { kind: "file"; thread: string; path: string; scratch: boolean; recorded: { message: string; part: number } }
);

/** Documents open over the mounted conversation, never by navigating a local path. */
export const DocumentNavigation = createContext<((document: DocumentRef) => void) | undefined>(undefined);

export function documentFormat(path: string): "markdown" | "text" | undefined {
  if (/\.(md|markdown)$/i.test(path)) return "markdown";
  if (/\.(txt|csv|json|log|ya?ml)$/i.test(path)) return "text";
  return undefined;
}
