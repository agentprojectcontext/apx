import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("edit while speaking, paste, drop and pick files; one send waits for the last upload", async ({ page }, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Received")) });
  const revise = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const upload = Promise.withResolvers<void>();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await env.client.call("setup.finish", {});
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      if (!navigator.mediaDevices) return;
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext();
        const tone = ctx.createOscillator();
        const out = ctx.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        await ctx.resume();
        return out.stream;
      };
    });
    let listens = 0;
    await page.route("**/rpc/media.listen", async (r) => {
      const first = ++listens === 1;
      if (!first) await revise.promise;
      const text = first ? "Traé la tasa mañana" : "Traé la taza mañana con café";
      await r.fulfill({ json: { ok: true, result: { live: true, text } } });
    });
    await page.route("**/rpc/media.transcribe", async (r) => {
      await finish.promise;
      await r.fulfill({
        json: { ok: true, result: { text: "Traé la taza mañana con café y leche.", service: "fixture" } },
      });
    });
    await page.route("**/rpc/media.upload", async (r) => {
      if (r.request().postData()?.includes("menu.txt")) await upload.promise;
      await r.continue();
    });
    await page.goto(`${env.core.url}/?lang=es#thread=home`);
    const box = page.locator(".chat__composer");
    const field = box.locator("textarea");
    const sent = () => env.core.store.messages.list("home", 20).filter((m) => m.author.kind === "user");
    const select = (from: number, to: number) =>
      field.evaluate((el: HTMLTextAreaElement, range) => el.setSelectionRange(range.from, range.to), { from, to });
    const selection = () => field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);
    await field.fill("Nota:");
    await box.getByRole("button", { name: "Dictar", exact: true }).click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Nota: Traé la tasa mañana");
    await field.click();
    await select(14, 18);
    await page.keyboard.press("Control+x");
    await page.keyboard.type("jarra");
    await expect(field).toHaveValue("Nota: Traé la jarra mañana");
    await select(0, 4);
    revise.resolve();
    await expect(field).toHaveValue("Nota: Traé la jarra mañana con café");
    expect(await selection()).toEqual([0, 4]);
    await page.evaluate(() => navigator.clipboard.writeText("Pedido"));
    await page.keyboard.press("Control+v");
    await expect(field).toHaveValue("Pedido: Traé la jarra mañana con café");
    expect(await selection()).toEqual([6, 6]);
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No image")))),
      );
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    });
    await page.keyboard.press("Control+v");
    await expect(box.locator(".attchip__thumb")).toBeVisible();
    await field.evaluate((el) => {
      const dataTransfer = new DataTransfer();
      for (const name of ["plano.txt", "quitar.txt"])
        dataTransfer.items.add(new File([name], name, { type: "text/plain" }));
      el.dispatchEvent(new DragEvent("drop", { dataTransfer, cancelable: true, bubbles: true }));
    });
    await expect(box.locator(".attchip")).toHaveCount(3);
    await box.getByRole("button", { name: "Quitar quitar.txt" }).click();
    await box.getByRole("button", { name: "Agregar", exact: true }).click();
    const picker = page.waitForEvent("filechooser");
    await page.getByText("Agregar archivo", { exact: true }).click();
    await (await picker).setFiles({ name: "menu.txt", mimeType: "text/plain", buffer: Buffer.from("café") });
    await expect(box.locator(".attchip")).toHaveCount(3);
    await expect(box.locator(".attchip.is-loading")).toHaveCount(1);
    await expect(field).toBeFocused();
    expect(await selection()).toEqual([6, 6]);
    await expect(box.locator(".composer__mic.is-recording")).toBeVisible();
    await select(16, 21);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await box.screenshot({ path: info.outputPath(`editing-${width}.png`) });
      expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect(sent()).toHaveLength(0);
    const send = box.getByRole("button", { name: "Enviar", exact: true });
    await send.click();
    await expect(send).toBeDisabled();
    await expect(box.locator(".composer__mic.is-transcribing")).toBeVisible();
    await page.keyboard.type("copa");
    finish.resolve();
    const message = "Pedido: Traé la copa mañana con café y leche.";
    await expect(field).toHaveValue(message);
    expect(await selection()).toEqual([20, 20]);
    await expect(send).toBeDisabled();
    expect(sent()).toHaveLength(0);
    upload.resolve();
    await expect(page.locator(".transcript").getByText("Received", { exact: true })).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(box.locator(".attchip")).toHaveCount(0);
    expect(sent()).toHaveLength(1);
    const parts = sent()[0]?.parts ?? [];
    expect(parts).toContainEqual(expect.objectContaining({ type: "text", text: message }));
    expect(parts.filter((p) => p.type === "image")).toHaveLength(1);
    expect(parts.filter((p) => p.type === "file").map((p) => p.name)).toEqual(["plano.txt", "menu.txt"]);
    expect(errors).toEqual([]);
  } finally {
    revise.resolve();
    finish.resolve();
    upload.resolve();
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
