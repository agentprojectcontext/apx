import { execFileSync } from "node:child_process";
import net, { type AddressInfo } from "node:net";
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import type { Message, Task, Thread } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test } from "./kit.ts";

test("a task's chat keeps the task's status live, and archived it remains readable", async ({ page }) => {
  const health = await rpc<{ code_sha: string }>("system.health", {});
  expect(health.code_sha).toBe(execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim());
  await rpc("setup.finish", {});
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Task actions project" });
  const agent = await rpc<{ id: string }>("agents.create", {
    project_id: project.id,
    slug: "builder",
    name: "Builder",
  });
  const task = await rpc<Task>("tasks.create", {
    title: "Check task actions",
    description: "Check the task actions and preserve this conversation.",
    status: "doing",
    project: project.id,
    assignee: agent.id,
  });
  const unrelated = await rpc<Thread>("threads.create", {
    kind: "agent",
    project_id: project.id,
    agent_id: agent.id,
    title: "Unrelated chat",
  });
  await expect
    .poll(async () => (await rpc<{ sessions: Thread[] }>("tasks.get", { task: task.id })).sessions.length)
    .toBe(1);
  const session = (await rpc<{ sessions: Thread[] }>("tasks.get", { task: task.id })).sessions[0]?.id ?? "";
  await open(page, `#thread=${session}`);
  const header = page.locator(".chat__header");
  const status = header.locator(".chat__taskbtn");
  await expect(status).toHaveText("En curso");
  await rpc("tasks.update", { task: task.id, awaits_owner: true });
  await expect(status).toHaveText("Te espera");
  await expect(status.locator(".routinerow__state")).toHaveClass(/is-waiting/);
  await rpc("tasks.update", { task: task.id, status: "review", awaits_owner: false });
  await expect(status).not.toHaveText("Te espera");
  await rpc("tasks.close", { task: task.id, state: "done" });
  await expect(status).toHaveText("Listo");
  await expect(status.locator(".routinerow__state")).toHaveClass(/is-done/);
  await rpc("tasks.close", { task: task.id, state: "open" });
  await expect(status).not.toHaveText("Listo");
  // Reopened, its agent may take it up again: archived once it is quiet.
  await expect
    .poll(async () => (await rpc<{ thread: Thread }>("threads.get", { thread: session })).thread.state)
    .not.toMatch(/submitted|queued|working/);
  await rpc("threads.update", { thread: session, archived: true });
  const detail = await rpc<{ task: Task; sessions: Thread[] }>("tasks.get", { task: task.id });
  expect(detail.task.state).toBe("open");
  expect(detail.sessions.every((s) => s.archived)).toBe(true);
  expect((await rpc<{ thread: Thread }>("threads.get", { thread: unrelated.id })).thread.archived).toBeFalsy();
  const before = await rpc<{ runs: unknown[] }>("runs.list", { agent: agent.id });
  await status.click();
  const panel = page.getByRole("complementary", { name: task.title });
  await panel.getByRole("button", { name: "Más", exact: true }).click();
  await page.getByRole("menuitem", { name: "Ver el trabajo", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "El trabajo", exact: true })).toBeVisible();
  await page.evaluate((id) => {
    location.hash = `thread=${id}`;
  }, detail.sessions[0]?.id);
  await expect(header).toContainText("Builder");
  await expect(page.locator(".chat__scroll").first()).toBeVisible();
  expect((await rpc<{ thread: Thread }>("threads.get", { thread: detail.sessions[0]?.id })).thread.archived).toBe(true);
  expect(await rpc("runs.list", { agent: agent.id })).toEqual(before);
  await open(page);
  await rpc("threads.update", { thread: detail.sessions[0]?.id, archived: false });
  await expect
    .poll(async () =>
      (await rpc<{ sessions: Thread[] }>("tasks.get", { task: task.id })).sessions.every((s) => !s.archived),
    )
    .toBe(true);
  expect(await rpc("runs.list", { agent: agent.id })).toEqual(before);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `#project=${project.id}&tab=chats&thread=${detail.sessions[0]?.id}`);
  await expect(status.locator(".routinerow__state")).toBeVisible();
  const bounds = await status.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds && bounds.x + bounds.width).toBeLessThanOrEqual(390);
  // Back on the list, the task's chat is not among the project's, archived ones included.
  await header.getByRole("button", { name: "Volver a los chats" }).click();
  await expect(page.locator(".inbox__list")).toContainText("Unrelated chat");
  await expect(page.locator(".inbox__list")).not.toContainText(task.title);
  await expect(page.locator(".inboxsec__toggle")).toHaveCount(0);
});

