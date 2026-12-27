// The rows of a card the owner reads before they say yes: how an account answers, a hat.
import { Button } from "@apx/ui";
import { type ReactNode, useState } from "react";
import { useT } from "../../i18n/index.ts";

export function Line({
  icon,
  title,
  detail,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: string | undefined;
  action?: ReactNode;
}) {
  return (
    <div className="chplan__line">
      <span className="chplan__icon">{icon}</span>
      <span className="chplan__text">
        <span className="chplan__what">{title}</span>
        {detail && <span className="chplan__detail">{detail}</span>}
      </span>
      {action}
    </div>
  );
}

/** A long text, whole on a press: the owner reads all of what they say yes to. */
export function Words({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  const t = useT();
  const long = text.length > 220 || text.split("\n").length > 4;
  const [all, setAll] = useState(!long);
  return (
    <div className="chplan__line">
      <span className="chplan__icon">{icon}</span>
      <span className="chplan__text">
        <span className="chplan__what">{title}</span>
        <span className={`chplan__words${all ? "" : " is-cut"}`}>{text}</span>
        {long && (
          <Button size="sm" variant="link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {t(all ? "chPlan.less" : "chPlan.more")}
          </Button>
        )}
      </span>
    </div>
  );
}
