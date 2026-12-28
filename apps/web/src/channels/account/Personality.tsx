import { hatName } from "@apx/protocol/hat-place";
import { Button, Icons, Menu, SettingRow, Textarea } from "@apx/ui";
import type { HatLook } from "@apx/ui/hats";
import { useEffect, useMemo, useState } from "react";
import { About } from "../../common/About.tsx";
import { HatMark } from "../../common/Hats.tsx";
import { useData } from "../../data/state.ts";
import { agentGuide, getAgent, saveAgentGuide } from "../../data/team.ts";
import { useT } from "../../i18n/index.ts";

/** As much as an agent's words for other people hold (`channels.guide.set`). */
const MAX = 12_000;

/** The owner's hats, by name, and what one says: read when it is picked, never before. */
function useHats(): { id: string; name: string; look: HatLook | undefined }[] {
  const former = useData((s) => s.former);
  return useMemo(
    () =>
      Object.values(former)
        .filter((a) => a.is_hat)
        .map((a) => ({ id: a.id, name: hatName(a), look: a.look }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [former],
  );
}
const wordsOf = async (hat: string): Promise<string | undefined> => (await getAgent(hat))?.prompt.trim().slice(0, MAX);

/**
 * How an agent is with the people it answers, in the owner's words: written here, or copied from one of their hats and
 * then theirs to change, so nobody is answered with a text the owner has not seen.
 */
export function Personality({
  value,
  onChange,
  onLeave,
  live = false,
  opened = false,
}: {
  value: string;
  onChange(text: string): void;
  /** What is in the field when they are done with it: leaving it, or bringing a hat's words. */
  onLeave?(text: string): void;
  /** Used with people already: a hat's words wait in the field until they say so, or go back to what there was. */
  live?: boolean;
  /** The field is there from the start, where it is all there is to see. */
  opened?: boolean;
}) {
  const t = useT();
  const hats = useHats();
  const [open, setOpen] = useState(opened);
  // What was there before a hat's words, while the owner reads them.
  const [before, setBefore] = useState<string>();
  const settle = (text: string) => {
    setBefore(undefined);
    onChange(text);
    onLeave?.(text);
  };
  const bring = async (hat: string) => {
    const words = await wordsOf(hat);
    if (words === undefined) return;
    setOpen(true);
    if (live) setBefore((had) => had ?? value);
    onChange(words);
  };
  return (
    <SettingRow
      stacked={open}
      title={t("who.manner")}
      help={<About what={t("who.manner")}>{t("who.mannerHint")}</About>}
      description={!open && value.trim() ? value.trim().split("\n")[0] : undefined}
      className="acct__manner"
    >
      {open && (
        <Textarea
          autoFocus={!opened}
          aria-label={t("who.manner")}
          rows={4}
          maxLength={MAX}
          placeholder={t("who.mannerPlaceholder")}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          onBlur={(e) => before === undefined && onLeave?.(e.currentTarget.value)}
        />
      )}
      {before !== undefined && (
        <span className="acct__mannerdo">
          <Button size="sm" onClick={() => settle(value)}>
            {t("who.hatUse")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => settle(before)}>
            {t("who.hatBack")}
          </Button>
        </span>
      )}
      {before === undefined && (!open || hats.length > 0) && (
        <span className="acct__mannerdo">
          {!open && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              {t(value.trim() ? "simple.change" : "simple.write")}
            </Button>
          )}
          {hats.length > 0 && (
            <Menu
              align="end"
              items={[
                { type: "label" as const, label: t("who.fromHatHint") },
                ...hats.map((h) => ({
                  label: h.name,
                  icon: h.look && <HatMark look={h.look} size={24} />,
                  onSelect: () => void bring(h.id),
                })),
              ]}
              trigger={
                <Button size="sm" variant="ghost" trailingIcon={<Icons.ChevronDown size={14} />}>
                  {t("who.fromHat")}
                </Button>
              }
            />
          )}
        </span>
      )}
    </SettingRow>
  );
}

/** The one an agent has now, read and kept as they change it: the same words in its card and on the accounts it answers. */
export function AgentPersonality({
  agent,
  opened,
  onKept,
}: {
  agent: string;
  opened?: boolean;
  onKept?(words: string): void;
}) {
  const [saved, setSaved] = useState<string>();
  const [text, setText] = useState("");
  useEffect(() => {
    let live = true;
    void agentGuide(agent).then((words) => {
      if (!live || words === undefined) return;
      setSaved(words);
      setText(words);
    });
    return () => {
      live = false;
    };
  }, [agent]);
  if (saved === undefined) return null;
  return (
    <Personality
      live
      value={text}
      onChange={setText}
      onLeave={(words) => {
        if (words.trim() !== saved)
          void saveAgentGuide(agent, words.trim()).then((ok) => {
            if (!ok) return;
            setSaved(words.trim());
            onKept?.(words.trim());
          });
      }}
      {...(opened ? { opened } : {})}
    />
  );
}
