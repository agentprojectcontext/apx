import type { ChannelHours } from "@apx/protocol";
import { DAY_KEY } from "../common/dayKeys.ts";
import { WEEK } from "../common/week.ts";
import type { MessageKey, T } from "../i18n/index.ts";

/** An account's hours in a few words: "Mon to Fri, 09:00 to 18:00". */
export function hoursText(hours: ChannelHours, t: T): string {
  const name = (d: number) => t(DAY_KEY[d] as MessageKey);
  const on = WEEK.filter((d) => hours.days.includes(d));
  const from = WEEK.indexOf(on[0] ?? 1);
  const [first, last] = [on[0], on.at(-1)];
  const run = on.length > 2 && on.every((d, i) => WEEK[from + i] === d);
  const days =
    on.length === WEEK.length
      ? t("when.everyDay")
      : run && first !== undefined && last !== undefined
        ? t("when.run", { first: name(first), last: name(last) })
        : on.map(name).join(", ");
  return t("when.days", { days, from: hours.from, to: hours.to });
}
