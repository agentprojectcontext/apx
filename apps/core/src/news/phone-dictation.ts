import type { NewsEntry } from "./entries.ts";

export const PHONE_DICTATION_NEWS: NewsEntry = {
  id: "phone-dictation",
  since: "2.22.0",
  title: { en: "Dictate in a chat without uploading audio", es: "Dictá en un chat sin subir audio" },
  about: {
    en: "See the words as you speak. When your phone supports offline dictation in your language, APX only sends the finished text.",
    es: "Mirá las palabras mientras hablás. Si tu teléfono admite dictado sin conexión en tu idioma, APX solo envía el texto final.",
  },
  applies: (facts) => facts.phone === true,
  text: "In the updated phone app, tap Dictate in a chat. The phone recognizes speech locally and previews the words while you talk. Stop to edit the text or Send to send only the final words. The phone must support offline speech recognition and have the language available. APX does not upload chat dictation audio, even if local dictation fails. Voice notes from the middle button and calls are separate.",
  actions: [
    {
      label: { en: "Show me how to dictate", es: "Mostrame cómo dictar" },
      prompt:
        "Show me how to dictate a message on my phone without sending audio, and what to check if offline recognition is unavailable.",
    },
  ],
};
