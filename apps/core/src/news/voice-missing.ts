import type { NewsEntry } from "./entries.ts";

export const VOICE_MISSING_NEWS: NewsEntry = {
  id: "voice-models-missing",
  since: "2.19.0",
  title: {
    en: "Your voice needs its models on this computer",
    es: "Tu voz necesita sus modelos en esta computadora",
  },
  about: {
    en: "APX's voice is on, but its speaking or hearing models are not on this computer, so spoken replies, voice notes and calls use your other services or none. Install them in one step.",
    es: "La voz de APX está activada, pero sus modelos para hablar o escuchar no están en esta computadora, así que las respuestas habladas, las notas de voz y las llamadas usan tus otros servicios o ninguno. Instalalos en un paso.",
  },
  applies: (facts) => facts.voiceMissing === true,
  text: "The owner turned APX's own voice on, but its speech or transcription models are not on the computer this core runs on (a new computer, a cleared folder). Until they are installed, spoken replies, voice-note transcription and local calls fall back to the owner's other services or stop. Opening APX never downloads them. Say so, name the download (about 3 GB for speech on a Mac with little memory, less on others) and ask before installing. If the owner agrees, call apx_settings voice.set with enabled true: it installs whatever speech and transcription are missing here and returns at once; progress is in Settings › Voice and calls. Never install without their yes.",
  actions: [
    {
      label: { en: "Install my voice", es: "Instalar mi voz" },
      prompt:
        "My voice is on but its models are missing on this computer. Install speech and transcription now, and tell me when they are ready.",
    },
  ],
};
