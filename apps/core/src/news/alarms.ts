import type { NewsEntry } from "./entries.ts";

export const ALARMS_NEWS: NewsEntry = {
  id: "alarms",
  since: "2.21.0",
  title: { en: "Notices and alarms on your phone and computer", es: "Avisos y alarmas en el celular y la compu" },
  about: {
    en: "Tell me “remind me in 10 minutes” or “tell me on my phone when you finish” and the notice shows up there, with one short sound. Ask for an alarm and it rings until you stop it, with the sound you choose.",
    es: "Decime «recordame en 10 minutos» o «avisame al celu cuando termines» y te aparece el aviso ahí, con un sonido corto. Si me pedís una alarma, suena hasta que la pares, con el sonido que elijas.",
  },
  applies: () => true,
  text: "The owner can ask to be told something on their phone, computer or both, now or at a time. Use the alarm tool (never a shell sleep, a task or a routine for a one-time reminder): it shows a notice with one short sound, or with insist an alarm that rings until they stop it. The Android app shows it even closed, unless they turned off Alert me with APX closed in its Settings › Notifications.",
  actions: [
    {
      label: { en: "Try a notice in one minute", es: "Probar un aviso en un minuto" },
      prompt: "Send me a test notice in one minute, on my phone and computer.",
    },
  ],
};
