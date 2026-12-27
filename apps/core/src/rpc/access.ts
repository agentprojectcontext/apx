// access.*: who may reach this core (see access.ts); pages.*: its own pages from another device (page-links.ts).
import type { createAccess } from "../access.ts";
import type { PageLinks } from "../page-links.ts";
import type { Handlers } from "./router.ts";

export function accessHandlers(access: ReturnType<typeof createAccess>, pages: PageLinks) {
  return {
    "access.get": () => access.state(),
    "access.set": async ({ mode }) => {
      // Before the choice: it may start the core again.
      if (mode !== "tailscale") await pages.closeAll();
      return access.set(mode);
    },
    "pages.open": ({ url, here }) => pages.open(url, here),
  } satisfies Partial<Handlers>;
}
