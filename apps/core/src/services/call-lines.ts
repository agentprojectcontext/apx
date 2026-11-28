import type { CallMode, VoiceLocale } from "@apx/protocol";
import { ownerIdentity } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";

export function callName(store: Store): string {
  const owner = ownerIdentity(store);
  return owner.call_me.trim() || owner.name.trim().split(/\s+/)[0] || "";
}

type Kind = "hello" | "bye";
const lines: Record<Kind, Record<VoiceLocale, readonly [string, string, string]>> = {
  hello: {
    "es-AR": ["Hola{n}, ¿en qué te ayudo?", "¿Qué hacés{n}?", "¿Cómo andás{n}?"],
    es: ["Hola{n}, ¿en qué te puedo ayudar?", "¿Qué tal{n}?", "¿Cómo estás{n}?"],
    "en-US": ["Hi{n}, what can I do for you?", "Hey{n}, how are you?", "Hello{n}, how's it going?"],
  },
  bye: {
    "es-AR": ["Dale{n}, hablamos.", "Nos vemos{n}.", "Chau{n}, que andes bien."],
    es: ["Hasta luego{n}, hablamos pronto.", "Nos vemos{n}, adiós.", "Adiós{n}, que te vaya bien."],
    "en-US": ["Bye{n}, talk soon.", "See you{n}, bye.", "Bye{n}, take care."],
  },
};

export function callLine(kind: Kind, locale: VoiceLocale, owner: string, index = 0): string {
  const choices = lines[kind][locale];
  return (choices[index % choices.length] ?? choices[0]).replace("{n}", () => (owner ? `, ${owner.trim()}` : ""));
}

/** A separate persisted cursor per language and mode; reads and cache refreshes never consume a line. */
export function callLineIndex(store: Store, kind: Kind, mode: CallMode, locale: VoiceLocale, consume = false): number {
  const key = `voice_line:${kind}:${mode}:${locale}`;
  const raw = Number(store.settings.get(key) ?? "0");
  const index = Number.isSafeInteger(raw) && raw >= 0 ? raw % 3 : 0;
  if (consume) store.settings.set(key, String((index + 1) % 3));
  return index;
}
