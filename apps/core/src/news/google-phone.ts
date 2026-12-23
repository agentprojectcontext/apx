import type { NewsEntry } from "./entries.ts";

export const GOOGLE_PHONE_NEWS: NewsEntry = {
  id: "google-phone",
  since: "2.21.0",
  title: { en: "Pair Android with Google", es: "Vinculá Android con Google" },
  about: {
    en: "Allow one Android phone to find your APX for ten minutes, then compare the phrase before approving.",
    es: "Permití que un Android encuentre tu APX durante diez minutos y compará la frase antes de aprobar.",
  },
  applies: (facts) => facts.googlePhone === true,
  text: "On a configured Android build, open Settings › Connections › Devices on the computer running APX. Allow Google pairing, choose the same account on Android, compare the phrase on both screens and type the code the computer shows into the phone. Only the owner can approve a request there. QR and code still work.",
  actions: [
    {
      label: { en: "Show the steps", es: "Ver los pasos" },
      prompt: "Explain how to link my Android with Google and revoke its access. Do not change settings.",
    },
  ],
};
