import type { NewsEntry } from "./entries.ts";

export const ROUTINE_END_NEWS: NewsEntry = {
  id: "routine-end",
  since: "2.20.0",
  title: {
    en: "Routines can end by date or after a number of runs",
    es: "Las rutinas pueden terminar en una fecha o tras cierto número de corridas",
  },
  about: {
    en: "Set Ends on or Max runs in a routine's editor and APX turns it off by itself, without a model call. A one-time routine now turns off after it runs.",
    es: "Poné Termina el o Máx. ejecuciones en el editor de una rutina y APX la apaga solo, sin llamar al modelo. Una rutina de una sola vez ahora se apaga después de correr.",
  },
  applies: (facts) => (facts.routines ?? 0) > 0,
  text: "A routine on a schedule or every N minutes can now end: Ends on (no run starts after that day) and Max runs (it turns off once that many have started) in its editor, or until and max_runs in routine_set. The core turns it off with no chat and no model call. A one-time routine that already ran is now turned off instead of staying on with no next time. A routine turned off at its limit stays off until the owner turns it on.",
  actions: [
    {
      label: { en: "Check my routines", es: "Revisar mis rutinas" },
      prompt:
        "List my routines that run on a schedule with no end, and suggest which should have an end date or a maximum number of runs. Do not change anything yet.",
    },
  ],
};
