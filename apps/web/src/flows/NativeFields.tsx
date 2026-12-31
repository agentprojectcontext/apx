import { Field, Input, SegmentedControl, Select } from "@apx/ui";
import { useT } from "../i18n/index.ts";
import type { FlowNode } from "./steps.tsx";

type Hook = Extract<FlowNode, { kind: "webhook" }>;
type Native = NonNullable<Hook["native"]>;
type Props = { n: Hook; update: (node: Hook) => void; nodes: FlowNode[]; secrets: string[] };
function field(label: string, value: string, set: (v: string) => void) {
  return <Field label={label}>{(id) => <Input id={id} value={value} onChange={(e) => set(e.target.value)} />}</Field>;
}
export function NativeFields({ n, update, nodes, secrets }: Props) {
  const t = useT();
  const native = n.native;
  const { native: _, ...base } = n;
  const set = (changes: Partial<Native>) => update({ ...base, native: { ...native, ...changes } });
  const { challenge, signature, reply } = native ?? {};
  const get = n.methods?.includes("GET");
  const post = !n.methods || n.methods.includes("POST");
  const choice = (
    label: string,
    value: string,
    options: { value: string; label: string }[],
    change: (v: string) => void,
  ) => (
    <Field label={label}>
      {() => <Select label={label} value={value} options={options} onValueChange={(v) => v && change(v)} />}
    </Field>
  );
  return (
    <>
      <div className="trg-row">
        <span className="fe-ins__label">{t("flow.native.payload")}</span>
        <SegmentedControl
          size="sm"
          label={t("flow.native.payload")}
          value={native ? "native" : "apx"}
          options={[
            { value: "apx", label: "APX" },
            { value: "native", label: t("flow.native.original") },
          ]}
          onValueChange={(v) => update(v === "native" ? { ...base, native: {} } : base)}
        />
        {native && <p className="fe-note">{t("flow.native.hint")}</p>}
      </div>
      {native && (
        <>
          {get && (
            <>
              {choice(
                t("flow.native.get"),
                challenge ? "challenge" : "flow",
                [
                  { value: "flow", label: t("flow.native.run") },
                  { value: "challenge", label: t("flow.native.challenge") },
                ],
                (v) =>
                  set(
                    v === "challenge"
                      ? {
                          queryKey: "hub.verify_token",
                          challenge: { field: "hub.challenge", guard: { name: "hub.mode", value: "subscribe" } },
                        }
                      : { queryKey: undefined, challenge: undefined },
                  ),
              )}
              {challenge && (
                <>
                  {field(t("flow.native.key"), native.queryKey ?? "", (v) => set({ queryKey: v || undefined }))}
                  {field(t("flow.native.echo"), challenge.field, (v) => set({ challenge: { ...challenge, field: v } }))}
                  {field(t("flow.native.guard"), challenge.guard?.name ?? "", (v) =>
                    set({
                      challenge: {
                        ...challenge,
                        guard: v ? { name: v, value: challenge.guard?.value ?? "subscribe" } : undefined,
                      },
                    }),
                  )}
                  {challenge.guard &&
                    field(t("flow.native.expect"), challenge.guard.value, (v) =>
                      set({ challenge: { ...challenge, guard: { name: challenge.guard?.name ?? "", value: v } } }),
                    )}
                  <p className="fe-note">{t("flow.native.verify")}</p>
                </>
              )}
            </>
          )}
          {post && (
            <>
              {choice(
                t("flow.native.post"),
                signature?.secret ?? "bearer",
                [
                  { value: "bearer", label: "Bearer" },
                  ...secrets.map((name) => ({ value: `secret://${name}`, label: `HMAC · ${name}` })),
                ],
                (v) => set({ signature: v === "bearer" ? undefined : { secret: v, header: "x-hub-signature-256" } }),
              )}
              {signature &&
                field(t("flow.native.header"), signature.header, (v) =>
                  set({ signature: { ...signature, header: v } }),
                )}
              <p className="fe-note">{t("flow.native.sign")}</p>
            </>
          )}
          {(post || !challenge) && (
            <>
              {choice(
                t("flow.native.reply"),
                !reply ? "accepted" : reply.after ? `step:${reply.after}` : "fixed",
                [
                  { value: "accepted", label: t("flow.native.accept") },
                  { value: "fixed", label: t("flow.native.fixed") },
                  ...nodes.map((node) => ({
                    value: `step:${node.id}`,
                    label: t("flow.native.step", { name: node.label }),
                  })),
                ],
                (v) =>
                  set({
                    reply:
                      v === "accepted"
                        ? undefined
                        : v === "fixed"
                          ? { status: 200, format: "text", text: "OK" }
                          : { status: 200, format: "json", after: v.slice(5) },
                  }),
              )}
              {reply && (
                <>
                  {field(t("flow.native.status"), String(reply.status || ""), (v) => {
                    if (/^\d{0,3}$/.test(v)) set({ reply: { ...reply, status: Number(v) } });
                  })}
                  {reply.after ? (
                    <>
                      <SegmentedControl
                        size="sm"
                        label={t("flow.native.format")}
                        value={reply.format}
                        options={[
                          { value: "json", label: "JSON" },
                          { value: "text", label: t("flow.native.plain") },
                        ]}
                        onValueChange={(v) => set({ reply: { ...reply, format: v === "json" ? "json" : "text" } })}
                      />
                      <p className="fe-note">{t("flow.native.wait")}</p>
                    </>
                  ) : (
                    field(t("flow.native.body"), reply.text ?? "", (v) => set({ reply: { ...reply, text: v } }))
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
