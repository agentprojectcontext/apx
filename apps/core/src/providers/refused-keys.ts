// Which providers answered 401 to the key they have now, so the panel can say it no longer works. Kept in memory: after
// a restart the next call finds out again.
import crypto from "node:crypto";

export function createRefusedKeys(deps: {
  /** The key a provider has now; undefined when it uses none (a local server, a signed-in plan). */
  current: (id: string) => string | undefined;
  onChange: () => void;
}) {
  // Only a digest is kept, under a salt of this process: the key itself cannot be read back from here.
  const salt = crypto.randomBytes(32);
  const digest = (key: string) => crypto.createHmac("sha256", salt).update(key).digest("hex");
  const marks = new Map<string, string>();
  return {
    /** A call with `key` was answered 401. One the owner replaced meanwhile says nothing about the key there is now. */
    refused(id: string, key: string): void {
      if (deps.current(id) !== key) return;
      const mark = digest(key);
      if (marks.get(id) === mark) return;
      marks.set(id, mark);
      deps.onChange();
    },
    /** A call with `key` was answered. */
    worked(id: string, key: string): void {
      const mark = marks.get(id);
      if (mark && mark === digest(key)) this.forget(id);
    },
    has(id: string): boolean {
      const mark = marks.get(id);
      const key = mark && deps.current(id);
      return Boolean(key) && mark === digest(key as string);
    },
    /** The owner gave another key or another address: whatever was known is about the old one. */
    forget(id: string): void {
      if (marks.delete(id)) deps.onChange();
    },
  };
}

export type RefusedKeys = ReturnType<typeof createRefusedKeys>;
