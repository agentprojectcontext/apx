import type { OwnerIdentity } from "@apx/protocol";
import { Icons, Input, SegmentedControl, SettingRow, Textarea } from "@apx/ui";
import { useEffect, useState } from "react";
import { LanguageSelect, TimezoneSelect } from "../common/pickers/LocaleSelect.tsx";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { ownerRead } from "../data/owner.ts";
import { setPrefs, TEXT_SIZES, textSizeOf, usePrefs } from "../data/prefs.ts";
import { isLanguage, LANGUAGE_NAMES, LANGUAGES, useLanguage, useT } from "../i18n/index.ts";
import { go, useNav } from "../shell/nav.ts";
import { setPanelMode, usePanelMode } from "../shell/panelMode.ts";
import { PublishedCopies } from "../surfaces/PublishedCopies.tsx";
import { AccountCard, AccountHandle, AccountNameChoice } from "./CloudAccount.tsx";
import { EmailSignatures } from "./EmailSignatures.tsx";
import { SectionHead } from "./SectionHead.tsx";
import { useCloudAccount } from "./useCloudAccount.ts";
import "../styles/theme-switch.css";

/**
 * Account: who you are, for the panel and for your agents (name, a few lines about you, their language, your time),
 * with the APX account in the same card.
 */
export function AccountSection() {
  const t = useT();
  const stored = usePrefs((s) => s.displayName);
  const asked = usePrefs((s) => s.accountNameAsked);
  const you = t("account.you");
  const mode = usePanelMode();
  const account = useCloudAccount();
  const profile = account.profile;
  const [owner, setOwner] = useState<OwnerIdentity>();
  // Your name (who you are) and how you want to be called; the panel shows the second, else the first.
  const [draft, setDraft] = useState(stored);
  const [callDraft, setCallDraft] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again once signed in, as signing in names an owner who had none
  useEffect(() => {
    void client
      .call("owner.get", {})
      .then((o) => {
        setOwner(o);
        ownerRead(o);
        setDraft(o.name || stored);
        setCallDraft(o.call_me);
      })
      .catch(() => {});
  }, [stored, profile?.id]);
  const save = (patch: Partial<OwnerIdentity>) =>
    void client
      .call("owner.set", patch)
      .then((o) => {
        setOwner(o);
        ownerRead(o);
        setPrefs({ displayName: (o.call_me || o.name).trim() });
      })
      .catch((e: unknown) => notify(t("error.account", { error: e instanceof Error ? e.message : String(e) })));
  const saveName = (value = draft) => {
    const name = value.trim();
    setDraft(name);
    if (name && name !== owner?.name) save({ name });
  };
  const saveCallMe = () => {
    const call = callDraft.trim();
    setCallDraft(call);
    if (call !== (owner?.call_me ?? "")) save({ call_me: call });
  };
  const current = (owner?.name || stored || "").trim();
  const offered = profile?.name.trim() ?? "";
  const choose = profile && owner && current && offered && current !== offered && asked !== profile.id;
  return (
    <>
      <SectionHead title={t("config.account")} lead={t("account.lead")} />
      <AccountCard name={draft.trim() || you} nick={callDraft.trim()} account={account} />
      <SettingRow title={t("mode.label")} description={t(mode === "simple" ? "mode.simpleHint" : "mode.advancedHint")}>
        <SegmentedControl
          size="sm"
          label={t("mode.label")}
          value={mode}
          onValueChange={(v) => setPanelMode(v === "simple" ? "simple" : "advanced")}
          options={[
            { value: "simple", label: t("mode.simple") },
            { value: "advanced", label: t("mode.advanced") },
          ]}
        />
      </SettingRow>
      <SettingRow title={t("account.name")} description={t("account.nameHint")}>
        <Input
          size="sm"
          className="config__input"
          value={draft}
          placeholder={you}
          maxLength={80}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => saveName()}
          onKeyDown={(e) => e.key === "Enter" && saveName()}
          aria-label={t("account.name")}
        />
      </SettingRow>
      <SettingRow title={t("account.callMe")} description={t("account.callMeHint")}>
        <Input
          size="sm"
          className="config__input"
          value={callDraft}
          placeholder={draft.trim() || you}
          maxLength={80}
          onChange={(e) => setCallDraft(e.currentTarget.value)}
          onBlur={saveCallMe}
          onKeyDown={(e) => e.key === "Enter" && saveCallMe()}
          aria-label={t("account.callMe")}
        />
      </SettingRow>
      {profile && <AccountHandle profile={profile} account={account} />}
      {owner && (
        <>
          <SettingRow stacked title={t("account.about")} description={t("account.aboutHint")}>
            <Textarea
              className="config__input account__about"
              rows={3}
              defaultValue={owner.about}
              maxLength={2000}
              placeholder={t("account.aboutPlaceholder")}
              onBlur={(e) => e.currentTarget.value !== owner.about && save({ about: e.currentTarget.value })}
              aria-label={t("account.about")}
            />
          </SettingRow>
          <SettingRow title={t("account.agentLanguage")} description={t("account.agentLanguageHint")}>
            <LanguageSelect
              label={t("account.agentLanguage")}
              value={owner.language}
              onChange={(v) => save({ language: v })}
            />
          </SettingRow>
          <SettingRow title={t("account.timezone")} description={t("account.timezoneHint")}>
            <TimezoneSelect
              label={t("account.timezone")}
              value={owner.timezone}
              onChange={(v) => save({ timezone: v })}
            />
          </SettingRow>
        </>
      )}
      {profile && <PublishedCopies key={profile.id} />}
      <EmailSignatures />
      {choose && (
        <AccountNameChoice
          current={current}
          offered={offered}
          onKeep={() => setPrefs({ accountNameAsked: profile.id })}
          onUse={() => {
            setPrefs({ accountNameAsked: profile.id });
            saveName(offered);
          }}
        />
      )}
    </>
  );
}

