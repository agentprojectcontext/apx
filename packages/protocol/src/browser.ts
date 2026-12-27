// Browser commands. Defined once: operators and agent tools call them on the core, the core forwards the same
// method + params to a node that offers the "browser" capability (the desktop app), which executes them.
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { schemaFields } from "./schema-fields.ts";

export const BROWSER_CAP = "browser";

/** shared = one persistent jar every agent reuses · incognito = in-memory, empty each run · agent:<id> = isolated. */
export const BrowserProfile = z.union([
  z.literal("shared"),
  z.literal("incognito"),
  z.string().regex(/^agent:[a-z0-9][a-z0-9-]{0,63}$/),
]);
export type BrowserProfile = z.infer<typeof BrowserProfile>;

export const TabControl = z.discriminatedUnion("kind", [
  z.object(
    schemaFields({
      kind: () => z.literal("agent"),
      by: () => z.string(),
      since: () => z.string(),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("handoff"),
      by: () => z.string(),
      reason: () => z.string(),
      since: () => z.string(),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("user"),
      since: () => z.string(),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("idle"),
    }),
  ),
]);
export type TabControl = z.infer<typeof TabControl>;

export const TabInfo = z.object(
  schemaFields({
    tab: () => z.string(),
    url: () => z.string(),
    title: () => z.string(),
    profile: () => BrowserProfile,
    control: () => TabControl,
    consent_epoch: () => z.string().max(100).optional(),
    /** The tab's browser streams it live and takes the owner's hand (`browser.frame`, `browser.input`). */
    live: () => z.literal(true).optional(),
  }),
);
export type TabInfo = z.infer<typeof TabInfo>;

const Tab = z.string().min(1);
/** A page element from the last snapshot (e12), or the parts of a JavaScript dialog the page waits on. */
export const BROWSER_REF = /^(e\d+|dialog-(ok|cancel|text))$/;
const Ref = z.string().regex(BROWSER_REF);

/** A page's own JavaScript dialog (alert, confirm, prompt, leave-page warning): the page stops until it is answered. */
export const BrowserDialog = z.enum(["alert", "confirm", "prompt", "beforeunload"]);
export type BrowserDialog = z.infer<typeof BrowserDialog>;
const Url = z.string().url().max(4096);
/** Who drives the tab; shown in the pill ("Roby is using this tab"). */
const By = z.string().min(1).max(64).default("operator");
const Fraction = z.number().min(0).max(1);
/** The widest live frame of a server tab; wider panels scale it up. */
export const LIVE_MAX_WIDTH = 1600;
/** How long one `browser.frame` call waits for a new frame (under every client's deadline). */
export const LIVE_WAIT_MS = 5000;
export const LIVE_INPUT_MAX = 50;
/** Ctrl, Alt, Meta and Shift as CDP counts them: 2, 1, 4 and 8. */
const Modifiers = z.number().int().min(0).max(15).default(0);
const MouseButton = z.enum(["none", "left", "middle", "right"]);
/** One step of the owner's hand on a live tab. */
export const LiveInput = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("mouse"),
      action: z.enum(["down", "up", "move"]),
      x: Fraction,
      y: Fraction,
      button: MouseButton.default("left"),
      clicks: z.number().int().min(0).max(3).default(1),
      modifiers: Modifiers,
    })
    .strict(),
  z
    .object({
      type: z.literal("wheel"),
      x: Fraction,
      y: Fraction,
      dx: z.number().min(-5000).max(5000),
      dy: z.number().min(-5000).max(5000),
      modifiers: Modifiers,
    })
    .strict(),
  z
    .object({
      type: z.literal("key"),
      action: z.enum(["down", "up"]),
      key: z.string().min(1).max(32),
      code: z.string().max(32).default(""),
      modifiers: Modifiers,
    })
    .strict(),
  z
    .object({
      type: z.literal("text"),
      text: z.string().min(1).max(2000),
    })
    .strict(),
]);
export type LiveInput = z.infer<typeof LiveInput>;
/** Only a hex color: a value that can never close the declaration it goes into. */
const HexColor = z.string().regex(/^#[0-9a-fA-F]{3,8}$/);

/** The name a stored secret goes by (`secret://NAME`). */
const SecretName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/);

/** The kind of sign-in field a stored secret may go into. */
export const SecretFieldKind = z.enum(["password", "username", "otp"]);
export type SecretFieldKind = z.infer<typeof SecretFieldKind>;

/** `filled`, or `refused` with why; the site it went to (or would have). Never the value. */
export const SignInResult = z.object(
  schemaFields({
    outcome: () => z.enum(["filled", "refused"]),
    origin: () => z.string().max(4096),
    reason: () => z.string().max(500).optional(),
    /** The page copied the value elsewhere: it was cleared, and the page is kept from the agent. */
    leaked: () => z.boolean().optional(),
  }),
);
export type SignInResult = z.infer<typeof SignInResult>;

