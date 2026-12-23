import type { Result } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { AgentAvatar, Button, Dialog, Field, IconButton, Icons, Input, Menu, Textarea } from "@apx/ui";
import { useEffect, useState } from "react";
import { slugOf } from "../../common/slug.ts";
import { AgentModelPicker } from "../../config/models/AgentModelPicker.tsx";
import { bootstrap } from "../../data/actions.ts";
import { client } from "../../data/client.ts";
import { blobOf, type ProjectEntry } from "../../data/identity.ts";
import { notify } from "../../data/notices.ts";
import { useData } from "../../data/state.ts";
import { useLanguage, useT } from "../../i18n/index.ts";
import { startChat } from "../../inbox/NewChatMenu.tsx";
import { AgentEditor } from "./AgentEditor.tsx";
import { HatRow } from "./HatRow.tsx";
import { HatWords } from "./HatWords.tsx";
import "../../styles/project-hats.css";

/** The Agent tab of a project that works with one: who it is, and the hats it puts on (DECISIONS.md#d-322). */
export function OneAgent({ project, agentId }: { project: ProjectEntry; agentId: string }) {
  const t = useT();
  const lang = useLanguage();
  const agents = useData((s) => s.agents);
  const former = useData((s) => s.former);
  const agent = agents[agentId];
  const [seen, setSeen] = useState<Result<"projects.hats">>();
  const [reading, setReading] = useState<{ id: string; name: string }>();
  const [open, setOpen] = useState<"edit" | "undo" | "add">();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `former` is the signal that a hat changed
  useEffect(() => {
    let live = true;
    client
      .call("projects.hats", { project: project.id })
      .then((r) => live && setSeen(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [project.id, former]);
  if (!agent) return null;
  const close = () => setOpen(undefined);
  const move = seen?.move;
  // A project that only ever had one agent has nothing to go back to.
  const canUndo = move?.state === "on" && (!move.until || Date.parse(move.until) > Date.now());
  const until = move?.until && new Date(move.until).toLocaleDateString(lang, { day: "numeric", month: "long" });
  return (
    <div className="team oneagent">
      <header className="oneagent__head">
        <AgentAvatar name={agent.name} blob={blobOf(agent)} size={112} />
        <div className="oneagent__who">
          <h2>{agent.name}</h2>
          <p>{t("team.one.note", { project: project.name })}</p>
          <div className="oneagent__actions">
            <Button leadingIcon={<Icons.SquarePen size={15} />} onClick={() => startChat(agent, project.id)}>
              {t("team.one.chat")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen("edit")}>
              {t("team.menu.edit")}
            </Button>
            {canUndo && (
              <Menu
                align="start"
                trigger={
                  <IconButton
                    shape="circle"
                    label={t("team.menu.options", { name: agent.name })}
                    icon={<Icons.Ellipsis size={16} />}
                  />
                }
                items={[
                  {
                    label: t("team.one.back"),
                    description: until ? t("team.one.backUntil", { date: until }) : t("team.one.backHint"),
                    icon: <Icons.RotateCcw size={14} />,
                    onSelect: () => setOpen("undo"),
                  },
                ]}
              />
            )}
          </div>
        </div>
        <dl className="oneagent__facts">
          <dt>{t("team.one.model")}</dt>
          <dd>
            <AgentModelPicker agent={agent} />
          </dd>
          {seen?.trimmed.includes(agent.id) && (
            <>
              <dt>{t("team.words.agent")}</dt>
              <dd>
                <Button size="sm" variant="secondary" onClick={() => setReading({ id: agent.id, name: agent.name })}>
                  {t("team.words.see")}
                </Button>
              </dd>
            </>
          )}
        </dl>
      </header>
      <section aria-label={t("team.one.hats")}>
        <div className="oneagent__bar">
          <h3>{t("team.one.hats")}</h3>
          <Button size="sm" variant="secondary" leadingIcon={<Icons.Plus size={14} />} onClick={() => setOpen("add")}>
            {t("team.one.add")}
          </Button>
        </div>
        {seen &&
          (seen.hats.length ? (
            <ul className="oneagent__hats">
              {seen.hats.map((h) => (
                <HatRow key={h.id} hat={h} t={t} onOpen={() => setReading({ id: h.id, name: h.name })} />
              ))}
            </ul>
          ) : (
            <p className="oneagent__none">{t("team.one.none", { agent: agent.name })}</p>
          ))}
      </section>
      {reading && <HatWords {...reading} onClose={() => setReading(undefined)} />}
      {open === "edit" && <AgentEditor agent={agent} onClose={close} />}
      {open === "undo" && <UndoHats project={project} onClose={close} />}
      {open === "add" && <NewHat project={project} agent={agent.name} onClose={close} />}
    </div>
  );
}

function UndoHats({ project, onClose }: { project: ProjectEntry; onClose(): void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      const { kept } = await client.call("projects.hats_restore", { project: project.id });
      await bootstrap();
      onClose();
      notify(kept ? t("team.hats.undoneKept", { n: kept }) : t("team.hats.undone"), "info");
    } catch (e) {
      const why = e instanceof ApxError ? (e.detail as { reason?: string; names?: string[] } | undefined) : undefined;
      const kept = why?.reason === "kept_work" && why.names?.length ? why.names.join(", ") : undefined;
      notify(kept ? t("team.hats.undoKept", { names: kept }) : t("team.hats.undoError"), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      title={t("team.hats.undoTitle", { name: project.name })}
      description={t("team.hats.undoBody")}
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} onClick={() => void undo()}>
            {t("team.hats.undo")}
          </Button>
        </>
      }
    />
  );
}

/** A hat written by the owner: what it is called, what it is for and how to work with it on. */
function NewHat({ project, agent, onClose }: { project: ProjectEntry; agent: string; onClose(): void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const slug = slugOf(name);
  const create = async () => {
    if (!slug) return;
    setBusy(true);
    try {
      await client.call("agents.create", {
        project_id: project.id,
        slug,
        name: name.trim(),
        role: "",
        description: description.trim(),
        prompt: prompt.trim(),
      });
      await bootstrap();
      onClose();
    } catch (e) {
      notify(t("error.save", { error: e instanceof Error ? e.message : String(e) }), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title={t("team.one.newTitle")}
      description={t("team.one.newLead", { agent })}
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!slug || !prompt.trim()} onClick={() => void create()}>
            {t("team.one.create")}
          </Button>
        </>
      }
    >
      <div className="taskform">
        <Field label={t("team.one.name")}>
          {(id) => (
            <Input
              id={id}
              autoFocus
              value={name}
              placeholder={t("team.one.namePlaceholder")}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          )}
        </Field>
        <Field label={t("team.one.for")}>
          {(id) => (
            <Input
              id={id}
              value={description}
              placeholder={t("team.one.forPlaceholder")}
              onChange={(e) => setDescription(e.currentTarget.value)}
            />
          )}
        </Field>
        <Field label={t("team.one.how")}>
          {(id) => (
            <Textarea
              id={id}
              rows={7}
              value={prompt}
              placeholder={t("team.one.howPlaceholder")}
              onChange={(e) => setPrompt(e.currentTarget.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
