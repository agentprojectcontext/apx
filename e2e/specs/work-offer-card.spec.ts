// From Home, work apart nobody asked for is asked on a card: "Start this in its own session?" or "Start this as a
// task in <project>?", answered with New session / New task or Do it here (DECISIONS.md#d-322).
import fs from "node:fs";
import path from "node:path";
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { expect, openSettings, test } from "./kit.ts";
import { expectAlignedProposal } from "./proposal-alignment.ts";

/** What the super-agent reaches for on each thing the owner says in Home. */
const reaches: Record<string, [string, Record<string, unknown>]> = {
  "mirá lo del viaje": [
    "start_session",
    { owner: true, title: "Trip plan", task: "Plan the trip\nFlights and hotel." },
  ],
  "mirá lo de la boda": ["start_session", { owner: true, title: "Wedding plan", task: "Plan the wedding" }],
};

for (const width of [1280, 390]) {
  test(`a card in Home asks before starting work apart, at ${width}px`, async ({ page }, info) => {
    const folder = tempDir("apx-work-offer-");
    fs.mkdirSync(path.join(folder.path, ".apx", "agents"), { recursive: true });
    fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
    fs.writeFileSync(path.join(folder.path, ".apx", "project.json"), JSON.stringify({ name: "Northwind CRM" }));
    fs.writeFileSync(
      path.join(folder.path, ".apx", "agents", "bruno.md"),
      "---\nname: Bruno\nrole: CRM developer\n---\n\nYou work on the CRM.\n",
    );
    let project = "";
    const env = await startCore({
      port: 0,
      llm: scriptedLlm((_req, { said, system, afterTool }) => {
        if (system.startsWith("You are Bruno")) return say("On it.");
        if (afterTool) return say("Te dejé la tarjeta.");
        const first = said.split("\n")[0]?.trim() ?? "";
        if (first === "anotá lo de los filtros")
          return callTool("c", "task_create", {
            title: "Check the CRM filters",
            description: "They miss closed deals.",
            goal: "Closed deals show",
            project,
            // A date to track keeps it a task; a project's other work is a session there (DECISIONS.md#d-322).
            due_at: "2026-12-21",
          });
        if (first === "revisá los reportes del CRM")
          return callTool("c", "task_create", {
            title: "Fix the CRM reports",
            description: "Totals are off.",
            project,
          });
        const reach = reaches[first];
        return reach ? callTool("c", ...reach) : say("Listo.");
      }),
    });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("panel.set_mode", { mode: "advanced" });
      project = (await env.client.call("projects.register", { path: folder.path })).project.id;
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/#thread=home`);
      const input = page.getByRole("textbox", { name: /^Escribile a/ });
      const ask = async (text: string) => {
        await input.fill(text);
        await input.press("Enter");
      };
      const cards = page.locator(".workoffer");

      // A session: the question, the title that opens the brief, Options, and the two answers.
      await ask("mirá lo del viaje");
      const trip = cards.filter({ hasText: "Trip plan" });
      await expect(trip.getByText("Sesión propuesta")).toBeVisible();
      await expect(trip.getByText("Opciones", { exact: true })).toHaveCount(0);
      await expect(trip.locator(".taskoffer__panel")).toHaveCount(0);
      await trip.screenshot({ path: info.outputPath(`session-${width}.png`) });
      await expect(trip.getByRole("button", { name: "Hacelo acá" })).toBeVisible();
      expect(
        await trip
          .locator(".workoffer__body")
          .evaluate((el) => [...el.children].slice(0, 3).map((c) => c.classList[0] ?? "")),
      ).toEqual(["workoffer__title", "workoffer__options", expect.any(String)]);
      await trip.getByRole("button", { name: "Ver todo" }).click();
      await expect(trip.getByText("Flights and hotel.")).toBeVisible();
      await expect(trip.locator(".taskoffer__panel")).toHaveCount(0);
      await trip.getByRole("button", { name: "Ver menos" }).click();
      const summary = trip.getByRole("button", { name: /Default.*Roby/ });
      await expect(summary).toHaveAttribute("aria-expanded", "false");
      await expect(trip.getByText(/Cambiar opciones|Primero:|Esto salió de algo/)).toHaveCount(0);
      await summary.hover();
      await expect(page.locator(".apx-tooltip[data-open]")).toHaveText("Hacé clic para cambiar las opciones");
      await summary.press("Enter");
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await summary.press("Space");
      await expect(trip.locator(".taskoffer__panel")).toHaveCount(0);
      await summary.click();
      await expect(trip.getByRole("combobox", { name: "Proyecto", exact: true })).toBeVisible();
      await expect(trip.locator("dt")).toHaveText([
        "Agente",
        "Proyecto",
        "Sombrero",
        "Modelo",
        "Modo",
        "Cuándo",
        "Vence",
      ]);
      await trip.screenshot({ path: info.outputPath(`session-panel-${width}.png`) });
      await expectAlignedProposal(trip);
      await trip.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`t7-offered-session-${width}.png`) });
      const startRequest = page.waitForRequest("**/rpc/offers.answer");
      await trip.getByRole("button", { name: "Nueva sesión" }).click();
      expect((await startRequest).postDataJSON()).toEqual({
        thread: "home",
        message: expect.any(String),
        offer: expect.any(String),
        choice: "start",
      });
      const openSession = trip.getByRole("button", { name: "Abrir sesión" });
      await expect(openSession).toBeVisible();
      await expect(trip.getByText("Se inició en su propia sesión")).toBeVisible();
      const started = env.core.store.threads.list({ include_subthreads: true }).filter((t) => t.title === "Trip plan");
      expect(started).toHaveLength(1);
      await page.screenshot({ path: info.outputPath(`t7-started-${width}.png`) });

      // A project's work: its own session in that project.
      await ask("revisá los reportes del CRM");
      const reports = cards.filter({ hasText: "Fix the CRM reports" });
      await expect(reports.getByText("Sesión propuesta")).toBeVisible();
      await reports.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`t7-offered-project-session-${width}.png`) });

      // Do it here, with Don't ask again: the owner's words go to the chat and the choice is kept.
      await ask("mirá lo de la boda");
      const wedding = cards.filter({ hasText: "Wedding plan" });
      await wedding.getByRole("button", { name: "Preguntar siempre" }).click();
      await page.getByRole("menuitem", { name: "No volver a preguntar" }).click();
      await expect(wedding.getByRole("button", { name: "No volver a preguntar" })).toContainText(
        "No volver a preguntar",
      );
      await wedding.getByRole("button", { name: "Hacelo acá" }).click();
      await expect(wedding.getByText("Se hace en este chat")).toBeVisible();
      await expect(page.getByText("Hacelo acá: «Wedding plan».")).toBeVisible();
      await expect.poll(async () => (await env.client.call("offers.prefs", {})).session).toBe("here");

      // A task nobody is on yet: New task asks who does it first.
      await ask("anotá lo de los filtros");
      const filters = cards.filter({ hasText: "Check the CRM filters" });
      await expect(filters.getByText("Tarea propuesta")).toBeVisible();
      await filters.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`t7-offered-task-${width}.png`) });
      await expect(filters.getByText("Sin agente")).toBeVisible();
      await expect(filters.locator(".taskoffer__panel")).toHaveCount(0);
      await filters.locator(".taskoffer__summary").click();
      await filters.getByRole("combobox", { name: "Agente", exact: true }).click();
      await page.getByRole("option", { name: /^Bruno\b/ }).click();
      await expect(filters.locator(".taskoffer__summary")).toContainText("Bruno");
      await expect(filters.getByRole("combobox", { name: "Proyecto", exact: true })).toHaveCount(0);
      await filters.getByRole("button", { name: "Crear tarea" }).click();
      await expect(filters.getByRole("button", { name: "Abrir tarea" })).toBeVisible();
      const task = (await env.client.call("tasks.list", {})).tasks.find((t) => t.title === "Check the CRM filters");
      expect(task?.proposed).toBeFalsy();
      expect(task?.assignee).toBe(bruno(env));

      // Settings show the kept choice per kind, and undo it.
      await openSettings(page);
      const settings = page.getByRole("dialog", { name: "Configuración", exact: true });
      await settings.getByRole("button", { name: "Agentes", exact: true }).click();
      const sessions = settings.getByRole("radiogroup", { name: "Sesiones" });
      await expect(sessions.getByRole("radio", { name: "En el chat" })).toBeChecked();
      await expect(
        settings.getByRole("radiogroup", { name: "Tareas" }).getByRole("radio", { name: "Preguntar" }),
      ).toBeChecked();
      await settings.getByText("Trabajo aparte desde Home").scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`t7-settings-${width}.png`) });
      await sessions.getByRole("radio", { name: "Preguntar" }).click();
      await expect.poll(async () => (await env.client.call("offers.prefs", {})).session).toBe("ask");
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
      await folder.remove();
    }
  });
}

const bruno = (env: Awaited<ReturnType<typeof startCore>>) =>
  env.core.store.agents.list().find((a) => a.name === "Bruno")?.id;