/** What a part of a page is to the person editing it: a title, a run of text, a button, a link, a picture or a field. */
export const ElementKind = z.enum(["heading", "text", "button", "link", "image", "field"]);
export type ElementKind = z.infer<typeof ElementKind>;

/** The most elements edit mode lists for a page. */
export const EDIT_ELEMENTS_MAX = 200;

/** An element of the page the owner picked in edit mode. Its name and text are untrusted page content. */
export const PickedElement = z.object(
  schemaFields({
    /** The page's own id for the element while its document lives (a backend node id). */
    node: () => z.number().int().positive(),
    tag: () => z.string(),
    role: () => z.string(),
    name: () => z.string(),
    selector: () => z.string(),
    kind: () => ElementKind.optional(),
    /** Its text when it holds just one, so it can be rewritten; null otherwise. */
    text: () => z.string().nullable(),
    /** A password, one-time code or card field: never read nor edited. */
    sensitive: () => z.boolean(),
    /** Where it sits, as fractions of the visible page. */
    box: () =>
      z
        .object(
          schemaFields({
            x: () => z.number(),
            y: () => z.number(),
            width: () => z.number(),
            height: () => z.number(),
          }),
        )
        .nullable(),
    style: () =>
      z.object(
        schemaFields({
          color: () => z.string().optional(),
          background: () => z.string().optional(),
          font_size: () => z.number().optional(),
          padding: () => z.number().optional(),
        }),
      ),
  }),
);
export type PickedElement = z.infer<typeof PickedElement>;

export const ElementEdit = z
  .object(
    schemaFields({
      node: () => z.number().int().positive(),
      text: () => z.string().max(2000).optional(),
      style: () =>
        z
          .object(
            schemaFields({
              color: () => HexColor.optional(),
              background: () => HexColor.optional(),
              font_size: () => z.number().int().min(6).max(200).optional(),
              padding: () => z.number().int().min(0).max(200).optional(),
            }),
          )
          .strict()
          .optional(),
    }),
  )
  .strict();
export type ElementEdit = z.infer<typeof ElementEdit>;

