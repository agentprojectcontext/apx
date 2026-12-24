// The hats ready to add with one click: never added by themselves. Their words are strings (i18n/hats-*.ts), so each is
// written in the language the panel speaks when it is added.
import type { T } from "../i18n/index.ts";
import type { HatForm } from "./store.ts";

export const READY = {
  review: "deerstalker",
  design: "beret",
  code: "hardhat",
  numbers: "tophat",
  sales: "bowler",
  support: "cap",
  ideas: "wizard",
  editing: "boater",
} as const;
export type ReadyId = keyof typeof READY;

export const readyHat = (t: T, id: ReadyId): HatForm => ({
  name: t(`hats.ready.${id}`),
  description: t(`hats.ready.${id}.for`),
  instructions: t(`hats.ready.${id}.how`),
  skills: [],
  shape: READY[id],
});
