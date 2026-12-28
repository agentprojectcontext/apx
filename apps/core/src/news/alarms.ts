import type { NewsEntry } from "./entries.ts";

export const ALARMS_NEWS: NewsEntry = {
  id: "alarms",
  since: "2.21.0",
  title: { en: "Alarms that ring on your phone and computer", es: "Alarmas que suenan en el celular y la compu" },
  about: {
    en: "Tell me “remind me in 10 minutes” and it rings on your phone, your computer or both until you stop it. For it to ring with the phone app closed, turn on Alert me with APX closed in its notification settings.",
    es: "Decime «recordame en 10 minutos» y suena en el celular, en la compu o en los dos hasta que la pares. Para que suene con la app del celular cerrada, prendé Avisarme con APX cerrada en sus ajustes de notificaciones.",
  },
  applies: () => true,
  text: "The owner can ask for an alarm or reminder that rings on their phone, computer or both, now or at a time. Use the alarm tool (never a shell sleep, a task or a routine for a one-time reminder). It rings by itself. On Android it rings with the app closed only when they turned on Alert me with APX closed in the phone app's Settings › Notifications.",
  actions: [
    {
      label: { en: "Try an alarm in one minute", es: "Probar una alarma en un minuto" },
      prompt: "Set an alarm for one minute from now so I can see how it rings.",
    },
  ],
};
