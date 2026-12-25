// The Inbox gives the room to the words: Slim shrinks the faces and icons of every tab, off they are big, and either way
// they are centered on their row; so are the sidebar's recent chats.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const [width, scheme] of [
  [1280, "light"],
  [1280, "dark"],
  [390, "light"],
] as const)
  test(`Slim makes the Inbox's faces small and leaves more room for the words (${width}px, ${scheme})`, async ({
    page,
  }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
    const { threads } = env.core.store;
    try {
      await env.client.call("setup.finish", {});
      const { project } = await env.client.call("projects.create", { name: "Acme stock" });
      const chat = (title: string, over: object = {}) =>
        threads.create({ kind: "loose", title, agent_ids: ["superagent"], ...over }).id;
      chat("Weekly plan for the northern warehouse");
      chat("Budget for the new shelves", { project_id: project.id });
      const mail = [chat("March invoice from Northwind"), chat("Shipping notice")];
      const run = chat("Morning report");
      for (const title of ["Recount the spare parts", "Write to the carrier"])
        await env.client.call("tasks.create", { title, assignee: "superagent", project: project.id, status: "doing" });
      await page.route("**/rpc/channels.list", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const mailbox = { id: "mail", type: "email", label: "Email", enabled: true, agent_id: "superagent" };
        const how = {
          strangers: "pair",
          concurrency: "queue",
          owner_thread: "own",
          token_set: true,
          status: "running",
        };
        body.result.channels = [...body.result.channels, { ...mailbox, ...how }];
        await route.fulfill({ response, json: body });
      });
      await page.route("**/rpc/threads.list", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.result.threads = body.result.threads.map((th: { id: string }) =>
          mail.includes(th.id)
            ? { ...th, channel: { id: "mail", conversation: `c-${th.id}` } }
            : th.id === run
              ? { ...th, kind: "routine", routine_id: "routine_morning" }
              : th,
        );
        await route.fulfill({ response, json: body });
      });
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${env.core.url}/?lang=es#view=inbox`);
      const toList = page.getByRole("button", { name: "Volver a los chats", exact: true }).first();
      const inbox = page.getByRole("region", { name: "Inbox", exact: true });
      if (width < 600) await toList.click();
      const slim = inbox.getByRole("switch", { name: "Slim" });
      await expect(slim).toBeChecked();

      const face = ".apx-convrow__avatar, .tasktile";
      const words = ".apx-convrow__main, .tasklist__text";
      /** Where the first row's words start, how big its face is and how far from the row's middle it sits. */
      const row = () =>
        inbox
          .locator(".threadrow, .tasklist__row")
          .first()
          .evaluate(
            (el, q) => {
              const at = (e: Element | null | undefined) => e?.getBoundingClientRect() ?? new DOMRect();
              const box = at(el);
              const icon = at(el.querySelector(q.face)?.querySelector(".apx-blob, .apx-avatar, svg"));
              return {
                words: at(el.querySelector(q.words)).left - box.left,
                face: at(el.querySelector(q.face)).width,
                off: Math.abs(icon.top + icon.height / 2 - (box.top + box.height / 2)),
              };
            },
            { face, words },
          );
      for (const name of ["Chats", "Canales", "Rutinas", "Tareas"]) {
        await inbox.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
        await expect(inbox.locator(".threadrow, .tasklist__row").first()).toBeVisible();
        const small = await row();
        await page.screenshot({ path: info.outputPath(`${name}-slim.png`) });
        await slim.click();
        await expect(slim).not.toBeChecked();
        const big = await row();
        await page.screenshot({ path: info.outputPath(`${name}-big.png`) });
        await slim.click();
        expect(small.face, name).toBeLessThanOrEqual(big.face * 0.7);
        expect(small.words, name).toBeLessThan(big.words - 10);
        expect(small.words, name).toBeLessThanOrEqual(46);
        for (const one of [small, big]) expect(one.off, name).toBeLessThanOrEqual(1);
      }

      // It is remembered.
      await slim.click();
      await page.reload();
      if (width < 600) await toList.click();
      await expect(slim).not.toBeChecked();

      if (width > 600) {
        await page.goto(`${env.core.url}/?lang=es#view=tasks`);
        await page.setViewportSize({ width: 1440, height: 800 });
        await page.locator(".sidebar").getByRole("button", { name: "Chats recientes" }).click();
        const recent = page.locator(".sidebar [data-recent-chat]").first();
        await expect(recent).toBeVisible();
        await page.screenshot({ path: info.outputPath("Recientes.png") });
        const off = await recent.evaluate((el) => {
          const middle = (q: string) => {
            const r = el.querySelector(q)?.getBoundingClientRect() ?? new DOMRect();
            return r.top + r.height / 2;
          };
          const box = el.getBoundingClientRect();
          return Math.abs(middle(".apx-blob, .apx-avatar") - (box.top + box.height / 2));
        });
        expect(off, "a recent chat's face is on the line of its title").toBeLessThanOrEqual(1);
      }
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await env.core.close();
      await env.cleanup();
    }
  });
