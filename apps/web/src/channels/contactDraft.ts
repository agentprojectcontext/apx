import type { ChannelInfo, Person } from "@apx/protocol";
import { useEffect, useRef, useState } from "react";
import { saveContact } from "../data/channels.ts";
import { useData, useShownAgents } from "../data/state.ts";

/** Whether they are answered on their own, after the owner sees it, or not at all. */
export type How = "alone" | "show" | "none";
const HOW: Record<How, { muted: boolean; supervised: boolean }> = {
  alone: { muted: false, supervised: false },
  show: { muted: false, supervised: true },
  none: { muted: true, supervised: false },
};
export const howOf = (p: Person): How => (p.muted ? "none" : p.supervised ? "show" : "alone");

/** What a contact's card changes. Of the rights, only those touched: a value sets one, null gives it back to the account. */
type Edits = {
  name?: string;
  nickname?: string;
  relation?: Person["relation"] | null;
  note?: string;
  rules?: string;
  agent_id?: string | null;
  how?: How;
  perms?: { [K in keyof Person["perms"]]?: Person["perms"][K] | null };
};

/** A contact's card being edited: what it shows, what is not saved yet, and saving it. */
export function useContactDraft(person: Person, channel: ChannelInfo) {
  const [edits, setEdits] = useState<Edits>({});
  const [busy, setBusy] = useState(false);
  const agents = useShownAgents();
  const right = <K extends keyof Person["perms"]>(k: K): Person["perms"][K] => {
    const mine = edits.perms?.[k];
    return mine === undefined ? person.perms[k] : ((mine ?? undefined) as Person["perms"][K]);
  };
  const d = {
    name: edits.name ?? person.name,
    nickname: edits.nickname ?? person.nickname ?? "",
    relation: edits.relation === undefined ? person.relation : (edits.relation ?? undefined),
    note: edits.note ?? person.note ?? "",
    rules: edits.rules ?? person.rules ?? "",
    agent_id: edits.agent_id === undefined ? person.agent_id : (edits.agent_id ?? undefined),
    how: edits.how ?? howOf(person),
  };
  const set = (patch: Edits) =>
    setEdits((e) => ({ ...e, ...patch, ...(patch.perms ? { perms: { ...e.perms, ...patch.perms } } : {}) }));

  const agent = agents[d.agent_id ?? ""];
  const project = useData((s) => s.projects.find((p) => p.id === agent?.project_id));
  const scope = `${d.agent_id ?? ""}|${agent?.project_id ?? ""}`;
  const live = useRef({ scope, right: person.perms.project_reading });
  useEffect(() => {
    const previous = live.current;
    live.current = { scope, right: person.perms.project_reading };
    // An open draft must not restore a grant revoked elsewhere or carry it into another project.
    if (previous.scope !== scope || (previous.right === true && person.perms.project_reading !== true))
      setEdits((e) => (e.perms?.project_reading ? { ...e, perms: { ...e.perms, project_reading: false } } : e));
  }, [scope, person.perms.project_reading]);
  /** Another agent starts without the project the one before could read. */
  const selectAgent = (id: string | undefined) => {
    if (id === d.agent_id) return;
    set({ agent_id: id ?? null, ...(right("project_reading") ? { perms: { project_reading: false } } : {}) });
  };

  const perms = Object.fromEntries(
    Object.entries(edits.perms ?? {}).filter(([k, v]) => (v ?? undefined) !== person.perms[k as keyof Edits["perms"]]),
  );
  const dirty =
    d.name !== person.name ||
    d.nickname !== (person.nickname ?? "") ||
    d.relation !== person.relation ||
    d.note !== (person.note ?? "") ||
    d.rules !== (person.rules ?? "") ||
    d.agent_id !== person.agent_id ||
    d.how !== howOf(person) ||
    Object.keys(perms).length > 0;
  const save = async (): Promise<boolean> => {
    if (!d.name.trim()) return false;
    setBusy(true);
    const { how: _how, perms: _perms, ...card } = edits;
    const sent = edits;
    const ok = await saveContact(person.id, {
      ...card,
      name: d.name.trim(),
      // Only when it was changed: it also says the owner looked at who wrote for the first time.
      ...(d.how === howOf(person) ? {} : HOW[d.how]),
      ...(Object.keys(perms).length ? { perms } : {}),
    });
    setBusy(false);
    // What was changed while it was on its way is still not saved.
    if (ok) setEdits((now) => Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== sent[k as keyof Edits])));
    return ok;
  };
  const accountAgent = agents[channel.contacts_agent_id ?? channel.agent_id];
  /** The agent was changed and kept some other way: the card shows what is saved. */
  const agentKept = () => setEdits(({ agent_id: _a, ...rest }) => rest);
  return {
    d,
    right,
    set,
    selectAgent,
    agentKept,
    agent,
    project,
    accountAgent,
    dirty,
    busy,
    save,
    reset: () => setEdits({}),
  };
}

export type ContactDraftForm = ReturnType<typeof useContactDraft>;
