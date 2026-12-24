// The working copy of an agent while its card is open: what the owner changed, saved together with one Save.
import type { Agent, Params, Result, ToolApproval } from "@apx/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { client } from "../data/client.ts";
import { blobOf } from "../data/identity.ts";
import { revokeApproval } from "../data/resources.ts";
import { useData } from "../data/state.ts";
import { agentToolCatalog, getAgent, setGrant, updateAgent } from "../data/team.ts";
import { type Draft, type GrantChange, grantId, sameValue } from "../project/team/editor/draft.ts";
import { teamLead } from "../project/team/lead.ts";

type Catalog = Result<"agents.tools">["tools"];

/** `lead`: it heads its team now, marked or guessed by its role, so the switch shows what the chart shows. */
const draftOf = (a: Agent, prompt: string, lead: boolean): Draft => ({
  name: a.name,
  role: a.role,
  area: a.area ?? "",
  description: a.description ?? "",
  personality: a.personality ?? "",
  blob: blobOf(a) ?? "",
  prompt,
  tools: a.tools ?? [],
  skills: a.skills ?? [],
  orchestrator: a.orchestrator ?? lead,
  autonomy: a.autonomy ?? "",
  rules: a.rules ?? {},
  parent: a.parent ?? "",
  browser_profile: a.browser_profile,
});

/** What agents.update takes for each changed draft field. */
function fieldsOf(d: Draft, changed: Array<keyof Draft>): Omit<Params<"agents.update">, "agent"> {
  const out: Record<string, unknown> = {};
  for (const k of changed) {
    if (k === "autonomy") out.autonomy = d.autonomy || null;
    else if (k === "rules") out.rules = Object.keys(d.rules).length ? d.rules : null;
    else out[k] = d[k];
  }
  return out as Omit<Params<"agents.update">, "agent">;
}

export function useAgentDraft(agent: Agent) {
  const [base, setBase] = useState<Draft>();
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [grants, setGrants] = useState<ToolApproval[]>();
  const [grantChanges, setGrantChanges] = useState<Record<string, GrantChange>>({});
  const agents = useData((s) => s.agents);
  const team = useMemo(
    () => Object.values(agents).filter((a) => a.project_id === agent.project_id),
    [agents, agent.project_id],
  );
  const teamRef = useRef(team);
  teamRef.current = team;

  const read = () =>
    getAgent(agent.id).then((r) => {
      if (!r) return;
      const start = draftOf(r.agent, r.prompt, teamLead(teamRef.current)?.id === agent.id);
      setBase(start);
      setDraft(start);
    });
  const loadGrants = () =>
    client
      .call("tools.approvals", {})
      .then((r) => setGrants(r.approvals.filter((g) => g.scope === "always")))
      .catch(() => setGrants((g) => g ?? []));
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the card opens on this agent
  useEffect(() => {
    void read();
    void agentToolCatalog().then((c) => c && setCatalog(c));
    void loadGrants();
  }, [agent.id]);

  const changed =
    base && draft ? (Object.keys(draft) as Array<keyof Draft>).filter((k) => !sameValue(draft[k], base[k])) : [];
  const dirty = changed.length > 0 || Object.keys(grantChanges).length > 0;
  const save = async (): Promise<boolean> => {
    if (!draft?.name.trim() || saving) return false;
    if (!dirty) return true;
    setSaving(true);
    let ok = !changed.length || (await updateAgent(agent.id, fieldsOf(draft, changed)));
    for (const [id, c] of Object.entries(grantChanges)) {
      const g = grants?.find((x) => grantId(x.key, x.agent_id) === id);
      if (!g) continue;
      if (c.revoke) await revokeApproval(g.key, undefined, g.agent_id);
      else
        ok =
          (await setGrant(g.key, g.agent_id, {
            ...(c.condition !== undefined ? { condition: c.condition } : {}),
            ...(c.expires_at !== undefined ? { expires_at: c.expires_at } : {}),
          })) && ok;
    }
    setSaving(false);
    if (!ok) return false;
    setBase(draft);
    if (Object.keys(grantChanges).length) {
      setGrantChanges({});
      void loadGrants();
    }
    return true;
  };
  // ⌘S saves and goes on (Ctrl elsewhere).
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      void saveRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return {
    draft,
    team,
    catalog,
    saving,
    dirty,
    save,
    read,
    loadGrants: () => void loadGrants(),
    edit: (patch: Partial<Draft>) => setDraft((cur) => (cur ? { ...cur, ...patch } : cur)),
    discard: () => {
      setDraft(base);
      setGrantChanges({});
    },
    grants,
    /** The ones that are this agent's, or everybody's. */
    mine: (grants ?? []).filter((g) => g.agent_id === agent.id || !g.agent_id),
    grantChanges,
    changeGrant: (id: string, c: GrantChange | undefined) =>
      setGrantChanges((cur) => {
        const next = { ...cur };
        if (c) next[id] = { ...cur[id], ...c };
        else delete next[id];
        return next;
      }),
  };
}
export type AgentDraft = ReturnType<typeof useAgentDraft>;
