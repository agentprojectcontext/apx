import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { chatPane } from "../split-chats.test-support.ts";
import { expect, test } from "./kit.ts";

const projectName = "Northwind content operations and planning for international product launches";
const title = "Prepare the international launch calendar";

for (const language of ["es", "en"] as const) {
  test(`split chat header keeps its identity and tools at the pane width (${language})`, async ({ page }, info) => {
    const h = await hatsProject({ port: 0 });
    try {
      await h.apply();
      await h.call("setup.finish", {});
      await h.call("projects.update", { project: h.project, name: projectName });
      const chat = await h.call("threads.create", {
        kind: "code",
        agent_id: h.lead,
        project_id: h.project,
        title,
        write: "auto",
      });
      const other = await h.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Planning notes" });
      const es = language === "es";
      await page.addInitScript((lang) => {
        localStorage.setItem("apx.prefs", JSON.stringify({ language: lang, panelMode: "advanced" }));
        localStorage.setItem("apx.mode", lang === "es" ? "dark" : "light");
      }, language);
      await page.setViewportSize({ width: 1920, height: 900 });
      await page.goto(`${h.env.core.url}/#thread=${chat.id}`);
      const pane = chatPane(page, chat.id);
      const header = pane.locator(".chat__header");
      const headerTitle = header.locator(".chat__name");
      const paneTitle = pane.locator(".chatpane__name");
      const badge = header.locator(".projbadge");
      const avatar = header.getByRole("button", { name: es ? "Ver a Rosa" : "View Rosa", exact: true });
      const more = header.getByRole("button", { name: es ? "Más" : "More", exact: true });
      const agentName = header.locator(".chat__crumb .chat__agentbtn");
      const hat = header.getByRole("button", { name: /^(Sombrero de este chat|Hat of this chat):/ });
      await expect(headerTitle).toHaveText(title);
      await expect(hat).toBeVisible();
      await page.locator(`[data-chat-drag="${other.id}"] .apx-convrow`).click({ button: "right" });
      await page.getByRole("menuitem", { name: es ? "Abrir en vista dividida" : "Open in split view" }).click();
      await expect(paneTitle).toHaveText(title);
      await expect(headerTitle).toHaveCount(0);
      await expect(agentName).toContainText("Rosa");
      await expect(
        page.locator(".chatpanes").getByRole("separator", { name: /Cambiar el tamaño|Resize the windows/ }),
      ).toBeVisible();

      // Only the pane gets narrower, not the desktop viewport: the identity must follow the divider.
      const divider = page.locator(".chatpanes__divider").getByRole("separator");
      const grip = await divider.boundingBox();
      if (!grip) throw new Error("The split view has no resize handle");
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x - 600, grip.y + grip.height / 2, { steps: 8 });
      await page.mouse.up();
      await expect(agentName).toBeHidden();
      await expect(avatar).toBeVisible();
      await expect(badge).toHaveText(projectName);
      await badge.hover();
      await expect(page.locator(".apx-tooltip[data-open]")).toHaveText(projectName);
      await page.mouse.move(8, 60);
      await expect(badge).toHaveCSS("text-overflow", "ellipsis");
      expect(await badge.evaluate((el) => el.clientWidth < el.scrollWidth && el.clientWidth > 65)).toBe(true);
      await expect(header.locator(".chat__cwd")).toBeVisible();
      await expect(hat).toHaveCount(0);
      await expect(more).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`split-header-desktop-${language}.png`) });

      await more.click();
      await page
        .getByRole("menuitem", { name: es ? "Sombrero de este chat: Sin sombrero" : "Hat of this chat: No hat" })
        .hover();
      await page.getByRole("menuitem", { name: "Checks the copy", exact: true }).click();
      await expect.poll(async () => (await h.call("threads.get", { thread: chat.id })).thread.hat).toBe(h.reviewer);

      await paneTitle.hover();
      await pane.getByRole("button", { name: es ? "Expandir vista dividida" : "Expand split view" }).click();
      await expect(agentName).toBeVisible();
      await expect(headerTitle).toHaveCount(0);
      await expect(badge).toBeVisible();
      expect(await badge.evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(true);
      await page.mouse.move(8, 60);
      await page.screenshot({ path: info.outputPath(`split-header-expanded-${language}.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      const restore = pane.getByRole("button", { name: es ? "Mostrar 1 vista oculta" : "Show 1 hidden view" });
      await expect(restore).toBeInViewport();
      await expect(more).toBeInViewport();
      await expect(avatar).toBeVisible();
      const browserPanel = header.getByRole("button", { name: es ? "Abrir panel lateral" : "Open side panel" });
      await expect(browserPanel).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`split-header-phone-${language}.png`) });
      await restore.click();
      await expect(headerTitle).toHaveText(title);
      await page.setViewportSize({ width: 1920, height: 900 });
      await chatPane(page, other.id)
        .getByRole("button", { name: /(?:Close window|Cerrar ventana): Planning notes/ })
        .click();
      await expect(headerTitle).toHaveText(title);
      await expect(hat).toHaveAccessibleName(/Checks the copy/);
    } finally {
      try {
        if (!page.isClosed()) await page.close();
      } finally {
        await h.close();
      }
    }
  });
}