test("the initial task instruction shows a formatted description without adding messages or resuming work", async ({
  page,
}) => {
  await rpc("setup.finish", {});
  const description = "First line\nSecond line\n\nAnother paragraph\n\n- First item\n- Second item";
  const task = await rpc<Task>("tasks.create", {
    title: "Readable task description",
    description,
    assignee: "superagent",
  });
  let session = "";
  await expect
    .poll(async () => {
      const detail = await rpc<{ sessions: Thread[] }>("tasks.get", { task: task.id });
      session = detail.sessions[0]?.id ?? "";
      return session;
    })
    .not.toBe("");
  await expect
    .poll(async () => (await rpc<{ thread: Thread }>("threads.get", { thread: session })).thread.state)
    .toBe("idle");
  const initial = await rpc<{ messages: Message[] }>("threads.get", { thread: session });
  // Reproduce the existing generic kickoff through the public message editor, without altering task execution code.
  await rpc("threads.rewind", { thread: session, message: initial.messages[0]?.id, text: "Work on this task." });
  await expect
    .poll(async () => (await rpc<{ thread: Thread }>("threads.get", { thread: session })).thread.state)
    .toBe("idle");
  await rpc("threads.read", { thread: session });
  const before = await rpc("threads.get", { thread: session });
  const runs = await rpc("runs.list", { agent: "superagent" });
  await open(page, `#thread=${session}`);
  const block = page.getByRole("region", { name: "Resumen de trabajo", exact: true });
  await expect(block).toHaveCount(1);
  await expect(block.locator("p").first()).toHaveText("First line\nSecond line", { useInnerText: true });
  await expect(block.locator("p").first().locator("br")).toHaveCount(1);
  await expect(block.locator("p").first()).toHaveCSS("white-space", "pre-wrap");
  await expect(block.locator("p")).toHaveCount(2);
  await expect(block.locator("li")).toHaveText(["First item", "Second item"]);
  await page.reload();
  await expect(block).toHaveCount(1);
  expect(await rpc("threads.get", { thread: session })).toEqual(before);
  expect(await rpc("runs.list", { agent: "superagent" })).toEqual(runs);
  await rpc("tasks.update", { task: task.id, description: "" });
  await expect(block).toHaveCount(0);
  expect(await rpc("runs.list", { agent: "superagent" })).toEqual(runs);
});

test("an agent-created task shows its real generic kickoff with the formatted description", async ({ page }) => {
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const description = "First line\nSecond line\n\nAnother paragraph\n\n- First item\n- Second item";
  const env = await startCore({
    port,
    llm: scriptedLlm((_req, { said, afterTool }) => {
      if (said.includes("Work on this task.") || said.includes("still in progress")) return say("Task received.");
      if (afterTool) return say("Work transferred.");
      return callTool("create", "task_create", {
        title: "Real task kickoff",
        goal: "The kickoff shows the formatted description",
        description,
        assignee: "superagent",
      });
    }),
  });
  try {
    await env.client.call("setup.finish", {});
    const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: source.id, text: "Create a task and work on it." });
    let taskId = "";
    await expect
      .poll(async () => {
        const tasks = await env.client.call("tasks.list", {});
        taskId = tasks.tasks.find((t) => t.title === "Real task kickoff")?.id ?? "";
        return taskId;
      })
      .not.toBe("");
    let session = "";
    await expect
      .poll(async () => {
        const detail = await env.client.call("tasks.get", { task: taskId });
        session = detail.sessions[0]?.id ?? "";
        return session && (await env.client.call("threads.get", { thread: session })).thread.state;
      })
      .toBe("idle");
    const initial = await env.client.call("threads.get", { thread: session });
    expect(initial.messages[0]?.parts).toEqual([{ type: "text", text: "Work on this task." }]);
    const runs = await env.client.call("runs.list", { agent: "superagent" });
    await page.goto(`${env.core.url}/#thread=${session}`);
    const block = page.getByRole("region", { name: "Resumen de trabajo", exact: true });
    await expect(block).toHaveCount(1);
    await expect(block.locator("p").first()).toHaveText("First line\nSecond line", { useInnerText: true });
    await expect(block.locator("li")).toHaveText(["First item", "Second item"]);
    await page.reload();
    await expect(block).toHaveCount(1);
    expect((await env.client.call("threads.get", { thread: session })).messages).toEqual(initial.messages);
    expect(await env.client.call("runs.list", { agent: "superagent" })).toEqual(runs);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
