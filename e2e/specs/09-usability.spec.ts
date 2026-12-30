// Usability guards over the main screens: every control has a name a screen reader can say, and on a phone-sized
// window nothing scrolls sideways.
import { ACCOUNT_NAME, expect, menuRow, open, test } from "./kit.ts";

/** Each screen by the clicks that lead to it; "row" is one of the sidebar's menu. */
const SCREENS: Array<[string, Array<["row", string] | [role: "button" | "tab", name: string | RegExp]>]> = [
  ["inbox", []],
  ["tasks", [["row", "Tareas"]]],
  [
    "project",
    [
      ["row", "Proyectos"],
      ["button", /^Northwind/],
    ],
  ],
  [
    "team",
    [
      ["row", "Proyectos"],
      ["button", /^Northwind/],
      ["tab", /^Agentes/],
    ],
  ],
  [
    "files",
    [
      ["row", "Proyectos"],
      ["button", /^acme$/i],
      ["tab", /^Archivos/],
    ],
  ],
  ["resources", [["row", "Recursos"]]],
  [
    "telegram",
    [
      ["row", "Canales"],
      ["button", ACCOUNT_NAME.telegram],
    ],
  ],
  [
    "engine",
    [
      ["row", "Sesiones externas"],
      ["button", /^Claude Code/],
    ],
  ],
];

for (const [name, clicks] of SCREENS)
  test(`${name}: every control has an accessible name`, async ({ page }) => {
    await open(page);
    for (const [role, label] of clicks)
      if (role === "row") await (await menuRow(page, label)).click();
      else
        await page
          .getByRole(role, { name: label, exact: typeof label === "string" })
          .first()
          .click();
    await page.waitForTimeout(300);
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll("button,[role=button],[role=tab],[role=radio],input,textarea,select")]
        .filter((el) => {
          const e = el as HTMLElement;
          if (!e.offsetParent || (e as HTMLInputElement).type === "hidden") return false;
          const labelled =
            e.getAttribute("aria-label") ||
            e.getAttribute("aria-labelledby") ||
            e.getAttribute("title") ||
            (e.id && document.querySelector(`label[for="${e.id}"]`)) ||
            e.closest("label") ||
            (e.tagName === "BUTTON" || e.getAttribute("role") ? (e.innerText ?? "").trim() : "") ||
            [...e.querySelectorAll("img[alt]")].some((i) => i.getAttribute("alt"));
          return !labelled;
        })
        .map((e) => e.outerHTML.slice(0, 120)),
    );
    expect(unnamed).toEqual([]);
  });

test("on a phone-sized window nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  for (const label of ["Tareas", "Recursos"]) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
    const nav = page.getByRole("button", { name: label, exact: true }).first();
    if (await nav.isVisible()) await nav.click();
  }
});

test("on a phone the chat header's subtitle stops before its tools", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "#thread=home");
  const header = page.locator(".chat__header");
  const subtitle = header.locator(".chat__crumb .chat__agentbtn");
  await expect(subtitle).toBeVisible();
  // Calls are the super-agent's alone, at the top: none in a chat.
  await expect(header.getByRole("button", { name: /^Llamar a / })).toHaveCount(0);
  // A short display name can fit. Exercise both the real subtitle and an overflowing one.
  await expect(subtitle).not.toBeEmpty();
  const { subtitleRight, toolsLeft, isTruncated } = await subtitle.evaluate((label) => {
    label.prepend("Northwind international customer support and operations ");
    const tools = label.closest(".chat__header")?.querySelector(".chat__tools");
    if (!tools) throw new Error("The chat header must have tools");
    return {
      subtitleRight: label.getBoundingClientRect().right,
      toolsLeft: tools.getBoundingClientRect().left,
      isTruncated: label.scrollWidth > label.clientWidth,
    };
  });
  expect(subtitleRight).toBeLessThanOrEqual(toolsLeft);
  expect(isTruncated).toBe(true);
  await expect(subtitle).toHaveCSS("text-overflow", "ellipsis");
});
