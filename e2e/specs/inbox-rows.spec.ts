// The Inbox gives the room to the words: a face or icon sits on its title's line and what is under it starts at the row's
// edge; a routine's face, with one line under the title, takes both. The sidebar's recent chats have theirs on their line.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const [width, scheme] of [
  [1280, "light"],
  [1280, "dark"],
  [390, "light"],
] as const)
  test(`the Inbox's rows have the face by the title and the words from the edge (${width}px, ${scheme})`, async ({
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
        await env.client.call("tasks.create", {
          title,
          description: "Every aisle, with the count of each shelf and what is missing from the last order.",
          assignee: "superagent",
          project: project.id,
          status: "doing",
        });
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
        body.result.threads = body.result.threads.map((th: { id: string; title: string; preview: string }) =>
          mail.includes(th.id)
            ? {
                ...th,
                channel: { id: "mail", conversation: `c-${th.id}` },
                preview:
                  "March invoice · Hi, here is the invoice for March with the detail of each delivery and its date.",
              }
            : th.id === run
              ? { ...th, kind: "routine", routine_id: "routine_morning" }
              : th.title.startsWith("Budget")
                ? { ...th, preview: "Can you add the shelves for the second floor?", preview_by_owner: true }
                : { ...th, preview: th.preview || "The plan is ready: three deliveries and one count." },
        );
        await route.fulfill({ response, json: body });
      });
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${env.core.url}/?lang=es#view=inbox`);
      const toList = page.getByRole("button", { name: "Volver a los chats", exact: true }).first();
      const inbox = page.getByRole("region", { name: "Inbox", exact: true });
      if (width < 600) await toList.click();
      /** The first row's face, title and what is under them, from the row's own corner. */
      const row = () =>
        inbox
          .locator(".threadrow, .tasklist__row")
          .first()
          .evaluate((el) => {
            const at = (q: string) => el.querySelector(q)?.getBoundingClientRect() ?? new DOMRect();
            const middle = (r: DOMRect) => r.top + r.height / 2;
            const box = el.getBoundingClientRect();
            const face = at(".apx-convrow__avatar, .tasktile");
            const title = at(".apx-convrow__title, .tasklist__name");
            return {
              face: face.width,
              offTitle: Math.abs(middle(face) - middle(title)),
              offRow: Math.abs(middle(face) - middle(box)),
              edge: face.left - box.left,
              under: at(".apx-convrow__bottom, .tasklist__line").left - box.left,
              words: title.left - box.left,
              clear: at(".apx-convrow__bottom, .tasklist__line").top - face.bottom,
            };
          });
      const open = async (name: string) => {
        await inbox.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
        await expect(inbox.locator(".threadrow, .tasklist__row").first()).toBeVisible();
        await page.screenshot({ path: info.outputPath(`${name}-${width}-${scheme}.png`) });
        return row();
      };
      for (const name of ["Chats", "Canales"]) {
        const at = await open(name);
        expect(at.face, name).toBeLessThanOrEqual(18);
        expect(at.clear, `${name}: the face stays off the line under the title`).toBeGreaterThanOrEqual(3);
        expect(at.offTitle, name).toBeLessThanOrEqual(1.5);
        expect(Math.abs(at.under - at.edge), name).toBeLessThanOrEqual(1);
        expect(at.words, name).toBeLessThanOrEqual(38);
      }
      const mailed = inbox.locator(".threadrow--mail").first();
      await expect(mailed.locator(".threadrow__subject")).toHaveText("March invoice");
      await expect(mailed.locator(".apx-convrow__meta")).toContainText("Atiende");
      const routine = await open("Rutinas");
      expect(routine.face).toBeGreaterThanOrEqual(36);
      expect(routine.offRow).toBeLessThanOrEqual(1);
      const task = await open("Tareas");
      expect(Math.abs(task.under - task.edge), "a task's words start under its icon").toBeLessThanOrEqual(1);
      await expect(inbox.locator(".tasklist__state").first()).toContainText("Acme stock");
      const rows = inbox.locator(".tasklist__item");
      const [when, more] = [rows.first().locator(".tasklist__when"), rows.first().locator(".tasklist__more")];
      await expect(when).toBeVisible();
      if (width > 600) {
        // The menu takes the time's place under the pointer, never on top of it, and a clicked row gets its time back.
        await rows.first().hover();
        await expect(more).toHaveCSS("opacity", "1");
        await expect(when).toBeHidden();
        await page.screenshot({ path: info.outputPath(`Tareas-hover-${scheme}.png`) });
        await rows.first().locator(".tasklist__row").click();
        await page.mouse.move(width - 20, 400);
        await expect(when).toBeVisible();
        await expect(more).toHaveCSS("opacity", "0");
      }
      const gap = await inbox
        .locator(".tasklist")
        .first()
        .evaluate((el) => getComputedStyle(el).rowGap);
      expect(gap, "two rows side by side never touch").toBe("4px");

      await open("Chats");
      const says = (title: string) => inbox.locator(".threadrow", { hasText: title }).locator(".threadrow__who");
      await expect(says("Budget for the new shelves")).toHaveText("Vos: Can you add the shelves for the second floor?");
      await expect(says("Weekly plan")).toContainText(": The plan is ready");
      await expect(inbox.getByRole("switch")).toHaveCount(0);

      // Grouped by account, the count starts where the account's name does.
      await page.evaluate(() => {
        const kept = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
        localStorage.setItem("apx.prefs", JSON.stringify({ ...kept, inboxByChannel: true }));
      });
      await page.reload();
      if (width < 600) await toList.click();
      await inbox.getByRole("radio", { name: /^Canales/ }).click();
      const head = inbox.locator(".channelbundle__head").first();
      await expect(head).toBeVisible();
      const starts = await head.evaluate((el) =>
        [".apx-convrow__title", ".inboxbundle__count"].map(
          (q) => el.querySelector(q)?.getBoundingClientRect().left ?? 0,
        ),
      );
      expect(Math.abs((starts[0] ?? 0) - (starts[1] ?? 99))).toBeLessThanOrEqual(1);
      await head.click();
      await page.screenshot({ path: info.outputPath(`Agrupados-${width}-${scheme}.png`) });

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