export const browserMethods = {
  "browser.tabs": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        tabs: z.array(TabInfo),
      }),
    effect: false,
  }),
  "browser.open": deferMethod({
    params: () =>
      z
        .object({
          url: Url,
          profile: BrowserProfile.default("shared"),
          by: By,
          /** In the owner's own Chrome, through APX's extension, instead of APX's browser (DECISIONS.md#d-198). */
          chrome: z.boolean().optional(),
        })
        .strict(),
    result: () => TabInfo,
    effect: true,
  }),
  "browser.navigate": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          url: Url,
          by: By,
        })
        .strict(),
    result: () =>
      z.object({
        url: z.string(),
        title: z.string(),
      }),
    effect: true,
  }),
  "browser.history": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          action: z.enum(["back", "forward", "reload"]),
          by: By,
        })
        .strict(),
    result: () =>
      z.object({
        url: z.string(),
        title: z.string(),
      }),
    effect: true,
  }),
  "browser.snapshot": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          max_chars: z.number().int().min(500).max(100000).default(20000),
        })
        .strict(),
    /** `tree` is untrusted web content, already wrapped as such by the node. */
    result: () =>
      z.object({
        url: z.string(),
        title: z.string(),
        tree: z.string(),
        document: z.string().optional(),
        refs: z.number().int(),
        truncated: z.boolean(),
      }),
    effect: false,
  }),
  "browser.click": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          ref: Ref,
          by: By,
        })
        .strict(),
    /** `dialog`: the click opened one, and the page waits for its answer. */
    result: () =>
      z.object({
        ok: z.literal(true),
        url: z.string(),
        dialog: BrowserDialog.optional(),
      }),
    effect: true,
  }),
  "browser.type": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          ref: Ref,
          text: z.string().max(10000),
          submit: z.boolean().default(false),
          by: By,
          /** Type only if the page and the field's frame are served by this computer (DECISIONS.md#d-212). */
          local_only: z.boolean().optional(),
          /** `text` is a local file the core checked the agent may read: a file field gets it attached. */
          upload: z.boolean().optional(),
        })
        .strict(),
    result: () =>
      z.object({
        ok: z.literal(true),
        url: z.string(),
        dialog: BrowserDialog.optional(),
      }),
    effect: true,
  }),
  "browser.approval_context": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          origin: Url,
          document: z.string().min(1).max(500),
        })
        .strict(),
    result: () =>
      z.object({
        epoch: z.string().min(1).max(500),
      }),
    effect: false,
  }),
  "browser.evaluate": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          origin: Url,
          document: z.string().min(1).max(500),
          script: z.string().min(1).max(64000),
          epoch: z.string().min(1).max(500).optional(),
          by: By,
        })
        .strict(),
    result: () =>
      z.object({
        url: z.string(),
        json: z.string().max(16000),
      }),
    effect: true,
    access: "human",
  }),
  "browser.screenshot": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
        })
        .strict(),
    result: () =>
      z.object({
        mime: z.literal("image/jpeg"),
        data: z.string(),
        bytes: z.number().int(),
      }),
    effect: false,
  }),
  /**
   * The live picture of a tab in APX's browser, for the owner watching it: the next frame after `after`, or
   * the same one again once `wait_ms` passes with nothing new (then without `data`). Frames come only while asked for.
   */
  "browser.frame": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          after: z.number().int().min(0).default(0),
          max_width: z.number().int().min(320).max(LIVE_MAX_WIDTH).default(1280),
          wait_ms: z.number().int().min(0).max(LIVE_WAIT_MS).default(LIVE_WAIT_MS),
          /** The page takes this size (CSS pixels) while the owner holds the tab from a small screen. */
          fit: z
            .object({ width: z.number().int().min(280).max(1600), height: z.number().int().min(280).max(2400) })
            .strict()
            .optional(),
        })
        .strict(),
    result: () =>
      z.object({
        seq: z.number().int(),
        mime: z.literal("image/jpeg"),
        data: z.string().optional(),
        /** The page's visible size in CSS pixels, which the frame shows. */
        width: z.number(),
        height: z.number(),
      }),
    effect: false,
    access: "human",
  }),
  /**
   * The owner's own hand on a tab of APX's browser while they hold it (`browser.control` user): pointer, wheel and
   * keys at fractions 0–1 of the visible page, and text as typed. Never logged, never shown to an agent.
   */
  "browser.input": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          events: z.array(LiveInput).min(1).max(LIVE_INPUT_MAX),
        })
        .strict(),
    result: () =>
      z.object({
        ok: z.literal(true),
      }),
    effect: true,
    access: "human",
    replay: false,
  }),
  /** Edit mode: the element under a point of the visible page (fractions 0–1), or null. Owner only. */
  "browser.inspect": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          x: Fraction,
          y: Fraction,
        })
        .strict(),
    result: () =>
      z.object({
        element: PickedElement.nullable(),
      }),
    effect: false,
    access: "human",
  }),
  /**
   * Edit mode: the page's parts the owner can pick, in page order (at most EDIT_ELEMENTS_MAX), each as `browser.inspect`
   * describes it; a part outside the visible page has no box. Owner only.
   */
  "browser.edit_elements": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
        })
        .strict(),
    result: () =>
      z.object({
        elements: z.array(PickedElement).max(EDIT_ELEMENTS_MAX),
      }),
    effect: false,
    access: "human",
  }),
  /**
   * Edit mode: shows exactly these edits in the page, only in the owner's view, until it reloads; elements edited before
   * and not listed go back. An empty list undoes all. Refused while an agent drives the tab.
   */
  "browser.preview_edits": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          edits: z.array(ElementEdit).max(50),
        })
        .strict(),
    result: () =>
      z.object({
        shown: z.number().int(),
      }),
    effect: true,
    access: "human",
  }),
  /** The human's hand from any operator: take the tab, give it back, or finish a handoff. */
  "browser.control": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          mode: z.enum(["user", "idle", "done"]),
        })
        .strict(),
    result: () => TabInfo,
    effect: true,
    access: "human",
  }),
  /** Brings a tab of the owner's Chrome to the front, in its window: the owner opening it from its card in the chat. */
  "browser.show": deferMethod({
    params: () => z.object({ tab: Tab }).strict(),
    result: () => z.object({ ok: z.literal(true) }),
    effect: true,
    access: "human",
  }),
  /** The agent hands the tab to the human (login, 2FA, captcha) and waits until they finish or the deadline passes. */
  "browser.handoff": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          reason: z.string().max(300),
          by: By,
          timeout_s: z.number().int().min(10).max(900).default(300),
        })
        .strict(),
    result: () =>
      z.object({
        resolved: z.boolean(),
        url: z.string(),
        title: z.string(),
      }),
    effect: true,
  }),
  /** Visible text of the page, paginated. Untrusted web content. */
  "browser.text": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          offset: z.number().int().min(0).default(0),
          max_chars: z.number().int().min(200).max(50000).default(8000),
        })
        .strict(),
    result: () =>
      z.object({
        url: z.string(),
        text: z.string(),
        total: z.number().int(),
        truncated: z.boolean(),
      }),
    effect: false,
  }),
  /** Browsers whose sessions can be imported (detected on the desktop). Human-only. */
  "browser.cookie_sources": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        sources: z.array(
          z.object({
            id: z.string(),
            browser: z.string(),
            profile: z.string(),
            family: z.enum(["firefox", "chromium"]),
          }),
        ),
      }),
    effect: false,
    access: "human",
  }),
  /** Domains with cookies in a source, with counts only — never values. */
  "browser.cookie_domains": deferMethod({
    params: () =>
      z
        .object({
          source: z.string(),
          filter: z.string().max(100).default(""),
        })
        .strict(),
    result: () =>
      z.object({
        domains: z.array(
          z.object({
            domain: z.string(),
            count: z.number().int(),
          }),
        ),
      }),
    effect: false,
    access: "human",
  }),
  /** Copies the chosen domains' cookies into an APX profile. Values stay on the desktop. Human-only. */
  "browser.import_cookies": deferMethod({
    params: () =>
      z
        .object({
          source: z.string(),
          domains: z.array(z.string().max(253)).min(1).max(50),
          profile: z
            .union([z.literal("shared"), z.string().regex(/^agent:[a-z0-9][a-z0-9-]{0,63}$/)])
            .default("shared"),
        })
        .strict(),
    result: () =>
      z.object({
        imported: z.number().int(),
        skipped: z.number().int(),
        failed: z.number().int(),
      }),
    effect: true,
    access: "human",
  }),
  /**
   * An APX agent's turn only: puts a stored secret the owner marked for the tab's site into a sign-in field. The core
   * resolves it and the browser checks site, frame and field; the value never comes back. See DECISIONS.md#d-193
   */
  "browser.sign_in": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
          ref: Ref,
          secret: SecretName,
          kind: SecretFieldKind,
          by: By,
        })
        .strict(),
    result: () => SignInResult,
    effect: true,
  }),
  "browser.close": deferMethod({
    params: () =>
      z
        .object({
          tab: Tab,
        })
        .strict(),
    result: () =>
      z.object({
        ok: z.literal(true),
      }),
    effect: true,
  }),
} as const;

