import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`choose the project hat before opening a session or task at ${width}px`, async ({ page }, info) => {
    const h = await hatsProject({ port: 0 });
    try {
      await h.call("setup.finish", {});
      await h.call("panel.set_mode", { mode: "advanced" });
      await h.apply();
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      for (const kind of ["session", "task"]) {
        const title = kind === "session" ? "Revisar la portada" : "Revisar el formulario";
        const thread = kind === "session" ? "home" : await h.chat();
        h.llm.next =
          kind === "session"
            ? {
                name: "start_session",
                args: {
                  title,
                  agent: "writer",
                  project: h.project,
                  owner: true,
                  task: "Revisar los textos de la portada.",
                },
              }
            : {
                name: "task_create",
                args: {
                  title,
                  assignee: "writer",
                  project: h.project,
                  description: "Revisar los textos del formulario.",
                  propose: true,
                  proposal_intent: "work",
                },
              };
        await h.send(thread, title);
        await page.goto(`${h.env.core.url}/#thread=${thread}`);
        const card = page.locator(".workoffer").filter({ hasText: title });
        const summary = card.locator(".taskoffer__summary");
        await expect(summary).toContainText("Rosa");
        await expect(card.getByText(/Primero:|Cambiar opciones|Esto salió de algo/)).toHaveCount(0);
        await card.screenshot({ path: info.outputPath(`${kind}-closed-${width}.png`) });
        const heading = card.locator(".workoffer__kind");
        await expect(heading).toHaveText(kind === "session" ? "Sesión propuesta" : "Tarea propuesta");
        await expect(heading.locator('svg[aria-hidden="true"]')).toBeVisible();
        await card.locator(".taskoffer__agent").click();
        await expect(card.locator("dt")).toHaveText([
          "Agente",
          "Proyecto",
          "Sombrero",
          "Modelo",
          "Modo",
          "Cuándo",
          "Vence",
        ]);
        if (kind === "session") {
          const due = card.getByRole("button", { name: /^Vence/ });
          await due.click();
          await page.getByRole("button", { name: "Mañana", exact: true }).click();
          await expect(heading).toHaveText("Tarea propuesta");
          await expect(card.getByRole("button", { name: "Crear tarea" })).toBeVisible();
          await card.getByRole("button", { name: "Quitar fecha" }).click();
          await expect(heading).toHaveText("Sesión propuesta");
        }
        const picker = card.getByRole("combobox", { name: "Sombrero", exact: true });
        await expect(picker).toContainText(/Writer|Writes/);
        await picker.click();
        await page.getByRole("option", { name: "Sin sombrero" }).click();
        await expect(picker).toContainText("Sin sombrero");
        await picker.click();
        await page.getByRole("option", { name: /Reviewer|Checks/ }).click();
        await expect(picker).toContainText(/Reviewer|Checks/);
        await expect(summary).not.toContainText(/Reviewer|Checks/);
        expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await card.screenshot({ path: info.outputPath(`${kind}-open-${width}.png`) });
        const response = page.waitForResponse("**/rpc/offers.answer");
        await card
          .getByRole("button", { name: kind === "session" ? "Nueva sesión" : "Crear tarea", exact: true })
          .click();
        const reply = await response;
        expect(reply.request().postDataJSON().hat).toBe(h.reviewer);
        await expect(summary).toHaveCount(0);
        await expect
          .poll(() =>
            h.store.threads.list({}).some((t) => t.title === title && h.store.threads.context(t.id).hat === h.reviewer),
          )
          .toBe(true);
        expect(h.store.threads.context(thread).hat).toBeUndefined();
      }
      const projectChat = await h.chat();
      for (const title of ["Un saludo", "Dos nombres"]) {
        h.llm.next = {
          name: "start_session",
          args: { propose: true, agent: "writer", title, task: `Solo texto: ${title}` },
        };
        await h.send(projectChat, title);
      }
      await page.goto(`${h.env.core.url}/#thread=${projectChat}`);
      const proposals = page.locator(".workoffer");
      await expect(proposals.locator(".workoffer__kind")).toHaveText(["Sesión propuesta", "Sesión propuesta"]);
      await expect(proposals.getByRole("button", { name: "Nueva sesión", exact: true })).toHaveCount(2);
      await page.screenshot({ path: info.outputPath(`project-sessions-${width}.png`) });
      h.llm.next = {
        name: "start_session",
        args: {
          title: "Discard this proposal",
          agent: "writer",
          project: h.project,
          owner: true,
          task: "Check one paragraph.",
        },
      };
      await h.send("home", "Review another paragraph");
      await page.goto(`${h.env.core.url}/#thread=home`);
      const discard = page.locator(".workoffer").filter({ hasText: "Discard this proposal" });
      await discard.getByRole("button", { name: "Descartar", exact: true }).click();
      await discard.getByRole("button", { name: "Sí, descartar" }).click();
      await expect(discard).toContainText("Descartada");
      await page.reload();
      await expect(discard).toContainText("Descartada");
      await expect(discard.getByRole("button")).toHaveCount(0);
      await discard.screenshot({ path: info.outputPath(`closed-${width}.png`) });
    } finally {
      await h.close();
    }
  });
}
