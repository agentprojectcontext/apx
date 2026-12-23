import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeEs } from "@apx/protocol/notices-es";
import type { MessageKey, T } from "../i18n/index.ts";

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: { location: { origin: "http://panel.example.test" }, addEventListener: () => {} },
});
const { worded } = await import("./threadPreview.ts");
if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
else Reflect.deleteProperty(globalThis, "window");

const texts: Record<string, string> = noticeEs;
const es: T = (key, vars) => (texts[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name]));
const loaded = (key: string): key is MessageKey => Object.hasOwn(texts, key);
const loading = (_key: string): _key is MessageKey => false;

test("how a turn ended reads in the language on screen, never as the core's English", () => {
  const limited = {
    preview: "Stopped by the model provider's usage limit, which lifts at 14:30.",
    preview_notice: { code: "run.noModel", vars: { variant: "limit", until: "14:30" } },
  };
  assert.equal(
    worded(limited, es, loaded),
    "Frenado por el límite de uso del proveedor de modelos, que se libera a las 14:30.",
  );
  assert.equal(worded(limited, es, loading), "");
  const cut = { preview: "Interrupted by a restart of APX.", preview_notice: { code: "run.interrupted" } };
  assert.equal(worded(cut, es, loaded), "Se interrumpió por un reinicio de APX.");
});

test("what someone said stays as they said it, and so does an end this panel does not know", () => {
  assert.equal(
    worded({ preview: "Could not finish: the paint ran out" }, es, loaded),
    "Could not finish: the paint ran out",
  );
  assert.equal(worded({ preview: "Paused.", preview_notice: { code: "run.newer" } }, es, loaded), "Paused.");
});
