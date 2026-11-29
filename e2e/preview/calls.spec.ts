import { expect, test } from "@playwright/test";

// The real cards and stores, without a core, microphone or speech service.
const fixture = `<!doctype html><html><body class="apx" data-apx-look="minimal" data-apx-mode="light"><div id="root"></div>
<script type="module">
import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
const { default: React } = await import('/node_modules/.vite/deps/react.js');
const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
const { createRoot } = ReactDOM;
await import('/node_modules/@apx/ui/dist/styles.css');
await import('/src/app.css');
const { calls } = await import('/src/data/calls.ts');
const { data } = await import('/src/data/state.ts');
const { nav, go } = await import('/src/shell/nav.ts');
const { client } = await import('/src/data/client.ts');
const { prefs } = await import('/src/data/prefs.ts');
const { startI18n, addPack } = await import('/src/i18n/index.ts');
prefs.set({language:'en'});
await startI18n();
await addPack('call');
client.call = async (method) => method === 'calls.status' ? {ready:true,running:true,live:'reserved'} : method === 'calls.start' ? {thread_id:'reserved',ticket:'test-ticket'} : {};
data.set({agents:{acme:{id:'acme',name:'Acme',kind:'secretary'}},threads:{}});
go.inboxThread('original');
const root = createRoot(document.getElementById('root'));
const kind = new URL(location.href).searchParams.get('kind');
if(kind === 'local') {
  const { CallCard } = await import('/src/call/CallCard.tsx');
  calls.set({card:{thread:'reserved',agent:'acme',mode:new URL(location.href).searchParams.has('captions')?'quick':undefined},live:'reserved',status:{ready:true,running:true}});
  root.render(React.createElement(CallCard));
} else {
  const { LiveCallBar } = await import('/src/call/LiveCallBar.tsx');
  calls.set({status:{ready:true,running:true,live:'reserved'}});
  root.render(React.createElement(LiveCallBar));
}
window.callFixture = {calls,data,nav,root};
document.body.dataset.ready = 'true';
</script></body></html>`;

for (const kind of ["local", "remote"]) {
  for (const width of [390, 1280]) {
    test(`${kind} call cannot open a reserved chat but can open its saved conversation at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 850 });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/call-fixture?*", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
      await page.goto(`/call-fixture?kind=${kind}`);
      await expect.poll(async () => errors[0] ?? (await page.locator("body").getAttribute("data-ready"))).toBe("true");
      const chat = page.getByRole("button", { name: "Open the call's chat", exact: true });
      if (kind === "remote") await expect(chat).toBeDisabled();
      await page.locator(".callcard__who").click();
      const selected = () => page.evaluate("window.callFixture.nav.get().threadId");
      expect(await selected()).toBe("original");
      await page.evaluate(
        `window.callFixture.data.set({threads:{reserved:{id:'reserved',kind:'call',title:'Voice request',preview:'Check my tasks',agent_ids:['acme'],unread:0,state:'completed',updated_at:'2026-10-19T10:00:00Z'}}})`,
      );
      if (kind === "remote") {
        await expect(chat).toBeEnabled();
        await chat.click();
      }
      await expect.poll(selected).toBe("reserved");
      await page.screenshot({ path: test.info().outputPath(`${kind}-${width}.png`) });
      expect(errors).toEqual([]);
    });
  }
}

for (const width of [390, 1280]) {
  test(`discarded words clear when the live card resumes listening at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.route("**/src/call/callLine.ts*", (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: `export async function openMic(){return {getTracks:()=>[]};}
export async function openLine(mic,place,callbacks){await place();window.callFixture.frame=callbacks.frame;callbacks.frame({type:'ready'});return {hangUp(){},setMuted(){},setSound(){}};}`,
      }),
    );
    await page.route("**/call-fixture?*", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
    await page.goto("/call-fixture?kind=local&captions=1");
    await expect.poll(() => page.evaluate("typeof window.callFixture?.frame")).toBe("function");
    const send = (frame: object) =>
      page.evaluate((event) => {
        (window as unknown as { callFixture: { frame(event: object): void } }).callFixture.frame(event);
      }, frame);
    const caption = page.locator(".callcard__caption");
    await send({ type: "partial", text: "Check my tasks" });
    await expect(caption).toHaveText("Check my tasks");
    await send({ type: "state", state: "transcribing" });
    await expect(caption).toHaveText("Check my tasks");
    await page.screenshot({ path: test.info().outputPath(`transcribing-${width}.png`) });
    await send({ type: "partial", text: "ok" });
    await expect(caption).toHaveText("ok");
    await send({ type: "state", state: "listening" });
    await expect(caption).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath(`listening-${width}.png`) });
    await send({ type: "partial", text: "A new request" });
    await expect(caption).toHaveText("A new request");
    await send({ type: "state", state: "thinking" });
    await expect(caption).toHaveCount(0);
  });
}

test("canceling a reserved remote call leaves the selected chat unchanged", async ({ page }) => {
  await page.route("**/call-fixture?*", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
  await page.goto("/call-fixture?kind=remote");
  await expect(page.locator(".callcard")).toBeVisible();
  await page.evaluate("window.callFixture.calls.set({status:{ready:true,running:false}})");
  await expect(page.locator(".callcard")).toHaveCount(0);
  expect(await page.evaluate("window.callFixture.nav.get().threadId")).toBe("original");
});
