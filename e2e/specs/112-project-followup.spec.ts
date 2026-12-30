import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { expect, test } from "./kit.ts";

const ask = "Genial, ¿podés hablar con las otras sesiones para saber si terminaron?";
const brief = "Are you done with your work?";

for (const width of [1280, 390]) {
  test(`a project follow-up from Home shows its sender at ${width}px and survives reload`, async ({ page }, info) => {
    let target: string;
    const repo = tempDir("apx-home-followup-");
    const env = await startCore({
      port: 0,
      llm: scriptedLlm((_req, { said, afterTool }) => {
        if (said === ask && !afterTool)
          return callTool("follow", "continue_session", { session: target, task: brief, reply: true });
        if (said.includes("<session_reply")) return say("Home has the result.");
        return say(said.includes(brief) ? "I received the team note." : "Ready.");
      }),
    });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("agents.update", { agent: "superagent", name: "Office helper" });
      const project = await env.client.call("projects.register", { path: repo.path, init: true });
      const agent = await env.client.call("agents.create", {
        slug: "project-helper",
        name: "Project helper",
        project_id: project.project.id,
      });
      target = (
        await env.client.call("threads.create", {
          kind: "code",
          agent_id: agent.id,
          project_id: project.project.id,
        })
      ).id;
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${env.core.url}/#thread=${target}`);
      const transcript = page.locator(".transcript");
      await expect(transcript).toBeVisible();
      await env.client.call("threads.send", { thread: "home", text: ask });
      const label = transcript.locator(".transcript__agent-event > summary", { hasText: "Office helper · Desde Home" });
      await expect(label).toHaveCount(1);
      const message = transcript.getByText(brief, { exact: true });
      await expect(message).toBeVisible();
      await label.click();
      await expect(message).not.toBeVisible();
      await label.click();
      await expect(message).toBeVisible();
      await expect(transcript).toContainText("I received the team note.");
      await page.screenshot({ path: info.outputPath(`from-home-${width}.png`) });
      await page.reload();
      await expect(label).toHaveCount(1);
      await page.goto(`${env.core.url}/#thread=home`);
      const returned = transcript.locator(".transcript__agent-event > summary", {
        hasText: `Project helper · Desde ${project.project.name}`,
      });
      await expect(returned).toHaveCount(1);
      await expect(transcript.getByText("I received the team note.", { exact: true })).toBeVisible();
      await expect(transcript).toContainText("Home has the result.");
      await page.screenshot({ path: info.outputPath(`reply-to-home-${width}.png`) });
      await page.reload();
      await expect(returned).toHaveCount(1);
    } finally {
      await env.core.close();
      await env.cleanup();
      await repo.remove();
    }
  });
}
