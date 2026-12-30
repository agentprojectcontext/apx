// A provider sends its own wire format. Only the verified, credential-free view reaches the drawing.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FlowGraph } from "@apx/protocol/flow-graph";
import type { HookRequest, HookResponse } from "./channels/types.ts";
import type { FlowHttpDeps } from "./flow-outward-steps.ts";

export function nativeHook(graph?: FlowGraph | null) {
  const hook = graph?.nodes.find((n) => n.kind === "webhook");
  return hook?.kind === "webhook" ? hook.native : undefined;
}
type Native = NonNullable<ReturnType<typeof nativeHook>>;
export function signedBody(native: Native | undefined, project: string, http?: FlowHttpDeps) {
  const config = native?.signature;
  if (!config) return undefined;
  return (req: HookRequest) => {
    const signature = req.headers[config.header.toLowerCase()] ?? "";
    const key = http?.secret(config.secret, project);
    if (!key || !/^(sha256=)?[0-9a-f]{64}$/i.test(signature)) return false;
    const expected = createHmac("sha256", key).update(req.body).digest();
    return timingSafeEqual(expected, Buffer.from(signature.slice(-64), "hex"));
  };
}
export function queryKey(query: string | undefined, name: string) {
  const values = new URLSearchParams(query).getAll(name);
  return { authorization: values.length === 1 ? `Bearer ${values[0]}` : "" };
}
function fields(input: string | undefined, omit?: string) {
  const out: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of new URLSearchParams(input)) {
    if (key === omit || ["constructor", "prototype", "__proto__"].includes(key)) continue;
    const old = out[key];
    if (old === undefined) out[key] = value;
    else if (Array.isArray(old)) old.push(value);
    else out[key] = [old, value];
  }
  return out;
}
export function nativeEvent(request: HookRequest, native: Native): HookResponse | { id: string; data: unknown } {
  const { method, body: raw, headers } = request;
  if (method === "GET" && native.challenge) return challenge(request.query, native.challenge);
  if (raw.length > 65536) return { status: 413 };
  const type = headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? "";
  let body: unknown = null;
  let encoding = "none";
  try {
    if (raw.length) {
      if (type === "application/json" || type.endsWith("+json")) {
        body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(raw));
        encoding = "json";
      } else if (type === "application/x-www-form-urlencoded") {
        body = fields(raw.toString("utf8"));
        encoding = "form";
      } else if (type === "application/octet-stream" || !raw.equals(Buffer.from(raw.toString("utf8")))) {
        body = raw.toString("base64");
        encoding = "base64";
      } else {
        body = raw.toString("utf8");
        encoding = "text";
      }
    }
    const query = fields(request.query, native.queryKey);
    const data = { method, query, body, encoding, contentType: type };
    if (Buffer.byteLength(JSON.stringify(data)) > 32768) return { status: 413 };
    // A signed request authenticates the bytes, not an arbitrary delivery header.
    const key = method === "GET" ? undefined : native.signature ? raw : headers["idempotency-key"];
    const id = key ? `delivery:${createHash("sha256").update(key).digest("hex")}` : `request:${randomUUID()}`;
    return { id, data };
  } catch {
    return { status: 400 };
  }
}

/** A challenge checks ownership, not an event: no history, queue, model, or side effects. */
export function challenge(query: string | undefined, config: NonNullable<Native["challenge"]>): HookResponse {
  const fields = new URLSearchParams(query);
  const values = fields.getAll(config.field);
  if (
    values.length !== 1 ||
    !values[0] ||
    (config.guard &&
      (fields.getAll(config.guard.name).length !== 1 || fields.get(config.guard.name) !== config.guard.value))
  )
    return { status: 403 };
  return { status: 200, body: values[0] };
}