export type BrowserMethod = keyof typeof browserMethods;
export const BROWSER_METHODS = Object.keys(browserMethods) as BrowserMethod[];

/**
 * Core → browser only, never a client method: the tabs a running turn holds. A held tab is not closed for being idle;
 * an empty list (the turn ended) lets them go.
 */
export const BROWSER_HOLD = "browser.hold";
export const BrowserHold = z
  .object(
    schemaFields({
      run: () => z.string().min(1).max(128),
      tabs: () => z.array(Tab).max(64),
    }),
  )
  .strict();

/**
 * Core → browser only, never a client method: fill a sign-in field with a value the core resolved from a stored
 * secret. `origins` are the exact ones the owner marked ("*": any https site, or http on loopback).
 */
export const BROWSER_FILL_SECRET = "browser.fill_secret";
export const BrowserFillSecret = z
  .object(
    schemaFields({
      tab: () => Tab,
      ref: () => Ref,
      by: () => z.string().min(1).max(64),
      kind: () => SecretFieldKind,
      origins: () => z.array(z.string().min(1).max(4096)).min(1).max(64),
      value: () => z.string().min(1).max(16_384),
    }),
  )
  .strict();
export type BrowserFillSecret = z.infer<typeof BrowserFillSecret>;

/**
 * The browser's side of browser.hold: which tabs a running turn still holds. `onRelease` hears each tab no turn holds
 * any more, so an agent's tab shows as free once its turn ends.
 */
export function createTabHolds(onRelease?: (tab: string) => void) {
  const runs = new Map<string, Set<string>>();
  const held = (tab: string): boolean => [...runs.values()].some((tabs) => tabs.has(tab));
  return {
    set(raw: unknown): { ok: true } {
      const p = BrowserHold.parse(raw);
      const before = runs.get(p.run) ?? new Set<string>();
      if (p.tabs.length) runs.set(p.run, new Set(p.tabs));
      else runs.delete(p.run);
      for (const tab of before) if (!held(tab)) onRelease?.(tab);
      return { ok: true };
    },
    held,
    /** The link to the core dropped: a core that comes back tells its holds again. */
    clear: (): void => runs.clear(),
  };
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The origin a site is marked by (`https://app.acme.com`), or undefined for anything that is not an http(s) URL. */
export function siteOrigin(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a page's origin is one the owner marked: exactly, or by `*` (any https site, http only on loopback). */
export function siteAllowed(marked: readonly string[], origin: string): boolean {
  const exact = siteOrigin(origin);
  if (exact !== origin) return false;
  if (marked.includes(origin)) return true;
  if (!marked.includes("*")) return false;
  const u = new URL(origin);
  return u.protocol === "https:" || LOOPBACK_HOSTS.has(u.hostname);
}
