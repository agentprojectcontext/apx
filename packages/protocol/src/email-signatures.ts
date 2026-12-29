import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import type { MethodDef } from "./methods.ts";
import { schemaFields } from "./schema-fields.ts";

import { layoutAttribute, signatureStyle } from "./signature-layout.ts";

export const signatureTags: ReadonlySet<string> = new Set([
  "p",
  "div",
  "span",
  "b",
  "strong",
  "em",
  "i",
  "u",
  "br",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
]);
const VOID = new Set(["br", "img"]);
const hasControl = (value: string) => [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const ATTRS: Record<string, readonly string[]> = {
  a: ["href", "title"],
  img: ["src", "alt", "title"],
};

/** Imports can drop individual unsupported styles. Direct edits must pass as written. */
export function signatureAttribute(tag: string, key: string, value: string, importing = false): string | undefined {
  if (/["<>]/.test(value)) return undefined;
  if (key === "style") return signatureStyle(value, importing);
  if (layoutAttribute(tag, key, value)) return value;
  if (!ATTRS[tag]?.includes(key)) return undefined;
  if (key !== "href" && key !== "src") return value;
  // Entity-encoded URLs could be interpreted differently in the browser.
  if (/[&\s]/.test(value) || hasControl(value)) return undefined;
  try {
    const url = new URL(value);
    if (url.username || url.password) return undefined;
    if (url.protocol === "https:" || (key === "href" && url.protocol === "mailto:")) return value;
  } catch {
    return undefined;
  }
  return undefined;
}

/** A small inert HTML fragment; unsupported markup is rejected rather than silently rewritten. */
export function safeSignatureHtml(html: string): boolean {
  const stack: string[] = [];
  let rest = html;
  while (rest) {
    const next = rest.indexOf("<");
    if (next < 0) return stack.length === 0;
    rest = rest.slice(next);
    const tag = /^<(\/?)([a-z]+)((?:[\t\n\f\r ]+[a-z]+[\t\n\f\r ]*=[\t\n\f\r ]*"[^"<>]*")*)[\t\n\f\r ]*(\/?)>/i.exec(
      rest,
    );
    if (!tag) return false;
    rest = rest.slice(tag[0].length);
    const name = tag[2]?.toLowerCase() ?? "";
    if (!signatureTags.has(name)) return false;
    const attrs = tag[3] ?? "";
    if (tag[1]) {
      if (attrs.trim() || tag[4] || VOID.has(name) || stack.pop() !== name) return false;
      continue;
    }
    const seen = new Set<string>();
    for (const attr of attrs.matchAll(/[\t\n\f\r ]+([a-z]+)[\t\n\f\r ]*=[\t\n\f\r ]*"([^"<>]*)"/gi)) {
      const key = attr[1]?.toLowerCase() ?? "";
      const value = attr[2] ?? "";
      if (seen.has(key) || signatureAttribute(name, key, value) === undefined) return false;
      seen.add(key);
    }
    if (!VOID.has(name)) {
      if (tag[4]) return false;
      stack.push(name);
      if (stack.length > 20) return false;
    }
  }
  return stack.length === 0;
}

export const EmailSignatureValue = z
  .object(
    schemaFields({
      enabled: () => z.boolean(),
      text: () => z.string().trim().max(10_000),
      html: () => z.string().max(30_000).refine(safeSignatureHtml, "Unsupported signature HTML").optional(),
    }),
  )
  .strict()
  .refine((value) => !value.enabled || value.text.length > 0, "An enabled signature needs plain text");
export type EmailSignatureValue = z.infer<typeof EmailSignatureValue>;

export const EmailSignatureEntry = EmailSignatureValue.safeExtend(
  schemaFields({
    transport: () => z.enum(["gmail", "smtp"]),
    /** Gmail account address, or the SMTP channel id. */
    account: () =>
      z
        .string()
        .min(1)
        .max(254)
        .refine((value) => !/\s/.test(value) && !hasControl(value), "Invalid account"),
    sender: () => z.email().max(254),
  }),
).strict();
export type EmailSignatureEntry = z.infer<typeof EmailSignatureEntry>;

export const EmailSignatures = z
  .array(EmailSignatureEntry)
  .max(100)
  .refine((entries) => {
    const keys = entries.map((e) =>
      JSON.stringify([
        e.transport,
        e.transport === "gmail" ? e.account.toLowerCase() : e.account,
        e.sender.toLowerCase(),
      ]),
    );
    return new Set(keys).size === keys.length;
  }, "Duplicate signature account and sender");

export const EmailSignatureKey = z
  .object(
    schemaFields({
      transport: () => EmailSignatureEntry.shape.transport,
      account: () => EmailSignatureEntry.shape.account,
      sender: () => EmailSignatureEntry.shape.sender,
    }),
  )
  .strict();

export const emailSignatureMethods = {
  "email.signature_default_get": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        signature: EmailSignatureValue.nullable(),
      }),
    effect: false,
    access: "human",
  }),
  "email.signature_default_set": deferMethod({
    params: () =>
      z
        .object({
          signature: EmailSignatureValue.nullable(),
          expected: EmailSignatureValue.nullable(),
        })
        .strict(),
    result: () =>
      z.object({
        signature: EmailSignatureValue.nullable(),
      }),
    effect: true,
    access: "human",
  }),
  "email.signature_upsert": deferMethod({
    params: () =>
      z
        .object({
          signature: EmailSignatureEntry,
          expected: EmailSignatureEntry.nullable(),
        })
        .strict(),
    result: () =>
      z.object({
        signature: EmailSignatureEntry,
      }),
    effect: true,
    access: "human",
  }),
  "email.signature_remove": deferMethod({
    params: () =>
      z
        .object({
          key: EmailSignatureKey,
          expected: EmailSignatureEntry,
        })
        .strict(),
    result: () =>
      z.object({
        removed: z.boolean(),
      }),
    effect: true,
    access: "human",
  }),
  /** The signature a connected Gmail account has in Gmail, made fit for APX; nothing is saved. */
  "email.signature_import": deferMethod({
    params: () =>
      z
        .object({
          account: z.email().max(254),
        })
        .strict(),
    result: () =>
      z.object({
        text: z.string(),
        html: z.string().optional(),
      }),
    effect: false,
    access: "human",
  }),
  "email.signatures_get": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        signatures: EmailSignatures,
      }),
    effect: false,
    access: "human",
  }),
  "email.signatures_set": deferMethod({
    params: () =>
      z
        .object({
          signatures: EmailSignatures,
        })
        .strict(),
    result: () =>
      z.object({
        signatures: EmailSignatures,
      }),
    effect: true,
    access: "human",
  }),
} as const satisfies Record<string, MethodDef>;