/** Appearance: look, mode, font, transcript width, language. */
export function AppearanceSection() {
  const t = useT();
  const mode = useNav((s) => s.mode);
  const look = usePrefs((s) => s.look);
  const font = usePrefs((s) => s.font);
  const textSize = usePrefs((s) => s.textSize);
  const width = usePrefs((s) => s.transcriptWidth);
  const lang = useLanguage();
  return (
    <>
      <SectionHead title={t("config.appearance")} />
      <SettingRow title={t("appearance.font")} description={t("appearance.fontHint")}>
        <SegmentedControl
          size="sm"
          label={t("appearance.fontLabel")}
          value={font}
          onValueChange={(v) => setPrefs({ font: v === "mono" ? "mono" : "system" })}
          options={[
            { value: "system", label: t("appearance.font.system") },
            { value: "mono", label: t("appearance.font.mono") },
          ]}
        />
      </SettingRow>
      <SettingRow title={t("appearance.textSize")} description={t("appearance.textSizeHint")}>
        <SegmentedControl
          size="sm"
          label={t("appearance.textSize")}
          value={String(textSize)}
          onValueChange={(v) => setPrefs({ textSize: textSizeOf(Number(v)) })}
          options={TEXT_SIZES.map((size) => ({ value: String(size), label: `${size}%` }))}
        />
      </SettingRow>
      <SettingRow title={t("appearance.width")} description={t("appearance.widthHint")}>
        <SegmentedControl
          size="sm"
          label={t("appearance.widthLabel")}
          value={width}
          onValueChange={(v) => setPrefs({ transcriptWidth: v === "narrow" || v === "wide" ? v : "medium" })}
          options={[
            { value: "narrow", label: t("appearance.width.narrow") },
            { value: "medium", label: t("appearance.width.medium") },
            { value: "wide", label: t("appearance.width.wide") },
          ]}
        />
      </SettingRow>
      <SettingRow title={t("appearance.mode")}>
        <button
          type="button"
          role="switch"
          aria-checked={mode === "dark"}
          aria-label={t("appearance.mode.dark")}
          className={`theme-switch${mode === "dark" ? " is-dark" : ""}`}
          onClick={go.toggleMode}
        >
          <Icons.Sun size={16} className="theme-switch__sun" aria-hidden="true" />
          <Icons.Moon size={16} className="theme-switch__moon" aria-hidden="true" />
          <span className="theme-switch__thumb" />
        </button>
      </SettingRow>
      <SettingRow title={t("appearance.look")} description={t("appearance.lookHint")}>
        <SegmentedControl
          size="sm"
          label={t("appearance.look")}
          value={look}
          onValueChange={(v) => setPrefs({ look: v === "classic" ? "classic" : "minimal" })}
          options={[
            { value: "minimal", label: t("appearance.look.minimal") },
            { value: "classic", label: t("appearance.look.classic") },
          ]}
        />
      </SettingRow>
      <SettingRow title={t("language.label")} description={t("language.hint")}>
        <SegmentedControl
          size="sm"
          label={t("language.label")}
          value={lang}
          onValueChange={(v) => isLanguage(v) && setPrefs({ language: v })}
          options={LANGUAGES.map((l) => ({
            value: l,
            label: LANGUAGE_NAMES[l],
          }))}
        />
      </SettingRow>
    </>
  );
}
