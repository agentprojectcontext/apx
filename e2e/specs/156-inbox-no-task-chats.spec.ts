// A task's chats (the ones its agents keep, their external sessions, the teammates asked on it) are reached from the
// task or by link: the Inbox and a project's Chats list, count, search and read only the owner's chats.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const LABELS = {
  es: {
    back: "Volver a los chats",
    chats: /^Chats/,
    routines: /^Rutinas/,
    tasks: /^Tareas/,
    toTasks: "Volver a las tareas",
    unread: "1 sin leer",
    search: "Buscar chats",
    empty: "No hay chats todavía",
    noResults: "Sin resultados",
    markAll: "Marcar todo como leído",
  },
  en: {
    back: "Back to the chats",
    chats: /^Chats/,
    routines: /^Routines/,
    tasks: /^Tasks/,
    toTasks: "Back to the tasks",
    unread: "1 unread",
    search: "Search chats",
    empty: "No chats yet",
    noResults: "No results",
    markAll: "Mark all as read",
  },
} as const;

for (const [width, lang] of [
  [1280, "es"],
  [390, "es"],
  [1280, "en"],
  [390, "en"],
] as const) {
  const labels = LABELS[lang];
  test(`a task's chats are in no chat list at ${width}px in ${lang}`, async ({ page }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
    const { threads } = env.core.store;
    try {
      await env.client.call("setup.finish", {});
      const { project } = await env.client.call("projects.create", { name: "Acme stock" });
      const task = await env.client.call("tasks.create", { title: "Inventory", status: "doing", project: project.id });
      const about = { agent_ids: ["superagent"], project_id: project.id };
      const work = threads.create({ ...about, kind: "loose", title: "Inventory work", task_id: task.id });
      const session = threads.create({
        ...about,
        kind: "code",
        engine: "claude",
        title: "Inventory external session",
        parent_id: work.id,
      });
      const asked = threads.create({
        ...about,
        kind: "a2a",
        title: "Inventory question",
        parent_id: task.thread_id,
      });
      const ofTask = [work.id, session.id, asked.id];
      for (const id of ofTask) threads.patch(id, { unread: 1 }, false);
      const unread = () => ofTask.map((id) => threads.get(id)?.unread);

      // Saved on the tab the Inbox no longer has.
      await page.addInitScript(() => {
        // It also runs in sandboxed widget frames, which have no storage.
        try {
          if (sessionStorage.getItem("seeded")) return;
          sessionStorage.setItem("seeded", "1");
          const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
          localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, inboxTab: "tasks" }));
        } catch {}
      });
      await page.setViewportSize({ width, height: 900 });

      // With only a task's chats a project has no chats, and none of them opens by itself.
      if (width > 600) {
        await page.goto(`${env.core.url}/?lang=${lang}#project=${project.id}&tab=chats`);
        await expect(page.locator(".inbox .apx-empty__title")).toHaveText(labels.empty);
        await expect(page.locator(".inbox").getByRole("radio")).toHaveCount(2);
        await expect(page).not.toHaveURL(/thread=/);
        await page.screenshot({ path: info.outputPath(`project-empty-${lang}.png`), fullPage: true });
      }

      const mine = threads.create({ kind: "loose", title: "Inventory by hand", agent_ids: ["superagent"] });
      threads.patch(mine.id, { unread: 1 }, false);
      await page.goto(`${env.core.url}/?lang=${lang}`);
      const toList = page.getByRole("button", { name: labels.back, exact: true }).first();
      if (width < 600) await toList.click();
      const inbox = page.getByRole("region", { name: "Inbox", exact: true });
      const tab = (name: RegExp) => inbox.getByRole("radio", { name });
      // Chats, Routines and Tasks: the task itself is in the last one, its chats in none.
      await expect(inbox.getByRole("radio")).toHaveCount(3);
      await expect(tab(labels.chats)).toBeChecked();
      const rows = inbox.locator(".threadrow", { hasText: "Inventory" });
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Inventory by hand");
      await expect(tab(labels.chats).getByRole("img", { name: labels.unread, exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: info.outputPath(`inbox-${width}-${lang}.png`), fullPage: true });

      // The tab's "Mark all as read" takes the owner's chat and leaves the task's alone.
      await tab(labels.chats).click({ button: "right" });
      await page.getByRole("menuitem", { name: labels.markAll, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: labels.markAll, exact: true });
      await dialog.getByRole("button", { name: labels.markAll, exact: true }).click();
      await expect.poll(() => threads.get(mine.id)?.unread).toBe(0);
      expect(unread()).toEqual([1, 1, 1]);

      // A task's chat opened by link is its task, and the Inbox turns to Tasks; one of theirs turns it to Chats.
      const goTo = (id: string) =>
        page.evaluate((thread) => {
          location.hash = `thread=${thread}`;
        }, id);
      await tab(labels.routines).click();
      await goTo(work.id);
      await expect(page.locator(".taskhead").getByRole("heading", { name: "Inventory", exact: true })).toBeVisible();
      await expect(page.locator(".chat__header")).toHaveCount(0);
      if (width < 600) await page.getByRole("button", { name: labels.toTasks, exact: true }).click();
      await expect(tab(labels.tasks)).toBeChecked();
      await goTo(mine.id);
      await expect(page.locator(".chat__header")).toContainText("Inventory by hand");
      if (width < 600) await toList.click();
      await expect(tab(labels.chats)).toBeChecked();
      await expect(rows).toHaveCount(1);

      await inbox.getByRole("button", { name: labels.search, exact: true }).click();
      await inbox.getByRole("searchbox").fill("Inventory");
      await expect(rows).toHaveCount(1);
      await inbox.getByRole("searchbox").fill("Inventory external");
      await expect(inbox.locator(".apx-empty__title")).toHaveText(labels.noResults);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
