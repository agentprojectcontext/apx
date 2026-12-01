import fs from "node:fs";
import path from "node:path";

/** Publish only frames belonging to this diagnostic snapshot. */
export function writeDiagnosticCapture(
  dir: string,
  panel: Buffer,
  tab: Buffer | undefined,
  slot: unknown,
  at: number,
): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "panel.png"), panel);
  if (tab) fs.writeFileSync(path.join(dir, "tab.png"), tab);
  else fs.rmSync(path.join(dir, "tab.png"), { force: true });
  fs.writeFileSync(path.join(dir, "slot.json"), JSON.stringify({ slot, at, tabCaptured: !!tab }));
}
