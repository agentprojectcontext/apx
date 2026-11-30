import type { NewsEntry } from "./entries.ts";

export const PORTABLE_VOICE_NEWS: NewsEntry = {
  id: "portable-local-voice",
  since: "2.18.4",
  title: {
    en: "Local transcription and a basic voice on your computer",
    es: "Transcripción local y una voz básica en tu computadora",
  },
  about: {
    en: "Install local Whisper transcription on Windows, Linux or an Intel Mac when you need it, with an optional basic synthetic voice. Your existing services keep their order.",
    es: "Instalá transcripción Whisper local en Windows, Linux o una Mac Intel cuando la necesites, con una voz sintética básica opcional. Tus servicios conservan su orden.",
  },
  applies: (facts) => facts.cpuVoice === true,
  text: "Settings › Voice and calls now offers local CPU Whisper base transcription and a basic eSpeak NG synthetic voice on Windows x64, Linux x64/ARM64 and Intel Macs. Install now can install hearing alone; activating local speech adds what it needs. APX downloads uv into its own folder when missing, without a system package manager. Downloads run on the core host, which may differ from the device showing the panel. Existing configured providers remain first. The basic voice is less natural than MLX, supports Spanish and English but not voice cloning or an Argentine accent. Windows ARM64 still uses configured speech/transcription services. Offer to help select local transcription or keep the owner's existing services; do not install anything just to announce it.",
  actions: [
    {
      label: { en: "Review local transcription", es: "Revisar transcripción local" },
      prompt:
        "Help me review local Whisper transcription in Settings › Voice and calls. Explain which computer installs it, the download size and the basic voice option before changing anything.",
    },
  ],
};
