import { type EventSubscription, requireOptionalNativeModule } from "expo-modules-core";

type Problem = "unavailable" | "denied" | "busy" | "cancelled";
export type DictationWords =
  | { session: number; state: "partial" | "final"; text: string }
  | { session: number; state: "error" | Problem }
  | { session: number; state: "speech" | "preview" | "piece" | "end"; data: string };

type Native = {
  start(session: number): Promise<"started" | Problem>;
  stop(session: number): Promise<void>;
  cancel(session: number): Promise<void>;
  addListener(event: "words", listener: (value: DictationWords) => void): EventSubscription;
};

export const nativeDictation = requireOptionalNativeModule<Native>("ApxDictation");
