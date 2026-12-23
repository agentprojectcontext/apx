import fs from "node:fs";

/** Compile the opt-in preview deployment artifact without enabling phone writes in the shared rules. */
export function phonePreviewRules() {
  const base = fs.readFileSync(new URL("./firestore.rules", import.meta.url), "utf8");
  const fragment = fs.readFileSync(new URL("./phone-link-preview.rules", import.meta.url), "utf8");
  const footer = "  }\n}\n";
  if (!base.endsWith(footer)) throw new Error("Unsupported Firestore rules envelope");
  return base.slice(0, -footer.length) + fragment + footer;
}

if (import.meta.main) process.stdout.write(phonePreviewRules());
